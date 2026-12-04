mod commands;

use std::path::PathBuf;
use std::sync::Mutex;
use tauri::Manager;

pub struct AppState {
    pub workspace: Mutex<Option<PathBuf>>,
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
            app.manage(AppState {
                workspace: Mutex::new(workspace),
                config_path,
                app_key,
            });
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
        ])
        .run(tauri::generate_context!())
        .expect("error while running DrawDB Local");
}
