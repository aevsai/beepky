import { useEffect, useEffectEvent, type RefObject } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

// Register before draining launch documents, so a second open can't fall between them.
export function useEditorActions(
  workspace: RefObject<HTMLElement | null>,
  action: (name: string) => void,
  setError: (message: string) => void,
) {
  const dispatch = useEffectEvent(action);
  useEffect(() => {
    const off = navigationShortcuts(workspace.current!, (name) =>
      dispatch(name),
    );
    if (!isTauri()) return off;
    let active = true;
    const subscription = listen<string>("editor-action", ({ payload }) => {
      if (active) dispatch(payload);
    });
    void subscription.then(
      () => {
        if (active) dispatch("incoming");
      },
      (cause) => {
        if (active) setError(String(cause));
      },
    );
    return () => {
      active = false;
      off();
      void subscription.then((unlisten) => unlisten(), console.error);
    };
  }, [workspace, setError]);
}

// Use the rendered order: pinned items, tree, recents, folder pages, outline.
// A shortcut clicks the actual control so it keeps the same draft and grant checks.
function navigationRows(workspace: HTMLElement) {
  const rows: HTMLButtonElement[] = [];
  for (const button of workspace.querySelectorAll<HTMLButtonElement>(
    "button[data-nav-item], .md-outline nav button",
  )) {
    if (
      button.disabled ||
      button.closest("[inert], [hidden], details:not([open])")
    )
      continue;
    const panel = button.closest(
      ".md-go-list, .md-sidebar-scroll, .md-docs nav, .md-outline",
    );
    if (!panel) continue;
    const row = button.getBoundingClientRect();
    const bounds = panel.getBoundingClientRect();
    const center = row.top + row.height / 2;
    if (
      row.width < 32 ||
      center < bounds.top ||
      center >= bounds.bottom ||
      row.right <= bounds.left ||
      row.left >= bounds.right
    )
      continue;
    // A sticky folder can cover earlier rows that are still inside the scrollport.
    if (panel.closest(".md-locations, .md-home")) {
      const hit = document.elementFromPoint?.(row.left + row.width / 2, center);
      if (hit && !button.contains(hit)) continue;
    }
    rows.push(button);
    if (rows.length === 9) break;
  }
  return rows;
}

