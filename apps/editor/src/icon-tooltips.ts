// Delegate once per window so toolbar, dialog and editor-generated buttons
// all use the same labels without wrapping them or changing their layout.
export function iconTooltips() {
  const tip = document.createElement("div");
  tip.id = "md-icon-tooltip";
  tip.setAttribute("role", "tooltip");
  let active: HTMLElement | undefined;
  let title = "";
  let timer: number | undefined;
  let lastShown = -Infinity;

  function hide() {
    window.clearTimeout(timer);
    if (tip.isConnected) lastShown = performance.now();
    tip.remove();
    if (active?.getAttribute("aria-describedby") === tip.id)
      active.removeAttribute("aria-describedby");
    // Don't overwrite a new title if React changed the action while hovered.
    if (active && title && active.title === "") active.title = title;
    active = undefined;
  }

  function show() {
    if (!active?.getClientRects().length) return hide();
    const name = active.getAttribute("aria-label");
    const label = active.title || title || name;
    if (!label) return hide();
    // Don't announce an accessible name twice or replace another description.
    if (label !== name && !active.hasAttribute("aria-describedby"))
      active.setAttribute("aria-describedby", tip.id);
    tip.replaceChildren();
    const parts = label.split(/ \(((?:[⇧⌘]|Enter|Esc)[^)]*)\)/);
    parts.forEach((part, index) => {
      if (index % 2 === 0) return tip.append(part);
      const keys = document.createElement("kbd");
      keys.textContent = part;
      tip.append(" ", keys);
    });
    // A body portal would sit behind a native dialog or popover.
    (active.closest("dialog, [popover]") ?? document.body).append(tip);
    const rect = active.getBoundingClientRect();
    const x = rect.left + (rect.width - tip.offsetWidth) / 2;
    const above = rect.top - tip.offsetHeight - 6;
    tip.style.left = `${Math.max(6, Math.min(x, innerWidth - tip.offsetWidth - 6))}px`;
    tip.style.top = `${above >= 6 ? above : rect.bottom + 6}px`;
  }

  function enter(button: HTMLElement, keyboard = false) {
    if (
      button === active ||
      !button.matches(
        `.md-book-sort, button[aria-label]:not(.md-palette-menu *):is(
        :has(> svg:only-child, > i:only-child), .md-disclosure,
        .md-history-button, .note-marker, .note-font, .table-menu button
      )`,
      )
    )
      return;
    hide();
    active = button;
    title = button.title;
    if (title) button.title = ""; // Suppress the browser's second tooltip.
    // Once open, follow the pointer immediately across neighboring icons.
    if (keyboard || performance.now() - lastShown < 300) show();
    else timer = window.setTimeout(show, 350);
  }

  document.addEventListener(
    "pointerenter",
    (event) => {
      if (event.pointerType !== "touch" && event.target instanceof HTMLElement)
        enter(event.target);
    },
    true,
  );
  document.addEventListener(
    "pointerleave",
    (event) => {
      if (event.target === active) hide();
    },
    true,
  );
  document.addEventListener("focusin", ({ target }) => {
    if (target instanceof HTMLElement && target.matches(":focus-visible"))
      enter(target.closest<HTMLElement>(".md-book-sort") ?? target, true);
  });
  document.addEventListener("focusout", hide);
  document.addEventListener("pointerdown", hide, true);
  document.addEventListener("keydown", hide, true);
  window.addEventListener("scroll", hide, true);
  window.addEventListener("resize", hide);
  window.addEventListener("blur", hide);
}
