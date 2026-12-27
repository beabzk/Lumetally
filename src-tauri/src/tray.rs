use crate::capture::{CaptureStatus, CaptureView};
use lumetally_core::Frame;
use std::sync::Mutex;
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct LiveRates {
    pub download: f64,
    pub upload: f64,
}

impl LiveRates {
    pub fn between(previous: Option<&Frame>, next: &Frame) -> Self {
        let Some(previous) = previous else {
            return Self::default();
        };
        if previous.session_id != next.session_id
            || next.sequence <= previous.sequence
            || next.timestamp <= previous.timestamp
        {
            return Self::default();
        }
        let sum = |frame: &Frame| {
            frame.apps.iter().fold((0u128, 0u128), |(down, up), app| {
                (
                    down + u128::from(app.download_bytes),
                    up + u128::from(app.upload_bytes),
                )
            })
        };
        let (before_down, before_up) = sum(previous);
        let (down, up) = sum(next);
        let seconds = (next.timestamp - previous.timestamp) as f64 / 1_000.0;
        Self {
            download: down.saturating_sub(before_down) as f64 / seconds,
            upload: up.saturating_sub(before_up) as f64 / seconds,
        }
    }
}

#[derive(Eq, PartialEq)]
pub struct TrayPresentation {
    pub tooltip: String,
    pub status: String,
    pub capture_label: String,
    pub capture_enabled: bool,
}

pub fn presentation(capture: &CaptureView, rates: LiveRates) -> TrayPresentation {
    let status = match capture.capture_status {
        CaptureStatus::Stopped => "Monitoring stopped",
        CaptureStatus::Running => "Monitoring",
        CaptureStatus::Starting => "Starting…",
        CaptureStatus::Stopping => "Stopping…",
        CaptureStatus::Error => "Collector offline",
    };
    let rates = if capture.connected {
        rates
    } else {
        LiveRates::default()
    };
    let down = byte_rate(rates.download);
    let up = byte_rate(rates.upload);
    let capture_label = match capture.capture_status {
        CaptureStatus::Starting => "Starting monitoring…",
        CaptureStatus::Stopping => "Stopping monitoring…",
        _ if capture.connected => "Stop monitoring",
        _ => "Start monitoring",
    };
    TrayPresentation {
        tooltip: format!(
            "Lumetally · {status}\n↓ {down}   ↑ {up}\nClick to open · Right-click for controls"
        ),
        status: format!("{status} · ↓ {down} · ↑ {up}"),
        capture_label: capture_label.into(),
        capture_enabled: !matches!(
            capture.capture_status,
            CaptureStatus::Starting | CaptureStatus::Stopping
        ),
    }
}

fn byte_rate(bytes: f64) -> String {
    let units = ["B/s", "KB/s", "MB/s", "GB/s", "TB/s"];
    let mut value = bytes.max(0.0);
    let mut unit = 0;
    while value >= 1024.0 && unit < units.len() - 1 {
        value /= 1024.0;
        unit += 1;
    }
    if value.fract() < 0.05 || value >= 100.0 {
        format!("{value:.0} {}", units[unit])
    } else {
        format!("{value:.1} {}", units[unit])
    }
}

