mod state;

use super::*;
use serde::Deserialize;
pub(super) use state::MainWindow;
use state::{Open, WindowSetup};
use std::time::Instant;
use tauri::webview::PageLoadEvent;
use tauri::{LogicalSize, PhysicalPosition, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};

pub(super) const LABEL: &str = "main";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    epoch: u64,
    document: u64,
    revision: u64,
    #[serde(default)]
    route: serde_json::Value,
    protected: bool,
}

#[derive(Clone, Copy)]
struct Geometry {
    position: PhysicalPosition<i32>,
    size: LogicalSize<f64>,
}

impl Geometry {
    fn capture(window: &WebviewWindow) -> tauri::Result<Self> {
        Ok(Self {
            position: window.outer_position()?,
            size: window.inner_size()?.to_logical(window.scale_factor()?),
        })
    }

    fn apply(self, window: &WebviewWindow) {
        let _ = window.set_size(self.size);
        let monitor = window.monitor_from_point(self.position.x.into(), self.position.y.into());
        if let Ok(Some(monitor)) = monitor {
            let area = monitor.work_area();
            let right = area.position.x + area.size.width as i32;
            let bottom = area.position.y + area.size.height as i32;
            // Keep the title bar reachable if the monitor's work area changed.
            let x = self
                .position
                .x
                .clamp(area.position.x, right - area.size.width.min(160) as i32);
            let y = self
                .position
                .y
                .clamp(area.position.y, bottom - area.size.height.min(48) as i32);
            let _ = window.set_position(PhysicalPosition::new(x, y));
        } else {
            let _ = window.center();
        }
    }
}

fn remember_normal_geometry(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window(LABEL)
        && window.is_visible().is_ok_and(|visible| visible)
        && window.is_maximized().is_ok_and(|maximized| !maximized)
        && window.is_minimized().is_ok_and(|minimized| !minimized)
        && let Ok(geometry) = Geometry::capture(&window)
    {
        app.state::<Desktop>()
            .window
            .lock()
            .unwrap()
            .remember_geometry(geometry);
    }
}

fn reveal(window: &WebviewWindow) {
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
}

pub(super) fn show(app: &tauri::AppHandle) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || show_or_create(&handle));
}

fn show_or_create(app: &tauri::AppHandle) {
    let desktop = app.state::<Desktop>();
    if desktop.quitting.load(Ordering::SeqCst) {
        return;
    }
    let action = desktop.window.lock().unwrap().open();
    match action {
        Some(Open::Reveal) => {
            if let Some(window) = app.get_webview_window(LABEL) {
                reveal(&window);
            }
        }
        Some(Open::Create(setup)) => create_async(app, setup),
        None => {}
    }
}

fn create_async(app: &tauri::AppHandle, setup: WindowSetup) {
    // WebView2 creation can deadlock inside a synchronous Windows event callback.
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let epoch = setup.epoch;
        let result = create(&handle, setup);
        let app = handle.clone();
        let _ = handle.run_on_main_thread(move || {
            let desktop = app.state::<Desktop>();
            let current = desktop
                .window
                .lock()
                .unwrap()
                .created(epoch, result.is_ok());
            if !current || desktop.quitting.load(Ordering::SeqCst) {
                return;
            }
            match result {
                Ok(window) => reveal(&window),
                Err(error) => {
                    eprintln!("Could not open ClearTier window: {error}");
                    app.dialog()
                        .message("无法打开 ClearTier 窗口，请重新打开应用。")
                        .title("ClearTier")
                        .kind(MessageDialogKind::Error)
                        .show(|_| {});
                }
            }
        });
    });
}

fn create(app: &tauri::AppHandle, setup: WindowSetup) -> tauri::Result<WebviewWindow> {
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == LABEL)
        .expect("main window configuration");
    let epoch = setup.epoch;
    let route = serde_json::to_string(&setup.route)?;
    let script = format!(
        "window.__CLEARTIER_WINDOW_EPOCH__ = {epoch};\n\
         if (!location.hash) history.replaceState(null, '', '#' + {route});"
    );
    let window = WebviewWindowBuilder::from_config(app, config)?
        .title(&app.package_info().name)
        .initialization_script(script)
        .on_page_load(move |window, payload| {
            if matches!(payload.event(), PageLoadEvent::Started) {
                window
                    .state::<Desktop>()
                    .window
                    .lock()
                    .unwrap()
                    .document_started(epoch);
            }
        })
        .build()?;
    if let Some(geometry) = setup.geometry {
        geometry.apply(&window);
    }
    if setup.maximized {
        let _ = window.maximize();
    }
    Ok(window)
}

