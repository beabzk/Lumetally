use crate::DnsObservation;
use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    net::IpAddr,
};

const NAME_LIFETIME_MS: u64 = 300_000;
const PENDING_LIFETIME_MS: u64 = 30_000;
const NEGATIVE_LIFETIME_MS: u64 = 60_000;

fn canonical_ip(ip: IpAddr) -> IpAddr {
    match ip {
        IpAddr::V6(ip) => ip.to_ipv4_mapped().map_or(IpAddr::V6(ip), IpAddr::V4),
        ip => ip,
    }
}
fn canonical_name(name: &str) -> Option<String> {
    let name = name.trim().trim_end_matches('.');
    if name.is_empty()
        || name.len() > 253
        || !name.is_ascii()
        || name.parse::<IpAddr>().is_ok()
        || name.split('.').any(|label| {
            label.is_empty()
                || label.len() > 63
                || !label
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
        })
    {
        return None;
    }
    Some(name.to_ascii_lowercase())
}

/// Normalize a bounded DNS observation for storage or lookup. Invalid names
/// and addresses are ignored rather than trusted as host metadata.
pub(crate) fn normalize(observation: &DnsObservation) -> Option<DnsObservation> {
    let hostname = canonical_name(&observation.hostname)?;
    let address = observation
        .address
        .parse::<IpAddr>()
        .ok()
        .map(canonical_ip)?;
    Some(DnsObservation {
        timestamp: observation.timestamp,
        hostname,
        address: address.to_string(),
    })
}

// The Windows resolver includes root-server address glue in QueryResults.
// These are additional records, never answers for the queried name.
const ROOT_HINT_ADDRESSES: &[&str] = &[
    "198.41.0.4",
    "170.247.170.2",
    "192.33.4.12",
    "199.7.91.13",
    "192.203.230.10",
    "192.5.5.241",
    "192.112.36.4",
    "198.97.190.53",
    "192.36.148.17",
    "192.58.128.30",
    "193.0.14.129",
    "199.7.83.42",
    "202.12.27.33",
    "199.9.14.201",
    "192.228.79.201",
    "2001:503:ba3e::2:30",
    "2001:500:200::b",
    "2801:1b8:10::b",
    "2001:500:2::c",
    "2001:500:2d::d",
    "2001:500:a8::e",
    "2001:500:2f::f",
    "2001:500:12::d0d",
    "2001:500:1::53",
    "2001:7fe::53",
    "2001:503:c27::2:30",
    "2001:7fd::1",
    "2001:500:9f::42",
    "2001:dc3::35",
];
fn is_root_hint(address: IpAddr) -> bool {
    ROOT_HINT_ADDRESSES
        .iter()
        .filter_map(|hint| hint.parse::<IpAddr>().ok())
        .any(|hint| canonical_ip(hint) == address)
}

/// Only successful address answers are metadata. CNAME targets do not establish
/// an app's visited domain, and no packet bytes or process identity are inferred.
/// Windows appends authority/additional root-hint records after the answer
/// section; once addresses have started, another record-type marker ends the
/// answer addresses and known root-hint glue is dropped so it is not attributed
/// to the queried name.
pub fn parse_dns_answers(
    name: &str,
    kind: u32,
    status: u32,
    results: &str,
    time: u64,
) -> Vec<DnsObservation> {
    if status != 0 || !matches!(kind, 1 | 28) || results.len() > 16_384 {
        return Vec::new();
    }
    let Some(hostname) = canonical_name(name) else {
        return Vec::new();
    };
    let mut addresses = BTreeSet::new();
    for token in results
        .split(|character: char| character.is_ascii_whitespace() || matches!(character, ';' | ','))
    {
        let token = token.trim_matches(['[', ']']);
        if token == "type:" {
            if !addresses.is_empty() {
                break;
            }
            continue;
        }
        if let Ok(address) = token.parse::<IpAddr>() {
            let address = canonical_ip(address);
            if addresses.len() < 32 && !is_root_hint(address) {
                addresses.insert(address);
            }
        }
    }
    addresses
        .into_iter()
        .map(|address| DnsObservation {
            timestamp: time,
            hostname: hostname.clone(),
            address: address.to_string(),
        })
        .collect()
}

