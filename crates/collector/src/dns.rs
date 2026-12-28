use anyhow::{anyhow, Result};
use ferrisetw::{
    parser::Parser,
    provider::{EventFilter, Provider},
    schema_locator::SchemaLocator,
    trace::{TraceProperties, TraceTrait, UserTrace},
    EventRecord, GUID,
};
use lumetally_core::{now_ms, parse_dns_answers, DnsNames, DnsObservation};
use std::{
    collections::HashSet,
    net::IpAddr,
    sync::{Arc, Mutex},
    thread::JoinHandle,
};

pub(crate) fn canonical_ip(ip: IpAddr) -> IpAddr {
    match ip {
        IpAddr::V6(ip) => ip.to_ipv4_mapped().map_or(IpAddr::V6(ip), IpAddr::V4),
        ip => ip,
    }
}

fn matching_endpoints(
    rows: Vec<DnsObservation>,
    endpoints: &HashSet<IpAddr>,
) -> Vec<DnsObservation> {
    rows.into_iter()
        .filter(|row| {
            row.address
                .parse::<IpAddr>()
                .ok()
                .is_some_and(|ip| endpoints.contains(&canonical_ip(ip)))
        })
        .collect()
}

mod cache {
    use super::*;
    use std::{
        collections::BTreeMap,
        ffi::c_void,
        net::{Ipv4Addr, Ipv6Addr},
        ptr,
    };
    use windows::core::PCWSTR;
    use windows::Win32::{
        Foundation::WIN32_ERROR,
        NetworkManagement::Dns::{
            DnsFree, DnsFreeRecordList, DnsQuery_W, DNS_QUERY_OPTIONS, DNS_RECORDA, DNS_RECORDW,
            DNS_TYPE, DNS_TYPE_A, DNS_TYPE_AAAA,
        },
    };

    const MAX_CACHE_NAMES: usize = 1024;
    // ipconfig uses this cache-only query option (NO_WIRE_QUERY plus an
    // undocumented bit); it must never send a DNS packet while seeding.
    const CACHE_ONLY: DNS_QUERY_OPTIONS = DNS_QUERY_OPTIONS(0x8010);

    #[repr(C)]
    struct CacheEntry {
        next: *mut CacheEntry,
        name: *mut u16,
        record_type: u16,
        data_length: u16,
        flags: u32,
    }

    #[link(name = "dnsapi")]
    extern "system" {
        fn DnsGetCacheDataTable(entries: *mut *mut CacheEntry) -> i32;
    }

    unsafe fn cache_name(ptr: *const u16) -> String {
        if ptr.is_null() {
            return String::new();
        }
        let mut length = 0usize;
        while *ptr.add(length) != 0 {
            length += 1;
        }
        String::from_utf16_lossy(std::slice::from_raw_parts(ptr, length))
    }

    pub(super) fn observations_from_records(
        name: &str,
        kind: DNS_TYPE,
        records: &[(u16, String)],
        now: u64,
    ) -> Vec<DnsObservation> {
        let mut addresses = String::new();
        for (record_type, address) in records {
            if *record_type == kind.0 {
                addresses.push_str(address);
                addresses.push(';');
            }
        }
        parse_dns_answers(name, u32::from(kind.0), 0, &addresses, now)
    }

    fn query_into(names: &mut DnsNames, name: &str, kind: DNS_TYPE, now: u64) {
        let wide: Vec<u16> = name.encode_utf16().chain(Some(0)).collect();
        let mut results: *mut DNS_RECORDA = ptr::null_mut();
        let error: WIN32_ERROR = unsafe {
            DnsQuery_W(
                PCWSTR(wide.as_ptr()),
                kind,
                CACHE_ONLY,
                None,
                &mut results,
                None,
            )
        };
        if error.0 != 0 || results.is_null() {
            return;
        }
        let mut records = Vec::new();
        let mut current = results as *mut DNS_RECORDW;
        while !current.is_null() {
            // SAFETY: DnsQuery_W returned a valid linked list for this call.
            let record = unsafe { &*current };
            match record.wType {
                1 => {
                    let raw = unsafe { record.Data.A.IpAddress };
                    records.push((1, Ipv4Addr::from(raw.to_le_bytes()).to_string()));
                }
                28 => {
                    let bytes = unsafe { record.Data.AAAA.Ip6Address.IP6Byte };
                    records.push((28, Ipv6Addr::from(bytes).to_string()));
                }
                _ => {}
            }
            current = record.pNext;
        }
        unsafe { DnsFree(Some(results.cast::<c_void>()), DnsFreeRecordList) };
        for observation in observations_from_records(name, kind, &records, now) {
            names.ingest(observation, now);
        }
    }