function navigationShortcuts(
  workspace: HTMLElement,
  dispatch: (action: string) => void,
) {
  const mobile = workspace.classList.contains("md-mobile-frame");
  const scope = () => {
    const home =
      mobile && workspace.parentElement?.querySelector<HTMLElement>(".md-home");
    if (!home) return workspace;
    return workspace.hasAttribute("inert") ? home : workspace.parentElement!;
  };
  let delay: number | undefined;
  const hints = document.createElement("div");
  hints.className = "md-key-hints";
  hints.setAttribute("aria-hidden", "true");
  let numbered: HTMLButtonElement[] = [];
  const blocked = () =>
    !!scope().closest("[inert]") ||
    !!workspace.querySelector(".md-proposal") ||
    !!document.querySelector(
      'dialog[open]:not(.md-search-dialog), [role="dialog"], :popover-open',
    );
  const observer = new MutationObserver((records) => {
    if (records.some(({ target }) => !hints.contains(target))) refresh();
  });
  function clear() {
    for (const row of numbered) row.removeAttribute("aria-keyshortcuts");
    numbered = [];
    hints.replaceChildren();
    for (const control of scope().querySelectorAll<HTMLElement>(
      "[data-key-hint]",
    ))
      delete control.dataset.keyHint;
  }
  function hide() {
    if (delay === undefined) return;
    window.clearTimeout(delay);
    delay = undefined;
    observer.disconnect();
    hints.remove();
    window.removeEventListener("scroll", refresh, true);
    window.removeEventListener("resize", refresh);
    clear();
  }
  function refresh() {
    clear();
    // Opening a page briefly makes the workspace inert. Resume on the new page
    // if Command is still held.
    if (blocked() || document.querySelector(".md-search-dialog[open]")) return;
    for (const control of scope().querySelectorAll<HTMLElement>(
      "[aria-keyshortcuts]:not(:disabled)",
    )) {
      const target = control.closest("label") ?? control;
      target.dataset.keyHint = control
        .getAttribute("aria-keyshortcuts")!
        .replaceAll("Shift+", "⇧")
        .replaceAll("Meta+", "⌘");
    }
    // Put keycaps in the margins rather than covering titles or reflowing rows.
    numbered = navigationRows(scope());
    numbered.forEach((row, index) => {
      const rect = row.getBoundingClientRect();
      const hint = document.createElement("kbd");
      const x = row.closest(".md-go-list")
        ? Math.max(2, rect.left + 4)
        : row.closest(".md-locations")
          ? 2
          : row.closest(".md-outline")
            ? rect.left - 30
            : rect.right + 3;
      hint.style.left = `${x}px`;
      hint.style.top = `${rect.top + rect.height / 2}px`;
      hint.textContent = `⌘${index + 1}`;
      row.setAttribute("aria-keyshortcuts", `Meta+${index + 1}`);
      hints.append(hint);
    });
  }
  function show() {
    if (scope() === workspace) workspace.after(hints);
    else scope().append(hints);
    observer.observe(scope(), {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["inert", "hidden", "open", "aria-expanded"],
    });
    window.addEventListener("scroll", refresh, true);
    window.addEventListener("resize", refresh);
    refresh();
  }
  function down(event: KeyboardEvent) {
    const zen =
      event.key === "Escape" &&
      event.shiftKey &&
      !event.metaKey &&
      !event.ctrlKey;
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.altKey ||
      (event.ctrlKey && event.metaKey) ||
      !(
        zen ||
        event.metaKey ||
        event.key === "Meta" ||
        (!mobile && event.ctrlKey)
      ) ||
      blocked()
    )
      return hide();
    const key = event.key.toLowerCase();
    if (key === "f" || (key === "p" && !event.shiftKey)) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat)
        dispatch(key === "p" ? "files" : event.shiftKey ? "search" : "find");
      return hide();
    }
    if (event.ctrlKey || document.querySelector(".md-search-dialog[open]"))
      return hide();
    if (mobile && key === "o" && !event.ctrlKey) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) dispatch(event.shiftKey ? "add" : "open");
      return hide();
    }
    // Desktop's native menus already dispatch these actions. Use the actual
    // mobile buttons, including their disabled state and save/grant checks.
    if (event.key === "Meta" && !event.shiftKey) {
      // Avoid flashing hints on ordinary copy, paste and formatting shortcuts.
      delay ??= window.setTimeout(show, 200);
      return;
    }
    const digit = /^Digit([1-9])$/.exec(event.code)?.[1] ?? event.key;
    const letter = event.code === "KeyE" || key === "\\" ? "e" : key;
    let button;
    if (!event.shiftKey && /^[1-9]$/.test(digit)) {
      button = (hints.isConnected ? numbered : navigationRows(scope()))[
        Number(digit) - 1
      ];
    } else if (zen || letter === "e" || (mobile && /^[a-z,]$/.test(letter))) {
      const chord = zen
        ? "Shift+Escape"
        : `${event.shiftKey ? "Shift+" : ""}Meta+${letter.toUpperCase()}`;
      button = scope().querySelector<HTMLButtonElement>(
        `button[aria-keyshortcuts~="${chord}"]`,
      );
    }
    if (!button) return hide();
    // Capture before TipTap handles Mod-E as inline code.
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) button.click();
    if (mobile) hide();
  }
  function up(event: KeyboardEvent) {
    if (!event.metaKey || event.key === "Meta") hide();
  }
  window.addEventListener("keydown", down, true);
  window.addEventListener("keyup", up, true);
  window.addEventListener("blur", hide);
  return () => {
    hide();
    window.removeEventListener("keydown", down, true);
    window.removeEventListener("keyup", up, true);
    window.removeEventListener("blur", hide);
  };
}
