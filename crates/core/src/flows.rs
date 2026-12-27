use crate::{AppTraffic, Direction};
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, net::IpAddr};

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FlowTraffic {
    pub id: String,
    pub app: AppTraffic,
    pub remote_ip: String,
    pub remote_port: u16,
    pub protocol: String,
    pub upload_bytes: u64,
    pub download_bytes: u64,
}

#[derive(Default)]
pub struct FlowLedger {
    rows: HashMap<String, FlowTraffic>,
}
impl FlowLedger {
    pub fn ingest(
        &mut self,
        app: AppTraffic,
        mut ip: String,
        mut port: u16,
        protocol: &str,
        direction: Direction,
        bytes: u64,
    ) {
        let mut id = format!("{}|{protocol}|{ip}|{port}", app.id);
        // Preserve byte totals when endpoint cardinality exceeds the IPC budget.
        if self.rows.len() >= 8192 && !self.rows.contains_key(&id) {
            ip = "Other endpoints".into();
            port = 0;
            id = format!("{}|{protocol}|other", app.id);
        }
        let row = self.rows.entry(id.clone()).or_insert_with(|| FlowTraffic {
            id,
            app,
            remote_ip: ip,
            remote_port: port,
            protocol: protocol.into(),
            ..Default::default()
        });
        match direction {
            Direction::Upload => row.upload_bytes = row.upload_bytes.saturating_add(bytes),
            Direction::Download => row.download_bytes = row.download_bytes.saturating_add(bytes),
        }
    }
    pub fn flows(&self) -> Vec<FlowTraffic> {
        self.rows.values().cloned().collect()
    }
}
pub fn is_local_address(address: &str) -> bool {
    match address.parse::<IpAddr>() {
        Ok(IpAddr::V4(ip)) => {
            ip.is_private()
                || ip.is_loopback()
                || ip.is_link_local()
                || ip.is_multicast()
                || ip.is_unspecified()
                || ip.is_broadcast()
        }
        Ok(IpAddr::V6(ip)) => ip.to_ipv4_mapped().map_or_else(
            || {
                ip.is_loopback()
                    || ip.is_unique_local()
                    || ip.is_unicast_link_local()
                    || ip.is_multicast()
                    || ip.is_unspecified()
            },
            |v4| is_local_address(&v4.to_string()),
        ),
        Err(_) => false,
    }
}
/// Kernel TCP/IP events are connection-oriented for both sends and receives:
/// `daddr`/`dport` always name the remote peer. UDP events keep datagram order,
/// so a received datagram's remote sender is `saddr`/`sport`.
pub fn remote_address_fields(protocol: &str, direction: Direction) -> (&'static str, &'static str) {
    match (protocol, direction) {
        ("UDP", Direction::Download) => ("saddr", "sport"),
        _ => ("daddr", "dport"),
    }
}
pub fn service_name(protocol: &str, port: u16) -> &'static str {
    match (protocol, port) {
        ("UDP", 443) => "QUIC / HTTPS",
        (_, 443 | 8443) => "HTTPS",
        (_, 80 | 8080) => "HTTP",
        (_, 53) => "Domain Name System (DNS)",
        (_, 5353) => "Multicast DNS (mDNS)",
        (_, 5355) => "Link-local name resolution",
        (_, 123) => "Network Time Protocol (NTP)",
        (_, 137) => "NetBIOS Name Service",
        (_, 138) => "NetBIOS Datagram Service",
        (_, 1900) => "SSDP / UPnP",
        (_, 22) => "Secure Shell (SSH)",
        (_, 445) => "Windows file sharing (SMB)",
        (_, 3389) => "Remote Desktop (RDP)",
        (_, 853) => "DNS over TLS",
        (_, 25 | 465 | 587) => "Email (SMTP)",
        (_, 143 | 993) => "Email (IMAP)",
        _ => "Other",
    }
}
