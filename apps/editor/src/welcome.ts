import { useEffect, useState } from "react";
import desktop from "../../../docs/Welcome to Beepky.md?raw";
import mobile from "../../../docs/Welcome to Beepky on iOS.md?raw";

export function useWelcomeNote(platform: "desktop" | "mobile") {
  // Desktop already saves workspace preferences on every launch.
  const [note] = useState(() => {
    try {
      const key = platform === "desktop" ? "workspace" : "welcomed";
      if (localStorage.getItem(key) !== null) return;
    } catch {
      return;
    }
    return {
      name: "Welcome to Beepky.md",
      content: platform === "desktop" ? desktop : mobile,
    };
  });
  useEffect(() => {
    if (platform !== "mobile" || !note) return;
    try {
      localStorage.setItem("welcomed", "true");
    } catch (error) {
      console.warn("Could not remember the first launch", error);
    }
  }, [platform, note]);
  return note;
}
