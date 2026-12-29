import {
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { confirm } from "@tauri-apps/plugin-dialog";
import {
  ClipboardPaste,
  Copy,
  FileOutput,
  GripHorizontal,
  Link,
  Pin,
  PinOff,
  Save,
  StickyNote,
  Trash2,
} from "lucide-react";
import type { RichEditorInstance as Editor } from "@beepky/ui/rich-editor";
import { selectionMarkdown } from "@beepky/ui/editor-selection-menu";
import { useMenuCommands } from "./desktop-menu";
import { writingTypeface } from "./Writing";
import {
  newNote,
  noteText,
  Paper,
  storeNote,
  useNotes,
  type Note,
} from "./Sticky";

type StickyScope = "Document" | "Workspace";

// Location pins keep their original document (including any quote anchor).
export function useStickies(location?: string, workspace?: string) {
  const all = useNotes();
  const [view, setView] = useState<StickyScope | "Hidden">();
  const pinned = location && all.some((n) => n.pinnedLocation === location);
  let scope: StickyScope | undefined;
  if (view === "Workspace" && workspace) scope = "Workspace";
  else if (view === "Document" || (view !== "Hidden" && pinned))
    scope = "Document";
  return {
    all,
    location,
    workspace,
    scope,
    hidden: view === "Hidden",
    show: (scope?: StickyScope) => setView(scope ?? "Hidden"),
  };
}

export type NoteTools = ReturnType<typeof useStickies> & {
  browser?: boolean;
  aside?: ReactNode;
  copyOnly?: boolean;
  document: string;
  fail: (message: string) => void;
  export: (text: string, done?: (name: string) => void, link?: boolean) => void;
};

// Only reattach a moved quote if there is exactly one match. Never guess between duplicates.
export function locate(editor: Editor, note: Note) {
  const { doc } = editor.state;
  const { quote, from } = note;
  if (!quote) return;
  if (
    from &&
    from + quote.length <= doc.content.size &&
    doc.textBetween(from, from + quote.length, "\n") === quote
  )
    return from;
  const hits: number[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return;
    const text = node.textBetween(0, node.content.size, "", "\ufffc");
    const i = text.indexOf(quote);
    if (i >= 0) {
      hits.push(pos + 1 + i);
      if (text.indexOf(quote, i + 1) >= 0) hits.push(-1);
    }
    return false;
  });
  if (hits.length === 1) return hits[0];
}
function Margins({
  editor,
  notes,
  open,
}: {
  editor: Editor;
  notes: Note[];
  open: (id: string) => void;
}) {
  const surface = editor.view.dom;
  const scroll = surface.closest<HTMLElement>(".md-prose")!;
  const [markers, set] = useState<{ id: string; top: number }[]>([]);
  const map = useEffectEvent(
    ({ mapping, before, doc }: Editor["state"]["tr"]) => {
      for (const note of notes) {
        if (!note.from || !note.quote) continue;
        const end = note.from + note.quote.length;
        if (
          end > before.content.size ||
          before.textBetween(note.from, end, "\n", "\ufffc") !== note.quote
        )
          continue;
        const from = mapping.map(note.from, 1),
          to = mapping.map(end, -1);
        const quote =
          to > from ? doc.textBetween(from, to, "\n", "\ufffc") : note.quote;
        if (from !== note.from || quote !== note.quote)
          storeNote({ ...note, from, quote }, note);
      }
    },
  );
  useEffect(() => {
    if (!scroll) return;
    function measure() {
      if (editor.isDestroyed || !scroll.offsetWidth) return;
      const bounds = scroll.getBoundingClientRect();
      set(
        notes.flatMap((note) => {
          const pos = locate(editor, note);
          if (!pos) return [];
          return [
            {
              id: note.id,
              top:
                editor.view.coordsAtPos(pos).top -
                bounds.top +
                scroll.scrollTop,
            },
          ];
        }),
      );
    }
    let frame = requestAnimationFrame(measure);
    function schedule() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    }
    const observer = new ResizeObserver(schedule);
    observer.observe(surface);
    editor.on("update", schedule);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      editor.off("update", schedule);
    };
  }, [editor, scroll, surface, notes]);
  useEffect(() => {
    const track = ({ transaction }: { transaction: Editor["state"]["tr"] }) => {
      if (editor.isEditable && transaction.docChanged) map(transaction);
    };
    editor.on("transaction", track);
    return () => {
      editor.off("transaction", track);
    };
  }, [editor]);
  return (
    scroll &&
    createPortal(
      markers.map(({ id, top }) => (
        <button
          key={id}
          className="note-marker"
          style={{ top }}
          aria-label="Open margin note"
          title={notes.find((n) => n.id === id)?.text}
          onClick={() => open(id)}
        >
          ✎
        </button>
      )),
      scroll,
    )
  );
}