/// Names loaded from persisted history or live observations for one query.
/// Each address resolves to the hostnames of its latest observation no later
/// than the selected interval end, so a long-lived connection keeps its name
/// instead of reverting to an IP when no new DNS query occurs in the window.
#[derive(Default)]
pub struct DnsIndex {
    rows: HashMap<IpAddr, Vec<(u64, String)>>,
}
impl DnsIndex {
    pub fn insert(&mut self, observation: &DnsObservation) {
        let Some(observation) = normalize(observation) else {
            return;
        };
        let Ok(address) = observation.address.parse::<IpAddr>() else {
            return;
        };
        let rows = self.rows.entry(address).or_default();
        if rows.iter().any(|(timestamp, hostname)| {
            *timestamp == observation.timestamp && hostname == &observation.hostname
        }) {
            return;
        }
        rows.push((observation.timestamp, observation.hostname));
        rows.sort();
        if rows.len() > 64 {
            let excess = rows.len() - 64;
            rows.drain(..excess);
        }
    }
    pub fn names_between(&self, address: IpAddr, since: u64, until: u64) -> Vec<String> {
        let address = canonical_ip(address);
        let Some(rows) = self.rows.get(&address) else {
            return Vec::new();
        };
        // Answers observed during (or just before) the selected interval keep
        // every name observed there, so a shared IP with several domains stays
        // visibly ambiguous. If the connection outlived the query, use the most
        // recent earlier observation instead of falling back to the bare IP.
        let recent = rows
            .iter()
            .filter(|(timestamp, _)| {
                *timestamp <= until && timestamp.saturating_add(NAME_LIFETIME_MS) >= since
            })
            .map(|(_, hostname)| hostname.clone())
            .collect::<BTreeSet<_>>();
        if !recent.is_empty() {
            return recent.into_iter().take(16).collect();
        }
        let Some(latest) = rows
            .iter()
            .filter(|(timestamp, _)| *timestamp <= until)
            .map(|(timestamp, _)| *timestamp)
            .max()
        else {
            return Vec::new();
        };
        rows.iter()
            .filter(|(timestamp, _)| *timestamp == latest)
            .map(|(_, hostname)| hostname.clone())
            .collect::<BTreeSet<_>>()
            .into_iter()
            .take(16)
            .collect()
    }
}

