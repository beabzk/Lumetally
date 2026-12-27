use lumetally_core::{now_ms, Frame, HistoryStore};

use crate::ipc::dashboard::Dashboard;
use crate::queries::{build_usage, export_rows, DashboardQuery};
use crate::{capture, enrichment, filters, queries};

#[test]
fn custom_title_bar_replaces_native_chrome_with_scoped_controls() {
    let config: serde_json::Value =
        serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
    let main = config["app"]["windows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|window| window["label"] == "main")
        .unwrap();
    assert_eq!(main["decorations"], false);
    assert_eq!(main["shadow"], true);
    assert_eq!(main["transparent"], true);
    let capability: serde_json::Value =
        serde_json::from_str(include_str!("../capabilities/default.json")).unwrap();
    assert_eq!(capability["windows"], serde_json::json!(["main"]));
    for permission in [
        "core:window:allow-minimize",
        "core:window:allow-toggle-maximize",
        "core:window:allow-close",
        "core:window:allow-start-dragging",
    ] {
        assert!(capability["permissions"]
            .as_array()
            .unwrap()
            .contains(&serde_json::json!(permission)));
    }
}

#[test]
fn desktop_windows_are_deferred_until_host_state_is_registered() {
    let config: serde_json::Value =
        serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
    for label in ["main", "notification"] {
        let window = config["app"]["windows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|window| window["label"] == label)
            .unwrap();
        assert_eq!(
            window["create"], false,
            "{label} must not execute IPC before the desktop state is installed"
        );
    }
}

#[test]
fn desktop_notifications_have_their_own_hidden_nonactivating_window() {
    let config: serde_json::Value =
        serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
    let notification = config["app"]["windows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|window| window["label"] == "notification")
        .expect("Custom desktop notifications need a separate native window");
    assert_eq!(notification["url"], "notification.html");
    for field in ["visible", "decorations", "focus", "focusable", "resizable"] {
        assert_eq!(notification[field], false, "{field}");
    }
    assert_eq!(notification["skipTaskbar"], true);
    assert_eq!(notification["alwaysOnTop"], true);
}

#[test]
fn dashboard_exposes_the_native_capture_lifecycle() {
    let history = history_fixture();
    let enrichment = enrichment::Enrichment::with_lookup(|_, _| None).unwrap();
    let dashboard = Dashboard {
        connected: true,
        capture_status: capture::CaptureStatus::Running,
        capture_revision: 1,
        frame: None,
        usage: build_usage(
            &history,
            &enrichment,
            &DashboardQuery {
                range: "five".into(),
                ..Default::default()
            },
            5000,
        )
        .unwrap(),
        retention_days: 7,
        database_path: "fixture.db".into(),
        error: None,
    };
    let value = serde_json::to_value(dashboard).unwrap();
    assert_eq!(value["captureStatus"], "running");
}

#[test]
fn supports_observed_three_hour_and_thirty_day_ranges() {
    assert_eq!(queries::range_spec("three").unwrap(), (10_800_000, 30_000));
    assert_eq!(
        queries::range_spec("month").unwrap(),
        (2_592_000_000, 3_600_000)
    );
}

fn history_fixture() -> HistoryStore {
    use lumetally_core::{AppTraffic, FlowTraffic};
    let mut store = HistoryStore::memory().unwrap();
    for (sequence, timestamp, multiplier) in [(1, 1000, 1), (2, 3100, 2), (3, 4100, 3)] {
        let a = AppTraffic {
            id: "a".into(),
            name: "Browser.exe".into(),
            upload_bytes: 100 * multiplier,
            download_bytes: 900 * multiplier,
            ..Default::default()
        };
        let b = AppTraffic {
            id: "b".into(),
            name: "Other.exe".into(),
            upload_bytes: 400 * multiplier,
            download_bytes: 600 * multiplier,
            ..Default::default()
        };
        let endpoint = |id: &str, app, ip: &str, upload, download| FlowTraffic {
            id: id.into(),
            app,
            remote_ip: ip.into(),
            remote_port: 443,
            protocol: "TCP".into(),
            upload_bytes: upload,
            download_bytes: download,
        };
        store
            .record(&Frame {
                session_id: "test".into(),
                sequence,
                timestamp,
                apps: vec![a.clone(), b.clone()],
                flows: vec![
                    endpoint("fa", a, "127.0.0.1", 100 * multiplier, 800 * multiplier),
                    endpoint("fb", b, "127.0.0.2", 300 * multiplier, 600 * multiplier),
                ],
                ..Default::default()
            })
            .unwrap();
    }
    store
}

#[test]
fn native_projection_filters_history_but_retains_all_filter_options() {
    let store = history_fixture();
    let enrichment = enrichment::Enrichment::with_lookup(|_, _| None).unwrap();
    let query = DashboardQuery {
        range: "three".into(),
        end_time: Some(5000),
        since: Some(3050),
        until: Some(3150),
        filters: serde_json::from_value(serde_json::json!({"app":"a","direction":"incoming"}))
            .unwrap(),
        ..Default::default()
    };
    let usage = build_usage(&store, &enrichment, &query, 5000).unwrap();
    assert_eq!(usage.applications.len(), 2);
    assert_eq!(
        usage.flows.iter().map(|f| f.download_bytes).sum::<u64>(),
        1500
    );
    assert_eq!(
        usage.history.iter().map(|p| p.download_bytes).sum::<u64>(),
        2700
    );
    assert_eq!(usage.history.iter().map(|p| p.upload_bytes).sum::<u64>(), 0);
    assert_eq!(
        usage
            .selected_history
            .iter()
            .map(|p| p.download_bytes)
            .sum::<u64>(),
        900
    );
    assert_eq!(usage.selected_history[0].timestamp, 3000);
    assert_eq!((usage.selected_start, usage.selected_end), (3050, 3150));
    assert_eq!((usage.window_start, usage.window_end), (0, 5000));
    assert_eq!(
        store
            .applications(0)
            .unwrap()
            .iter()
            .map(|a| a.download_bytes)
            .sum::<u64>(),
        4500
    );
}

#[test]
fn native_host_scope_excludes_unclassified_bytes_and_export_uses_same_scope() {
    let store = history_fixture();
    let enrichment = enrichment::Enrichment::with_lookup(|_, _| None).unwrap();
    let query = DashboardQuery {
        range: "five".into(),
        end_time: Some(5000),
        filters: serde_json::from_value(
            serde_json::json!({"host":"127.0.0.1","direction":"outgoing"}),
        )
        .unwrap(),
        ..Default::default()
    };
    let usage = build_usage(&store, &enrichment, &query, 5000).unwrap();
    assert_eq!(
        usage.history.iter().map(|p| p.upload_bytes).sum::<u64>(),
        300
    );
    assert!(usage.history.iter().all(|p| p.download_bytes == 0));
    let exported = export_rows(&usage.flows, &query.filters);
    assert_eq!(exported.len(), 1);
    assert_eq!(
        (exported[0].upload_bytes, exported[0].download_bytes),
        (300, 0)
    );
    let unfiltered = export_rows(&usage.flows, &filters::TrafficFilters::default());
    assert_eq!(
        unfiltered.iter().map(|a| a.download_bytes).sum::<u64>(),
        4500
    );
    assert_eq!(unfiltered.iter().map(|a| a.upload_bytes).sum::<u64>(), 1500);
}

#[test]
fn calendar_and_unlimited_windows_have_real_absolute_bounds() {
    let store = history_fixture();
    let enrichment = enrichment::Enrichment::with_lookup(|_, _| None).unwrap();
    let unlimited = DashboardQuery {
        range: "unlimited".into(),
        ..Default::default()
    };
    let usage = build_usage(&store, &enrichment, &unlimited, 100_000).unwrap();
    assert_eq!((usage.window_start, usage.window_end), (1000, 100_000));
    for range in ["custom", "calendarDay", "calendarWeek", "calendarMonth"] {
        let query = DashboardQuery {
            range: range.into(),
            start_time: Some(2000),
            end_time: Some(4000),
            ..Default::default()
        };
        let usage = build_usage(&store, &enrichment, &query, 100_000).unwrap();
        assert_eq!((usage.window_start, usage.window_end), (2000, 4000));
        assert_eq!(
            usage.history.iter().map(|p| p.download_bytes).sum::<u64>(),
            1500
        );
        let missing = DashboardQuery {
            range: range.into(),
            ..Default::default()
        };
        assert!(build_usage(&store, &enrichment, &missing, 100_000).is_err());
    }
    let invalid = DashboardQuery {
        range: "custom".into(),
        start_time: Some(4000),
        end_time: Some(2000),
        ..Default::default()
    };
    assert!(build_usage(&store, &enrichment, &invalid, 100_000).is_err());
}

#[test]
fn dns_enrichment_projection_never_applies_future_answers_to_an_old_selection() {
    use lumetally_core::{AppTraffic, DnsObservation, FlowTraffic};
    let now = now_ms();
    let app = AppTraffic {
        id: "1:1".into(),
        name: "browser.exe".into(),
        upload_bytes: 100,
        download_bytes: 900,
        ..Default::default()
    };
    let mut store = HistoryStore::memory().unwrap();
    store
        .record(&Frame {
            session_id: "dns-selection".into(),
            sequence: 1,
            timestamp: now - 10_000,
            apps: vec![app.clone()],
            flows: vec![FlowTraffic {
                id: "flow".into(),
                app,
                remote_ip: "192.0.2.1".into(),
                remote_port: 443,
                protocol: "TCP".into(),
                upload_bytes: 100,
                download_bytes: 900,
            }],
            ..Default::default()
        })
        .unwrap();
    let enrichment = enrichment::Enrichment::with_lookup(|_, _| None).unwrap();
    enrichment.observe(&[DnsObservation {
        timestamp: now,
        hostname: "future.example.test".into(),
        address: "192.0.2.1".into(),
    }]);
    let mut query = DashboardQuery {
        range: "five".into(),
        end_time: Some(now - 5000),
        ..Default::default()
    };
    let usage = build_usage(&store, &enrichment, &query, now).unwrap();
    assert!(usage.flows[0].hostnames.is_empty());
    assert_eq!(
        export_rows(&usage.flows, &query.filters)[0].name,
        "browser.exe"
    );
    query.filters.query = Some("future.example.test".into());
    let filtered = build_usage(&store, &enrichment, &query, now).unwrap();
    assert_eq!(
        filtered
            .selected_history
            .iter()
            .map(|point| point.upload_bytes + point.download_bytes)
            .sum::<u64>(),
        0
    );
    assert_eq!(store.applications(0).unwrap()[0].download_bytes, 900);
}

#[test]
fn persisted_dns_answers_name_long_lived_connections() {
    use lumetally_core::{AppTraffic, DnsObservation, FlowTraffic};
    let now = now_ms();
    let app = AppTraffic {
        id: "1:1".into(),
        pid: 1,
        name: "browser.exe".into(),
        path: Some(r"C:\browser.exe".into()),
        ..Default::default()
    };
    let mut store = HistoryStore::memory().unwrap();
    store
        .record(&Frame {
            session_id: "dns-history".into(),
            sequence: 1,
            timestamp: now - 1_000,
            apps: vec![app.clone()],
            flows: vec![FlowTraffic {
                id: "flow".into(),
                app,
                remote_ip: "192.0.2.1".into(),
                remote_port: 443,
                protocol: "TCP".into(),
                upload_bytes: 100,
                download_bytes: 900,
            }],
            dns: vec![DnsObservation {
                timestamp: now - 1_500_000,
                hostname: "app.example.test".into(),
                address: "192.0.2.1".into(),
            }],
            ..Default::default()
        })
        .unwrap();
    let enrichment = enrichment::Enrichment::with_lookup(|_, _| None).unwrap();
    let usage = build_usage(
        &store,
        &enrichment,
        &DashboardQuery {
            range: "five".into(),
            end_time: Some(now),
            ..Default::default()
        },
        now,
    )
    .unwrap();
    assert_eq!(usage.flows[0].hostname.as_deref(), Some("app.example.test"));
    assert_eq!(usage.flows[0].hostname_source, Some("dns"));
    assert_eq!(
        (usage.flows[0].upload_bytes, usage.flows[0].download_bytes),
        (100, 900)
    );
}

#[test]
fn persisted_dns_answers_never_apply_after_the_selected_window_end() {
    use lumetally_core::{AppTraffic, DnsObservation, FlowTraffic};
    let now = now_ms();
    let app = AppTraffic {
        id: "1:1".into(),
        pid: 1,
        name: "browser.exe".into(),
        path: Some(r"C:\browser.exe".into()),
        ..Default::default()
    };
    let mut store = HistoryStore::memory().unwrap();
    store
        .record(&Frame {
            session_id: "dns-future".into(),
            sequence: 1,
            timestamp: now - 10_000,
            apps: vec![app.clone()],
            flows: vec![FlowTraffic {
                id: "flow".into(),
                app: app.clone(),
                remote_ip: "192.0.2.1".into(),
                remote_port: 443,
                protocol: "TCP".into(),
                upload_bytes: 100,
                download_bytes: 900,
            }],
            ..Default::default()
        })
        .unwrap();
    store
        .record(&Frame {
            session_id: "dns-future".into(),
            sequence: 2,
            timestamp: now - 1_000,
            apps: vec![app],
            dns: vec![DnsObservation {
                timestamp: now - 1_000,
                hostname: "future.example.test".into(),
                address: "192.0.2.1".into(),
            }],
            ..Default::default()
        })
        .unwrap();
    let enrichment = enrichment::Enrichment::with_lookup(|_, _| None).unwrap();
    let usage = build_usage(
        &store,
        &enrichment,
        &DashboardQuery {
            range: "five".into(),
            end_time: Some(now - 5_000),
            ..Default::default()
        },
        now,
    )
    .unwrap();
    assert!(usage
        .flows
        .iter()
        .all(|flow| flow.hostname.as_deref() != Some("future.example.test")));
}
