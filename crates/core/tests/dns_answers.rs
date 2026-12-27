use lumetally_core::{
    parse_dns_answers, DnsIndex, DnsNames, DnsObservation, LookupTicket, PtrCache, PtrLookup,
};

fn observation(time: u64, host: &str, address: &str) -> DnsObservation {
    DnsObservation {
        timestamp: time,
        hostname: host.into(),
        address: address.into(),
    }
}
fn start(cache: &mut PtrCache, address: &str, time: u64) -> LookupTicket {
    match cache.request(address.parse().unwrap(), time) {
        PtrLookup::Start(ticket) => ticket,
        other => panic!("Expected a new lookup, received {other:?}"),
    }
}

#[test]
fn dns_answers_extract_addresses_without_treating_cnames_as_visited_hosts() {
    let answers = parse_dns_answers(
        "VIDEO.Example.TEST.",
        1,
        0,
        "type:5 cache.example.test;192.0.2.1;::ffff:192.0.2.1;2001:db8::2;",
        1000,
    );
    assert_eq!(answers.len(), 2);
    assert!(answers
        .iter()
        .all(|answer| answer.hostname == "video.example.test"));
    assert_eq!(
        answers
            .iter()
            .map(|answer| answer.address.as_str())
            .collect::<Vec<_>>(),
        ["192.0.2.1", "2001:db8::2"]
    );
}

#[test]
fn dns_answers_ignore_authority_and_root_hint_glue_from_windows_query_results() {
    // Synthetic Microsoft-Windows-DNS-Client 3008 QueryResults strings in the
    // shape Windows emits. Answer records come first; authority/additional root
    // hints carry no owner names and must not be attributed to the queried name.
    let cname = parse_dns_answers(
        "www.example.test",
        1,
        0,
        "type: 5 dyna.example.test;192.0.2.10;type: 2 e.root-servers.net;type: 2 g.root-servers.net;198.41.0.4;2001:503:ba3e::2:30;199.7.83.42;2001:500:9f::42;",
        1000,
    );
    assert_eq!(
        cname
            .iter()
            .map(|answer| answer.address.as_str())
            .collect::<Vec<_>>(),
        ["192.0.2.10"]
    );
    let mapped = parse_dns_answers(
        "www.example.test",
        28,
        0,
        "type: 5 example.test;::ffff:192.0.2.20;198.41.0.4;2001:503:ba3e::2:30;199.7.83.42;2001:500:9f::42;",
        1000,
    );
    assert_eq!(
        mapped
            .iter()
            .map(|answer| answer.address.as_str())
            .collect::<Vec<_>>(),
        ["192.0.2.20"]
    );
    let app = parse_dns_answers(
        "app.example.test",
        1,
        0,
        "192.0.2.30;192.0.2.31;type: 2 e.root-servers.net;type: 2 m.root-servers.net;198.41.0.4;2001:503:ba3e::2:30;199.7.83.42;2001:500:9f::42;",
        1000,
    );
    assert_eq!(
        app.iter()
            .map(|answer| answer.address.as_str())
            .collect::<Vec<_>>(),
        ["192.0.2.30", "192.0.2.31"]
    );
}

#[test]
fn dns_answers_ignore_failures_reverse_queries_and_malformed_metadata() {
    for (name, kind, status, results) in [
        ("video.example.test", 1, 9003, "192.0.2.1"),
        ("1.2.0.192.in-addr.arpa", 12, 0, "video.example.test"),
        ("<script>.example.test", 1, 0, "192.0.2.1"),
        ("bad\nname.example.test", 1, 0, "192.0.2.1"),
        (
            "video.example.test",
            1,
            0,
            "not-an-address;type:5 alias.example.test;",
        ),
    ] {
        assert!(parse_dns_answers(name, kind, status, results, 1000).is_empty());
    }
    assert!(parse_dns_answers("video.example.test", 1, 0, &"x".repeat(16_385), 1000).is_empty());
}

#[test]
fn dns_answers_are_bounded_expire_and_never_supply_future_history_names() {
    let mut names = DnsNames::new(2);
    names.ingest(observation(1000, "one.example.test", "192.0.2.1"), 1000);
    names.ingest(observation(2000, "two.example.test", "192.0.2.2"), 2000);
    names.ingest(observation(3000, "three.example.test", "192.0.2.3"), 3000);
    assert_eq!(names.snapshot(3000).len(), 2);
    assert!(names
        .names_between("192.0.2.1".parse().unwrap(), 0, 3000)
        .is_empty());
    assert!(names
        .names_between("192.0.2.3".parse().unwrap(), 0, 2999)
        .is_empty());
    assert_eq!(
        names.names_between("192.0.2.3".parse().unwrap(), 3000, 4000),
        ["three.example.test"]
    );
    assert!(names.snapshot(304_000).is_empty());
}

