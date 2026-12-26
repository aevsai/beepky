import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Check,
  ChevronRight,
  Folder,
  FolderPlus,
  GitBranch,
  X,
} from "lucide-react";
import { isCsv } from "@beepky/ui/csv";
import {
  basename,
  orderedEntries,
  SavedPageTitle,
  writingStyle,
  type Workspace,
  type LibrarySource,
  type Listing,
  type Location,
  type OpenTarget,
  type Target,
} from "./Workspace";
import { writingAttributes, WritingOptions, type Writing } from "./Writing";

export function LocationStyleDialog({
  root,
  workspace,
  change,
  close,
}: {
  root: Location;
  workspace: Workspace;
  change: (style?: Writing) => void;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="md-settings md-preferences md-location-style"
      aria-labelledby="location-style-title"
      onClose={close}
    >
      <header>
        <h2 id="location-style-title">Style for {root.path}</h2>
        <button
          aria-label="Close location style"
          onClick={() => dialog.current?.close()}
        >
          <X />
        </button>
      </header>
      <div className="md-preference-body">
        <div className="md-options">
          <WritingOptions
            value={writingStyle(workspace, root.id)}
            change={change}
          />
        </div>
        <button
          disabled={!workspace.locationStyles[root.id]}
          onClick={() => change()}
        >
          Use app default
        </button>
      </div>
    </dialog>
  );
}

export function LocationPicker({
  current,
  workspace,
  styleButton,
  locations,
  browse,
  icon,
  add,
  close,
}: {
  current?: Target;
  workspace: Workspace;
  styleButton: (root: Location) => ReactNode;
  locations: Location[];
  browse: (folder: Target) => void;
  icon: (id: string) => ReactNode;
  add: (action: "add" | "github") => void;
  close: () => void;
}) {
  const parts = current?.path.split("/").filter(Boolean) ?? [];
  return (
    <>
      {current && (
        <>
          <h3>Current path</h3>
          <nav
            aria-label="Current path"
            {...writingAttributes(writingStyle(workspace, current.root.id))}
            ref={(node) => {
              if (node) node.scrollLeft = node.scrollWidth;
            }}
          >
            {[current.root.path, ...parts].map((part, i) => (
              <button
                key={i}
                aria-current={i === parts.length ? "page" : undefined}
                onClick={() =>
                  i === parts.length
                    ? close()
                    : browse({
                        root: current.root,
                        path: parts.slice(0, i).join("/"),
                      })
                }
              >
                {!!i && <ChevronRight />}
                {part}
              </button>
            ))}
          </nav>
        </>
      )}
      <h3>Locations</h3>
      {locations.map((root, i) => {
        const active = root.id === current?.root.id;
        return (
          <div
            className="md-go-location"
            key={root.id}
            {...writingAttributes(writingStyle(workspace, root.id))}
          >
            <button
              aria-current={active ? "location" : undefined}
              onClick={() => browse({ root, path: "" })}
            >
              {icon(root.id)}
              <span>
                {root.path}
                {locations.some(
                  (other) => other !== root && other.path === root.path,
                ) && ` · ${i + 1}`}
              </span>
              {active && <Check />}
            </button>
            {styleButton(root)}
          </div>
        );
      })}
      <button onClick={() => add("add")}>
        <FolderPlus /> Add location…
      </button>
      <button onClick={() => add("github")}>
        <GitBranch /> Add GitHub repository…
      </button>
    </>
  );
}

export function FolderContents({
  folder,
  styleButton,
  source,
  docs,
  hideEmpty,
  revision,
  icon,
  browse,
  open,
  refresh,
}: {
  folder: Target & { top?: number };
  styleButton: ReactNode;
  source: LibrarySource;
  docs: boolean;
  hideEmpty: boolean;
  revision: number;
  icon: (path: string) => ReactNode;
  browse: (folder: Target) => void;
  open: (file: OpenTarget) => void;
  refresh: () => void;
}) {
  const { root, path } = folder;
  const [listing, setListing] = useState<Listing>();
  const [error, setError] = useState("");
  const panel = useRef<HTMLDivElement>(null);
  const restored = useRef(false);
  useEffect(() => {
    let active = true;
    setError("");
    source.list(root.id, path, docs, hideEmpty).then(
      (result) => {
        if (active)
          setListing({ ...result, entries: orderedEntries(result, docs) });
      },
      (cause) => {
        if (active) setError(String(cause));
      },
    );
    return () => {
      active = false;
    };
  }, [source, root.id, path, docs, hideEmpty]);
  useLayoutEffect(() => {
    if (listing && !restored.current) {
      panel.current!.scrollTop = folder.top ?? 0;
      restored.current = true;
    }
  }, [listing, folder.top]);
  return (
    <div className="md-folder-contents" ref={panel}>
      <div className="md-folder-title">
        <h1>{path ? basename(path) : root.path}</h1>
        {styleButton}
      </div>
      {error ? (
        <p role="alert">
          {error} <button onClick={refresh}>Retry</button>
        </p>
      ) : !listing ? (
        <p role="status">Loading…</p>
      ) : (
        <>
          {listing.entries.map((entry) => {
            const path = entry.compactPath ?? entry.path;
            const target = { root, path };
            return (
              <button
                key={entry.path}
                data-nav-item=""
                onClick={() =>
                  entry.directory
                    ? browse(target)
                    : open({ ...target, listing })
                }
              >
                {entry.directory ? <Folder /> : icon(path)}
                <span>
                  {entry.directory ? (
                    path.slice(folder.path ? folder.path.length + 1 : 0)
                  ) : docs && !isCsv(path) ? (
                    <SavedPageTitle
                      file={target}
                      source={source}
                      revision={revision}
                    />
                  ) : (
                    basename(path)
                  )}
                </span>
                {entry.directory && <ChevronRight />}
              </button>
            );
          })}
          {!listing.entries.length && <p>No Markdown, MDX or CSV files</p>}
          {listing.truncated && <p>Partial results</p>}
        </>
      )}
    </div>
  );
}
