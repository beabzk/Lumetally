use crate::{
    capture::{CaptureAction, CaptureLifecycle, CaptureView, Observation, Transition},
    notifications::{
        popup_placement, DesktopNotification, NotificationQueue, NotificationRequest, Tone,
        WorkArea,
    },
    tray::{LiveRates, NativeTray},
    AppState,
};
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{Emitter, Manager};

pub struct DesktopState {
    pub capture: Mutex<CaptureLifecycle>,
    pub notifications: Mutex<NotificationQueue>,
    pub close_to_tray: AtomicBool,
    pub quitting: AtomicBool,
    pub shutdown_complete: AtomicBool,
    rates: Mutex<LiveRates>,
    tray: NativeTray,
    clock: Instant,
    #[cfg(windows)]
    pub chrome: crate::chrome::NativeChrome,
    #[cfg(windows)]
    collector: Mutex<crate::platform::CollectorControl>,
}

impl DesktopState {
    pub fn now(&self) -> u64 {
        self.clock.elapsed().as_millis().min(u128::from(u64::MAX)) as u64
    }
}

pub fn mica_supported() -> bool {
    #[cfg(windows)]
    {
        use std::ffi::OsString;
        use std::os::windows::ffi::OsStringExt;
        use windows::core::w;
        use windows::Win32::Foundation::ERROR_SUCCESS;
        use windows::Win32::System::Registry::{RegGetValueW, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ};
        let mut buffer = [0u16; 32];
        let mut size = (buffer.len() * 2) as u32;
        let result = unsafe {
            RegGetValueW(
                HKEY_LOCAL_MACHINE,
                w!("SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion"),
                w!("CurrentBuildNumber"),
                RRF_RT_REG_SZ,
                None,
                Some(buffer.as_mut_ptr().cast()),
                Some(&mut size),
            )
        };
        if result != ERROR_SUCCESS {
            return false;
        }
        let length = (size as usize / 2).saturating_sub(1).min(buffer.len());
        let build = OsString::from_wide(&buffer[..length])
            .to_string_lossy()
            .into_owned();
        build
            .trim()
            .parse::<u32>()
            .is_ok_and(|build| build >= 22000)
    }
    #[cfg(not(windows))]
    {
        false
    }
}

pub fn system_text_scale() -> f64 {
    #[cfg(windows)]
    {
        use windows::core::w;
        use windows::Win32::Foundation::ERROR_SUCCESS;
        use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD};
        let mut value: u32 = 100;
        let mut size = std::mem::size_of::<u32>() as u32;
        let result = unsafe {
            RegGetValueW(
                HKEY_CURRENT_USER,
                w!("Software\\Microsoft\\Accessibility"),
                w!("TextScaleFactor"),
                RRF_RT_REG_DWORD,
                None,
                Some((&mut value as *mut u32).cast()),
                Some(&mut size),
            )
        };
        if result == ERROR_SUCCESS {
            (f64::from(value) / 100.0).clamp(1.0, 2.25)
        } else {
            1.0
        }
    }
    #[cfg(not(windows))]
    {
        1.0
    }
}

pub fn install(app: &tauri::App) -> anyhow::Result<()> {
    let tray = NativeTray::install(app)?;
    app.manage(DesktopState {
        capture: Mutex::new(CaptureLifecycle::default()),
        notifications: Mutex::new(NotificationQueue::default()),
        close_to_tray: AtomicBool::new(true),
        quitting: AtomicBool::new(false),
        shutdown_complete: AtomicBool::new(false),
        rates: Mutex::new(LiveRates::default()),
        tray,
        clock: Instant::now(),
        #[cfg(windows)]
        chrome: crate::chrome::NativeChrome::default(),
        #[cfg(windows)]
        collector: Mutex::new(crate::platform::CollectorControl::default()),
    });
    Ok(())
}

pub fn capture_snapshot(app: &tauri::AppHandle) -> Result<CaptureView, String> {
    Ok(app
        .state::<DesktopState>()
        .capture
        .lock()
        .map_err(|error| error.to_string())?
        .snapshot())
}

pub fn publish_capture(app: &tauri::AppHandle) {
    if let Ok(capture) = capture_snapshot(app) {
        let _ = app.emit_to("main", "lumetally://capture", capture);
    }
    refresh_tray(app);
}

