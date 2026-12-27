use lumetally_core::{
    is_local_address, now_ms, service_name, DnsIndex, DnsNames, DnsObservation, FlowTraffic,
    LookupTicket, PtrCache, PtrLookup,
};
use serde::Serialize;
use std::{
    net::IpAddr,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{sync_channel, RecvTimeoutError, SyncSender},
        Arc, Mutex,
    },
    thread::JoinHandle,
    time::Duration,
};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FlowView {
    pub id: String,
    pub app: crate::metadata::AppView,
    pub remote_ip: String,
    pub remote_port: u16,
    pub protocol: String,
    pub upload_bytes: u64,
    pub download_bytes: u64,
    pub hostname: Option<String>,
    pub hostnames: Vec<String>,
    pub hostname_source: Option<&'static str>,
    pub country: Option<String>,
    pub local: bool,
    pub service: &'static str,
}

pub struct Enrichment {
    countries: maxminddb::Reader<&'static [u8]>,
    observed: Mutex<DnsNames>,
    names: Arc<Mutex<PtrCache>>,
    queue: SyncSender<LookupTicket>,
    running: Arc<AtomicBool>,
    worker: Mutex<Option<JoinHandle<()>>>,
}
impl Enrichment {
    pub fn new() -> anyhow::Result<Self> {
        Self::with_lookup(crate::ptr::lookup)
    }
    pub fn with_lookup(
        lookup: impl Fn(IpAddr, &AtomicBool) -> Option<String> + Send + 'static,
    ) -> anyhow::Result<Self> {
        let countries = maxminddb::Reader::from_source(
            include_bytes!("../../data/server-country.mmdb").as_slice(),
        )?;
        let names = Arc::new(Mutex::new(PtrCache::new(8192)));
        let (queue, receiver) = sync_channel::<LookupTicket>(128);
        let running = Arc::new(AtomicBool::new(true));
        let worker_running = running.clone();
        let cache = names.clone();
        let worker = std::thread::Builder::new()
            .name("Lumetally DNS".into())
            .spawn(move || {
                while worker_running.load(Ordering::Acquire) {
                    let ticket = match receiver.recv_timeout(Duration::from_millis(100)) {
                        Ok(ticket) => ticket,
                        Err(RecvTimeoutError::Timeout) => continue,
                        Err(RecvTimeoutError::Disconnected) => break,
                    };
                    if !worker_running.load(Ordering::Acquire)
                        || !cache
                            .lock()
                            .is_ok_and(|cache| cache.is_current(ticket, now_ms()))
                    {
                        continue;
                    }
                    let name = lookup(ticket.address, &worker_running);
                    if let Ok(mut cache) = cache.lock() {
                        if worker_running.load(Ordering::Acquire) {
                            cache.complete(ticket, name, now_ms());
                        } else {
                            cache.cancel(ticket);
                        }
                    }
                }
            })?;
        Ok(Self {
            countries,
            observed: Mutex::new(DnsNames::new(4096)),
            names,
            queue,
            running,
            worker: Mutex::new(Some(worker)),
        })
    }
    pub fn observe(&self, observations: &[DnsObservation]) {
        if let Ok(mut names) = self.observed.lock() {
            let now = now_ms();
            for observation in observations.iter().take(4096) {
                names.ingest(observation.clone(), now);
            }
        }
    }
    /// Merge the still-live in-memory observations into a query's DNS index.
    /// Persisted history remains the primary source for older intervals.
    pub fn merge_observed(&self, index: &mut DnsIndex) {
        if let Ok(names) = self.observed.lock() {
            for observation in names.observations() {
                index.insert(observation);
            }
        }
    }
    pub fn shutdown(&self) {
        self.running.store(false, Ordering::Release);
        let worker = self
            .worker
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .take();
        if let Some(worker) = worker {
            let _ = worker.join();
        }
    }
    fn reverse_name(&self, ip: IpAddr) -> Option<String> {
        let mut names = self.names.lock().ok()?;
        match names.request(ip, now_ms()) {
            PtrLookup::Cached(name) => name,
            PtrLookup::Pending => None,
            PtrLookup::Start(ticket) => {
                // A full queue is retried on a later paint, without a permanent
                // miss. Expired/evicted tickets cannot overwrite newer results.
                if !self.running.load(Ordering::Acquire) || self.queue.try_send(ticket).is_err() {
                    names.cancel(ticket);
                }
                None
            }
        }
    }
    #[cfg(test)]
    pub fn describe_between(&self, traffic: FlowTraffic, since: u64, until: u64) -> FlowView {
        self.describe_with_index(traffic, since, until, None)
    }
    pub fn describe_with_index(
        &self,
        traffic: FlowTraffic,
        since: u64,
        until: u64,
        history: Option<&DnsIndex>,
    ) -> FlowView {
        let local = is_local_address(&traffic.remote_ip);
        let ip = traffic.remote_ip.parse::<IpAddr>().ok().map(|ip| match ip {
            IpAddr::V6(ip) => ip.to_ipv4_mapped().map_or(IpAddr::V6(ip), IpAddr::V4),
            ip => ip,
        });
        let country = ip.filter(|_| !local).and_then(|ip| {
            let result = self.countries.lookup(ip).ok()?;
            let record = result.decode::<maxminddb::geoip2::Country>().ok()??;
            record.country.iso_code.map(str::to_owned)
        });
        let mut hostnames = ip
            .and_then(|ip| {
                let from_history = history
                    .map(|index| index.names_between(ip, since, until))
                    .filter(|names| !names.is_empty());
                from_history.or_else(|| {
                    self.observed
                        .lock()
                        .ok()
                        .map(|names| names.names_between(ip, since, until))
                })
            })
            .unwrap_or_default();
        let mut hostname_source = (!hostnames.is_empty()).then_some("dns");
        if hostnames.is_empty() {
            if let Some(ip) = ip {
                if ip.is_loopback() {
                    hostnames.push("localhost".into());
                    hostname_source = Some("local");
                } else if let Some(name) = self.reverse_name(ip) {
                    hostnames.push(name);
                    hostname_source = Some("ptr");
                }
            }
        }
        let hostname = (hostnames.len() == 1).then(|| hostnames[0].clone());
        let service = if traffic.remote_ip == "Unclassified traffic" {
            "Unclassified"
        } else {
            service_name(&traffic.protocol, traffic.remote_port)
        };
        FlowView {
            id: traffic.id,
            app: crate::metadata::describe(traffic.app),
            remote_ip: traffic.remote_ip,
            remote_port: traffic.remote_port,
            protocol: traffic.protocol,
            upload_bytes: traffic.upload_bytes,
            download_bytes: traffic.download_bytes,
            hostname,
            hostnames,
            hostname_source,
            country,
            local,
            service,
        }
    }
}

