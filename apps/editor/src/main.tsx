import { createRoot } from "react-dom/client";
import "./main.css";
import { App } from "./App";
import "./posthog";

createRoot(document.getElementById("root")!).render(<App />);
