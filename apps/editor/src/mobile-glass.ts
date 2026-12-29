// Installed by the iOS plugin only where UIKit has Liquid Glass. The web
// controls remain the layout, keyboard, VoiceOver and pre-iOS 26 fallback.
export function installGlassButtons() {
  type Handler = { postMessage(layout: string): Promise<boolean> };
  const { webkit } = window as Window & {
    webkit?: { messageHandlers?: { beepkyGlass?: Handler } };
  };
  const bridge = webkit?.messageHandlers?.beepkyGlass;
  if (!bridge) return;
  const send = (json: string) => bridge.postMessage(json);

  const ids = new WeakMap<HTMLButtonElement, number>();
  let next = 1;
  let last = "";
  let acknowledged = "";
  let frame = 0;
  let displayed = new Map<number, HTMLButtonElement>();
  const viewport = window.visualViewport;

  function layout() {
    frame = 0;
    const buttons = new Map<number, HTMLButtonElement>();
    const items = [];
    // Leave popover dismissal and keyboard hints entirely to WebKit.
    if (
      !document.hidden &&
      !document.querySelector(":popover-open, .md-key-hints")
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
          dark: getComputedStyle(button).colorScheme === "dark",
        });
      }
    }
    const json = JSON.stringify(items);
    if (json === last) return;
    last = json;
    send(json)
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
    void send("[]").catch(() => {});
  }
  return stop;
}
