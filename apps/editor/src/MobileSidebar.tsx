import { useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject, type TouchEvent } from "react";
import { flushSync } from "react-dom";
import { BookOpen, FileSliders, ListTree, X } from "lucide-react";

export const sidebarTabs = {
  outline: ["Outline", ListTree, "list.bullet"],
  metadata: ["Metadata", FileSliders, "slider.horizontal.3"],
  book: ["Book", BookOpen, "book"],
} as const;
export type SidebarTab = keyof typeof sidebarTabs;
const order = Object.keys(sidebarTabs) as SidebarTab[];
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

type Drag = {
  x: number;
  y: number;
  id: number;
  edge: boolean;
  direction?: number;
  to?: SidebarTab;
  distance: number;
  width?: number;
  settling?: { animations: Animation[]; target: number };
};

// A swipe starts either on the editor's trailing edge or inside the open dialog.
// A preview never takes focus, so cancelling leaves the caret and keyboard alone.
export function useSidebarSwipe(
  page: RefObject<HTMLElement | null>,
  tab: SidebarTab | undefined,
  lastTab: SidebarTab,
  select: (next?: SidebarTab) => void,
) {
  const dialog = useRef<HTMLDialogElement>(null);
  const drag = useRef<Drag | null>(null);
  const [peek, setPeek] = useState<SidebarTab>();

  function reset() {
    if (!drag.current) return;
    drag.current.settling?.animations.forEach(animation => animation.cancel());
    drag.current = null;
    if (page.current) page.current.style.filter = "";
    const node = dialog.current;
    if (node) {
      delete node.dataset.swiping;
      node.style.opacity = "";
      node.querySelectorAll<HTMLElement>("[role=tabpanel]").forEach(panel => panel.style.translate = "");
      node.querySelectorAll<HTMLElement>("[role=tab]").forEach(button => button.style.removeProperty("--tab-weight"));
    }
    setPeek(undefined);
  }
  useLayoutEffect(() => reset, [tab]);

  function panels(start: Drag, distance: number) {
    const node = dialog.current!;
    const width = start.width!;
    const panel = (key: SidebarTab) => node.querySelector<HTMLElement>(`[data-panel=${key}]`)!;
    if (tab && start.to) {
      const dx = distance * start.direction!;
      const button = (key: SidebarTab) => node.querySelector<HTMLElement>(`[data-tab=${key}]`)!;
      return [
        [panel(tab), "translate", `${dx}px`],
        [panel(start.to), "translate", `${dx - width * start.direction!}px`],
        [button(tab), "--tab-weight", String(1 - distance / width)],
        [button(start.to), "--tab-weight", String(distance / width)],
      ] as const;
    }
    // Mirror Home: the page and the backdrop stay put, only the content moves.
    const revealed = tab ? width - distance : distance;
    const progress = revealed / width;
    return [
      [page.current!, "filter", `blur(${16 * progress}px)`],
      [node, "opacity", String(progress)],
      [panel(tab ?? lastTab), "translate", `${width - revealed}px`],
    ] as const;
  }

  function draw(start: Drag) {
    if (!start.width) return;
    for (const [node, property, value] of panels(start, Math.min(start.width, start.distance)))
      node.style.setProperty(property, value);
  }

  async function end(released: boolean) {
    const start = drag.current;
    if (!start || start.settling) return;
    if (!start.direction) {
      drag.current = null;
      return;
    }
    const commit = released && start.distance >= 64;
    if (start.width) {
      const target = commit ? start.width : 0;
      const animations = panels(start, target).map(([node, property, value]) =>
        node.animate([{ [property]: node.style.getPropertyValue(property) }, { [property]: value }], {
          duration: 250, easing: "cubic-bezier(0.32, 0.72, 0, 1)", fill: "forwards",
        }),
      );
      start.settling = { animations, target };
      await Promise.allSettled(animations.map(animation => animation.finished));
      if (drag.current !== start) return;
    }
    flushSync(() => {
      reset();
      if (commit) select(start.to);
    });
    if (commit && tab && start.to)
      dialog.current?.querySelector<HTMLButtonElement>('[role=tab][aria-selected=true]')?.focus({ preventScroll: true });
  }

  function onTouchStart(event: TouchEvent<HTMLElement>) {
    const previous = drag.current;
    if (previous && !previous.settling) return end(false);
    const target = event.target as Element;
    if (event.touches.length !== 1 || (window.visualViewport?.scale ?? 1) !== 1 ||
        target.closest("input, select, [popover]") || (tab && target.closest("textarea"))) return;
    const { clientX: x, clientY: y, identifier: id } = event.touches[0];
    if (previous?.settling) {
      // Re-grab the moving panel at its current position instead of jumping to the target.
      const { animations, target } = previous.settling;
      const progress = animations[0].effect?.getComputedTiming().progress ?? 0;
      const distance = previous.distance + (target - previous.distance) * progress;
      drag.current = { ...previous, id, y, x: x - distance * previous.direction!, distance, settling: undefined };
      draw(drag.current);
      animations.forEach(animation => animation.cancel());
      return;
    }
    const bounds = event.currentTarget.getBoundingClientRect();
    if (!tab && (bounds.right - x > 32 || window.getSelection()?.isCollapsed === false ||
        target.closest("button, dialog, pre, .tableWrapper, .file-embed, [data-table-focus]"))) return;
    drag.current = { x, y, id, edge: x - bounds.left <= 32, distance: 0 };
  }

  function onTouchMove(event: TouchEvent<HTMLElement>) {
    const start = drag.current;
    if (!start || start.settling) return;
    const touch = event.touches[0];
    if (event.touches.length !== 1 || touch.identifier !== start.id) return end(false);
    const dx = touch.clientX - start.x;
    const dy = Math.abs(touch.clientY - start.y);
    if (!start.direction) {
      if (dy > 8 && dy * 2 > Math.abs(dx)) return end(false);
      if (Math.abs(dx) < 8) return;
      const direction = Math.sign(dx);
      if (!tab && direction > 0) return end(false);
      // Right goes back one tab. At Outline, or from the left edge, dismiss instead.
      start.to = !tab ? lastTab : direction > 0 && start.edge
        ? undefined : order[order.indexOf(tab) - direction];
      if (!start.to && direction < 0) return end(false);
      start.direction = direction;
      if (!reduced()) {
        flushSync(() => setPeek(start.to));
        const node = dialog.current!;
        delete node.dataset.tabTap;
        start.width = node.offsetWidth;
        if (!tab || !start.to) node.dataset.swiping = "";
      }
    }
    start.distance = Math.min(start.width ?? Infinity, Math.max(0, dx * start.direction));
    draw(start);
  }

  return {
    dialog, peek,
    handlers: {
      onTouchStart, onTouchMove,
      onTouchEnd: (event: TouchEvent) => end(event.changedTouches[0]?.identifier === drag.current?.id),
      onTouchCancel: () => end(false),
    },
  };
}