fn refresh_tray(app: &tauri::AppHandle) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        let state = handle.state::<DesktopState>();
        let capture = state.capture.lock().map(|capture| capture.snapshot());
        let rates = state.rates.lock().map(|rates| *rates);
        if let (Ok(capture), Ok(rates)) = (capture, rates) {
            if let Err(error) = state.tray.update(&handle, &capture, rates) {
                eprintln!("Tray update: {error}");
            }
        };
    });
}

pub fn restore_main(app: &tauri::AppHandle, settings: bool) {
    if app
        .try_state::<DesktopState>()
        .is_some_and(|state| state.quitting.load(Ordering::Acquire))
    {
        return;
    }
    if let Some(window) = app.get_webview_window("main") {
        let result = window
            .unminimize()
            .and_then(|_| window.show())
            .and_then(|_| window.set_focus());
        if let Err(error) = result {
            notify_error(app, "window-controls", &error.to_string());
        }
        if settings {
            let _ = app.emit_to("main", "lumetally://navigate", "settings");
        }
    }
}

pub async fn change_capture(app: tauri::AppHandle, action: CaptureAction) -> Result<(), String> {
    let ticket = {
        let state = app.state::<DesktopState>();
        if state.quitting.load(Ordering::Acquire) {
            return Err("Lumetally is shutting down.".into());
        }
        let mut capture = state.capture.lock().map_err(|error| error.to_string())?;
        let Some(ticket) = capture.begin(action) else {
            return Ok(());
        };
        ticket
    };
    publish_capture(&app);
    let handle = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        #[cfg(windows)]
        {
            let state = handle.state::<DesktopState>();
            let mut collector = state.collector.lock().map_err(|error| error.to_string())?;
            if state.quitting.load(Ordering::Acquire) && action == CaptureAction::Start {
                return Ok(());
            }
            let owner = handle
                .get_webview_window("main")
                .and_then(|window| window.hwnd().ok())
                .map_or(0, |hwnd| hwnd.0 as usize);
            match action {
                CaptureAction::Start => collector.start(owner),
                CaptureAction::Stop => collector.stop(),
            }
            .map_err(|error| format!("{error:#}"))
        }
        #[cfg(not(windows))]
        {
            let _ = handle;
            Err("The collector requires Windows.".into())
        }
    })
    .await
    .map_err(|error| error.to_string())
    .and_then(|result| result);
    let state = app.state::<DesktopState>();
    let transition = state
        .capture
        .lock()
        .map_err(|error| error.to_string())?
        .complete(ticket, result.clone(), state.now());
    publish_capture(&app);
    if let Some(transition) = transition {
        announce_transition(&app, transition);
    }
    result
}

pub fn notify(app: &tauri::AppHandle, request: NotificationRequest) {
    let Some(state) = app.try_state::<DesktopState>() else {
        return;
    };
    if state.quitting.load(Ordering::Acquire) {
        return;
    }
    let changed = state
        .notifications
        .lock()
        .map(|mut queue| queue.push(request, state.now()))
        .unwrap_or(false);
    if changed {
        sync_notification(app);
    }
}

pub fn notify_error(app: &tauri::AppHandle, scope: &str, message: &str) {
    let title = match scope {
        "capture" => "Unable to change monitoring.",
        "export" => "Unable to export usage.",
        "retention" => "Unable to update history retention.",
        "history-query" => "Unable to load traffic.",
        "history-storage" => "Unable to save traffic history.",
        "window-controls" => "Unable to update the desktop window.",
        "quit" => "Unable to quit Lumetally.",
        "notification-action" => "Unable to open the export folder.",
        _ => "Lumetally needs attention.",
    };
    notify(
        app,
        NotificationRequest {
            key: scope.into(),
            title: title.into(),
            body: message.into(),
            tone: Tone::Error,
            action: None,
        },
    );
}

pub fn resolve_error(app: &tauri::AppHandle, scope: &str) {
    if let Some(state) = app.try_state::<DesktopState>() {
        if let Ok(mut queue) = state.notifications.lock() {
            queue.resolve(scope);
        }
    }
}

