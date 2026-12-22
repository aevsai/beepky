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
      ".md-sidebar-scroll, .md-docs nav, .md-outline",
    );
    if (!panel) continue;
    const row = button.getBoundingClientRect();
    const bounds = panel.getBoundingClientRect();
    const center = row.top + row.height / 2;
    if (row.width < 32 || center < bounds.top || center >= bounds.bottom)
      continue;
    rows.push(button);
    if (rows.length === 9) break;
  }
  return rows;
}

export function navigationShortcuts(workspace: HTMLElement) {
  let delay: number | undefined;
  const hints = document.createElement("div");
  hints.className = "md-key-hints";
  hints.setAttribute("aria-hidden", "true");
  let numbered: HTMLButtonElement[] = [];
  const blocked = () =>
    workspace.inert ||
    !!document.querySelector('dialog[open], [role="dialog"], :popover-open');
  const observer = new MutationObserver(refresh);
  function clear() {
    for (const row of numbered) row.removeAttribute("aria-keyshortcuts");
    numbered = [];
    hints.replaceChildren();
    for (const control of workspace.querySelectorAll<HTMLElement>(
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
    workspace.removeEventListener("transitionend", refresh);
    window.removeEventListener("scroll", refresh, true);
    window.removeEventListener("resize", refresh);
    clear();
  }
  function refresh() {
    clear();
    // Opening a page briefly makes the workspace inert. Resume on the new page
    // if Command is still held.
    if (blocked()) return;
    for (const control of workspace.querySelectorAll<HTMLElement>(
      "[aria-keyshortcuts]:not(:disabled)",
    )) {
      const target = control.closest("label") ?? control;
      target.dataset.keyHint = control
        .getAttribute("aria-keyshortcuts")!
        .replace("Shift+", "⇧")
        .replace("Meta+", "⌘");
    }
    // Put keycaps in the margins rather than covering titles or reflowing rows.
    numbered = navigationRows(workspace);
    numbered.forEach((row, index) => {
      const rect = row.getBoundingClientRect();
      const hint = document.createElement("kbd");
      const sidebar = row.closest(".md-locations");
      const x = sidebar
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
    workspace.after(hints);
    workspace.addEventListener("transitionend", refresh);
    observer.observe(workspace, {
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
    if (!event.metaKey && event.key !== "Meta") return hide();
    if (
      event.isComposing ||
      event.altKey ||
      event.ctrlKey ||
      event.shiftKey ||
      blocked()
    )
      return hide();
    if (event.key === "Meta") {
      // Avoid flashing hints on ordinary copy, paste and formatting shortcuts.
      delay ??= window.setTimeout(show, 200);
      return;
    }
    const digit = /^Digit([1-9])$/.exec(event.code)?.[1] ?? event.key;
    const toggle =
      event.code === "KeyE" ||
      event.key.toLowerCase() === "e" ||
      event.key === "\\";
    const button = toggle
      ? workspace.querySelector<HTMLButtonElement>(
          '[aria-keyshortcuts="Meta+E"]',
        )
      : /^[1-9]$/.test(digit)
        ? (hints.isConnected ? numbered : navigationRows(workspace))[
            Number(digit) - 1
          ]
        : undefined;
    if (!button) return hide();
    // Capture before TipTap handles Mod-E as inline code.
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) button.click();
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
