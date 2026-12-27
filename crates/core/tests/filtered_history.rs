use lumetally_core::{AppTraffic, FlowTraffic, Frame, HistoryStore};

fn app(id: &str, path: &str, up: u64, down: u64) -> AppTraffic {
    AppTraffic {
        id: id.into(),
        pid: 1,
        name: "browser.exe".into(),
        path: Some(path.into()),
        upload_bytes: up,
        download_bytes: down,
    }
}
fn flow(id: &str, app: AppTraffic, ip: &str, up: u64, down: u64) -> FlowTraffic {
    FlowTraffic {
        id: id.into(),
        app,
        remote_ip: ip.into(),
        remote_port: 443,
        protocol: "TCP".into(),
        upload_bytes: up,
        download_bytes: down,
    }
}
fn samples() -> HistoryStore {
    let mut store = HistoryStore::memory().unwrap();
    for (sequence, timestamp, multiplier) in [(1, 1000, 1), (2, 3000, 2), (3, 4000, 3)] {
        let a = app("1:1", "C:\\Browser.exe", 100 * multiplier, 900 * multiplier);
        let b = app("2:1", "C:\\Other.exe", 400 * multiplier, 600 * multiplier);
        store
            .record(&Frame {
                session_id: "one".into(),
                sequence,
                timestamp,
                apps: vec![a.clone(), b.clone()],
                flows: vec![
                    flow("a", a, "1.1.1.1", 100 * multiplier, 800 * multiplier),
                    flow("b", b, "192.168.1.2", 300 * multiplier, 600 * multiplier),
                ],
                ..Default::default()
            })
            .unwrap();
    }
    store
}

#[test]
fn filtered_points_follow_a_host_and_keep_zero_buckets_and_elapsed_duration() {
    let store = samples();
    let points = store
        .filtered_points_between(0, 4000, 1000, |flow| flow.remote_ip == "1.1.1.1")
        .unwrap();
    assert_eq!(points.iter().map(|p| p.download_bytes).sum::<u64>(), 2400);
    assert_eq!(points.iter().map(|p| p.upload_bytes).sum::<u64>(), 300);
    assert_eq!(points[1].duration_ms, 2000);
    let absent = store
        .filtered_points_between(0, 4000, 1000, |_| false)
        .unwrap();
    assert_eq!(absent.len(), points.len());
    assert!(absent
        .iter()
        .all(|p| p.upload_bytes == 0 && p.download_bytes == 0));
}

#[test]
fn filtered_application_history_retains_legacy_unclassified_bytes() {
    let store = samples();
    let points = store
        .filtered_points_between(0, 4000, 3000, |flow| {
            flow.app.path.as_deref() == Some("C:\\Browser.exe")
        })
        .unwrap();
    assert_eq!(points.iter().map(|p| p.download_bytes).sum::<u64>(), 2700);
    assert_eq!(points.iter().map(|p| p.upload_bytes).sum::<u64>(), 300);
    let all = store
        .filtered_points_between(0, 4000, 3000, |_| true)
        .unwrap();
    let overall = store.points_between(0, 4000, 3000).unwrap();
    assert_eq!(
        serde_json::to_value(all).unwrap(),
        serde_json::to_value(overall).unwrap()
    );
}

#[test]
fn filtering_is_bounded_and_cannot_alter_recorded_counters() {
    let store = samples();
    let points = store
        .filtered_points_between(2000, 3500, 1000, |flow| flow.remote_ip == "1.1.1.1")
        .unwrap();
    assert_eq!(points.len(), 1);
    assert_eq!(points[0].download_bytes, 800);
    assert_eq!(
        store
            .applications(0)
            .unwrap()
            .iter()
            .map(|a| a.download_bytes)
            .sum::<u64>(),
        4500
    );
    assert!(store.filtered_points_between(0, 4000, 0, |_| true).is_err());
}
