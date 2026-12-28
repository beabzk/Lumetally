use anyhow::{anyhow, Context, Result};
use ferrisetw::{
    parser::Parser,
    provider::{kernel_providers, Provider},
    schema_locator::SchemaLocator,
    trace::{KernelTrace, TraceProperties, TraceTrait},
    EventRecord, GUID,
};
use lumetally_core::{
    now_ms, remote_address_fields, transfer_direction,
    windows::{current_sid, wide, OwnedHandle},
    AppTraffic, Connection, Direction, FlowLedger, Frame, Ledger,
};
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc::{sync_channel, RecvTimeoutError},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use windows::{
    core::{PCWSTR, PWSTR},
    Win32::{
        Foundation::FILETIME,
        System::{
            Diagnostics::Etw::{
                ControlTraceW, CONTROLTRACE_HANDLE, EVENT_TRACE_CONTROL_QUERY,
                EVENT_TRACE_PROPERTIES,
            },
            Threading::{
                GetProcessTimes, OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
                PROCESS_QUERY_LIMITED_INFORMATION,
            },
        },
    },
};

static UDP: kernel_providers::KernelProvider = kernel_providers::KernelProvider::new(
    GUID::from_u128(0xbf3a50c5_a9c9_4988_a005_2df0b7c80f80),
    0x00010000,
);

struct Transfer {
    pid: u32,
    timestamp: u64,
    bytes: u64,
    direction: Direction,
    remote_ip: String,
    remote_port: u16,
    protocol: &'static str,
}
struct Process {
    handle: OwnedHandle,
    created: u64,
    app: AppTraffic,
}

fn quad(time: FILETIME) -> u64 {
    (u64::from(time.dwHighDateTime) << 32) | u64::from(time.dwLowDateTime)
}
fn file_time_now() -> u64 {
    now_ms() * 10_000 + 116_444_736_000_000_000
}

fn resolve(pid: u32, timestamp: u64, cache: &mut HashMap<u32, Process>) -> AppTraffic {
    // A retained handle identifies a process instance, even after its PID is
    // reused. Never attribute a buffered event to a process born after it.
    unsafe {
        if let Some(process) = cache.get(&pid) {
            let (mut created, mut exit, mut kernel, mut user) = (
                FILETIME::default(),
                FILETIME::default(),
                FILETIME::default(),
                FILETIME::default(),
            );
            if GetProcessTimes(
                process.handle.0,
                &mut created,
                &mut exit,
                &mut kernel,
                &mut user,
            )
            .is_ok()
                && timestamp >= process.created
                && (quad(exit) == 0 || timestamp <= quad(exit))
            {
                return process.app.clone();
            }
        }
        if let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) {
            let handle = OwnedHandle(handle);
            let (mut created, mut exit, mut kernel, mut user) = (
                FILETIME::default(),
                FILETIME::default(),
                FILETIME::default(),
                FILETIME::default(),
            );
            let mut buffer = vec![0u16; 32_768];
            let mut length = buffer.len() as u32;
            if GetProcessTimes(handle.0, &mut created, &mut exit, &mut kernel, &mut user).is_ok()
                && quad(created) <= timestamp
                && QueryFullProcessImageNameW(
                    handle.0,
                    PROCESS_NAME_WIN32,
                    PWSTR(buffer.as_mut_ptr()),
                    &mut length,
                )
                .is_ok()
            {
                let path = String::from_utf16_lossy(&buffer[..length as usize]);
                let name = path.rsplit('\\').next().unwrap_or(&path).to_owned();
                let app = AppTraffic {
                    id: format!("{pid}:{}", quad(created)),
                    pid,
                    name,
                    path: Some(path),
                    ..Default::default()
                };
                cache.insert(
                    pid,
                    Process {
                        handle,
                        created: quad(created),
                        app: app.clone(),
                    },
                );
                return app;
            }
        }
    }
    AppTraffic {
        id: format!("unattributed:{pid}"),
        pid,
        name: format!("Unattributed process · {pid}"),
        ..Default::default()
    }
}

fn sockets(cache: &mut HashMap<u32, Process>) -> Vec<Connection> {
    use netstat2::{get_sockets_info, AddressFamilyFlags, ProtocolFlags, ProtocolSocketInfo};
    let Ok(sockets) = get_sockets_info(
        AddressFamilyFlags::IPV4 | AddressFamilyFlags::IPV6,
        ProtocolFlags::TCP | ProtocolFlags::UDP,
    ) else {
        return Vec::new();
    };
    let timestamp = file_time_now();
    sockets
        .into_iter()
        .take(512)
        .filter_map(|socket| {
            let pid = *socket.associated_pids.first()?;
            let app = resolve(pid, timestamp, cache);
            let (protocol, local, remote, state) = match socket.protocol_socket_info {
                ProtocolSocketInfo::Tcp(tcp) => (
                    "TCP",
                    std::net::SocketAddr::new(tcp.local_addr, tcp.local_port).to_string(),
                    std::net::SocketAddr::new(tcp.remote_addr, tcp.remote_port).to_string(),
                    tcp.state.to_string(),
                ),
                ProtocolSocketInfo::Udp(udp) => (
                    "UDP",
                    std::net::SocketAddr::new(udp.local_addr, udp.local_port).to_string(),
                    "—".into(),
                    "Bound endpoint".into(),
                ),
            };
            Some(Connection {
                app_id: app.id,
                protocol: protocol.into(),
                local_address: local,
                remote_address: remote,
                last_seen: now_ms(),
                state,
            })
        })
        .collect()
}

