import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { RichEditorInstance } from "@beepky/ui/rich-editor";
import { locate } from "./Notes";
import { noteText, useNotes } from "./Sticky";
import { writingTypeface } from "./Writing";

type Surface = HTMLElement & { editor?: RichEditorInstance };

// Tiptap exposes its instance on the editing surface. Never attach inside
// ProseMirror's editable DOM or to a source, CSV or proposal preview.
export function documentSurface(node: Element) {
  return node
    .closest(".md-mobile")
    ?.querySelector<Surface>(
      '.md-body:not([data-proposal]) > .md-prose:not([hidden], .md-csv) .rich-editor-surface[aria-label="Document text"]',
    );
}

export function MobileMargins({
  target,
  location,
  open,
}: {
  target: string;
  location?: string;
  open: (noteId: string) => void;
}) {
  const root = useRef<HTMLSpanElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const [surface, setSurface] = useState<ReturnType<typeof documentSurface>>();
  const all = useNotes();
  const notes = useMemo(
    () =>
      all.filter(
        (note) =>
          note.target === target ||
          (location && note.pinnedLocation === location),
      ),
    [all, target, location],
  );
  const page = surface?.closest<HTMLElement>(".md-prose");

  // The editor mounts asynchronously and is replaced on source mode changes.
  useLayoutEffect(() => {
    if (!notes.length) return;
    const node = root.current!;
    const find = () => setSurface(documentSurface(node));
    find();
    const observer = new MutationObserver(find);
    observer.observe(node.parentElement!, {
      childList: true,
      subtree: true,
      attributeFilter: ["hidden", "data-proposal"],
    });
    return () => observer.disconnect();
  }, [target, !!notes.length]);

  useLayoutEffect(() => {
    if (!page || !surface || !layer.current) return;
    const rail = layer.current;
    const cards = Array.from(rail.children) as HTMLElement[];
    const editor = surface.editor;
    const position = () => {
      const size = cards[0].offsetWidth;
      if (!size) return;
      const origin = page.getBoundingClientRect().top - page.scrollTop;
      const positions = cards.map((card, i) => {
        const note = notes[i];
        const from =
          editor &&
          !editor.isDestroyed &&
          note.target === target &&
          locate(editor, note);
        const top = from
          ? editor.view.coordsAtPos(from).top - origin - size / 2
          : (note.target === target && note.position?.y) || 24;
        return { card, top };
      });
      // Alternate in reading order. If two notes share an anchor, keep both reachable.
      const next = [14, 14];
      positions
        .sort((a, b) => a.top - b.top)
        .forEach(({ card, top }, i) => {
          const side = i % 2;
          const y = Math.max(next[side], top);
          card.dataset.side = side ? "right" : "left";
          card.style.top = `${y}px`;
          next[side] = y + size + 12;
        });
    };
    let frame = 0;
    function measure() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(position);
    }
    position();
    const observer = new ResizeObserver(measure);
    observer.observe(surface);
    observer.observe(page);
    editor?.on("update", measure);
    const detach = pull(page, rail);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      editor?.off("update", measure);
      detach();
    };
  }, [surface, page, notes, target]);

  return (
    <>
      <span ref={root} hidden />
      {!!notes.length &&
        page &&
        createPortal(
          <div
            className="mobile-margins"
            ref={layer}
            role="group"
            aria-label="Document stickies"
          >
            {notes.map((note) => (
              <button
                key={note.id}
                className="mobile-sticky-paper"
                data-typeface={writingTypeface(note.typeface)}
                aria-label={`Edit sticky: ${noteText(note) || note.quote || "Empty sticky"}`}
                onClick={() => open(note.id)}
              >
                {noteText(note) || note.quote || "Empty sticky"}
              </button>
            ))}
          </div>,
          page,
        )}
    </>
  );
}