export function MobileSidebar({ tab, swipe, select, close, panels }: {
  tab?: SidebarTab;
  swipe: ReturnType<typeof useSidebarSwipe>;
  select: (tab: SidebarTab) => void;
  close: () => void;
  panels: Record<SidebarTab, ReactNode>;
}) {
  const { dialog, peek, handlers } = swipe;
  const id = useId();
  const selected = tab ?? peek!;
  const preview = !tab;
  useLayoutEffect(() => {
    if (!preview) dialog.current!.showModal();
  }, [preview]);
  return (
    <dialog
      ref={dialog}
      className="md-document-sidebar"
      aria-label={sidebarTabs[selected][0]}
      open={preview || undefined}
      inert={preview}
      onClose={close}
      {...handlers}
    >
      <div role="tablist" aria-label="Document tools" onKeyDown={(event) => {
        const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
        const index = buttons.indexOf(event.target as HTMLButtonElement);
        const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: buttons.length - 1 }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        const button = buttons[(next + buttons.length) % buttons.length];
        button.focus();
        button.click();
      }}>
        {order.map((key) => {
          const [label, Icon] = sidebarTabs[key];
          return (
            <button
              key={key} id={`${id}-${key}`} role="tab" data-tab={key} aria-label={label}
              aria-controls={`${id}-${key}-panel`} aria-selected={selected === key} tabIndex={selected === key ? 0 : -1}
              onClick={() => {
                dialog.current!.dataset.tabTap = "";
                select(key);
              }}
            >
              <Icon /><span aria-hidden="true">{label}</span>
            </button>
          );
        })}
      </div>
      <button aria-label="Close document sidebar" onClick={close}><X /></button>
      {order.map(key => (
        <div key={key} data-panel={key} id={`${id}-${key}-panel`} role="tabpanel"
          aria-labelledby={`${id}-${key}`} tabIndex={0} inert={key !== selected}
          hidden={key !== selected && key !== peek}>
          {panels[key]}
        </div>
      ))}
    </dialog>
  );
}
