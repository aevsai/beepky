import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/react";
import {
  ArrowDownToLine,
  ArrowLeftToLine,
  ArrowRightToLine,
  ArrowUpToLine,
  Heading,
  Trash2,
} from "lucide-react";
import { cn } from "./cn";

type Position = { top: number; left: number };

function findTablePosition(
  editor: Editor,
): { from: number; node: HTMLElement } | null {
  const { selection } = editor.state;
  const $from = selection.$from;

  for (let depth = $from.depth; depth > 0; depth--) {
    if ($from.node(depth).type.name === "table") {
      const tablePos = $from.before(depth);
      const dom = editor.view.nodeDOM(tablePos) as HTMLElement | null;
      if (dom instanceof HTMLElement) {
        return { from: tablePos, node: dom };
      }
      return null;
    }
  }
  return null;
}

interface TableMenuProps {
  editor: Editor | null;
  csv?: boolean;
}

export function TableMenu({ editor, csv }: TableMenuProps) {
  const [position, setPosition] = useState<Position | null>(null);
  const frameRef = useRef<number | null>(null);

  const updatePosition = useCallback(() => {
    if (!editor) {
      setPosition(null);
      return;
    }

    if (!editor.isEditable || !editor.isActive("table") || !editor.isFocused) {
      setPosition(null);
      return;
    }

    const found = findTablePosition(editor);
    if (!found) {
      setPosition(null);
      return;
    }

    const rect = found.node.getBoundingClientRect();
    const panel = found.node
      .closest(".editor-document-scroll")
      ?.getBoundingClientRect();
    const top = panel?.top ?? 0;
    if (rect.bottom < top || rect.top > (panel?.bottom ?? window.innerHeight)) {
      setPosition(null);
      return;
    }
    setPosition({ top: Math.max(top + 6, rect.top - 40), left: rect.left });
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
    scheduleUpdate();
    editor.on("selectionUpdate", scheduleUpdate);
    editor.on("transaction", scheduleUpdate);
    editor.on("focus", scheduleUpdate);
    editor.on("blur", scheduleUpdate);
    window.addEventListener("scroll", scheduleUpdate, true);
    window.addEventListener("resize", scheduleUpdate);
    return () => {
      editor.off("selectionUpdate", scheduleUpdate);
      editor.off("transaction", scheduleUpdate);
      editor.off("focus", scheduleUpdate);
      editor.off("blur", scheduleUpdate);
      window.removeEventListener("scroll", scheduleUpdate, true);
      window.removeEventListener("resize", scheduleUpdate);
      if (frameRef.current !== null) {
        cancelAnimationFrame(frameRef.current);
      }
    };
  }, [editor, scheduleUpdate]);

  if (!editor || !position) return null;

  const run = (fn: () => void) => (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    fn();
  };

  return createPortal(
    <div
      className="table-menu fixed z-50 flex items-center gap-0.5 rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md"
      role="group"
      aria-label="Table editing"
      style={position}
      onMouseDown={(e) => e.preventDefault()}
    >
      <ToolbarButton
        title="Add row above"
        onClick={run(() => editor.chain().focus().addRowBefore().run())}
      >
        <ArrowUpToLine className="size-3.5" />
      </ToolbarButton>
      <ToolbarButton
        title="Add row below"
        onClick={run(() => editor.chain().focus().addRowAfter().run())}
      >
        <ArrowDownToLine className="size-3.5" />
      </ToolbarButton>
      <ToolbarButton
        title="Delete row"
        onClick={run(() => editor.chain().focus().deleteRow().run())}
        disabled={!editor.can().deleteRow()}
      >
        <Trash2 className="size-3.5" />
        <span className="type-ui font-medium">row</span>
      </ToolbarButton>

      <Divider />

      <ToolbarButton
        title="Add column left"
        onClick={run(() => editor.chain().focus().addColumnBefore().run())}
      >
        <ArrowLeftToLine className="size-3.5" />
      </ToolbarButton>
      <ToolbarButton
        title="Add column right"
        onClick={run(() => editor.chain().focus().addColumnAfter().run())}
      >
        <ArrowRightToLine className="size-3.5" />
      </ToolbarButton>
      <ToolbarButton
        title="Delete column"
        onClick={run(() => editor.chain().focus().deleteColumn().run())}
        disabled={!editor.can().deleteColumn()}
      >
        <Trash2 className="size-3.5" />
        <span className="type-ui font-medium">col</span>
      </ToolbarButton>

      <Divider />

      <ToolbarButton
        title="Toggle header row"
        onClick={run(() => editor.chain().focus().toggleHeaderRow().run())}
      >
        <Heading className="size-3.5" />
      </ToolbarButton>
      {!csv && (
        <ToolbarButton
          title="Delete table"
          onClick={run(() => editor.chain().focus().deleteTable().run())}
          className="text-destructive hover:text-destructive"
        >
          <Trash2 className="size-3.5" />
          <span className="type-ui font-medium">table</span>
        </ToolbarButton>
      )}
    </div>,
    document.body,
  );
}

interface ToolbarButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  children: React.ReactNode;
}

function ToolbarButton({
  children,
  className,
  disabled,
  ...props
}: ToolbarButtonProps) {
  return (
    <button
      type="button"
      aria-label={props.title}
      disabled={disabled}
      className={cn(
        "inline-flex h-6 items-center gap-1 rounded px-1.5 text-muted-foreground transition-colors",
        "hover:bg-muted hover:text-foreground",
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
