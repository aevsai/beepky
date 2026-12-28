import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal, flushSync } from "react-dom";
import { LocationIcon, locationLogo } from "@beepky/ui/location-icon";
import { IconOptions, PageIcon } from "./PageIcon";
import { PaletteMenu } from "./PaletteMenu";
import { DriveLogo } from "./DriveLogo";
import { readPageIcon } from "./Metadata";
import { invoke } from "@tauri-apps/api/core";
import type { useUpdater } from "./useUpdater";
import { isCsv } from "@beepky/ui/csv";
import { SelectField } from "@beepky/ui/select";
import {
  defaultWriting,
  writingAttributes,
  writingTypeface,
  WritingOptions,
  type Writing,
} from "./Writing";
import { useNotes } from "./Sticky";
import { defaultTheme, useTheme } from "./theme";
import {
  Avatar,
  FileBadge,
  git,
  GitIcon,
  gitNextStep,
  syncStatus,
  useLastCheck,
  type Commit,
  type GitStatus,
  type Project,
  type Team,
  type TeamTree,
} from "./Versions";
import {
  Book,
  BookExpanded,
  BookOpen,
  Cloud,
  Copy,
  Ellipsis,
  Note,
  Space,
  SpaceOpen,
  Table,
  Files,
  Folder,
  FolderExpanded,
  FolderOpen,
  FolderPlus,
  GitBranch,
  History,
  Plus,
} from "@beepky/ui/icons";
import {
  ArrowDownAZ,
  CalendarArrowDown,
  CalendarArrowUp,
  Check,
  ImageIcon,
  Pin,
  SlidersHorizontal,
  ListOrdered,
  Plug,
  Unplug,
  X,
} from "lucide-react";

const platform = import.meta.env.TAURI_ENV_PLATFORM ?? "darwin";
export const mac = platform === "darwin";
export const canShareDraft = platform !== "windows";
export type Location = { id: string; path: string; branch?: string };
export function rootName(root: Location) {
  if (root.branch) return root.path;
  if (root.path.endsWith("/Beepky") && inCloudStorage(root.path)) {
    const { provider, account } = driveDetails(root.path);
    return ["Beepky", provider, account].filter(Boolean).join(" · ");
  }
  return basename(root.path);
}
export type Target = { root: Location; path: string };
const bookOrders = {
  name: "Filename (A–Z)",
  title: "Title (A–Z)",
  newest: "Newest first",
  oldest: "Oldest first",
};
type BookOrder = keyof typeof bookOrders;
export type Bookmark = {
  id: string;
  path: string;
  page: string;
  order?: BookOrder;
};
export const fullPath = ({ root, path }: Target) => `${root.path}/${path}`;

// A loose file can use an existing desktop location, never grant access to its parent.
export function connectedFile(
  locations: Location[],
  file?: Target,
): Target | undefined {
  if (!file) return;
  const absolute = fullPath(file);
  const root =
    locations.find((item) => item.id === file.root.id) ??
    locations
      .filter((item) => absolute.startsWith(`${item.path}/`))
      .sort((a, b) => b.path.length - a.path.length)[0];
  if (root)
    return {
      root: { id: root.id, path: root.path },
      path: absolute.slice(root.path.length + 1),
    };
}

export function parentFolder(file: Target): Target {
  return { root: file.root, path: parent(file.path) };
}

const drivePath = "/Library/Mobile Documents/com~apple~CloudDocs";
export const basename = (path: string) =>
  path.endsWith(drivePath) ? "iCloud Drive" : path.split("/").at(-1)!;
export function driveDetails(path: string) {
  const mount = path.split("/Library/CloudStorage/")[1]?.split("/")[0];
  if (!mount) return { provider: "iCloud Drive", account: "" };
  const [, name, account = ""] = /^(GoogleDrive|OneDrive|Dropbox)(?:[- ](.*))?$/.exec(mount) ?? [];
  return { provider: name === "GoogleDrive" ? "Google Drive" : name ?? mount, account };
}
// macOS File Provider mounts Google Drive and other sync services here.
export const inCloudStorage = (path: string) =>
  path.endsWith(drivePath) ||
  path.includes(`${drivePath}/`) ||
  path.includes("/Library/CloudStorage/");
export const defaultWorkspace = {
  locations: [] as (Location & { icon?: string })[],
  pins: [] as Target[],
  recent: [] as (Target & { scrollTop?: number; savedAt?: number })[],
  openDocuments: [] as (Target & { bookPath?: string })[],
  activeDocument: "",
  books: [] as Bookmark[],
  sidebar: false,
  expanded: {} as Record<string, boolean>,
  sidebarWidth: 272,
  docs: false,
  hideEmpty: true,
  rememberedAgent: null as { name: string; bundleId: string } | null,
  ...defaultTheme,
  ...defaultWriting,
  locationStyles: {} as Record<string, Partial<Writing>>,
  locationViews: {} as Record<string, {
    at: number;
    branch?: string;
    head?: string;
    tip?: string;
    changes?: number;
  }>,
  pageStyles: {} as Record<string, Partial<Writing>>,
  writingFocus: "",
  captureShortcut: false,
  floatingShortcut: false,
  dailyLocation: "",
  cloudLocation: "",
  size: "Standard",
  width: "Standard",
  updates: "Check automatically",
  stream: "Stable",
};
export type Workspace = typeof defaultWorkspace;
type Update = (values: Partial<Workspace>) => void;

// Only rebind references to this exact folder, never loose-file grants beneath it.
function reconnectLocation(workspace: Workspace, root: Location) {
  const stale = new Set(
    workspace.locations
      .filter((item) => item.path === root.path && item.id !== root.id)
      .map((item) => item.id),
  );
  if (!stale.size) return;
  const rebind = <T extends Target>(item: T) =>
    stale.has(item.root.id) ? { ...item, root } : item;
  const first = workspace.locations.find((item) => item.path === root.path)!;
  return {
    locations: workspace.locations
      .filter((item) => item.path !== root.path || item === first)
      .map((item) => (item === first ? { ...item, ...root } : item)),
    expanded: Object.fromEntries(
      Object.entries(workspace.expanded).map(([key, open]) => {
        const id = key.split("/", 1)[0];
        return [
          stale.has(id)
            ? encodeURIComponent(root.id) + key.slice(id.length)
            : key,
          open,
        ];
      }),
    ),
    books: workspace.books.map((item) =>
      stale.has(item.id) ? { ...item, id: root.id } : item,
    ),
    pins: workspace.pins.map(rebind),
    recent: workspace.recent.map(rebind),
  };
}

export function withoutLocation(workspace: Workspace, id: string) {
  return {
    locations: workspace.locations.filter((item) => item.id !== id),
    locationViews: Object.fromEntries(
      Object.entries(workspace.locationViews).filter(([key]) => key !== id),
    ),
    dailyLocation:
      workspace.dailyLocation === id ? "" : workspace.dailyLocation,
    cloudLocation:
      workspace.cloudLocation === id ? "" : workspace.cloudLocation,
    expanded: Object.fromEntries(
      Object.entries(workspace.expanded).filter(
        ([key]) => !key.startsWith(`${encodeURIComponent(id)}/`),
      ),
    ),
    books: workspace.books.filter((item) => item.id !== id),
    pins: workspace.pins.filter((item) => item.root.id !== id),
    recent: workspace.recent.filter((item) => item.root.id !== id),
  };
}

