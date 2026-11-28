use super::*;
use cleartier_config::CloseBehavior;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

pub(super) fn create_tray(app: &tauri::App) -> tauri::Result<()> {
    let name = &app.package_info().name;
    let open = MenuItem::with_id(app, "open", format!("打开 {name}"), true, None::<&str>)?;
    let exit = MenuItem::with_id(app, "exit", format!("退出 {name}"), true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &exit])?;
    let mut builder = TrayIconBuilder::with_id("main-tray")
        .tooltip(name.as_str())
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show(app),
            "exit" => request_exit(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                }
            ) {
                show(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

pub fn second_instance(app: &tauri::AppHandle, args: Vec<String>, _cwd: String) {
    if app.try_state::<Desktop>().is_none() {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            for _ in 0..100 {
                if app.try_state::<Desktop>().is_some() {
                    second_instance(&app, args, String::new());
                    return;
                }
                tokio::time::sleep(std::time::Duration::from_millis(50)).await;
            }
        });
        return;
    }
    if args.iter().any(|arg| arg == "--installer-shutdown") {
        shutdown(app);
    } else {
        show(app);
    }
}

fn request_close(app: &tauri::AppHandle) {
    let desktop = app.state::<Desktop>();
    if desktop.quitting.load(Ordering::SeqCst) {
        return;
    }
    let preferences = desktop.preferences.read().unwrap().clone();
    if preferences.close_behavior == CloseBehavior::Exit
        || !desktop.tray_available.load(Ordering::SeqCst)
    {
        request_exit(app);
    } else if preferences.close_explained {
        if desktop.pending.lock().unwrap().is_none() {
            let _ = window::hide(app);
        }
    } else {
        desktop.request(app, "close");
    }
}
fn request_exit(app: &tauri::AppHandle) {
    let desktop = app.state::<Desktop>();
    if desktop.quitting.load(Ordering::SeqCst)
        || desktop.confirming_exit.swap(true, Ordering::SeqCst)
    {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if app
            .state::<cleartier_core::connections::NetworkManager>()
            .has_active_networks()
            .await
        {
            let handle = app.clone();
            if app
                .run_on_main_thread(move || confirm_exit(&handle))
                .is_ok()
            {
                return;
            }
        } else {
            shutdown(&app);
        }
        app.state::<Desktop>()
            .confirming_exit
            .store(false, Ordering::SeqCst);
    });
}

fn confirm_exit(app: &tauri::AppHandle) {
    let desktop = app.state::<Desktop>();
    if !desktop.quitting.load(Ordering::SeqCst) {
        if window::is_unloaded(app) {
            let handle = app.clone();
            app.dialog()
                .message("所有正在运行和等待恢复的网络都会断开。再次打开后，仅启用了自动连接的网络会尝试连接。")
                .title("退出 ClearTier？")
                .kind(MessageDialogKind::Warning)
                .buttons(MessageDialogButtons::OkCancelCustom(
                    "断开并退出".into(), "取消".into(),
                ))
                .show(move |confirmed| {
                    if confirmed {
                        shutdown(&handle);
                    }
                    handle
                        .state::<Desktop>()
                        .confirming_exit
                        .store(false, Ordering::SeqCst);
                    window::check_unload(&handle);
                });
            return;
        }
        desktop.request(app, "exit");
    }
    desktop.confirming_exit.store(false, Ordering::SeqCst);
}

pub(super) fn shutdown(app: &tauri::AppHandle) {
    let desktop = app.state::<Desktop>();
    if desktop.quitting.swap(true, Ordering::SeqCst) {
        return;
    }
    *desktop.pending.lock().unwrap() = None;
    *desktop.exit_error.write().unwrap() = None;
    desktop.notify(app);
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let result = app
            .state::<cleartier_core::connections::NetworkManager>()
            .shutdown()
            .await;
        let desktop = app.state::<Desktop>();
        if result.is_ok() {
            desktop.exit_ready.store(true, Ordering::SeqCst);
            app.exit(0);
        } else {
            // Keep the UI available if cleanup could not be confirmed. Retrying
            // exit is allowed, while recovery remains suspended.
            desktop.quitting.store(false, Ordering::SeqCst);
            *desktop.exit_error.write().unwrap() = Some("shutdown");
            show(&app);
            desktop.notify(&app);
        }
    });
}

