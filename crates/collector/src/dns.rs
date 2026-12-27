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
    sync::{Arc, Mutex},
    thread::JoinHandle,
};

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
        let names = Arc::new(Mutex::new(DnsNames::new(1024)));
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
    pub fn snapshot(&self, now: u64) -> Vec<DnsObservation> {
        self.names
            .lock()
            .map(|mut names| names.snapshot(now))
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
}