fn loss_stats(name: &str) -> Option<(u64, u64)> {
    let name = wide(name);
    let size = std::mem::size_of::<EVENT_TRACE_PROPERTIES>() + name.len() * 2;
    let mut storage = vec![0usize; size.div_ceil(std::mem::size_of::<usize>())];
    unsafe {
        let properties = storage.as_mut_ptr().cast::<EVENT_TRACE_PROPERTIES>();
        (*properties).Wnode.BufferSize = size as u32;
        (*properties).LoggerNameOffset = std::mem::size_of::<EVENT_TRACE_PROPERTIES>() as u32;
        if ControlTraceW(
            CONTROLTRACE_HANDLE { Value: 0 },
            PCWSTR(name.as_ptr()),
            properties,
            EVENT_TRACE_CONTROL_QUERY,
        )
        .is_ok()
        {
            Some((
                u64::from((*properties).EventsLost),
                u64::from((*properties).RealTimeBuffersLost),
            ))
        } else {
            None
        }
    }
}

pub fn run() -> Result<()> {
    let args = std::env::args().skip(1).collect::<Vec<_>>();
    if args.iter().any(|a| a == "--help") {
        println!("Lumetally collector\n  Run in an elevated terminal.\n  --owner SID       Restrict the named pipe to this user\n  --seconds N       Stop after N seconds\n  --json            Print a real traffic frame each second\n  --output PATH     Also save the last frame (for smoke verification)\n\nNo packet payloads are captured. Ctrl+C stops only this capture.");
        return Ok(());
    }
    let value = |key: &str| args.windows(2).find(|a| a[0] == key).map(|a| a[1].clone());
    let owner = value("--owner").unwrap_or(current_sid()?);
    let seconds: Option<u64> = value("--seconds").map(|v| v.parse()).transpose()?;
    let running = Arc::new(AtomicBool::new(true));
    let shutdown = running.clone();
    ctrlc::set_handler(move || {
        shutdown.store(false, Ordering::Relaxed);
    })?;
    let session = format!("{}-{}", now_ms(), std::process::id());
    let trace_name = format!("Lumetally-{session}");
    let shared = Arc::new(Mutex::new(Frame {
        session_id: session,
        ..Default::default()
    }));
    // Reserve our per-user pipe before starting a trace, so a second collector
    // cannot replace an existing capture or another application's ETW session.
    let pipe = super::pipe::Server::new(&owner)?;
    let (sender, receiver) = sync_channel::<Transfer>(65_536);
    let dropped = Arc::new(AtomicU64::new(0));
    let parse_errors = Arc::new(AtomicU64::new(0));
    let provider = |kernel: &'static kernel_providers::KernelProvider, protocol: &'static str| {
        let sender = sender.clone();
        let dropped = dropped.clone();
        let errors = parse_errors.clone();
        Provider::kernel(kernel)
            .add_callback(move |record: &EventRecord, locator: &SchemaLocator| {
                let Some(direction) = transfer_direction(record.opcode()) else {
                    return;
                };
                let parsed = locator.event_schema(record).ok().and_then(|schema| {
                    let parser = Parser::create(record, &schema);
                    // Kernel network event headers may describe the receiving thread;
                    // the payload PID identifies the process whose traffic this is.
                    let (address_field, port_field) = remote_address_fields(protocol, direction);
                    Some(Transfer {
                        pid: parser.try_parse::<u32>("PID").ok()?,
                        timestamp: record.raw_timestamp().try_into().ok()?,
                        bytes: u64::from(parser.try_parse::<u32>("size").ok()?),
                        direction,
                        remote_ip: parser
                            .try_parse::<std::net::IpAddr>(address_field)
                            .map(|ip| ip.to_string())
                            .unwrap_or_else(|_| "Unknown endpoint".into()),
                        remote_port: parser
                            .try_parse::<u16>(port_field)
                            .map(u16::from_be)
                            .unwrap_or(0),
                        protocol,
                    })
                });
                match parsed {
                    Some(event) => {
                        if sender.try_send(event).is_err() {
                            dropped.fetch_add(1, Ordering::Relaxed);
                        }
                    }
                    None => {
                        errors.fetch_add(1, Ordering::Relaxed);
                    }
                }
            })
            .build()
    };
    let (trace, handle) = KernelTrace::new().named(trace_name.clone())
        .set_trace_properties(TraceProperties { buffer_size: 64, min_buffer: 16, max_buffer: 128, ..Default::default() })
        .enable(provider(&kernel_providers::TCP_IP_PROVIDER, "TCP")).enable(provider(&UDP, "UDP")).start()
        .map_err(|e| anyhow!("Could not start Windows ETW: {e:?}. Start monitoring through Lumetally, or run this collector as administrator."))?;
    let process_running = running.clone();
    let processing = std::thread::spawn(move || {
        let result = KernelTrace::process_from_handle(handle);
        process_running.store(false, Ordering::Relaxed);
        result.map_err(|e| format!("ETW processing failed: {e:?}"))
    });
    // Windows DNS Client answers are optional metadata. Failure to enable this
    // separate, owned trace never prevents TCP/UDP collection or changes bytes.
    let dns = super::dns::DnsCapture::start(&trace_name).ok();
    let server_frame = shared.clone();
    let server_running = running.clone();
    let server = std::thread::spawn(move || pipe.serve(server_frame, server_running));
    let (mut ledger, mut cache) = (Ledger::default(), HashMap::new());
    let mut flow_ledger = FlowLedger::default();
    let (start, mut next_frame) = (Instant::now(), Instant::now() + Duration::from_secs(1));
    let mut unattributed = 0u64;
    while running.load(Ordering::Relaxed) {
        if seconds.is_some_and(|limit| start.elapsed().as_secs() >= limit) {
            break;
        }
        match receiver.recv_timeout(next_frame.saturating_duration_since(Instant::now())) {
            Ok(event) => {
                let app = resolve(event.pid, event.timestamp, &mut cache);
                if app.path.is_none() {
                    unattributed = unattributed.saturating_add(event.bytes);
                }
                flow_ledger.ingest(
                    app.clone(),
                    event.remote_ip,
                    event.remote_port,
                    event.protocol,
                    event.direction,
                    event.bytes,
                );
                ledger.ingest(app, event.direction, event.bytes);
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => break,
        }
        if Instant::now() >= next_frame {
            let loss = loss_stats(&trace_name);
            let mut frame = shared
                .lock()
                .map_err(|_| anyhow!("Collector state unavailable"))?;
            frame.sequence += 1;
            frame.timestamp = now_ms();
            frame.apps = ledger.apps();
            let flows = flow_ledger.flows();
            let endpoints: std::collections::HashSet<std::net::IpAddr> = flows
                .iter()
                .filter_map(|flow| flow.remote_ip.parse::<std::net::IpAddr>().ok())
                .map(super::dns::canonical_ip)
                .collect();
            frame.flows = flows;
            frame.dns = dns
                .as_ref()
                .map(|dns| dns.snapshot(frame.timestamp, &endpoints))
                .unwrap_or_default();
            // Include idle processes with open sockets, not just traffic senders.
            frame.connections = sockets(&mut cache);
            for process in cache.values() {
                if frame.connections.iter().any(|c| c.app_id == process.app.id)
                    && !frame.apps.iter().any(|a| a.id == process.app.id)
                {
                    frame.apps.push(process.app.clone());
                }
            }
            frame.dropped_events = dropped.load(Ordering::Relaxed) + loss.map_or(0, |l| l.0);
            frame.lost_buffers = loss.map_or(0, |l| l.1);
            frame.loss_stats_available = loss.is_some();
            frame.parse_errors = parse_errors.load(Ordering::Relaxed);
            frame.unattributed_bytes = unattributed;
            if args.iter().any(|a| a == "--json") {
                println!("{}", serde_json::to_string(&*frame)?);
            }
            // Drop handles for exited processes. The ledger retains their identity.
            cache.retain(|_, process| unsafe {
                let (mut c, mut e, mut k, mut u) = (
                    FILETIME::default(),
                    FILETIME::default(),
                    FILETIME::default(),
                    FILETIME::default(),
                );
                GetProcessTimes(process.handle.0, &mut c, &mut e, &mut k, &mut u).is_ok()
                    && quad(e) == 0
            });
            next_frame = Instant::now() + Duration::from_secs(1);
        }
    }
    running.store(false, Ordering::Relaxed);
    trace
        .stop()
        .map_err(|e| anyhow!("Could not stop capture: {e:?}"))?;
    let _ = processing.join();
    drop(dns);
    server
        .join()
        .map_err(|_| anyhow!("Pipe worker panicked"))??;
    if let Some(path) = value("--output") {
        std::fs::write(path, serde_json::to_vec_pretty(&*shared.lock().unwrap())?)
            .context("Saving capture report")?;
    }
    Ok(())
}
