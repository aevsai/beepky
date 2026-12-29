import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  ListFilter,
  RefreshCw,
  Save,
  Folder,
  Palette,
  FolderPlus,
  Settings,
  X,
} from "lucide-react";
import { isCsv } from "@beepky/ui/csv";
import {
  basename,
  FileIcon,
  fullPath,
  LocationSettings,
  parentFolder,
  PageAuthor,
  SavedPageTitle,
  WritingSettings,
  writingStyle,
  type Workspace,
  type LibrarySource,
  type Location,
  type OpenTarget,
  type Target,
} from "./Workspace";
import { writingAttributes } from "./Writing";
import type { mobileLibrary } from "./mobile-library";
import { BranchActivity } from "./MobileGit";
import { useGitOperation } from "./GitDialog";
import type { Commit } from "./Versions";

export function LocationStyleDialog({
  root,
  workspace,
  update,
  close,
}: {
  root: Location;
  workspace: Workspace;
  update: (values: Partial<Workspace>) => void;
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
          <WritingSettings
            workspace={workspace}
            update={update}
            locationPath={root.id}
            locationOnly
          />
        </div>
      </div>
    </dialog>
  );
}

export function OverviewMenu({
  label,
  trigger,
  children,
}: {
  label: string;
  trigger: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <>
      <button aria-label={label} title={label} popoverTarget={id}>
        {trigger}
      </button>
      <div
        id={id}
        className="md-go-menu"
        popover="auto"
        onBeforeToggle={(event) => {
          if (event.newState !== "open") return;
          const menu = event.currentTarget;
          const anchor = menu.previousElementSibling!.getBoundingClientRect();
          menu.style.setProperty("--anchor-bottom", `${anchor.bottom + 4}px`);
          menu.style.setProperty("--anchor-right", `${anchor.right}px`);
        }}
        onClick={(event) => {
          if ((event.target as Element).closest("button"))
            event.currentTarget.hidePopover?.();
        }}
      >
        {children}
      </div>
    </>
  );
}

