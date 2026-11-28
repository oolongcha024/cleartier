use crate::desktop::window::protect_operation;
use cleartier_config::{Document, Repository, StorageError};
use tauri::State;

const WINDOW_BUSY: StorageError = StorageError {
    code: "busy",
    backup_available: false,
};

#[tauri::command]
pub fn config_load(repository: State<'_, Repository>) -> Result<Document, StorageError> {
    repository.load()
}

#[tauri::command]
pub fn config_save(
    app: tauri::AppHandle,
    document: Document,
    expected_revision: String,
    repository: State<'_, Repository>,
) -> Result<Document, StorageError> {
    let _protection = protect_operation(&app).map_err(|_| WINDOW_BUSY)?;
    repository.save(document, &expected_revision)
}

#[tauri::command]
pub fn config_restore(
    app: tauri::AppHandle,
    repository: State<'_, Repository>,
) -> Result<Document, StorageError> {
    let _protection = protect_operation(&app).map_err(|_| WINDOW_BUSY)?;
    repository.restore()
}
