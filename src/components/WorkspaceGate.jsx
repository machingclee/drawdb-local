import { useEffect, useState } from "react";
import {
  bootstrapWorkspace,
  chooseWorkspace,
  isTauri,
  prepareWorkspace,
  claimDefaultWorkspace,
} from "../utils/workspace";

function Splash({ label }) {
  return (
    <div className="flex h-screen items-center justify-center bg-slate-50 text-slate-700">
      <div className="flex flex-col items-center gap-4">
        <div className="h-9 w-9 animate-spin rounded-full border-2 border-slate-200 border-t-emerald-500" />
        <p className="text-sm text-slate-500">{label}</p>
      </div>
    </div>
  );
}

function WorkspaceSetup({ info, onReady }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const finish = async (nextInfo) => {
    if (!nextInfo?.workspace) return;
    await prepareWorkspace();
    onReady(nextInfo);
  };

  const choose = async () => {
    setBusy(true);
    setError("");
    try {
      const next = await chooseWorkspace();
      if (next) await finish(next);
    } catch (err) {
      setError(err?.error || err?.message || String(err));
    } finally {
      setBusy(false);
    }
  };

  const useDefault = async () => {
    setBusy(true);
    setError("");
    try {
      const next = await claimDefaultWorkspace();
      if (next) await finish(next);
    } catch (err) {
      setError(err?.error || err?.message || String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-6 text-slate-900">
      <div className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-8 shadow-xl">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-emerald-600">
          drawDB local
        </p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">
          Choose a workspace folder
        </h1>
        <p className="mt-3 text-sm leading-6 text-slate-600">
          Every diagram is saved as a plain JSON file in this folder. Point it
          at a git repository if you want version history, or use the default
          folder.
        </p>

        <div className="mt-6 rounded-xl border border-slate-200 bg-slate-50 p-4">
          <p className="text-xs uppercase tracking-wider text-slate-500">
            Default workspace
          </p>
          <p className="mt-1 break-all font-mono text-sm text-slate-700">
            {info.defaultWorkspace}
          </p>
        </div>

        {error ? (
          <p className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
            {error}
          </p>
        ) : null}

        <div className="mt-6 flex flex-wrap gap-3">
          <button
            className="rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-60"
            onClick={choose}
            disabled={busy}
          >
            {busy ? "Opening…" : "Choose folder…"}
          </button>
          <button
            className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:border-slate-400 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-60"
            onClick={useDefault}
            disabled={busy}
          >
            Use default folder
          </button>
        </div>

        <p className="mt-5 text-xs leading-5 text-slate-500">
          Files are written automatically as you edit. You can move the folder
          or commit it with git at any time.
        </p>
      </div>
    </div>
  );
}

export default function WorkspaceGate({ children }) {
  const [info, setInfo] = useState(null);
  const [ready, setReady] = useState(!isTauri());
  const [error, setError] = useState("");

  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    (async () => {
      try {
        let next = await bootstrapWorkspace();
        if (cancelled) return;

        // Portable distribution: on first launch try to create the workspace
        // beside this copy of the app/exe automatically. If that location is
        // read-only (e.g. /Applications), fall back to the folder picker.
        if (next.needsWorkspace) {
          try {
            const automatic = await claimDefaultWorkspace();
            if (automatic?.workspace) next = automatic;
          } catch {
            // Keep next as-is and show the setup screen.
          }
        }

        setInfo(next);
        if (!next.needsWorkspace) {
          await prepareWorkspace();
          if (!cancelled) setReady(true);
        }
      } catch (err) {
        if (!cancelled) setError(err?.error || err?.message || String(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (!isTauri()) return children;

  if (error) {
    return (
      <div className="flex h-screen items-center justify-center bg-slate-50 p-8 text-slate-900">
        <div className="max-w-lg">
          <h1 className="text-xl font-semibold">
            Could not start DrawDB Local
          </h1>
          <p className="mt-2 text-sm text-rose-600">{error}</p>
        </div>
      </div>
    );
  }

  if (!info || (!ready && info.needsWorkspace)) {
    if (info?.needsWorkspace) {
      return (
        <WorkspaceSetup
          info={info}
          onReady={(next) => {
            setInfo(next);
            setReady(true);
          }}
        />
      );
    }
    return <Splash label="Opening your workspace…" />;
  }

  if (!ready) return <Splash label="Loading diagrams…" />;

  return children;
}
