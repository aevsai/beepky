import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { X } from "lucide-react";
import {
  basename,
  desktopLibrary,
  fullPath,
  type Location,
  type Target,
  type Listing,
} from "./Workspace";

function Preview({ file }: { file: Target }) {
  const [text, set] = useState("Loading…");
  const { root, path } = file;
  useEffect(() => {
    let active = true;
    void invoke<{ content: string }>("folder_files", {
      id: root.id,
      path,
      read: true,
    })
      .then((data) => {
        if (active) set(data.content.slice(0, 600) || "Empty document");
      })
      .catch(() => {
        if (active) set("Preview unavailable");
      });
    return () => {
      active = false;
    };
  }, [root.id, path]);
  return <span>{text}</span>;
}

type Point = { left: number; top: number; zIndex: number };
function folder(path: string) {
  return path.slice(0, Math.max(0, path.lastIndexOf("/")));
}
export function NoteBoard({
  locations,
  current,
  open,
  beside,
  close,
}: {
  locations: Location[];
  current?: Target;
  open: (file: Target) => void;
  beside: (file: Target) => void;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [root, choose] = useState(current?.root ?? locations[0]);
  const [path, go] = useState(folder(current?.path ?? ""));
  const [view, setView] = useState("Cards");
  const [listing, set] = useState<Listing>();
  const [error, fail] = useState("");
  const [page, show] = useState(0);
  const [positions, place] = useState<Record<string, Point>>(() => {
    try {
      return JSON.parse(localStorage.getItem("note-desk") ?? "{}") ?? {};
    } catch {
      return {};
    }
  });
  const drag = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    let active = true;
    set(undefined);
    fail("");
    show(0);
    if (root)
      void desktopLibrary.list(root.id, path, true, false).then(
        (result) => {
          if (active) set(result);
        },
        (e) => {
          if (active) fail(String(e));
        },
      );
    return () => {
      active = false;
    };
  }, [root, path]);
  function save() {
    try {
      localStorage.setItem("note-desk", JSON.stringify(positions));
    } catch {
      fail(
        "Could not save this arrangement. Free some local storage and try again.",
      );
    }
  }
  function move(key: string, left: number, top: number) {
    place((old) => ({
      ...old,
      [key]: {
        left: Math.max(0, left),
        top: Math.max(0, top),
        zIndex: Math.max(0, ...Object.values(old).map((p) => p.zIndex)) + 1,
      },
    }));
  }
  const stack = view === "Stack",
    desk = view === "Desk";
  const count = stack ? 1 : 12;
  const files = listing?.entries.filter((e) => !e.directory) ?? [];
  return (
    <dialog
      ref={dialog}
      className="md-settings md-board"
      aria-label="Note board"
      onClose={close}
    >
      <header>
        <h2>Note board</h2>
        <button aria-label="Close note board" onClick={close}>
          <X />
        </button>
      </header>
      <div className="note-row">
        <select
          aria-label="Board location"
          value={root?.id}
          onChange={(event) => {
            choose(locations.find((l) => l.id === event.target.value)!);
            go("");
          }}
        >
          {locations.map((l) => (
            <option key={l.id} value={l.id}>
              {l.path}
            </option>
          ))}
        </select>
        {["Cards", "Desk", "Stack"].map((v) => (
          <button
            key={v}
            aria-pressed={view === v}
            onClick={() => {
              setView(v);
              show(0);
            }}
          >
            {v}
          </button>
        ))}
      </div>
      {path && <button onClick={() => go(folder(path))}>↑ {path}</button>}
      {error && <p role="alert">{error}</p>}
      {!root ? (
        <p>Add a location to browse your notes.</p>
      ) : !listing && !error ? (
        <p>Loading…</p>
      ) : (
        listing && (
          <>
            <div className="board-folders">
              {listing.entries
                .filter((e) => e.directory)
                .map((entry) => (
                  <button key={entry.path} onClick={() => go(entry.path)}>
                    {basename(entry.path)}/
                  </button>
                ))}
            </div>
            {listing.truncated && <p>Showing a partial folder listing.</p>}
            {!files.length ? (
              <p>No documents in this folder.</p>
            ) : (
              <>
                <div className="note-row">
                  <button disabled={!page} onClick={() => show(page - 1)}>
                    Previous
                  </button>
                  <span>
                    {page + 1} / {Math.ceil(files.length / count)}
                  </span>
                  <button
                    disabled={(page + 1) * count >= files.length}
                    onClick={() => show(page + 1)}
                  >
                    Next
                  </button>
                  {desk && <small>Drag a title or use its arrow keys.</small>}
                </div>
                <div className="board-cards" data-view={view}>
                  {files
                    .slice(page * count, (page + 1) * count)
                    .map(({ path, title }, i) => {
                      const file = { root, path },
                        key = fullPath(file);
                      const point = positions[key] ?? {
                        left: (i % 3) * 244,
                        top: Math.floor(i / 3) * 204,
                        zIndex: 0,
                      };
                      const name = title || basename(path);
                      return (
                        <article key={key} style={desk ? point : undefined}>
                          {desk && (
                            <button
                              className="board-drag"
                              aria-label={`Move ${name}`}
                              onPointerDown={(e) => {
                                e.currentTarget.setPointerCapture(e.pointerId);
                                drag.current = {
                                  x: e.clientX - point.left,
                                  y: e.clientY - point.top,
                                };
                                move(key, point.left, point.top);
                              }}
                              onPointerMove={(e) => {
                                if (
                                  drag.current &&
                                  e.currentTarget.hasPointerCapture(e.pointerId)
                                )
                                  move(
                                    key,
                                    e.clientX - drag.current.x,
                                    e.clientY - drag.current.y,
                                  );
                              }}
                              onLostPointerCapture={() => {
                                drag.current = null;
                                save();
                              }}
                              onKeyDown={(e) => {
                                const delta: Record<string, number[]> = {
                                  ArrowLeft: [-12, 0],
                                  ArrowRight: [12, 0],
                                  ArrowUp: [0, -12],
                                  ArrowDown: [0, 12],
                                };
                                const d = delta[e.key];
                                if (d) {
                                  e.preventDefault();
                                  move(
                                    key,
                                    point.left + d[0],
                                    point.top + d[1],
                                  );
                                }
                              }}
                              onKeyUp={save}
                            >
                              {name}
                            </button>
                          )}
                          <button
                            className="board-open"
                            aria-label={`Open ${name}`}
                            onClick={() => open(file)}
                          >
                            {!desk && <strong>{name}</strong>}
                            <Preview file={file} />
                          </button>
                          <button
                            aria-label={`Open ${name} beside draft`}
                            onClick={() => beside(file)}
                          >
                            Open beside
                          </button>
                        </article>
                      );
                    })}
                </div>
              </>
            )}
          </>
        )
      )}
    </dialog>
  );
}
