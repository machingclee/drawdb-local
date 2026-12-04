use serde::Serialize;
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use tauri::{AppHandle, Manager, State};

use crate::AppState;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandError {
    pub error: String,
    pub issues: Vec<String>,
}

impl CommandError {
    fn new(message: impl Into<String>) -> Self {
        Self {
            error: message.into(),
            issues: Vec::new(),
        }
    }

    fn file_changed() -> Self {
        Self {
            error: "diagram_file_changed".to_string(),
            issues: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceInfo {
    pub workspace: Option<String>,
    pub default_workspace: String,
    pub needs_workspace: bool,
    pub app_version: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskDiagram {
    pub diagram_id: String,
    pub file: String,
    pub modified_at: u64,
    pub data: Value,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagramWrite {
    pub modified_at: u64,
}

fn portable_default_workspace() -> Option<PathBuf> {
    let executable = std::env::current_exe().ok()?;
    let mut directory = executable.parent()?.to_path_buf();

    #[cfg(target_os = "macos")]
    {
        // Inside a .app bundle the executable is
        // Foo.app/Contents/MacOS/foo. Put the workspace beside Foo.app, not
        // inside the signed bundle.
        if directory.file_name().and_then(|name| name.to_str()) == Some("MacOS") {
            if let Some(contents) = directory.parent() {
                if contents.file_name().and_then(|name| name.to_str()) == Some("Contents") {
                    if let Some(bundle) = contents.parent() {
                        if bundle.extension().and_then(|extension| extension.to_str()) == Some("app") {
                            if let Some(parent) = bundle.parent() {
                                directory = parent.to_path_buf();
                            }
                        }
                    }
                }
            }
        }
    }

    Some(directory.join("DrawDB"))
}

fn default_workspace(app: &AppHandle) -> PathBuf {
    // Debug builds run from target/debug; keep their data out of the build
    // directory. Release builds are portable: data lives beside the app or
    // executable.
    #[cfg(not(debug_assertions))]
    if let Some(path) = portable_default_workspace() {
        return path;
    }

    let base = app
        .path()
        .home_dir()
        .unwrap_or_else(|_| std::env::temp_dir());
    base.join("DrawDB")
}

fn valid_diagram_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 100
        && id
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || character == '_' || character == '-')
}

pub fn read_saved_workspace(config_path: &Path, app_key: &str) -> Option<PathBuf> {
    let text = fs::read_to_string(config_path).ok()?;
    let value: Value = serde_json::from_str(&text).ok()?;
    let path = PathBuf::from(
        value
            .get("workspaces")?
            .get(app_key)?
            .as_str()?,
    );
    if path.is_dir() {
        Some(path)
    } else {
        None
    }
}

fn save_config(
    config_path: &Path,
    app_key: &str,
    workspace: &Path,
) -> Result<(), CommandError> {
    if let Some(parent) = config_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| CommandError::new(format!("Could not create the config folder: {error}")))?;
    }
    let mut root = fs::read_to_string(config_path)
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .unwrap_or_else(|| json!({ "workspaces": {} }));
    if !root.is_object() {
        root = json!({ "workspaces": {} });
    }
    let object = root.as_object_mut().expect("object");
    let workspaces = object
        .entry("workspaces")
        .or_insert_with(|| json!({}));
    if !workspaces.is_object() {
        *workspaces = json!({});
    }
    workspaces
        .as_object_mut()
        .expect("workspaces object")
        .insert(app_key.to_string(), Value::String(workspace.to_string_lossy().into_owned()));
    fs::write(
        config_path,
        format!("{}\n", serde_json::to_string_pretty(&root).unwrap_or_default()),
    )
    .map_err(|error| CommandError::new(format!("Could not save the workspace path: {error}")))
}

fn workspace_path(state: &State<AppState>) -> Option<PathBuf> {
    state
        .workspace
        .lock()
        .ok()
        .and_then(|guard| guard.clone())
        .filter(|path| path.is_dir())
}

fn info(app: &AppHandle, state: &AppState) -> WorkspaceInfo {
    let workspace = state
        .workspace
        .lock()
        .ok()
        .and_then(|guard| guard.clone())
        .filter(|path| path.is_dir());
    let needs_workspace = workspace.is_none();
    WorkspaceInfo {
        workspace: workspace.map(|path| path.to_string_lossy().into_owned()),
        default_workspace: default_workspace(app).to_string_lossy().into_owned(),
        needs_workspace,
        app_version: env!("CARGO_PKG_VERSION").to_string(),
    }
}

fn set_workspace_internal(
    app: &AppHandle,
    state: &State<AppState>,
    path: PathBuf,
) -> Result<WorkspaceInfo, CommandError> {
    fs::create_dir_all(&path)
        .map_err(|error| CommandError::new(format!("Could not create the workspace: {error}")))?;
    let canonical = fs::canonicalize(&path)
        .map_err(|error| CommandError::new(format!("Could not open the workspace: {error}")))?;
    if !canonical.is_dir() {
        return Err(CommandError::new("The selected workspace is not a folder."));
    }
    {
        let mut guard = state
            .workspace
            .lock()
            .map_err(|_| CommandError::new("The workspace state is unavailable."))?;
        *guard = Some(canonical.clone());
    }
    save_config(&state.config_path, &state.app_key, &canonical)?;
    Ok(info(app, state))
}

#[tauri::command]
pub fn bootstrap(app: AppHandle, state: State<AppState>) -> WorkspaceInfo {
    info(&app, &state)
}

#[tauri::command]
pub fn set_workspace(
    app: AppHandle,
    state: State<AppState>,
    path: String,
) -> Result<WorkspaceInfo, CommandError> {
    set_workspace_internal(&app, &state, PathBuf::from(path))
}

#[tauri::command]
pub fn use_default_workspace(
    app: AppHandle,
    state: State<AppState>,
) -> Result<WorkspaceInfo, CommandError> {
    set_workspace_internal(&app, &state, default_workspace(&app))
}

#[tauri::command]
pub fn list_diagrams(state: State<AppState>) -> Result<Vec<DiskDiagram>, CommandError> {
    let workspace = workspace_path(&state)
        .ok_or_else(|| CommandError::new("Choose a workspace folder first."))?;
    let entries = fs::read_dir(&workspace)
        .map_err(|error| CommandError::new(format!("Could not read the workspace: {error}")))?;
    let mut diagrams = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() || path.extension().and_then(|extension| extension.to_str()) != Some("json") {
            continue;
        }
        let Ok(text) = fs::read_to_string(&path) else {
            continue;
        };
        let Ok(data) = serde_json::from_str::<Value>(&text) else {
            continue;
        };
        let Some(diagram_id) = data.get("diagramId").and_then(Value::as_str) else {
            continue;
        };
        if !valid_diagram_id(diagram_id) {
            continue;
        }
        diagrams.push(DiskDiagram {
            diagram_id: diagram_id.to_string(),
            file: path.file_name().and_then(|name| name.to_str()).unwrap_or("").to_string(),
            modified_at: file_modified_ms(&path),
            data,
        });
    }
    diagrams.sort_by(|left, right| {
        let left_time = left.data.get("lastModified").and_then(Value::as_str).unwrap_or("");
        let right_time = right.data.get("lastModified").and_then(Value::as_str).unwrap_or("");
        right_time.cmp(left_time)
    });
    Ok(diagrams)
}

