use lumetally_core::AppTraffic;
use serde::Serialize;

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppMetadata {
    pub publisher: Option<String>,
    pub version: Option<String>,
    pub description: Option<String>,
    pub product_name: Option<String>,
}

#[derive(Clone, Serialize)]
pub struct AppView {
    #[serde(flatten)]
    pub traffic: AppTraffic,
    #[serde(flatten)]
    pub metadata: AppMetadata,
}

pub fn describe(traffic: AppTraffic) -> AppView {
    let metadata = traffic.path.as_deref().map(load).unwrap_or_default();
    AppView { traffic, metadata }
}

#[cfg(not(windows))]
pub fn load(_path: &str) -> AppMetadata {
    AppMetadata::default()
}

#[cfg(windows)]
pub fn load(path: &str) -> AppMetadata {
    use std::{
        collections::HashMap,
        sync::{Mutex, OnceLock},
    };
    // Never resolve a network share in response to a UI metadata request.
    if path.starts_with("\\\\") || !std::path::Path::new(path).is_absolute() {
        return AppMetadata::default();
    }
    let Ok(stat) = std::fs::metadata(path) else {
        return AppMetadata::default();
    };
    if !stat.is_file() {
        return AppMetadata::default();
    }
    type Entry = (u64, Option<std::time::SystemTime>, AppMetadata);
    static CACHE: OnceLock<Mutex<HashMap<String, Entry>>> = OnceLock::new();
    let key = path.to_lowercase();
    let cache = CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    let fingerprint = (stat.len(), stat.modified().ok());
    if let Ok(cache) = cache.lock() {
        if let Some((len, modified, value)) = cache.get(&key) {
            if (*len, *modified) == fingerprint {
                return value.clone();
            }
        }
    }
    let value = read_version(path).unwrap_or_default();
    if let Ok(mut cache) = cache.lock() {
        if cache.len() < 1024 || cache.contains_key(&key) {
            cache.insert(key, (fingerprint.0, fingerprint.1, value.clone()));
        }
    }
    value
}

#[cfg(windows)]
fn read_version(path: &str) -> Option<AppMetadata> {
    use lumetally_core::windows::wide;
    use windows::{
        core::PCWSTR,
        Win32::Storage::FileSystem::{
            GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW,
        },
    };
    let path = wide(path);
    unsafe {
        let size = GetFileVersionInfoSizeW(PCWSTR(path.as_ptr()), None);
        if size == 0 || size > 4 * 1024 * 1024 {
            return None;
        }
        let mut bytes = vec![0u8; size as usize];
        GetFileVersionInfoW(PCWSTR(path.as_ptr()), None, size, bytes.as_mut_ptr().cast()).ok()?;
        let query = |name: &str, characters: bool| -> Option<&[u8]> {
            let name = wide(name);
            let mut pointer = std::ptr::null_mut();
            let mut length = 0;
            if !VerQueryValueW(
                bytes.as_ptr().cast(),
                PCWSTR(name.as_ptr()),
                &mut pointer,
                &mut length,
            )
            .as_bool()
            {
                return None;
            }
            let length = (length as usize).checked_mul(if characters { 2 } else { 1 })?;
            let offset = (pointer as usize).checked_sub(bytes.as_ptr() as usize)?;
            if offset.checked_add(length)? > bytes.len() {
                return None;
            }
            Some(&bytes[offset..offset + length])
        };
        let mut translations: Vec<String> = query(r"\VarFileInfo\Translation", false)
            .unwrap_or_default()
            .as_chunks::<4>()
            .0
            .iter()
            .map(|row| {
                format!(
                    "{:04x}{:04x}",
                    u16::from_le_bytes([row[0], row[1]]),
                    u16::from_le_bytes([row[2], row[3]])
                )
            })
            .collect();
        translations.extend(["040904b0".into(), "040904e4".into()]);
        let value = |field: &str| {
            translations.iter().find_map(|translation| {
                let raw = query(&format!(r"\StringFileInfo\{translation}\{field}"), true)?;
                let units: Vec<u16> = raw
                    .as_chunks::<2>()
                    .0
                    .iter()
                    .map(|b| u16::from_le_bytes([b[0], b[1]]))
                    .take_while(|c| *c != 0)
                    .collect();
                let text = String::from_utf16_lossy(&units).trim().to_owned();
                (!text.is_empty()).then_some(text)
            })
        };
        Some(AppMetadata {
            publisher: value("CompanyName"),
            version: value("FileVersion"),
            description: value("FileDescription"),
            product_name: value("ProductName"),
        })
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn reads_version_resources_without_running_the_executable() {
        let root = std::env::var("SystemRoot").unwrap();
        let result = load(&format!(r"{root}\System32\cmd.exe"));
        assert!(result
            .publisher
            .as_deref()
            .is_some_and(|p| p.contains("Microsoft")));
        assert!(result.version.as_deref().is_some_and(|v| !v.is_empty()));
        assert!(result.description.is_some());
    }

    #[test]
    fn metadata_fidelity_exposes_product_names_as_separate_metadata() {
        let root = std::env::var("SystemRoot").unwrap();
        let result = load(&format!(r"{root}\System32\cmd.exe"));
        let serialized = serde_json::to_value(result).unwrap();
        assert!(serialized["productName"]
            .as_str()
            .is_some_and(|name| !name.trim().is_empty()));
    }

    #[test]
    fn refuses_remote_paths_and_tolerates_missing_files() {
        assert_eq!(
            load(r"\\example.invalid\share\app.exe"),
            AppMetadata::default()
        );
        assert_eq!(
            load(r"C:\no-such-lumetally-app.exe"),
            AppMetadata::default()
        );
    }
}
