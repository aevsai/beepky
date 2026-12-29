import { useState } from "react";
import { Plus, Search, X } from "lucide-react";
import { noteText, type Note } from "./Sticky";
import { basename, withinPath } from "./Workspace";
import { writingTypeface } from "./Writing";

export function StickyBoard({
  notes, document, location, drafts, open, close,
}: {
  notes: Note[];
  document?: string;
  location?: string;
  drafts: Map<string, string>;
  open: (id?: string) => Promise<void>;
  close: () => void;
}) {
  const [scope, setScope] = useState("All");
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const search = query.trim().toLowerCase();
  function source(note: Note) {
    if (!note.target) return note.scope;
    if (note.target.startsWith("draft:")) return drafts.get(note.target) ?? "Draft";
    return basename(note.target);
  }
  const visible = notes.filter((note) => {
    if (scope === "Document" && note.target !== document) return false;
    if (scope === "Location" && location && note.pinnedLocation !== location &&
        !(note.target && withinPath(note.target, location))) return false;
    return !search || [noteText(note), note.quote, source(note), note.target]
      .join(" ").toLowerCase().includes(search);
  });
  function edit(id?: string) {
    void open(id).then(close, (cause) => setError(String(cause)));
  }
  return (
    <dialog
      className="md-settings md-sticky-board"
      aria-label="Sticky board"
      ref={(node) => {
        if (!node || node.open) return;
        node.showModal();
        node.querySelector("input")?.focus();
      }}
      onCancel={close}
    >
      <header>
        <h2>Sticky board</h2>
        <button onClick={() => edit()}><Plus /> New sticky</button>
        <button aria-label="Close sticky board" onClick={close}><X /></button>
      </header>
      <div className="board-tools">
        <label className="md-search-input">
          <Search />
          <input type="search" aria-label="Search stickies" placeholder="Search stickies"
            value={query} onChange={(event) => setQuery(event.target.value)} />
        </label>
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
        {!visible.length && <p role="status">{search ? "No matching stickies" : "No stickies here yet."}</p>}
        {visible.map((note) => (
          <button key={note.id} title="Open in small window" onClick={() => edit(note.id)}>
            <span className="sticky-sheet" data-typeface={writingTypeface(note.typeface)}>
              <span>{noteText(note) || note.quote || "Empty sticky"}</span>
              <small>{source(note)}</small>
            </span>
          </button>
        ))}
      </div>
    </dialog>
  );
}
