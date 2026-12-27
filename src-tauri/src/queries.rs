use crate::{
    enrichment::{Enrichment, FlowView},
    filters::{app_key, TrafficFilters},
    metadata,
};
use lumetally_core::{AppTraffic, DnsIndex, FlowTraffic, HistoryPoint, HistoryStore};
use serde::Serialize;
use std::{
    cell::RefCell,
    collections::{BTreeSet, HashMap},
};

#[derive(Default)]
pub struct DashboardQuery {
    pub range: String,
    pub since: Option<u64>,
    pub until: Option<u64>,
    pub start_time: Option<u64>,
    pub end_time: Option<u64>,
    pub filters: TrafficFilters,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageProjection {
    pub applications: Vec<metadata::AppView>,
    pub flows: Vec<FlowView>,
    pub history: Vec<HistoryPoint>,
    pub selected_history: Vec<HistoryPoint>,
    pub window_start: u64,
    pub window_end: u64,
    pub selected_start: u64,
    pub selected_end: u64,
    pub bucket_ms: u64,
    pub selected_bucket_ms: u64,
}

pub fn range_spec(range: &str) -> Result<(u64, u64), String> {
    Ok(match range {
        "live" => (120_000, 1_000),
        "five" => (300_000, 1_000),
        "hour" => (3_600_000, 30_000),
        "three" => (10_800_000, 30_000),
        "day" => (86_400_000, 600_000),
        "week" => (604_800_000, 3_600_000),
        "month" => (2_592_000_000, 3_600_000),
        _ => return Err("Unknown time range".into()),
    })
}

fn history_bucket(duration: u64) -> u64 {
    match duration {
        0..=300_000 => 1_000,
        300_001..=10_800_000 => 30_000,
        10_800_001..=86_400_000 => 600_000,
        86_400_001..=2_592_000_000 => 3_600_000,
        _ => 86_400_000,
    }
}

impl DashboardQuery {
    fn bounds(&self, earliest: Option<u64>, now: u64) -> Result<(u64, u64, u64), String> {
        let end = self.end_time.unwrap_or(now);
        let (start, bucket) = match self.range.as_str() {
            "unlimited" => {
                let start = earliest
                    .unwrap_or_else(|| end.saturating_sub(300_000))
                    .min(end);
                (start, history_bucket(end.saturating_sub(start)))
            }
            "custom" | "calendarDay" | "calendarWeek" | "calendarMonth" => {
                let start = self.start_time.ok_or("Choose a calendar interval")?;
                let end = self.end_time.ok_or("Choose a calendar interval")?;
                if start >= end {
                    return Err("The interval end must be after its start".into());
                }
                (start, history_bucket(end - start))
            }
            range => {
                let (duration, bucket) = range_spec(range)?;
                (end.saturating_sub(duration), bucket)
            }
        };
        if start > i64::MAX as u64 || end > i64::MAX as u64 {
            return Err("Invalid time range".into());
        }
        Ok((start, end, bucket))
    }
}

type FlowKey = (String, String, u16, String);
fn flow_key(app: &AppTraffic, ip: &str, port: u16, protocol: &str) -> FlowKey {
    (app_key(app), ip.to_owned(), port, protocol.to_owned())
}

pub fn build_usage(
    store: &HistoryStore,
    enrichment: &Enrichment,
    query: &DashboardQuery,
    now: u64,
) -> anyhow::Result<UsageProjection> {
    let (window_start, window_end, bucket_ms) = query
        .bounds(store.earliest_timestamp()?, now)
        .map_err(anyhow::Error::msg)?;
    let selected_start = query.since.unwrap_or(window_start).max(window_start);
    let selected_end = query.until.unwrap_or(window_end).min(window_end);
    anyhow::ensure!(selected_start <= selected_end, "Invalid time selection");
    let selected_bucket_ms = if (selected_start, selected_end) == (window_start, window_end) {
        bucket_ms
    } else {
        history_bucket(selected_end - selected_start).min(bucket_ms)
    };
    // The options stay unfiltered. Include legacy application-only deltas as an
    // explicit endpoint, using the same residual accounting as the timeline.
    let applications = store.applications_between(selected_start, selected_end)?;
    let mut flows = store.flow_usage(selected_start, selected_end)?;
    let mut accounted = HashMap::<String, (u64, u64)>::new();
    for flow in &flows {
        let bytes = accounted.entry(app_key(&flow.app)).or_default();
        bytes.0 = bytes.0.saturating_add(flow.upload_bytes);
        bytes.1 = bytes.1.saturating_add(flow.download_bytes);
    }
    for app in &applications {
        let key = app_key(app);
        let before = accounted.get(&key).copied().unwrap_or_default();
        let upload_bytes = app.upload_bytes.saturating_sub(before.0);
        let download_bytes = app.download_bytes.saturating_sub(before.1);
        if upload_bytes > 0 || download_bytes > 0 {
            flows.push(FlowTraffic {
                id: format!("unclassified:{key}"),
                app: app.clone(),
                remote_ip: "Unclassified traffic".into(),
                protocol: "Unknown".into(),
                remote_port: 0,
                upload_bytes,
                download_bytes,
            });
        }
    }
    // Observed DNS answers persisted with history survive past the live cache
    // lifetime and are bounded to observations no newer than the interval end.
    let addresses = flows
        .iter()
        .map(|flow| flow.remote_ip.clone())
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect::<Vec<_>>();
    let mut dns = DnsIndex::default();
    for observation in store.dns_observations_for(&addresses, selected_end)? {
        dns.insert(&observation);
    }
    enrichment.merge_observed(&mut dns);
    let flows: Vec<_> = flows
        .into_iter()
        .map(|flow| enrichment.describe_with_index(flow, selected_start, selected_end, Some(&dns)))
        .collect();
    // Match a distinct endpoint only once per request. DNS metadata cannot
    // change the predicate between overview and selected-interval buckets.
    let matched = RefCell::new(
        flows
            .iter()
            .map(|flow| {
                (
                    flow_key(
                        &flow.app.traffic,
                        &flow.remote_ip,
                        flow.remote_port,
                        &flow.protocol,
                    ),
                    query.filters.matches(flow),
                )
            })
            .collect::<HashMap<_, _>>(),
    );
    let project = |since, until, bucket| -> anyhow::Result<Vec<HistoryPoint>> {
        let mut points = if query.filters.is_scoped() {
            store.filtered_points_between(since, until, bucket, |flow| {
                let key = flow_key(&flow.app, &flow.remote_ip, flow.remote_port, &flow.protocol);
                let cached = matched.borrow().get(&key).copied();
                if let Some(value) = cached {
                    return value;
                }
                let value = query.filters.matches(&enrichment.describe_with_index(
                    flow.clone(),
                    selected_start,
                    selected_end,
                    Some(&dns),
                ));
                matched.borrow_mut().insert(key, value);
                value
            })?
        } else {
            store.points_between(since, until, bucket)?
        };
        query.filters.apply_direction(&mut points);
        Ok(points)
    };
    let history = project(window_start, window_end, bucket_ms)?;
    let selected_history = if (selected_start, selected_end, selected_bucket_ms)
        == (window_start, window_end, bucket_ms)
    {
        history.clone()
    } else {
        project(selected_start, selected_end, selected_bucket_ms)?
    };
    Ok(UsageProjection {
        applications: applications.into_iter().map(metadata::describe).collect(),
        flows,
        history,
        selected_history,
        window_start,
        window_end,
        selected_start,
        selected_end,
        bucket_ms,
        selected_bucket_ms,
    })
}

pub fn export_rows(flows: &[FlowView], filters: &TrafficFilters) -> Vec<AppTraffic> {
    let mut groups = HashMap::<String, AppTraffic>::new();
    for flow in flows.iter().filter(|flow| filters.matches(flow)) {
        let (upload, download) = filters.bytes(flow.upload_bytes, flow.download_bytes);
        if upload == 0 && download == 0 {
            continue;
        }
        let app = groups.entry(app_key(&flow.app.traffic)).or_insert_with(|| {
            let mut app = flow.app.traffic.clone();
            app.upload_bytes = 0;
            app.download_bytes = 0;
            app
        });
        app.upload_bytes = app.upload_bytes.saturating_add(upload);
        app.download_bytes = app.download_bytes.saturating_add(download);
    }
    let mut rows: Vec<_> = groups.into_values().collect();
    rows.sort_by_key(|row| std::cmp::Reverse(row.upload_bytes.saturating_add(row.download_bytes)));
    rows
}
