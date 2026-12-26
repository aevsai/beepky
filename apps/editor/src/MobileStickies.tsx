import { useEffect, useRef, useState } from "react";
import { confirm } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import { newNote, noteText, Paper, storeNote, useNotes } from "./Sticky";

// A scrollable sheet instead of desktop's overlapping, draggable paper.
export function MobileStickies({
  target,
  location,
  add,
  quote,
  close,
  insert,
}: {
  target: string;
  location?: string;
  add?: boolean;
  quote?: string;
  close: () => void;
  insert?: (text: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const all = useNotes();
  const [scope, setScope] = useState("Document");
  const [active, setActive] = useState<string>();
  const [error, setError] = useState("");
  const notes = all.filter(
    (note) =>
      scope === "All" ||
      (scope === "Location"
        ? note.target === location || note.pinnedLocation === location
        : note.target === target ||
          (location && note.pinnedLocation === location)),
  );
  function create(quote?: string) {
    const note =
      scope === "Location"
        ? newNote("Workspace", location)
        : newNote("Document", target);
    if (storeNote({ ...note, quote })) {
      setActive(note.id);
      if (dialog.current) dialog.current.scrollTop = 0;
    }
  }
  useEffect(() => {
    if (dialog.current?.open) return;
    dialog.current?.showModal();
    if (add) create(quote);
  }, []);
  return (
    <dialog
      ref={dialog}
      className="md-pair md-stickies"
      aria-label="Stickies"
      onCancel={close}
    >
      <header>
        <h2>Stickies</h2>
        <button onClick={close}>Done</button>
      </header>
      <select
        aria-label="Show stickies"
        value={scope}
        onChange={(e) => setScope(e.target.value)}
      >
        <option>Document</option>
        {location && <option>Location</option>}
        <option>All</option>
      </select>
      {scope !== "All" && <button onClick={() => create()}>Add sticky</button>}
      {error && <p role="alert">{error}</p>}
      {!notes.length && <p>No stickies here yet.</p>}
      {notes.map((note) => (
        <section key={note.id}>
          {note.quote && <blockquote>{note.quote}</blockquote>}
          <Paper note={note} autoFocus={active === note.id}>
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
                    note,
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
                if (
                  await confirm(
                    "Delete this private note and all linked stickies?",
                    {
                      kind: "warning",
                      okLabel: "Delete",
                      cancelLabel: "Cancel",
                    },
                  )
                )
                  storeNote(note, note, true);
              }}
            >
              Delete note
            </button>
          </Paper>
        </section>
      ))}
    </dialog>
  );
}
