import {
  useEffect,
  useEffectEvent,
  useRef,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { basename, fullPath, rootName, type Location, type Target } from "./Workspace";

export type DropPoint = { x: number; y: number };

export function inFolder(path: string, folder: Target): Target {
  const name = basename(path);
  return {
    root: folder.root,
    path: folder.path ? `${folder.path}/${name}` : name,
  };
}

function folderRow(hit: Element | null) {
  return (
    hit?.closest<HTMLElement>(".md-locations [data-folder]") ??
    hit
      ?.closest(".md-locations .md-location-card")
      ?.querySelector<HTMLElement>("[data-folder]")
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

export function useSidebarDrops(
  locations: Location[],
  reorder: (locations: Location[]) => void,
  move?: (file: Target, folder: Target) => void,
) {
  const dropped = useRef<
    { point: DropPoint; folder?: Target; remaining: number }[]
  >([]);
  const drag = useRef<{
    source: Target | Location;
    start: DropPoint;
    pointer: number;
    sidebar: HTMLElement;
    ghost?: HTMLElement;
  }>(undefined);
  const target = useEffectEvent((row?: HTMLElement | null, file?: Target) => {
    if (!row) return;
    const root = locations.find(({ id }) => id === row.dataset.root);
    if (!root) return;
    const folder = {
      root: { id: root.id, path: root.path },
      path: row.dataset.folder!,
    };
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
  const commit = useEffectEvent((file: Target, folder: Target) =>
    move?.(file, folder),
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
      if (highlighted === next) return folder;
      window.clearTimeout(expand);
      if (highlighted) delete highlighted.dataset.drop;
      highlighted = next;
      if (next) {
        next.dataset.drop = !file
          ? "Copy here"
          : file.root.id === folder?.root.id
            ? "Move here"
            : "Copy saved file";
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
      if (source && !("root" in source)) {
        const slot = insertion(source.id, hit, y);
        if (marker && marker !== slot?.node) delete marker.dataset.insert;
        marker = slot?.node;
        if (slot) slot.node.dataset.insert = slot.after ? "after" : "before";
      } else highlight(folderRow(hit), source);
      const panel = hit?.closest<HTMLElement>(
        ".md-locations > .md-sidebar-scroll",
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
      if (!item.sidebar.isConnected) return clear();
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
      if (event.type !== "pointerup") return hover({ x, y }, source);
      const hit = document.elementFromPoint(x, y);
      clear();
      if ("root" in source) {
        const folder = target(folderRow(hit), source);
        if (folder) commit(source, folder);
      } else {
        const slot = insertion(source.id, hit, y);
        if (slot) dropLocation(source.id, slot.to);
      }
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape" && drag.current) clear();
    }
    const controller = new AbortController();
    const { signal } = controller;
    window.addEventListener("pointermove", pointer, { signal });
    window.addEventListener("pointerup", pointer, { signal });
    window.addEventListener("pointercancel", clear, { signal });
    window.addEventListener("blur", clear, { signal });
    window.addEventListener("keydown", escape, { signal });
    let documents = false;
    const subscriptions = isTauri()
      ? ["enter", "over", "leave", "drop"].map((kind) =>
          listen<{ position: DropPoint; paths?: string[] }>(
            `tauri://drag-${kind}`,
            ({ payload }) => {
              if (kind === "leave") return clear();
              if (payload.paths)
                documents = payload.paths.some((path) =>
                  /\.(md|markdown|mdx|csv)$/i.test(path),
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
    const sidebar = event.currentTarget.closest<HTMLElement>(".md-locations");
    if (sidebar)
      drag.current = {
        source,
        start: { x: event.clientX, y: event.clientY },
        pointer: event.pointerId,
        sidebar,
      };
  }
  return {
    start,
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