    /// Seed the live observation map with still-valid A/AAAA entries already
    /// present in the local Windows DNS Client cache. This catches long-lived
    /// connections whose lookup happened before monitoring started. Queries
    /// use cache-only options, ignore failures, and never send DNS traffic.
    pub(super) fn seed(names: &mut DnsNames, now: u64) {
        let mut entries: *mut CacheEntry = ptr::null_mut();
        // SAFETY: DnsGetCacheDataTable allocates a linked list on success.
        let ok = unsafe { DnsGetCacheDataTable(&mut entries) };
        if ok == 0 || entries.is_null() {
            return;
        }
        let mut targets: BTreeMap<String, u8> = BTreeMap::new();
        let mut current = entries;
        while !current.is_null() && targets.len() < MAX_CACHE_NAMES {
            // SAFETY: entries is a valid CacheEntry linked list until freed below.
            let (next, name, record_type) = unsafe {
                let entry = &*current;
                (entry.next, cache_name(entry.name), entry.record_type)
            };
            let kind = match record_type {
                1 => 1,
                28 => 2,
                _ => 0,
            };
            let name = name.trim_end_matches('.');
            if kind != 0 && !name.is_empty() && name.len() <= 253 {
                *targets.entry(name.to_owned()).or_default() |= kind;
            }
            current = next;
        }
        unsafe { DnsFree(Some(entries.cast::<c_void>()), DnsFreeRecordList) };
        for (name, kinds) in targets {
            if kinds & 1 != 0 {
                query_into(names, &name, DNS_TYPE_A, now);
            }
            if kinds & 2 != 0 {
                query_into(names, &name, DNS_TYPE_AAAA, now);
            }
        }
    }
}

fn completed_answers(
    event_id: u16,
    timestamp: i64,
    name: &str,
    kind: u32,
    status: u32,
    results: &str,
) -> Vec<DnsObservation> {
    if event_id != 3008 {
        return Vec::new();
    }
    let Some(timestamp) = u64::try_from(timestamp)
        .ok()
        .and_then(|time| time.checked_sub(116_444_736_000_000_000))
        .map(|time| time / 10_000)
    else {
        return Vec::new();
    };
    parse_dns_answers(name, kind, status, results, timestamp)
}

