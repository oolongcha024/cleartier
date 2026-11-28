use crate::desktop::window::protect_operation;
use cleartier_core::{
    connections::{NetworkManager, Operation, RuntimeFrame},
    process::{CoreError, ErrorCode},
};
use tauri::{Manager, State};

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    #[serde(flatten)]
    runtime: RuntimeFrame,
    auto_connect: crate::desktop::auto_connect::Status,
}

#[tauri::command]
pub async fn network_operation(
    app: tauri::AppHandle,
    operation: Operation,
    manager: State<'_, NetworkManager>,
) -> Result<RuntimeFrame, CoreError> {
    if app.state::<crate::desktop::Desktop>().rejects_connections() {
        return Err(CoreError {
            code: ErrorCode::CoreFailure,
            message: "The client is shutting down".into(),
        });
    }
    let _protection = protect_operation(&app).map_err(|_| CoreError {
        code: ErrorCode::CoreFailure,
        message: "The client window is closing".into(),
    })?;
    manager.operate(operation).await
}

#[tauri::command]
pub async fn network_snapshot(
    app: tauri::AppHandle,
    manager: State<'_, NetworkManager>,
) -> Result<Snapshot, CoreError> {
    Ok(Snapshot {
        runtime: manager.snapshot().await?,
        auto_connect: crate::desktop::auto_connect::status(&app),
    })
}
