import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  AppWindowMac,
  Check,
  PanelsLeftRight,
  RotateCw,
  X,
} from "lucide-react";

type OpenApp = {
  pid: number;
  name: string;
  bundleId: string | null;
  icon: string | null;
};
const preferred = /^(Claude|Codex|ChatGPT|Cursor|Gemini|Pi)$/i;

function AppIcon({ src }: { src?: string | null }) {
  return src ? (
    <img src={src} alt="" draggable={false} />
  ) : (
    <AppWindowMac aria-hidden="true" />
  );
}

export function AskAgent({
  icon,
  rememberedId,
  initialError,
  close,
  preferenceOnly = false,
  onChoose,
}: {
  icon: string;
  rememberedId?: string;
  initialError?: string;
  close: () => void;
  preferenceOnly?: boolean;
  onChoose: (name: string, bundleId?: string | null) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [apps, setApps] = useState<OpenApp[]>([]);
  const [pid, setPid] = useState<number>();
  const [remember, setRemember] = useState<boolean>();
  const [error, setError] = useState(initialError ?? "");
  const [status, setStatus] = useState<"loading" | "arranging" | "idle">(
    "loading",
  );
  const title = preferenceOnly ? "Chat app" : "Ask agent";
  const busy = status !== "idle";
  const arranging = status === "arranging";
  const saved = apps.find((app) => app.bundleId === rememberedId);
  const selected = apps.find((app) => app.pid === pid) ?? saved ?? apps[0];
  const checked = !!selected?.bundleId && (remember ?? !!saved);

  async function refresh() {
    setStatus("loading");
    try {
      const open = await invoke<OpenApp[]>("agent_apps");
      setApps(
        (preferenceOnly ? open.filter((app) => app.bundleId) : open).sort(
          (a, b) =>
            Number(b.bundleId === rememberedId) -
              Number(a.bundleId === rememberedId) ||
            Number(preferred.test(b.name)) - Number(preferred.test(a.name)) ||
            a.name.localeCompare(b.name),
        ),
      );
    } catch (e) {
      setError(String(e));
    } finally {
      setStatus("idle");
    }
  }
  useEffect(() => {
    dialog.current?.showModal();
    void refresh();
  }, []);

  async function arrange() {
    if (!selected || busy) return;
    setStatus("arranging");
    setError("");
    try {
      await invoke("arrange_agent", { pid: selected.pid, name: selected.name });
      // A one-off fallback when the saved app is closed keeps the preference.
      const forget = saved && selected.bundleId && !checked;
      onChoose(
        selected.name,
        checked ? selected.bundleId : forget ? null : undefined,
      );
    } catch (e) {
      setError(String(e));
      setStatus("idle");
    }
  }

  return (
    <dialog
      ref={dialog}
      className="md-settings md-inspector md-agent"
      aria-label={title}
      onClose={close}
      onCancel={(event) => {
        if (arranging) event.preventDefault();
      }}
    >
      <header>
        <h2>{title}</h2>
        <button
          aria-label="Close app picker"
          disabled={arranging}
          onClick={close}
        >
          <X />
        </button>
      </header>
      <div
        className="md-agent-preview"
        role="img"
        aria-label={`Window preview: Beepky on the left, ${selected?.name ?? "another app"} on the right`}
      >
        <div>
          <AppIcon src={icon} />
          <span>Beepky</span>
        </div>
        <div>
          <AppIcon src={selected?.icon} />
          <span>{selected?.name ?? "App"}</span>
        </div>
      </div>
      <div className="md-row">
        <h3 id="md-agent-choice">Choose an app for the right side</h3>
        <button
          disabled={busy}
          aria-label="Refresh open apps"
          title="Refresh open apps"
          onClick={() => {
            setError("");
            void refresh();
          }}
        >
          <RotateCw />
        </button>
      </div>
      {selected ? (
        <div
          className="md-agent-apps"
          role="radiogroup"
          aria-labelledby="md-agent-choice"
        >
          {apps.map((app) => (
            <label key={app.pid} title={app.name}>
              <input
                type="radio"
                name="agent-app"
                checked={selected.pid === app.pid}
                disabled={busy}
                onChange={() => {
                  setPid(app.pid);
                  setError("");
                }}
              />
              <AppIcon src={app.icon} />
              <span>{app.name}</span>
              {selected.pid === app.pid && <Check aria-hidden="true" />}
            </label>
          ))}
        </div>
      ) : (
        <p role="status">
          {busy
            ? "Loading apps…"
            : "Open Claude, Codex or another app, then refresh the list."}
        </p>
      )}
      {!preferenceOnly && (
        <p>
          macOS requires Accessibility access. Arranging windows won’t share your
          draft or change MCP access.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <footer>
        {preferenceOnly ? (
          rememberedId && (
            <button onClick={() => onChoose("", null)}>Ask every time</button>
          )
        ) : (
          <label title="Skip the picker next time this app is open">
            <input
              type="checkbox"
              checked={checked}
              disabled={busy || !selected?.bundleId}
              onChange={(event) => setRemember(event.target.checked)}
            />
            Remember choice
          </label>
        )}
        <button onClick={close} disabled={arranging}>
          Cancel
        </button>
        {preferenceOnly ? (
          <button
            disabled={!selected || busy}
            onClick={() => onChoose(selected.name, selected.bundleId)}
          >
            Save choice
          </button>
        ) : (
          <button onClick={arrange} disabled={!selected || busy}>
            <PanelsLeftRight /> Arrange windows
          </button>
        )}
      </footer>
    </dialog>
  );
}
