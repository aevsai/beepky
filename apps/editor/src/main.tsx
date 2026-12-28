import { createRoot } from "react-dom/client";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { iconTooltips } from "./icon-tooltips";
import "./main.css";

const root = createRoot(document.getElementById("root")!);
if (import.meta.env.TAURI_ENV_PLATFORM === "ios") {
  document.querySelector<HTMLMetaElement>('meta[name="viewport"]')!.content +=
    ", maximum-scale=1, user-scalable=no";
  void import("./MobileEditor").then(({ MobileEditor }) =>
    root.render(<MobileEditor />),
  );
} else {
  iconTooltips();
  const label = isTauri() ? getCurrentWebviewWindow().label : "main";
  if (label === "capture" || label.startsWith("sticky-"))
    void import("./Sticky").then(({ FloatingNote }) =>
      root.render(<FloatingNote label={label} />),
    );
  else void import("./App").then(({ App }) => root.render(<App />));
}