// Call on the main thread so the result reflects the native hide operation.
pub(super) fn hide(app: &tauri::AppHandle) -> Result<(), &'static str> {
    let window = app.get_webview_window(LABEL).ok_or("window")?;
    remember_normal_geometry(app);
    let maximized = window.is_maximized().unwrap_or(false);
    window.hide().map_err(|_| "window")?;
    let deadline = app
        .state::<Desktop>()
        .window
        .lock()
        .unwrap()
        .hidden(Instant::now(), maximized);
    if let Some(deadline) = deadline {
        let handle = app.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep_until(deadline.into()).await;
            check_unload(&handle);
        });
    }
    Ok(())
}

pub(crate) struct OperationProtection(tauri::AppHandle);

pub(crate) fn protect_operation(
    app: &tauri::AppHandle,
) -> Result<OperationProtection, &'static str> {
    // Admission and the transition to Destroying share the window-state lock.
    let admitted = app
        .state::<Desktop>()
        .window
        .lock()
        .unwrap()
        .begin_native_operation();
    if admitted {
        Ok(OperationProtection(app.clone()))
    } else {
        Err("window")
    }
}

impl Drop for OperationProtection {
    fn drop(&mut self) {
        let recheck = self
            .0
            .state::<Desktop>()
            .window
            .lock()
            .unwrap()
            .finish_native_operation();
        if recheck {
            check_unload(&self.0);
        }
    }
}

pub(super) fn check_unload(app: &tauri::AppHandle) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || unload_if_ready(&handle));
}

fn unload_if_ready(app: &tauri::AppHandle) {
    let desktop = app.state::<Desktop>();
    if !desktop.tray_available.load(Ordering::SeqCst)
        || desktop.quitting.load(Ordering::SeqCst)
        || desktop.confirming_exit.load(Ordering::SeqCst)
        || desktop.pending.lock().unwrap().is_some()
    {
        return;
    }
    let Some(window) = app.get_webview_window(LABEL) else {
        return;
    };
    let unload = desktop.window.lock().unwrap().begin_unload(Instant::now());
    if unload && window.destroy().is_err() {
        desktop.window.lock().unwrap().destroy_failed();
    }
}

pub(super) fn on_window_event(app: &tauri::AppHandle, event: WindowEvent) {
    match event {
        WindowEvent::Destroyed => {
            let reopen = app.state::<Desktop>().window.lock().unwrap().destroyed();
            if reopen {
                show(app);
            }
        }
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => remember_normal_geometry(app),
        _ => {}
    }
}

pub(super) fn is_tray_exit_request(app: &tauri::AppHandle, code: Option<i32>) -> bool {
    code.is_none()
        && app
            .state::<Desktop>()
            .window
            .lock()
            .unwrap()
            .take_tray_exit_request()
}

pub(super) fn is_unloaded(app: &tauri::AppHandle) -> bool {
    app.state::<Desktop>().window.lock().unwrap().is_unloaded()
}

#[tauri::command]
pub fn desktop_window_document(window: WebviewWindow, epoch: u64) -> Result<u64, &'static str> {
    if window.label() != LABEL {
        return Err("window");
    }
    window
        .state::<Desktop>()
        .window
        .lock()
        .unwrap()
        .document_for(epoch)
        .ok_or("window")
}

#[tauri::command]
pub fn desktop_window_report(
    app: tauri::AppHandle,
    window: WebviewWindow,
    report: Report,
) -> Result<(), &'static str> {
    if window.label() != LABEL {
        return Err("window");
    }
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let desktop = handle.state::<Desktop>();
        let accepted = desktop.window.lock().unwrap().receive_report(report);
        if accepted {
            unload_if_ready(&handle);
        }
    })
    .map_err(|_| "window")
}
