import {
  useEffect,
  useEffectEvent,
  useRef,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { basename, fullPath, rootName, withinPath, type Location, type Target } from "./Workspace";

export type DropPoint = { x: number; y: number };

export function inFolder(path: string, folder: Target): Target {
  const name = basename(path);
  return {
    root: folder.root,
    path: folder.path ? `${folder.path}/${name}` : name,
  };
}

function folderRow(hit: Element | null) {
  // An expanded folder owns its contents, including the gaps between rows.
  const tree = hit?.closest(".md-tree-node, .md-docs nav");
  return tree?.querySelector<HTMLElement>(
    ":scope > [data-folder], :scope > .md-location-card > [data-folder]",
  );
}

// Wry reports Cocoa and GTK points directly, but WebView2 uses physical pixels.
function nativePoint({ x, y }: DropPoint) {
  const scale =
    import.meta.env.TAURI_ENV_PLATFORM === "windows"
      ? window.devicePixelRatio
      : 1;
  return { x: x / scale, y: y / scale };
}

function entrySlot(entry: HTMLElement, hit: Element | null, y: number) {
  const parent = entry.parentElement;
  if (!parent) return;
  let node = hit?.closest<HTMLElement>("[data-entry]");
  if (hit === parent) {
    const rows = parent.querySelectorAll<HTMLElement>(":scope > [data-entry]");
    node = Array.from(rows).find((row) => row.getBoundingClientRect().bottom >= y) ?? rows[rows.length - 1];
  }
  if (!node || node === entry || node.parentElement !== parent) return;
  const folder = node.querySelector<HTMLElement>(":scope > .md-folder");
  if (folder && hit !== parent && !folder.contains(hit)) return;
  const { top, height } = (folder ?? node).getBoundingClientRect();
  const fraction = height ? (y - top) / height : 0.5;
  const down = !!(entry.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING);
  // Reserve the middle of a desktop folder for a real move, not a sort.
  if (folder && fraction > 0.25 && fraction < 0.75) return;
  const after = fraction > (down ? 1 / 3 : 2 / 3);
  return { node, after };
}

export function useSidebarDrops(
  locations: Location[],
  reorder: (locations: Location[]) => void,
  arrange?: (key: string, names: string[], inBook: boolean) => void,
  move?: (file: Target, folder: Target, directory: boolean, copy: boolean) => void,
) {
  const dropped = useRef<
    { point: DropPoint; folder?: Target; remaining: number }[]
  >([]);
  const drag = useRef<{
    source: Target | Location;
    start: DropPoint;
    pointer: number;
    sidebar: HTMLElement;
    entry?: HTMLElement;
    shift: boolean;
    ghost?: HTMLElement;
  }>(undefined);
  const target = useEffectEvent((row?: HTMLElement | null, file?: Target) => {
    if (!row || !move) return;
    const root = locations.find(({ id }) => id === row.dataset.root);
    if (!root) return;
    const folder = {
      root: { id: root.id, path: root.path },
      path: row.dataset.folder!,
    };
    if (
      file && drag.current?.entry?.matches(".md-tree-node") &&
      (file.root.id !== root.id || withinPath(folder.path, file.path))
    ) return;
    if (file && fullPath(inFolder(file.path, folder)) === fullPath(file)) return;
    return folder;
  });
  function moveLocation(id: string, to: number) {
    const from = locations.findIndex((root) => root.id === id);
    if (from < 0 || from === to || to < 0 || to >= locations.length) return;
    const next = locations.slice();
    const [location] = next.splice(from, 1);
    next.splice(to, 0, location);
    reorder(next);
  }
  function arrangeEntry(entry: HTMLElement, node: Element, after: boolean) {
    const parent = entry.parentElement!;
    const rows = Array.from(parent.querySelectorAll<HTMLElement>(":scope > [data-entry]"));
    const from = rows.indexOf(entry);
    rows.splice(from, 1);
    const to = rows.indexOf(node as HTMLElement) + Number(after);
    if (from === to) return;
    rows.splice(to, 0, entry);
    arrange?.(parent.dataset.order!, rows.map((row) => row.dataset.entry!), !!parent.closest(".md-docs"));
  }
  const reorderEntry = useEffectEvent(arrangeEntry);
  const commit = useEffectEvent((file: Target, folder: Target, directory: boolean, copy: boolean) =>
    move?.(file, folder, directory, copy),
  );
  const insertion = useEffectEvent((id: string, hit: Element | null, y: number) => {
    let node = hit?.closest<HTMLElement>("[data-location-id]");
    // Include the gaps between trees and the space below the last location.
    if (hit?.matches(".md-locations > .md-sidebar-scroll")) {
      const nodes = hit.querySelectorAll<HTMLElement>("[data-location-id]");
      node = Array.from(nodes).find(
        (row) => row.getBoundingClientRect().bottom >= y,
      ) ?? nodes[nodes.length - 1];
    }
    if (!node) return;
    const from = locations.findIndex((root) => root.id === id);
    const index = locations.findIndex((root) => root.id === node.dataset.locationId);
    if (from < 0 || index < 0 || index === from) return;
    // A drop on the middle third of a name takes its place in either direction.
    const { top, height } = node.querySelector(".md-folder")!.getBoundingClientRect();
    const after = y > top + height * (from < index ? 1 / 3 : 2 / 3);
    const to = index + (after ? 1 : 0) - (from < index ? 1 : 0);
    if (from !== to) return { node, after, to };
  });
  const dropLocation = useEffectEvent(moveLocation);
  useEffect(() => {
    let highlighted: HTMLElement | undefined;
    let expand: number | undefined;
    function highlight(row?: HTMLElement | null, file?: Target) {
      const folder = target(row, file);
      const next = folder && row ? row : undefined;
      if (next) {
        const label = !file
          ? "Copy here"
          : file.root.id === folder?.root.id || drag.current?.shift
            ? "Move here"
            : "Copy saved file";
        if (next.dataset.drop !== label) next.dataset.drop = label;
      }
      if (highlighted === next) return folder;
      window.clearTimeout(expand);
      if (highlighted) delete highlighted.dataset.drop;
      highlighted = next;
      if (next) {
        expand = window.setTimeout(() => {
          next
            .querySelector<HTMLButtonElement>(
              'button[aria-label][aria-expanded="false"]',
            )
            ?.click();
        }, 650);
      }
      return folder;
    }
    let marker: HTMLElement | undefined;
    let scroll = 0;
    function hover(point: DropPoint, source?: Target | Location) {
      window.cancelAnimationFrame(scroll);
      const { x, y } = point;
      const hit = document.elementFromPoint(x, y);
      const entry = drag.current?.entry;
      const slot = source && !("root" in source)
        ? insertion(source.id, hit, y)
        : entry && entrySlot(entry, hit, y);
      if (marker && marker !== slot?.node) delete marker.dataset.insert;
      marker = slot?.node;
      if (slot) slot.node.dataset.insert = slot.after ? "after" : "before";
      if (slot || (source && !("root" in source))) highlight();
      else highlight(folderRow(hit), source);
      const panel = hit?.closest<HTMLElement>(
        ".md-locations > .md-sidebar-scroll, .md-docs nav",
      );
      if (!panel || panel.scrollHeight <= panel.clientHeight) return;
      const { top, bottom } = panel.getBoundingClientRect();
      const step = y < top + 24 ? -6 : y > bottom - 24 ? 6 : 0;
      if (step)
        scroll = window.requestAnimationFrame(() => {
          const before = panel.scrollTop;
          panel.scrollTop += step;
          if (panel.scrollTop !== before) hover(point, source);
        });
    }
    function clear() {
      window.cancelAnimationFrame(scroll);
      highlight();
      if (marker) delete marker.dataset.insert;
      marker = undefined;
      drag.current?.ghost?.remove();
      drag.current = undefined;
    }
    // Tauri owns native drag/drop on Windows, so sidebar moves use pointer capture.
    function pointer(event: PointerEvent) {
      const item = drag.current;
      if (!item || event.pointerId !== item.pointer) return;
      if (!item.sidebar.isConnected || item.entry?.isConnected === false) return clear();
      const { clientX: x, clientY: y } = event;
      if (!item.ghost) {
        if (event.type === "pointerup") return clear();
        if (Math.hypot(x - item.start.x, y - item.start.y) < 5) return;
        // Capture on the sidebar, not the button, so releasing cannot open the source.
        item.sidebar.setPointerCapture(item.pointer);
        item.ghost = document.createElement("div");
        item.ghost.className = "md-file-drag";
        item.ghost.textContent = "root" in item.source
          ? basename(item.source.path)
          : rootName(item.source);
        document.body.append(item.ghost);
      }
      item.ghost.style.transform = `translate(${x + 12}px, ${y + 12}px)`;
      const { source } = item;
      item.shift = event.shiftKey;
      if (event.type !== "pointerup") return hover({ x, y }, source);
      const hit = document.elementFromPoint(x, y);
      const { entry } = item;
      if ("root" in source) {
        const slot = entry && entrySlot(entry, hit, y);
        const folder = !slot && target(folderRow(hit), source);
        clear();
        if (entry && slot) reorderEntry(entry, slot.node, slot.after);
        else if (folder) {
          const copy = source.root.id !== folder.root.id && !item.shift;
          commit(source, folder, !!entry?.matches(".md-tree-node"), copy);
        }
      } else {
        const slot = insertion(source.id, hit, y);
        clear();
        if (slot) dropLocation(source.id, slot.to);
      }
    }
    function keys(event: KeyboardEvent) {
      const item = drag.current;
      if (!item) return;
      if (event.key === "Escape") return clear();
      if (event.key === "Shift" && highlighted && "root" in item.source) {
        item.shift = event.shiftKey;
        highlight(highlighted, item.source);
      }
    }
    const controller = new AbortController();
    const { signal } = controller;
    window.addEventListener("pointermove", pointer, { signal });
    window.addEventListener("pointerup", pointer, { signal });
    window.addEventListener("pointercancel", clear, { signal });
    window.addEventListener("blur", clear, { signal });
    window.addEventListener("keydown", keys, { signal });
    window.addEventListener("keyup", keys, { signal });
    let documents = false;
    const subscriptions = isTauri()
      ? ["enter", "over", "leave", "drop"].map((kind) =>
          listen<{ position: DropPoint; paths?: string[] }>(
            `tauri://drag-${kind}`,
            ({ payload }) => {
              if (kind === "leave") return clear();
              if (payload.paths)
                documents = payload.paths.some((path) =>
                  /\.(md|markdown|mdx|csv|canvas)$/i.test(path),
                );
              if (!documents && kind !== "drop") return clear();
              const point = nativePoint(payload.position);
              if (kind === "drop") {
                // Resolve before any asynchronous grant checks, dialogs or tree refreshes.
                dropped.current.push({
                  point: payload.position,
                  remaining: payload.paths?.length || 1,
                  folder: documents
                    ? target(
                        folderRow(document.elementFromPoint(point.x, point.y)),
                      )
                    : undefined,
                });
                clear();
              } else hover(point);
            },
            { target: "main" },
          ),
        )
      : [];
    return () => {
      clear();
      controller.abort();
      for (const off of subscriptions)
        void off.then((unlisten) => unlisten(), console.error);
    };
  }, []);
  function start(event: ReactPointerEvent<HTMLElement>, source: Target | Location) {
    if (event.button !== 0 || event.pointerType === "touch" || drag.current)
      return;
    const sidebar = event.currentTarget.closest<HTMLElement>(".md-locations, .md-docs nav");
    const entry = event.currentTarget.closest<HTMLElement>("[data-entry]") ?? undefined;
    if (sidebar)
      drag.current = {
        entry,
        source,
        shift: event.shiftKey,
        start: { x: event.clientX, y: event.clientY },
        pointer: event.pointerId,
        sidebar,
      };
  }
  return {
    start,
    onKeyDown(event: React.KeyboardEvent<HTMLElement>) {
      if (!event.altKey || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
      const button = event.target as HTMLElement;
      const entry = button.closest<HTMLElement>("[data-entry]");
      if (!entry || !button.matches("[data-nav-item]")) return;
      event.preventDefault();
      const down = event.key === "ArrowDown";
      const next = down ? entry.nextElementSibling : entry.previousElementSibling;
      if (!next?.hasAttribute("data-entry")) return;
      arrangeEntry(entry, next, down);
      requestAnimationFrame(() => {
        button.focus();
        button.scrollIntoView({ block: "nearest" });
      });
    },
    destination(point: DropPoint) {
      const drop = dropped.current[0];
      if (!drop || drop.point.x !== point.x || drop.point.y !== point.y) return;
      if (--drop.remaining === 0) dropped.current.shift();
      return drop.folder;
    },
    locationProps(root: Location, index: number) {
      if (locations.length < 2) return;
      return {
        onPointerDown: (event: ReactPointerEvent<HTMLElement>) => start(event, root),
        onKeyDown(event: React.KeyboardEvent<HTMLButtonElement>) {
          if (!event.altKey || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
          event.preventDefault();
          const button = event.currentTarget;
          moveLocation(root.id, index + (event.key === "ArrowUp" ? -1 : 1));
          requestAnimationFrame(() => {
            button.focus();
            button.scrollIntoView({ block: "nearest" });
          });
        },
      };
    },
  };
}