export function dateKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function NoteCard({
  note,
  commit = storeNote,
  index = 0,
  active,
  raise,
  quote,
  children,
}: {
  note: Note;
  commit?: (next: Note, previous: Note) => boolean;
  index?: number;
  active?: boolean;
  raise?: () => void;
  quote?: ReactNode;
  children: (handle: ReactNode) => ReactNode;
}) {
  const card = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; dx: number; dy: number } | null>(null);
  const point = useRef({ x: 0, y: 0 });
  // Unpinned y is measured on the page; pinned y is measured in the viewport.
  function scrollOffset() {
    return note.pinned
      ? 0
      : card.current!.closest<HTMLElement>(".md-prose, .md-body")!.scrollTop;
  }
  function place(position?: Note["position"], moving = false) {
    const item = card.current!;
    const sheet = item.closest<HTMLElement>(".md-prose, .md-body")!;
    // Saved x is window-relative. Let the sidebar cover the left margin, not push it into the text.
    const left = sheet.getBoundingClientRect().left;
    const right = left + sheet.clientWidth - item.offsetWidth - 12;
    const bottom =
      sheet.clientHeight -
      (item.querySelector<HTMLElement>(".sticky-sheet")?.offsetHeight ??
        item.offsetHeight) -
      8;
    const offset = index % 6;
    // Keep the default stack clear of the outline. Dragged positions stay free.
    let x = position?.x;
    if (x === undefined) {
      const rail = item
        .closest(".md-body")
        ?.querySelector(".md-outline")
        ?.getBoundingClientRect();
      const edge = rail?.width
        ? rail.left - item.parentElement!.getBoundingClientRect().left
        : sheet.clientWidth;
      x = left + edge - item.offsetWidth - 12 - offset * 28;
    }
    x = Math.max(
      moving || position?.x === undefined ? left : 0,
      Math.min(right, x),
    );
    const initial = Math.max(48, Math.min(bottom, 56 + offset * 44));
    const y = note.pinned
      ? Math.max(0, Math.min(bottom, position?.y ?? initial))
      : Math.max(0, position?.y ?? initial);
    item.style.marginLeft = `${x - left}px`;
    item.style.marginTop = `${y}px`;
    item.style.top = note.pinned ? `${y}px` : "auto";
    point.current = { x, y };
  }
  useLayoutEffect(() => {
    const item = card.current!;
    const resize = () => {
      if (!drag.current) place(note.position);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(item.closest(".md-prose, .md-body")!);
    const outline = item.closest(".md-body")?.querySelector(".md-outline");
    if (outline && note.position?.x === undefined) observer.observe(outline);
    observer.observe(item);
    return () => observer.disconnect();
  }, [index, note.position?.x, note.position?.y, note.pinned]);
  function save() {
    if (!commit({ ...note, position: point.current }, note))
      place(note.position);
  }
  const handle = (
    <>
      <button
        className="note-grip"
        aria-label="Move sticky"
        title="Drag or use arrow keys to move"
        onPointerDown={(event) => {
          if (event.button !== 0 || drag.current) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          const { x, y } = point.current;
          drag.current = {
            id: event.pointerId,
            dx: event.clientX - x,
            dy: event.clientY + scrollOffset() - y,
          };
        }}
        onPointerMove={(event) => {
          const start = drag.current;
          if (start?.id === event.pointerId)
            place(
              {
                x: event.clientX - start.dx,
                y: event.clientY + scrollOffset() - start.dy,
              },
              true,
            );
        }}
        onPointerCancel={() => {
          drag.current = null;
          place(note.position);
        }}
        onLostPointerCapture={(event) => {
          if (drag.current?.id !== event.pointerId) return;
          drag.current = null;
          save();
        }}
        onKeyDown={(event) => {
          const delta: Record<string, number[]> = {
            ArrowLeft: [-12, 0],
            ArrowRight: [12, 0],
            ArrowUp: [0, -12],
            ArrowDown: [0, 12],
          };
          const step = delta[event.key];
          if (!step) return;
          event.preventDefault();
          const { x, y } = point.current;
          place({ x: x + step[0], y: y + step[1] }, true);
          save();
        }}
      >
        <GripHorizontal />
      </button>
      {quote}
      <button
        className="note-pin"
        aria-label={note.pinned ? "Unpin sticky" : "Pin sticky"}
        aria-pressed={!!note.pinned}
        title={
          note.pinned ? "Scroll with the page" : "Keep in view while scrolling"
        }
        onClick={() => {
          const sheet = card.current!.closest<HTMLElement>(
            ".md-prose, .md-body",
          )!;
          const { x, y } = point.current;
          commit(
            {
              ...note,
              pinned: !note.pinned,
              position: {
                x,
                y: Math.max(
                  0,
                  y + (note.pinned ? sheet.scrollTop : -sheet.scrollTop),
                ),
              },
            },
            note,
          );
        }}
      >
        {note.pinned ? <Pin fill="currentColor" /> : <PinOff />}
      </button>
    </>
  );
  return (
    <div
      ref={card}
      className="note-item"
      id={note.id}
      data-active={active}
      data-pinned={note.pinned || undefined}
      onPointerDownCapture={raise}
      onFocusCapture={raise}
    >
      {children(handle)}
    </div>
  );
}

