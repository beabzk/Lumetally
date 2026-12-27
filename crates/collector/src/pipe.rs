use anyhow::{anyhow, Result};
use lumetally_core::{
    windows::{pipe_name, wide, OwnedHandle},
    Frame,
};
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use windows::{
    core::PCWSTR,
    Win32::{
        Foundation::{GetLastError, LocalFree, ERROR_PIPE_CONNECTED, HLOCAL},
        Security::{
            Authorization::{
                ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1,
            },
            PSECURITY_DESCRIPTOR, SECURITY_ATTRIBUTES,
        },
        Storage::FileSystem::{
            ReadFile, WriteFile, FILE_FLAG_FIRST_PIPE_INSTANCE, PIPE_ACCESS_DUPLEX,
        },
        System::Pipes::{
            ConnectNamedPipe, CreateNamedPipeW, DisconnectNamedPipe, PeekNamedPipe, PIPE_NOWAIT,
            PIPE_READMODE_MESSAGE, PIPE_REJECT_REMOTE_CLIENTS, PIPE_TYPE_MESSAGE,
        },
    },
};

pub struct Server {
    handle: OwnedHandle,
}
// A pipe HANDLE is a kernel object, not a thread-affine user-space pointer.
// This owner is moved once to the pipe worker and never accessed concurrently.
unsafe impl Send for Server {}

impl Server {
    pub fn new(sid: &str) -> Result<Self> {
        let name = wide(&pipe_name(sid)?);
        let descriptor = wide(&format!("D:P(A;;GA;;;SY)(A;;GA;;;BA)(A;;GRGW;;;{sid})"));
        unsafe {
            let mut security = PSECURITY_DESCRIPTOR::default();
            ConvertStringSecurityDescriptorToSecurityDescriptorW(
                PCWSTR(descriptor.as_ptr()),
                SDDL_REVISION_1,
                &mut security,
                None,
            )?;
            let attributes = SECURITY_ATTRIBUTES {
                nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
                lpSecurityDescriptor: security.0,
                bInheritHandle: false.into(),
            };
            let handle = CreateNamedPipeW(
                PCWSTR(name.as_ptr()),
                PIPE_ACCESS_DUPLEX | FILE_FLAG_FIRST_PIPE_INSTANCE,
                PIPE_TYPE_MESSAGE
                    | PIPE_READMODE_MESSAGE
                    | PIPE_NOWAIT
                    | PIPE_REJECT_REMOTE_CLIENTS,
                1,
                4 * 1024 * 1024,
                64,
                2_000,
                Some(&attributes),
            );
            let error = GetLastError();
            LocalFree(Some(HLOCAL(security.0)));
            if handle.is_invalid() {
                return Err(anyhow!("Could not create collector pipe ({error:?}). A collector may already be running."));
            }
            Ok(Self {
                handle: OwnedHandle(handle),
            })
        }
    }

    pub fn serve(self, frame: Arc<Mutex<Frame>>, running: Arc<AtomicBool>) -> Result<()> {
        while running.load(Ordering::Relaxed) {
            let connected = unsafe {
                ConnectNamedPipe(self.handle.0, None).is_ok()
                    || GetLastError() == ERROR_PIPE_CONNECTED
            };
            if !connected {
                std::thread::sleep(Duration::from_millis(20));
                continue;
            }
            let deadline = Instant::now() + Duration::from_secs(2);
            while running.load(Ordering::Relaxed) && Instant::now() < deadline {
                let mut available = 0;
                if unsafe {
                    PeekNamedPipe(self.handle.0, None, 0, None, Some(&mut available), None)
                }
                .is_err()
                {
                    break;
                }
                if available == 0 {
                    std::thread::sleep(Duration::from_millis(10));
                    continue;
                }
                let mut command = [0u8; 1];
                let mut read = 0;
                if unsafe { ReadFile(self.handle.0, Some(&mut command), Some(&mut read), None) }
                    .is_err()
                    || read != 1
                {
                    break;
                }
                let payload = match command[0] {
                    b'S' => serde_json::to_vec(
                        &*frame.lock().map_err(|_| anyhow!("Snapshot poisoned"))?,
                    )?,
                    b'Q' => {
                        running.store(false, Ordering::Relaxed);
                        b"{}".to_vec()
                    }
                    _ => b"{\"error\":\"Unknown request\"}".to_vec(),
                };
                if payload.len() <= 4 * 1024 * 1024 {
                    let mut written = 0;
                    let _ = unsafe {
                        WriteFile(self.handle.0, Some(&payload), Some(&mut written), None)
                    };
                    // Give the transaction reader time to consume the response;
                    // nonblocking pipes never let a stalled client hold the worker.
                    while Instant::now() < deadline {
                        let mut remaining = 0;
                        if unsafe {
                            PeekNamedPipe(self.handle.0, None, 0, None, Some(&mut remaining), None)
                        }
                        .is_err()
                        {
                            break;
                        }
                        std::thread::sleep(Duration::from_millis(10));
                    }
                }
                break;
            }
            unsafe {
                let _ = DisconnectNamedPipe(self.handle.0);
            }
        }
        Ok(())
    }
}
