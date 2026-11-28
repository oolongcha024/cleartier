use super::*;
use cleartier_config::{ConnectionConfig, Repository};
use cleartier_core::{connections::NetworkManager, process::ErrorCode};
use std::time::Duration;

#[derive(Clone, Copy, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Status {
    #[default]
    Idle,
    Connecting,
    Cancelled,
}

pub(super) async fn run(app: tauri::AppHandle) {
    let desktop = app.state::<Desktop>();
    let repository = app.state::<Repository>();
    let manager = app.state::<NetworkManager>();
    let Ok(document) = repository.load() else {
        return;
    };
    let ids: Vec<_> = document
        .networks
        .into_iter()
        .filter(|network| network.client.auto_connect)
        .map(|network| network.id)
        .collect();
    if ids.is_empty() {
        return;
    }
    while !manager
        .snapshot()
        .await
        .is_ok_and(|frame| frame.health == "ready")
    {
        if desktop.rejects_connections() {
            return;
        }
        tokio::time::sleep(Duration::from_secs(1)).await;
    }
    *desktop.auto_connect.lock().unwrap() = Status::Connecting;
    let mut status = Status::Idle;
    for id in ids {
        if desktop.rejects_connections() {
            break;
        }
        // A setting or saved profile can change while an earlier network starts.
        let Ok(document) = repository.load() else {
            break;
        };
        let Some(network) = document
            .networks
            .into_iter()
            .find(|network| network.id == id && network.client.auto_connect)
        else {
            continue;
        };
        let Ok(config) = serde_json::from_value::<ConnectionConfig>(network.config) else {
            continue;
        };
        if manager
            .start_at_launch(id, config)
            .await
            .is_err_and(|error| error.code == ErrorCode::ElevationCancelled)
        {
            status = Status::Cancelled;
            break;
        }
    }
    *desktop.auto_connect.lock().unwrap() = status;
}

pub(crate) fn status(app: &tauri::AppHandle) -> Status {
    *app.state::<Desktop>().auto_connect.lock().unwrap()
}

#[tauri::command]
pub fn dismiss_auto_connect_notice(app: tauri::AppHandle) {
    let desktop = app.state::<Desktop>();
    let mut status = desktop.auto_connect.lock().unwrap();
    if matches!(*status, Status::Cancelled) {
        *status = Status::Idle;
    }
}