// Below 760px Locations replaces the document. Opening it there is temporary,
// independent of whether the sidebar is pinned beside the document at full width.
export function useWorkspaceViewport() {
  const [[viewport, height], setViewport] = useState([
    window.innerWidth,
    window.innerHeight,
  ]);
  const [overlay, setOverlay] = useState(false);
  useEffect(() => {
    function resize() {
      setViewport([window.innerWidth, window.innerHeight]);
      if (window.innerWidth >= 760) setOverlay(false);
    }
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  return { viewport, height, overlay, setOverlay };
}

export function useWorkspace(
  pageKey = fullPath,
  defaults: Partial<Workspace> = {},
  persisted?: (workspace: Workspace) => Partial<Workspace>,
) {
  const [workspace, set] = useState<Workspace>(() => {
    try {
      const { icloudLocation, ...stored } = JSON.parse(
        localStorage.getItem("workspace") ?? "{}",
      );
      if (icloudLocation && !stored.cloudLocation)
        stored.cloudLocation = icloudLocation;
      return {
        ...defaultWorkspace,
        ...defaults,
        ...stored,
        openDocuments: Array.isArray(stored.openDocuments)
          ? stored.openDocuments.filter(
              (item: OpenTarget) =>
                typeof item?.root?.id === "string" &&
                typeof item.root.path === "string" &&
                typeof item.path === "string" &&
                (item.bookPath === undefined ||
                  typeof item.bookPath === "string"),
            )
          : [],
        sidebar: !!stored.sidebar,
      };
    } catch {
      return { ...defaultWorkspace, ...defaults };
    }
  });
  // Only legacy desktop folder entries used UUIDs. Loose files and mobile
  // providers retain their own handles even when the displayed paths overlap.
  const { locations } = workspace;
  useEffect(() => {
    if (pageKey !== fullPath) return;
    const paths = [
      ...new Set(
        locations
          .filter(({ id }) =>
            /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id),
          )
          .map(({ path }) => path),
      ),
    ];
    if (!paths.length) return;
    void invoke("restore_locations", { paths }).then(() => {
      set((current) => {
        const next = { ...current };
        for (const path of paths)
          Object.assign(next, reconnectLocation(next, { id: path, path }));
        return next;
      });
    }, console.error);
  }, [locations, pageKey]);
  useTheme(workspace);
  useEffect(() => {
    try {
      localStorage.setItem(
        "workspace",
        JSON.stringify(persisted ? persisted(workspace) : workspace),
      );
    } catch {
      window.alert(
        "Could not save workspace preferences. Check local storage or remove a location logo.",
      );
    }
  }, [workspace, persisted]);
  const update = useCallback<Update>((values) => {
    set((current) => ({ ...current, ...values }));
  }, []);
  const setExpanded = useCallback((key: string, open: boolean) => {
    set((current) =>
      current.expanded[key] === open
        ? current
        : { ...current, expanded: { ...current.expanded, [key]: open } },
    );
  }, []);
  // Store references only. The caller's file may also carry a draft and revision.
  const samePage = (a: Target, b: Target) => pageKey(a) === pageKey(b);
  function isPinned(target: Target) {
    return workspace.pins.some((item) => samePage(item, target));
  }
  function togglePin({ root, path }: Target) {
    const target = { root, path };
    update({
      pins: isPinned(target)
        ? workspace.pins.filter((item) => !samePage(item, target))
        : [target, ...workspace.pins],
    });
  }
  const remember = useCallback(
    ({ root, path }: Target, savedAt?: number) => {
      set((current) => {
        const { recent } = current;
        if (!savedAt && recent[0]?.root.id === root.id && recent[0].path === path)
          return current;
        const target = { root, path };
        const key = pageKey(target);
        const previous = recent.find((item) => pageKey(item) === key);
        return {
          ...current,
          recent: [
            {
              ...target,
              scrollTop: previous?.scrollTop,
              savedAt: savedAt ?? previous?.savedAt,
            },
            ...recent.filter((item) => pageKey(item) !== key),
          ].slice(0, 10),
        };
      });
    },
    [pageKey],
  );
  return {
    workspace,
    update,
    remember,
    moved(source: Target, target: Target) {
      const before = pageKey(source);
      const after = pageKey(target);
      set((current) => {
        function rebind<T extends Target>(items: T[]) {
          if (!items.some((item) => pageKey(item) === before)) return items;
          return items
            .filter((item) => pageKey(item) !== after)
            .map((item) =>
              pageKey(item) === before ? { ...item, ...target } : item,
            );
        }
        const pageStyles = { ...current.pageStyles };
        if (pageStyles[before]) {
          pageStyles[after] = pageStyles[before];
          delete pageStyles[before];
        }
        const books = current.books.map((book) => {
          if (book.id !== source.root.id || book.page !== source.path)
            return book;
          const inside = !book.path || target.path.startsWith(`${book.path}/`);
          return { ...book, page: inside ? target.path : "" };
        });
        return {
          ...current,
          pins: rebind(current.pins),
          recent: rebind(current.recent),
          books,
          pageStyles,
        };
      });
    },
    readingPosition(file: Target) {
      const key = pageKey(file);
      return {
        key,
        top:
          workspace.recent.find((item) => pageKey(item) === key)?.scrollTop ??
          0,
        save(scrollTop: number) {
          set((current) => ({
            ...current,
            recent: current.recent.map((item) =>
              pageKey(item) === key ? { ...item, scrollTop } : item,
            ),
          }));
        },
      };
    },
    isPinned,
    togglePin,
    disclosure: { expanded: workspace.expanded, setExpanded },
  };
}

export function writingStyle(
  workspace: Workspace,
  locationPath?: string,
  documentPath?: string,
): Writing {
  const { typeface, spacing, accent, blueprint } = {
    ...workspace,
    ...(locationPath && workspace.locationStyles[locationPath]),
    ...(documentPath && workspace.pageStyles[documentPath]),
  };
  return {
    typeface: writingTypeface(typeface),
    spacing,
    accent,
    blueprint: !!blueprint,
  };
}

export function WritingSettings({
  workspace,
  update,
  locationPath,
  documentPath,
  locationOnly = false,
}: {
  workspace: Workspace;
  update: Update;
  locationPath?: string;
  documentPath?: string;
  locationOnly?: boolean;
}) {
  const [scope, setScope] = useState(
    documentPath && workspace.pageStyles[documentPath]
      ? "document"
      : locationOnly || (locationPath && workspace.locationStyles[locationPath])
        ? "location"
        : "app",
  );
  const folder = scope !== "app" ? locationPath : undefined;
  const file = scope === "document" ? documentPath : undefined;
  const path = file || folder;
  const key = file ? "pageStyles" : "locationStyles";
  const parent =
    file && folder && workspace.locationStyles[folder]
      ? "location settings"
      : "app defaults";

  function change(patch?: Partial<Writing>) {
    if (!path) {
      if (patch) update(patch);
      return;
    }
    // Store only edited fields so the rest keep following the parent.
    const styles = { ...workspace[key] };
    if (patch) styles[path] = { ...styles[path], ...patch };
    else delete styles[path];
    update({ [key]: styles });
  }
  return (
    <>
      {!locationOnly && (locationPath || documentPath) && (
        <SelectField
          label="Edit for"
          value={scope}
          options={{
            app: "App defaults",
            ...(locationPath && { location: "This location" }),
            ...(documentPath && { document: "This document" }),
          }}
          onChange={setScope}
        />
      )}
      {path && (
        <div className="md-style-source">
          {workspace[key][path] ? (
            <button type="button" onClick={() => change()}>
              Use {parent}
            </button>
          ) : (
            <span>Using {parent}</span>
          )}
        </div>
      )}
      <WritingOptions
        value={writingStyle(workspace, folder, file)}
        change={change}
      />
    </>
  );
}

function SavedStickies() {
  const notes = useNotes();
  const [error, fail] = useState("");
  if (!notes.length) return null;
  return (
    <>
      <SelectField
        label="Open saved sticky"
        value=""
        disabledValue=""
        options={{
          "": "Choose…",
          ...Object.fromEntries(
            notes.map((note) => [
              note.id,
              `${note.scope} · ${note.text.trim().slice(0, 60) || new Date(note.created).toLocaleString()}`,
            ]),
          ),
        }}
        onChange={(id) => {
          fail("");
          void invoke("open_note", { id }).catch((e) => fail(String(e)));
        }}
      />
      {error && <p role="alert">{error}</p>}
    </>
  );
}

export function Settings({
  section = "Editor",
  onSection,
  chooseAgent,
  documentPath,
  locationPath,
  icon,
  version,
  updater,
  writingEnabled = !!updater,
  installLocked,
  install,
  workspace,
  update,
  close,
}: {
  section?: "Editor" | "System";
  onSection?: (section: "Editor" | "System") => void;
  chooseAgent?: () => void;
  documentPath?: string;
  locationPath?: string;
  icon: string;
  version?: string;
  updater?: ReturnType<typeof useUpdater>;
  writingEnabled?: boolean;
  installLocked?: boolean;
  install?: () => void;
  workspace: Workspace;
  update: Update;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const finder = mac && !!updater;
  const [isDefault, setIsDefault] = useState<boolean>();
  const [defaultError, setDefaultError] = useState("");
  async function markdownDefault(set: boolean) {
    setDefaultError("");
    setIsDefault(undefined);
    try {
      setIsDefault(await invoke<boolean>("markdown_default", { set }));
    } catch (error) {
      setDefaultError(String(error));
      if (set) setIsDefault(false);
    }
  }
  useEffect(() => {
    dialog.current?.showModal();
    if (finder) void markdownDefault(false);
  }, [finder]);
  function select(
    key:
      | "light"
      | "dark"
      | "size"
      | "width"
      | "updates"
      | "stream"
      | "floatingColor",
    label: string,
    options: string[],
  ) {
    return (
      <SelectField
        label={label}
        disabled={(key === "updates" || key === "stream") && updater?.busy}
        value={workspace[key]}
        onChange={(value) => update({ [key]: value })}
        options={Object.fromEntries(
          options.map((option) => [
            option,
            option.charAt(0).toUpperCase() +
              option.slice(1).replaceAll("-", " "),
          ]),
        )}
      />
    );
  }
  return (
    <dialog
      ref={dialog}
      onClose={close}
      className="md-settings md-preferences"
      aria-labelledby="md-settings-title"
    >
      <header>
        <h2 id="md-settings-title" className="md-brand">
          <img src={icon} width="28" height="28" alt="" />
          Settings
        </h2>
        {onSection && (
          <div
            className="md-segments"
            role="group"
            aria-label="Settings section"
          >
            {(["Editor", "System"] as const).map((name) => (
              <button
                key={name}
                aria-pressed={section === name}
                onClick={() => onSection(name)}
              >
                {name}
              </button>
            ))}
          </div>
        )}
        <button
          aria-label="Close settings"
          title="Close settings"
          onClick={() => dialog.current?.close()}
        >
          <X />
        </button>
      </header>
      <div key={section} className="md-preference-body">
        {section === "System" && version && updater && (
          <div>
            <h3>Updates</h3>
            <div className="md-options">
              <div className="md-default-app">
                <span>Beepky {version}</span>
                {updater.ready ? (
                  <button
                    disabled={updater.busy || installLocked}
                    onClick={install}
                  >
                    Install and restart
                  </button>
                ) : updater.offer ? (
                  <button
                    disabled={updater.busy}
                    onClick={() => updater.perform("download")}
                  >
                    Download update
                  </button>
                ) : (
                  <button
                    disabled={!updater.enabled || updater.busy}
                    onClick={() => updater.perform("check")}
                  >
                    Check for updates
                  </button>
                )}
              </div>
              <p role="status">
                {!updater.enabled
                  ? "Open the installed app to check for updates."
                  : updater.status}
              </p>
              {updater.ready && installLocked && (
                <p>
                  Finish reviewing proposals and save your changes before
                  restarting.
                </p>
              )}
              {select("updates", "App updates", [
                "Manual",
                "Check automatically",
                "Download automatically",
              ])}
              {!updater.preview &&
                select("stream", "Release stream", [
                  "Stable",
                  "Production preview",
                ])}
              {workspace.updates !== "Manual" && (
                <p>Checks at launch and hourly. You choose when to install.</p>
              )}
              {!updater.preview &&
                workspace.stream === "Production preview" && (
                  <p>
                    Includes builds before public release. Switching back to
                    Stable won’t downgrade Beepky.
                  </p>
                )}
            </div>
          </div>
        )}
        {section === "Editor" && (
          <>
            <div>
              <h3>App theme</h3>
              <div className="md-schemes" role="group" aria-label="Mode">
                {["Auto", "Light", "Dark"].map((scheme) => (
                  <button
                    key={scheme}
                    aria-pressed={workspace.scheme === scheme}
                    onClick={() => update({ scheme })}
                  >
                    <span aria-hidden="true">
                      {scheme !== "Dark" && (
                        <i className={`theme-${workspace.light}`} />
                      )}
                      {scheme !== "Light" && (
                        <i className={`theme-${workspace.dark}`} />
                      )}
                    </span>
                    {scheme}
                  </button>
                ))}
              </div>
              <div className="md-options">
                {select("light", "Light palette", [
                  "light",
                  "sepia",
                  "catppuccin-latte",
                ])}
                {select("dark", "Dark palette", [
                  "dark",
                  "dimmed",
                  "nord",
                  "dracula",
                  "tokyo-night",
                  "catppuccin-mocha",
                ])}
              </div>
              <h3>Page layout</h3>
              <div className="md-options">
                {select("size", "Text size", ["Small", "Standard", "Large"])}
                {select("width", "Page width", ["Narrow", "Standard", "Wide"])}
                {writingEnabled && (
                  <SelectField
                    label="Writing focus"
                    value={workspace.writingFocus}
                    options={{
                      "": "Off",
                      "Dim others": "Dim others",
                      "Hide previous": "Hide previous",
                    }}
                    onChange={(writingFocus) => update({ writingFocus })}
                  />
                )}
              </div>
            </div>
            {writingEnabled && (
              <div>
                <h3>Writing space</h3>
                <div className="md-options">
                  <WritingSettings
                    workspace={workspace}
                    update={update}
                    documentPath={documentPath}
                    locationPath={documentPath ? locationPath : undefined}
                  />
                </div>
              </div>
            )}
          </>
        )}
        {section === "System" && (
          <div>
            {chooseAgent && (
              <>
                <h3>Ask agent</h3>
                <div className="md-options">
                  <div className="md-default-app">
                    <span>{workspace.rememberedAgent?.name ?? "Ask every time"}</span>
                    <button aria-haspopup="dialog" onClick={chooseAgent}>
                      Change chat app…
                    </button>
                  </div>
                </div>
              </>
            )}
            <h3>Stickies & daily files</h3>
            <div className="md-options">
              <SavedStickies />
              {select("floatingColor", "Floating note color", [
                "App theme",
                "Yellow",
              ])}
              <label>
                New floating note from any app ({mac ? "⌥⌘N" : "Ctrl+Alt+N"})
                <input
                  type="checkbox"
                  checked={workspace.floatingShortcut}
                  onChange={(event) =>
                    update({ floatingShortcut: event.target.checked })
                  }
                />
              </label>
              <label>
                Quick capture ({mac ? "⌘⌥⇧N" : "Ctrl+Alt+Shift+N"})
                <input
                  type="checkbox"
                  checked={workspace.captureShortcut}
                  onChange={(event) =>
                    update({ captureShortcut: event.target.checked })
                  }
                />
              </label>
              {workspace.locations.length > 0 && (
                <SelectField
                  label="Daily file at launch"
                  value={workspace.dailyLocation}
                  options={{
                    "": "Off",
                    ...Object.fromEntries(
                      workspace.locations.map((root) => [root.id, root.path]),
                    ),
                  }}
                  onChange={(dailyLocation) => update({ dailyLocation })}
                />
              )}
            </div>
            {finder && (
              <>
                <h3>Finder</h3>
                <div className="md-options">
                  <div className="md-default-app" aria-live="polite">
                    Markdown files (.md)
                    <button
                      disabled={isDefault !== false}
                      onClick={() => markdownDefault(true)}
                    >
                      {isDefault ? "Default app" : "Set as default"}
                    </button>
                  </div>
                  {defaultError && <p role="alert">{defaultError}</p>}
                  <p>
                    Press Space to preview Markdown. To choose Beepky, open
                    Quick Look extensions in System Settings.
                  </p>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </dialog>
  );
}

export function locationIcon(
  root: Workspace["locations"][number],
  books: Bookmark[],
  book?: Target,
) {
  if (!root.icon) {
    if (
      (book?.root.id === root.id && !book.path) ||
      books.some((b) => b.id === root.id && !b.path)
    )
      return <BookExpanded className="md-book-icon" />;
    if (root.branch) return <GitBranch />;
    if (inCloudStorage(root.path))
      return <DriveLogo provider={driveDetails(root.path).provider} />;
  }
  return root.icon ? <PageIcon icon={root.icon} /> : <LocationIcon />;
}

export function withLocationIcon(workspace: Workspace, id: string, icon?: string) {
  return workspace.locations.map((item) =>
    item.id === id ? { ...item, icon } : item,
  );
}

export function Breadcrumbs({
  target,
  icon,
  reveal,
  children,
}: {
  target: Target;
  children?: ReactNode;
  icon: ReactNode;
  reveal: (folder: Target) => void;
}) {
  const { root, path } = target;
  const folders = path.split("/").slice(0, -1);
  const trail = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = trail.current!;
    const end = () => {
      element.scrollLeft = element.scrollWidth;
    };
    end();
    if (typeof ResizeObserver === "undefined") return;
    const resize = new ResizeObserver(end);
    resize.observe(element);
    resize.observe(element.lastElementChild!);
    return () => resize.disconnect();
  }, [path, root.path]);
  return (
    <div
      ref={trail}
      className="md-path"
      role="group"
      aria-label="Document path"
      data-tauri-drag-region
    >
      {[basename(root.path), ...folders].map((label, index) => {
        const folder = folders.slice(0, index).join("/");
        return (
          <span key={folder}>
            <button
              title={folder ? `${root.path}/${folder}` : root.path}
              onClick={() => reveal({ root, path: folder })}
            >
              {index === 0 && icon}
              <span>{label}</span>
            </button>
          </span>
        );
      })}
      {children ?? (
        <strong aria-current="page" title={fullPath(target)}>
          {basename(path)}
        </strong>
      )}
    </div>
  );
}

const landingPage = /^(readme|index)\.(md|markdown|mdx)$/i;
const pageLabel = (name: string) =>
  name
    .replace(/\.(md|markdown|mdx)$/i, "")
    .replace(/^\d+[-_ ]+(?=\D)/, "")
    .replace(/[-_]+/g, " ");

export function relativePath(document: string, path: string) {
  if (/^(?:[a-z][a-z\d+.-]*:|\/)/i.test(path) || path.includes("\\"))
    throw Error("Expected a relative path.");
  const parts = document.split("/").slice(0, -1);
  for (const part of path.split("/")) {
    if (!part || part === ".") continue;
    if (part !== "..") parts.push(part);
    else if (!parts.pop())
      throw Error("This link points outside the current location.");
  }
  return parts.join("/");
}

export function documentLink(href: string, document?: string) {
  const [relative, fragment] = href.split("#");
  const anchor = fragment && decodeURIComponent(fragment);
  if (!relative && anchor) return { anchor };
  const path = decodeURIComponent(relative.split("?")[0]);
  if (
    /^(?:[a-z][a-z\d+.-]*:|\/)/i.test(path) ||
    !/\.(md|markdown|mdx|csv)$/i.test(path)
  )
    throw Error(
      "Only relative Markdown, MDX, CSV and heading links can be opened here.",
    );
  if (!document)
    throw Error(
      "Add this document’s folder as a location to follow links to other files.",
    );
  return { anchor, path, target: relativePath(document, path) };
}

export function documentLabel(path: string, title?: string | null) {
  return isCsv(path) ? basename(path) : title || pageLabel(basename(path));
}

export type PagePreview = {
  title: string | null;
  date?: string | null;
  modified?: number;
};
export type Listing = {
  more?: () => Promise<Listing>;
  entries: {
    path: string;
    directory: boolean;
    title?: string;
    date?: string;
    modified?: number;
    compactPath?: string;
    snippet?: string | null;
  }[];
  truncated: boolean;
};
export type OpenTarget = Target & {
  listing?: Listing;
  bookPath?: string;
  find?: string;
};

// A location watch fires for any sibling edit, not just listing changes.
function reuseListing(previous: Listing | undefined, next: Listing) {
  if (
    previous &&
    previous.truncated === next.truncated &&
    previous.more === next.more &&
    previous.entries.length === next.entries.length &&
    previous.entries.every((entry, i) => {
      const other = next.entries[i];
      return (
        entry.path === other.path &&
        entry.directory === other.directory &&
        entry.compactPath === other.compactPath &&
        entry.title === other.title &&
        entry.date === other.date &&
        entry.modified === other.modified &&
        entry.snippet === other.snippet
      );
    })
  )
    return previous;
  return next;
}

// Keep the full listing for book discovery, search and real file paths.
function folderReadme(listing: Listing) {
  for (const name of ["readme.md", "readme.markdown", "readme.mdx"]) {
    const page = listing.entries.find(
      (entry) =>
        !entry.directory && basename(entry.path).toLowerCase() === name,
    );
    if (page) return page.path;
  }
}

function publicationTime(value?: string) {
  if (!value) return;
  if (/^\d{10}(?:\d{3})?$/.test(value))
    return Number(value) * (value.length === 10 ? 1000 : 1);
  if (!/^\d{4}-\d{2}-\d{2}(?:[T ]|$)/.test(value)) return;
  const time = Date.parse(value.replace(" ", "T"));
  if (Number.isFinite(time)) return time;
}

export function orderedEntries(
  listing: Listing,
  docs: boolean,
  sort: BookOrder = "name",
) {
  type Entry = Listing["entries"][number];
  const dated = sort === "newest" || sort === "oldest";
  const times = new Map<Entry, number>();
  if (dated) {
    for (const entry of listing.entries) {
      if (entry.directory) continue;
      const time =
        publicationTime(entry.date) ??
        publicationTime(
          basename(entry.path).match(/^\d{4}-\d{2}-\d{2}(?!\d)/)?.[0],
        );
      if (time !== undefined) times.set(entry, time);
    }
  }
  function priority(entry: Entry) {
    if (!docs) return Number(!entry.directory);
    if (!entry.directory && landingPage.test(basename(entry.path))) return 0;
    if (!dated || times.has(entry)) return 1;
    return entry.modified !== undefined && !entry.directory ? 2 : 3;
  }
  const order = new Intl.Collator(undefined, { numeric: true });
  const entries = [...listing.entries];
  if (entries.some((entry) => entry.compactPath)) {
    // Keep distinct branches addressable when several end in e.g. "docs".
    const names = new Set(
      entries
        .filter((entry) => entry.directory)
        .map((entry) => basename(entry.path)),
    );
    for (const [i, entry] of entries.entries()) {
      if (!entry.compactPath) continue;
      const name = basename(entry.compactPath);
      if (name !== basename(entry.path) && names.has(name))
        entries[i] = { ...entry, compactPath: undefined };
      else names.add(name);
    }
  }
  const sortName = (entry: Listing["entries"][number]) =>
    entry.directory || docs
      ? basename(entry.compactPath ?? entry.path)
      : entry.path;
  function compare(a: Entry, b: Entry) {
    if (sort === "title")
      return order.compare(
        documentLabel(sortName(a), a.title),
        documentLabel(sortName(b), b.title),
      );
    if (!dated) return 0;
    const diff =
      (times.get(a) ?? a.modified ?? 0) - (times.get(b) ?? b.modified ?? 0);
    return sort === "newest" ? -diff : diff;
  }
  return entries.sort(
    (a, b) =>
      priority(a) - priority(b) ||
      compare(a, b) ||
      order.compare(sortName(a), sortName(b)),
  );
}

// Lazy providers only need offscreen previews when the chosen sort depends on them.
async function bookPreviews(
  source: LibrarySource,
  id: string,
  listing: Listing,
  signal?: AbortSignal,
) {
  const load = source.preview;
  if (!load) return listing;
  const entries = [...listing.entries];
  for (let i = 0; i < entries.length; i += 6) {
    if (signal?.aborted) return listing;
    await Promise.all(
      entries.slice(i, i + 6).map(async (entry, j) => {
        if (entry.directory || isCsv(entry.path)) return;
        const preview = await load(id, entry.path).catch(() => undefined);
        if (preview)
          entries[i + j] = {
            ...entry,
            title: preview.title ?? undefined,
            date: preview.date ?? undefined,
            modified: preview.modified ?? entry.modified,
          };
      }),
    );
  }
  return { ...listing, entries };
}

const parent = (path: string) =>
  path.slice(0, Math.max(0, path.lastIndexOf("/")));

export type LibrarySource = {
  pageIcon?: (id: string, path: string) => Promise<string | undefined>;
  search: (options: {
    id: string;
    query: string;
    files: boolean;
    titles?: boolean;
    wikiFrom?: string;
    signal?: AbortSignal;
  }) => Promise<Listing>;
  image: (id: string, path: string) => Promise<ArrayBuffer>;
  images: (id: string, path: string) => Promise<Listing>;
  list: (
    id: string,
    path: string,
    titles: boolean,
    hideEmpty: boolean,
  ) => Promise<Listing>;
  title: (id: string, path: string) => Promise<string | null>;
  author?: (id: string, path: string) => Promise<Commit | undefined>;
  key: (target: Target) => string;
  expandRoots: boolean;
  lazyTitles?: boolean;
  preview?: (id: string, path: string) => Promise<PagePreview>;
};

export const desktopLibrary: LibrarySource = {
  key: fullPath,
  async pageIcon(id, path) {
    const prefix = await invoke<string | null>("file_icon_header", {
      id,
      path,
    });
    return prefix ? readPageIcon(prefix) : undefined;
  },
  image: (id, path) => invoke<ArrayBuffer>("read_image", { id, path }),
  search: ({ id, query, files, titles, wikiFrom }) =>
    files
      ? invoke<Listing>("find_files", {
          id,
          query,
          ...(titles !== undefined && { titles }),
          ...(wikiFrom && { wikiFrom }),
        })
      : invoke<Listing>("folder_files", {
          id,
          path: "",
          query,
          read: false,
          titles,
          hideEmpty: false,
        }),
  expandRoots: true,
  images: (id, path) => invoke<Listing>("folder_images", { id, path }),
  list: (id, path, titles, hideEmpty) =>
    invoke<Listing>("folder_files", {
      id,
      path,
      read: false,
      query: "",
      titles,
      hideEmpty,
    }),
  title: (id, path) => invoke<string | null>("file_title", { id, path }),
};

export function useFileImages(file?: Target, source = desktopLibrary) {
  const id = file?.root.id;
  const documentPath = file?.path;
  return useMemo(() => {
    if (!id || !documentPath) return;
    return async (src: string) => {
      const path = relativePath(
        documentPath,
        decodeURIComponent(src.split(/[?#]/)[0]),
      );
      const ext = path.split(".").pop()!.toLowerCase();
      const type =
        ext === "svg"
          ? "image/svg+xml"
          : `image/${ext === "jpg" ? "jpeg" : ext}`;
      return new Blob([await source.image(id, path)], { type });
    };
  }, [id, documentPath, source]);
}

export async function resolveLink(
  href: string,
  wiki: string | undefined,
  file?: Target,
  source = desktopLibrary,
) {
  const { anchor, path, target } = documentLink(href, file?.path);
  if (!file || !path || !target) return { anchor };
  let resolved = target;
  if (wiki && !path.includes("/") && target !== file.path) {
    const page = wiki.slice(2, -2).split(/[|#]/)[0].trim();
    const { entries, truncated } = await source.search({
      id: file.root.id,
      files: true,
      query: page,
      wikiFrom: file.path,
    });
    if (truncated || entries.length > 1) return { anchor, wiki: page };
    if (!entries.length)
      throw Error(`Couldn’t find “${page}” in ${rootName(file.root)}.`);
    resolved = entries[0].path;
  }
  return { anchor, target: { root: file.root, path: resolved } };
}

export function linkedPage(target: Target, book?: Target): OpenTarget {
  return {
    ...target,
    bookPath:
      book &&
      book.root.id === target.root.id &&
      (!book.path || target.path.startsWith(`${book.path}/`))
        ? book.path
        : undefined,
  };
}

export function useBook(
  file: OpenTarget | undefined,
  { docs, hideEmpty, books }: Workspace,
  revision: number,
  update: Update,
  source = desktopLibrary,
) {
  const id = file?.root.id;
  const [directory, setDirectory] = useState<{
    id: string;
    path: string;
    revision: number;
    titles: boolean;
    hideEmpty: boolean;
    listing: Listing;
  }>();
  const page = file?.path;
  const path =
    file?.bookPath ??
    books.find((b) => b.id === id && b.page === page)?.path ??
    parent(page ?? "");
  const saved = books.find((b) => b.id === id && b.path === path);
  const cached =
    directory?.id === id && directory?.path === path ? directory : undefined;
  // Four direct pages discover a book. A known book stays a book as files move.
  const qualifies = useMemo(
    () =>
      !!saved ||
      (cached?.listing.entries.filter(
        (entry) => !entry.directory && !isCsv(entry.path),
      ).length ?? 0) >= 4,
    [cached, saved],
  );
  useEffect(() => {
    if (!id || !page || !qualifies || saved?.page === page) return;
    update({
      books: [
        { ...saved, id, path, page },
        ...books.filter((b) => b !== saved),
      ],
    });
  }, [books, id, page, path, qualifies, saved, update]);
  const fresh =
    cached?.revision === revision &&
    (!qualifies || (cached.titles && cached.hideEmpty === hideEmpty));
  // Pins, Finder and Markdown links can bypass the tree. Never enumerate a loose file's parent.
  useEffect(() => {
    if (!id || fresh) return;
    let active = true;
    source
      .list(id, path, true, hideEmpty)
      .then((result) => {
        if (active)
          setDirectory((old) => ({
            id,
            path,
            revision,
            titles: true,
            hideEmpty,
            listing: reuseListing(old?.listing, result),
          }));
      })
      .catch(() => {
        /* An unavailable directory must not prevent reading the open document. */
      });
    return () => {
      active = false;
    };
  }, [id, path, revision, fresh, hideEmpty, source]);
  return {
    book:
      file && cached && qualifies
        ? {
            root: file.root,
            path,
            listing: cached.listing,
            order: saved?.order ?? "name",
            setOrder(order: BookOrder) {
              update({
                books: books.map((b) => (b === saved ? { ...b, order } : b)),
              });
            },
            current: source.key(file),
            source,
            hideEmpty,
            revision,
          }
        : undefined,
    async resumeBook(
      root: Location,
      { path, page, order = "name" }: Bookmark,
    ): Promise<OpenTarget> {
      const listing = await source.list(root.id, path, true, hideEmpty);
      const readme = folderReadme(listing);
      if (readme) return { root, path: readme, bookPath: path, listing };
      // A subsection's page belongs to its own listing, not the book's direct pages.
      const folder = parent(page);
      const inSection = listing.entries.some(
        (entry) => entry.directory && page.startsWith(`${entry.path}/`),
      );
      const pages =
        folder !== path && inSection
          ? await source.list(root.id, folder, true, hideEmpty)
          : listing;
      const available = pages.entries.some(
        (entry) => !entry.directory && entry.path === page,
      );
      const target =
        available || (pages.truncated && page)
          ? page
          : orderedEntries(
              order === "name"
                ? listing
                : await bookPreviews(source, root.id, listing),
              true,
              order,
            ).find((entry) => !entry.directory)?.path;
      if (!target)
        throw Error("No pages found. Expand the folder to choose a file.");
      return { root, path: target, bookPath: path, listing };
    },
    rememberListing(target: OpenTarget) {
      if (target.listing)
        setDirectory({
          id: target.root.id,
          path: target.bookPath ?? parent(target.path),
          revision,
          titles: target.bookPath !== undefined || docs,
          hideEmpty,
          listing: target.listing,
        });
    },
  };
}

export function PageNavigation({
  book,
  unsaved,
  currentIcon,
  open,
  team,
  history,
  disclosure,
}: {
  disclosure: Navigation["disclosure"];
  unsaved?: Navigation["unsaved"];
  team?: TeamTree;
  history?: Navigation["history"];
  book: NonNullable<ReturnType<typeof useBook>["book"]>;
  currentIcon?: string;
  open: (target: OpenTarget) => void;
}) {
  const { root, path, current, revision, listing, source, order } = book;
  const SortIcon =
    {
      name: ListOrdered,
      title: ArrowDownAZ,
      newest: CalendarArrowDown,
      oldest: CalendarArrowUp,
    }[order] ?? ListOrdered;
  const readme = useMemo(() => folderReadme(listing), [listing]);
  const home = readme && fullPath({ root, path: readme });
  const label = pageLabel(path ? basename(path) : rootName(root));
  const key = `${encodeURIComponent(root.id)}/book-navigation`;
  const collapsed = disclosure.expanded[key] === false;
  const toggleLabel = collapsed
    ? "Expand book navigation"
    : "Collapse book navigation";
  const [expanded, setExpanded] = useState(false);
  function select(page: string) {
    setExpanded(false);
    open({ root, path: page, bookPath: path });
  }
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!expanded) return;
    container.current
      ?.querySelector('[aria-current="page"]')
      ?.scrollIntoView?.({ block: "nearest" });
    const outside = (event: PointerEvent) => {
      if (!container.current?.contains(event.target as Node))
        setExpanded(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [expanded]);
  return (
    <div
      className="md-docs"
      ref={container}
      data-collapsed={collapsed || undefined}
      data-expanded={expanded}
      onBlur={(event) => {
        if (
          event.relatedTarget &&
          !event.currentTarget.contains(event.relatedTarget)
        )
          setExpanded(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && expanded) {
          setExpanded(false);
          container.current?.querySelector("button")?.focus();
        }
      }}
    >
      <button
        aria-label="Folder pages"
        title="Folder pages"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        {expanded ? <BookExpanded /> : <Book />}
      </button>
      <button
        className="md-book-toggle"
        aria-label={toggleLabel}
        title={toggleLabel}
        aria-expanded={!collapsed}
        onClick={() => disclosure.setExpanded(key, collapsed)}
      >
        {collapsed ? <Book /> : <BookExpanded />}
      </button>
      <nav aria-label="Documentation">
        <div className="md-book-heading">
          <h2>
            {readme ? (
              <button
                data-nav-item=""
                title={home}
                aria-description={
                  home && unsaved?.has(home) ? "Unsaved changes" : undefined
                }
                aria-current={
                  current === source.key({ root, path: readme })
                    ? "page"
                    : undefined
                }
                onClick={() => select(readme)}
              >
                {label}
              </button>
            ) : (
              label
            )}
          </h2>
          <label
            className="md-book-sort"
            title={`Sort book pages · ${bookOrders[order]}`}
          >
            <SortIcon />
            <select
              aria-label="Sort book pages"
              value={order}
              onChange={(event) =>
                book.setOrder(event.target.value as BookOrder)
              }
            >
              {Object.entries(bookOrders).map(([key, text]) => (
                <option key={key} value={key}>
                  {text}
                </option>
              ))}
            </select>
          </label>
        </div>
        <Directory
          root={root}
          readme={readme}
          listing={listing}
          nav={{
            disclosure,
            current,
            unsaved,
            currentIcon,
            source,
            revision,
            docs: true,
            order,
            hideEmpty: book.hideEmpty,
            team,
            history,
            open: ({ path: page }) => select(page),
          }}
        />
      </nav>
    </div>
  );
}

type Navigation = {
  source?: LibrarySource;
  mobileRoot?: (id: string) => { name: string; account?: string } | undefined;
  browse?: (folder: Target) => void;
  createIn?: (folder: Target) => void;
  selectFolder?: (folder: Target) => void;
  selectedFolder?: Target;
  disclosure: ReturnType<typeof useWorkspace>["disclosure"];
  clearReveal?: () => void;
  reconnect?: (root: Location) => void;
  team?: TeamTree;
  history?: (target: Target) => void;
  toggleChanges?: () => void;
  current?: string;
  unsaved?: ReadonlySet<string>;
  currentIcon?: string;
  reveal?: Target;
  book?: Target;
  books?: Bookmark[];
  order?: BookOrder;
  resume?: (root: Location, bookmark: Bookmark) => void;
  docs: boolean;
  hideEmpty: boolean;
  open: (target: OpenTarget) => void;
  drag?: (event: React.PointerEvent<HTMLElement>, file: Target) => void;
  revision: number;
};

// Watches invalidate visible metadata, not every button and Git badge.
const DirectoryRevision = createContext(0);

export function FileIcon({
  file,
  nav,
  children,
}: {
  file: Target;
  nav: Pick<Navigation, "source" | "current" | "currentIcon"> & {
    revision?: number;
  };
  children?: ReactNode;
}) {
  const revision = useContext(DirectoryRevision);
  const source = nav.source ?? desktopLibrary;
  const active = source.key(file) === nav.current;
  const {
    root: { id },
    path,
  } = file;
  const csv = isCsv(path);
  const marker = useRef<HTMLElement>(null);
  const [stored, setStored] = useState<string>();
  useEffect(() => {
    const load = source.pageIcon;
    if (!load || csv || active) return;
    let cancelled = false;
    const observer = whenVisible(marker.current?.parentElement ?? null, () => {
      void load(id, path)
        .catch(() => undefined)
        .then((icon) => {
          if (!cancelled) setStored(icon);
        });
    });
    return () => {
      cancelled = true;
      observer?.disconnect();
    };
  }, [source, id, path, active, csv, nav.revision ?? revision]);
  const icon = active ? nav.currentIcon : stored;
  return (
    <>
      <i ref={marker} hidden />
      {icon ? <PageIcon icon={icon} /> : (children ?? (csv ? <Table /> : <Note />))}
    </>
  );
}

const FileRow = memo(function FileRow({
  root,
  path,
  title,
  docs,
  source,
  current,
  currentIcon,
  tree,
  active,
  dirty,
  actions,
}: Target &
  Pick<Navigation, "docs" | "current" | "currentIcon"> & {
    title?: string;
    source: LibrarySource;
    tree?: TeamTree;
    active?: React.Ref<HTMLButtonElement>;
    dirty?: boolean;
    actions: React.RefObject<{ nav: Navigation; listing: Listing }>;
  }) {
  const target = { root, path };
  const csv = isCsv(path);
  return (
    <button
      data-nav-item=""
      ref={active}
      aria-current={active ? "page" : undefined}
      aria-description={dirty ? "Unsaved changes" : undefined}
      title={fullPath(target)}
      onPointerDown={(event) => actions.current.nav.drag?.(event, target)}
      onClick={() =>
        actions.current.nav.open({
          ...target,
          listing: actions.current.listing,
        })
      }
    >
      <FileIcon file={target} nav={{ source, current, currentIcon }} />
      <span title={docs ? title : undefined}>
        {docs && source.lazyTitles && !title && !csv ? (
          <SavedPageTitle file={target} source={source} />
        ) : docs ? (
          documentLabel(path, title)
        ) : (
          basename(path)
        )}
      </span>
      {tree && <FileBadge tree={tree} path={path} />}
      {root.branch && source.author && (
        <PageAuthor id={root.id} path={path} load={source.author} />
      )}
    </button>
  );
});

function Directory({
  root: location,
  nav,
  listing,
  readme,
  depth = 0,
}: {
  depth?: number;
  root: Location;
  nav: Navigation;
  listing: Listing;
  readme?: string;
}) {
  const { id, path, branch } = location;
  const root = useMemo(() => ({ id, path, branch }), [id, path, branch]);
  const { docs, source = desktopLibrary } = nav;
  // Rows need the latest draft guards when clicked, not a render per keystroke.
  const actions = useRef({ nav, listing });
  useLayoutEffect(() => {
    actions.current = { nav, listing };
  }, [nav, listing]);
  const tree = nav.team?.id === root.id ? nav.team : undefined;
  const [previews, setPreviews] = useState<{
    listing: Listing;
    result: Listing;
  }>();
  const loadPreviews = source.preview && nav.order && nav.order !== "name";
  useEffect(() => {
    if (!loadPreviews) return;
    const controller = new AbortController();
    void bookPreviews(source, id, listing, controller.signal).then((result) => {
      if (!controller.signal.aborted) setPreviews({ listing, result });
    });
    return () => controller.abort();
  }, [source, id, listing, loadPreviews]);
  const pages = previews?.listing === listing ? previews.result : listing;
  const ordered = useMemo(
    () => orderedEntries(pages, docs, nav.order),
    [docs, pages, nav.order],
  );
  const entries = tree?.only
    ? ordered.filter((entry) =>
        (entry.directory ? tree.counts : tree.changed).has(entry.path),
      )
    : ordered;
  const { current, reveal } = nav;
  const active = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (current && !reveal && !active.current?.closest("[inert], [data-go]"))
      active.current?.scrollIntoView?.({ block: "nearest" });
  }, [current, reveal, listing]);
  return (
    <DirectoryRevision value={nav.revision}>
      <div className="md-branch" style={{ "--depth": depth } as CSSProperties}>
        {entries.map((entry) => {
          if (entry.path === readme && !tree?.only) return null;
          const target = { root, path: entry.path };
          const key = source.key(target);
          const selected = current === key;
          return entry.directory ? (
            <Branch
              key={entry.compactPath ?? entry.path}
              depth={depth + 1}
              {...target}
              compactPath={entry.compactPath}
              nav={nav}
            />
          ) : (
            <FileRow
              key={entry.path}
              {...target}
              title={entry.title}
              docs={docs}
              source={source}
              current={selected ? current : undefined}
              currentIcon={selected ? nav.currentIcon : undefined}
              active={selected ? active : undefined}
              dirty={nav.unsaved?.has(key)}
              tree={tree}
              actions={actions}
            />
          );
        })}
        {tree?.only && !depth && nav.toggleChanges && !entries.length ? (
          <>
            <p role="status">No changed files</p>
            <button onClick={nav.toggleChanges}>Clear filter</button>
          </>
        ) : !listing.entries.length ? (
          <p>No Markdown, MDX or CSV files</p>
        ) : null}
        {listing.truncated && <p>Partial results</p>}
      </div>
    </DirectoryRevision>
  );
}

type LocationControls = {
  mobile?: { name: string; account?: string };
  writing?: Writing;
  styleButton?: ReactNode;
  builtIn?: boolean;
  trusted?: boolean;
  team?: Team;
  unsaved: boolean;
  publishInToolbar: boolean;
  sync?: (root: Location) => void;
};

function LocationCard({
  root,
  mobile,
  writing,
  styleButton,
  builtIn,
  trusted,
  team,
  unsaved,
  publishInToolbar,
  sync,
  children,
}: LocationControls & {
  root: Location;
  children: (gitButton?: ReactNode) => ReactNode;
}) {
  const id = useId();
  const card = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(false);
  const [anchor, setAnchor] = useState<DOMRect>();
  const [snapshot, setSnapshot] = useState<{
    project: Project;
    status: GitStatus | null;
  }>();
  const project = team?.project;
  const status = snapshot?.project === project ? snapshot?.status : undefined;
  const current = status ?? project;
  const checked = useLastCheck(team?.checked, current);
  const dismiss = useCallback(() => {
    setActive(false);
    setAnchor(undefined);
  }, []);
  useEffect(() => {
    if (!active || mobile) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setAnchor(card.current?.getBoundingClientRect());
      if (!project) return;
      void git<GitStatus>(root.id, { kind: "status" })
        .catch(() => null)
        .then((status) => {
          if (!cancelled) setSnapshot({ project, status });
        });
    }, 350);
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") dismiss();
    }
    const panel = card.current?.closest(".md-sidebar-scroll");
    window.addEventListener("keydown", escape);
    panel?.addEventListener("scroll", dismiss);
    window.addEventListener("resize", dismiss);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.removeEventListener("keydown", escape);
      panel?.removeEventListener("scroll", dismiss);
      window.removeEventListener("resize", dismiss);
    };
  }, [active, mobile, project, root.id, dismiss]);

  function preview(target: Element) {
    if (target.closest("button[aria-label]")) dismiss();
    else setActive(true);
  }
  const step = !current
    ? trusted
      ? "Open Git"
      : "Trust Git…"
    : status === null
      ? "Retry"
      : gitNextStep(current, {
          checked,
          unsaved,
          publishInToolbar,
          checkFailed: team?.checkFailed,
        });
  const routine =
    step === "Check for updates" || step === checked || step === "Open Git";
  const branch = current?.branch !== "main" ? current?.branch : undefined;
  const compact = routine || step === "Publish" || step === "Review changes";
  const gitButton = sync && (
    <button
      className="md-location-git"
      aria-label={`Git for ${rootName(root)}: ${step}`}
      aria-description={current?.branch}
      aria-haspopup="dialog"
      data-pending={!!current?.merge}
      onClick={() => sync(root)}
    >
      <GitBranch />
      {!compact && branch && <span>{branch}</span>}
      {!compact && <b>{step}</b>}
    </button>
  );
  const beside = window.innerWidth >= 760;
  const conflicts = status?.changes.filter((change) => change.conflict).length;
  return (
    <div
      className="md-location-card"
      {...(writing && writingAttributes(writing))}
      ref={card}
      role="group"
      aria-label={rootName(root)}
      aria-describedby={anchor ? id : undefined}
      onMouseOver={(event) => preview(event.target as Element)}
      onMouseLeave={dismiss}
      onFocus={(event) => preview(event.target)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) dismiss();
      }}
      onClickCapture={dismiss}
    >
      {children(compact && gitButton)}
      {((gitButton && !compact) || mobile || builtIn || styleButton) && (
        <div className="md-sync-row">
          {(mobile || builtIn) && (
            <span className="md-location-parent">
              {builtIn ? <BookOpen /> : root.branch ? <GitBranch /> : <Files />}
              <span>
                {builtIn ? "Built in" : (root.branch ?? "Files")}
                {mobile && root.branch && !mobile.account && " · Read only"}
              </span>
            </span>
          )}
          {styleButton}
          {!compact && gitButton}
        </div>
      )}
      {anchor &&
        createPortal(
          <div
            id={id}
            role="tooltip"
            className="md-location-tooltip"
            style={{
              ...(beside ? { left: anchor.right } : { right: 8 }),
              ...(anchor.top < window.innerHeight / 2
                ? { top: beside ? anchor.top : anchor.bottom }
                : {
                    bottom:
                      window.innerHeight -
                      (beside ? anchor.bottom : anchor.top),
                  }),
            }}
          >
            <div className="md-location-preview">
              <strong>{rootName(root)}</strong>
              <div>
                <Folder />
                {root.path}
              </div>
              {sync && current && (
                <div>
                  <GitBranch />
                  {current.branch} · {step}
                </div>
              )}
              {!sync ? null : !trusted ? (
                <div>
                  <GitIcon />
                  Git repository. Trust it to review and sync changes.
                </div>
              ) : !project ? (
                <div>Open Git to review and sync changes.</div>
              ) : status === null ? (
                <div>Git status unavailable. Open Git to retry.</div>
              ) : !status ? (
                <div>Checking Git status…</div>
              ) : (
                <>
                  <div>
                    <Files />
                    {status.changes.length
                      ? `${status.changes.length} changed ${status.changes.length === 1 ? "file" : "files"}`
                      : "Working tree clean"}
                    {!!conflicts &&
                      ` · ${conflicts} ${conflicts === 1 ? "conflict" : "conflicts"}`}
                  </div>
                  <div>
                    <Cloud />
                    {syncStatus(status, false)}
                    {status.origin &&
                      !status.busy &&
                      step !== checked &&
                      ` · ${checked ?? "Remote not checked this session"}`}
                  </div>
                </>
              )}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}

type LocationDragProps = Pick<
  React.DOMAttributes<HTMLButtonElement>,
  "onPointerDown" | "onKeyDown"
>;

function Branch({
  root,
  path: start,
  compactPath,
  depth = 0,
  nav,
  settings,
  reorder,
  card,
  icon,
}: Target & {
  reorder?: LocationDragProps;
  card?: LocationControls;
  depth?: number;
  compactPath?: string;
  icon?: ReactNode;
  nav: Navigation;
  settings?: () => void;
}) {
  const path = compactPath ?? start;
  const folder = path ? `${root.path}/${path}` : root.path;
  const tree = nav.team?.id === root.id ? nav.team : undefined;
  const changes = tree?.counts.get(path);
  const row = useRef<HTMLButtonElement>(null);
  const book = nav.book?.root.id === root.id && nav.book.path === path;
  const saved = nav.books?.find((b) => b.id === root.id && b.path === path);
  const resume = saved && nav.resume;
  const [listing, setListing] = useState<Listing>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const readme = useMemo(() => listing && folderReadme(listing), [listing]);
  const source = nav.source ?? desktopLibrary;
  const selected = readme && nav.current === source.key({ root, path: readme });
  const leaf = readme && listing?.entries.length === 1 && !listing.truncated;
  const nameToggles = listing && !resume && !readme;
  // A newly discovered book starts collapsed in Locations, independently of its pages.
  const scope = !nav.books ? "pages" : book || saved ? "book" : "folder";
  const key = `${encodeURIComponent(root.id)}/${scope}/${path}`;
  const { expanded: choices, setExpanded } = nav.disclosure;
  const expanded =
    choices[key] ??
    (!book &&
      ((!path && !saved && source.expandRoots) ||
        !!nav.current?.startsWith(
          source.key({ root, path: path ? `${path}/` : "" }),
        )));
  const label = path ? basename(path) : rootName(root);
  const { current, reveal } = nav;
  // Only a name click can open a page. Expanding, revealing a breadcrumb or
  // refreshing the tree must never navigate away from the editor.
  const visit = useRef(false);
  const loaded = useEffectEvent((result: Listing) => {
    setListing((old) => reuseListing(old, result));
    setError("");
    if (!visit.current) return;
    visit.current = false;
    const page = folderReadme(result);
    if (page) nav.open({ root, path: page, listing: result });
    else nav.browse?.({ root, path });
  });
  const docs = nav.docs;
  const hideEmpty = nav.hideEmpty;
  const visible = expanded || book;
  useEffect(() => {
    if (!visible) return;
    let active = true;
    source
      .list(root.id, path, docs, hideEmpty)
      .then((result) => {
        if (active) loaded(result);
      })
      .catch((cause) => {
        if (!active) return;
        visit.current = false;
        setError(String(cause));
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loaded is an Effect Event, not a reason to refetch.
  }, [source, root.id, path, nav.revision, retry, docs, hideEmpty, visible]);
  useEffect(() => {
    visit.current = false;
  }, [current, folder, book]);
  useEffect(() => {
    if (selected && !reveal)
      row.current?.scrollIntoView?.({ block: "nearest" });
  }, [selected, reveal]);
  function toggle() {
    visit.current = false;
    nav.clearReveal?.();
    setExpanded(key, !expanded);
  }
  function activate() {
    if (resume) return resume(root, saved);
    if (!readme) nav.selectFolder?.({ root, path });
    if (expanded && nameToggles)
      return nav.browse ? nav.browse({ root, path }) : toggle();
    setExpanded(key, true);
    if (expanded && readme) nav.open({ root, path: readme, listing });
    else {
      visit.current = true;
      if (error) setRetry(retry + 1);
    }
  }
  useEffect(() => {
    if (
      reveal?.root.id !== root.id ||
      (start && start !== reveal.path && !reveal.path.startsWith(`${start}/`))
    )
      return;
    visit.current = false;
    setExpanded(key, true);
    // A breadcrumb can refer to an ancestor represented by this same row.
    if (path === reveal.path || path.startsWith(`${reveal.path}/`)) {
      row.current?.focus({ preventScroll: true });
      row.current?.scrollIntoView?.({ block: "nearest" });
    }
  }, [reveal, root.id, start, path, key, setExpanded]);
  const BookIcon = expanded ? BookExpanded : Book;
  const SpaceIcon = expanded ? SpaceOpen : Space;
  const FolderIcon = expanded ? FolderExpanded : Folder;
  const stateIcon = book || saved ? (
    <BookIcon className="md-book-icon" />
  ) : card ? (
    <SpaceIcon className="md-space-icon" />
  ) : (
    <FolderIcon className="md-folder-icon" />
  );
  const destination =
    nav.selectedFolder?.root.id === root.id && nav.selectedFolder.path === path;
  const leading = !!nav.books;
  const changeLabel = changes
    ? `${changes} changed ${changes === 1 ? "document" : "documents"}`
    : undefined;
  const header = (gitButton?: ReactNode) => (
    <div
      className="md-row md-folder"
      data-destination={destination || undefined}
      data-root={nav.drag && root.id}
      data-folder={nav.drag && path}
    >
      {!leaf && (
        <button
          className="md-disclosure"
          aria-label={`${expanded ? "Collapse" : "Expand"} ${label}`}
          aria-expanded={expanded}
          onClick={toggle}
        >
          {icon && <i className="md-location-icon">{icon}</i>}
          {!card && readme && (
            <FileIcon file={{ root, path: readme }} nav={nav}>
              {false}
            </FileIcon>
          )}
          {stateIcon}
        </button>
      )}
      <button
        ref={row}
        data-nav-item=""
        {...reorder}
        aria-current={book ? "location" : selected ? "page" : undefined}
        title={folder}
        aria-description={
          readme && nav.unsaved?.has(source.key({ root, path: readme }))
            ? "Unsaved changes"
            : destination
              ? "New document destination"
              : reorder ? "Drag or press Alt+Up or Alt+Down to reorder" : undefined
        }
        aria-expanded={nameToggles && !nav.browse ? expanded : undefined}
        onClick={activate}
      >
        {leaf && (
          icon ? <i className="md-location-icon">{icon}</i> :
          <FileIcon file={{ root, path: readme }} nav={nav} />
        )}
        <span>
          {card?.mobile?.name ?? (path && nav.docs ? pageLabel(label) : label)}
        </span>
      </button>
      {nav.history && tree && path && (
        <button
          className="md-history-button"
          aria-label={`Activity for ${label}`}
          aria-description={changeLabel}
          data-changed={leading && changes ? changes : undefined}
          title={`${changeLabel ? `${changeLabel} · ` : ""}View activity for ${label}`}
          onClick={() => nav.history?.({ root, path })}
        >
          {(!leading && changes) || <History />}
        </button>
      )}
      {gitButton}
      {nav.createIn && (
        <button
          className="md-secondary"
          aria-label={`New document in ${label}`}
          title={`New document in ${folder}`}
          onClick={() => nav.createIn?.({ root, path })}
        >
          <Plus />
        </button>
      )}
      {settings && (
        <button
          className="md-secondary"
          aria-label={`Location settings for ${label}`}
          title="Location settings"
          aria-haspopup="dialog"
          onClick={settings}
        >
          <Ellipsis />
        </button>
      )}
    </div>
  );
  return (
    <div className="md-tree-node" data-location-id={reorder && root.id}>
      {card ? (
        <LocationCard root={root} {...card}>
          {header}
        </LocationCard>
      ) : (
        header()
      )}
      <div
        hidden={!expanded}
        {...(card?.writing && writingAttributes(card.writing))}
      >
        {visible &&
          (error ? (
            <>
              <p className="md-folder-error">{error}</p>
              {!path && nav.reconnect && (
                <button
                  aria-label={`Reconnect ${label}`}
                  onClick={() => nav.reconnect?.(root)}
                >
                  <FolderOpen /> Reconnect…
                </button>
              )}
              <button title={error} onClick={() => setRetry(retry + 1)}>
                Retry
              </button>
            </>
          ) : listing ? (
            <Directory
              root={root}
              listing={listing}
              readme={readme}
              depth={depth}
              nav={nav}
            />
          ) : (
            <p>Loading…</p>
          ))}
      </div>
    </div>
  );
}

export function McpDialog({
  locations,
  current,
  add,
  close,
}: {
  locations: Location[];
  current?: string;
  add?: () => void;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState(current);
  const location =
    locations.find((root) => root.id === selected) ?? locations[0];
  const [client, setClient] = useState("Claude Desktop");
  const [skill, setSkill] = useState(true);
  const custom = client === "Custom";
  const supportsSkill = !custom && client !== "Claude Desktop";
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  function reset() {
    setMessage("");
    setError("");
  }
  async function install() {
    if (!location || busy) return;
    setBusy(true);
    reset();
    try {
      const created = await invoke<boolean | null>("install_mcp", {
        id: location.id,
        client,
        skill: supportsSkill && skill,
      });
      if (created === null) return;
      const next =
        client === "Pi"
          ? "Run /reload in Pi."
          : custom
            ? "Restart your client."
            : `Quit and reopen ${client}.`;
      setMessage(`${created ? "Installed" : "Already installed"}. ${next}`);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="md-settings md-inspector md-mcp"
      aria-label="Install MCP"
      onClose={(event) => {
        event.stopPropagation();
        close();
      }}
      onCancel={(event) => {
        if (busy) event.preventDefault();
      }}
    >
      <header>
        <h2>Install MCP</h2>
        <button aria-label="Close MCP setup" onClick={close} disabled={busy}>
          <X />
        </button>
      </header>
      {location ? (
        <>
          <SelectField
            label="Location"
            value={location.id}
            disabled={busy}
            onChange={(id) => {
              setSelected(id);
              reset();
            }}
            options={Object.fromEntries(
              locations.map(({ id, path }) => [id, path]),
            )}
          />
          <div role="group" aria-label="Assistant">
            {["Claude Desktop", "Claude Code", "Codex", "Pi", "Custom"].map(
              (name) => (
                <button
                  key={name}
                  disabled={busy}
                  aria-pressed={client === name}
                  onClick={() => {
                    setClient(name);
                    reset();
                  }}
                >
                  {name}
                </button>
              ),
            )}
          </div>
          <p>
            {custom ? "Your client" : client} can read saved Markdown and CSV
            files throughout this folder and send them to its provider.
            Disconnect the location to revoke access.
          </p>
          {canShareDraft && (
            <p>
              It can also read the open file’s unsaved edits in this folder and
              propose changes. Only you can accept and save them.
            </p>
          )}
          {supportsSkill && (
            <>
              <label>
                Install Beepky agent skill
                <input
                  type="checkbox"
                  aria-describedby="skill-description"
                  checked={skill}
                  disabled={busy}
                  onChange={(event) => {
                    setSkill(event.target.checked);
                    reset();
                  }}
                />
              </label>
              <p id="skill-description">
                Adds instructions for working with Beepky to{" "}
                {client === "Claude Code" ? "Claude Code" : "Codex and Pi"}.
                This doesn’t grant access to more files.
              </p>
            </>
          )}
          {custom && (
            <p>
              Choose an existing JSON file with <code>mcpServers</code> or a
              TOML file with <code>mcp_servers</code>. The editor will add this
              folder to it.
            </p>
          )}
          {error && <p role="alert">{error}</p>}
          {message ? (
            <p role="status">{message}</p>
          ) : (
            <button className="md-install" disabled={busy} onClick={install}>
              <Plug />
              {busy
                ? "Installing…"
                : custom
                  ? "Install in config file…"
                  : `Install in ${client}`}
            </button>
          )}
          <ManualMcp
            key={`${location.id}:${client}`}
            id={location.id}
            client={client}
          />
        </>
      ) : (
        <>
          <p>Add a folder to choose which documents your assistant can read.</p>
          <button className="md-install" onClick={add}>
            <FolderPlus />
            Add location…
          </button>
        </>
      )}
    </dialog>
  );
}

function ManualMcp({ id, client }: { id: string; client: string }) {
  type Config = {
    command: string;
    args: string[];
    pi: string | null;
    socket: string;
  };
  const [config, setConfig] = useState<Config>();
  const [error, setError] = useState("");
  const key = `documents-${config?.socket.slice(0, 8)}`;
  const [format, setFormat] = useState("JSON");
  const [copied, setCopied] = useState("");
  const custom = client === "Custom";
  const text = !config
    ? ""
    : client === "Codex" || format === "TOML"
      ? `[mcp_servers.${key}]\ncommand = ${JSON.stringify(config.command)}\nargs = ${JSON.stringify(config.args)}`
      : format === "Command"
        ? config.command
        : format === "Arguments"
          ? JSON.stringify(config.args)
          : JSON.stringify(
              {
                mcpServers: {
                  [key]: { command: config.command, args: config.args },
                },
              },
              null,
              2,
            );
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(format);
      setError("");
    } catch {
      setError("Couldn’t copy. Select the text below and press ⌘C.");
    }
  }
  return (
    <details
      open={custom}
      onToggle={(event) => {
        if (event.currentTarget.open && !config) {
          setError("");
          void invoke<Config>("mcp_config", { id })
            .then(setConfig)
            .catch((e) => setError(String(e)));
        }
      }}
    >
      <summary>
        {custom
          ? "Copy settings for a local stdio client"
          : client === "Pi"
            ? "Manual setup and live streaming"
            : "Manual setup"}
      </summary>
      {error && <p role="alert">{error}</p>}
      {config && (
        <>
          {custom ? (
            <div className="md-mcp-copy">
              <SelectField
                label="Configuration format"
                hideLabel
                value={format}
                onChange={(value) => {
                  setFormat(value);
                  setCopied("");
                  setError("");
                }}
                options={{
                  JSON: "JSON",
                  TOML: "TOML",
                  Command: "Command",
                  Arguments: "Arguments",
                }}
              />
              <button onClick={copy} aria-live="polite">
                <Copy />
                {copied === format ? "Copied" : `Copy ${format}`}
              </button>
            </div>
          ) : (
            <p>
              {client === "Pi"
                ? "Merge into ~/.pi/agent/mcp.json and run /reload."
                : client === "Codex"
                  ? "Add to ~/.codex/config.toml and restart Codex."
                  : client === "Claude Code"
                    ? "Merge into ~/.claude.json and restart Claude Code."
                    : "Merge into claude_desktop_config.json and restart Claude Desktop."}
            </p>
          )}
          <textarea
            aria-label="MCP configuration"
            readOnly
            rows={custom ? 3 : 6}
            onFocus={(e) => e.target.select()}
            value={text}
          />
          {client === "Pi" && config.pi && (
            <>
              <p>
                For live previews as Pi writes, launch Pi with the optional
                draft extension:
              </p>
              <textarea
                aria-label="Pi streaming command"
                readOnly
                rows={3}
                onFocus={(e) => e.target.select()}
                value={`pi -e '${config.pi.replaceAll("'", "'\\''")}' --editor-location '${config.socket}'`}
              />
            </>
          )}
        </>
      )}
    </details>
  );
}

function LocationImages({
  id,
  source,
  save,
}: {
  id: string;
  source: LibrarySource;
  save: (icon: string) => void;
}) {
  const [folder, setFolder] = useState("");
  const [listing, setListing] = useState<Listing>();
  const [preview, setPreview] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function browse(path: string, directory = true) {
    setBusy(true);
    setError("");
    setPreview(undefined);
    try {
      if (directory) {
        setListing(await source.images(id, path));
        setFolder(path);
        return;
      }
      const ext = path.split(".").pop()!.toLowerCase();
      const type = `image/${ext === "jpg" ? "jpeg" : ext}`;
      setPreview(
        await locationLogo(
          new File([await source.image(id, path)], basename(path), { type }),
        ),
      );
    } catch (cause) {
      setError(String(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="md-location-images">
      <button
        aria-expanded={!!listing}
        disabled={busy}
        onClick={() => {
          if (!listing) return void browse("");
          setListing(undefined);
          setError("");
        }}
      >
        <FolderOpen /> Choose from location…
      </button>
      {listing && (
        <>
          {folder && (
            <button disabled={busy} onClick={() => browse(parent(folder))}>
              ↑ {folder}
            </button>
          )}
          <div className="md-image-list" key={folder}>
            {orderedEntries(listing, false).map(({ path, directory }) => (
              <button
                key={path}
                disabled={busy}
                onClick={() => browse(path, directory)}
              >
                {directory ? <Folder /> : <ImageIcon />} {basename(path)}
              </button>
            ))}
            {!listing.entries.length && (
              <p>No PNG, JPEG or WebP images here.</p>
            )}
            {listing.truncated && <p>Partial results</p>}
          </div>
          {preview && (
            <button onClick={() => save(preview)}>
              <img alt="" src={preview} /> Use as location icon
            </button>
          )}
        </>
      )}
      {busy && <p role="status">Loading…</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

export function LocationSettings({
  location,
  source = desktopLibrary,
  name = basename(location.path),
  icon,
  writing,
  mcpEnabled,
  stopTrust,
  gitTools,
  keepUpdated,
  toggleUpdates,
  save,
  remove,
  close,
}: {
  location: Workspace["locations"][number];
  source?: LibrarySource;
  name?: string;
  icon?: ReactNode;
  writing?: ReactNode;
  mcpEnabled: boolean;
  stopTrust?: () => void;
  gitTools?: () => void;
  keepUpdated?: boolean;
  toggleUpdates?: () => void;
  save: (icon?: string) => void;
  remove?: () => void;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [mcp, setMcp] = useState(false);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      onClose={close}
      className="md-settings md-icon-settings"
      aria-labelledby="icon-heading"
    >
      <header>
        <h2 id="icon-heading">
          {icon ?? locationIcon(location, [])}
          {name}
        </h2>
        <button
          title="Close"
          aria-label="Close location settings"
          onClick={close}
        >
          <X />
        </button>
      </header>
      <div className="md-preference-body">
        {mcpEnabled && name !== location.path && (
          <p className="md-location-path">{location.path}</p>
        )}
        <IconOptions icon={location.icon} save={save} autoFocus={mcpEnabled} />
        <LocationImages id={location.id} source={source} save={save} />
        {writing && (
          <>
            <h3>Writing space</h3>
            <div className="md-options">{writing}</div>
          </>
        )}
        {stopTrust && (
          <>
            <h3>Repository</h3>
            <div className="md-options md-location-actions">
              {toggleUpdates && (
                <label>
                  Keep documents up to date
                  <input
                    type="checkbox"
                    checked={!!keepUpdated}
                    onChange={toggleUpdates}
                  />
                </label>
              )}
              {gitTools && (
                <button onClick={gitTools}>
                  <GitIcon /> Git tools…
                </button>
              )}
              <button onClick={stopTrust}>
                <Unplug /> Stop trusting this repository
              </button>
            </div>
          </>
        )}
        {mcpEnabled && (
          <>
            <h3>Assistants</h3>
            <div className="md-options md-location-actions">
              <button onClick={() => setMcp(true)}>
                <Plug />
                Install MCP…
              </button>
            </div>
            {mcp && (
              <McpDialog locations={[location]} close={() => setMcp(false)} />
            )}
          </>
        )}
        {remove && (
          <div className="md-disconnect">
            <button aria-label={`Disconnect ${name}`} onClick={remove}>
              <Unplug /> <span>Disconnect location…</span>
            </button>
          </div>
        )}
      </div>
    </dialog>
  );
}

export function SidebarDivider({
  width,
  min = 180,
  max,
  reset = defaultWorkspace.sidebarWidth,
  resize,
}: {
  width: number;
  min?: number;
  max: number;
  reset?: number;
  resize: (width: number) => void;
}) {
  const drag = useRef<{ offset: number; width: number } | null>(null);
  const clamp = (value: number) =>
    Math.round(Math.max(min, Math.min(max, value)));
  return (
    <div
      className="md-divider"
      role="separator"
      aria-label="Resize sidebar"
      aria-orientation="vertical"
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={width}
      tabIndex={0}
      title="Drag to resize · Double-click to reset"
      onKeyDown={(event) => {
        const target = {
          ArrowLeft: width - 10,
          ArrowRight: width + 10,
          Home: min,
          End: max,
        }[event.key];
        if (target === undefined) return;
        event.preventDefault();
        resize(clamp(target));
      }}
      onDoubleClick={() => resize(reset)}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { offset: event.clientX - width, width };
      }}
      onPointerMove={(event) => {
        if (
          !drag.current ||
          !event.currentTarget.hasPointerCapture(event.pointerId)
        )
          return;
        drag.current.width = clamp(event.clientX - drag.current.offset);
        event.currentTarget.parentElement!.style.setProperty(
          "--drag-width",
          `${drag.current.width}px`,
        );
      }}
      onPointerCancel={() => {
        drag.current = null;
      }}
      onLostPointerCapture={(event) => {
        event.currentTarget.parentElement!.style.removeProperty("--drag-width");
        if (drag.current && drag.current.width !== width)
          resize(drag.current.width);
        drag.current = null;
      }}
    />
  );
}

// A remote folder can have hundreds of pages. Only fetch visible row metadata.
function whenVisible(row: Element | null, load: () => void) {
  if (!row || typeof IntersectionObserver === "undefined") {
    load();
    return;
  }
  const observer = new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting) return;
    observer.disconnect();
    load();
  });
  observer.observe(row);
  return observer;
}

export function PageAuthor({
  id,
  path,
  load,
}: {
  id: string;
  path: string;
  load: NonNullable<LibrarySource["author"]>;
}) {
  const row = useRef<HTMLElement>(null);
  const [last, setLast] = useState<Commit>();
  useEffect(() => {
    let active = true;
    setLast(undefined);
    const observer = whenVisible(row.current?.parentElement ?? null, () => {
      void load(id, path).then((result) => {
        if (active) setLast(result);
      });
    });
    return () => {
      active = false;
      observer?.disconnect();
    };
  }, [id, path, load]);
  return (
    <small
      ref={row}
      hidden={!last}
      className={last ? "md-version-mark" : undefined}
      title={last?.author}
      aria-label={last?.author}
    >
      {last && <Avatar author={last.author} profile={last.profile} />}
    </small>
  );
}

// Recent and pinned files can sit outside any listed directory. Fetch only
// their title, never their siblings or a full document just to label a row.
export function SavedPageTitle({
  file,
  revision,
  source,
}: {
  file: Target;
  revision?: number;
  source: LibrarySource;
}) {
  const directoryRevision = useContext(DirectoryRevision);
  const {
    root: { id },
    path,
  } = file;
  const [title, setTitle] = useState<string | null>(null);
  const row = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let active = true;
    const load = () =>
      source
        .title(id, path)
        .catch(() => null)
        .then((result) => {
          if (active) setTitle(result);
        });
    const observer = whenVisible(source.lazyTitles ? row.current : null, load);
    return () => {
      active = false;
      observer?.disconnect();
    };
  }, [id, path, revision ?? directoryRevision, source]);
  const text = documentLabel(path, title);
  return source.lazyTitles ? <span ref={row}>{text}</span> : text;
}

// Capture the outgoing rows before React unmounts them. Never delay keyboard navigation.
export function transitionLocations(change: () => void) {
  if (
    !document.startViewTransition ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
    document.querySelector(".md-workspace :is(button, summary):focus-visible")
  ) {
    change();
    return;
  }
  return document.startViewTransition(() => flushSync(change))
    .updateCallbackDone;
}

export function Sidebar({
  locationProps,
  recentDrafts,
  builtIn,
  locationStyleKey,
  styleButton,
  activeLocation,
  appUpdate,
  locationRevisions,
  teams = [],
  sync,
  gitTools,
  toggleUpdates,
  stopTrust,
  repositories,
  unsaved,
  publishInToolbar,
  workspace,
  update,
  nav,
  add,
  remove,
  pick,
  actions,
}: {
  locationProps: (root: Location, index: number) => LocationDragProps | undefined;
  recentDrafts?: ReactNode[];
  builtIn?: { id: string; icon: ReactNode };
  locationStyleKey?: (location: Location) => string;
  styleButton?: (location: Location) => ReactNode;
  activeLocation?: string;
  appUpdate?: ReactNode;
  locationRevisions?: Map<string, number>;
  teams?: Team[];
  sync?: (root: Location) => void;
  gitTools?: (root: Location) => void;
  toggleUpdates?: (id: string) => void;
  stopTrust?: (id: string) => void;
  repositories?: Map<string, boolean>;
  unsaved?: string;
  publishInToolbar?: string;
  workspace: Workspace;
  update: Update;
  nav: Navigation;
  add?: () => void;
  remove: (root: Location) => void;
  pick?: () => void;
  actions?: ReactNode;
}) {
  const [editing, setEditing] = useState<Workspace["locations"][number]>();
  function revision(id: string) {
    return nav.revision + (locationRevisions?.get(id) ?? 0);
  }
  const empty =
    !workspace.locations.length &&
    !workspace.pins.length &&
    !workspace.recent.length;
  const source = nav.source ?? desktopLibrary;
  function icon(root: Workspace["locations"][number]) {
    return builtIn?.id === root.id && !root.icon
      ? builtIn.icon
      : locationIcon(root, workspace.books, nav.book);
  }
  function location(root: Workspace["locations"][number], index: number) {
    const team = teams.find((item) => item.id === root.id);
    return (
      <Branch
        key={root.id}
        reorder={locationProps(root, index)}
        root={{ id: root.id, path: root.path, branch: root.branch }}
        path=""
        icon={
          root.icon || builtIn?.id === root.id || inCloudStorage(root.path)
            ? icon(root)
            : undefined
        }
        nav={{ ...nav, revision: revision(root.id) }}
        settings={() => setEditing(root)}
        card={
          (sync || builtIn || nav.mobileRoot) && {
            mobile: nav.mobileRoot?.(root.id),
            writing: nav.mobileRoot && writingStyle(workspace, root.id),
            styleButton: styleButton?.(root),
            builtIn: builtIn?.id === root.id,
            team,
            unsaved: unsaved === root.id,
            publishInToolbar: publishInToolbar === root.id,
            trusted: repositories?.get(root.id),
            sync: repositories?.has(root.id) ? sync : undefined,
          }
        }
      />
    );
  }
  function group(label: "Pinned" | "Recent", files: Target[]) {
    const recent = label === "Recent";
    if (!files.length && !(recent && recentDrafts?.length)) return null;
    const open = workspace.expanded[label] ?? true;
    return (
      <details open={open} className={recent ? "md-recent" : undefined}>
        <summary
          onClick={(event) => {
            event.preventDefault();
            nav.disclosure.setExpanded(label, !open);
          }}
        >
          {recent ? <History /> : <Pin />}
          {label}
        </summary>
        <div
          role="group"
          aria-label={label}
          className={recent ? "md-sidebar-scroll" : undefined}
        >
          {recent && recentDrafts}
          {files.map((file) => (
            <button
              key={source.key(file)}
              data-nav-item=""
              title={fullPath(file)}
              aria-current={
                nav.current === source.key(file) ? "page" : undefined
              }
              aria-description={
                nav.unsaved?.has(source.key(file))
                  ? "Unsaved changes"
                  : undefined
              }
              onPointerDown={(event) => {
                if (!nav.drag) return;
                const connected = connectedFile(workspace.locations, file);
                if (connected) nav.drag(event, connected);
              }}
              onClick={() => nav.open(file)}
            >
              <FileIcon file={file} nav={nav} />
              <span>
                {nav.docs && !isCsv(file.path) ? (
                  <SavedPageTitle
                    file={file}
                    revision={revision(file.root.id)}
                    source={source}
                  />
                ) : (
                  basename(file.path)
                )}
              </span>
              {(file.path.includes("/") || file.root.id !== activeLocation) && (
                <small>
                  {file.path.split("/").at(-2) ?? rootName(file.root)}
                </small>
              )}
            </button>
          ))}
        </div>
      </details>
    );
  }
  // Open files can outlive the ten saved Recent entries, including after a restart.
  const recent = new Map(
    workspace.recent.map((file) => [source.key(file), file]),
  );
  for (const file of workspace.openDocuments)
    recent.set(source.key(file), file);
  for (const file of workspace.pins) recent.delete(source.key(file));
  if (nav.current) recent.delete(nav.current);
  return (
    <>
      {editing && (
        <LocationSettings
          location={editing}
          source={source}
          name={rootName(editing)}
          icon={icon(editing)}
          writing={
            (sync || locationStyleKey) && (
              <WritingSettings
                workspace={workspace}
                update={update}
                locationPath={locationStyleKey?.(editing) ?? editing.path}
                locationOnly
              />
            )
          }
          mcpEnabled={!!sync}
          gitTools={
            gitTools &&
            (() => {
              setEditing(undefined);
              gitTools(editing);
            })
          }
          keepUpdated={teams.find((t) => t.id === editing.id)?.keepUpdated}
          toggleUpdates={
            toggleUpdates && teams.some((team) => team.id === editing.id)
              ? () => toggleUpdates(editing.id)
              : undefined
          }
          stopTrust={
            stopTrust && repositories?.get(editing.id)
              ? () => {
                  stopTrust(editing.id);
                  setEditing(undefined);
                }
              : undefined
          }
          remove={
            builtIn?.id === editing.id
              ? undefined
              : () => {
                  setEditing(undefined);
                  remove(editing);
                }
          }
          close={() => setEditing(undefined)}
          save={(icon) => {
            update({ locations: withLocationIcon(workspace, editing.id, icon) });
            setEditing(undefined);
          }}
        />
      )}
      <nav
        className="md-locations"
        aria-label="Locations"
        data-docs={workspace.docs}
      >
        <div className="md-sidebar-scroll">
          {pick && empty && (
            <button onClick={pick} aria-keyshortcuts="Meta+O">
              <FolderOpen />
              Open file…
            </button>
          )}
          {group("Pinned", workspace.pins)}
          <div className="md-row md-group">
            <span>Locations</span>
            {!empty && (
              <>
                <button
                  aria-label="View options"
                  popoverTarget="md-location-options"
                  data-filtered={nav.team?.only || undefined}
                >
                  <SlidersHorizontal />
                </button>
                <PaletteMenu id="md-location-options">
                  {nav.team && nav.toggleChanges && (
                    <button
                      aria-label="Changed files only"
                      aria-pressed={nav.team.only}
                      onClick={nav.toggleChanges}
                    >
                      Changed files only {nav.team.only && <Check />}
                    </button>
                  )}
                  {workspace.locations.length > 0 && (
                    <button
                      aria-label="Hide empty folders"
                      title={
                        workspace.hideEmpty
                          ? "Show all folders"
                          : "Hide folders without Markdown, MDX or CSV files"
                      }
                      aria-pressed={workspace.hideEmpty}
                      onClick={() => update({ hideEmpty: !workspace.hideEmpty })}
                    >
                      Hide empty folders {workspace.hideEmpty && <Check />}
                    </button>
                  )}
                  <button
                    aria-label="Documentation view"
                    aria-pressed={workspace.docs}
                    onClick={() => update({ docs: !workspace.docs })}
                  >
                    Documentation view {workspace.docs && <Check />}
                  </button>
                </PaletteMenu>
              </>
            )}
            {actions}
            {add && workspace.locations.length > 0 && (
              <button
                aria-label="Add location"
                title="Add location (⇧⌘O)"
                aria-haspopup="dialog"
                aria-keyshortcuts="Shift+Meta+O"
                onClick={add}
              >
                <Plus />
              </button>
            )}
          </div>
          {add && !workspace.locations.length && (
            <button onClick={add} aria-haspopup="dialog" aria-keyshortcuts="Shift+Meta+O">
              <FolderPlus />
              Add location…
            </button>
          )}
          {workspace.locations.map(location)}
        </div>
        {group("Recent", [...recent.values()])}
        {appUpdate}
      </nav>
    </>
  );
}
