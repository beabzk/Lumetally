use anyhow::{ensure, Context, Result};
use base64::Engine;
use lumetally_core::windows::wide;
use std::{
    collections::HashMap,
    io::Cursor,
    sync::{Mutex, OnceLock},
};
use windows::{
    core::PCWSTR,
    Win32::{
        Graphics::Gdi::{
            DeleteObject, GetDC, GetDIBits, GetObjectW, ReleaseDC, BITMAP, BITMAPINFO,
            BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS,
        },
        Storage::FileSystem::FILE_FLAGS_AND_ATTRIBUTES,
        UI::{
            Shell::{ExtractIconExW, SHGetFileInfoW, SHFILEINFOW, SHGFI_ICON, SHGFI_SMALLICON},
            WindowsAndMessaging::{DestroyIcon, GetIconInfo, ICONINFO},
        },
    },
};

pub fn load(path: &str) -> Option<String> {
    static CACHE: OnceLock<Mutex<HashMap<String, Option<String>>>> = OnceLock::new();
    let cache = CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    if let Some(cached) = cache.lock().ok()?.get(path) {
        return cached.clone();
    }
    let result = extract(path).ok();
    let mut cache = cache.lock().ok()?;
    if cache.len() < 1024 {
        cache.insert(path.into(), result.clone());
    }
    result
}

fn extract(path: &str) -> Result<String> {
    struct Apartment(bool);
    impl Drop for Apartment {
        fn drop(&mut self) {
            if self.0 {
                unsafe {
                    windows::Win32::System::Com::CoUninitialize();
                }
            }
        }
    }
    let _apartment = Apartment(unsafe {
        windows::Win32::System::Com::CoInitializeEx(
            None,
            windows::Win32::System::Com::COINIT_APARTMENTTHREADED,
        )
        .is_ok()
    });
    ensure!(
        !path.starts_with("\\\\") && std::path::Path::new(path).is_file(),
        "No local executable"
    );
    let path = wide(path);
    unsafe {
        let mut file = SHFILEINFOW::default();
        SHGetFileInfoW(
            PCWSTR(path.as_ptr()),
            FILE_FLAGS_AND_ATTRIBUTES(0),
            Some(&mut file),
            std::mem::size_of::<SHFILEINFOW>() as u32,
            SHGFI_ICON | SHGFI_SMALLICON,
        );
        // Shell lookup can report success without returning an icon. Read the
        // executable's own icon resource when that happens on a worker thread.
        if file.hIcon.is_invalid() {
            ExtractIconExW(PCWSTR(path.as_ptr()), 0, None, Some(&mut file.hIcon), 1);
        }
        ensure!(!file.hIcon.is_invalid(), "No executable icon");
        let mut icon = ICONINFO::default();
        let result = GetIconInfo(file.hIcon, &mut icon);
        let _ = DestroyIcon(file.hIcon);
        result.with_context(|| format!("Cannot inspect shell icon {:?}", file.hIcon))?;
        let result = (|| -> Result<String> {
            let mut bitmap = BITMAP::default();
            ensure!(
                GetObjectW(
                    icon.hbmColor.into(),
                    std::mem::size_of::<BITMAP>() as i32,
                    Some((&mut bitmap as *mut BITMAP).cast())
                ) != 0,
                "No icon bitmap"
            );
            let (width, height) = (bitmap.bmWidth as u32, bitmap.bmHeight.unsigned_abs());
            ensure!(
                width > 0 && height > 0 && width <= 256 && height <= 256,
                "Invalid icon size"
            );
            let mut info = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: width as i32,
                    biHeight: -(height as i32),
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mut pixels = vec![0u8; (width * height * 4) as usize];
            let dc = GetDC(None);
            let lines = GetDIBits(
                dc,
                icon.hbmColor,
                0,
                height,
                Some(pixels.as_mut_ptr().cast()),
                &mut info,
                DIB_RGB_COLORS,
            );
            ReleaseDC(None, dc);
            ensure!(lines != 0, "Cannot read icon pixels");
            let opaque = pixels.as_chunks::<4>().0.iter().all(|p| p[3] == 0);
            for pixel in pixels.as_chunks_mut::<4>().0 {
                pixel.swap(0, 2);
                if opaque {
                    pixel[3] = 255;
                }
            }
            let image = image::RgbaImage::from_raw(width, height, pixels)
                .ok_or_else(|| anyhow::anyhow!("Invalid icon"))?;
            let mut png = Cursor::new(Vec::new());
            image.write_to(&mut png, image::ImageFormat::Png)?;
            Ok(format!(
                "data:image/png;base64,{}",
                base64::engine::general_purpose::STANDARD.encode(png.into_inner())
            ))
        })();
        let _ = DeleteObject(icon.hbmColor.into());
        let _ = DeleteObject(icon.hbmMask.into());
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_windows_executable_icons_on_worker_threads() {
        let windows = std::env::var("SystemRoot").expect("Windows directory");
        let workers: Vec<_> = ["cmd.exe", "notepad.exe"]
            .into_iter()
            .map(|name| {
                let path = format!(r"{windows}\System32\{name}");
                std::thread::spawn(move || {
                    let uri = extract(&path).unwrap_or_else(|error| panic!("{path}: {error:#}"));
                    let png = base64::engine::general_purpose::STANDARD
                        .decode(uri.strip_prefix("data:image/png;base64,").unwrap())
                        .unwrap();
                    let icon = image::load_from_memory(&png).unwrap().into_rgba8();
                    assert!(icon.width() > 0 && icon.height() > 0);
                    assert!(icon.pixels().any(|pixel| pixel[3] > 0));
                })
            })
            .collect();
        for worker in workers {
            worker.join().unwrap();
        }
    }
}