export function SelectionFiles({
  tools,
  editor,
}: {
  tools: NoteTools;
  editor: Editor;
}) {
  const { fail } = tools;
  const [selection, setSelection] = useState(() =>
    editor.state.selection.empty ? null : editor.state.selection,
  );
  useEffect(() => {
    const changed = () =>
      setSelection(
        editor.state.selection.empty ? null : editor.state.selection,
      );
    editor.on("selectionUpdate", changed);
    return () => {
      editor.off("selectionUpdate", changed);
    };
  }, [editor]);
  const canLink =
    !tools.copyOnly &&
    !!tools.workspace &&
    !tools.document.startsWith("draft:") &&
    !selection?.$from.parent.type.spec.code;
  useMenuCommands({
    "copy-file": selection && (() => extraction("copy")),
    "move-file": selection && !tools.copyOnly && (() => extraction("move")),
    "extract-link": selection && canLink && (() => extraction("link")),
  });
  if (!selection) return null;
  function extraction(mode: "copy" | "move" | "link") {
    if (editor.state.selection.empty) return;
    const {
      doc,
      selection: { from, to },
    } = editor.state;
    const markdown = selectionMarkdown(editor.view);
    if (!markdown.trim()) {
      fail("Select text that can be saved as Markdown.");
      return;
    }
    fail("");
    tools.export(
      markdown,
      mode === "copy"
        ? undefined
        : (name) => {
            if (editor.isDestroyed || editor.state.doc !== doc) {
              fail("File created. The draft changed; your selection was kept.");
              return;
            }
            if (mode === "move")
              editor.chain().focus().deleteRange({ from, to }).run();
            else
              editor
                .chain()
                .focus()
                .insertContentAt(
                  { from, to },
                  { type: "fileReference", attrs: { raw: `[[${name}]]` } },
                )
                .run();
          },
      mode === "link",
    );
  }
  return (
    <>
      <hr />
      <button onClick={() => extraction("copy")}>
        <Copy />
        Copy to new file…
      </button>
      <button disabled={tools.copyOnly} onClick={() => extraction("move")}>
        <FileOutput />
        Move to new file…
      </button>
      <button disabled={!canLink} onClick={() => extraction("link")}>
        <Link /> Extract and link…
      </button>
    </>
  );
}

// A read-only overlay keeps both the source textarea and rich text at their current width.
function MarginPeek({ notes }: { notes: Note[] }) {
  const [peek, setPeek] = useState<"hover" | "open">();
  function toggle() {
    setPeek((state) => state === "open" ? undefined : "open");
  }
  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.repeat ||
          document.querySelector('dialog[open], [role="dialog"], :popover-open, .md-workspace[inert]')) return;
      if (event.key === "Escape" && peek) {
        event.preventDefault();
        setPeek(undefined);
      } else if ((event.metaKey || event.ctrlKey) && event.shiftKey &&
          !event.altKey && event.code === "Period") {
        event.preventDefault();
        toggle();
      }
    }
    const close = () => setPeek(undefined);
    window.addEventListener("keydown", key, true);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("blur", close);
    };
  }, [peek]);
  return (
    <div
      className="md-margin-peek"
      onMouseEnter={() => setPeek((state) => state ?? "hover")}
      onMouseLeave={() => setPeek((state) => state === "hover" ? undefined : state)}
    >
      <button
        aria-label="Peek at stickies"
        title="Peek at stickies (⇧⌘.)"
        aria-keyshortcuts="Shift+Meta+. Shift+Control+."
        aria-expanded={!!peek}
        onClick={toggle}
      >
        <StickyNote /> {notes.length}
      </button>
      {peek && (
        <aside aria-label="Margin preview" tabIndex={0}>
          {notes.map((note) => (
            <article key={note.id} className="sticky-sheet" data-typeface={writingTypeface(note.typeface)}>
              {note.quote && <blockquote>{note.quote}</blockquote>}
              {noteText(note) || (!note.quote && "Empty sticky")}
            </article>
          ))}
        </aside>
      )}
    </div>
  );
}