function pull(page: HTMLElement, rail: HTMLElement) {
  const moving = page.querySelectorAll<HTMLElement>(
    ":scope > :is(.rich-editor, .md-heading-icon, .mobile-margins)",
  );
  let pointer: PointerEvent | undefined;
  let frame = 0,
    x = 0,
    start = 0,
    limit = 0,
    time = 0,
    velocity = 0;
  let dragging = false,
    skipClick = false;
  function draw(value: number) {
    x = value;
    for (const element of moving)
      element.style.translate = value ? `${value}px` : "";
  }
  function center(speed = 0) {
    cancelAnimationFrame(frame);
    if (!x || matchMedia("(prefers-reduced-motion: reduce)").matches)
      return draw(0);
    const begin = performance.now(),
      distance = x;
    // Damped spring: 0.3s response, 0.8 damping, inheriting the release velocity.
    const frequency = (2 * Math.PI) / 0.3,
      decay = 0.8 * frequency,
      rate = 0.6 * frequency;
    const carry = (speed + distance * decay) / rate;
    function spring(now: number) {
      const t = Math.max(0, now - begin) / 1000;
      if (t >= 0.5) return draw(0);
      draw(
        Math.exp(-decay * t) *
          (distance * Math.cos(rate * t) + carry * Math.sin(rate * t)),
      );
      frame = requestAnimationFrame(spring);
    }
    frame = requestAnimationFrame(spring);
  }
  function begin(event: PointerEvent) {
    if (pointer) return end();
    if (
      !rail.firstElementChild ||
      page.querySelector("[data-table-focus]") ||
      getComputedStyle(rail).getPropertyValue("--margins-visible")
    )
      return;
    skipClick = false;
    const target = event.target as Element;
    if (
      event.button !== 0 ||
      // Reserve the edges for Home and the document sidebar.
      (event.pointerType === "touch" && (event.clientX - page.getBoundingClientRect().left <= 32 ||
        page.getBoundingClientRect().right - event.clientX <= 32)) ||
      event.isPrimary === false ||
      target.closest(
        "a, input, label, button:not(.mobile-sticky-paper), textarea, select, pre, .tableWrapper, .file-embed, [data-table-focus], [contenteditable=false]",
      ) ||
      target.closest("[contenteditable=true]:focus") ||
      !window.getSelection()?.isCollapsed
    )
      return;
    cancelAnimationFrame(frame);
    pointer = event;
    start = x;
    limit = (rail.firstElementChild as HTMLElement).offsetWidth + 9;
    velocity = 0;
    time = event.timeStamp;
  }
  function move(event: PointerEvent) {
    if (!pointer || event.pointerId !== pointer.pointerId) return;
    const dx = event.clientX - pointer.clientX,
      dy = Math.abs(event.clientY - pointer.clientY);
    if (!dragging) {
      if (
        (dy >= 8 && Math.abs(dx) < 2 * dy) ||
        !window.getSelection()?.isCollapsed
      )
        return end();
      if (Math.abs(dx) <= 22) return;
      dragging = skipClick = true;
      page.setPointerCapture?.(pointer.pointerId);
      page.classList.add("mobile-pulling");
    }
    const value = start + Math.sign(dx) * Math.max(0, Math.abs(dx) - 22);
    const over = Math.abs(value) - limit,
      dim = page.clientWidth * 0.12;
    const next =
      over > 0
        ? Math.sign(value) * (limit + (over * dim * 0.3) / (dim + 0.3 * over))
        : value;
    const dt = event.timeStamp - time;
    if (dt > 0)
      velocity = Math.max(-1200, Math.min(1200, ((next - x) * 1000) / dt));
    time = event.timeStamp;
    draw(next);
  }
  function end(event?: PointerEvent) {
    if (!pointer || (event && pointer.pointerId !== event.pointerId)) return;
    pointer = undefined;
    dragging = false;
    page.classList.remove("mobile-pulling");
    center(
      event?.type === "pointerup" && event.timeStamp - time < 60 ? velocity : 0,
    );
  }
  function lost(event: PointerEvent) {
    // Touch transfers its implicit capture from the pressed child to the page.
    if (event.target === page) end(event);
  }
  function reset() {
    end();
    cancelAnimationFrame(frame);
    draw(0);
  }
  function escape(event: KeyboardEvent) {
    if (event.key === "Escape") end();
  }
  function click(event: MouseEvent) {
    if (!skipClick || !event.detail) return;
    event.preventDefault();
    event.stopPropagation();
    skipClick = false;
  }
  const controller = new AbortController();
  const { signal } = controller;
  page.addEventListener("pointerdown", begin, { signal });
  page.addEventListener("pointermove", move, { signal });
  window.addEventListener("pointerup", end, { signal });
  window.addEventListener("pointercancel", end, { signal });
  page.addEventListener("lostpointercapture", lost, { signal });
  page.addEventListener("click", click, { capture: true, signal });
  page.addEventListener(
    "scroll",
    () => {
      if (page.scrollLeft) page.scrollLeft = 0;
    },
    { signal },
  );
  window.addEventListener("keydown", escape, { signal });
  window.addEventListener("blur", reset, { signal });
  document.addEventListener("visibilitychange", reset, { signal });
  return () => {
    controller.abort();
    reset();
  };
}
