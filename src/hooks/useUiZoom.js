import { useCallback, useEffect, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { isTauri } from "../utils/workspace";

const STORAGE_KEY = "ui-zoom";
const MIN = 0.6;
const MAX = 1.8;
const STEP = 0.1;

const clamp = (value) =>
  Math.min(MAX, Math.max(MIN, Math.round(value * 100) / 100));

/**
 * Scales the whole interface, like browser zoom, and remembers it between
 * launches. Inside the desktop app this uses the native webview zoom so that
 * hit testing and pointer coordinates keep matching what is drawn; the browser
 * preview falls back to CSS zoom.
 */
export default function useUiZoom() {
  const [uiZoom, setUiZoom] = useState(() => {
    const stored = Number(localStorage.getItem(STORAGE_KEY));
    return stored >= MIN && stored <= MAX ? stored : 1;
  });

  useEffect(() => {
    const applyCssZoom = () => {
      document.documentElement.style.zoom = String(uiZoom);
    };

    localStorage.setItem(STORAGE_KEY, String(uiZoom));
    if (!isTauri()) {
      applyCssZoom();
      return;
    }

    // Older desktop builds may not grant the webview-zoom permission yet; fall
    // back to CSS zoom so the shortcut still does something useful.
    getCurrentWebview()
      .setZoom(uiZoom)
      .then(() => {
        document.documentElement.style.zoom = "";
      })
      .catch(applyCssZoom);
  }, [uiZoom]);

  const zoomBy = useCallback((delta) => {
    setUiZoom((prev) => clamp(prev + delta));
  }, []);

  useEffect(() => {
    const onKeyDown = (event) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      // "=" and "-" are the physical keys; "+" and "_" arrive with shift.
      if (event.key === "=" || event.key === "+") {
        event.preventDefault();
        zoomBy(STEP);
      } else if (event.key === "-" || event.key === "_") {
        event.preventDefault();
        zoomBy(-STEP);
      } else if (event.key === "0") {
        event.preventDefault();
        setUiZoom(1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [zoomBy]);

  return { uiZoom, setUiZoom, zoomBy };
}
