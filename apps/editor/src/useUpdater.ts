import { useEffect, useEffectEvent, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { check, type Update } from "@tauri-apps/plugin-updater";

export function useUpdater(version: string, mode: string, stream: string) {
  const preview = version.endsWith("-preview");
  const channel = preview
    ? "preview"
    : stream === "Production preview"
      ? "production-preview"
      : "stable";
  const enabled = !!version && import.meta.env.MODE !== "development";
  const [offer, setOffer] = useState<Update | null>(null);
  const [readyChannel, setReadyChannel] = useState("");
  const ready = readyChannel === channel;
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const activeChannel = useRef("");

  useEffect(() => {
    activeChannel.current = channel;
    setOffer(null);
    setReadyChannel("");
    setStatus("");
    return () => {
      activeChannel.current = "";
    };
  }, [channel]);
  useEffect(
    () => () => {
      void offer?.close().catch(console.error);
    },
    [offer],
  );

  async function perform(action: "check" | "download" | "install") {
    if (!enabled || running.current || (ready && action !== "install")) return;
    running.current = true;
    setBusy(true);
    try {
      let update = offer;
      if (action === "install") {
        if (!update || !ready) return;
        setStatus("Installing update…");
        await update.install();
        // NSIS exits on its own. macOS and Linux need an explicit relaunch.
        await invoke("quit", { restart: true });
        return;
      }
      if (action === "check") {
        setStatus("Checking for updates…");
        update = await check({
          headers: { "X-Beepky-Update-Stream": channel },
          timeout: 20_000,
        });
        if (activeChannel.current !== channel) {
          await update?.close();
          return;
        }
        setOffer(update);
        if (!update) {
          setStatus("Beepky is up to date.");
          return;
        }
        setStatus(`Beepky ${update.version} is available.`);
        if (mode !== "Download automatically") return;
        action = "download";
      }
      if (!update) return;
      setStatus(`Downloading Beepky ${update.version}…`);
      await update.download(undefined, { timeout: 120_000 });
      setReadyChannel(channel);
      setStatus(`Beepky ${update.version} is ready to install.`);
    } catch (error) {
      console.error(`Update ${action} failed`, error);
      setStatus(
        action === "check"
          ? "Could not check for updates. Try again."
          : `Could not ${action} the update. Try again.`,
      );
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  const autoCheck = useEffectEvent(() => void perform("check"));
  useEffect(() => {
    if (!enabled || mode === "Manual") return;
    autoCheck();
    const timer = window.setInterval(autoCheck, 60 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [enabled, mode, channel]);

  return { enabled, preview, offer, ready, status, busy, perform };
}