#[test]
fn dns_answers_keep_multiple_queries_for_a_shared_ip_without_regressing_newer_observations() {
    let mut names = DnsNames::new(8);
    names.ingest(
        observation(2000, "one.example.test", "::ffff:192.0.2.1"),
        2000,
    );
    names.ingest(observation(1000, "one.example.test", "192.0.2.1"), 2000);
    names.ingest(observation(2000, "two.example.test", "192.0.2.1"), 2000);
    assert_eq!(
        names.names_between("192.0.2.1".parse().unwrap(), 0, 3000),
        ["one.example.test", "two.example.test"]
    );
    assert!(names
        .snapshot(2000)
        .iter()
        .all(|answer| answer.timestamp == 2000));
}

#[test]
fn dns_index_keeps_recent_answers_and_never_uses_future_observations() {
    let mut index = DnsIndex::default();
    index.insert(&observation(1_000, "old.example.test", "192.0.2.1"));
    index.insert(&observation(2_000, "future.example.test", "192.0.2.2"));
    assert_eq!(
        index.names_between("192.0.2.1".parse().unwrap(), 0, 1_000),
        ["old.example.test"]
    );
    assert!(index
        .names_between("192.0.2.2".parse().unwrap(), 0, 1_000)
        .is_empty());
    index.insert(&observation(
        400_000,
        "one.example.test",
        "::ffff:192.0.2.3",
    ));
    index.insert(&observation(400_000, "two.example.test", "192.0.2.3"));
    assert_eq!(
        index.names_between("192.0.2.3".parse().unwrap(), 600_000, 900_000),
        ["one.example.test", "two.example.test"]
    );
}

#[test]
fn dns_index_carries_the_latest_prior_name_to_a_long_lived_connection_window() {
    let mut index = DnsIndex::default();
    index.insert(&observation(1_000, "app.example.test", "192.0.2.5"));
    index.insert(&observation(5_000, "earlier.example.test", "192.0.2.1"));
    index.insert(&observation(9_000, "latest.example.test", "192.0.2.1"));
    // No query happened within five minutes before or during the selected window.
    assert_eq!(
        index.names_between("192.0.2.5".parse().unwrap(), 2_000_000, 2_300_000),
        ["app.example.test"]
    );
    assert_eq!(
        index.names_between("192.0.2.1".parse().unwrap(), 2_000_000, 2_300_000),
        ["latest.example.test"]
    );
    assert!(index
        .names_between("192.0.2.5".parse().unwrap(), 0, 999)
        .is_empty());
}

#[test]
fn ptr_cache_coalesces_pending_lookups_and_caches_successes() {
    let mut cache = PtrCache::new(2);
    let ticket = start(&mut cache, "192.0.2.1", 0);
    assert_eq!(cache.request(ticket.address, 1), PtrLookup::Pending);
    cache.complete(ticket, Some("CDN.Example.TEST.".into()), 100);
    assert_eq!(
        cache.request(ticket.address, 101),
        PtrLookup::Cached(Some("cdn.example.test".into()))
    );
}

#[test]
fn ptr_cache_negative_results_expire_and_stale_completions_cannot_replace_retries() {
    let mut cache = PtrCache::new(2);
    let old = start(&mut cache, "192.0.2.1", 0);
    cache.complete(old, None, 100);
    assert_eq!(cache.request(old.address, 60_099), PtrLookup::Cached(None));
    let retry = start(&mut cache, "192.0.2.1", 60_100);
    cache.complete(old, Some("stale.example.test".into()), 60_101);
    assert_eq!(cache.request(old.address, 60_102), PtrLookup::Pending);
    cache.complete(retry, Some("fresh.example.test".into()), 60_103);
    assert_eq!(
        cache.request(old.address, 60_104),
        PtrLookup::Cached(Some("fresh.example.test".into()))
    );
}

#[test]
fn ptr_cache_cancellation_and_pending_expiry_only_affect_their_own_ticket() {
    let mut cache = PtrCache::new(2);
    let old = start(&mut cache, "192.0.2.1", 0);
    let retry = start(&mut cache, "192.0.2.1", 30_000);
    cache.cancel(old);
    assert_eq!(cache.request(retry.address, 30_001), PtrLookup::Pending);
    cache.cancel(retry);
    let next = start(&mut cache, "192.0.2.1", 30_002);
    assert!(cache.is_current(next, 30_003));
    assert!(!cache.is_current(old, 30_003));
}

#[test]
fn ptr_cache_is_bounded_and_normalizes_ipv4_mapped_keys() {
    let mut cache = PtrCache::new(2);
    let first = start(&mut cache, "192.0.2.1", 0);
    assert_eq!(
        cache.request("::ffff:192.0.2.1".parse().unwrap(), 1),
        PtrLookup::Pending
    );
    cache.complete(first, Some("one.example.test".into()), 2);
    let second = start(&mut cache, "192.0.2.2", 3);
    cache.complete(second, Some("two.example.test".into()), 4);
    let _third = start(&mut cache, "192.0.2.3", 5);
    assert_eq!(
        cache.request(second.address, 6),
        PtrLookup::Cached(Some("two.example.test".into()))
    );
    let _new_first = start(&mut cache, "192.0.2.1", 7);
}
