import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import type { Node } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Editor } from "@tiptap/react";
import {
  ArrowDownToLine,
  ArrowLeftToLine,
  ArrowRightToLine,
  ArrowUpToLine,
  Heading,
  Maximize2,
  Minimize2,
  MoveHorizontal,
  Trash2,
} from "lucide-react";
import { cn } from "./cn";

type Position = { top: number; left: number; table?: HTMLElement };

// Keep width overrides attached to their tables through edits, outside file content and undo.
const widths = new PluginKey<DecorationSet>("tableWidths");
function tableWidths(
  doc: Node,
  previous = DecorationSet.empty,
  toggle?: number,
) {
  const overrides = new Map(
    previous.find().map(({ from, spec }) => [from, spec.wide]),
  );
  const decorations: Decoration[] = [];
  doc.forEach((node, from) => {
    if (node.type.name !== "table") return;
    const auto = (node.firstChild?.childCount ?? 0) >= 4;
    let wide = overrides.get(from);
    if (toggle === from) wide = (wide ?? auto) === auto ? !auto : undefined;
    if (wide === undefined && !auto) return;
    decorations.push(
      Decoration.node(
        from,
        from + node.nodeSize,
        wide === false ? {} : { "data-table-wide": wide ? "manual" : "auto" },
        { wide },
      ),
    );
  });
  return DecorationSet.create(doc, decorations);
}

const widthPlugin = new Plugin<DecorationSet>({
  key: widths,
  state: {
    init: (_, { doc }) => tableWidths(doc),
    apply(tr, previous) {
      const toggle = tr.getMeta(widths);
      if (!tr.docChanged && toggle === undefined) return previous;
      return tableWidths(tr.doc, previous.map(tr.mapping, tr.doc), toggle);
    },
  },
  props: { decorations: (state) => widths.getState(state) },
});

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
  const [focused, setFocused] = useState<HTMLElement>();
  useEffect(() => {
    if (
      !editor ||
      editor.isDestroyed ||
      !editor.view.dom.closest("[data-table-tools]")
    )
      return;
    editor.registerPlugin(widthPlugin);
    return () => {
      if (!editor.isDestroyed) editor.unregisterPlugin(widths);
    };
  }, [editor]);
  useLayoutEffect(() => {
    if (!focused || !editor) return;
    const panel = focused.closest<HTMLElement>(".editor-document-scroll");
    if (!panel) return;
    const top = panel.scrollTop;
    const left = focused.scrollLeft;
    // Direct DOM attributes would make ProseMirror reparse the table as an edit.
    const key = new PluginKey("tableFocus");
    editor.registerPlugin(
      new Plugin({
        key,
        props: {
          decorations({ doc, selection: { $from } }) {
            if (!$from.depth || $from.node(1).type.name !== "table")
              return null;
            return DecorationSet.create(doc, [
              Decoration.node($from.before(1), $from.after(1), {
                "data-table-focus": "",
              }),
            ]);
          },
        },
      }),
    );
    panel.scrollTop = 0;
    const { $from } = editor.state.selection;
    if ($from.depth >= 3) {
      const cell = editor.view.nodeDOM($from.before(3));
      if (cell instanceof HTMLElement)
        cell.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    }
    function escape(event: KeyboardEvent) {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !document.querySelector("dialog[open]") &&
        !(
          "showPopover" in HTMLElement.prototype &&
          document.querySelector(":popover-open")
        )
      ) {
        event.preventDefault();
        setFocused(undefined);
      }
    }
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("keydown", escape, true);
      if (!editor.isDestroyed) editor.unregisterPlugin(key);
      focused.scrollTop = 0;
      focused.scrollLeft = left;
      panel.scrollTop = top;
    };
  }, [editor, focused]);

  const updatePosition = useCallback(() => {
    if (!editor || editor.isDestroyed) {
      setPosition(null);
      return;
    }

    const found =
      editor.isEditable && editor.isActive("table")
        ? findTablePosition(editor)
        : null;
    if (focused && focused !== found?.node) setFocused(undefined);
    if (!found || (!editor.isFocused && !focused)) {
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
    const table =
      found.node.parentElement === editor.view.dom &&
      found.node.closest("[data-table-tools]")
        ? found.node
        : undefined;
    const start =
      table?.querySelector("table")?.getBoundingClientRect().left ?? rect.left;
    setPosition({
      top: Math.max(top + 6, rect.top - 40),
      left: Math.max(rect.left, start),
      table,
    });
  }, [editor, focused]);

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
    const observer = new ResizeObserver(scheduleUpdate);
    observer.observe(editor.view.dom);
    return () => {
      observer.disconnect();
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
      style={{
        top: position.top,
        left: position.left,
        maxWidth: position.table
          ? `calc(100vw - ${position.left + 8}px)`
          : undefined,
      }}
      onMouseDown={(e) => e.preventDefault()}
    >
      {position.table && (
        <>
          <ToolbarButton
            title={focused ? "Exit table focus" : "Focus table"}
            aria-pressed={!!focused}
            onClick={run(() =>
              setFocused(focused ? undefined : position.table),
            )}
          >
            {focused ? <Minimize2 /> : <Maximize2 />}
          </ToolbarButton>
          {!focused && (
            <ToolbarButton
              title="Wide table"
              aria-pressed={position.table.hasAttribute("data-table-wide")}
              onClick={run(() => {
                const table = findTablePosition(editor);
                if (table)
                  editor.view.dispatch(
                    editor.state.tr.setMeta(widths, table.from),
                  );
              })}
            >
              <MoveHorizontal />
            </ToolbarButton>
          )}
          <Divider />
        </>
      )}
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
