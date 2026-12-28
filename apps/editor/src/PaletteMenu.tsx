import type { KeyboardEvent, ReactNode } from "react";

export function navigatePalette(
  event: KeyboardEvent<HTMLElement>,
  selector: string,
) {
  const { key, target } = event;
  if (
    event.nativeEvent.isComposing ||
    !["ArrowUp", "ArrowDown", "Enter"].includes(key)
  )
    return;
  const items = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>(selector),
  );
  const index = items.indexOf(target as HTMLElement);
  if (index < 0 || items.length < 2) return;
  if (key === "Enter") {
    if (!(target instanceof HTMLInputElement)) return;
    event.preventDefault();
    items[1].focus();
    items[1].click();
  } else {
    event.preventDefault();
    items.at((index + (key === "ArrowDown" ? 1 : -1)) % items.length)?.focus();
  }
}

export function PaletteMenu({
  id,
  children,
}: {
  id: string;
  children: ReactNode;
}) {
  return (
    <div
      id={id}
      className="md-palette-menu"
      popover="auto"
      onToggle={(event) => {
        if (event.newState !== "open") return;
        const menu = event.currentTarget;
        (
          menu.querySelector<HTMLButtonElement>('[aria-pressed="true"]') ??
          menu.querySelector<HTMLButtonElement>("button:enabled")
        )?.focus();
      }}
      onBeforeToggle={(event) => {
        if (event.newState !== "open") return;
        const menu = event.currentTarget;
        const rect = menu.previousElementSibling!.getBoundingClientRect();
        menu.style.top = `min(${rect.bottom + 4}px, 100dvh - var(--menu-space, 0px))`;
        menu.style.right = `min(${window.innerWidth - rect.right}px, 100vw - var(--menu-width) - 8px)`;
      }}
      onClick={(event) => {
        if ((event.target as Element).closest("button"))
          event.currentTarget.hidePopover?.();
      }}
      onKeyDown={(event) => navigatePalette(event, "button:enabled")}
    >
      {children}
    </div>
  );
}