/// Update installation shares the ordinary shutdown barrier, but does not exit
/// until Tauri has launched the verified installer. Downloading never enters it.
pub(crate) async fn prepare_update(
    app: &tauri::AppHandle,
    confirmed: bool,
) -> cleartier_updates::Result<()> {
    let desktop = app.state::<Desktop>();
    let _mutation = desktop.mutation.lock().await;
    if desktop
        .quitting
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err(cleartier_updates::Error::new("busy"));
    }
    let manager = app.state::<cleartier_core::connections::NetworkManager>();
    *desktop.pending.lock().unwrap() = None;
    desktop.notify(app);
    match manager.shutdown_for_update(confirmed).await {
        Ok(true) => {}
        Ok(false) => {
            desktop.quitting.store(false, Ordering::SeqCst);
            desktop.notify(app);
            return Err(cleartier_updates::Error::new("confirmation"));
        }
        Err(_) => {
            desktop.quitting.store(false, Ordering::SeqCst);
            *desktop.exit_error.write().unwrap() = Some("shutdown");
            desktop.notify(app);
            return Err(cleartier_updates::Error::new("cleanup"));
        }
    }
    desktop.exit_ready.store(true, Ordering::SeqCst);
    Ok(())
}

pub(crate) async fn resume_after_update(app: &tauri::AppHandle) {
    let desktop = app.state::<Desktop>();
    let recover = desktop.preferences.read().unwrap().auto_recover;
    app.state::<cleartier_core::connections::NetworkManager>()
        .resume_after_update(recover)
        .await;
    desktop.exit_ready.store(false, Ordering::SeqCst);
    desktop.quitting.store(false, Ordering::SeqCst);
    *desktop.exit_error.write().unwrap() = None;
    desktop.notify(app);
}

fn hide_after_confirmation(app: &tauri::AppHandle, request_id: u64) -> Result<(), &'static str> {
    let desktop = app.state::<Desktop>();
    if desktop.quitting.load(Ordering::SeqCst)
        || !desktop
            .pending
            .lock()
            .unwrap()
            .as_ref()
            .is_some_and(|request| request.id == request_id)
    {
        return Err("stale");
    }
    window::hide(app)?;
    desktop
        .pending
        .lock()
        .unwrap()
        .take_if(|request| request.id == request_id);
    desktop.notify(app);
    Ok(())
}

#[tauri::command]
pub fn desktop_exit(app: tauri::AppHandle) {
    request_exit(&app);
}

#[tauri::command]
pub async fn desktop_respond(
    app: tauri::AppHandle,
    request_id: u64,
    choice: String,
) -> Result<(), &'static str> {
    let desktop = app.state::<Desktop>();
    let _mutation = desktop.mutation.lock().await;
    let pending = desktop.pending.lock().unwrap().clone().ok_or("stale")?;
    if pending.id != request_id {
        return Err("stale");
    }
    match (pending.kind, choice.as_str()) {
        (_, "cancel") => {
            *desktop.pending.lock().unwrap() = None;
            desktop.notify(&app);
        }
        ("close", "background") => {
            if !desktop.tray_available.load(Ordering::SeqCst) {
                return Err("tray");
            }
            let mut preferences = desktop.repository.load().map_err(|_| "preferences")?;
            preferences.close_explained = true;
            desktop
                .repository
                .save(&preferences)
                .map_err(|_| "preferences")?;
            *desktop.preferences.write().unwrap() = preferences;
            let (send, receive) = tokio::sync::oneshot::channel();
            let handle = app.clone();
            app.run_on_main_thread(move || {
                let _ = send.send(hide_after_confirmation(&handle, request_id));
            })
            .map_err(|_| "window")?;
            receive.await.map_err(|_| "window")??;
        }
        ("close", "exit") => {
            *desktop.pending.lock().unwrap() = None;
            request_exit(&app);
        }
        ("exit", "exit") => shutdown(&app),
        _ => return Err("invalid"),
    }
    Ok(())
}

pub fn event(app: &tauri::AppHandle, event: tauri::RunEvent) {
    match event {
        tauri::RunEvent::WindowEvent {
            label,
            event: tauri::WindowEvent::CloseRequested { api, .. },
            ..
        } if label == window::LABEL => {
            api.prevent_close();
            request_close(app);
        }
        tauri::RunEvent::WindowEvent { label, event, .. } if label == window::LABEL => {
            window::on_window_event(app, event)
        }
        tauri::RunEvent::ExitRequested { code, api, .. } => {
            let desktop = app.state::<Desktop>();
            if !desktop.exit_ready.load(Ordering::SeqCst) {
                api.prevent_exit();
                if !window::is_tray_exit_request(app, code) {
                    request_exit(app);
                }
            }
        }
        tauri::RunEvent::Exit => {
            // OS teardown can bypass the normal request; the core also watches
            // its controller and cleans up on pipe EOF or controller death.
            let _ = tauri::async_runtime::block_on(async {
                app.state::<cleartier_core::connections::NetworkManager>()
                    .shutdown()
                    .await
            });
        }
        #[cfg(target_os = "macos")]
        tauri::RunEvent::Reopen { .. } => show(app),
        _ => {}
    }
}
