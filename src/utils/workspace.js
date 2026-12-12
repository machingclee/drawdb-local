import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { DB } from "../data/constants";
import { db } from "../data/db";
import { preferredDiagramSource } from "./diagramSync";

// Filesystem mtime, content, and filename of the last version we loaded or
// wrote. A newer mtime whose content differs is an external edit (agent edit,
// git discard, checkout, another editor) and must replace this cache instead
// of the other way around.
const syncedFileMtime = new Map();
const syncedContentKey = new Map();
const syncedFileName = new Map();
let diskRevision = 0;

export function currentDiskRevision() {
  return diskRevision;
}

function bumpDiskRevision() {
  diskRevision += 1;
}

export function diagramContentKey(diagram) {
  const copy = toDiskDiagram(diagram);
  delete copy.lastModified;
  return JSON.stringify(copy);
}

function noteSyncedFile(diagramId, modifiedAt, contentKey, fileName) {
  const mtime = Number(modifiedAt);
  if (diagramId && Number.isFinite(mtime) && mtime > 0) {
    syncedFileMtime.set(diagramId, mtime);
  }
  if (diagramId && contentKey) {
    syncedContentKey.set(diagramId, contentKey);
  }
  if (diagramId && fileName) {
    syncedFileName.set(diagramId, fileName);
  }
}

export function subscribeWorkspaceChanges(handler) {
  if (!isTauri() || typeof handler !== "function") return () => {};
  let disposed = false;
  let unlisten = null;
  listen("workspace-changed", (event) => {
    if (!disposed) handler(event.payload);
  })
    .then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    })
    .catch((error) => {
      console.warn("could not subscribe to workspace changes:", error);
    });
  return () => {
    disposed = true;
    unlisten?.();
  };
}

export function isDiagramFileChanged(error) {
  if (!error) return false;
  if (error.error === "diagram_file_changed") return true;
  const issues = Array.isArray(error.issues) ? error.issues.join(" ") : "";
  const message = `${error.message || ""} ${issues} ${String(error)}`;
  return message.includes("diagram_file_changed");
}