pub struct DnsNames {
    rows: BTreeMap<(IpAddr, String), DnsObservation>,
    capacity: usize,
}
impl DnsNames {
    pub fn new(capacity: usize) -> Self {
        Self {
            rows: BTreeMap::new(),
            capacity,
        }
    }
    fn prune(&mut self, now: u64) {
        self.rows
            .retain(|_, row| row.timestamp <= now && now - row.timestamp <= NAME_LIFETIME_MS);
    }
    pub fn ingest(&mut self, mut observation: DnsObservation, now: u64) {
        if self.capacity == 0
            || observation.timestamp > now
            || now - observation.timestamp > NAME_LIFETIME_MS
        {
            return;
        }
        let Some(hostname) = canonical_name(&observation.hostname) else {
            return;
        };
        let Ok(address) = observation.address.parse::<IpAddr>().map(canonical_ip) else {
            return;
        };
        observation.hostname = hostname.clone();
        observation.address = address.to_string();
        let key = (address, hostname);
        if let Some(existing) = self.rows.get(&key) {
            if existing.timestamp >= observation.timestamp {
                return;
            }
        }
        self.prune(now);
        if !self.rows.contains_key(&key) && self.rows.len() >= self.capacity {
            if let Some(oldest) = self
                .rows
                .iter()
                .min_by_key(|(_, row)| row.timestamp)
                .map(|(key, _)| key.clone())
            {
                self.rows.remove(&oldest);
            }
        }
        self.rows.insert(key, observation);
    }
    pub fn snapshot(&mut self, now: u64) -> Vec<DnsObservation> {
        self.prune(now);
        self.rows.values().cloned().collect()
    }
    pub fn observations(&self) -> impl Iterator<Item = &DnsObservation> {
        self.rows.values()
    }
    pub fn names_between(&self, address: IpAddr, since: u64, until: u64) -> Vec<String> {
        let address = canonical_ip(address);
        self.rows
            .range((address, String::new())..)
            .take_while(|((ip, _), _)| *ip == address)
            .filter(|(_, row)| {
                row.timestamp <= until && row.timestamp.saturating_add(NAME_LIFETIME_MS) >= since
            })
            .take(16)
            .map(|(_, row)| row.hostname.clone())
            .collect()
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct LookupTicket {
    pub address: IpAddr,
    id: u64,
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PtrLookup {
    Cached(Option<String>),
    Pending,
    Start(LookupTicket),
}
struct PtrEntry {
    ticket: Option<u64>,
    name: Option<String>,
    expires: u64,
    used: u64,
}
pub struct PtrCache {
    rows: HashMap<IpAddr, PtrEntry>,
    capacity: usize,
    next_ticket: u64,
}
impl PtrCache {
    pub fn new(capacity: usize) -> Self {
        Self {
            rows: HashMap::new(),
            capacity,
            next_ticket: 0,
        }
    }
    pub fn request(&mut self, address: IpAddr, now: u64) -> PtrLookup {
        let address = canonical_ip(address);
        if let Some(entry) = self.rows.get_mut(&address) {
            if entry.expires > now {
                entry.used = now;
                return if entry.ticket.is_some() {
                    PtrLookup::Pending
                } else {
                    PtrLookup::Cached(entry.name.clone())
                };
            }
        }
        self.rows.remove(&address);
        if self.capacity == 0 {
            return PtrLookup::Cached(None);
        }
        if self.rows.len() >= self.capacity {
            self.rows.retain(|_, entry| entry.expires > now);
            if self.rows.len() >= self.capacity {
                if let Some(oldest) = self
                    .rows
                    .iter()
                    .min_by_key(|(_, entry)| (entry.ticket.is_some(), entry.used))
                    .map(|(ip, _)| *ip)
                {
                    self.rows.remove(&oldest);
                }
            }
        }
        self.next_ticket = self.next_ticket.wrapping_add(1);
        let ticket = LookupTicket {
            address,
            id: self.next_ticket,
        };
        self.rows.insert(
            address,
            PtrEntry {
                ticket: Some(ticket.id),
                name: None,
                expires: now.saturating_add(PENDING_LIFETIME_MS),
                used: now,
            },
        );
        PtrLookup::Start(ticket)
    }
    pub fn complete(&mut self, ticket: LookupTicket, name: Option<String>, now: u64) {
        if !self.is_current(ticket, now) {
            return;
        }
        let name = name.as_deref().and_then(canonical_name);
        let expires = now.saturating_add(if name.is_some() {
            NAME_LIFETIME_MS
        } else {
            NEGATIVE_LIFETIME_MS
        });
        self.rows.insert(
            ticket.address,
            PtrEntry {
                ticket: None,
                name,
                expires,
                used: now,
            },
        );
    }
    pub fn cancel(&mut self, ticket: LookupTicket) {
        if self
            .rows
            .get(&ticket.address)
            .is_some_and(|entry| entry.ticket == Some(ticket.id))
        {
            self.rows.remove(&ticket.address);
        }
    }
    pub fn is_current(&self, ticket: LookupTicket, now: u64) -> bool {
        self.rows
            .get(&ticket.address)
            .is_some_and(|entry| entry.ticket == Some(ticket.id) && entry.expires > now)
    }
}
