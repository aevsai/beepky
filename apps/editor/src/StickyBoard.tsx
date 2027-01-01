import { useState, type CSSProperties } from "react";
import { FileText, Folder, Inbox, PictureInPicture2, Plus, StickyNote } from "lucide-react";
import { pageColors } from "./page-icons";
import { noteText, type Note } from "./Sticky";
import { basename, withinPath } from "./Workspace";
import { writingTypeface } from "./Writing";

const papers = Object.values(pageColors);
const tilts = [-2.5, 1.8, -1.2, 2.6, -1.8, 1.2];
const sourceIcons = { Document: FileText, Workspace: Folder, Inbox, Scratchpad: StickyNote };

export function StickyBoard({
  notes, document, location, drafts, open, contextMenu, close,
}: {
  notes: Note[];
  document?: string;
  location?: string;
  drafts: Map<string, string>;
  open: (id?: string) => Promise<void>;
  contextMenu: (note: Note) => void;
  close: () => void;
}) {
  const [scope, setScope] = useState("All");
  const [error, setError] = useState("");
  function source(target: string) {
    return target.startsWith("draft:") ? drafts.get(target) ?? "Draft" : basename(target);
  }
  const origin = document ?? location;
  const visible = notes.filter((note) => {
    if (scope === "Document") return note.target === document;
    if (scope === "Location" && location)
      return note.pinnedLocation === location || (note.target && withinPath(note.target, location));
    return true;
  });
  function edit(id?: string) {
    setError("");
    void open(id).catch((cause) => setError(String(cause)));
  }
  return (
    <section
      className="md-page md-sticky-board"
      aria-label="Sticky board"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        close();
      }}
    >
      <header data-tauri-drag-region>
        <div className="md-path" role="group" aria-label="Sticky board path" data-tauri-drag-region>
          <span>
            <button autoFocus aria-label="Back from sticky board" title="Back (⌘W)" onClick={close}>
              {document ? <FileText /> : <Folder />}
              <span>{origin ? source(origin) : "Back"}</span>
            </button>
          </span>
          <strong aria-current="page" data-tauri-drag-region>Sticky board</strong>
        </div>
        <div className="md-actions">
          <button aria-label="New sticky" title="New sticky" onClick={() => edit()}><Plus /></button>
        </div>
      </header>
      <div className="board-tools">
        <div className="md-search-modes" role="group" aria-label="Show stickies">
          {["All", document && "Document", location && "Location"].map((item) => item && (
            <button key={item} aria-pressed={scope === item} onClick={() => setScope(item)}>
              {item}
            </button>
          ))}
        </div>
      </div>
      {error && <div role="alert">{error}</div>}
      <div className="board-grid">
        {!visible.length && <p role="status">No stickies here yet.</p>}
        {visible.map((note) => {
          const Icon = sourceIcons[note.scope] ?? StickyNote;
          const label = note.target ? source(note.target) : note.scope;
          // Keep the paper and angle stable when adding or filtering notes.
          const seed = note.id.charCodeAt(note.id.length - 1);
          return (
            <button
              key={note.id}
              title="Open in small window"
              onClick={() => edit(note.id)}
              onContextMenu={(event) => {
                event.preventDefault();
                contextMenu(note);
              }}
              onKeyDown={(event) => {
                if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
                event.preventDefault();
                if (!event.repeat) contextMenu(note);
              }}
            >
              <span
                className="sticky-sheet"
                data-typeface={writingTypeface(note.typeface)}
                style={{ "--tilt": `${tilts[seed % tilts.length]}deg`, "--paper": papers[seed % papers.length] } as CSSProperties}
              >
                <PictureInPicture2 className="board-open" aria-hidden="true" />
                <span>{noteText(note) || note.quote || "Empty sticky"}</span>
                <small title={note.target?.startsWith("draft:") ? label : note.target}>
                  <Icon aria-hidden="true" />
                  <span>{label}</span>
                </small>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
