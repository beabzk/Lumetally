use std::{net::IpAddr, sync::atomic::AtomicBool};

#[cfg(any(windows, test))]
fn query_name(ip: IpAddr) -> String {
    let ip = match ip {
        IpAddr::V6(ip) => ip.to_ipv4_mapped().map_or(IpAddr::V6(ip), IpAddr::V4),
        ip => ip,
    };
    match ip {
        IpAddr::V4(ip) => {
            let [a, b, c, d] = ip.octets();
            format!("{d}.{c}.{b}.{a}.in-addr.arpa")
        }
        IpAddr::V6(ip) => {
            let nibbles = format!("{:032x}", u128::from(ip));
            format!(
                "{}.ip6.arpa",
                nibbles
                    .chars()
                    .rev()
                    .map(|nibble| nibble.to_string())
                    .collect::<Vec<_>>()
                    .join(".")
            )
        }
    }
}

pub fn lookup(ip: IpAddr, running: &AtomicBool) -> Option<String> {
    #[cfg(windows)]
    return native::lookup(ip, running);
    #[cfg(not(windows))]
    {
        let _ = (ip, running);
        None
    }
}

#[cfg(windows)]
mod native {
    use super::*;
    use std::{
        cell::UnsafeCell,
        sync::{
            atomic::{AtomicUsize, Ordering},
            mpsc::{channel, RecvTimeoutError, Sender},
            Arc,
        },
        time::{Duration, Instant},
    };
    use windows::{
        core::PCWSTR,
        Win32::{
            Foundation::DNS_REQUEST_PENDING,
            NetworkManagement::Dns::{
                DnsCancelQuery, DnsFree, DnsFreeRecordList, DnsQueryEx, DNS_QUERY_CANCEL,
                DNS_QUERY_NO_MULTICAST, DNS_QUERY_REQUEST, DNS_QUERY_REQUEST_VERSION1,
                DNS_QUERY_RESULT, DNS_QUERY_RESULTS_VERSION1, DNS_QUERY_TREAT_AS_FQDN, DNS_RECORDW,
                DNS_TYPE_PTR,
            },
        },
    };

    // Late cancellation callbacks retain their own buffers. A resolver that
    // never completes cannot accumulate an unbounded number of such requests.
    static OUTSTANDING: AtomicUsize = AtomicUsize::new(0);
    struct Query {
        _name: Vec<u16>,
        request: DNS_QUERY_REQUEST,
        result: UnsafeCell<DNS_QUERY_RESULT>,
        cancel: UnsafeCell<DNS_QUERY_CANCEL>,
        completed: AtomicBool,
        reply: Sender<Option<String>>,
    }
    // The heap address never changes. Windows exclusively writes the FFI result,
    // consumed once by completion; only the owner calls cancellation, after
    // DnsQueryEx returns. Both references survive any late completion callback.
    unsafe impl Send for Query {}
    unsafe impl Sync for Query {}
    impl Drop for Query {
        fn drop(&mut self) {
            OUTSTANDING.fetch_sub(1, Ordering::AcqRel);
        }
    }

    unsafe fn answer(result: *mut DNS_QUERY_RESULT) -> Option<String> {
        let result = unsafe { &mut *result };
        // DnsQueryEx is the Unicode query interface. The metadata's ANSI alias
        // for pQueryRecords has the same layout; its strings are UTF-16 here.
        let records = result.pQueryRecords.cast::<DNS_RECORDW>();
        let mut current = records;
        let mut name = None;
        if result.QueryStatus == 0 {
            for _ in 0..32 {
                if current.is_null() {
                    break;
                }
                let record = unsafe { &*current };
                if record.wType == DNS_TYPE_PTR.0 {
                    let pointer = unsafe { record.Data.PTR.pNameHost.0 };
                    if !pointer.is_null() {
                        let mut units = Vec::with_capacity(254);
                        for index in 0..254 {
                            let unit = unsafe { *pointer.add(index) };
                            if unit == 0 {
                                name = String::from_utf16(&units).ok();
                                break;
                            }
                            units.push(unit);
                        }
                        if name.is_some() {
                            break;
                        }
                    }
                }
                current = record.pNext;
            }
        }
        if !records.is_null() {
            unsafe {
                DnsFree(Some(records.cast()), DnsFreeRecordList);
            }
            result.pQueryRecords = std::ptr::null_mut();
        }
        name
    }

