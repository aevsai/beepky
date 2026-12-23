import { createRoot } from "react-dom/client";
import "./main.css";

const root = createRoot(document.getElementById("root")!);
if (import.meta.env.TAURI_ENV_PLATFORM === "ios") {
  document.querySelector<HTMLMetaElement>('meta[name="viewport"]')!.content +=
    ", maximum-scale=1, user-scalable=no";
  void import("./MobileEditor").then(({ MobileEditor }) =>
    root.render(<MobileEditor />),
  );
} else {
  void import("./App").then(({ App }) => root.render(<App />));
}