export function LocationPicker({
  current,
  folder,
  workspace,
  update,
  style,
  locations,
  browse,
  up,
  icon,
  add,
  source,
  remove,
  refresh,
  children,
}: {
  current?: Target;
  folder?: Target;
  workspace: Workspace;
  update: (patch: Partial<Workspace>) => void;
  style: (root: Location) => void;
  locations: (Location & { icon?: string; readOnly?: boolean })[];
  browse: (folder: Target) => void;
  up: () => void;
  icon: (id: string) => ReactNode;
  add: ReactNode;
  source: LibrarySource;
  remove: (id: string) => void;
  refresh: () => void;
  children: ReactNode;
}) {
  const [editing, setEditing] = useState<(typeof locations)[number]>();
  const active = locations.find((root) => root.id === folder?.root.id);
  const [ordering, setOrdering] = useState(false);
  function move(from: number, to: number) {
    if (!locations[to]) return;
    const next = locations.map(({ id, path, branch, icon }) => ({
      id,
      path,
      branch,
      icon,
    }));
    next.splice(to, 0, ...next.splice(from, 1));
    update({ locations: next });
  }
  const parent = folder?.path
    ? basename(parentFolder(folder).path) || folder.root.path
    : "Locations";
  return (
    <>
      <nav
        className="md-go-tools"
        aria-label="Current path"
        {...(folder &&
          writingAttributes(writingStyle(workspace, folder.root.id)))}
      >
        {folder && (
          <button
            className="md-go-up"
            aria-label={`Back to ${parent}`}
            onClick={up}
          >
            <ChevronLeft />
            <span>{parent}</span>
          </button>
        )}
        <h3 title={folder?.path || folder?.root.path}>
          {active && !folder?.path ? (
            <button
              aria-label={active.path}
              aria-description="Change location icon"
              aria-haspopup="dialog"
              onClick={() => setEditing(active)}
            >
              {icon(active.id)} <span>{active.path}</span>
            </button>
          ) : folder ? (
            basename(folder.path)
          ) : (
            "Locations"
          )}
        </h3>
        {!folder && !!locations.length && (
          <OverviewMenu label="Add location" trigger={<FolderPlus />}>
            {add}
          </OverviewMenu>
        )}
        {!!locations.length && (
          <OverviewMenu label="Browse options" trigger={<ListFilter />}>
            <button onClick={refresh}>
              <RefreshCw />
              {folder ? "Refresh folder" : "Refresh locations"}
            </button>
            {!folder && locations.length > 1 && (
              <button
                aria-pressed={ordering}
                onClick={() => setOrdering(!ordering)}
              >
                <ArrowUpDown /> Reorder locations{ordering && <Check />}
              </button>
            )}
            <button
              aria-pressed={workspace.docs}
              onClick={() => update({ docs: !workspace.docs })}
            >
              <BookOpen />
              Documentation view{workspace.docs && <Check />}
            </button>
            <button
              aria-pressed={workspace.hideEmpty}
              onClick={() => update({ hideEmpty: !workspace.hideEmpty })}
            >
              <ListFilter />
              Hide empty folders{workspace.hideEmpty && <Check />}
            </button>
            {active && (
              <>
                <hr />
                <button onClick={() => style(active)}>
                  <Palette />
                  Style for {active.path}
                </button>
                <button
                  aria-label={`Location settings for ${active.path}`}
                  onClick={() => setEditing(active)}
                >
                  <Settings />
                  <span>Location settings…</span>
                </button>
              </>
            )}
          </OverviewMenu>
        )}
      </nav>
      {editing && (
        <LocationSettings
          location={editing}
          source={source}
          name={editing.path}
          icon={icon(editing.id)}
          mcpEnabled={false}
          close={() => setEditing(undefined)}
          save={(icon) => {
            update({
              locations: locations.map(({ id, path, branch, icon: saved }) => ({
                id,
                path,
                branch,
                icon: id === editing.id ? icon : saved,
              })),
            });
            setEditing(undefined);
          }}
          remove={() => {
            setEditing(undefined);
            remove(editing.id);
          }}
        />
      )}
      {folder ? (
        children
      ) : (
        <>
          {current?.path && (
            <button
              className="md-go-current"
              data-nav-item=""
              title={fullPath(current)}
              onClick={() => browse(current)}
            >
              <Folder />
              <span>{basename(current.path)}</span>
              <small>{current.root.path}</small>
              <ChevronRight />
            </button>
          )}
          {ordering && (
            <button onClick={() => setOrdering(false)}>
              <Check /> Finish reordering
            </button>
          )}
          {locations.map((root, i) => {
            return (
              <div
                className="md-go-location"
                role="group"
                aria-label={root.path}
                key={root.id}
                {...writingAttributes(writingStyle(workspace, root.id))}
              >
                <button
                  className="md-go-root"
                  data-nav-item=""
                  aria-description={`${root.readOnly ? "Read only. " : ""}Option+Up or Option+Down to reorder`}
                  onKeyDown={(event) => {
                    if (
                      !event.altKey ||
                      !["ArrowUp", "ArrowDown"].includes(event.key)
                    )
                      return;
                    event.preventDefault();
                    move(i, i + (event.key === "ArrowUp" ? -1 : 1));
                  }}
                  aria-current={
                    root.id === current?.root.id ? "location" : undefined
                  }
                  onClick={() =>
                    browse({
                      root: {
                        id: root.id,
                        path: root.path,
                        branch: root.branch,
                      },
                      path: "",
                    })
                  }
                >
                  <span className="md-location-icon" aria-hidden="true">
                    {icon(root.id)}
                  </span>
                  <span>
                    {root.path}
                    {locations.some(
                      (other) => other !== root && other.path === root.path,
                    ) && ` · ${i + 1}`}
                    {root.readOnly && (
                      <small aria-hidden="true">Read only</small>
                    )}
                  </span>
                  {!ordering && <ChevronRight />}
                </button>
                {ordering && (
                  <>
                    <button
                      aria-label={`Move ${root.path} up`}
                      disabled={!i}
                      onClick={() => move(i, i - 1)}
                    >
                      <ArrowUp />
                    </button>
                    <button
                      aria-label={`Move ${root.path} down`}
                      disabled={i === locations.length - 1}
                      onClick={() => move(i, i + 1)}
                    >
                      <ArrowDown />
                    </button>
                  </>
                )}
              </div>
            );
          })}
          {!locations.length && (
            <>
              <p className="md-go-empty">
                Connect a folder to browse its files and create notes there.
              </p>
              {add}
            </>
          )}
        </>
      )}
    </>
  );
}

