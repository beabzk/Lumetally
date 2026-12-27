use lumetally_core::{transfer_direction, AppTraffic, Direction, Frame, HistoryStore, Ledger};

fn app(id: &str, upload: u64, download: u64) -> AppTraffic {
    AppTraffic {
        id: id.into(),
        pid: 42,
        name: "browser.exe".into(),
        path: Some("C:\\browser.exe".into()),
        upload_bytes: upload,
        download_bytes: download,
    }
}

fn frame(sequence: u64, timestamp: u64, upload: u64, download: u64) -> Frame {
    Frame {
        session_id: "capture-a".into(),
        sequence,
        timestamp,
        apps: vec![app("42:100", upload, download)],
        ..Default::default()
    }
}

#[test]
fn counts_both_directions_without_merging_reused_pids() {
    let mut ledger = Ledger::default();
    ledger.ingest(app("42:100", 0, 0), Direction::Upload, 800);
    ledger.ingest(app("42:100", 0, 0), Direction::Download, 1_600);
    ledger.ingest(app("42:200", 0, 0), Direction::Download, 200);
    let apps = ledger.apps();
    assert_eq!(apps.len(), 2);
    let first = apps.iter().find(|a| a.id == "42:100").unwrap();
    assert_eq!((first.upload_bytes, first.download_bytes), (800, 1_600));
}

#[test]
fn counts_ipv4_and_ipv6_transfers_but_not_retransmit_or_connect_events() {
    assert_eq!(transfer_direction(10), Some(Direction::Upload));
    assert_eq!(transfer_direction(11), Some(Direction::Download));
    assert_eq!(transfer_direction(26), Some(Direction::Upload));
    assert_eq!(transfer_direction(27), Some(Direction::Download));
    for opcode in [12, 13, 14, 15, 16, 28, 30, 31] {
        assert_eq!(transfer_direction(opcode), None);
    }
}

#[test]
fn persists_deltas_once_even_when_a_frame_is_retried() {
    let mut store = HistoryStore::memory().unwrap();
    store.record(&frame(1, 1_000, 100, 300)).unwrap();
    store.record(&frame(2, 2_000, 250, 900)).unwrap();
    store.record(&frame(2, 2_000, 250, 900)).unwrap();
    let points = store.points(0, 1_000).unwrap();
    assert_eq!(points.len(), 2);
    assert_eq!(points[1].upload_bytes, 150);
    assert_eq!(points[1].download_bytes, 600);
    assert_eq!(points.iter().map(|p| p.download_bytes).sum::<u64>(), 900);
}

#[test]
fn new_capture_session_does_not_subtract_previous_counters() {
    let mut store = HistoryStore::memory().unwrap();
    store.record(&frame(10, 10_000, 10_000, 30_000)).unwrap();
    let mut restarted = frame(1, 11_000, 50, 60);
    restarted.session_id = "capture-b".into();
    store.record(&restarted).unwrap();
    let points = store.points(11_000, 1_000).unwrap();
    assert_eq!((points[0].upload_bytes, points[0].download_bytes), (50, 60));
}

#[test]
fn retention_removes_old_history_without_resetting_delta_baselines() {
    let mut store = HistoryStore::memory().unwrap();
    store.record(&frame(1, 1_000, 100, 200)).unwrap();
    store.prune(2_000).unwrap();
    store.record(&frame(2, 3_000, 140, 260)).unwrap();
    let points = store.points(0, 1_000).unwrap();
    assert_eq!(points.len(), 1);
    assert_eq!((points[0].upload_bytes, points[0].download_bytes), (40, 60));
}
