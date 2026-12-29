import { useLayoutEffect, useRef, useState } from "react";
import { confirm } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import {
  ArrowUpRight,
  Check,
  ChevronLeft,
  FileText,
  Folder,
  Plus,
  Search,
  X,
} from "lucide-react";
import {
  newNote,
  noteText,
  Paper,
  storeNote,
  useNotes,
  type Note,
} from "./Sticky";
import { writingTypeface } from "./Writing";
import { documentSurface } from "./MobileMargins";
import "./mobile-stickies.css";

export { MobileMargins } from "./MobileMargins";

type Source = { name: string; open?: () => void };

export function MobileStickies({
  target,
  location,
  add,
  quote,
  all,
  noteId,
  source,
  close,
  insert,
}: {
  target: string;
  location?: string;
  add?: boolean;
  quote?: string;
  all?: boolean;
  noteId?: string;
  source?: (target: string) => Source | undefined;
  close: () => void;
  insert?: (text: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const notes = useNotes();
  const [scope, setScope] = useState(all ? "All" : "Document");
  const [search, setSearch] = useState<string>();
  const [active, setActive] = useState<string | Note>();
  const [error, setError] = useState("");
  const grid = useRef<HTMLDivElement>(null);
  const scrollTop = useRef(0);
  // New paper stays out of storage until Paper receives its first edit.
  const blank = typeof active === "object" ? active : undefined;
  const saved = notes.find((item) => item.id === (blank?.id ?? active));
  const note = saved ?? blank;

  function create() {
    const next =
      scope === "All"
        ? newNote("Inbox")
        : scope === "Location"
          ? newNote("Workspace", location)
          : newNote("Document", target);
    if (next.scope === "Document") {
      const surface = documentSurface(dialog.current!);
      if (quote) {
        next.quote = quote;
        next.from = surface?.editor?.state.selection.from;
      } else {
        const scroll = surface?.closest(".md-prose");
        if (scroll) next.position = { y: scroll.scrollTop + 40 };
      }
    }
    scrollTop.current = 0;
    setActive(next);
    setSearch(undefined);
  }
  useLayoutEffect(() => {
    if (dialog.current!.open) return;
    dialog.current!.showModal();
    if (add) create();
    else if (noteId) setActive(noteId);
  }, []);

  useLayoutEffect(() => {
    if (grid.current) grid.current.scrollTop = scrollTop.current;
    const field = dialog.current?.querySelector("textarea");
    if (field) field.setSelectionRange(field.value.length, field.value.length);
  }, [active]);

  function back() {
    if (!active || add || noteId) return close();
    setActive(undefined);
    setError("");
  }
  function finish() {
    if (
      blank &&
      saved &&
      !noteText(saved).trim() &&
      !storeNote(saved, saved, true)
    )
      return;
    back();
  }
  function origin(item: Note): Source | undefined {
    if (!item.target) return;
    return (
      source?.(item.target) ?? {
        name:
          item.scope === "Workspace"
            ? "Location"
            : item.target.startsWith("draft:")
              ? "Draft"
              : item.target.split("/").at(-1)!,
      }
    );
  }
  function attachment(item: Note, detail = false) {
    const link = origin(item);
    if (!link) return null;
    const label = (
      <>
        {item.scope === "Workspace" ? <Folder /> : <FileText />}
        <span>{link.name}</span>
      </>
    );
    if (detail && link.open)
      return (
        <button
          className="mobile-sticky-source"
          onClick={() => {
            close();
            link.open?.();
          }}
        >
          {label}
          <ArrowUpRight />
        </button>
      );
    return <span className="mobile-sticky-source">{label}</span>;
  }
  const query = search?.trim().toLowerCase();
  const visible = notes.filter(
    (item) =>
      (scope === "All" ||
        item.target === (scope === "Location" ? location : target) ||
        (location && item.pinnedLocation === location)) &&
      (!query ||
        [noteText(item), item.quote, origin(item)?.name]
          .join(" ")
          .toLowerCase()
          .includes(query)),
  );
  return (
    <dialog
      ref={dialog}
      className="mobile-stickies"
      aria-label="Stickies"
      onCancel={(event) => {
        event.preventDefault();
        finish();
      }}
    >
      <header>
        <button
          className="md-bubble"
          data-glass="chevron.left"
          aria-label={active && !add && !noteId ? "Stickies" : "Back"}
          onClick={finish}
        >
          <ChevronLeft />
        </button>
        {active ? (
          <h2>{blank ? "New sticky" : "Sticky"}</h2>
        ) : search !== undefined ? (
          <label className="mobile-sticky-search">
            <Search />
            <input
              autoFocus
              type="search"
              aria-label="Search stickies"
              placeholder="Search stickies"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
        ) : (
          <h2>Stickies</h2>
        )}
        {active ? (
          <button
            className="md-bubble"
            data-glass="checkmark"
            aria-label="Done"
            onClick={finish}
          >
            <Check />
          </button>
        ) : (
          <button
            className="md-bubble"
            data-glass={search === undefined ? "magnifyingglass" : "xmark"}
            aria-label={
              search === undefined ? "Search stickies" : "Close search"
            }
            onClick={() => setSearch(search === undefined ? "" : undefined)}
          >
            {search === undefined ? <Search /> : <X />}
          </button>
        )}
      </header>
      {error && <p role="alert">{error}</p>}
      {active ? (
        note ? (
          <div className="mobile-sticky-paper mobile-sticky-detail">
            {note.quote && <blockquote>{note.quote}</blockquote>}
            <Paper
              key={note.id}
              note={note}
              autoFocus
              unsaved={!saved}
              handle={<>{attachment(note, true)}</>}
            >
              {location && note.target === target && (
                <button
                  onClick={() =>
                    storeNote(
                      {
                        ...note,
                        pinnedLocation: note.pinnedLocation
                          ? undefined
                          : location,
                      },
                      saved,
                    )
                  }
                >
                  {note.pinnedLocation
                    ? "Unpin from location"
                    : "Pin to location"}
                </button>
              )}
              {insert && (
                <button
                  disabled={!noteText(note)}
                  onClick={() => insert(noteText(note))}
                >
                  Insert into document
                </button>
              )}
              <button
                disabled={!noteText(note)}
                onClick={() =>
                  void invoke("export_document", {
                    name: "Note.md",
                    content: noteText(note),
                  }).catch((cause) => setError(String(cause)))
                }
              >
                Save copy…
              </button>
              <button
                className="note-delete"
                onClick={async () => {
                  if (!saved) return finish();
                  if (
                    (await confirm(
                      "Delete this private note and all linked stickies?",
                      {
                        kind: "warning",
                        okLabel: "Delete",
                        cancelLabel: "Cancel",
                      },
                    )) &&
                    storeNote(saved, saved, true)
                  )
                    back();
                }}
              >
                Delete note
              </button>
            </Paper>
          </div>
        ) : (
          <p>This sticky is no longer available.</p>
        )
      ) : (
        <>
          {!all && (
            <select
              aria-label="Show stickies"
              value={scope}
              onChange={(e) => setScope(e.target.value)}
            >
              <option>Document</option>
              {location && <option>Location</option>}
              <option>All</option>
            </select>
          )}
          <div className="mobile-sticky-grid" ref={grid}>
            {!visible.length && (
              <p>{query ? "No matching stickies" : "No stickies here yet."}</p>
            )}
            {visible.map((item) => (
              <button
                key={item.id}
                className="mobile-sticky-paper"
                data-typeface={writingTypeface(item.typeface)}
                onClick={() => {
                  scrollTop.current = grid.current!.scrollTop;
                  setActive(item.id);
                }}
              >
                <span className="mobile-sticky-text">
                  {noteText(item) || item.quote || "Empty sticky"}
                </span>
                {attachment(item)}
              </button>
            ))}
          </div>
          <button
            className="md-bubble md-primary mobile-new-sticky"
            data-glass="plus"
            aria-label="New sticky"
            onClick={create}
          >
            <Plus />
          </button>
        </>
      )}
    </dialog>
  );
}