fn announce_transition(app: &tauri::AppHandle, transition: Transition) {
    let (title, body, tone) = match transition {
        Transition::Started => {
            resolve_error(app, "capture");
            resolve_error(app, "collector-connection");
            ("Monitoring started.", "Live traffic collection is ready. Closing the window keeps monitoring in the tray.", Tone::Success)
        }
        Transition::Stopped => {
            resolve_error(app, "capture");
            (
                "Monitoring stopped.",
                "Recorded traffic history is still available.",
                Tone::Info,
            )
        }
        Transition::Interrupted => (
            "Monitoring interrupted.",
            "The collector stopped sending fresh snapshots. Recorded history is still available.",
            Tone::Error,
        ),
        Transition::Failed { error, .. } => {
            notify_error(app, "capture", &error);
            return;
        }
    };
    notify(
        app,
        NotificationRequest {
            key: if tone == Tone::Error {
                "collector-connection"
            } else {
                "capture"
            }
            .into(),
            title: title.into(),
            body: body.into(),
            tone,
            action: None,
        },
    );
}

pub fn sync_notification(app: &tauri::AppHandle) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        let state = handle.state::<DesktopState>();
        let payload: Option<DesktopNotification> = if state.quitting.load(Ordering::Acquire) {
            None
        } else {
            state
                .notifications
                .lock()
                .ok()
                .and_then(|queue| queue.current().cloned())
        };
        let Some(window) = handle.get_webview_window("notification") else {
            return;
        };
        if let Some(ref notice) = payload {
            if let Err(error) = position_notification(&handle, &window) {
                eprintln!("Notification placement: {error}");
            }
            let _ = handle.emit_to("notification", "lumetally://notification", Some(notice));
            // The window is focusable=false and focus=false: Tao uses
            // SW_SHOWNOACTIVATE, rather than activating it like a main window.
            if let Err(error) = window.show() {
                eprintln!("Notification display: {error}");
            }
        } else {
            let _ = handle.emit_to(
                "notification",
                "lumetally://notification",
                Option::<DesktopNotification>::None,
            );
            let _ = window.hide();
        }
    });
}

fn position_notification(
    app: &tauri::AppHandle,
    window: &tauri::WebviewWindow,
) -> Result<(), String> {
    let anchor = app
        .tray_by_id("lumetally")
        .and_then(|tray| tray.rect().ok().flatten())
        .map(|rect| {
            let position = rect.position.to_physical::<i32>(1.0);
            let size = rect.size.to_physical::<u32>(1.0);
            (
                position.x + (size.width / 2) as i32,
                position.y + (size.height / 2) as i32,
            )
        });
    let monitor = anchor
        .and_then(|(x, y)| {
            app.monitor_from_point(f64::from(x), f64::from(y))
                .ok()
                .flatten()
        })
        .or_else(|| app.primary_monitor().ok().flatten())
        .ok_or("No desktop monitor available")?;
    let work = monitor.work_area();
    let placement = popup_placement(
        WorkArea {
            x: work.position.x,
            y: work.position.y,
            width: work.size.width,
            height: work.size.height,
        },
        monitor.scale_factor(),
        anchor,
    );
    window
        .set_position(tauri::PhysicalPosition::new(placement.x, placement.y))
        .map_err(|error| error.to_string())?;
    window
        .set_size(tauri::PhysicalSize::new(placement.width, placement.height))
        .map_err(|error| error.to_string())
}

pub fn start_workers(app: &tauri::AppHandle) -> Vec<std::thread::JoinHandle<()>> {
    let sampler_app = app.clone();
    let sampler = std::thread::spawn(move || sample_collector(sampler_app));
    let popup_app = app.clone();
    let popups = std::thread::spawn(move || {
        let running = popup_app.state::<AppState>().running.clone();
        while running.load(Ordering::Acquire) {
            let state = popup_app.state::<DesktopState>();
            let changed = state
                .notifications
                .lock()
                .map(|mut queue| queue.tick(state.now()))
                .unwrap_or(false);
            if changed {
                sync_notification(&popup_app);
            }
            std::thread::sleep(Duration::from_millis(100));
        }
    });
    vec![sampler, popups]
}