pub fn icon_rgba(status: CaptureStatus) -> Vec<u8> {
    use image::{
        imageops::{resize, FilterType},
        Rgba, RgbaImage,
    };
    let mut image = RgbaImage::new(128, 128);
    let state = match status {
        CaptureStatus::Running => [30, 182, 119, 255],
        CaptureStatus::Stopped => [151, 161, 168, 255],
        CaptureStatus::Starting | CaptureStatus::Stopping => [226, 173, 94, 255],
        CaptureStatus::Error => [235, 113, 105, 255],
    };
    let points = [
        (6.0f64, 16.0f64),
        (11.0, 16.0),
        (14.0, 9.0),
        (19.0, 23.0),
        (23.0, 16.0),
        (27.0, 16.0),
    ];
    for (x, y, pixel) in image.enumerate_pixels_mut() {
        let (x, y) = ((f64::from(x) + 0.5) / 4.0, (f64::from(y) + 0.5) / 4.0);
        let inside = |inset: f64| {
            let center_x = x.clamp(8.0, 24.0);
            let center_y = y.clamp(8.0, 24.0);
            (x - center_x).hypot(y - center_y) <= 6.0 - inset
        };
        if inside(0.0) {
            *pixel = Rgba(if inside(1.0) {
                [38, 44, 48, 255]
            } else {
                [170, 188, 199, 255]
            });
        }
        if points.windows(2).any(|segment| {
            let ((ax, ay), (bx, by)) = (segment[0], segment[1]);
            let t = (((x - ax) * (bx - ax) + (y - ay) * (by - ay))
                / ((bx - ax).powi(2) + (by - ay).powi(2)))
            .clamp(0.0, 1.0);
            (x - ax - t * (bx - ax)).hypot(y - ay - t * (by - ay)) <= 1.2
        }) {
            *pixel = Rgba([222, 235, 241, 255]);
        }
        let dot = (x - 25.5).hypot(y - 25.5);
        if dot < 4.5 {
            *pixel = Rgba([38, 44, 48, 255]);
        }
        if dot < 3.25 {
            *pixel = Rgba(state);
        }
    }
    resize(&image, 32, 32, FilterType::Lanczos3).into_raw()
}

pub struct NativeTray {
    status: MenuItem<tauri::Wry>,
    capture: MenuItem<tauri::Wry>,
    last: Mutex<(Option<TrayPresentation>, Option<CaptureStatus>)>,
}

