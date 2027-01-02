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
  ListFilter,
  RefreshCw,
  Save,
  Palette,
  Settings,
  X,
} from "lucide-react";
import { isCsv } from "@beepky/ui/csv";
import {
  ChevronRight,
  Folder,
  FolderExpanded,
  FolderOpen,
  FolderPlus,
  Plus,
} from "@beepky/ui/icons";
import "./mobile-location-tree.css";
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
  type Listing,
  type Location,
  type OpenTarget,
  type Target,
} from "./Workspace";
import { DriveLogo } from "./DriveLogo";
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

function OverviewMenu({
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
      <button
        aria-label={label}
        title={label}
        popoverTarget={id}
      >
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

type FolderSource = LibrarySource &
  Partial<Pick<ReturnType<typeof mobileLibrary>, "browse" | "cachedList">>;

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
  options,
  source,
  remove,
  refresh,
  openPage,
  newPage,
  pending,
  openFile,
  connectCloud,
  currentPage,
  currentIcon,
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
  options?: ReactNode;
  source: FolderSource;
  remove: (id: string) => void;
  refresh: () => void;
  openPage?: (target: OpenTarget) => void;
  newPage?: (folder: Target) => void;
  pending?: (root: Location) => ReactNode;
  openFile?: () => void;
  connectCloud?: () => void;
  currentPage?: string;
  currentIcon?: string;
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
  const visible = workspace.expanded.Locations ?? true;
  function expand(key: string, value: boolean) {
    update({ expanded: { ...workspace.expanded, [key]: value } });
  }
  function treeFolder(target: Target, name: string, index: number): ReactNode {
    const { root, path } = target;
    const location = locations[index];
    const key = `${encodeURIComponent(root.id)}/folder/${path}`;
    const expanded = !!workspace.expanded[key] && !ordering;
    const label =
      !path &&
      locations.some((other) => other !== location && other.path === name)
        ? `${name} · ${index + 1}`
        : name;
    return (
      <div
        key={key}
        className={path ? "md-go-subfolder" : "md-go-location"}
        role="group"
        aria-label={label}
        {...(!path && writingAttributes(writingStyle(workspace, root.id)))}
      >
        <div
          className="md-go-branch"
          onKeyDown={(event) => {
            if (
              path ||
              !event.altKey ||
              !["ArrowUp", "ArrowDown"].includes(event.key)
            )
              return;
            event.preventDefault();
            move(index, index + (event.key === "ArrowUp" ? -1 : 1));
          }}
        >
          <button
            className="md-location-icon"
            aria-label={`Browse ${label}`}
            title={`Browse ${label}`}
            onClick={() => browse(target)}
          >
            {!path ? icon(root.id) : expanded ? <FolderExpanded /> : <Folder />}
          </button>
          <button
            className="md-go-root"
            data-nav-item=""
            aria-description={
              !path
                ? `${location.readOnly ? "Read only. " : ""}Option+Up or Option+Down to reorder`
                : undefined
            }
            aria-current={
              root.id === current?.root.id && (!path || current.path === path)
                ? "location"
                : undefined
            }
            aria-expanded={openPage && !ordering ? expanded : undefined}
            onClick={() =>
              openPage && !ordering ? expand(key, !expanded) : browse(target)
            }
          >
            <span>
              {label}
              {!path && location.readOnly && (
                <small aria-hidden="true">Read only</small>
              )}
            </span>
            {!ordering && <ChevronRight />}
          </button>
          {ordering ? (
            <>
              <button
                aria-label={`Move ${name} up`}
                disabled={!index}
                onClick={() => move(index, index - 1)}
              >
                <ArrowUp />
              </button>
              <button
                aria-label={`Move ${name} down`}
                disabled={index === locations.length - 1}
                onClick={() => move(index, index + 1)}
              >
                <ArrowDown />
              </button>
            </>
          ) : root.branch ? (
            !path && pending?.(root)
          ) : (
            newPage &&
            !location.readOnly && (
              <button
                className="md-go-create"
                aria-label={`New note in ${label}`}
                onClick={() => {
                  if (!expanded) expand(key, true);
                  newPage(target);
                }}
              >
                <Plus />
              </button>
            )
          )}
        </div>
        {expanded && openPage && (
          <FolderContents
            folder={target}
            current={currentPage}
            currentIcon={currentIcon}
            source={source}
            docs={workspace.docs}
            hideEmpty={workspace.hideEmpty}
            browse={browse}
            open={openPage}
            refresh={refresh}
            branch={(child, label) => treeFolder(child, label, index)}
          />
        )}
      </div>
    );
  }
  const parent = folder?.path
    ? basename(parentFolder(folder).path) || folder.root.path
    : "Locations";
  return (
    <div className="md-go-locations">
      <nav
        className={
          folder ? "md-go-tools" : "md-go-tools md-go-locations-heading"
        }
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
            <button
              aria-expanded={visible}
              onClick={() => expand("Locations", !visible)}
            >
              Locations <ChevronRight />
            </button>
          )}
        </h3>
        {!folder && openFile && (
          <button
            aria-label="Open file"
            title="Open file"
            aria-keyshortcuts="Meta+O"
            onClick={openFile}
          >
            <FolderOpen />
          </button>
        )}
        {!folder && (
          <OverviewMenu label="Add location" trigger={<FolderPlus />}>
            {add}
          </OverviewMenu>
        )}
        {(!!locations.length || options) && (
          <OverviewMenu label="Browse options" trigger={<ListFilter />}>
            <button onClick={refresh}>
              <RefreshCw />
              {folder ? "Refresh folder" : "Refresh locations"}
            </button>
            {!folder && locations.length > 1 && (
              <button
                aria-pressed={ordering}
                onClick={() => {
                  if (!visible) expand("Locations", true);
                  setOrdering(!ordering);
                }}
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
            {options && <hr />}
            {options}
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
      {folder
        ? children
        : visible && (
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
              {locations.map(({ id, path, branch }, i) =>
                treeFolder({ root: { id, path, branch }, path: "" }, path, i),
              )}
              {!locations.length && connectCloud && (
                <button className="md-go-cloud" onClick={connectCloud}>
                  <DriveLogo provider="iCloud Drive" />
                  <span>Connect iCloud Drive…</span>
                </button>
              )}
            </>
          )}
    </div>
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
  branch,
}: {
  folder: Target & { top?: number };
  current?: string;
  currentIcon?: string;
  source: FolderSource;
  docs: boolean;
  hideEmpty: boolean;
  revision?: number;
  icon?: (path: string) => ReactNode;
  branch?: (target: Target, name: string) => ReactNode;
  browse: (folder: Target) => void;
  open: (file: OpenTarget) => void;
  refresh: () => void;
}) {
  const { root, path } = folder;
  const [listing, setListing] = useState(() =>
    source.cachedList?.(root.id, path, docs, hideEmpty),
  );
  const [error, setError] = useState("");
  const [direct, setDirect] = useState<Listing["entries"]>();
  const panel = useRef<HTMLDivElement>(null);
  const restored = useRef(false);
  useEffect(() => {
    let active = true;
    setError("");
    // Both listings share the directory read. Show files while iCloud checks subfolders.
    if (hideEmpty && !root.branch && source.browse &&
        !source.cachedList?.(root.id, path, docs, true)) {
      source.browse(root.id, path, docs, false).then(
        ({ entries }) => {
          if (active) setDirect(entries.filter((entry) => !entry.directory));
        },
        () => {}, // The filtered listing reports provider errors below.
      );
    }
    (source.browse ?? source.list)(root.id, path, docs, hideEmpty).then(
      (result) => {
        if (active) {
          setDirect(undefined);
          setListing(result);
        }
      },
      (cause) => {
        if (active) setError(String(cause));
      },
    );
    return () => {
      active = false;
    };
  }, [source, root.id, root.branch, path, docs, hideEmpty]);
  useLayoutEffect(() => {
    if (!branch && listing && !restored.current) {
      // Restore only the drill-in view. Expanding inline must never scroll Home.
      const list = panel.current!.closest(".md-go-list")!;
      queueMicrotask(() => {
        list.scrollTop = folder.top ?? 0;
      });
      restored.current = true;
    }
  }, [listing, folder.top, branch]);
  return (
    <div
      className={branch ? "md-go-children" : "md-folder-contents"}
      role={branch ? undefined : "region"}
      aria-label={branch ? undefined : basename(path) || root.path}
      ref={panel}
    >
      {error ? (
        <p role="alert">
          {error} <button onClick={refresh}>Retry</button>
        </p>
      ) : (
        <>
          {(listing?.entries ?? direct)?.map((entry) => {
            const path = entry.compactPath ?? entry.path;
            const target = { root, path };
            const name = basename(path);
            if (entry.directory && branch) return branch(target, name);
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
                    {icon?.(path)}
                  </FileIcon>
                )}
                <span>
                  {entry.directory ? (
                    name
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
                  !branch &&
                  root.branch &&
                  source.author && (
                    <PageAuthor id={root.id} path={path} load={source.author} />
                  )
                )}
              </button>
            );
          })}
          {!listing && <p role="status">Loading…</p>}
          {listing && !listing.entries.length && <p>No Markdown, MDX, CSV or Canvas files</p>}
          {listing?.truncated && <p>Partial results</p>}
        </>
      )}
    </div>
  );
}
