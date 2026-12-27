use anyhow::{ensure, Context, Result};
use lumetally_core::{
    windows::{current_sid, pipe_name, wide, OwnedHandle},
    Frame,
};
use std::{
    path::Path,
    time::{Duration, Instant},
};
use windows::{
    core::{w, PCWSTR},
    Win32::{
        Foundation::{
            GetLastError, ERROR_FILE_NOT_FOUND, ERROR_PATH_NOT_FOUND, ERROR_PIPE_BUSY,
            ERROR_SEM_TIMEOUT, HWND, WAIT_OBJECT_0,
        },
        System::{
            Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED},
            Pipes::{CallNamedPipeW, WaitNamedPipeW},
            Threading::{OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE},
        },
        UI::{
            Shell::{
                ShellExecuteExW, ShellExecuteW, SEE_MASK_NOASYNC, SEE_MASK_NOCLOSEPROCESS,
                SHELLEXECUTEINFOW,
            },
            WindowsAndMessaging::{SW_HIDE, SW_SHOWNORMAL},
        },
    },
};

pub fn request(command: u8) -> Result<Vec<u8>> {
    let pipe = wide(&pipe_name(&current_sid()?)?);
    let mut buffer = vec![0u8; 4 * 1024 * 1024];
    let mut read = 0;
    unsafe {
        CallNamedPipeW(
            PCWSTR(pipe.as_ptr()),
            Some((&command as *const u8).cast()),
            1,
            Some(buffer.as_mut_ptr().cast()),
            buffer.len() as u32,
            &mut read,
            500,
        )
        .ok()?;
    }
    buffer.truncate(read as usize);
    Ok(buffer)
}

pub fn snapshot() -> Result<Frame> {
    Ok(serde_json::from_slice(&request(b'S')?)?)
}

fn pipe_exists() -> Result<bool> {
    let pipe = wide(&pipe_name(&current_sid()?)?);
    if unsafe { WaitNamedPipeW(PCWSTR(pipe.as_ptr()), 1) }.as_bool() {
        return Ok(true);
    }
    let error = unsafe { GetLastError() };
    match error {
        ERROR_FILE_NOT_FOUND | ERROR_PATH_NOT_FOUND => Ok(false),
        ERROR_SEM_TIMEOUT | ERROR_PIPE_BUSY => Ok(true),
        _ => Err(
            windows::core::Error::from_hresult(windows::core::HRESULT::from_win32(error.0)).into(),
        ),
    }
}

struct ProcessHandle(OwnedHandle);
// Process HANDLEs are kernel references, not thread-affine pointers. This owner
// is only accessed under the collector-control mutex, and is always closed.
unsafe impl Send for ProcessHandle {}

#[derive(Default)]
pub struct CollectorControl {
    process: Option<ProcessHandle>,
}

impl CollectorControl {
    pub fn start(&mut self, owner: usize) -> Result<()> {
        self.attach_existing();
        if pipe_exists()?
            || self.process.as_ref().is_some_and(
                |process| unsafe { WaitForSingleObject(process.0 .0, 0) } != WAIT_OBJECT_0,
            )
        {
            return Ok(());
        }
        self.process = None;
        let executable = std::env::current_exe()?.with_file_name("lumetally-collector.exe");
        ensure!(
            executable.is_file(),
            "Collector executable is missing. Run pnpm collector:build, or reinstall Lumetally."
        );
        let executable = wide(&executable.to_string_lossy());
        let arguments = wide(&format!("--owner {}", current_sid()?));
        let initialized = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) }.is_ok();
        struct Apartment(bool);
        impl Drop for Apartment {
            fn drop(&mut self) {
                if self.0 {
                    unsafe {
                        CoUninitialize();
                    }
                }
            }
        }
        let _apartment = Apartment(initialized);
        let mut info = SHELLEXECUTEINFOW {
            cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
            fMask: SEE_MASK_NOASYNC | SEE_MASK_NOCLOSEPROCESS,
            hwnd: HWND(owner as *mut _),
            lpVerb: w!("runas"),
            lpFile: PCWSTR(executable.as_ptr()),
            lpParameters: PCWSTR(arguments.as_ptr()),
            nShow: SW_HIDE.0,
            ..Default::default()
        };
        // This returns after the elevation decision, not after capture readiness.
        // Holding the control mutex lets Quit wait for a pending elevation and
        // stop a late-launched collector instead of orphaning it.
        unsafe { ShellExecuteExW(&mut info) }.context("Windows did not start the collector. Approve the administrator prompt to enable traffic capture")?;
        if !info.hProcess.is_invalid() {
            self.process = Some(ProcessHandle(OwnedHandle(info.hProcess)));
        }
        Ok(())
    }

    pub fn stop(&mut self) -> Result<()> {
        self.attach_existing();
        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            match request(b'Q') {
                Ok(_) => break,
                Err(_) if !pipe_exists()? => break,
                Err(error) if Instant::now() >= deadline => {
                    return Err(error).context("Could not send the collector shutdown request")
                }
                Err(_) => std::thread::sleep(Duration::from_millis(50)),
            }
        }
        if let Some(process) = &self.process {
            ensure!(unsafe { WaitForSingleObject(process.0.0, 10_000) } == WAIT_OBJECT_0, "The collector has not finished shutting down. Lumetally will stay running; try stopping again.");
        } else {
            let deadline = Instant::now() + Duration::from_secs(5);
            while pipe_exists()? {
                ensure!(
                    Instant::now() < deadline,
                    "The collector is still responding to shutdown. Try stopping again."
                );
                std::thread::sleep(Duration::from_millis(50));
            }
        }
        self.process = None;
        Ok(())
    }

    fn attach_existing(&mut self) {
        if let Ok(frame) = snapshot() {
            if let Some(pid) = frame
                .session_id
                .rsplit('-')
                .next()
                .and_then(|pid| pid.parse::<u32>().ok())
            {
                if let Ok(handle) = unsafe { OpenProcess(PROCESS_SYNCHRONIZE, false, pid) } {
                    self.process = Some(ProcessHandle(OwnedHandle(handle)));
                }
            }
        }
    }
}

pub fn open_export_folder(path: &Path) -> Result<()> {
    let directory = path.parent().context("The export folder is unavailable")?;
    ensure!(directory.is_dir(), "The export folder no longer exists");
    let directory = wide(&directory.to_string_lossy());
    let result = unsafe {
        ShellExecuteW(
            None,
            w!("open"),
            PCWSTR(directory.as_ptr()),
            PCWSTR::null(),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        )
    };
    ensure!(
        result.0 as isize > 32,
        "Windows could not open the export folder"
    );
    Ok(())
}