impl NativeTray {
    pub fn install(app: &tauri::App) -> tauri::Result<Self> {
        let initial = presentation(&CaptureView::default(), LiveRates::default());
        let status = MenuItem::with_id(app, "status", &initial.status, false, None::<&str>)?;
        let show = MenuItem::with_id(app, "show", "Open Lumetally", true, None::<&str>)?;
        let capture = MenuItem::with_id(app, "capture", "Start monitoring", true, None::<&str>)?;
        let settings = MenuItem::with_id(app, "settings", "Settings", true, None::<&str>)?;
        let quit = MenuItem::with_id(app, "quit", "Quit Lumetally", true, None::<&str>)?;
        let first_separator = PredefinedMenuItem::separator(app)?;
        let last_separator = PredefinedMenuItem::separator(app)?;
        let menu = Menu::with_items(
            app,
            &[
                &status,
                &first_separator,
                &show,
                &capture,
                &settings,
                &last_separator,
                &quit,
            ],
        )?;
        TrayIconBuilder::with_id("lumetally")
            .icon(tauri::image::Image::new_owned(
                icon_rgba(CaptureStatus::Stopped),
                32,
                32,
            ))
            .tooltip(&initial.tooltip)
            .menu(&menu)
            .show_menu_on_left_click(false)
            .on_tray_icon_event(|tray, event| {
                if matches!(
                    event,
                    TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } | TrayIconEvent::DoubleClick {
                        button: MouseButton::Left,
                        ..
                    }
                ) {
                    crate::desktop::restore_main(tray.app_handle(), false);
                }
            })
            .on_menu_event(|app, event| match event.id.as_ref() {
                "show" => crate::desktop::restore_main(app, false),
                "settings" => crate::desktop::restore_main(app, true),
                "capture" => {
                    let connected =
                        crate::desktop::capture_snapshot(app).is_ok_and(|state| state.connected);
                    let app = app.clone();
                    tauri::async_runtime::spawn(async move {
                        let _ = crate::desktop::change_capture(
                            app,
                            if connected {
                                crate::capture::CaptureAction::Stop
                            } else {
                                crate::capture::CaptureAction::Start
                            },
                        )
                        .await;
                    });
                }
                "quit" => crate::desktop::request_quit(app),
                _ => {}
            })
            .build(app)?;
        Ok(Self {
            status,
            capture,
            last: Mutex::new((Some(initial), Some(CaptureStatus::Stopped))),
        })
    }

    // Called on the UI thread; cache updates avoid unnecessary shell icon churn.
    pub fn update(
        &self,
        app: &tauri::AppHandle,
        capture: &CaptureView,
        rates: LiveRates,
    ) -> Result<(), String> {
        let next = presentation(capture, rates);
        let mut last = self.last.lock().map_err(|error| error.to_string())?;
        if last.0.as_ref() != Some(&next) {
            if let Some(tray) = app.tray_by_id("lumetally") {
                tray.set_tooltip(Some(&next.tooltip))
                    .map_err(|error| error.to_string())?;
            }
            self.status
                .set_text(&next.status)
                .map_err(|error| error.to_string())?;
            self.capture
                .set_text(&next.capture_label)
                .map_err(|error| error.to_string())?;
            self.capture
                .set_enabled(next.capture_enabled)
                .map_err(|error| error.to_string())?;
            last.0 = Some(next);
        }
        if last.1 != Some(capture.capture_status) {
            if let Some(tray) = app.tray_by_id("lumetally") {
                tray.set_icon(Some(tauri::image::Image::new_owned(
                    icon_rgba(capture.capture_status),
                    32,
                    32,
                )))
                .map_err(|error| error.to_string())?;
            }
            last.1 = Some(capture.capture_status);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use lumetally_core::AppTraffic;

    fn frame(session: &str, sequence: u64, timestamp: u64, download: u64, upload: u64) -> Frame {
        Frame {
            session_id: session.into(),
            sequence,
            timestamp,
            apps: vec![AppTraffic {
                download_bytes: download,
                upload_bytes: upload,
                ..Default::default()
            }],
            ..Default::default()
        }
    }

    #[test]
    fn live_tray_rates_use_real_snapshot_elapsed_time_and_reset_at_session_boundaries() {
        let old = frame("one", 1, 1000, 1000, 100);
        let next = frame("one", 2, 3000, 5000, 300);
        assert_eq!(
            LiveRates::between(Some(&old), &next),
            LiveRates {
                download: 2000.0,
                upload: 100.0
            }
        );
        assert_eq!(LiveRates::between(Some(&next), &next), LiveRates::default());
        assert_eq!(
            LiveRates::between(Some(&old), &frame("two", 1, 4000, 100_000, 10_000)),
            LiveRates::default()
        );
        assert_eq!(LiveRates::between(None, &next), LiveRates::default());
        assert_eq!(
            LiveRates::between(Some(&next), &frame("one", 3, 4000, 0, 0)),
            LiveRates::default()
        );
    }

    #[test]
    fn pending_tray_capture_actions_are_disabled_and_tooltips_fit_windows_limits() {
        for status in [CaptureStatus::Starting, CaptureStatus::Stopping] {
            let view = presentation(
                &CaptureView {
                    capture_status: status,
                    ..Default::default()
                },
                LiveRates::default(),
            );
            assert!(!view.capture_enabled);
            assert!(view.tooltip.encode_utf16().count() < 128);
        }
    }

    #[test]
    fn tray_status_exposes_overall_live_rates_and_the_correct_capture_action() {
        let view = presentation(
            &CaptureView {
                connected: true,
                capture_status: CaptureStatus::Running,
                capture_revision: 1,
            },
            LiveRates {
                download: 2_048.0,
                upload: 512.0,
            },
        );
        assert_eq!(view.capture_label, "Stop monitoring");
        assert!(view.tooltip.contains("Monitoring"));
        assert!(view.tooltip.contains("2 KB/s"));
        assert!(view.tooltip.contains("512 B/s"));
        let offline = presentation(
            &CaptureView::default(),
            LiveRates {
                download: 2_048.0,
                upload: 512.0,
            },
        );
        assert_eq!(offline.capture_label, "Start monitoring");
        assert!(!offline.tooltip.contains("2 KB/s"));
    }

    #[test]
    fn the_small_tray_icon_is_nonempty_and_visually_distinguishes_capture_states() {
        let active = icon_rgba(CaptureStatus::Running);
        assert_eq!(active.len(), 32 * 32 * 4);
        assert!(active.as_chunks::<4>().0.iter().any(|pixel| pixel[3] > 0));
        assert_ne!(active, icon_rgba(CaptureStatus::Stopped));
        assert_ne!(active, icon_rgba(CaptureStatus::Starting));
        assert_ne!(
            icon_rgba(CaptureStatus::Error),
            icon_rgba(CaptureStatus::Stopped)
        );
    }
}
