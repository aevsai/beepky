import { blankCanvas } from "../../editor/src/canvas";
import { blankCsv } from "../../editor/src/DocumentEditor";
import type { OpenTarget, Target } from "../../editor/src/Workspace";
import { sharedCopy, type LocalFile } from "./browser-files";
import { guidePath } from "./guide-path";
import readme from "./README.md?raw";

export const beepky = { id: "beepky", path: "Beepky" };
export const intro = { root: beepky, path: "README.md" };
export const home = { name: intro.path, target: intro, text: readme };
export const untitled = { name: "Untitled.md", text: "" };
export const canvas = { name: blankCanvas.name, text: blankCanvas.content, autoName: true };
export const table = { name: blankCsv.name, text: blankCsv.content };
export type Draft = {
  name: string;
  text: string;
  handle?: FileSystemFileHandle;
  target?: OpenTarget;
  shared?: boolean;
  autoName?: boolean;
};

export type Guides = Record<string, string>;
const fragment = (anchor?: string) => (anchor ? `#${encodeURIComponent(anchor)}` : "");

export function webNavigation(guides: Guides) {
  // Only public pages have permanent paths. Never put a disk path, grant or draft in history.state.
  const local = new Map<string, { item: LocalFile; target?: Target }>();
  function page(): { draft: Draft; anchor?: string } {
    const copy = sharedCopy(location.hash);
    if (copy === null) throw Error("This snapshot link is invalid or incomplete.");
    if (copy) return { draft: { ...copy, shared: true } };
    if (location.hash.startsWith("#local="))
      throw Error("This local file is no longer connected. Open it again from this device.");
    if (location.hash === "#new=md") return { draft: untitled };
    if (location.hash === "#new=canvas") return { draft: canvas };
    if (location.hash === "#new=csv") return { draft: table };
    const anchor = decodeURIComponent(location.hash.slice(1));
    if (location.pathname === "/") return { draft: home, anchor };
    const url = location.pathname.replace(/\/?$/, "/");
    const path = Object.keys(guides).find((path) => guidePath(path) === url);
    if (!path) throw Error("Guide not found.");
    return {
      draft: {
        name: path.split("/").pop()!,
        text: guides[path],
        target: { root: beepky, path },
      },
      anchor,
    };
  }

  let index = history.state?.beepky ?? 0;
  let address = location.href;
  function commit(next: number, url = location.href) {
    index = next;
    history.replaceState({ ...history.state, beepky: index }, "", url);
    address = location.href;
  }
  function push(url: string, replace = false) {
    if (replace) return commit(index, url);
    if (new URL(url, location.origin).href === address) return;
    history.pushState({ beepky: ++index }, "", url);
    address = location.href;
  }
  return {
    page,
    start: (invalid: boolean) => commit(index, invalid ? "/" : location.href),
    visit(draft: Draft, item?: LocalFile, anchor?: string, replace = false) {
      const target = draft.target;
      if (target?.root.id === beepky.id) {
        push(
          (target.path === intro.path ? "/" : guidePath(target.path)) + fragment(anchor),
          replace,
        );
      } else if (item) {
        const previous =
          target &&
          Array.from(local).find(
            ([, entry]) =>
              entry.target?.root.id === target.root.id && entry.target.path === target.path,
          );
        const hash = previous?.[0] ?? `#local=${crypto.randomUUID()}`;
        local.set(hash, { item, target: target && { root: target.root, path: target.path } });
        push(`/${hash}`, replace);
      } else push(draft === canvas ? "/#new=canvas" : draft === table ? "/#new=csv" : "/#new=md");
    },
    heading: (anchor: string) => push(location.pathname + fragment(anchor)),
    disconnect(id: string) {
      for (const [hash, entry] of local) if (entry.target?.root.id === id) local.delete(hash);
    },
    get current() {
      return address === location.href;
    },
    get file() {
      return local.get(location.hash);
    },
    accept: () => commit(history.state?.beepky ?? index + 1),
    // Consume a disconnected or broken entry so Back can reach the page before it.
    unavailable: () => commit(history.state?.beepky ?? index + 1, address),
    cancel() {
      // Return to the original entry on a cancelled Back/Forward, keeping both directions intact.
      const delta = index - history.state?.beepky;
      if (delta) history.go(delta);
      else commit(index, address);
    },
  };
}
