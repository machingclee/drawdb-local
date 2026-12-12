---
name: build-executable
description: Build the DrawDB Local desktop executable and move the packaged binary into executables/. On macOS, runs bun run build:mac and moves src-tauri/target/release/bundle/macos/DrawDB Local.app into executables/mac/. On Windows, runs bun run build:win and moves src-tauri/target/release/drawdb-local.exe into executables/win/. Use when asked to build the executable, update the executable, rebuild the desktop app, or package DrawDB Local.
---

# Build the Executable

Build the DrawDB Local Tauri desktop app from the repository root using Bun and move the resulting artifact into `executables/`.

All paths below are relative to the repository root. Tauri builds for the host OS only (macOS builds must run on macOS; Windows builds must run on Windows).

## macOS

1. Confirm you are running on macOS (`uname -s` is `Darwin`).
2. Run the macOS bundle build from the repo root:

   ```bash
   bun run build:mac
   ```

   This produces `src-tauri/target/release/bundle/macos/DrawDB Local.app`.

3. Replace the bundled app in `executables/mac/`:

   ```bash
   mkdir -p executables/mac
   rm -rf "executables/mac/DrawDB Local.app"
   mv "src-tauri/target/release/bundle/macos/DrawDB Local.app" "executables/mac/DrawDB Local.app"
   ```

   Removing the existing `executables/mac/DrawDB Local.app` before moving is required so `mv` does not nest the new `.app` inside the old directory.

4. Verify the final bundle is in place and not nested:

   ```bash
   ls -ld "executables/mac/DrawDB Local.app"
   test ! -d "executables/mac/DrawDB Local.app/DrawDB Local.app"
   ```

## Windows

1. Confirm you are running on Windows.
2. Run the portable Windows build from the repo root:

   ```powershell
   bun run build:win
   ```

   This produces `src-tauri/target/release/drawdb-local.exe`.

3. Replace the executable in `executables/win/`:

   ```powershell
   New-Item -ItemType Directory -Force -Path "executables/win" | Out-Null
   Move-Item -Force "src-tauri/target/release/drawdb-local.exe" "executables/win/drawdb-local.exe"
   ```

4. Verify the final executable is in place:

   ```powershell
   Get-Item "executables/win/drawdb-local.exe"
   ```