    unsafe extern "system" fn complete(
        context: *const std::ffi::c_void,
        result: *mut DNS_QUERY_RESULT,
    ) {
        // Reclaim exactly the reference reserved for the completion callback.
        let query = unsafe { Arc::from_raw(context.cast::<Query>()) };
        query.completed.store(true, Ordering::Release);
        let name = unsafe { answer(result) };
        let _ = query.reply.send(name);
    }

    pub fn lookup(ip: IpAddr, running: &AtomicBool) -> Option<String> {
        if !running.load(Ordering::Acquire) {
            return None;
        }
        OUTSTANDING
            .try_update(Ordering::AcqRel, Ordering::Acquire, |count| {
                (count < 4).then_some(count + 1)
            })
            .ok()?;
        let (reply, receiver) = channel();
        let mut query = Arc::new(Query {
            _name: query_name(ip).encode_utf16().chain(Some(0)).collect(),
            request: DNS_QUERY_REQUEST::default(),
            result: UnsafeCell::new(DNS_QUERY_RESULT {
                Version: DNS_QUERY_RESULTS_VERSION1.0,
                ..Default::default()
            }),
            cancel: UnsafeCell::new(DNS_QUERY_CANCEL::default()),
            completed: AtomicBool::new(false),
            reply,
        });
        let context = Arc::as_ptr(&query).cast_mut().cast();
        let inner = Arc::get_mut(&mut query)?;
        inner.request = DNS_QUERY_REQUEST {
            Version: DNS_QUERY_REQUEST_VERSION1.0,
            QueryName: PCWSTR(inner._name.as_ptr()),
            QueryType: DNS_TYPE_PTR.0,
            QueryOptions: u64::from(DNS_QUERY_TREAT_AS_FQDN.0 | DNS_QUERY_NO_MULTICAST.0),
            pQueryCompletionCallback: Some(complete),
            pQueryContext: context,
            ..Default::default()
        };
        let callback_reference = Arc::into_raw(query.clone());
        let status =
            unsafe { DnsQueryEx(&query.request, query.result.get(), Some(query.cancel.get())) };
        if status != DNS_REQUEST_PENDING {
            // Inline completion does not invoke the callback, including errors.
            unsafe {
                complete(callback_reference.cast(), query.result.get());
            }
        }
        let deadline = Instant::now() + Duration::from_secs(2);
        loop {
            if !running.load(Ordering::Acquire) || Instant::now() >= deadline {
                if !query.completed.load(Ordering::Acquire) {
                    unsafe {
                        let _ = DnsCancelQuery(query.cancel.get());
                    }
                }
                // Cancellation is not completion. The reserved Arc keeps name,
                // request, result and cancel buffers alive until callback entry.
                return None;
            }
            match receiver.recv_timeout(Duration::from_millis(50)) {
                Ok(name) => {
                    return if running.load(Ordering::Acquire) {
                        name
                    } else {
                        None
                    }
                }
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => return None,
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dns_ptr_query_uses_reversed_ipv4_octets() {
        assert_eq!(
            query_name("192.0.2.1".parse().unwrap()),
            "1.2.0.192.in-addr.arpa"
        );
    }

    #[test]
    fn dns_ptr_query_uses_all_reversed_ipv6_nibbles() {
        assert_eq!(
            query_name("2001:db8::1".parse().unwrap()),
            "1.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.8.b.d.0.1.0.0.2.ip6.arpa"
        );
    }

    #[test]
    fn dns_ptr_query_normalizes_ipv4_mapped_addresses() {
        assert_eq!(
            query_name("::ffff:192.0.2.1".parse().unwrap()),
            "1.2.0.192.in-addr.arpa"
        );
    }
}
