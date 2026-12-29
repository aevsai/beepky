import { useEffect, useId, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { find } from "linkifyjs";
import { openNoteLink } from "./web-link";
import {
  Ellipsis,
  ExternalLink,
  Link2,
  PictureInPicture2,
  Pin,
  PinOff,
} from "lucide-react";
import { defaultWriting, typefaces, writingTypeface } from "./Writing";
import { StickyChain } from "./StickyChain";
import { DocumentPaper, documentPrefix } from "./DocumentNote";
import { defaultTheme, useTheme } from "./theme";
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
    typeface:
      scope === "Scratchpad" ? defaultWriting.typeface : "Shantell Sans",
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
  for (const note of readNotes()) {
    const target = note.target;
    if (typeof target === "string" && (target === temporary || target.startsWith(`${temporary}/`)))
      storeNote({ ...note, target: path + target.slice(temporary.length) }, note);
  }
}
function NoteFont({
  font,
  setFont,
}: {
  font: string;
  setFont: (font: string) => void;
}) {
  const nextFont = typefaces[(typefaces.indexOf(font) + 1) % typefaces.length];
  return (
    <button
      className="note-font"
      aria-label="Cycle note font"
      title={`${font} · Switch to ${nextFont}`}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => setFont(nextFont)}
    >
      Aa
    </button>
  );
}

export function Paper({
  note: stored,
  children,
  autoFocus = false,
  desktop = false,
  handle,
  openWindow,
  unsaved = false,
}: {
  desktop?: boolean;
  handle?: React.ReactNode;
  openWindow?: () => void;
  unsaved?: boolean;
  note: Note;
  children?: React.ReactNode;
  autoFocus?: boolean;
}) {
  const menuId = useId();
  const note = { ...stored, typeface: writingTypeface(stored.typeface) };
  function update(change: Partial<Note>) {
    return storeNote({ ...note, ...change }, unsaved ? undefined : stored);
  }
  // Plain-text stickies can split a URL across sheets. Scan the original text.
  const links = find(noteText(note), "url", { defaultProtocol: "https" })
    .filter(({ value }) => /^(?:https?:\/\/|www\.)/i.test(value))
    .map(({ href, start }) => (
      <button
        key={start}
        style={{ overflowWrap: "anywhere" }}
        onClick={() => openNoteLink(href)}
      >
        Open {href}
      </button>
    ));
  const controls = desktop ? (
    <header data-tauri-drag-region>
      {links.length > 0 && (
        <>
          <button
            aria-label="Note links"
            title="Note links"
            popoverTarget={menuId}
          >
            <Link2 />
          </button>
          <div
            id={menuId}
            popover="auto"
            className="note-menu"
            style={{ top: 40, right: 8, maxHeight: "calc(100dvh - 48px)" }}
            onClick={(event) => event.currentTarget.hidePopover?.()}
          >
            {links}
          </div>
        </>
      )}
      {children}
    </header>
  ) : (
    <div className="note-actions">
      {handle}
      {handle && (
        <NoteFont
          font={note.typeface}
          setFont={(typeface) => update({ typeface })}
        />
      )}
      {openWindow && (
        <button
          aria-label="Open sticky in small window"
          title="Open sticky in small window"
          onClick={openWindow}
        >
          <PictureInPicture2 />
        </button>
      )}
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
          const height = handle ? 144 : 272;
          const top = Math.max(6, Math.min(rect.bottom, window.innerHeight - height));
          menu.style.top = `${top}px`;
          menu.style.maxHeight = links.length && !menu.closest(".md-mobile")
            ? `calc(100dvh - ${top + 6}px)`
            : "";
          menu.style.right = `${Math.max(6, Math.min(window.innerWidth - rect.right, window.innerWidth - 230))}px`;
        }}
        onClick={(event) => {
          if ((event.target as Element).closest("button"))
            event.currentTarget.hidePopover?.();
        }}
      >
        {links}
        {!handle && (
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
        )}
        {children}
      </div>
    </div>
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

// Floating windows follow the main window's preferences without writing them back.
function readTheme(): typeof defaultTheme {
  try {
    const { scheme, light, dark, floatingColor } = {
      ...defaultTheme,
      ...JSON.parse(localStorage.getItem("workspace") ?? "{}"),
    };
    return { scheme, light, dark, floatingColor };
  } catch {
    return defaultTheme;
  }
}

export function FloatingNote({ label }: { label: string }) {
  const [theme, setTheme] = useState(readTheme);
  useTheme(theme);
  useEffect(() => {
    function refresh(event: StorageEvent) {
      if (!event.key || event.key === "workspace") setTheme(readTheme());
    }
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, []);
  const [error, setError] = useState("");
  const [font, setFont] = useState<string>(defaultWriting.typeface);
  return (
    <main
      className="md-app md-floating"
      data-yellow={theme.floatingColor === "Yellow" || undefined}
    >
      {error && <div role="alert">{error}</div>}
      {label.startsWith(documentPrefix) ? (
        <DocumentPaper label={label} font={font}>
          <FloatingControls font={font} setFont={setFont} setError={setError} />
        </DocumentPaper>
      ) : (
        <PrivateNote label={label} setError={setError} />
      )}
    </main>
  );
}

function PrivateNote({
  label,
  setError,
}: {
  label: string;
  setError: (message: string) => void;
}) {
  const notes = useNotes();
  const [capture, set] = useState(
    () => localStorage.getItem("quick-capture") ?? "",
  );
  // An untouched window should not leave a blank item in the inbox.
  const [blank, setBlank] = useState(() =>
    location.search === "?new" && label.startsWith("sticky-")
      ? {
          ...newNote("Inbox"),
          id: label.slice("sticky-".length),
          typeface: defaultWriting.typeface,
        }
      : undefined,
  );
  const saved = notes.find((n) => label === "sticky-" + n.id);
  const note = saved ?? blank;
  function finish() {
    if (!capture.trim() || !storeNote(newNote("Inbox", undefined, capture)))
      return;
    localStorage.removeItem("quick-capture");
    set("");
    void invoke("note_window").catch((e) => setError(String(e)));
  }
  return label === "capture" ? (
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
    <Paper note={note} autoFocus desktop unsaved={!saved}>
      <FloatingControls
        font={writingTypeface(note.typeface)}
        setError={setError}
        note={note}
        setFont={(typeface) => {
          const next = { ...note, typeface };
          if (saved) storeNote(next, saved);
          else setBlank(next);
        }}
      />
    </Paper>
  ) : (
    <p>This sticky is no longer available.</p>
  );
}

function FloatingControls({
  font,
  setFont,
  setError,
  note,
}: {
  font: string;
  setFont: (font: string) => void;
  setError: (message: string) => void;
  note?: Note;
}) {
  const [pinned, pin] = useState(true);
  return (
    <>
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
        {pinned ? <Pin fill="currentColor" /> : <PinOff />}
      </button>
      <NoteFont font={font} setFont={setFont} />
      <button
        aria-label="Open in main editor"
        title={note ? "Open a copy in the main editor" : "Return to document"}
        onClick={() =>
          void invoke("open_note_in_editor", {
            text: note ? noteText(note) : null,
          }).catch((e) => setError(String(e)))
        }
      >
        <ExternalLink />
      </button>
    </>
  );
}