export function isTauri() {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function bootstrapWorkspace() {
  if (!isTauri()) {
    return {
      workspace: null,
      defaultWorkspace: "",
      needsWorkspace: false,
      appVersion: "web",
    };
  }
  return invoke("bootstrap");
}

export async function chooseWorkspace() {
  if (!isTauri()) return null;
  const selected = await open({
    directory: true,
    multiple: false,
    title: "Choose a folder for your drawDB JSON files",
  });
  if (!selected || Array.isArray(selected)) return null;
  return invoke("set_workspace", { path: selected });
}

export async function claimDefaultWorkspace() {
  if (!isTauri()) return null;
  return invoke("use_default_workspace");
}

export async function revealWorkspace() {
  if (!isTauri()) return;
  return invoke("reveal_workspace");
}

function asDate(value) {
  const date = value ? new Date(value) : new Date();
  return Number.isNaN(date.getTime()) ? new Date() : date;
}

function arrayOrEmpty(value) {
  return Array.isArray(value) ? value : [];
}

// Elements used to carry `locked` and `collapsed` flags. The editor no longer
// locks anything and table rows are always expanded, so drop both fields
// whenever a diagram is read or written.
function withoutLegacyFlags(items) {
  return items.map((item) => {
    if (
      !item ||
      typeof item !== "object" ||
      (!("locked" in item) && !("collapsed" in item))
    ) {
      return item;
    }
    const copy = { ...item };
    delete copy.locked;
    delete copy.collapsed;
    return copy;
  });
}

/**
 * drawDB's own JSON export uses `relationships` and `subjectAreas`, while the
 * editor state uses `references` and `areas`. Accept both so existing drawDB
 * exports can be dropped straight into the workspace.
 */
export function fromDiskDiagram(data) {
  if (!data || typeof data !== "object") return null;
  const diagramId = data.diagramId ?? data.id;
  if (!diagramId) return null;

  const transform = data.transform ?? {};
  const pan = data.pan ?? transform.pan ?? { x: 0, y: 0 };
  const zoom = data.zoom ?? transform.zoom ?? 1;

  return {
    diagramId: String(diagramId),
    database: data.database || DB.GENERIC,
    name: data.name || data.title || "Untitled diagram",
    gistId: data.gistId ?? "",
    loadedFromGistId: data.loadedFromGistId ?? "",
    lastModified: asDate(data.lastModified),
    tables: withoutLegacyFlags(arrayOrEmpty(data.tables)),
    references: arrayOrEmpty(data.relationships ?? data.references),
    notes: withoutLegacyFlags(arrayOrEmpty(data.notes)),
    areas: withoutLegacyFlags(arrayOrEmpty(data.subjectAreas ?? data.areas)),
    views: withoutLegacyFlags(arrayOrEmpty(data.views)),
    sqlHeader: data.sqlHeader ?? "",
    pan,
    zoom,
    enums: arrayOrEmpty(data.enums),
    types: arrayOrEmpty(data.types),
  };
}

export function toDiskDiagram(diagram) {
  const lastModified = asDate(diagram.lastModified);
  return {
    formatVersion: 1,
    app: "drawdb-local",
    diagramId: diagram.diagramId,
    database: diagram.database || DB.GENERIC,
    name: diagram.name || "Untitled diagram",
    gistId: diagram.gistId ?? "",
    loadedFromGistId: diagram.loadedFromGistId ?? "",
    lastModified: lastModified.toISOString(),
    tables: withoutLegacyFlags(arrayOrEmpty(diagram.tables)),
    relationships: arrayOrEmpty(diagram.relationships ?? diagram.references),
    notes: withoutLegacyFlags(arrayOrEmpty(diagram.notes)),
    subjectAreas: withoutLegacyFlags(
      arrayOrEmpty(diagram.subjectAreas ?? diagram.areas),
    ),
    views: withoutLegacyFlags(arrayOrEmpty(diagram.views)),
    sqlHeader: diagram.sqlHeader ?? "",
    pan: diagram.pan ?? { x: 0, y: 0 },
    zoom: diagram.zoom ?? 1,
    enums: arrayOrEmpty(diagram.enums),
    types: arrayOrEmpty(diagram.types),
  };
}

function timeOf(value) {
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : 0;
}

async function upsertCachedDiagram(diagram) {
  const record = {
    diagramId: diagram.diagramId,
    database: diagram.database,
    name: diagram.name,
    gistId: diagram.gistId ?? "",
    loadedFromGistId: diagram.loadedFromGistId ?? "",
    lastModified: diagram.lastModified,
    tables: diagram.tables,
    references: diagram.references,
    notes: diagram.notes,
    areas: diagram.areas,
    views: diagram.views,
    sqlHeader: diagram.sqlHeader ?? "",
    pan: diagram.pan,
    zoom: diagram.zoom,
    enums: diagram.enums ?? [],
    types: diagram.types ?? [],
  };
  const updated = await db.diagrams
    .where("diagramId")
    .equals(diagram.diagramId)
    .modify(record);
  if (updated === 0) await db.diagrams.add(record);
}

async function readDiskDiagram(diagramId) {
  if (!isTauri() || !diagramId) return null;
  try {
    const entry = await invoke("read_diagram", { id: diagramId });
    const diagram = fromDiskDiagram(entry?.data);
    if (!diagram) return null;
    return {
      diagram,
      modifiedAt: Number(entry.modifiedAt) || 0,
      file: entry?.file || null,
    };
  } catch {
    return null;
  }
}

/**
 * Read the workspace file when its contents changed outside this process.
 * A newer mtime with the same diagram we last saved (for example `touch`)
 * is recorded and returns null, so unsaved canvas edits are kept.
 * Returns the disk diagram when the file itself has different content.
 *
 * When `force` is true (triggered by the filesystem watcher), content is
 * compared even if the filesystem timestamp did not advance (e.g. a `git
 * checkout` or sub-ms edit).
 */
export async function pullExternalDiagram(diagramId, { force = false } = {}) {
  const disk = await readDiskDiagram(diagramId);
  if (!disk) return null;
  const knownMtime = syncedFileMtime.get(diagramId) ?? 0;
  if (!force && disk.modifiedAt <= knownMtime) return null;

  const diskKey = diagramContentKey(disk.diagram);
  if (diskKey === syncedContentKey.get(diagramId)) {
    noteSyncedFile(diagramId, disk.modifiedAt, diskKey, disk.file);
    return null;
  }

  bumpDiskRevision();
  noteSyncedFile(diagramId, disk.modifiedAt, diskKey, disk.file);
  await upsertCachedDiagram(disk.diagram);
  return disk.diagram;
}

/**
 * Sync the local IndexedDB diagram list with external file additions,
 * deletions, or replacements in `DrawDB/`.
 */
export async function syncExternalWorkspace(activeDiagramId) {
  if (!isTauri()) return { kind: "noop" };

  const stored = await invoke("list_diagrams");
  const diskById = new Map();
  const diskByFile = new Map();
  for (const entry of stored) {
    const diagram = fromDiskDiagram(entry.data);
    if (!diagram) continue;
    const record = {
      diagram,
      modifiedAt: Number(entry.modifiedAt) || 0,
      file: entry.file || null,
    };
    diskById.set(diagram.diagramId, record);
    if (record.file) {
      diskByFile.set(record.file, record);
    }
  }

  const cached = await db.diagrams.toArray();
  const cachedById = new Map(
    cached.map((diagram) => [diagram.diagramId, diagram]),
  );

  // Sync non-active diagrams in IndexedDB so File -> Open reflects additions
  // and edits immediately.
  for (const { diagram, modifiedAt, file } of diskById.values()) {
    const diskKey = diagramContentKey(diagram);
    if (diagram.diagramId === activeDiagramId) {
      continue;
    }
    const existing = cachedById.get(diagram.diagramId);
    if (!existing || diagramContentKey(existing) !== diskKey) {
      await upsertCachedDiagram(diagram);
    }
    noteSyncedFile(diagram.diagramId, modifiedAt, diskKey, file);
  }

  const obsolete = cached
    .filter(
      (diagram) =>
        diagram.diagramId !== activeDiagramId &&
        !diskById.has(diagram.diagramId),
    )
    .map((diagram) => diagram.id);
  if (obsolete.length > 0) {
    await db.diagrams.bulkDelete(obsolete);
  }

  // If the active diagram's file was regenerated with a different diagramId,
  // follow the replacement so the canvas updates seamlessly.
  if (activeDiagramId && !diskById.has(activeDiagramId)) {
    const previousFile = syncedFileName.get(activeDiagramId);
    const replacement = previousFile ? diskByFile.get(previousFile) : null;
    if (replacement) {
      const repKey = diagramContentKey(replacement.diagram);
      bumpDiskRevision();
      noteSyncedFile(
        replacement.diagram.diagramId,
        replacement.modifiedAt,
        repKey,
        replacement.file,
      );
      await upsertCachedDiagram(replacement.diagram);
      await db.diagrams.where("diagramId").equals(activeDiagramId).delete();
      syncedFileMtime.delete(activeDiagramId);
      syncedContentKey.delete(activeDiagramId);
      syncedFileName.delete(activeDiagramId);
      return { kind: "replaced", diagramId: replacement.diagram.diagramId };
    }
  }

  // If no diagram is open yet and an external tool created one in DrawDB/,
  // open the newest one automatically.
  if (!activeDiagramId && diskById.size > 0) {
    const latest = await db.diagrams.orderBy("lastModified").last();
    if (latest?.diagramId) {
      return { kind: "discovered", diagramId: latest.diagramId };
    }
  }

  return { kind: "catalog-synced" };
}

export async function hydrateWorkspace() {
  if (!isTauri()) return { loaded: 0, recovered: 0, latestId: null };

  const stored = await invoke("list_diagrams");
  const diskById = new Map();
  for (const entry of stored) {
    const diagram = fromDiskDiagram(entry.data);
    if (!diagram) continue;
    diskById.set(diagram.diagramId, {
      diagram,
      modifiedAt: Number(entry.modifiedAt) || 0,
      file: entry.file || null,
    });
  }

  const cached = await db.diagrams.toArray();
  const cachedById = new Map(
    cached.map((diagram) => [diagram.diagramId, diagram]),
  );

  // Drop cache entries that no longer exist in this workspace. This keeps the
  // cross-project isolation behaviour without throwing away newer local edits
  // for diagrams that do exist on disk.
  const obsolete = cached
    .filter((diagram) => !diskById.has(diagram.diagramId))
    .map((diagram) => diagram.id);
  if (obsolete.length > 0) {
    await db.diagrams.bulkDelete(obsolete);
  }

  let loaded = 0;
  let recovered = 0;

  for (const { diagram, modifiedAt, file } of diskById.values()) {
    const existing = cachedById.get(diagram.diagramId);
    const diskKey = diagramContentKey(diagram);
    if (!existing) {
      await upsertCachedDiagram(diagram);
      noteSyncedFile(diagram.diagramId, modifiedAt, diskKey, file);
      loaded += 1;
      continue;
    }

    const source = preferredDiagramSource({
      diskModifiedAt: modifiedAt,
      diskLastModified: timeOf(diagram.lastModified),
      cacheLastModified: timeOf(existing.lastModified),
    });
    const cacheKey = diagramContentKey(existing);

    if (source === "cache") {
      // Base the write on the file's current mtime so an external change that
      // landed after list_diagrams is rejected instead of overwritten.
      noteSyncedFile(diagram.diagramId, modifiedAt, null, file);
      if (cacheKey !== diskKey) {
        try {
          await persistDiagram(existing);
          recovered += 1;
        } catch (error) {
          if (isDiagramFileChanged(error)) {
            const external = await pullExternalDiagram(diagram.diagramId);
            if (external) loaded += 1;
          } else {
            console.warn(
              "Could not catch the workspace up with local changes:",
              error,
            );
          }
        }
      } else {
        noteSyncedFile(diagram.diagramId, modifiedAt, cacheKey, file);
      }
      continue;
    }

    if (source === "disk" && cacheKey !== diskKey) {
      await upsertCachedDiagram(diagram);
      loaded += 1;
    }
    noteSyncedFile(diagram.diagramId, modifiedAt, diskKey, file);
  }

  const latest = await db.diagrams.orderBy("lastModified").last();
  return { loaded, recovered, latestId: latest?.diagramId ?? null };
}

export async function prepareWorkspace() {
  const result = await hydrateWorkspace();
  if (
    result.latestId &&
    window.location.pathname !== `/editor/diagrams/${result.latestId}` &&
    !window.location.pathname.startsWith("/editor/diagrams/")
  ) {
    window.history.replaceState(
      null,
      "",
      `/editor/diagrams/${encodeURIComponent(result.latestId)}`,
    );
  }
  return result;
}

export async function persistDiagram(diagram, revision = diskRevision) {
  if (!isTauri() || !diagram?.diagramId) return;
  if (revision !== diskRevision) return;
  const baseModifiedAt = syncedFileMtime.has(diagram.diagramId)
    ? syncedFileMtime.get(diagram.diagramId)
    : null;
  const written = await invoke("write_diagram", {
    diagram: toDiskDiagram(diagram),
    baseModifiedAt,
  });
  if (revision !== diskRevision) return;
  noteSyncedFile(
    diagram.diagramId,
    written?.modifiedAt,
    diagramContentKey(diagram),
    written?.file,
  );
}

export async function deleteWorkspaceDiagram(diagramId) {
  if (!isTauri() || !diagramId) return;
  await invoke("delete_diagram", { id: diagramId });
  syncedFileMtime.delete(diagramId);
  syncedContentKey.delete(diagramId);
  syncedFileName.delete(diagramId);
}
