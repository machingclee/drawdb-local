# DrawDB Local

A desktop fork of [drawDB](https://github.com/drawdb-io/drawdb) that saves every diagram as a plain JSON file in a folder you choose. No Express server, no browser tab, no account. The UI is intentionally **light mode only**.

The full drawDB editor is retained (tables, relationships, SQL/DBML import and export, migrations, themes, templates, undo/redo), with a Tauri 2 shell and a local workspace layer added on top.

## Run it

Requirements: [Bun](https://bun.sh) and the Rust toolchain (Tauri 2). The checked-in dependencies are pinned to versions that work with Rust 1.91.

```bash
bun install
bun run dev
```

`bun run dev` starts Vite and the native Tauri window.

## Build a desktop app

```bash
# macOS .app (verified)
bun run build:mac
# -> src-tauri/target/release/bundle/macos/DrawDB Local.app

# Optional macOS .dmg
bun run build:mac:dmg

# Windows: a standalone .exe, no installer; run this command on Windows
bun run build:win
# -> src-tauri/target/release/drawdb-local.exe
```

`build:win` passes `--no-bundle`, so Tauri compiles the binary and skips installer packaging entirely — you get a single portable `.exe`, not an NSIS setup wizard. Copy it next to a `DrawDB/` folder and it runs from there; the workspace is created beside the executable on first launch.

The `.exe` uses the system WebView2 runtime rather than embedding a browser. Windows 11 and up-to-date Windows 10 ship it already; on a machine without it the app will not start, and you would need the [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) installed.

Tauri builds on the target operating system. Building the Windows `.exe` from macOS is not supported by this setup, so the command has to run on Windows. The macOS `.app` is about **13.3 MiB**, compared with roughly 85 MiB for a Bun single-file executable, because Tauri uses the system WebView instead of embedding a browser/runtime.

The GitHub Actions workflow inherited from drawDB is not adjusted for Tauri; use a matrix runner if you want automated Mac/Windows artifacts.

## Where diagrams are saved

On first launch the app automatically uses a folder **beside the app copy**:

- macOS: `DrawDB/` next to `DrawDB Local.app` (not inside the signed bundle)
- Windows/Linux: `DrawDB/` next to the executable

```text
my-backend-project/
├── DrawDB Local.app
└── DrawDB/
    └── 548aaef8-....json
```

Every copied app has its own workspace setting, keyed by the executable path, so dropping one `.app` into each backend project keeps their schemas separate. The old folder picker is still available as a fallback when that location is read-only (for example when the app is run from `/Applications`).

**Copy the whole `.app` bundle, not just `Contents/MacOS/drawdb-local`.** Tauri apps are not single-file executables on macOS. On Windows the `.exe` is a single file, but it uses the system WebView2 runtime.

Each diagram becomes one JSON file named from its diagram title:

```text
my-backend-project/DrawDB/orders-schema.json
```

Rename the diagram (for example to `Orders Schema`) and the file is renamed to
`orders-schema.json` on the next autosave. Spaces, punctuation, and letter case
are normalized into a lowercase hyphenated filename. If two diagrams share a
title, the second gets an `-<id8>` suffix. A title with no ASCII letters or
numbers falls back to `diagram.json`.

Files are pretty-printed and use drawDB's portable JSON shape:

```json
{
  "formatVersion": 1,
  "app": "drawdb-local",
  "diagramId": "548aaef8-8d20-490f-8463-738b0399a8ae",
  "database": "postgresql",
  "name": "Orders schema",
  "lastModified": "2026-12-01T03:37:38.632Z",
  "tables": [],
  "relationships": [],
  "notes": [],
  "subjectAreas": [],
  "views": [],
  "sqlHeader": "",
  "pan": { "x": 0, "y": 0 },
  "zoom": 1,
  "enums": [],
  "types": []
}
```

Because it is a normal folder, versioning is just:

```bash
cd ~/DrawDB
git init
git add .
git commit -m "Add schema design"
```

### How persistence works

- drawDB's own editor still writes its working cache to IndexedDB (Dexie).
- On launch, the app clears the shared WebView diagram cache and hydrates from the current workspace's `*.json` files.
- After an edit, a 700 ms debounced autosave writes the current diagram back to a title-derived filename with an atomic temp-file rename. Renaming the diagram renames its file and removes the old one.
- Restarting hydrates the same files; opening drawDB-exported JSON files from another machine also works.
- Deleting a diagram moves its JSON to `~/DrawDB/.trash/`.
- The **Workspace** button in the editor header lets you switch folders. Existing JSON files are never deleted when switching.

The workspace path is remembered per executable in the app config directory. Delete `drawdb-local-config.json` there to reset all copied apps to their portable defaults. The shared WebView cache is cleared of diagrams on every launch, so one project’s diagrams cannot appear in another copied app; JSON is the source of truth.

## What changed from upstream

- Added `src-tauri/` (Tauri 2 + a minimal Rust JSON workspace backend).
- Added `src/utils/workspace.js` and `src/components/WorkspaceGate.jsx`.
- Added first-run folder selection, disk hydration, debounced autosave, disk deletion, and workspace switching.
- Subject areas own their contents: a table or note whose centre sits inside an area joins it (`areaId`), and dragging the area carries every member along. Members are re-evaluated on drop and on area resize, so moving an item in or out updates its membership. Undo restores the whole group in one step.
- Removed the Express-style backend completely; the app has no HTTP server.
- Vendored Bootstrap Icons and Font Awesome locally so the desktop app works offline.
- Changed the root route to the editor and removed the landing page/analytics from the startup path.
- Forced the drawDB editor and first-run screen into light mode; removed the dark-theme toggle and menu options.
- Relationship edges carry no text: the foreign-key constraint name and the `1`/`n` cardinality badges are gone, along with their View toggles. Direction is shown by a single arrowhead pointing from the referencing table (the one holding the foreign key) to the table it references. The FK name itself is still editable from the Relationships tab and still exported to SQL.
- Added `build:mac`, `build:mac:dmg`, and `build:win` scripts.
- Pinned Tauri/Rust crate versions to Rust 1.91-compatible releases.

The original drawDB editor remains the work of the drawDB contributors. See [README.md](README.md) for the upstream project description.

## License and attribution

This fork is distributed under the **GNU Affero General Public License v3.0**, the same license as drawDB (see [LICENSE](LICENSE)). If you distribute a modified version, the corresponding source must remain available under the AGPL.

Upstream: <https://github.com/drawdb-io/drawdb>
Fork point: commit `0d963ec` ("Show full field name on hover in canvas tables").

## Known limitations

- The editor autosaves natively, but the older drawDB export/share buttons still use browser download and network APIs. Native save/open dialogs for those buttons can be added later.
- Cloud sharing and templates that require a drawDB backend are not configured for local use.
- The Windows build must be produced on Windows; no cross-compiled installer is included.
- The bundled Tauri version is intentionally pinned older than the current Tauri release to match Rust 1.91.
