import React, { useCallback, useEffect, useRef, useState } from "react";

import { createPortal } from "react-dom";
import { cn } from "./cn";
import type { Editor as OutlineEditor } from "@tiptap/react";

type OutlineItem = {
  /** Index among the document's non-empty headings. */
  index: number;
  level: number;
  text: string;
  pos: number;
};

/** A table of contents for a single heading is not worth the space. */
export const MIN_OUTLINE_ITEMS = 2;
const SCROLL_CONTAINER_SELECTOR = ".editor-document-scroll";

export const headingSlug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .trim()
    .replace(/\s+/g, "-");

export function headingAnchors(headings: string[]) {
  const seen = new Map<string, number>();
  return headings.map((text) => {
    const name = headingSlug(text);
    const count = seen.get(name) ?? 0;
    seen.set(name, count + 1);
    return count ? `${name}-${count}` : name;
  });
}

function collectOutlineItems(editor: OutlineEditor): OutlineItem[] {
  const items: OutlineItem[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name !== "heading") return;
    const text = node.textContent.trim();
    if (!text) return false;
    items.push({
      index: items.length,
      level: Number(node.attrs.level) || 1,
      text,
      pos,
    });
    return false;
  });
  return items;
}

function outlineSignature(items: OutlineItem[]): string {
  return items.map((item) => `${item.level}:${item.text}`).join("\n");
}

function headingElement(
  editor: OutlineEditor,
  item: OutlineItem,
): HTMLElement | null {
  try {
    const dom = editor.view.nodeDOM(item.pos);
    return dom instanceof HTMLElement ? dom : null;
  } catch {
    return null;
  }
}

// Both folder files and buffers own their editor, but share one workspace rail.
export const OutlineSlot = React.createContext<{
  container: HTMLElement | null;
  register?: React.RefCallback<HTMLElement>;
  visible: boolean;
  onNavigate?: (anchor: string) => void;
  minimum?: number;
} | null>(null);

export interface DocumentOutlineProps {
  editorRef: React.RefObject<{ getEditor(): OutlineEditor | null } | null>;
  /** Changes whenever the underlying editor instance is replaced. */
  editorKey: string;
}

