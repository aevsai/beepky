import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ArrowLeft, Check, Folder, FolderPlus } from "lucide-react";
import { DriveLogo } from "./DriveLogo";
import { PaletteFooter } from "./SearchDialog";
import { driveDetails } from "./Workspace";

export function LocationDialog({
  current,
  close,
  connect,
  browse,
}: {
  current: string;
  close: () => void;
  connect: (drive: string) => void;
  browse: (directory?: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [drives, setDrives] = useState<string[]>([]);
  const [listing, setListing] = useState<{
    directory: string;
    names?: string[];
  }>();
  const [text, setText] = useState("");
  const [index, setIndex] = useState(0);
  const slash = text.lastIndexOf("/");
  const prefix = text.slice(0, slash + 1);
  const directory =
    prefix.startsWith("/") || prefix.startsWith("~/") ? prefix : `~/${prefix}`;
  const query = text
    .slice(slash + 1)
    .trim()
    .normalize()
    .toLowerCase();
  const parent = prefix.slice(0, prefix.slice(0, -1).lastIndexOf("/") + 1);

  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    invoke<string[]>("cloud_drives").then(
      (paths) => setDrives(paths ?? []),
      () => setDrives([]),
    );
    return () => modal.close();
  }, []);
  useEffect(() => {
    let stale = false;
    invoke<string[]>("location_folders", { directory }).then(
      (names) => {
        if (!stale)
          setListing({
            directory,
            names: names?.sort((a, b) => a.localeCompare(b)),
          });
      },
      () => {
        if (!stale) setListing({ directory });
      },
    );
    return () => {
      stale = true;
    };
  }, [directory]);

  const matches = (label: string) =>
    label.normalize().toLowerCase().includes(query);
  const shortcuts = prefix
    ? []
    : drives
        .map((path) => {
          const { provider, account } = driveDetails(path);
          return { path, name: provider, account, cloud: true };
        })
        .filter(({ name, account }) => matches(`${name} ${account}`));
  const loaded = listing?.directory === directory;
  const folders = loaded ? (listing.names?.filter(matches) ?? []) : [];
  // Pasting ~/Notes must not select ~/Archived Notes first.
  const exact = folders.findIndex(
    (name) => name.normalize().toLowerCase() === query,
  );
  if (exact > 0) folders.unshift(...folders.splice(exact, 1));
  const options = [
    ...shortcuts,
    ...folders.slice(0, 100).map((name) => ({
      path: directory + name,
      name,
      account: "",
      cloud: false,
    })),
  ];
  const active = options[index];
  // Enter descends into a child; Add confirms the folder currently being browsed.
  const here = prefix && !query ? directory : undefined;
  const finderPath = prefix ? directory + text.slice(slash + 1) : undefined;
  function change(value: string) {
    setText(value);
    setIndex(0);
    input.current?.focus();
    dialog.current?.querySelector(".md-drives")?.scrollTo?.(0, 0);
  }
  function select(option: typeof active) {
    if (option.cloud) connect(option.path);
    else change(`${option.path}/`);
  }
  function add() {
    if (here) browse(here);
    else if (active?.cloud) connect(active.path);
    else if (active) browse(active.path);
  }
  return (
    <dialog
      ref={dialog}
      className="md-search-dialog md-add-location"
      aria-label="Add location"
      onCancel={close}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter" && event.metaKey) {
          event.preventDefault();
          add();
          return;
        }
        if (event.target !== input.current) return;
        if (
          event.key === "Backspace" &&
          here &&
          input.current?.selectionStart === text.length
        ) {
          event.preventDefault();
          change(parent);
        }
        if (!active) return;
        if (event.key === "Enter") {
          event.preventDefault();
          select(active);
        }
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          const step = event.key === "ArrowDown" ? 1 : -1;
          const next = (index + step + options.length) % options.length;
          setIndex(next);
          document
            .getElementById(`md-drive-${next}`)
            ?.scrollIntoView?.({ block: "nearest" });
        }
      }}
    >
      <div className="md-search-panel">
        <div className="md-search-input">
          {prefix ? (
            <button
              aria-label="Back"
              title="Back (Backspace)"
              onClick={() => change(parent)}
            >
              <ArrowLeft />
            </button>
          ) : (
            <FolderPlus />
          )}
          <input
            ref={input}
            aria-label="Search folders and cloud drives"
            placeholder="Search folders and cloud drives or enter a path…"
            role="combobox"
            aria-expanded="true"
            aria-controls="md-locations-list"
            aria-activedescendant={active ? `md-drive-${index}` : undefined}
            autoComplete="off"
            spellCheck={false}
            value={text}
            onChange={(event) => change(event.target.value)}
          />
        </div>
        <button
          className="md-add-choice"
          disabled={!here && !active}
          aria-label="Add"
          aria-keyshortcuts="Meta+Enter"
          title={here ?? active?.path}
          onClick={add}
        >
          Add <kbd>⌘ Enter</kbd>
        </button>
        <div
          className="md-search-results md-drives"
          role="listbox"
          id="md-locations-list"
          aria-label="Locations"
        >
          {options.map((option, i) => {
            const { path, cloud, name, account } = option;
            return (
              <div key={path} role="presentation">
                {i === 0 && cloud && <h3>Cloud drives</h3>}
                {i === shortcuts.length && <h3>Folders</h3>}
                <button
                  id={`md-drive-${i}`}
                  role="option"
                  tabIndex={-1}
                  title={cloud ? `${path}/Beepky` : path}
                  aria-selected={i === index}
                  onMouseMove={() => setIndex(i)}
                  onClick={() => select(option)}
                >
                  {cloud ? <DriveLogo provider={name} /> : <Folder />}
                  <span className="md-result-label">
                    <span>{name}</span> {account && <small>{account}</small>}
                  </span>{" "}
                  {cloud && current === `${path}/Beepky` && (
                    <small>
                      Default <Check />
                    </small>
                  )}
                </button>
              </div>
            );
          })}
          {!loaded ? (
            <p role="status">Loading folders…</p>
          ) : !listing.names ? (
            <p role="status">
              Can’t list this folder. Open it in Finder to allow access.
            </p>
          ) : !options.length ? (
            <p role="status">
              {query ? "No matching folders or drives" : "No subfolders"}
            </p>
          ) : (
            folders.length > 100 && (
              <p role="status">Showing 100 folders. Type to narrow the list.</p>
            )
          )}
        </div>
        <PaletteFooter
          action={active ? "Select" : undefined}
          label="Close Add location"
          close={close}
        >
          <button onClick={() => browse(finderPath)}>Open in Finder…</button>
        </PaletteFooter>
      </div>
    </dialog>
  );
}