fn slugify_file_stem(value: &str) -> String {
    let mut slug = String::new();
    let mut last_dash = false;
    for character in value.chars() {
        let lower = character.to_ascii_lowercase();
        if lower.is_ascii_alphanumeric() {
            if slug.len() < 64 {
                slug.push(lower);
            }
            last_dash = false;
        } else if !last_dash && !slug.is_empty() && slug.len() < 64 {
            slug.push('-');
            last_dash = true;
        }
    }
    while slug.ends_with('-') {
        slug.pop();
    }
    if slug.is_empty() {
        "diagram".to_string()
    } else {
        slug
    }
}

fn diagram_id_in_file(path: &Path) -> Option<String> {
    let text = fs::read_to_string(path).ok()?;
    let value: Value = serde_json::from_str(&text).ok()?;
    value
        .get("diagramId")
        .and_then(Value::as_str)
        .filter(|id| valid_diagram_id(id))
        .map(str::to_string)
}

fn file_modified_ms(path: &Path) -> u64 {
    fs::metadata(path)
        .and_then(|metadata| metadata.modified())
        .ok()
        .and_then(|modified| modified.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|duration| u64::try_from(duration.as_millis()).unwrap_or(u64::MAX))
        .unwrap_or(0)
}

fn newest_diagram_file(paths: &[PathBuf]) -> Option<&PathBuf> {
    paths.iter().max_by_key(|path| file_modified_ms(path))
}

fn without_last_modified(value: &Value) -> Value {
    let mut copy = value.clone();
    if let Some(object) = copy.as_object_mut() {
        object.remove("lastModified");
    }
    copy
}

fn files_for_diagram(workspace: &Path, id: &str) -> Vec<PathBuf> {
    let Ok(entries) = fs::read_dir(workspace) else {
        return Vec::new();
    };
    entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| {
            path.is_file()
                && path.extension().and_then(|extension| extension.to_str()) == Some("json")
                && diagram_id_in_file(path).as_deref() == Some(id)
        })
        .collect()
}

#[tauri::command]
pub fn read_diagram(state: State<AppState>, id: String) -> Result<DiskDiagram, CommandError> {
    if !valid_diagram_id(&id) {
        return Err(CommandError::new("Invalid diagram id."));
    }
    let workspace = workspace_path(&state)
        .ok_or_else(|| CommandError::new("Choose a workspace folder first."))?;
    let files = files_for_diagram(&workspace, &id);
    let path = newest_diagram_file(&files)
        .ok_or_else(|| CommandError::new("That diagram is not in the workspace."))?;
    let text = fs::read_to_string(path)
        .map_err(|error| CommandError::new(format!("Could not read the diagram: {error}")))?;
    let data = serde_json::from_str::<Value>(&text)
        .map_err(|error| CommandError::new(format!("Could not parse the diagram: {error}")))?;
    let diagram_id = data
        .get("diagramId")
        .and_then(Value::as_str)
        .filter(|diagram_id| valid_diagram_id(diagram_id))
        .ok_or_else(|| CommandError::new("The diagram file has no diagramId."))?;
    Ok(DiskDiagram {
        diagram_id: diagram_id.to_string(),
        file: path
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("")
            .to_string(),
        modified_at: file_modified_ms(path),
        data,
    })
}

