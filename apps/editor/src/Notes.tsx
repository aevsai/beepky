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
import { GripHorizontal, Pin, Plus, X } from "lucide-react";
import type { RichEditorInstance as Editor } from "@beepky/ui/rich-editor";
import { selectionMarkdown } from "@beepky/ui/editor-selection-menu";
import {
  newNote,
  noteText,
  Paper,
  storeNote,
  useNotes,
  type Note,
} from "./Sticky";

export type Tab =
  | Note["scope"]
  | "References"
  | "Daily"
  | "Selection"
  | "All notes";
export function stickyView(tab?: Tab) {
  return tab === "Document" || tab === "Workspace";
}
export function inPage(tab?: Tab) {
  return (
    !!tab && tab !== "Selection" && tab !== "Daily" && tab !== "References"
  );
}
export type NoteTools = {
  document: string;
  workspace?: string;
  tab?: Tab;
  show: (tab?: Tab) => void;
  board: () => void;
  reference: ReactNode;
  daily: (date: string) => void;
  automatic: boolean;
  setAutomatic: (enabled: boolean) => void;
  export: (text: string, done?: (name: string) => void, link?: boolean) => void;
};

// Only reattach a moved quote if there is exactly one match. Never guess between duplicates.
function locate(editor: Editor, note: Note) {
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
      if (transaction.docChanged) map(transaction);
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
function Daily({ tools, editor }: { tools: NoteTools; editor: Editor | null }) {
  const { workspace, daily: open } = tools;
  const [date, set] = useState(
    () =>
      /\/(\d{4}-\d\d-\d\d)\.md$/.exec(tools.document)?.[1] ??
      dateKey(new Date()),
  );
  const [entry, setEntry] = useState(
    () => localStorage.getItem("log-entry") ?? "",
  );
  function write(text: string) {
    try {
      localStorage.setItem("log-entry", text);
      setEntry(text);
    } catch {
      window.alert(
        "Could not save your entry. Free some local storage and try again.",
      );
    }
  }
  function shift(by: number) {
    const d = new Date(`${date}T12:00`);
    d.setDate(d.getDate() + by);
    set(dateKey(d));
  }
  return (
    <>
      <h3>Daily notes</h3>
      {workspace ? (
        <>
          <div className="note-row">
            <button
              disabled={!date}
              aria-label="Previous day"
              onClick={() => shift(-1)}
            >
              ←
            </button>
            <input
              aria-label="Daily note date"
              type="date"
              value={date}
              onChange={(e) => set(e.target.value)}
            />
            <button
              disabled={!date}
              aria-label="Next day"
              onClick={() => shift(1)}
            >
              →
            </button>
          </div>
          <button onClick={() => set(dateKey(new Date()))}>Today</button>
          <button disabled={!date} onClick={() => open(date)}>
            Open or create {date}.md
          </button>
          <p>Saved in {workspace}. Files here may be shared.</p>
          <label>
            <input
              type="checkbox"
              checked={tools.automatic}
              onChange={(event) => tools.setAutomatic(event.target.checked)}
            />{" "}
            Open or create today’s file here at launch
          </label>
        </>
      ) : (
        <p>Add a location for daily files.</p>
      )}
      {editor && (
        <>
          <h3>Append to current draft</h3>
          <textarea
            aria-label="Log entry"
            value={entry}
            onChange={(e) => write(e.target.value)}
          />
          <button
            disabled={!entry.trim()}
            onClick={() => {
              const now = new Date();
              const stamp = `${dateKey(now)} ${now.toTimeString().slice(0, 5)}`;
              if (
                editor
                  .chain()
                  .focus("end")
                  .insertContentAt(editor.state.doc.content.size, {
                    type: "paragraph",
                    content: [{ type: "text", text: `${stamp} · ${entry}` }],
                  })
                  .scrollIntoView()
                  .run()
              )
                write("");
            }}
          >
            Append with timestamp
          </button>
        </>
      )}
    </>
  );
}

function NoteCard({
  note,
  index,
  active,
  raise,
  children,
}: {
  note: Note;
  index?: number;
  active: boolean;
  raise: () => void;
  children: ReactNode;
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
    const offset = (index ?? 0) % 6;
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
    if (index === undefined) return;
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
    if (!storeNote({ ...note, position: point.current }, note))
      place(note.position);
  }
  return (
    <div
      ref={card}
      className="note-item"
      id={note.id}
      data-active={active}
      data-pinned={note.pinned || undefined}
      data-paper={note.paper}
      onPointerDownCapture={raise}
      onFocusCapture={raise}
    >
      {index !== undefined && (
        <div className="note-handle">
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
          <button
            className="note-pin"
            aria-label={note.pinned ? "Unpin sticky" : "Pin sticky"}
            aria-pressed={!!note.pinned}
            title={
              note.pinned
                ? "Scroll with the page"
                : "Keep in view while scrolling"
            }
            onClick={() => {
              const sheet = card.current!.closest<HTMLElement>(
                ".md-prose, .md-body",
              )!;
              const { x, y } = point.current;
              storeNote(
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
            <Pin fill={note.pinned ? "currentColor" : "none"} />
          </button>
        </div>
      )}
      {children}
    </div>
  );
}

export function Notes({
  ref,
  tools,
  page,
  editor,
  focus,
  setFocus,
}: {
  ref: Ref<() => void>;
  tools: NoteTools;
  page: HTMLElement | null;
  editor: Editor | null;
  focus: string;
  setFocus: (mode: string) => void;
}) {
  const { tab, show } = tools;
  const all = useNotes();
  const [active, select] = useState<string>();
  const [, refresh] = useState(0);
  useEffect(() => {
    if (!editor || tab !== "Selection") return;
    function changed() {
      refresh((v) => v + 1);
    }
    editor.on("selectionUpdate", changed);
    return () => {
      editor.off("selectionUpdate", changed);
    };
  }, [editor, tab]);
  const [error, fail] = useState("");
  const target =
    tab === "Document"
      ? tools.document
      : tab === "Workspace"
        ? tools.workspace
        : undefined;
  const notes = all.filter(
    (note) =>
      tab === "All notes" || (note.scope === tab && note.target === target),
  );
  const anchors = all.filter((n) => n.quote && n.target === tools.document);
  function add(
    scope: Note["scope"],
    text = "",
    anchor?: { quote: string; from: number },
  ) {
    const scratch =
      scope === "Scratchpad" && all.find((n) => n.scope === scope);
    const base =
      scratch ||
      newNote(
        scope,
        scope === "Document"
          ? tools.document
          : scope === "Workspace"
            ? tools.workspace
            : undefined,
      );
    const sheet = page ?? margin.current?.parentElement;
    if (
      sheet?.clientHeight &&
      (scope === "Document" || scope === "Workspace")
    ) {
      const offset =
        all.filter((n) => n.scope === scope && n.target === base.target)
          .length % 6;
      base.position = { y: sheet.scrollTop + 56 + offset * 32 };
    }
    const note = {
      ...base,
      ...anchor,
      text: [base.text, text].filter(Boolean).join("\n\n"),
    };
    if (storeNote(note, scratch || undefined)) {
      select(note.id);
      show(scope);
    }
  }
  useImperativeHandle(
    ref,
    () => () =>
      add(tab === "Workspace" && tools.workspace ? "Workspace" : "Document"),
  );
  function float(id?: string) {
    fail("");
    void invoke("open_note", { id }).catch((e) => fail(String(e)));
  }
  function extraction(mode: "copy" | "move" | "link") {
    if (!editor || editor.state.selection.empty) return;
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
  const selection = editor?.state.selection;
  const inline = inPage(tab);
  const floating = stickyView(tab);
  const margin = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const cards = margin.current;
    const sheet = cards?.parentElement;
    if (!inline || floating || !cards || !sheet) return;
    // Tall cards must travel with the page so their bottoms are reachable.
    const observer = new ResizeObserver(() => {
      cards.style.top = `${Math.min(20, sheet.clientHeight - cards.offsetHeight - 20)}px`;
    });
    observer.observe(cards);
    observer.observe(sheet);
    return () => {
      observer.disconnect();
      cards.style.removeProperty("top");
    };
  }, [inline, floating, page]);
  const Container = inline ? "div" : "aside";
  const toolsRow = (
    <div className="note-bottom">
      <button onClick={tools.board}>Cards, desk & stack…</button>
      {editor && (
        <select
          aria-label="Writing focus"
          value={focus}
          onChange={(e) => setFocus(e.target.value)}
        >
          <option value="">Focus off</option>
          <option>Dim others</option>
          <option>Hide previous</option>
        </select>
      )}
    </div>
  );
  const content = tab && (
    <Container
      ref={inline ? margin : undefined}
      className={inline ? "note-margin" : "md-notes"}
      role={inline ? "group" : undefined}
      data-tab={tab}
      data-floating={floating || undefined}
      aria-label="Notes"
    >
      {!floating && (
        <div className="note-row">
          <select
            aria-label="Note view"
            value={tab}
            title="Private notes on this device"
            onChange={(e) => show(e.target.value as Tab)}
          >
            <option value="Document">Document stickies</option>
            <option value="Workspace" disabled={!tools.workspace}>
              Workspace stickies
            </option>
            <option>Scratchpad</option>
            <option>Inbox</option>
            <option>References</option>
            <option>Daily</option>
            <option>All notes</option>
            {(editor || tab === "Selection") && <option>Selection</option>}
          </select>
          <button aria-label="Close notes" onClick={() => show()}>
            <X />
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {tab === "Selection" ? (
        !editor || !selection || selection.empty ? (
          <p>
            Select text in the Markdown editor, then choose Selection to notes.
          </p>
        ) : (
          <div className="note-choices">
            <button
              disabled={!selection.$from.sameParent(selection.$to)}
              onClick={() => {
                const { from, to } = editor.state.selection;
                const quote = editor.state.doc.textBetween(
                  from,
                  to,
                  "\n",
                  "\ufffc",
                );
                if (quote) add("Document", "", { quote, from });
              }}
            >
              Add margin note
            </button>
            <button
              onClick={() => add("Document", selectionMarkdown(editor.view))}
            >
              Copy to sticky
            </button>
            <button
              onClick={() => add("Scratchpad", selectionMarkdown(editor.view))}
            >
              Send to scratchpad
            </button>
            <button onClick={() => extraction("copy")}>
              Copy to new file…
            </button>
            <button onClick={() => extraction("move")}>
              Move to new file…
            </button>
            <button
              disabled={
                !tools.workspace ||
                tools.document.startsWith("draft:") ||
                !!selection.$from.parent.type.spec.code
              }
              onClick={() => extraction("link")}
            >
              Extract and link…
            </button>
          </div>
        )
      ) : tab === "Daily" ? (
        <Daily tools={tools} editor={editor} />
      ) : tab === "References" ? (
        tools.reference
      ) : (
        <>
          {tab === "Workspace" && !tools.workspace && (
            <p>Add a location first.</p>
          )}
          {!floating &&
            tab !== "All notes" &&
            (tab === "Inbox" || !notes.length) && (
              <button onClick={() => add(tab)}>
                <Plus />
                {tab === "Scratchpad" ? "Start scratchpad" : "New capture"}
              </button>
            )}
          {tab === "Inbox" && (
            <button onClick={() => float()}>Quick capture…</button>
          )}
          {notes.map((note, i) => (
            <NoteCard
              key={`${floating}-${note.id}`}
              note={note}
              index={floating ? notes.length - 1 - i : undefined}
              active={active === note.id}
              raise={() => {
                if (floating) select(note.id);
              }}
            >
              {tab === "All notes" && (
                <small>
                  {note.scope} ·{" "}
                  {note.target ?? new Date(note.created).toLocaleString()}
                </small>
              )}
              {note.quote && (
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
              )}
              <Paper note={note} autoFocus={active === note.id}>
                <button onClick={() => float(note.id)}>Float on desktop</button>
                {editor && (
                  <button
                    disabled={!noteText(note)}
                    onClick={() => {
                      editor.commands.focus(editor.state.selection.to);
                      editor.view.pasteText(noteText(note));
                    }}
                  >
                    Insert into document
                  </button>
                )}
                <button
                  disabled={!noteText(note)}
                  onClick={() => tools.export(noteText(note))}
                >
                  Save copy…
                </button>
                {note.scope === "Inbox" && (
                  <button
                    onClick={() => {
                      if (
                        storeNote(
                          {
                            ...note,
                            scope: "Document",
                            target: tools.document,
                          },
                          note,
                        )
                      )
                        show("Document");
                    }}
                  >
                    Attach to document
                  </button>
                )}
                <button
                  className="note-delete"
                  onClick={async () => {
                    if (
                      !noteText(note) ||
                      (await confirm(
                        note.scope === "Scratchpad"
                          ? "Delete this private note?"
                          : "Delete this private note and all linked stickies?",
                        {
                          kind: "warning",
                          okLabel: "Delete",
                          cancelLabel: "Cancel",
                        },
                      ))
                    )
                      storeNote(note, note, true);
                  }}
                >
                  Delete note
                </button>
              </Paper>
            </NoteCard>
          ))}
        </>
      )}
      {floating ? null : inline ? (
        <details>
          <summary>More tools</summary>
          {toolsRow}
        </details>
      ) : (
        toolsRow
      )}
    </Container>
  );
  return (
    <>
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
      {inline && page ? createPortal(content, page) : content}
    </>
  );
}