pub struct DnsCapture {
    trace: Option<UserTrace>,
    worker: Option<JoinHandle<()>>,
    names: Arc<Mutex<DnsNames>>,
}
impl DnsCapture {
    pub fn start(session: &str) -> Result<Self> {
        let mut seeded = DnsNames::new(1024);
        cache::seed(&mut seeded, now_ms());
        let names = Arc::new(Mutex::new(seeded));
        let cache = names.clone();
        let provider = Provider::by_guid(GUID::from_u128(0x1c95126e_7eea_49a9_a3fe_a378b03ddb4d))
            .level(5)
            .any(u64::MAX)
            .add_filter(EventFilter::ByEventIds(vec![3008]))
            .add_callback(move |record: &EventRecord, locator: &SchemaLocator| {
                if record.event_id() != 3008 {
                    return;
                }
                let Ok(schema) = locator.event_schema(record) else {
                    return;
                };
                let parser = Parser::create(record, &schema);
                let parsed = (|| {
                    Some(completed_answers(
                        record.event_id(),
                        record.raw_timestamp(),
                        &parser.try_parse::<String>("QueryName").ok()?,
                        parser
                            .try_parse::<u32>("QueryType")
                            .or_else(|_| parser.try_parse::<u16>("QueryType").map(u32::from))
                            .ok()?,
                        parser.try_parse::<u32>("QueryStatus").ok()?,
                        &parser.try_parse::<String>("QueryResults").ok()?,
                    ))
                })();
                if let Some(answers) = parsed {
                    if let Ok(mut cache) = cache.lock() {
                        let now = now_ms();
                        for answer in answers {
                            cache.ingest(answer, now);
                        }
                    }
                }
                // Optional metadata failures never alter traffic loss counters.
            })
            .build();
        let (trace, handle) = UserTrace::new()
            .named(format!("{session}-DNS"))
            .set_trace_properties(TraceProperties {
                buffer_size: 16,
                min_buffer: 2,
                max_buffer: 8,
                ..Default::default()
            })
            .enable(provider)
            .start()
            .map_err(|error| anyhow!("Windows DNS metadata unavailable: {error:?}"))?;
        let worker = std::thread::Builder::new()
            .name("Lumetally DNS events".into())
            .spawn(move || {
                let _ = UserTrace::process_from_handle(handle);
            })?;
        Ok(Self {
            trace: Some(trace),
            worker: Some(worker),
            names,
        })
    }
    pub fn snapshot(&self, now: u64, endpoints: &HashSet<IpAddr>) -> Vec<DnsObservation> {
        self.names
            .lock()
            .map(|mut names| matching_endpoints(names.snapshot(now), endpoints))
            .unwrap_or_default()
    }
}
impl Drop for DnsCapture {
    fn drop(&mut self) {
        if let Some(trace) = self.trace.take() {
            let _ = trace.stop();
        }
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const FILETIME_EPOCH: i64 = 116_444_736_000_000_000;

    #[test]
    fn dns_client_completion_preserves_the_event_time_and_address_answer() {
        let answers = completed_answers(
            3008,
            FILETIME_EPOCH + 100_000_000,
            "VIDEO.example.test.",
            1,
            0,
            "192.0.2.1;",
        );
        assert_eq!(answers.len(), 1);
        assert_eq!(answers[0].timestamp, 10_000);
        assert_eq!(answers[0].hostname, "video.example.test");
        assert_eq!(answers[0].address, "192.0.2.1");
    }

    #[test]
    fn dns_client_ignores_noncompletion_events_and_invalid_times() {
        for (id, time) in [
            (3006, FILETIME_EPOCH),
            (3008, -1),
            (3008, FILETIME_EPOCH - 1),
        ] {
            assert!(
                completed_answers(id, time, "video.example.test", 1, 0, "192.0.2.1").is_empty()
            );
        }
    }

    #[test]
    fn cached_answers_keep_the_requested_type_and_drop_root_glue() {
        use windows::Win32::NetworkManagement::Dns::{DNS_TYPE_A, DNS_TYPE_AAAA};
        let records = vec![
            (1, "172.67.156.195".to_string()),
            (1, "104.21.90.137".to_string()),
            (28, "2001:db8::1".to_string()),
            (1, "198.41.0.4".to_string()),
        ];
        let a = cache::observations_from_records(
            "music.theinternetuser.com",
            DNS_TYPE_A,
            &records,
            5000,
        );
        assert_eq!(
            a.iter()
                .map(|row| (row.hostname.as_str(), row.address.as_str()))
                .collect::<Vec<_>>(),
            vec![
                ("music.theinternetuser.com", "104.21.90.137"),
                ("music.theinternetuser.com", "172.67.156.195"),
            ]
        );
        let aaaa = cache::observations_from_records(
            "music.theinternetuser.com",
            DNS_TYPE_AAAA,
            &records,
            5000,
        );
        assert_eq!(aaaa.len(), 1);
        assert_eq!(aaaa[0].address, "2001:db8::1");
        assert_eq!(aaaa[0].timestamp, 5000);
    }

    #[test]
    fn snapshots_only_expose_names_for_observed_endpoints() {
        let rows = vec![
            DnsObservation {
                timestamp: 1,
                hostname: "used.example.test".into(),
                address: "172.67.156.195".into(),
            },
            DnsObservation {
                timestamp: 1,
                hostname: "mapped.example.test".into(),
                address: "::ffff:172.67.156.195".into(),
            },
            DnsObservation {
                timestamp: 1,
                hostname: "unused.example.test".into(),
                address: "104.21.90.137".into(),
            },
        ];
        let endpoints = HashSet::from(["172.67.156.195".parse::<IpAddr>().unwrap()]);
        let kept = matching_endpoints(rows, &endpoints);
        assert_eq!(kept.len(), 2);
        assert!(kept.iter().all(|row| !row.hostname.contains("unused")));
    }

    #[test]
    fn cache_seed_smoke_test_produces_only_valid_observations() {
        let mut names = DnsNames::new(1024);
        let now = now_ms();
        cache::seed(&mut names, now);
        for observation in names.observations() {
            assert!(observation.timestamp <= now);
            assert!(observation.hostname.len() <= 253);
            assert!(observation.address.parse::<std::net::IpAddr>().is_ok());
        }
    }
}
