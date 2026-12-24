import { useEffect, useId, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Ellipsis, Pin, PinOff } from "lucide-react";
import { papers, typefaces } from "./Writing";
import { StickyChain } from "./StickyChain";
import "./editor.css";
import "./notes.css";

export type Note = {
  id: string;
  scope: "Document" | "Workspace" | "Scratchpad" | "Inbox";
  target?: string;
  quote?: string;
  from?: number;
  text: string;
  more?: string[];
  paper: string;
  typeface: string;
  created: number;
  position?: { x?: number; y: number };
  pinned?: boolean;
  pinnedLocation?: string;
};
export function newNote(
  scope: Note["scope"],
  target?: string,
  text = "",
): Note {
  return {
    id: crypto.randomUUID(),
    scope,
    target,
    text,
    paper: scope === "Scratchpad" ? "Plain" : "Yellow",
    typeface: scope === "Scratchpad" ? "Inter" : "Shantell Sans",
    created: Date.now(),
  };
}
export function noteText(note: Note) {
  return [note.text, ...(note.more ?? [])].join("\n\n");
}
const prefix = "beepky.note.";
function readNotes(): Note[] {
  return Object.keys(localStorage)
    .filter((key) => key.startsWith(prefix))
    .flatMap((key) => {
      try {
        const note = JSON.parse(localStorage.getItem(key) ?? "null");
        return note &&
          prefix + note.id === key &&
          typeof note.text === "string" &&
          (note.more === undefined ||
            (Array.isArray(note.more) &&
              note.more.every((s: unknown) => typeof s === "string")))
          ? [note]
          : [];
      } catch {
        return [];
      }
    })
    .sort((a, b) => b.created - a.created);
}
// Write one item at a time: another sticky window may be editing a different note.
export function storeNote(note: Note, previous?: Note, remove = false) {
  try {
    const key = prefix + note.id;
    if (previous && localStorage.getItem(key) !== JSON.stringify(previous))
      throw Error("This note changed in another window. Try again.");
    if (remove) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(note));
    window.dispatchEvent(new Event("notes-changed"));
    return true;
  } catch (error) {
    window.alert(`Couldn’t save this note on this device. ${String(error)}`);
    return false;
  }
}
export function useNotes() {
  const [notes, set] = useState(readNotes);
  useEffect(() => {
    const refresh = () => set(readNotes());
    const storage = (e: StorageEvent) => {
      if (!e.key || e.key.startsWith(prefix)) refresh();
    };
    window.addEventListener("storage", storage);
    window.addEventListener("notes-changed", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener("storage", storage);
      window.removeEventListener("notes-changed", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, []);
  return notes;
}
export function attachNotes(temporary: string, path: string) {
  for (const note of readNotes())
    if (note.target === temporary) storeNote({ ...note, target: path }, note);
}
export function Paper({
  note,
  children,
  autoFocus = false,
  desktop = false,
}: {
  desktop?: boolean;
  note: Note;
  children?: React.ReactNode;
  autoFocus?: boolean;
}) {
  const menuId = useId();
  function update(change: Partial<Note>) {
    return storeNote({ ...note, ...change }, note);
  }
  const controls = (
    <>
      {desktop && children}
      <button
        className="note-options"
        aria-label="Note options"
        title="Note options"
        popoverTarget={menuId}
      >
        <Ellipsis />
      </button>
      <div
        id={menuId}
        className="note-menu"
        popover="auto"
        onBeforeToggle={(event) => {
          if (event.newState !== "open") return;
          const menu = event.currentTarget;
          const rect = menu.previousElementSibling!.getBoundingClientRect();
          menu.style.top = `${Math.max(6, Math.min(rect.bottom, window.innerHeight - 272))}px`;
          menu.style.right = `${Math.max(6, Math.min(window.innerWidth - rect.right, window.innerWidth - 230))}px`;
        }}
        onClick={(event) => {
          if ((event.target as Element).closest("button"))
            event.currentTarget.hidePopover?.();
        }}
      >
        <label>
          Paper
          <select
            aria-label="Sticky paper"
            value={note.paper}
            onChange={(event) => update({ paper: event.target.value })}
          >
            {papers.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </label>
        <label>
          Font
          <select
            aria-label="Sticky typeface"
            value={note.typeface}
            onChange={(event) => update({ typeface: event.target.value })}
          >
            {typefaces.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </label>
        {!desktop && children}
      </div>
    </>
  );
  if (note.scope !== "Scratchpad")
    return (
      <StickyChain
        note={note}
        autoFocus={autoFocus}
        compact={desktop || !!note.pinned}
        update={update}
      >
        {controls}
      </StickyChain>
    );
  return (
    <article
      className="md-note-paper"
      data-paper={note.paper}
      data-typeface={note.typeface}
      data-note-text={note.text}
    >
      <textarea
        aria-label="Scratchpad text"
        autoFocus={autoFocus}
        placeholder="Write a note…"
        value={note.text}
        onChange={(event) => update({ text: event.target.value })}
      />
      {controls}
    </article>
  );
}

export function FloatingNote({ label }: { label: string }) {
  const notes = useNotes();
  const [pinned, pin] = useState(true);
  const [error, setError] = useState("");
  const [capture, set] = useState(
    () => localStorage.getItem("quick-capture") ?? "",
  );
  const note = notes.find((n) => label === "sticky-" + n.id);
  function finish() {
    if (!capture.trim() || !storeNote(newNote("Inbox", undefined, capture)))
      return;
    localStorage.removeItem("quick-capture");
    set("");
    void invoke("note_window").catch((e) => setError(String(e)));
  }
  return (
    <main className="md-app md-floating">
      {error && <div role="alert">{error}</div>}
      {label === "capture" ? (
        <>
          <textarea
            aria-label="Quick capture"
            autoFocus
            placeholder="Capture a thought…"
            value={capture}
            onChange={(event) => {
              try {
                localStorage.setItem("quick-capture", event.target.value);
                set(event.target.value);
              } catch {
                setError(
                  "Local storage is full. Free space on this device before capturing.",
                );
              }
            }}
            onKeyDown={(event) => {
              if (
                event.key === "Enter" &&
                !event.shiftKey &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault();
                finish();
              }
            }}
          />
          <button disabled={!capture.trim()} onClick={finish}>
            Add to inbox ↵
          </button>
        </>
      ) : note ? (
        <Paper note={note} autoFocus desktop>
          <button
            className="note-pin"
            aria-pressed={pinned}
            aria-label="Always on top"
            title="Always on top"
            onClick={() =>
              void invoke("note_window", { pinned: !pinned }).then(
                () => pin(!pinned),
                (e) => setError(String(e)),
              )
            }
          >
            {pinned ? <Pin /> : <PinOff />}
          </button>
        </Paper>
      ) : (
        <p>This sticky is no longer available.</p>
      )}
    </main>
  );
}