impl Drop for Enrichment {
    fn drop(&mut self) {
        self.shutdown();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use lumetally_core::{now_ms, AppTraffic, DnsObservation};

    fn traffic() -> FlowTraffic {
        FlowTraffic {
            id: "one".into(),
            remote_ip: "192.0.2.1".into(),
            remote_port: 443,
            protocol: "TCP".into(),
            download_bytes: 900,
            upload_bytes: 100,
            app: AppTraffic {
                id: "1:1".into(),
                name: "browser.exe".into(),
                ..Default::default()
            },
        }
    }

    #[test]
    fn dns_enrichment_prefers_observed_answers_without_changing_endpoints_or_bytes() {
        let enrichment = Enrichment::with_lookup(|_, _| None).unwrap();
        let now = now_ms();
        enrichment.observe(&[DnsObservation {
            timestamp: now,
            hostname: "video.example.test".into(),
            address: "192.0.2.1".into(),
        }]);
        let view = enrichment.describe_between(traffic(), now.saturating_sub(1000), now + 1000);
        assert_eq!(view.hostname.as_deref(), Some("video.example.test"));
        assert_eq!(view.remote_ip, "192.0.2.1");
        assert_eq!((view.download_bytes, view.upload_bytes), (900, 100));
        assert_eq!(serde_json::to_value(view).unwrap()["hostnameSource"], "dns");
    }

    #[test]
    fn dns_enrichment_exposes_shared_ip_names_without_claiming_an_exclusive_domain() {
        let enrichment = Enrichment::with_lookup(|_, _| None).unwrap();
        let now = now_ms();
        enrichment.observe(&["one.example.test", "two.example.test"].map(|hostname| {
            DnsObservation {
                timestamp: now,
                hostname: hostname.into(),
                address: "192.0.2.1".into(),
            }
        }));
        let view = enrichment.describe_between(traffic(), now.saturating_sub(1000), now + 1000);
        assert!(view.hostname.is_none());
        assert_eq!(
            serde_json::to_value(view).unwrap()["hostnames"],
            serde_json::json!(["one.example.test", "two.example.test"])
        );
    }

    #[test]
    fn dns_enrichment_does_not_backfill_old_history_with_a_future_observation() {
        let enrichment = Enrichment::with_lookup(|_, _| None).unwrap();
        let now = now_ms();
        enrichment.observe(&[DnsObservation {
            timestamp: now,
            hostname: "future.example.test".into(),
            address: "192.0.2.1".into(),
        }]);
        let view = enrichment.describe_between(
            traffic(),
            now.saturating_sub(10_000),
            now.saturating_sub(5000),
        );
        assert_ne!(view.hostname.as_deref(), Some("future.example.test"));
    }

    #[test]
    fn dns_enrichment_shutdown_cancels_and_joins_its_owned_lookup_worker() {
        use std::{
            sync::mpsc::channel,
            time::{Duration, Instant},
        };
        let (started, entered) = channel();
        let (finished, completed) = channel();
        let enrichment = Enrichment::with_lookup(move |_, running| {
            started.send(()).unwrap();
            let deadline = Instant::now() + Duration::from_secs(2);
            while running.load(std::sync::atomic::Ordering::Acquire) && Instant::now() < deadline {
                std::thread::park_timeout(Duration::from_millis(1));
            }
            finished
                .send(!running.load(std::sync::atomic::Ordering::Acquire))
                .unwrap();
            None
        })
        .unwrap();
        let now = now_ms();
        enrichment.describe_between(traffic(), now, now);
        entered.recv_timeout(Duration::from_secs(1)).unwrap();
        enrichment.shutdown();
        assert!(completed.recv_timeout(Duration::from_secs(1)).unwrap());
    }
}
