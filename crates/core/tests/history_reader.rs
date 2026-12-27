use lumetally_core::{AppTraffic, Frame, HistoryStore};

#[test]
fn read_only_snapshot_stays_consistent_without_blocking_capture_writes() {
    let directory =
        std::env::temp_dir().join(format!("lumetally-reader-test-{}", std::process::id()));
    std::fs::create_dir_all(&directory).unwrap();
    let path = directory.join(format!(
        "lumetally-reader-{}-{}.db",
        std::process::id(),
        lumetally_core::now_ms()
    ));
    let mut writer = HistoryStore::open(&path).unwrap();
    let frame = |sequence, timestamp, download| Frame {
        session_id: "reader-test".into(),
        sequence,
        timestamp,
        apps: vec![AppTraffic {
            id: "one".into(),
            name: "browser.exe".into(),
            download_bytes: download,
            ..Default::default()
        }],
        ..Default::default()
    };
    writer.record(&frame(1, 1000, 100)).unwrap();
    let mut reader = HistoryStore::open_read_only(&path).unwrap();
    assert_eq!(reader.earliest_timestamp().unwrap(), Some(1000));
    reader
        .snapshot(|snapshot| {
            assert_eq!(snapshot.applications(0)?[0].download_bytes, 100);
            writer.record(&frame(2, 3000, 300))?;
            assert_eq!(snapshot.applications(0)?[0].download_bytes, 100);
            Ok(())
        })
        .unwrap();
    assert_eq!(reader.applications(0).unwrap()[0].download_bytes, 300);
    assert!(reader.record(&frame(3, 4000, 500)).is_err());
    assert!(reader.set_retention_days(30).is_err());
    writer.prune(2000).unwrap();
    assert_eq!(reader.earliest_timestamp().unwrap(), Some(3000));
    writer.prune(5000).unwrap();
    assert_eq!(reader.earliest_timestamp().unwrap(), None);
    drop(reader);
    drop(writer);
    let _ = std::fs::remove_file(&path);
    let _ = std::fs::remove_file(path.with_extension("db-wal"));
    let _ = std::fs::remove_file(path.with_extension("db-shm"));
    let _ = std::fs::remove_dir(&directory);
}

#[test]
fn application_projection_does_not_silently_drop_groups_after_five_hundred() {
    let mut store = HistoryStore::memory().unwrap();
    store
        .record(&Frame {
            session_id: "many-apps".into(),
            sequence: 1,
            timestamp: 1000,
            apps: (0..501)
                .map(|i| AppTraffic {
                    id: i.to_string(),
                    name: format!("app{i}.exe"),
                    download_bytes: 100,
                    ..Default::default()
                })
                .collect(),
            ..Default::default()
        })
        .unwrap();
    let rows = store.applications(0).unwrap();
    assert_eq!(rows.len(), 501);
    assert_eq!(
        rows.iter().map(|app| app.download_bytes).sum::<u64>(),
        50_100
    );
}
