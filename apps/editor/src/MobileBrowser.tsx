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
} from "lucide-react";
import { isCsv } from "@beepky/ui/csv";
import {
  basename,
  orderedEntries,
  SavedPageTitle,
  type LibrarySource,
  type Listing,
  type Location,
  type OpenTarget,
  type Target,
} from "./Workspace";

export function LocationPicker({
  current,
  locations,
  browse,
  icon,
  add,
  close,
}: {
  current?: Target;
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
          <button
            key={root.id}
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
      <h1>{path ? basename(path) : root.path}</h1>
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
