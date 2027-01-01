// Keep the web controls as the source of truth and fallback when UIKit
// doesn't provide glass buttons or a keyboard accessory toolbar.
export function installGlassButtons() {
  type Handler = { postMessage(layout: string): Promise<boolean> };
  const { webkit } = window as Window & {
    webkit?: {
      messageHandlers?: { beepkyGlass?: Handler; beepkyKeyboard?: Handler };
    };
  };
  const bridge = webkit?.messageHandlers?.beepkyGlass;
  const keyboard = webkit?.messageHandlers?.beepkyKeyboard;
  if (!bridge && !keyboard) return;

  const ids = new WeakMap<HTMLButtonElement, number>();
  let next = 1;
  let last = "";
  let acknowledged = "";
  let frame = 0;
  let displayed = new Map<number, HTMLButtonElement>();
  const viewport = window.visualViewport;

  const root = document.documentElement;
  let tools = new Map<number, HTMLButtonElement>();
  let keyboardLayout = "[]";
  function updateKeyboard() {
    if (!keyboard) return;
    const body = document.activeElement
      ?.closest('.md-mobile .rich-editor-surface[contenteditable="true"]')
      ?.closest(".md-body");
    const dock =
      !document.hidden &&
      root.hasAttribute("data-keyboard") &&
      !body?.closest("[inert]") &&
      body?.querySelector(".md-note-tools");
    const bar =
      dock && !dock.hasAttribute("data-selected")
        ? (document.querySelector("body > .table-menu") ?? dock)
        : dock;
    const buttons = new Map<number, HTMLButtonElement>();
    const items = [];
    if (bar) {
      for (const button of bar.querySelectorAll("button")) {
        const id = ids.get(button) ?? next++;
        ids.set(button, id);
        buttons.set(id, button);
        items.push({
          id,
          label: button.getAttribute("aria-label"),
          selected: button.getAttribute("aria-pressed") === "true",
          disabled: button.disabled,
        });
      }
    }
    const json = JSON.stringify(items);
    if (json === keyboardLayout) return;
    keyboardLayout = json;
    tools = buttons;
    if (!items.length) root.removeAttribute("data-native-keyboard");
    keyboard
      .postMessage(json)
      .catch(() => false)
      .then((installed) => {
        if (keyboardLayout === json)
          root.toggleAttribute(
            "data-native-keyboard",
            installed && items.length > 0,
          );
      });
  }

  function layout() {
    frame = 0;
    updateKeyboard();
    if (!bridge) return;
    const buttons = new Map<number, HTMLButtonElement>();
    const items = [];
    // Let WebKit move its own buttons while the two panels slide.
    if (
      !document.hidden &&
      !document.querySelector(":popover-open, .md-key-hints, .md-mobile[data-swiping]")
    ) {
      for (const button of document.querySelectorAll<HTMLButtonElement>(
        ".md-mobile button[data-glass]",
      )) {
        // WKWebView already reports client rects relative to the visible area,
        // including the keyboard pan. Subtracting offsetTop moves them twice.
        const { x, y, width, height } = button.getBoundingClientRect();
        if (
          !width ||
          !height ||
          button.closest("[inert]") ||
          !button.contains(
            document.elementFromPoint(x + width / 2, y + height / 2),
          )
        )
          continue;
        if (
          x < -1 ||
          y < -1 ||
          x + width > innerWidth + 1 ||
          y + height > (viewport?.height ?? innerHeight) + 1
        )
          continue;
        const style = getComputedStyle(button);
        // Never overlay individual buttons on the scrolling keyboard toolbar.
        if (style.getPropertyValue("--grouped-tools")) continue;
        const id = ids.get(button) ?? next++;
        ids.set(button, id);
        buttons.set(id, button);
        items.push({
          id,
          x,
          y,
          width,
          height,
          symbol: button.dataset.glass,
          title: button.textContent?.trim().slice(0, 256) ?? "",
          accent: button.matches(
            ".md-primary, .md-pending, .md-publish-confirm",
          ),
          disabled: button.disabled,
          dark: style.colorScheme === "dark",
        });
      }
    }
    const json = JSON.stringify(items);
    if (json === last) return;
    last = json;
    bridge
      .postMessage(json)
      .then(() => {
        if (last !== json) return;
        acknowledged = json;
        for (const [id, button] of displayed)
          if (!buttons.has(id)) button.removeAttribute("data-native-glass");
        for (const button of buttons.values())
          button.setAttribute("data-native-glass", "");
        displayed = buttons;
      })
      .catch(() => {
        if (last === json) stop();
      });
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(layout);
  }
  const controller = new AbortController();
  const { signal } = controller;
  window.addEventListener(
    "beepky-glass",
    (event) => {
      const button = displayed.get((event as CustomEvent<number>).detail);
      // Recheck the live DOM in case a sheet opened or a button moved mid-tap.
      if (!button?.isConnected || button.disabled) return;
      if (frame) cancelAnimationFrame(frame);
      layout();
      if (acknowledged === last) button.click();
    },
    { signal },
  );
  window.addEventListener(
    "beepky-keyboard",
    (event) => {
      const id = (event as CustomEvent<number>).detail;
      const button = tools.get(id);
      updateKeyboard();
      if (button?.isConnected && !button.disabled && tools.get(id) === button)
        button.click();
    },
    { signal },
  );
  document.addEventListener("focusin", schedule, { signal });
  document.addEventListener("focusout", schedule, { signal });
  const observer = new MutationObserver(schedule);
  observer.observe(document.documentElement, {
    subtree: true,
    childList: true,
    characterData: true,
    attributeFilter: [
      "class",
      "open",
      "hidden",
      "disabled",
      "inert",
      "data-glass",
      "data-swiping",
      "data-keyboard",
      "aria-label",
      "aria-pressed",
      "data-selected",
      "data-zen",
      "data-table-focus",
    ],
  });
  window.addEventListener("resize", schedule, { signal });
  viewport?.addEventListener("resize", schedule, { signal });
  viewport?.addEventListener("scroll", schedule, { signal });
  document.addEventListener("toggle", schedule, { capture: true, signal });
  document.addEventListener("scroll", schedule, { capture: true, signal });
  document.addEventListener("visibilitychange", schedule, { signal });
  document.fonts?.addEventListener("loadingdone", schedule, { signal });
  schedule();
  function stop() {
    last = "";
    controller.abort();
    observer.disconnect();
    cancelAnimationFrame(frame);
    for (const button of displayed.values())
      button.removeAttribute("data-native-glass");
    keyboardLayout = "[]";
    root.removeAttribute("data-native-keyboard");
    void keyboard?.postMessage("[]").catch(() => {});
    void bridge?.postMessage("[]").catch(() => {});
  }
  return stop;
}
