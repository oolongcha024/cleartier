use super::*;
use cleartier_core::{connections::NetworkManager, process::CoreController, support::Report};
use tauri_plugin_opener::OpenerExt;

async fn report(app: &tauri::AppHandle) -> Report {
    let manager = app.state::<NetworkManager>();
    let snapshots = manager
        .snapshot()
        .await
        .map_err(|error| error.code)
        .and_then(|frame| {
            if frame.health == "ready" {
                Ok(frame.networks)
            } else {
                Err(frame
                    .error
                    .map(|error| error.code)
                    .unwrap_or(cleartier_core::process::ErrorCode::CoreFailure))
            }
        });
    Report::collect(
        app.package_info().version.to_string(),
        &app.state::<CoreController>().status(),
        snapshots,
        app.state::<cleartier_config::Repository>().load().is_ok(),
        app.state::<Desktop>().repository.load().is_ok(),
        manager.recent_errors().await,
    )
}
#[tauri::command]
pub async fn diagnostics_read(app: tauri::AppHandle) -> Result<Report, &'static str> {
    Ok(report(&app).await)
}

#[tauri::command]
pub async fn logs_open(app: tauri::AppHandle) -> Result<(), &'static str> {
    tauri::async_runtime::spawn_blocking(move || {
        // The caller cannot supply an arbitrary path or external URL.
        let directory = app
            .path()
            .app_local_data_dir()
            .map_err(|_| "io")?
            .join("logs");
        std::fs::create_dir_all(&directory).map_err(|_| "io")?;
        app.opener()
            .open_path(directory.to_string_lossy(), None::<&str>)
            .map_err(|_| "io")
    })
    .await
    .map_err(|_| "io")?
}
