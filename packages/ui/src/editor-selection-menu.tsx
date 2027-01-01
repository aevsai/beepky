import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/react";
import {
  Bold,
  Code,
  Copy,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  List,
  ListOrdered,
  Quote,
  Strikethrough,
} from "./icons";
import { cn } from "./cn";
import { editorHtmlToMarkdown } from "./lib/editor-markdown";

export function selectionMarkdown(view: Editor["view"]) {
  const { dom } = view.serializeForClipboard(view.state.selection.content());
  return editorHtmlToMarkdown(dom.innerHTML).trim();
}

export async function copySelectionMarkdown(view: Editor["view"]) {
  await navigator.clipboard.writeText(selectionMarkdown(view));
}

type Position = { top: number; left: number };

const TOOLBAR_HEIGHT = 32;
const GAP = 8;
const HORIZONTAL_PADDING = 8;

interface SelectionMenuProps {
  editor: Editor | null;
  children?: React.ReactNode;
  copySelection?: typeof copySelectionMarkdown;
}

export function SelectionMenu({
  editor,
  copySelection,
  children,
}: SelectionMenuProps) {
  const [position, setPosition] = useState<Position | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const frameRef = useRef<number | null>(null);
  const isPointerDownRef = useRef(false);

  const updatePosition = useCallback(() => {
    if (!editor) {
      setPosition(null);
      return;
    }

    // Wait until the user has released the mouse before showing the menu.
    if (isPointerDownRef.current) {
      setPosition(null);
      return;
    }

    const { selection } = editor.state;
    if (!editor.isEditable || selection.empty) {
      setPosition(null);
      return;
    }

    if (
      !editor.isFocused &&
      !menuRef.current?.contains(document.activeElement)
    ) {
      setPosition(null);
      return;
    }

    const { from, to } = selection;
    let startCoords: { left: number; top: number; bottom: number };
    let endCoords: { left: number; top: number; bottom: number };
    try {
      startCoords = editor.view.coordsAtPos(from);
      endCoords = editor.view.coordsAtPos(to);
    } catch {
      setPosition(null);
      return;
    }

    const top = Math.min(startCoords.top, endCoords.top);
    const centerLeft = (startCoords.left + endCoords.left) / 2;

    const menuWidth = menuRef.current?.offsetWidth ?? 320;
    const minLeft = HORIZONTAL_PADDING;
    const maxLeft = window.innerWidth - menuWidth - HORIZONTAL_PADDING;
    const desiredLeft = centerLeft - menuWidth / 2;
    const left = Math.max(minLeft, Math.min(maxLeft, desiredLeft));

    let nextTop = top - TOOLBAR_HEIGHT - GAP;
    if (nextTop < HORIZONTAL_PADDING) {
      // If there isn't space above, place below the selection.
      nextTop = Math.max(startCoords.bottom, endCoords.bottom) + GAP;
    }

    setPosition({ top: nextTop, left });
  }, [editor]);

  const scheduleUpdate = useCallback(() => {
    if (frameRef.current !== null) {
      cancelAnimationFrame(frameRef.current);
    }
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null;
      updatePosition();
    });
  }, [updatePosition]);

  useEffect(() => {
    if (!editor) return;
    const handlePointerDown = (event: PointerEvent) => {
      // Ignore clicks on the menu itself so its buttons stay reachable.
      const target = event.target as Node | null;
      if (target && menuRef.current?.contains(target)) return;
      isPointerDownRef.current = true;
      setPosition(null);
    };
    const handlePointerUp = () => {
      isPointerDownRef.current = false;
      scheduleUpdate();
    };

    scheduleUpdate();
    editor.on("selectionUpdate", scheduleUpdate);
    editor.on("transaction", scheduleUpdate);
    editor.on("focus", scheduleUpdate);
    editor.on("blur", scheduleUpdate);
    window.addEventListener("scroll", scheduleUpdate, true);
    window.addEventListener("resize", scheduleUpdate);
    window.addEventListener("pointerdown", handlePointerDown, true);
    window.addEventListener("pointerup", handlePointerUp, true);
    window.addEventListener("pointercancel", handlePointerUp, true);
    return () => {
      editor.off("selectionUpdate", scheduleUpdate);
      editor.off("transaction", scheduleUpdate);
      editor.off("focus", scheduleUpdate);
      editor.off("blur", scheduleUpdate);
      window.removeEventListener("scroll", scheduleUpdate, true);
      window.removeEventListener("resize", scheduleUpdate);
      window.removeEventListener("pointerdown", handlePointerDown, true);
      window.removeEventListener("pointerup", handlePointerUp, true);
      window.removeEventListener("pointercancel", handlePointerUp, true);
      if (frameRef.current !== null) {
        cancelAnimationFrame(frameRef.current);
      }
    };
  }, [editor, scheduleUpdate]);

  if (!editor || !position) return null;

  return createPortal(
    <div
      ref={menuRef}
      role="toolbar"
      aria-label="Format selection"
      className="selection-menu fixed z-50 flex items-center gap-0.5 rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md"
      style={{ top: position.top, left: position.left }}
      onMouseDown={(e) => e.preventDefault()}
      onBlur={scheduleUpdate}
    >
      <FormattingButtons editor={editor} copySelection={copySelection} />
      {children}
    </div>,
    document.body,
  );
}

