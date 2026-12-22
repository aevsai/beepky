import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { PanelsLeftRight, RotateCw, X } from "lucide-react";

type OpenApp = { pid: number; name: string };
const preferred = /^(Claude|Codex|ChatGPT|Cursor|Gemini|Pi)$/i;

export function AskAgent({
  close,
  arranged,
}: {
  close: () => void;
  arranged: (name: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [apps, setApps] = useState<OpenApp[]>([]);
  const [pid, setPid] = useState<number>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const selected = apps.find((app) => app.pid === pid) ?? apps[0];

  async function refresh() {
    setBusy(true);
    setError("");
    try {
      const open = await invoke<OpenApp[]>("agent_apps");
      setApps(
        open.sort(
          (a, b) =>
            Number(preferred.test(b.name)) - Number(preferred.test(a.name)) ||
            a.name.localeCompare(b.name),
        ),
      );
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    dialog.current?.showModal();
    void refresh();
  }, []);

  async function arrange() {
    if (!selected || busy) return;
    setBusy(true);
    setError("");
    try {
      await invoke("arrange_agent", { pid: selected.pid, name: selected.name });
      arranged(selected.name);
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="md-settings md-inspector md-agent"
      aria-label="Ask agent"
      onClose={close}
      onCancel={(event) => {
        if (busy) event.preventDefault();
      }}
    >
      <header>
        <h2>Ask agent</h2>
        <button aria-label="Close app picker" disabled={busy} onClick={close}>
          <X />
        </button>
      </header>
      <p>Keep Beepky on the left and move an open app to the right.</p>
      <div className="md-row">
        <select
          aria-label="Open app"
          disabled={busy || !selected}
          value={selected?.pid ?? ""}
          onChange={(event) => {
            setPid(Number(event.target.value));
            setError("");
          }}
        >
          {!selected && (
            <option value="">{busy ? "Loading…" : "No other apps open"}</option>
          )}
          {apps.map(({ pid, name }) => (
            <option key={pid} value={pid}>
              {name}
            </option>
          ))}
        </select>
        <button
          disabled={busy}
          aria-label="Refresh open apps"
          title="Refresh open apps"
          onClick={refresh}
        >
          <RotateCw />
        </button>
      </div>
      <p>
        {selected
          ? "macOS requires Accessibility access to move windows. This won’t send your draft or change MCP access."
          : "Open Claude, Codex or another app, then refresh the list."}
      </p>
      {error && <p role="alert">{error}</p>}
      <footer>
        <button onClick={close} disabled={busy}>
          Cancel
        </button>
        <button onClick={arrange} disabled={!selected || busy}>
          <PanelsLeftRight /> Arrange windows
        </button>
      </footer>
    </dialog>
  );
}