export const DocumentOutline: React.FC<DocumentOutlineProps> = ({
  editorRef,
  editorKey,
}) => {
  const slot = React.useContext(OutlineSlot);
  const [items, setItems] = useState<OutlineItem[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const editorInstanceRef = useRef<OutlineEditor | null>(null);
  // Positions shift on every edit, so keep the latest ones outside of state.
  const itemsRef = useRef<OutlineItem[]>([]);
  // A clicked heading stays highlighted until the user scrolls on their own:
  // near the end of a document it cannot always reach the top of the view.
  const pinnedIndexRef = useRef<number | null>(null);

  useEffect(() => {
    let disposed = false;
    let attachFrame: number | null = null;
    let refreshFrame: number | null = null;
    let scrollFrame: number | null = null;
    let detach: (() => void) | null = null;
    let signature = "";

    setItems([]);
    setActiveIndex(0);
    itemsRef.current = [];
    editorInstanceRef.current = null;
    pinnedIndexRef.current = null;

    const attach = () => {
      if (disposed) return;
      const editor = editorRef.current?.getEditor();
      if (!editor || editor.isDestroyed) {
        attachFrame = window.requestAnimationFrame(attach);
        return;
      }
      attachFrame = null;
      editorInstanceRef.current = editor;
      const container = editor.view.dom.closest<HTMLElement>(
        SCROLL_CONTAINER_SELECTOR,
      );

      const updateActive = () => {
        scrollFrame = null;
        const current = itemsRef.current;
        if (disposed || !container || current.length === 0) return;
        const pinned = pinnedIndexRef.current;
        if (pinned !== null && pinned < current.length) {
          setActiveIndex(pinned);
          return;
        }

        const rect = container.getBoundingClientRect();
        const threshold =
          rect.top +
          (parseFloat(getComputedStyle(container).scrollPaddingTop) || 0) +
          8;
        let next = 0;
        for (const item of current) {
          const element = headingElement(editor, item);
          if (!element) continue;
          if (element.getBoundingClientRect().top <= threshold) {
            next = item.index;
          } else {
            break;
          }
        }
        const atBottom =
          container.scrollTop > 0 &&
          container.scrollTop + container.clientHeight >=
            container.scrollHeight - 2;
        if (atBottom) {
          next = current[current.length - 1]!.index;
        }
        setActiveIndex(next);
      };

      const scheduleActiveUpdate = () => {
        if (scrollFrame !== null) return;
        scrollFrame = window.requestAnimationFrame(updateActive);
      };

      const refresh = () => {
        refreshFrame = null;
        if (disposed || editor.isDestroyed) return;
        const nextItems = collectOutlineItems(editor);
        itemsRef.current = nextItems;
        const nextSignature = outlineSignature(nextItems);
        if (nextSignature !== signature) {
          signature = nextSignature;
          setItems(nextItems);
        }
        scheduleActiveUpdate();
      };

      const scheduleRefresh = () => {
        if (refreshFrame !== null) return;
        refreshFrame = window.requestAnimationFrame(refresh);
      };

      const releasePin = () => {
        if (pinnedIndexRef.current === null) return;
        pinnedIndexRef.current = null;
        scheduleActiveUpdate();
      };
      const userScrollEvents = [
        "wheel",
        "touchmove",
        "pointerdown",
        "keydown",
      ] as const;

      window.addEventListener("popstate", releasePin);
      editor.on("transaction", scheduleRefresh);
      const resize = new ResizeObserver(scheduleActiveUpdate);
      resize.observe(editor.view.dom);
      container?.addEventListener("scroll", scheduleActiveUpdate, {
        passive: true,
      });
      for (const eventName of userScrollEvents) {
        container?.addEventListener(eventName, releasePin, { passive: true });
      }
      detach = () => {
        resize.disconnect();
        window.removeEventListener("popstate", releasePin);
        editor.off("transaction", scheduleRefresh);
        container?.removeEventListener("scroll", scheduleActiveUpdate);
        for (const eventName of userScrollEvents) {
          container?.removeEventListener(eventName, releasePin);
        }
      };
      refresh();
    };

    attach();

    return () => {
      disposed = true;
      detach?.();
      if (attachFrame !== null) window.cancelAnimationFrame(attachFrame);
      if (refreshFrame !== null) window.cancelAnimationFrame(refreshFrame);
      if (scrollFrame !== null) window.cancelAnimationFrame(scrollFrame);
    };
  }, [editorKey, editorRef]);

  const handleSelect = useCallback((index: number) => {
    const editor = editorInstanceRef.current;
    const item = itemsRef.current[index];
    if (!editor || editor.isDestroyed || !item) return;
    const element = headingElement(editor, item);
    if (!element) return;
    const reduceMotion = window.matchMedia?.(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    pinnedIndexRef.current = index;
    setActiveIndex(index);
    element.scrollIntoView({
      behavior: reduceMotion ? "auto" : "smooth",
      block: "start",
    });
  }, []);

  useEffect(() => {
    if (!slot?.visible) return;
    slot.container
      ?.querySelector('[aria-current="location"]')
      ?.scrollIntoView?.({ block: "nearest" });
  }, [activeIndex, items, slot?.container, slot?.visible]);

  if (!slot?.container || items.length < (slot.minimum ?? MIN_OUTLINE_ITEMS)) return null;
  const minLevel = Math.min(...items.map((item) => item.level));

  return createPortal(
    <nav
      ref={slot.register}
      aria-label="Table of contents"
      className="py-4 pl-3"
    >
      {items.map((item) => {
        const active = item.index === activeIndex;
        return (
          <button
            type="button"
            key={item.index}
            className={cn(
              "relative block w-full rounded-md py-1.5 pr-2 text-left type-ui hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring",
              active
                ? "font-medium text-foreground before:absolute before:inset-y-1.5 before:left-0 before:w-0.5 before:rounded-full before:bg-current"
                : "text-muted-foreground",
            )}
            aria-current={active ? "location" : undefined}
            style={{
              paddingLeft: `${0.75 + (item.level - minLevel) * 0.75}rem`,
            }}
            title={item.text}
            onClick={() => {
              handleSelect(item.index);
              slot.onNavigate?.(
                headingAnchors(items.map((item) => item.text))[item.index]!,
              );
            }}
          >
            <span className="line-clamp-2 [overflow-wrap:anywhere]">
              {item.text}
            </span>
          </button>
        );
      })}
    </nav>,
    slot.container,
  );
};

export default DocumentOutline;
