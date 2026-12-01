import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { DB } from "../data/constants";
import { db } from "../data/db";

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
    tables: arrayOrEmpty(data.tables),
    references: arrayOrEmpty(data.relationships ?? data.references),
    notes: arrayOrEmpty(data.notes),
    areas: arrayOrEmpty(data.subjectAreas ?? data.areas),
    views: arrayOrEmpty(data.views),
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
    tables: arrayOrEmpty(diagram.tables),
    relationships: arrayOrEmpty(diagram.relationships ?? diagram.references),
    notes: arrayOrEmpty(diagram.notes),
    subjectAreas: arrayOrEmpty(diagram.subjectAreas ?? diagram.areas),
    views: arrayOrEmpty(diagram.views),
    sqlHeader: diagram.sqlHeader ?? "",
    pan: diagram.pan ?? { x: 0, y: 0 },
    zoom: diagram.zoom ?? 1,
    enums: arrayOrEmpty(diagram.enums),
    types: arrayOrEmpty(diagram.types),
  };
}

export async function hydrateWorkspace() {
  if (!isTauri()) return { loaded: 0, latestId: null };

  // WebKit's IndexedDB is shared by every copy of an app with the same bundle
  // identifier. Clear the editor cache on launch so one project's app copy
  // cannot show another project's cached diagrams. The JSON workspace is the
  // source of truth and is hydrated immediately below.
  await db.diagrams.clear();

  const stored = await invoke("list_diagrams");
  let loaded = 0;
  for (const entry of stored) {
    const diagram = fromDiskDiagram(entry.data);
    if (!diagram) continue;
    const existing = await db.diagrams
      .where("diagramId")
      .equals(diagram.diagramId)
      .first();
    if (!existing) {
      await db.diagrams.add(diagram);
      loaded += 1;
      continue;
    }
    const diskTime = new Date(diagram.lastModified).getTime();
    const localTime = new Date(existing.lastModified).getTime();
    if (diskTime > localTime) {
      await db.diagrams
        .where("diagramId")
        .equals(diagram.diagramId)
        .modify(diagram);
      loaded += 1;
    }
  }
  const latest = await db.diagrams.orderBy("lastModified").last();
  return { loaded, latestId: latest?.diagramId ?? null };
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

export async function persistDiagram(diagram) {
  if (!isTauri() || !diagram?.diagramId) return;
  await invoke("write_diagram", { diagram: toDiskDiagram(diagram) });
}

export async function deleteWorkspaceDiagram(diagramId) {
  if (!isTauri() || !diagramId) return;
  await invoke("delete_diagram", { id: diagramId });
}
