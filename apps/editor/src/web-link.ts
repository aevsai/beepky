import { invoke, isTauri } from "@tauri-apps/api/core";

export async function openWebLink(href: string) {
  if (!/^https?:\/\//i.test(href) || !URL.canParse(href)) return false;
  const url = new URL(href).href;
  if (isTauri()) await invoke("plugin:opener|open_url", { url });
  else window.open(url, "_blank", "noopener,noreferrer");
  return true;
}

export function openNoteLink(href: string) {
  void openWebLink(href).catch((error) =>
    window.alert(`Couldn’t open link. ${String(error)}`),
  );
}