#[tauri::command]
pub fn write_diagram(
    state: State<AppState>,
    diagram: Value,
    base_modified_at: Option<u64>,
) -> Result<DiagramWrite, CommandError> {
    let workspace = workspace_path(&state)
        .ok_or_else(|| CommandError::new("Choose a workspace folder first."))?;
    let diagram_id = diagram
        .get("diagramId")
        .and_then(Value::as_str)
        .ok_or_else(|| CommandError::new("The diagram has no diagramId."))?;
    if !valid_diagram_id(diagram_id) {
        return Err(CommandError::new("The diagramId is not a safe filename."));
    }
    let contents = serde_json::to_string_pretty(&diagram)
        .map_err(|error| CommandError::new(format!("Could not serialise the diagram: {error}")))?;

    let declared_name = diagram
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("diagram");
    let base = slugify_file_stem(declared_name);
    let mut filename = format!("{base}.json");
    let candidate = workspace.join(&filename);
    if candidate.exists() && diagram_id_in_file(&candidate).as_deref() != Some(diagram_id) {
        filename = format!(
            "{}-{}.json",
            base,
            &diagram_id[..diagram_id.len().min(8)]
        );
    }
    let target = workspace.join(&filename);

    let existing = files_for_diagram(&workspace, diagram_id);
    // Refuse to overwrite a file that changed after we last read or wrote it
    // (a git discard, checkout, or edit in another program). Skip the write
    // entirely when the diagram body is already what we would save, so opening
    // the app does not dirty a discarded file by bumping lastModified.
    if let Some(current) = newest_diagram_file(&existing) {
        if let Ok(text) = fs::read_to_string(current) {
            if let Ok(on_disk) = serde_json::from_str::<Value>(&text) {
                if without_last_modified(&on_disk) == without_last_modified(&diagram) {
                    return Ok(DiagramWrite {
                        modified_at: file_modified_ms(current),
                    });
                }
            }
        }
        if let Some(base) = base_modified_at {
            if file_modified_ms(current) > base {
                return Err(CommandError::file_changed());
            }
        }
    }
    let temp = workspace.join(format!(
        ".{}.{}.{}.tmp",
        diagram_id,
        std::process::id(),
        chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
    ));
    fs::write(&temp, format!("{contents}\n"))
        .map_err(|error| CommandError::new(format!("Could not write the diagram: {error}")))?;
    if fs::rename(&temp, &target).is_err() {
        let _ = fs::remove_file(&temp);
        fs::write(&target, format!("{contents}\n"))
            .map_err(|error| CommandError::new(format!("Could not save the diagram: {error}")))?;
    }

    // Renaming a diagram should rename its JSON file. Remove any previous file
    // for this diagram id after the new one is safely on disk.
    for old in existing {
        if old != target && old.is_file() {
            let _ = fs::remove_file(old);
        }
    }
    Ok(DiagramWrite {
        modified_at: file_modified_ms(&target),
    })
}

#[tauri::command]
pub fn delete_diagram(state: State<AppState>, id: String) -> Result<(), CommandError> {
    let workspace = workspace_path(&state)
        .ok_or_else(|| CommandError::new("Choose a workspace folder first."))?;
    if !valid_diagram_id(&id) {
        return Err(CommandError::new("Invalid diagram id."));
    }
    let files = files_for_diagram(&workspace, &id);
    if files.is_empty() {
        return Ok(());
    }
    let stamp = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
        .replace([':', '.'], "-");
    let trash = workspace.join(".trash");
    fs::create_dir_all(&trash)
        .map_err(|error| CommandError::new(format!("Could not create trash: {error}")))?;
    for (index, file) in files.into_iter().enumerate() {
        let name = file
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("diagram.json");
        let destination = trash.join(format!("{stamp}-{index}-{name}"));
        fs::rename(&file, destination)
            .map_err(|error| CommandError::new(format!("Could not move the diagram to trash: {error}")))?;
    }
    Ok(())
}

#[tauri::command]
pub fn reveal_workspace(state: State<AppState>) -> Result<(), CommandError> {
    let workspace = workspace_path(&state)
        .ok_or_else(|| CommandError::new("Choose a workspace folder first."))?;
    let command = if cfg!(target_os = "macos") {
        "open"
    } else if cfg!(target_os = "windows") {
        "explorer"
    } else {
        "xdg-open"
    };
    Command::new(command)
        .arg(&workspace)
        .spawn()
        .map_err(|error| CommandError::new(format!("Could not open the workspace: {error}")))?;
    Ok(())
}
