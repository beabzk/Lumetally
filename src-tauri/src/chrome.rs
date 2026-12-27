use serde::Deserialize;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use windows::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, POINT, WPARAM},
    Graphics::Gdi::ScreenToClient,
    UI::{
        Input::KeyboardAndMouse::{GetCapture, ReleaseCapture, SetCapture},
        Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass},
        WindowsAndMessaging::{
            IsZoomed, ShowWindow, HTMAXBUTTON, SW_MAXIMIZE, SW_RESTORE, WM_CANCELMODE,
            WM_CAPTURECHANGED, WM_LBUTTONUP, WM_NCDESTROY, WM_NCHITTEST, WM_NCLBUTTONDOWN,
            WM_NCLBUTTONUP,
        },
    },
};

#[derive(Clone, Copy, Deserialize)]
pub struct MaximizeBounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl MaximizeBounds {
    pub fn is_valid(&self) -> bool {
        [self.x, self.y, self.width, self.height]
            .iter()
            .all(|value| value.is_finite())
            && self.x >= 0.0
            && self.y >= 0.0
            && self.x + self.width <= 65_536.0
            && self.y + self.height <= 4_096.0
            && (1.0..=128.0).contains(&self.width)
            && (1.0..=128.0).contains(&self.height)
    }
    pub fn hit_test(&self, base: i32, x: i32, y: i32, scale: f64) -> i32 {
        if base != 1 || !self.is_valid() || !scale.is_finite() || scale <= 0.0 {
            return base;
        }
        let (x, y) = (f64::from(x) / scale, f64::from(y) / scale);
        if x >= self.x && x < self.x + self.width && y >= self.y && y < self.y + self.height {
            9
        } else {
            base
        }
    }
}

#[derive(Default)]
pub struct NativeChrome {
    state: Arc<ChromeState>,
}

#[derive(Default)]
struct ChromeState {
    maximize: Mutex<Option<(MaximizeBounds, f64)>>,
    pressed: AtomicBool,
}

const SUBCLASS_ID: usize = 0x4c554349;

impl NativeChrome {
    pub fn install(&self, window: &tauri::WebviewWindow) -> anyhow::Result<()> {
        let hwnd = HWND(window.hwnd()?.0);
        let reference = Arc::into_raw(self.state.clone());
        // The subclass owns one Arc until WM_NCDESTROY. The managed state owns
        // the other, so asynchronous IPC never accesses a freed native pointer.
        if !unsafe { SetWindowSubclass(hwnd, Some(chrome_proc), SUBCLASS_ID, reference as usize) }
            .as_bool()
        {
            unsafe {
                drop(Arc::from_raw(reference));
            }
            anyhow::bail!("Could not install Windows title-bar hit testing");
        }
        Ok(())
    }

    pub fn set_bounds(&self, maximize: Option<MaximizeBounds>, scale: f64) -> anyhow::Result<()> {
        anyhow::ensure!(
            maximize.is_none_or(|bounds| bounds.is_valid())
                && scale.is_finite()
                && (0.5..=8.0).contains(&scale),
            "Invalid window control geometry"
        );
        *self
            .state
            .maximize
            .lock()
            .map_err(|error| anyhow::anyhow!(error.to_string()))? =
            maximize.map(|bounds| (bounds, scale));
        Ok(())
    }
}

unsafe extern "system" fn chrome_proc(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    id: usize,
    reference: usize,
) -> LRESULT {
    let state = &*(reference as *const ChromeState);
    match message {
        WM_NCHITTEST => {
            let base = DefSubclassProc(hwnd, message, wparam, lparam);
            let mut point = POINT {
                x: (lparam.0 as u16 as i16) as i32,
                y: ((lparam.0 >> 16) as u16 as i16) as i32,
            };
            if ScreenToClient(hwnd, &mut point).as_bool() {
                if let Ok(maximize) = state.maximize.lock() {
                    if let Some((bounds, scale)) = *maximize {
                        return LRESULT(
                            bounds.hit_test(base.0 as i32, point.x, point.y, scale) as isize
                        );
                    }
                }
            }
            base
        }
        WM_NCLBUTTONDOWN if wparam.0 == HTMAXBUTTON as usize => {
            state.pressed.store(true, Ordering::Relaxed);
            let _ = SetCapture(hwnd);
            LRESULT(0)
        }
        WM_LBUTTONUP | WM_NCLBUTTONUP if state.pressed.swap(false, Ordering::Relaxed) => {
            // Capturing a nonclient press routes its release as WM_LBUTTONUP.
            // Only a release still over the same button may toggle the window.
            let mut point = POINT {
                x: (lparam.0 as u16 as i16) as i32,
                y: ((lparam.0 >> 16) as u16 as i16) as i32,
            };
            let client_point =
                message == WM_LBUTTONUP || ScreenToClient(hwnd, &mut point).as_bool();
            let inside = client_point
                && state
                    .maximize
                    .lock()
                    .ok()
                    .and_then(|maximize| *maximize)
                    .is_some_and(|(bounds, scale)| {
                        bounds.hit_test(1, point.x, point.y, scale) == HTMAXBUTTON as i32
                    });
            if GetCapture() == hwnd {
                let _ = ReleaseCapture();
            }
            if inside {
                let command = if IsZoomed(hwnd).as_bool() {
                    SW_RESTORE
                } else {
                    SW_MAXIMIZE
                };
                let _ = ShowWindow(hwnd, command);
            }
            LRESULT(0)
        }
        WM_CANCELMODE | WM_CAPTURECHANGED => {
            state.pressed.store(false, Ordering::Relaxed);
            if message == WM_CANCELMODE && GetCapture() == hwnd {
                let _ = ReleaseCapture();
            }
            DefSubclassProc(hwnd, message, wparam, lparam)
        }
        WM_NCDESTROY => {
            let _ = RemoveWindowSubclass(hwnd, Some(chrome_proc), id);
            let result = DefSubclassProc(hwnd, message, wparam, lparam);
            drop(Arc::from_raw(reference as *const ChromeState));
            result
        }
        _ => DefSubclassProc(hwnd, message, wparam, lparam),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_maximize_control_is_a_native_snap_target_at_the_monitor_dpi() {
        let bounds = MaximizeBounds {
            x: 810.0,
            y: 0.0,
            width: 45.0,
            height: 32.0,
        };
        assert!(bounds.is_valid());
        assert_eq!(bounds.hit_test(1, 1030, 20, 1.25), 9);
        assert_eq!(bounds.hit_test(1, 1100, 20, 1.25), 1);
        assert_eq!(bounds.hit_test(1, 1030, 45, 1.25), 1);
    }

    #[test]
    fn native_resize_hit_targets_take_precedence_over_the_maximize_control() {
        let bounds = MaximizeBounds {
            x: 810.0,
            y: 0.0,
            width: 45.0,
            height: 32.0,
        };
        assert!(bounds.is_valid());
        assert_eq!(bounds.hit_test(12, 1030, 1, 1.25), 12);
        assert_eq!(bounds.hit_test(14, 1030, 1, 1.25), 14);
    }

    #[test]
    fn invalid_or_unbounded_ipc_geometry_is_rejected() {
        for bounds in [
            MaximizeBounds {
                x: f64::NAN,
                y: 0.0,
                width: 45.0,
                height: 32.0,
            },
            MaximizeBounds {
                x: 1.0,
                y: 0.0,
                width: -45.0,
                height: 32.0,
            },
            MaximizeBounds {
                x: 1.0,
                y: 0.0,
                width: 1_000_000.0,
                height: 32.0,
            },
        ] {
            assert!(!bounds.is_valid());
        }
    }
}
