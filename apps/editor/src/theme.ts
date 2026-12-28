import { useLayoutEffect } from "react";

export const defaultTheme = {
  scheme: "Auto",
  light: "light",
  dark: "dark",
  floatingColor: "App theme",
};

export function useTheme({ scheme, light, dark }: typeof defaultTheme) {
  useLayoutEffect(() => {
    const system = window.matchMedia("(prefers-color-scheme: dark)");
    const root = document.documentElement;
    function apply() {
      const night = scheme === "Dark" || (scheme === "Auto" && system.matches);
      root.classList.toggle("dark", night);
      root.classList.remove(`theme-${light}`, `theme-${dark}`);
      root.classList.add(`theme-${night ? dark : light}`);
      root.style.colorScheme = night ? "dark" : "light";
    }
    apply();
    system.addEventListener("change", apply);
    return () => {
      system.removeEventListener("change", apply);
      root.classList.remove(`theme-${light}`, `theme-${dark}`);
    };
  }, [scheme, light, dark]);
}
