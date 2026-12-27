use lumetally_core::{
    is_local_address, remote_address_fields, service_name, AppTraffic, Direction, FlowLedger,
    FlowTraffic, Frame, HistoryStore,
};

fn app() -> AppTraffic {
    AppTraffic {
        id: "42:1".into(),
        pid: 42,
        name: "browser.exe".into(),
        path: Some("C:\\browser.exe".into()),
        ..Default::default()
    }
}
fn flow(upload: u64, download: u64) -> FlowTraffic {
    FlowTraffic {
        id: "flow-a".into(),
        app: app(),
        remote_ip: "1.1.1.1".into(),
        remote_port: 443,
        protocol: "TCP".into(),
        upload_bytes: upload,
        download_bytes: download,
    }
}
fn frame(sequence: u64, timestamp: u64, upload: u64, download: u64) -> Frame {
    Frame {
        session_id: "capture".into(),
        sequence,
        timestamp,
        apps: vec![AppTraffic {
            upload_bytes: upload,
            download_bytes: download,
            ..app()
        }],
        flows: vec![flow(upload, download)],
        ..Default::default()
    }
}

#[test]
fn host_deltas_survive_retries_restart_and_time_selection() {
    let mut store = HistoryStore::memory().unwrap();
    store.record(&frame(1, 1_000, 100, 300)).unwrap();
    store.record(&frame(2, 2_000, 150, 700)).unwrap();
    store.record(&frame(2, 2_000, 150, 700)).unwrap();
    let selected = store.flow_usage(2_000, 2_000).unwrap();
    assert_eq!(selected.len(), 1);
    assert_eq!(
        (selected[0].upload_bytes, selected[0].download_bytes),
        (50, 400)
    );
    let mut restart = frame(1, 3_000, 20, 40);
    restart.session_id = "new".into();
    store.record(&restart).unwrap();
    let all = store.flow_usage(0, 4_000).unwrap();
    assert_eq!(all.iter().map(|f| f.download_bytes).sum::<u64>(), 740);
    store.prune(2_000).unwrap();
    assert_eq!(store.flow_usage(0, 1_999).unwrap().len(), 0);
}

#[test]
fn remote_host_ledger_keeps_process_and_service_attribution() {
    let mut ledger = FlowLedger::default();
    ledger.ingest(
        app(),
        "1.1.1.1".into(),
        443,
        "TCP",
        Direction::Download,
        800,
    );
    ledger.ingest(app(), "1.1.1.1".into(), 443, "TCP", Direction::Upload, 200);
    ledger.ingest(app(), "1.1.1.1".into(), 53, "UDP", Direction::Download, 100);
    let rows = ledger.flows();
    assert_eq!(rows.len(), 2);
    let https = rows.iter().find(|r| r.remote_port == 443).unwrap();
    assert_eq!((https.upload_bytes, https.download_bytes), (200, 800));
    assert_eq!(https.app.id, "42:1");
}

#[test]
fn tcp_receives_identify_the_destination_as_the_remote_peer_while_udp_receives_use_the_source() {
    // Kernel TCP/IP events keep their connection orientation for both sends and
    // receives: daddr/dport always name the remote peer. UDP receive events keep
    // datagram order, where the remote sender is the source.
    assert_eq!(
        remote_address_fields("TCP", Direction::Upload),
        ("daddr", "dport")
    );
    assert_eq!(
        remote_address_fields("TCP", Direction::Download),
        ("daddr", "dport")
    );
    assert_eq!(
        remote_address_fields("UDP", Direction::Upload),
        ("daddr", "dport")
    );
    assert_eq!(
        remote_address_fields("UDP", Direction::Download),
        ("saddr", "sport")
    );
}

#[test]
fn classifies_lan_ipv4_ipv6_and_service_ports() {
    for address in [
        "127.0.0.1",
        "192.168.0.1",
        "10.0.0.1",
        "172.31.0.1",
        "169.254.1.1",
        "224.0.0.251",
        "::1",
        "fe80::1",
        "fc00::1",
        "::ffff:192.168.0.1",
    ] {
        assert!(is_local_address(address), "{address}");
    }
    for address in ["1.1.1.1", "172.32.0.1", "2606:4700:4700::1111"] {
        assert!(!is_local_address(address), "{address}");
    }
    assert_eq!(service_name("TCP", 443), "HTTPS");
    assert_eq!(service_name("UDP", 443), "QUIC / HTTPS");
    assert_eq!(service_name("UDP", 5353), "Multicast DNS (mDNS)");
    assert_eq!(service_name("TCP", 49152), "Other");
}
