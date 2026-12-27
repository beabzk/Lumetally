//! Small, shared Windows primitives. Owned handles are closed on every path.
use anyhow::{ensure, Result};
use windows::{
    core::PWSTR,
    Win32::{
        Foundation::{CloseHandle, LocalFree, HANDLE, HLOCAL},
        Security::Authorization::ConvertSidToStringSidW,
        Security::{GetTokenInformation, TokenUser, TOKEN_QUERY, TOKEN_USER},
        System::Threading::{GetCurrentProcess, OpenProcessToken},
    },
};

pub struct OwnedHandle(pub HANDLE);
impl Drop for OwnedHandle {
    fn drop(&mut self) {
        unsafe {
            let _ = CloseHandle(self.0);
        }
    }
}

pub fn wide(value: &str) -> Vec<u16> {
    value.encode_utf16().chain(Some(0)).collect()
}

pub fn current_sid() -> Result<String> {
    unsafe {
        let mut token = HANDLE::default();
        OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token)?;
        let token = OwnedHandle(token);
        let mut size = 0;
        let _ = GetTokenInformation(token.0, TokenUser, None, 0, &mut size);
        ensure!(size > 0, "Cannot determine Windows user");
        // usize storage ensures TOKEN_USER alignment.
        let mut buffer = vec![0usize; (size as usize).div_ceil(std::mem::size_of::<usize>())];
        GetTokenInformation(
            token.0,
            TokenUser,
            Some(buffer.as_mut_ptr().cast()),
            size,
            &mut size,
        )?;
        let user = &*(buffer.as_ptr().cast::<TOKEN_USER>());
        let mut sid = PWSTR::null();
        ConvertSidToStringSidW(user.User.Sid, &mut sid)?;
        let result = sid.to_string();
        LocalFree(Some(HLOCAL(sid.0.cast())));
        Ok(result?)
    }
}

pub fn pipe_name(sid: &str) -> Result<String> {
    ensure!(
        sid.starts_with("S-1-")
            && sid.len() < 200
            && sid
                .bytes()
                .all(|c| c.is_ascii_digit() || c == b'-' || c == b'S'),
        "Invalid Windows SID"
    );
    Ok(format!(r"\\.\pipe\Lumetally-v1-{sid}"))
}