export function FormattingButtons({
  editor,
  copySelection = copySelectionMarkdown,
}: {
  editor: Editor;
  copySelection?: typeof copySelectionMarkdown;
}) {
  const run = (fn: () => void) => (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    fn();
  };
  const active = editor.isActive.bind(editor);
  const copyOnly =
    active("codeBlock") ||
    active("sourceBlock") ||
    active("blockMath") ||
    active("inlineMath");

  return (
    <>
      {!copyOnly && (
        <>
          <ToolbarButton
            title="Bold (⌘B)"
            active={active("bold")}
            onClick={run(() => editor.chain().focus().toggleBold().run())}
          >
            <Bold className="size-3.5" />
          </ToolbarButton>
          <ToolbarButton
            title="Italic (⌘I)"
            active={active("italic")}
            onClick={run(() => editor.chain().focus().toggleItalic().run())}
          >
            <Italic className="size-3.5" />
          </ToolbarButton>
          <ToolbarButton
            title="Strikethrough"
            active={active("strike")}
            onClick={run(() => editor.chain().focus().toggleStrike().run())}
          >
            <Strikethrough className="size-3.5" />
          </ToolbarButton>
          <ToolbarButton
            title="Inline code"
            active={active("code")}
            onClick={run(() => editor.chain().focus().toggleCode().run())}
          >
            <Code className="size-3.5" />
          </ToolbarButton>

          <Divider />

          <ToolbarButton
            title="Heading 1"
            active={active("heading", { level: 1 })}
            onClick={run(() =>
              editor.chain().focus().toggleHeading({ level: 1 }).run(),
            )}
          >
            <Heading1 className="size-3.5" />
          </ToolbarButton>
          <ToolbarButton
            title="Heading 2"
            active={active("heading", { level: 2 })}
            onClick={run(() =>
              editor.chain().focus().toggleHeading({ level: 2 }).run(),
            )}
          >
            <Heading2 className="size-3.5" />
          </ToolbarButton>
          <ToolbarButton
            title="Heading 3"
            active={active("heading", { level: 3 })}
            onClick={run(() =>
              editor.chain().focus().toggleHeading({ level: 3 }).run(),
            )}
          >
            <Heading3 className="size-3.5" />
          </ToolbarButton>

          <Divider />

          <ToolbarButton
            title="Bullet list"
            active={active("bulletList")}
            onClick={run(() => editor.chain().focus().toggleBulletList().run())}
          >
            <List className="size-3.5" />
          </ToolbarButton>
          <ToolbarButton
            title="Ordered list"
            active={active("orderedList")}
            onClick={run(() =>
              editor.chain().focus().toggleOrderedList().run(),
            )}
          >
            <ListOrdered className="size-3.5" />
          </ToolbarButton>
          <ToolbarButton
            title="Blockquote"
            active={active("blockquote")}
            onClick={run(() => editor.chain().focus().toggleBlockquote().run())}
          >
            <Quote className="size-3.5" />
          </ToolbarButton>
        </>
      )}

      {!editor.state.selection.empty && (
        <>
          {!copyOnly && <Divider />}
          <ToolbarButton
            title="Copy Markdown (⌘⇧M)"
            aria-label="Copy Markdown"
            onClick={run(() => {
              void copySelection(editor.view).catch((error) => {
                console.error(
                  "[SelectionMenu] Failed to copy Markdown:",
                  error,
                );
              });
            })}
          >
            <Copy className="size-3.5" />
          </ToolbarButton>
        </>
      )}
    </>
  );
}

interface ToolbarButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
  children: React.ReactNode;
}

function ToolbarButton({
  active,
  children,
  className,
  disabled,
  ...props
}: ToolbarButtonProps) {
  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={props.title}
      aria-pressed={active}
      className={cn(
        "inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors",
        "hover:bg-muted hover:text-foreground",
        active && "bg-muted text-foreground",
        "disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-muted-foreground",
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}

function Divider() {
  return <div className="mx-0.5 h-4 w-px bg-border" />;
}
