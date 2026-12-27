use crate::enrichment::FlowView;
use lumetally_core::{AppTraffic, HistoryPoint};
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, sync::OnceLock};

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum NetworkScope {
    #[default]
    All,
    Lan,
    Wan,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum TrafficDirection {
    #[default]
    Both,
    Incoming,
    Outgoing,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct TrafficFilters {
    pub app: Option<String>,
    pub host: Option<String>,
    pub service: Option<String>,
    pub country: Option<String>,
    pub publisher: Option<String>,
    pub query: Option<String>,
    pub network: NetworkScope,
    pub direction: TrafficDirection,
}

pub fn app_key(app: &AppTraffic) -> String {
    app.path
        .as_ref()
        .map(|path| path.to_lowercase())
        .unwrap_or_else(|| app.id.clone())
}

fn country_name(code: &str) -> &str {
    static NAMES: OnceLock<HashMap<String, String>> = OnceLock::new();
    NAMES
        .get_or_init(|| {
            serde_json::from_str(include_str!("../../data/region-names.json"))
                .expect("Bundled region names are valid")
        })
        .get(code)
        .map(String::as_str)
        .unwrap_or(code)
}

impl TrafficFilters {
    pub fn is_scoped(&self) -> bool {
        self.network != NetworkScope::All
            || [
                &self.app,
                &self.host,
                &self.service,
                &self.country,
                &self.publisher,
                &self.query,
            ]
            .iter()
            .any(|value| value.as_ref().is_some_and(|value| !value.is_empty()))
    }

    pub fn matches(&self, flow: &FlowView) -> bool {
        let selected = |filter: &Option<String>, value: &str| {
            filter
                .as_deref()
                .filter(|text| !text.is_empty())
                .is_none_or(|text| text == value)
        };
        let country = if flow.local {
            "LAN"
        } else {
            flow.country.as_deref().unwrap_or("ZZ")
        };
        let publisher = flow
            .app
            .metadata
            .publisher
            .as_deref()
            .filter(|value| !value.is_empty())
            .unwrap_or("Unknown publisher");
        let network_matches = match self.network {
            NetworkScope::All => true,
            NetworkScope::Lan => flow.local,
            NetworkScope::Wan => !flow.local && flow.remote_ip.parse::<std::net::IpAddr>().is_ok(),
        };
        selected(&self.app, &app_key(&flow.app.traffic))
            && selected(&self.host, &flow.remote_ip)
            && selected(&self.service, flow.service)
            && selected(&self.country, country)
            && selected(&self.publisher, publisher)
            && network_matches
            && self
                .query
                .as_ref()
                .filter(|query| !query.is_empty())
                .is_none_or(|query| {
                    format!(
                        "{} {} {} {} {publisher} {} {} {} {} {}",
                        flow.app.traffic.name,
                        flow.app.metadata.description.as_deref().unwrap_or(""),
                        flow.app.metadata.product_name.as_deref().unwrap_or(""),
                        flow.app.traffic.path.as_deref().unwrap_or(""),
                        flow.remote_ip,
                        flow.hostname.as_deref().unwrap_or(""),
                        flow.hostnames.join(" "),
                        flow.service,
                        country_name(country)
                    )
                    .to_lowercase()
                    .contains(&query.to_lowercase())
                })
    }

    pub fn bytes(&self, upload: u64, download: u64) -> (u64, u64) {
        match self.direction {
            TrafficDirection::Both => (upload, download),
            TrafficDirection::Incoming => (0, download),
            TrafficDirection::Outgoing => (upload, 0),
        }
    }

    pub fn apply_direction(&self, points: &mut [HistoryPoint]) {
        for point in points {
            (point.upload_bytes, point.download_bytes) =
                self.bytes(point.upload_bytes, point.download_bytes);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        enrichment::FlowView,
        metadata::{AppMetadata, AppView},
    };
    use lumetally_core::{AppTraffic, HistoryPoint};

    fn flow() -> FlowView {
        FlowView {
            id: "one".into(),
            app: AppView {
                traffic: AppTraffic {
                    id: "1:1".into(),
                    name: "Browser.exe".into(),
                    path: Some(r"C:\Browser.exe".into()),
                    ..Default::default()
                },
                metadata: AppMetadata {
                    publisher: Some("Example Software".into()),
                    ..Default::default()
                },
            },
            remote_ip: "1.1.1.1".into(),
            remote_port: 443,
            protocol: "TCP".into(),
            upload_bytes: 100,
            download_bytes: 900,
            hostname: Some("one.one.one.one".into()),
            hostnames: Vec::new(),
            hostname_source: Some("ptr"),
            country: Some("US".into()),
            local: false,
            service: "HTTPS",
        }
    }

    #[test]
    fn matches_compound_frontend_facets_and_case_insensitive_search() {
        let filters: TrafficFilters = serde_json::from_value(serde_json::json!({
            "app": "c:\\browser.exe", "host": "1.1.1.1", "service": "HTTPS", "country": "US",
            "publisher": "Example Software", "network": "wan", "query": "EXAMPLE SOFTWARE"
        }))
        .unwrap();
        assert!(filters.matches(&flow()));
        for (key, value) in [
            ("app", "other"),
            ("host", "8.8.8.8"),
            ("service", "DNS"),
            ("country", "LAN"),
            ("publisher", "Unknown publisher"),
            ("network", "lan"),
            ("query", "not present"),
        ] {
            let mut input = serde_json::to_value(&filters).unwrap();
            input[key] = value.into();
            assert!(
                !serde_json::from_value::<TrafficFilters>(input)
                    .unwrap()
                    .matches(&flow()),
                "{key}"
            );
        }
        for query in ["BROWSER.EXE", "ONE.ONE.ONE.ONE", "HTTPS", "United States"] {
            let filter: TrafficFilters =
                serde_json::from_value(serde_json::json!({"query": query})).unwrap();
            assert!(filter.matches(&flow()), "{query}");
        }
    }

    #[test]
    fn metadata_fidelity_search_accepts_descriptions_without_renaming_executables() {
        let mut traffic = flow();
        traffic.app.traffic.name = "browser.exe".into();
        traffic.app.metadata.description = Some("Example Browser".into());
        let filter: TrafficFilters =
            serde_json::from_value(serde_json::json!({"query":"EXAMPLE BROWSER"})).unwrap();
        assert!(filter.matches(&traffic));
        assert_eq!(traffic.app.traffic.name, "browser.exe");
    }

    #[test]
    fn dns_enrichment_alias_search_keeps_the_original_ip_filter_identity() {
        let mut traffic = flow();
        traffic.hostname = None;
        traffic.hostnames = vec!["one.example.test".into(), "two.example.test".into()];
        traffic.hostname_source = Some("dns");
        let filter: TrafficFilters = serde_json::from_value(
            serde_json::json!({"query":"TWO.EXAMPLE.TEST","host":"1.1.1.1"}),
        )
        .unwrap();
        assert!(filter.matches(&traffic));
        assert_eq!((traffic.upload_bytes, traffic.download_bytes), (100, 900));
    }

    #[test]
    fn keeps_local_and_unclassified_network_scopes_distinct() {
        let mut local = flow();
        local.local = true;
        local.remote_ip = "127.0.0.1".into();
        local.country = None;
        let lan: TrafficFilters = serde_json::from_value(
            serde_json::json!({"network":"lan","country":"LAN","query":"Local Network"}),
        )
        .unwrap();
        assert!(lan.matches(&local));
        let mut unknown = flow();
        unknown.remote_ip = "Unclassified traffic".into();
        unknown.country = None;
        unknown.service = "Unclassified";
        unknown.app.metadata.publisher = None;
        for network in ["lan", "wan"] {
            let filter: TrafficFilters =
                serde_json::from_value(serde_json::json!({"network":network})).unwrap();
            assert!(!filter.matches(&unknown));
        }
        let filter: TrafficFilters = serde_json::from_value(
            serde_json::json!({"country":"ZZ","publisher":"Unknown publisher","query":"Other"}),
        )
        .unwrap();
        assert!(filter.matches(&unknown));
        assert!(TrafficFilters::default().matches(&unknown));
    }

    #[test]
    fn direction_projection_preserves_timestamps_and_elapsed_durations() {
        for (direction, expected) in [
            ("incoming", (0, 900)),
            ("outgoing", (100, 0)),
            ("both", (100, 900)),
        ] {
            let filter: TrafficFilters =
                serde_json::from_value(serde_json::json!({"direction":direction})).unwrap();
            let mut points = vec![HistoryPoint {
                timestamp: 1000,
                duration_ms: 2000,
                upload_bytes: 100,
                download_bytes: 900,
            }];
            filter.apply_direction(&mut points);
            assert_eq!((points[0].upload_bytes, points[0].download_bytes), expected);
            assert_eq!((points[0].timestamp, points[0].duration_ms), (1000, 2000));
        }
        assert!(!TrafficFilters::default().is_scoped());
        let empty: TrafficFilters = serde_json::from_value(
            serde_json::json!({"app":"","query":"","network":"all","direction":"both"}),
        )
        .unwrap();
        assert!(!empty.is_scoped());
        assert!(serde_json::from_value::<TrafficFilters>(
            serde_json::json!({"direction":"sideways"})
        )
        .is_err());
    }
}
