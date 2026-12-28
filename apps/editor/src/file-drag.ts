import {
  useEffect,
  useEffectEvent,
  useRef,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { basename, fullPath, type Location, type Target } from "./Workspace";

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

export function useFileDrops(
  locations: Location[],
  move: (file: Target, folder: Target) => void,
) {
  const dropped = useRef<
    { point: DropPoint; folder?: Target; remaining: number }[]
  >([]);
  const drag = useRef<{
    file: Target;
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
  const commit = useEffectEvent(move);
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
    let scroll = 0;
    function hover(point: DropPoint, file?: Target) {
      window.cancelAnimationFrame(scroll);
      const { x, y } = point;
      const hit = document.elementFromPoint(x, y);
      highlight(folderRow(hit), file);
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
          if (panel.scrollTop !== before) hover(point, file);
        });
    }
    function clear() {
      window.cancelAnimationFrame(scroll);
      highlight();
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
        item.ghost.textContent = basename(item.file.path);
        document.body.append(item.ghost);
      }
      item.ghost.style.transform = `translate(${x + 12}px, ${y + 12}px)`;
      if (event.type !== "pointerup") return hover({ x, y }, item.file);
      const folder = target(
        folderRow(document.elementFromPoint(x, y)),
        item.file,
      );
      clear();
      if (folder) commit(item.file, folder);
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
  return {
    destination(point: DropPoint) {
      const drop = dropped.current[0];
      if (!drop || drop.point.x !== point.x || drop.point.y !== point.y) return;
      if (--drop.remaining === 0) dropped.current.shift();
      return drop.folder;
    },
    start(event: ReactPointerEvent<HTMLElement>, file: Target) {
      if (event.button !== 0 || event.pointerType === "touch" || drag.current)
        return;
      const sidebar = event.currentTarget.closest<HTMLElement>(".md-locations");
      if (sidebar)
        drag.current = {
          file,
          start: { x: event.clientX, y: event.clientY },
          pointer: event.pointerId,
          sidebar,
        };
    },
  };
}