export function LocationChanges({
  root,
  workspace,
  update,
  source,
  open,
}: {
  root: Location;
  workspace: Workspace;
  update: (patch: Partial<Workspace>) => void;
  source: ReturnType<typeof mobileLibrary>;
  open: (target: Target) => void;
}) {
  const { id, branch } = root;
  const [previous] = useState(workspace.locationViews[id]);
  const [expanded, setExpanded] = useState(false);
  const [commits, setCommits] = useState<Commit[]>();
  const { busy, error, run, setError } = useGitOperation();
  const saves = workspace.recent
    .filter((item) => item.root.id === id && item.savedAt)
    .sort((a, b) => b.savedAt! - a.savedAt!)
    .slice(0, 5);
  // Reuse the branch request for author badges. Don't fetch history just to browse folders.
  useEffect(() => {
    if (!expanded || !branch) return;
    let active = true;
    setError("");
    setCommits(undefined);
    source.activity(id).then(
      (items) => {
        if (active) setCommits(items);
      },
      (error) => {
        if (active) setError(String(error));
      },
    );
    return () => {
      active = false;
    };
  }, [expanded, source, id, branch]);
  const head = commits?.[0]?.hash;
  useEffect(() => {
    if (!expanded || (branch && !commits)) return;
    update({
      locationViews: {
        ...workspace.locationViews,
        [id]: { at: Date.now(), branch, head },
      },
    });
  }, [expanded, id, branch, commits]);
  const changed =
    previous &&
    (branch
      ? head && previous.head && head !== previous.head
      : saves.some((item) => item.savedAt! > previous.at));
  return (
    <details onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary>
        Changes{changed && <small role="status">New since last view</small>}
      </summary>
      {branch ? (
        <fieldset disabled={busy}>
          {error && <p role="alert">{error}</p>}
          {(busy || (!commits && !error)) && <p role="status">Loading…</p>}
          {commits && (
            <BranchActivity summary id={id} commits={commits} run={run} />
          )}
        </fieldset>
      ) : saves.length ? (
        saves.map(({ path, savedAt }) => (
          <button
            key={path}
            data-nav-item=""
            onClick={() => open({ root, path })}
          >
            <Save /> <span>{path}</span>
            <small>
              {new Date(savedAt!).toLocaleString(undefined, {
                dateStyle: "medium",
                timeStyle: "short",
              })}
            </small>
          </button>
        ))
      ) : (
        <p>No recent saves in Beepky.</p>
      )}
    </details>
  );
}

export function FolderContents({
  folder,
  current,
  currentIcon,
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
  current?: string;
  currentIcon?: string;
  source: ReturnType<typeof mobileLibrary>;
  docs: boolean;
  hideEmpty: boolean;
  revision: number;
  icon: (path: string) => ReactNode;
  browse: (folder: Target) => void;
  open: (file: OpenTarget) => void;
  refresh: () => void;
}) {
  const { root, path } = folder;
  const [listing, setListing] = useState(() =>
    source.cachedList(root.id, path, docs, hideEmpty),
  );
  const [error, setError] = useState("");
  const panel = useRef<HTMLDivElement>(null);
  const restored = useRef(false);
  useEffect(() => {
    let active = true;
    setError("");
    source.browse(root.id, path, docs, hideEmpty).then(
      (result) => {
        if (active) setListing(result);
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
      // On Back, cached rows can mount before the parent dialog calls showModal().
      const list = panel.current!.closest(".md-go-list")!;
      queueMicrotask(() => {
        list.scrollTop = folder.top ?? 0;
      });
      restored.current = true;
    }
  }, [listing, folder.top]);
  return (
    <div
      className="md-folder-contents"
      role="region"
      aria-label={basename(path) || root.path}
      ref={panel}
    >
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
                title={fullPath(target)}
                onClick={() =>
                  entry.directory
                    ? browse(target)
                    : open({ ...target, listing })
                }
              >
                {entry.directory ? (
                  <Folder />
                ) : (
                  <FileIcon
                    file={target}
                    nav={{ source, revision, current, currentIcon }}
                  >
                    {icon(path)}
                  </FileIcon>
                )}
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
                {entry.directory ? (
                  <ChevronRight />
                ) : (
                  root.branch &&
                  source.author && (
                    <PageAuthor id={root.id} path={path} load={source.author} />
                  )
                )}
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
