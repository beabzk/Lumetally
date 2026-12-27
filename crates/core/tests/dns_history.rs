use lumetally_core::{AppTraffic, DnsObservation, Frame, HistoryStore};

fn observation(time: u64, host: &str, address: &str) -> DnsObservation {
    DnsObservation {
        timestamp: time,
        hostname: host.into(),
        address: address.into(),
    }
}

fn frame(session: &str, sequence: u64, timestamp: u64, dns: Vec<DnsObservation>) -> Frame {
    Frame {
        session_id: session.into(),
        sequence,
        timestamp,
        apps: vec![AppTraffic {
            id: "1:1".into(),
            pid: 1,
            name: "browser.exe".into(),
            upload_bytes: 250,
            download_bytes: 750,
            ..Default::default()
        }],
        dns,
        ..Default::default()
    }
}

#[test]
fn dns_observations_persist_with_history_without_changing_traffic_accounting() {
    let mut store = HistoryStore::memory().unwrap();
    let first = frame(
        "capture",
        1,
        1_000,
        vec![
            observation(900, "app.example.test", "192.0.2.10"),
            observation(900, "app.example.test", "::ffff:192.0.2.11"),
            observation(950, "bad name", "192.0.2.11"),
            observation(950, "app.example.test", "not-an-ip"),
        ],
    );
    store.record(&first).unwrap();
    // A retried frame must not duplicate observations or traffic.
    store.record(&first).unwrap();
    store
        .record(&frame(
            "capture",
            2,
            2_000,
            vec![
                observation(900, "app.example.test", "192.0.2.10"),
                observation(1_500, "cdn.example.test", "192.0.2.20"),
            ],
        ))
        .unwrap();

    let names = store
        .dns_observations_for(
            &[
                "192.0.2.10".into(),
                "192.0.2.11".into(),
                "192.0.2.20".into(),
            ],
            2_000,
        )
        .unwrap();
    assert_eq!(names.len(), 3);
    assert!(names.iter().any(|name| {
        name.timestamp == 900 && name.hostname == "app.example.test" && name.address == "192.0.2.10"
    }));
    assert!(names.iter().any(|name| {
        name.timestamp == 900 && name.hostname == "app.example.test" && name.address == "192.0.2.11"
    }));
    assert!(names.iter().any(|name| {
        name.timestamp == 1_500
            && name.hostname == "cdn.example.test"
            && name.address == "192.0.2.20"
    }));
    assert!(store
        .dns_observations_for(&["192.0.2.99".into()], 2_000)
        .unwrap()
        .is_empty());
    assert!(store
        .dns_observations_for(&["192.0.2.20".into()], 1_499)
        .unwrap()
        .is_empty());
    let usage = store.applications(0).unwrap();
    assert_eq!(usage.len(), 1);
    assert_eq!((usage[0].upload_bytes, usage[0].download_bytes), (250, 750));
}

#[test]
fn dns_observations_are_pruned_with_history_retention() {
    let mut store = HistoryStore::memory().unwrap();
    store
        .record(&frame(
            "capture",
            1,
            1_000,
            vec![observation(900, "old.example.test", "192.0.2.1")],
        ))
        .unwrap();
    store
        .record(&frame(
            "capture",
            2,
            5_000,
            vec![observation(4_500, "new.example.test", "192.0.2.1")],
        ))
        .unwrap();
    store.prune(3_000).unwrap();
    let names = store
        .dns_observations_for(&["192.0.2.1".into()], 10_000)
        .unwrap();
    assert_eq!(names.len(), 1);
    assert_eq!(
        (names[0].timestamp, names[0].hostname.as_str()),
        (4_500, "new.example.test")
    );
}

#[test]
fn dns_observations_are_readable_through_a_read_only_snapshot() {
    let path = std::env::temp_dir().join(format!(
        "lumetally-dns-history-{}-{}.db",
        std::process::id(),
        lumetally_core::now_ms()
    ));
    {
        let mut store = HistoryStore::open(&path).unwrap();
        store
            .record(&frame(
                "capture",
                1,
                1_000,
                vec![observation(900, "app.example.test", "192.0.2.10")],
            ))
            .unwrap();
    }
    let reader = HistoryStore::open_read_only(&path).unwrap();
    let names = reader
        .snapshot(|history| history.dns_observations_for(&["192.0.2.10".into()], 1_000))
        .unwrap();
    assert_eq!(names.len(), 1);
    assert_eq!(names[0].hostname, "app.example.test");
    drop(reader);
    let _ = std::fs::remove_file(&path);
    let _ = std::fs::remove_file(path.with_extension("db-wal"));
    let _ = std::fs::remove_file(path.with_extension("db-shm"));
}