fn sample_collector(app: tauri::AppHandle) {
    let running = app.state::<AppState>().running.clone();
    let monitor = app.state::<AppState>().monitor.clone();
    let mut ticks = 0u64;
    while running.load(Ordering::Acquire) {
        let desktop = app.state::<DesktopState>();
        let epoch = desktop
            .capture
            .lock()
            .map(|capture| capture.epoch())
            .unwrap_or(0);
        #[cfg(windows)]
        let response = crate::platform::snapshot();
        #[cfg(not(windows))]
        let response: anyhow::Result<lumetally_core::Frame> =
            Err(anyhow::anyhow!("Windows collector unavailable"));
        let now = lumetally_core::now_ms();
        let mut observation = Observation::Unavailable;
        let mut storage_error = None;
        let mut rates = LiveRates::default();
        if let Ok(mut monitor) = monitor.lock() {
            match response {
                Ok(frame) if frame.sequence > 0 && now.saturating_sub(frame.timestamp) < 5_000 => {
                    observation = Observation::Ready;
                    app.state::<AppState>().enrichment.observe(&frame.dns);
                    rates = LiveRates::between(monitor.frame.as_ref(), &frame);
                    monitor.error = monitor
                        .history
                        .record(&frame)
                        .err()
                        .map(|error| format!("History storage: {error}"));
                    storage_error = monitor.error.clone();
                    monitor.frame = Some(frame);
                }
                Ok(_) => {
                    observation = Observation::Waiting;
                    monitor.error = Some("Waiting for a fresh collector snapshot…".into());
                }
                Err(_) => {
                    monitor.error = None;
                }
            }
            if ticks.is_multiple_of(60) {
                if let Ok(days) = monitor.history.retention_days() {
                    if let Err(error) = monitor
                        .history
                        .prune(now.saturating_sub(u64::from(days) * 86_400_000))
                    {
                        storage_error = Some(format!("History storage: {error}"));
                        monitor.error = storage_error.clone();
                    }
                }
            }
        }
        if let Some(error) = storage_error {
            notify_error(&app, "history-storage", &error);
        } else if matches!(observation, Observation::Ready) {
            resolve_error(&app, "history-storage");
            resolve_error(&app, "collector-connection");
        }
        if let Ok(mut current) = desktop.rates.lock() {
            *current = rates;
        }
        let transition = desktop
            .capture
            .lock()
            .ok()
            .and_then(|mut capture| capture.observe(epoch, observation, desktop.now()));
        publish_capture(&app);
        if let Some(transition) = transition {
            announce_transition(&app, transition);
        }
        ticks += 1;
        // Short sleeps make shutdown responsive without changing sample cadence.
        for _ in 0..10 {
            if !running.load(Ordering::Acquire) {
                break;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
    }
}

pub fn request_quit(app: &tauri::AppHandle) {
    let state = app.state::<DesktopState>();
    if state.quitting.swap(true, Ordering::AcqRel) {
        return;
    }
    if let Ok(mut capture) = state.capture.lock() {
        capture.shutdown();
    }
    if let Ok(mut queue) = state.notifications.lock() {
        queue.clear();
    }
    publish_capture(app);
    sync_notification(app);
    let handle = app.clone();
    std::thread::spawn(move || {
        let state = handle.state::<DesktopState>();
        #[cfg(windows)]
        let result = state
            .collector
            .lock()
            .map_err(|error| error.to_string())
            .and_then(|mut collector| collector.stop().map_err(|error| format!("{error:#}")));
        #[cfg(not(windows))]
        let result: Result<(), String> = Ok(());
        if let Err(error) = result {
            if let Ok(mut capture) = state.capture.lock() {
                capture.cancel_shutdown();
            }
            state.quitting.store(false, Ordering::Release);
            publish_capture(&handle);
            notify_error(&handle, "quit", &error);
            return;
        }
        let app_state = handle.state::<AppState>();
        app_state.running.store(false, Ordering::Release);
        app_state.enrichment.shutdown();
        let workers = app_state
            .workers
            .lock()
            .map(|mut workers| std::mem::take(&mut *workers))
            .unwrap_or_default();
        for worker in workers {
            let _ = worker.join();
        }
        state.shutdown_complete.store(true, Ordering::Release);
        handle.exit(0);
    });
}
