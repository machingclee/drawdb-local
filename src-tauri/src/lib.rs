mod commands;

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::Manager;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FileStamp {
    pub modified_ns: u128,
    pub len: u64,
}

#[derive(Debug, Default)]
pub struct WorkspaceWatcherState {
    pub watched_dir: Option<PathBuf>,
    pub snapshot: BTreeMap<String, FileStamp>,
}

pub struct AppState {
    pub workspace: Mutex<Option<PathBuf>>,
    pub watcher: Mutex<WorkspaceWatcherState>,
    pub config_path: PathBuf,
    pub app_key: String,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let config_path = app
                .path()
                .app_config_dir()?
                .join("drawdb-local-config.json");
            let app_key = std::env::current_exe()
                .map(|path| path.to_string_lossy().into_owned())
                .unwrap_or_else(|_| "unknown".to_string());
            let workspace = commands::read_saved_workspace(&config_path, &app_key);
            let initial_watcher = match workspace.as_ref() {
                Some(dir) => WorkspaceWatcherState {
                    watched_dir: Some(dir.clone()),
                    snapshot: commands::snapshot_workspace_json(dir),
                },
                None => WorkspaceWatcherState::default(),
            };
            app.manage(AppState {
                workspace: Mutex::new(workspace),
                watcher: Mutex::new(initial_watcher),
                config_path,
                app_key,
            });
            commands::spawn_workspace_watcher(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::bootstrap,
            commands::set_workspace,
            commands::use_default_workspace,
            commands::list_diagrams,
            commands::read_diagram,
            commands::write_diagram,
            commands::delete_diagram,
            commands::reveal_workspace,
            commands::write_export_file,
            commands::reveal_export_dir,
        ])
        .run(tauri::generate_context!())
        .expect("error while running DrawDB Local");
}
