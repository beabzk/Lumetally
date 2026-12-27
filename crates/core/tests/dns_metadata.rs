use lumetally_core::{AppTraffic, Frame, HistoryStore};

#[test]
fn dns_metadata_round_trips_without_changing_traffic_accounting() {
    let frame = Frame {
        session_id: "metadata-only".into(),
        sequence: 1,
        timestamp: 10_000,
        apps: vec![AppTraffic {
            id: "1:1".into(),
            pid: 1,
            name: "browser.exe".into(),
            download_bytes: 800,
            upload_bytes: 200,
            ..Default::default()
        }],
        ..Default::default()
    };
    let mut input = serde_json::to_value(&frame).unwrap();
    input["dns"] = serde_json::json!([
        {"timestamp":9000,"hostname":"video.example.test","address":"192.0.2.1"}
    ]);
    let restored: Frame = serde_json::from_value(input.clone()).unwrap();
    assert_eq!(
        serde_json::to_value(&restored).unwrap()["dns"],
        input["dns"]
    );
    assert_eq!(restored.apps[0].name, "browser.exe");
    let mut store = HistoryStore::memory().unwrap();
    store.record(&restored).unwrap();
    store.record(&restored).unwrap();
    let usage = store.applications(0).unwrap();
    assert_eq!((usage[0].download_bytes, usage[0].upload_bytes), (800, 200));
}

#[test]
fn old_frames_without_dns_metadata_remain_compatible() {
    let original = Frame {
        session_id: "old-collector".into(),
        sequence: 1,
        ..Default::default()
    };
    let mut input = serde_json::to_value(original).unwrap();
    input.as_object_mut().unwrap().remove("dns");
    let restored: Frame = serde_json::from_value(input.clone()).unwrap();
    assert_eq!(serde_json::to_value(restored).unwrap(), input);
}
