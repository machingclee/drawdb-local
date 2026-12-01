import { createContext, useEffect, useState } from "react";

const defaultSettings = {
  strictMode: false,
  showFieldSummary: true,
  showGrid: true,
  snapToGrid: false,
  showDataTypes: true,
  mode: "light",
  autosave: true,
  showCardinality: true,
  showRelationshipLabels: true,
  showDebugCoordinates: false,
  showComments: false,
};

export const SettingsContext = createContext({
  settings: defaultSettings,
  setSettings: () => {},
});

export default function SettingsContextProvider({ children }) {
  const [settings, setSettings] = useState(() => {
    const savedSettings = localStorage.getItem("settings");
    const baseSettings = savedSettings
      ? { ...defaultSettings, ...JSON.parse(savedSettings) }
      : defaultSettings;

    // DrawDB Local is light-only. Ignore any previously stored dark preference
    // and any ?theme= query parameter.
    return { ...baseSettings, mode: "light" };
  });

  useEffect(() => {
    document.body.setAttribute("theme-mode", "light");
  }, []);

  useEffect(() => {
    if (settings.mode !== "light") {
      setSettings((previous) => ({ ...previous, mode: "light" }));
      return;
    }
    localStorage.setItem("settings", JSON.stringify(settings));
  }, [settings]);

  return (
    <SettingsContext.Provider value={{ settings, setSettings }}>
      {children}
    </SettingsContext.Provider>
  );
}
