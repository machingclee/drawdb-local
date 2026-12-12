import { invoke } from "@tauri-apps/api/core";
import { saveAs } from "file-saver";
import { isTauri } from "./workspace";

export function formatExportFilename(title, date = new Date()) {
  const safeTitle =
    String(title || "diagram")
      .trim()
      .replace(/[\\/:*?"<>|]+/g, "-") || "diagram";
  const stamp = date.toISOString().replace(/[:.]/g, "-");
  return `${safeTitle}_${stamp}`;
}

export async function revealExportDir() {
  if (!isTauri()) return;
  return invoke("reveal_export_dir");
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () =>
      reject(reader.error || new Error("Could not read export data."));
    reader.onloadend = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const commaIndex = result.indexOf(",");
      resolve(commaIndex === -1 ? "" : result.slice(commaIndex + 1));
    };
    reader.readAsDataURL(blob);
  });
}

export async function exportTextFile(
  text,
  filename,
  mimeType = "text/plain;charset=utf-8",
) {
  const content = String(text ?? "");
  if (!isTauri()) {
    saveAs(new Blob([content], { type: mimeType }), filename);
    return { path: null, directory: null, filename };
  }
  return invoke("write_export_file", { filename, text: content });
}

export async function exportDataUrlFile(dataUrl, filename) {
  if (!isTauri()) {
    saveAs(dataUrl, filename);
    return { path: null, directory: null, filename };
  }
  if (typeof dataUrl !== "string" || !dataUrl.startsWith("data:")) {
    throw new Error("Invalid export data URL.");
  }
  const commaIndex = dataUrl.indexOf(",");
  if (commaIndex === -1) {
    throw new Error("Invalid export data URL.");
  }
  const header = dataUrl.slice(5, commaIndex);
  const payload = dataUrl.slice(commaIndex + 1);
  const isBase64 = header.split(";").includes("base64");

  if (isBase64) {
    return invoke("write_export_file", { filename, base64: payload });
  }
  return invoke("write_export_file", {
    filename,
    text: decodeURIComponent(payload),
  });
}

export async function exportBlobFile(blob, filename) {
  if (!isTauri()) {
    saveAs(blob, filename);
    return { path: null, directory: null, filename };
  }
  const base64 = await blobToBase64(blob);
  return invoke("write_export_file", { filename, base64 });
}

export async function exportBinaryFile(
  data,
  filename,
  mimeType = "application/octet-stream",
) {
  const blob =
    data instanceof Blob ? data : new Blob([data], { type: mimeType });
  return exportBlobFile(blob, filename);
}