export function Stickies({
  ref,
  tools,
  page,
  editor,
}: {
  ref: Ref<(selection?: boolean) => void>;
  tools: NoteTools;
  page: HTMLElement | null;
  editor: Editor | null;
}) {
  const { scope, show, fail, all, location } = tools;
  const [active, select] = useState<string>();
  const target = scope === "Workspace" ? tools.workspace : tools.document;
  const notes = all.filter((n) =>
    n.pinnedLocation
      ? n.pinnedLocation === location
      : n.scope === scope && n.target === target,
  );
  const attached = all.filter((n) => n.target === tools.document);
  const anchors = attached.filter((n) => n.quote);
  function toggleLocationPin(note: Note) {
    if (note.pinnedLocation) {
      if (storeNote({ ...note, pinnedLocation: undefined }, note))
        show("Document");
      return;
    }
    const next = { ...note, pinnedLocation: location, pinned: true };
    if (note.position && !note.pinned) {
      const y = Math.max(0, note.position.y - (page?.scrollTop ?? 0));
      next.position = { ...note.position, y };
    }
    storeNote(next, note);
  }
  useImperativeHandle(ref, () => (selection = false) => {
    const next =
      !selection && scope === "Workspace" && tools.workspace
        ? "Workspace"
        : "Document";
    const note = newNote(
      next,
      next === "Workspace" ? tools.workspace : tools.document,
    );
    if (selection && editor) {
      const { from, to, $from, $to } = editor.state.selection;
      if ($from.sameParent($to)) {
        note.from = from;
        note.quote = editor.state.doc.textBetween(from, to, "\n", "\ufffc");
      } else note.text = selectionMarkdown(editor.view);
    }
    if (page?.clientHeight) {
      const offset =
        all.filter((n) => n.scope === note.scope && n.target === note.target)
          .length % 6;
      note.position = { y: page.scrollTop + 56 + offset * 32 };
    }
    if (storeNote(note)) {
      select(note.id);
      show(next);
    }
  });
  const content = scope && notes.length > 0 && (
    <div className="note-margin" role="group" aria-label="Stickies">
      {notes.map((note, i) => (
        <NoteCard
          key={note.id}
          note={note}
          index={notes.length - 1 - i}
          active={active === note.id}
          raise={() => select(note.id)}
          quote={
            note.quote && (
              <button
                className="note-quote"
                title={note.quote}
                disabled={!editor || note.target !== tools.document}
                onClick={() => {
                  if (!editor) return;
                  const from = locate(editor, note);
                  if (!from) {
                    fail(
                      "The passage changed or is ambiguous. The original quote is kept here.",
                    );
                    return;
                  }
                  fail("");
                  editor
                    .chain()
                    .focus()
                    .setTextSelection({
                      from,
                      to: from + note.quote!.length,
                    })
                    .scrollIntoView()
                    .run();
                }}
              >
                “{note.quote}”
              </button>
            )
          }
        >
          {(handle) => (
            <Paper
              handle={handle}
              note={note}
              autoFocus={active === note.id}
              openWindow={
                tools.browser
                  ? undefined
                  : () =>
                      void invoke("open_note", { id: note.id }).catch((e) =>
                        fail(String(e)),
                      )
              }
            >
              {location && note.scope === "Document" && (
                <button onClick={() => toggleLocationPin(note)}>
                  <Pin />
                  {note.pinnedLocation
                    ? "Unpin from location"
                    : "Pin to location"}
                </button>
              )}
              {editor && (
                <button
                  disabled={!noteText(note)}
                  onClick={() => {
                    editor.commands.focus(editor.state.selection.to);
                    editor.view.pasteText(noteText(note));
                  }}
                >
                  <ClipboardPaste /> Insert into document
                </button>
              )}
              <button
                disabled={!noteText(note)}
                onClick={() => tools.export(noteText(note))}
              >
                <Save /> Save copy…
              </button>
              <button
                className="note-delete"
                onClick={async () => {
                  const message =
                    "Delete this private note and all linked stickies?";
                  if (
                    !noteText(note) ||
                    (tools.browser
                      ? window.confirm(message)
                      : await confirm(message, {
                          kind: "warning",
                          okLabel: "Delete",
                          cancelLabel: "Cancel",
                        }))
                  )
                    storeNote(note, note, true);
                }}
              >
                <Trash2 /> Delete note
              </button>
            </Paper>
          )}
        </NoteCard>
      ))}
    </div>
  );
  return (
    <>
      {!tools.browser && !scope && !!attached.length && <MarginPeek notes={attached} />}
      {editor && !!anchors.length && (
        <Margins
          editor={editor}
          notes={anchors}
          open={(id) => {
            select(id);
            show("Document");
            requestAnimationFrame(() =>
              document.getElementById(id)?.scrollIntoView({ block: "nearest" }),
            );
          }}
        />
      )}
      {page && createPortal(content, page)}
      {page &&
        editor &&
        !tools.hidden &&
        tools.aside &&
        createPortal(tools.aside, page)}
    </>
  );
}
