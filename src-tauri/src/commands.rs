use serde::Serialize;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::thread;
use std::time::{Duration, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::{AppState, FileStamp};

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
    pub file: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceChangedEvent {
    pub workspace: String,
    pub changed_files: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportWrite {
    pub path: String,
    pub directory: String,
    pub filename: String,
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
    sync_watcher_snapshot(state, &canonical);
    save_config(&state.config_path, &state.app_key, &canonical)?;
    Ok(info(app, state))
}

pub fn snapshot_workspace_json(workspace: &Path) -> BTreeMap<String, FileStamp> {
    let mut snapshot = BTreeMap::new();
    let Ok(entries) = fs::read_dir(workspace) else {
        return snapshot;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|value| value.to_str()) else {
            continue;
        };
        if name.starts_with('.') {
            continue;
        }
        if path.extension().and_then(|ext| ext.to_str()) != Some("json") {
            continue;
        }
        let Ok(metadata) = fs::metadata(&path) else {
            continue;
        };
        let modified_ns = metadata
            .modified()
            .ok()
            .and_then(|modified| modified.duration_since(UNIX_EPOCH).ok())
            .map(|duration| duration.as_nanos())
            .unwrap_or(0);
        snapshot.insert(
            name.to_string(),
            FileStamp {
                modified_ns,
                len: metadata.len(),
            },
        );
    }
    snapshot
}

fn diff_snapshots(
    previous: &BTreeMap<String, FileStamp>,
    current: &BTreeMap<String, FileStamp>,
) -> Vec<String> {
    let mut changed = Vec::new();
    for (name, stamp) in current {
        if previous.get(name) != Some(stamp) {
            changed.push(name.clone());
        }
    }
    for name in previous.keys() {
        if !current.contains_key(name) {
            changed.push(name.clone());
        }
    }
    changed.sort();
    changed
}

fn sync_watcher_snapshot(state: &AppState, workspace: &Path) {
    let snapshot = snapshot_workspace_json(workspace);
    if let Ok(mut watcher) = state.watcher.lock() {
        watcher.watched_dir = Some(workspace.to_path_buf());
        watcher.snapshot = snapshot;
    }
}

pub fn spawn_workspace_watcher(app: AppHandle) {
    const POLL_INTERVAL: Duration = Duration::from_millis(400);
    const SETTLE_DELAY: Duration = Duration::from_millis(120);

    thread::spawn(move || loop {
        thread::sleep(POLL_INTERVAL);

        let state = app.state::<AppState>();
        let workspace = state
            .workspace
            .lock()
            .ok()
            .and_then(|guard| guard.clone())
            .filter(|path| path.is_dir());
        let Some(workspace) = workspace else {
            continue;
        };

        let current = snapshot_workspace_json(&workspace);
        let needs_emit = {
            let Ok(mut watcher) = state.watcher.lock() else {
                continue;
            };
            if watcher.watched_dir.as_deref() != Some(workspace.as_path()) {
                watcher.watched_dir = Some(workspace.clone());
                watcher.snapshot = current;
                false
            } else {
                watcher.snapshot != current
            }
        };

        if !needs_emit {
            continue;
        }

        // Wait briefly so multi-step writes (truncate + write) settle before
        // notifying the editor.
        thread::sleep(SETTLE_DELAY);
        let settled = snapshot_workspace_json(&workspace);

        let changed_files = {
            let Ok(mut watcher) = state.watcher.lock() else {
                continue;
            };
            if watcher.watched_dir.as_deref() != Some(workspace.as_path()) {
                continue;
            }
            if watcher.snapshot == settled {
                continue;
            }
            let diff = diff_snapshots(&watcher.snapshot, &settled);
            watcher.snapshot = settled;
            diff
        };

        if !changed_files.is_empty() {
            let _ = app.emit(
                "workspace-changed",
                WorkspaceChangedEvent {
                    workspace: workspace.to_string_lossy().into_owned(),
                    changed_files,
                },
            );
        }
    });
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
                        file: current
                            .file_name()
                            .and_then(|name| name.to_str())
                            .unwrap_or(&filename)
                            .to_string(),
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
    sync_watcher_snapshot(&state, &workspace);
    Ok(DiagramWrite {
        modified_at: file_modified_ms(&target),
        file: filename,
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
    sync_watcher_snapshot(&state, &workspace);
    Ok(())
}

fn export_dir_for_workspace(workspace: &Path) -> PathBuf {
    workspace
        .parent()
        .map(|parent| parent.join("export"))
        .unwrap_or_else(|| workspace.join("export"))
}

fn is_windows_reserved_stem(stem: &str) -> bool {
    let upper = stem.to_ascii_uppercase();
    matches!(
        upper.as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    )
}

fn sanitize_export_filename(raw: &str) -> String {
    let candidate = raw
        .trim()
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("")
        .trim();

    let mut cleaned = String::with_capacity(candidate.len());
    for character in candidate.chars() {
        if character.is_control()
            || matches!(
                character,
                '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'
            )
        {
            cleaned.push('-');
        } else {
            cleaned.push(character);
        }
    }

    let trimmed = cleaned
        .trim_end_matches(|character: char| character == ' ' || character == '.')
        .trim_start_matches(' ');

    let normalized = if trimmed.is_empty() {
        "export".to_string()
    } else if trimmed.starts_with('.') {
        let rest = trimmed.trim_start_matches('.');
        if rest.is_empty() {
            "export".to_string()
        } else {
            format!("export.{rest}")
        }
    } else {
        trimmed.to_string()
    };

    let stem = normalized.split('.').next().unwrap_or("");
    if is_windows_reserved_stem(stem) {
        format!("_{normalized}")
    } else {
        normalized
    }
}

fn decode_base64(input: &str) -> Result<Vec<u8>, CommandError> {
    let mut cleaned = Vec::with_capacity(input.len());
    for byte in input.bytes() {
        if !byte.is_ascii_whitespace() {
            cleaned.push(byte);
        }
    }
    if cleaned.is_empty() {
        return Ok(Vec::new());
    }
    if cleaned.len() % 4 != 0 {
        return Err(CommandError::new("Invalid base64 export payload."));
    }

    let mut output = Vec::with_capacity((cleaned.len() / 4) * 3);
    for (chunk_index, chunk) in cleaned.chunks_exact(4).enumerate() {
        let is_last = (chunk_index + 1) * 4 == cleaned.len();
        let mut values = [0u8; 4];
        let mut pad = 0usize;
        for (index, &byte) in chunk.iter().enumerate() {
            if byte == b'=' {
                if !is_last || index < 2 {
                    return Err(CommandError::new("Invalid base64 padding."));
                }
                pad += 1;
                values[index] = 0;
            } else {
                if pad > 0 {
                    return Err(CommandError::new("Invalid base64 padding."));
                }
                values[index] = match byte {
                    b'A'..=b'Z' => byte - b'A',
                    b'a'..=b'z' => byte - b'a' + 26,
                    b'0'..=b'9' => byte - b'0' + 52,
                    b'+' => 62,
                    b'/' => 63,
                    _ => return Err(CommandError::new("Invalid base64 character.")),
                };
            }
        }

        output.push((values[0] << 2) | (values[1] >> 4));
        if pad < 2 {
            output.push((values[1] << 4) | (values[2] >> 2));
        }
        if pad == 0 {
            output.push((values[2] << 6) | values[3]);
        }
    }

    Ok(output)
}

fn write_export_bytes(
    workspace: &Path,
    filename: &str,
    bytes: &[u8],
) -> Result<ExportWrite, CommandError> {
    let export_dir = export_dir_for_workspace(workspace);
    fs::create_dir_all(&export_dir).map_err(|error| {
        CommandError::new(format!("Could not create the export folder: {error}"))
    })?;
    let safe_name = sanitize_export_filename(filename);
    let target = export_dir.join(&safe_name);
    let temp = export_dir.join(format!(
        ".export.{}.{}.tmp",
        std::process::id(),
        chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
    ));
    fs::write(&temp, bytes)
        .map_err(|error| CommandError::new(format!("Could not write the export file: {error}")))?;
    if fs::rename(&temp, &target).is_err() {
        let _ = fs::remove_file(&temp);
        fs::write(&target, bytes).map_err(|error| {
            CommandError::new(format!("Could not save the export file: {error}"))
        })?;
    }
    Ok(ExportWrite {
        path: target.to_string_lossy().into_owned(),
        directory: export_dir.to_string_lossy().into_owned(),
        filename: safe_name,
    })
}

fn reveal_path(path: &Path, label: &str) -> Result<(), CommandError> {
    let command = if cfg!(target_os = "macos") {
        "open"
    } else if cfg!(target_os = "windows") {
        "explorer"
    } else {
        "xdg-open"
    };
    Command::new(command)
        .arg(path)
        .spawn()
        .map_err(|error| CommandError::new(format!("Could not open the {label}: {error}")))?;
    Ok(())
}

#[tauri::command]
pub fn write_export_file(
    state: State<AppState>,
    filename: String,
    text: Option<String>,
    base64: Option<String>,
) -> Result<ExportWrite, CommandError> {
    let workspace = workspace_path(&state)
        .ok_or_else(|| CommandError::new("Choose a workspace folder first."))?;
    let bytes = match (text, base64) {
        (Some(text), None) => text.into_bytes(),
        (None, Some(encoded)) => decode_base64(&encoded)?,
        _ => {
            return Err(CommandError::new(
                "Provide either text or base64 export contents.",
            ));
        }
    };
    write_export_bytes(&workspace, &filename, &bytes)
}

#[tauri::command]
pub fn reveal_workspace(state: State<AppState>) -> Result<(), CommandError> {
    let workspace = workspace_path(&state)
        .ok_or_else(|| CommandError::new("Choose a workspace folder first."))?;
    reveal_path(&workspace, "workspace")
}

#[tauri::command]
pub fn reveal_export_dir(state: State<AppState>) -> Result<(), CommandError> {
    let workspace = workspace_path(&state)
        .ok_or_else(|| CommandError::new("Choose a workspace folder first."))?;
    let export_dir = export_dir_for_workspace(&workspace);
    fs::create_dir_all(&export_dir).map_err(|error| {
        CommandError::new(format!("Could not create the export folder: {error}"))
    })?;
    reveal_path(&export_dir, "export folder")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn export_dir_is_sibling_of_drawdb_directory() {
        let workspace = PathBuf::from("/tmp/my-backend-project/DrawDB");
        assert_eq!(
            export_dir_for_workspace(&workspace),
            PathBuf::from("/tmp/my-backend-project/export")
        );
    }

    #[test]
    fn sanitize_export_filename_guards_paths_and_illegal_chars() {
        assert_eq!(
            sanitize_export_filename("orders_2026-12-12T05:04:37.sql"),
            "orders_2026-12-12T05-04-37.sql"
        );
        assert_eq!(sanitize_export_filename("../../etc/passwd"), "passwd");
        assert_eq!(sanitize_export_filename(".sql"), "export.sql");
        assert_eq!(sanitize_export_filename(".."), "export");
        assert_eq!(sanitize_export_filename("   "), "export");
        assert_eq!(sanitize_export_filename("CON.sql"), "_CON.sql");
        assert_eq!(sanitize_export_filename("schema.sql."), "schema.sql");
    }

    #[test]
    fn decode_base64_handles_binary_and_padding() {
        assert_eq!(decode_base64("").unwrap(), Vec::<u8>::new());
        assert_eq!(decode_base64("Zg==").unwrap(), b"f");
        assert_eq!(decode_base64("Zm8=").unwrap(), b"fo");
        assert_eq!(decode_base64("Zm9v").unwrap(), b"foo");
        assert_eq!(
            decode_base64("iVBORw0KGgo=").unwrap(),
            vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]
        );
        assert!(decode_base64("abc").is_err());
        assert!(decode_base64("ab=c").is_err());
        assert!(decode_base64("a*bc").is_err());
    }

    #[test]
    fn write_export_bytes_creates_sibling_export_folder_and_writes_file() {
        let root = std::env::temp_dir().join(format!(
            "drawdb-export-test-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ));
        let workspace = root.join("DrawDB");
        fs::create_dir_all(&workspace).unwrap();

        let written = write_export_bytes(
            &workspace,
            "orders:v1.sql",
            b"CREATE TABLE orders (id INT);",
        )
        .unwrap();

        let expected_dir = root.join("export");
        let expected_path = expected_dir.join("orders-v1.sql");
        assert_eq!(written.directory, expected_dir.to_string_lossy());
        assert_eq!(written.path, expected_path.to_string_lossy());
        assert_eq!(written.filename, "orders-v1.sql");
        assert_eq!(
            fs::read(&expected_path).unwrap(),
            b"CREATE TABLE orders (id INT);"
        );

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn workspace_snapshot_tracks_json_changes_and_ignores_temp_files() {
        let root = std::env::temp_dir().join(format!(
            "drawdb-watch-test-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ));
        fs::create_dir_all(&root).unwrap();

        let schema = root.join("orders.json");
        fs::write(&schema, r#"{"diagramId":"a","tables":[]}"#).unwrap();
        fs::write(root.join(".orders.tmp"), "temp").unwrap();
        fs::write(root.join("notes.txt"), "ignored").unwrap();

        let first = snapshot_workspace_json(&root);
        assert_eq!(first.len(), 1);
        assert!(first.contains_key("orders.json"));

        // Modify existing JSON file (different size guarantees stamp change)
        fs::write(&schema, r#"{"diagramId":"a","tables":[{"id":1}]}"#).unwrap();
        let added = root.join("billing.json");
        fs::write(&added, r#"{"diagramId":"b","tables":[]}"#).unwrap();

        let second = snapshot_workspace_json(&root);
        assert_eq!(
            diff_snapshots(&first, &second),
            vec!["billing.json".to_string(), "orders.json".to_string()]
        );

        fs::remove_file(&added).unwrap();
        let third = snapshot_workspace_json(&root);
        assert_eq!(
            diff_snapshots(&second, &third),
            vec!["billing.json".to_string()]
        );

        let _ = fs::remove_dir_all(&root);
    }
}
