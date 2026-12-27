use serde::{Deserialize, Serialize};
use std::collections::HashMap;

mod dns;
mod flows;
mod history;
pub use dns::{parse_dns_answers, DnsIndex, DnsNames, LookupTicket, PtrCache, PtrLookup};
pub use flows::{is_local_address, remote_address_fields, service_name, FlowLedger, FlowTraffic};
pub use history::HistoryStore;
#[cfg(windows)]
pub mod windows;

pub fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppTraffic {
    pub id: String,
    pub pid: u32,
    pub name: String,
    pub path: Option<String>,
    pub upload_bytes: u64,
    pub download_bytes: u64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Connection {
    pub app_id: String,
    pub protocol: String,
    pub local_address: String,
    pub remote_address: String,
    pub last_seen: u64,
    pub state: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DnsObservation {
    pub timestamp: u64,
    pub hostname: String,
    pub address: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Frame {
    pub session_id: String,
    pub sequence: u64,
    pub timestamp: u64,
    pub apps: Vec<AppTraffic>,
    pub connections: Vec<Connection>,
    #[serde(default)]
    pub flows: Vec<FlowTraffic>,
    // Optional enrichment only: old collectors and traffic counters are unchanged.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub dns: Vec<DnsObservation>,
    pub dropped_events: u64,
    pub parse_errors: u64,
    pub unattributed_bytes: u64,
    pub loss_stats_available: bool,
    pub lost_buffers: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Direction {
    Upload,
    Download,
}

/// Kernel TCP/IP and UDP/IP transfer opcodes. Retransmissions and connection
/// lifecycle events are deliberately excluded from application-byte accounting.
pub fn transfer_direction(opcode: u8) -> Option<Direction> {
    match opcode {
        10 | 26 => Some(Direction::Upload),
        11 | 27 => Some(Direction::Download),
        _ => None,
    }
}

#[derive(Default)]
pub struct Ledger {
    apps: HashMap<String, AppTraffic>,
}

impl Ledger {
    pub fn ingest(&mut self, app: AppTraffic, direction: Direction, bytes: u64) {
        let row = self.apps.entry(app.id.clone()).or_insert(app);
        match direction {
            Direction::Upload => row.upload_bytes = row.upload_bytes.saturating_add(bytes),
            Direction::Download => row.download_bytes = row.download_bytes.saturating_add(bytes),
        }
    }
    pub fn apps(&self) -> Vec<AppTraffic> {
        self.apps.values().cloned().collect()
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryPoint {
    pub timestamp: u64,
    pub upload_bytes: u64,
    pub download_bytes: u64,
    pub duration_ms: u64,
}
