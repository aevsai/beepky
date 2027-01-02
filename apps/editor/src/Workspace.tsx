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
import { readPageIcon, validPageIcon } from "./Metadata";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { confirm } from "@tauri-apps/plugin-dialog";
import type { useUpdater } from "./useUpdater";
import type { SidebarTab } from "./MobileSidebar";
import type { useSidebarDrops } from "./file-drag";
import { isCsv } from "@beepky/ui/csv";
import { isCanvas } from "./canvas";
import { videoType } from "@beepky/ui/editor-markdown";
import { SelectField } from "@beepky/ui/select";
import {
  defaultWriting,
  writingAttributes,
  writingTypeface,
  WritingOptions,
  type Writing,
} from "./Writing";
import { useNotes } from "./Sticky";
import { openWebLink } from "./web-link";
import { defaultTheme, useTheme } from "./theme";
import {
  Avatar,
  FileBadge,
  GitIcon,
  type Commit,
  type Team,
  type TeamTree,
} from "./Versions";
import {
  Book,
  BookExpanded,
  BookOpen,
  ChatGpt,
  Claude,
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
  FolderSync,
  History,
  Hotspot,
  Pi,
  Plus,
  Whiteboard,
} from "@beepky/ui/icons";
import {
  AppWindowMac,
  ArrowDownAZ,
  CalendarArrowDown,
  CalendarArrowUp,
  Check,
  ChevronLeft,
  ChevronRight,
  FolderSearch,
  ImageIcon,
  MessageSquare,
  Palette,
  PanelTop,
  PenLine,
  Pin,
  RefreshCw,
  RotateCcw,
  Search,
  StickyNote,
  SlidersHorizontal,
  ListOrdered,
  Terminal,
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
  manual: "Manual order",
};
type BookOrder = keyof typeof bookOrders;
export type Bookmark = {
  id: string;
  path: string;
  page: string;
  order?: BookOrder;
};
export const fullPath = ({ root, path }: Target) => `${root.path}/${path}`;

export function withinPath(path: string, base: string) {
  return path === base || path.startsWith(`${base}/`);
}

export function movedPath(path: string, before: string, after: string) {
  return withinPath(path, before) ? after + path.slice(before.length) : path;
}

export function movedTarget<T extends Target>(item: T, source: Target, target: Target): T {
  const path = fullPath(item);
  const before = fullPath(source);
  return withinPath(path, before)
    ? { ...item, root: target.root, path: target.path + path.slice(before.length) }
    : item;
}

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
const editorDefaults = {
  ...defaultTheme,
  ...defaultWriting,
  blueprint: false,
  canvasSketch: true,
  writingFocus: "",
  size: "Standard",
  width: "Standard",
};
const systemDefaults = {
  rememberedAgent: null as { name: string; bundleId: string } | null,
  captureShortcut: false,
  floatingShortcut: false,
  dailyLocation: "",
  updates: "Check automatically",
  stream: "Stable",
};
export const defaultWorkspace = {
  locations: [] as (Location & { icon?: string; autosave?: boolean })[],
  pins: [] as Target[],
  recent: [] as (Target & { scrollTop?: number; savedAt?: number })[],
  openDocuments: [] as (Target & { bookPath?: string })[],
  activeDocument: "",
  books: [] as Bookmark[],
  sidebar: false,
  compactLocations: false,
  mobileSidebar: { medium: false, large: true },
  documentTab: "outline" as SidebarTab,
  expanded: {} as Record<string, boolean>,
  sidebarOrder: {} as Record<string, string[]>,
  sidebarWidth: 272,
  docs: false,
  hideEmpty: true,
  ...editorDefaults,
  ...systemDefaults,
  locationStyles: {} as Record<string, Partial<Writing>>,
  locationViews: {} as Record<string, {
    at: number;
    branch?: string;
    head?: string;
    tip?: string;
    changes?: number;
  }>,
  pageStyles: {} as Record<string, Partial<Writing>>,
  cloudLocation: "",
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
    sidebarOrder: Object.fromEntries(
      Object.entries(workspace.sidebarOrder).filter(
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
        compactLocations: !!(stored.compactLocations ?? stored.sidebar),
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
    canvasTheme: {
      blueprint: workspace.blueprint,
      toggle: () => update({ blueprint: !workspace.blueprint }),
      sketch: workspace.canvasSketch,
      toggleSketch: () => update({ canvasSketch: !workspace.canvasSketch }),
    },
    remember,
    arrange(key: string, names: string[]) {
      set((current) => ({
        ...current,
        sidebarOrder: { ...current.sidebarOrder, [key]: names },
      }));
    },
    moved(source: Target, target: Target, directory: boolean) {
      const id = encodeURIComponent(source.root.id);
      set((current) => {
        function rebind<T extends Target>(items: T[]) {
          const next = items.map((item) => movedTarget(item, source, target));
          const changed = new Set(next.filter((item, i) => item !== items[i]).map(fullPath));
          return next.filter((item, i) => item !== items[i] || !changed.has(fullPath(item)));
        }
        function rekey<T>(values: Record<string, T>, prefix: string, destPrefix = prefix) {
          const next = { ...values };
          for (const [key, value] of Object.entries(values)) {
            const dest = movedPath(key, prefix + source.path, destPrefix + target.path);
            if (dest === key) continue;
            next[dest] = value;
            delete next[key];
          }
          return next;
        }
        const books = current.books.map((book) => {
          if (book.id !== source.root.id) return book;
          if (!withinPath(book.page, source.path) && !withinPath(book.path, source.path)) return book;
          const path = movedPath(book.path, source.path, target.path);
          const page = movedPath(book.page, source.path, target.path);
          const inside = book.id === target.root.id && (!path || page.startsWith(`${path}/`));
          return { ...book, path, page: inside ? page : "" };
        });
        let expanded = current.expanded;
        if (directory) {
          for (const scope of ["book", "folder", "pages"])
            expanded = rekey(expanded, `${id}/${scope}/`);
        }
        let sidebarOrder = directory ? rekey(current.sidebarOrder, `${id}/`) : current.sidebarOrder;
        const key = `${id}/${parent(source.path)}`;
        if (sidebarOrder[key] && source.root.id === target.root.id && parent(source.path) === parent(target.path)) {
          sidebarOrder = {
            ...sidebarOrder,
            [key]: sidebarOrder[key].map((name) => name === basename(source.path) ? basename(target.path) : name),
          };
        }
        return {
          ...current,
          pins: rebind(current.pins),
          recent: rebind(current.recent),
          books,
          expanded,
          sidebarOrder,
          pageStyles: rekey(current.pageStyles, `${source.root.path}/`, `${target.root.path}/`),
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
  const { typeface, spacing, accent } = {
    ...workspace,
    ...(locationPath && workspace.locationStyles[locationPath]),
    ...(documentPath && workspace.pageStyles[documentPath]),
  };
  return {
    typeface: writingTypeface(typeface),
    spacing,
    accent,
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

function DefaultApp({ extension }: { extension: "md" | "canvas" }) {
  const [isDefault, setIsDefault] = useState<boolean>();
  const [error, setError] = useState("");
  const label = extension === "md" ? "Markdown files (.md)" : "Canvas files (.canvas)";
  const action = isDefault ? "Default app" : "Set as default";
  async function fileDefault(set: boolean) {
    setError("");
    setIsDefault(undefined);
    try {
      setIsDefault(await invoke<boolean>("file_default", { extension, set }));
    } catch (error) {
      setError(String(error));
      if (set) setIsDefault(false);
    }
  }
  useEffect(() => {
    void fileDefault(false);
  }, [extension]);
  return (
    <>
      <div className="md-default-app" aria-live="polite">
        <span>
          {label}
          {extension === "md" && (
            <small>
              Press Space to preview Markdown. To choose Beepky, open Quick
              Look extensions in System Settings.
            </small>
          )}
        </span>
        <button
          aria-label={`${action} for ${label}`}
          disabled={isDefault !== false}
          onClick={() => fileDefault(true)}
        >
          {action}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </>
  );
}

export function Settings({
  openTo,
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
  openTo?: { section: "App theme" | "Updates" };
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
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const mobile = !updater;
  const [category, setCategory] = useState<string>(
    openTo?.section ?? (mobile ? "" : "App theme"),
  );
  const detail = mobile && !!category;
  const finder = mac && !!updater;
  function show(name: string) {
    setQuery("");
    setCategory(name);
  }
  // Native menu commands can target an already open dialog.
  useLayoutEffect(() => {
    if (openTo) show(openTo.section);
  }, [openTo]);
  async function restore() {
    const message =
      "Restore Beepky’s default settings on this device? Files, connected locations and their custom writing styles won’t change.";
    const agreed = isTauri()
      ? await confirm(message, {
          title: "Restore device defaults",
          okLabel: "Restore",
        })
      : window.confirm(message);
    if (agreed) update({ ...editorDefaults, ...(updater && systemDefaults) });
  }
  useEffect(() => {
    const panel = dialog.current!;
    panel.autofocus = true;
    panel.showModal();
  }, []);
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
    description?: string,
  ) {
    return (
      <SelectField
        label={label}
        description={description}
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
  const groups = [
    {
      section: "System",
      name: "Updates",
      Icon: RefreshCw,
      keywords:
        "beepky version app updates release stream stable production preview automatically manual download install restart check",
      controls: updater && (
        <>
          <div className="md-default-app">
            <span>
              Beepky {version}
              <small role="status">
                {updater.enabled
                  ? updater.status
                  : "Open the installed app to check for updates."}
              </small>
            </span>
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
          {updater.ready && installLocked && (
            <p>
              Finish reviewing proposals and save your changes before
              restarting.
            </p>
          )}
          {select(
            "updates",
            "App updates",
            ["Manual", "Check automatically", "Download automatically"],
            workspace.updates === "Manual"
              ? "Check for new versions yourself."
              : "Checks at launch and hourly. You choose when to install.",
          )}
          {!updater.preview &&
            select(
              "stream",
              "Release stream",
              ["Stable", "Production preview"],
              workspace.stream === "Production preview"
                ? "Includes early builds. Switching back to Stable won’t downgrade Beepky."
                : "Choose public releases or preview builds.",
            )}
        </>
      ),
    },
    {
      section: "Editor",
      name: "App theme",
      summary: workspace.scheme,
      Icon: Palette,
      keywords:
        "appearance mode auto light dark palette sepia nord dimmed dracula tokyo night catppuccin latte mocha",
      controls: (
        <>
          <div className="md-mode">
            <span>
              Appearance
              <small>Auto follows your system’s light or dark mode.</small>
            </span>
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
          </div>
          {select(
            "light",
            "Light palette",
            ["light", "sepia", "catppuccin-latte"],
            "Colors to use in light mode.",
          )}
          {select(
            "dark",
            "Dark palette",
            [
              "dark",
              "dimmed",
              "nord",
              "dracula",
              "tokyo-night",
              "catppuccin-mocha",
            ],
            "Colors to use in dark mode.",
          )}
        </>
      ),
    },
    {
      section: "Editor",
      name: "Page layout",
      summary: workspace.size,
      Icon: PanelTop,
      keywords:
        "text size font small standard large page width narrow wide writing focus dim others hide previous",
      controls: (
        <>
          {select(
            "size",
            "Text size",
            ["Small", "Standard", "Large"],
            "Adjust the size of text in the editor.",
          )}
          {select(
            "width",
            "Page width",
            ["Narrow", "Standard", "Wide"],
            "Set the maximum width of the writing area.",
          )}
          {writingEnabled && (
            <SelectField
              label="Writing focus"
              description="Keep the current block centered as you type."
              value={workspace.writingFocus}
              options={{
                "": "Off",
                "Dim others": "Dim others",
                "Hide previous": "Hide previous",
              }}
              onChange={(writingFocus) => update({ writingFocus })}
            />
          )}
        </>
      ),
    },
    {
      section: "Editor",
      name: "Writing space",
      summary: writingStyle(workspace, locationPath, documentPath).typeface,
      Icon: PenLine,
      keywords:
        "edit for location document app defaults writing style typeface font spacing accent color links editorial technical handwritten",
      controls: writingEnabled && (
        <WritingSettings
          workspace={workspace}
          update={update}
          documentPath={documentPath}
          locationPath={locationPath}
        />
      ),
    },
    {
      section: "System",
      name: "Ask agent",
      Icon: MessageSquare,
      keywords: "change chat app ask every time assistant",
      controls: chooseAgent && (
        <div className="md-default-app">
          <span>
            {workspace.rememberedAgent?.name ?? "Ask every time"}
            <small>Choose which chat app opens beside Beepky.</small>
          </span>
          <button aria-haspopup="dialog" onClick={chooseAgent}>
            Change chat app…
          </button>
        </div>
      ),
    },
    {
      section: "System",
      name: "Stickies & daily files",
      Icon: StickyNote,
      keywords:
        "open saved sticky new floating note from any app color yellow quick capture keyboard shortcut daily file at launch",
      controls: updater && (
        <>
          <SavedStickies />
          {select(
            "floatingColor",
            "Floating note color",
            ["App theme", "Yellow"],
            "Match the app or use yellow paper.",
          )}
          <label>
            <span>
              New floating note from any app
              <small>
                Use {mac ? "⌥⌘N" : "Ctrl+Alt+N"} while Beepky is running.
              </small>
            </span>
            <input
              type="checkbox"
              role="switch"
              checked={workspace.floatingShortcut}
              onChange={(event) =>
                update({ floatingShortcut: event.target.checked })
              }
            />
          </label>
          <label>
            <span>
              Quick capture
              <small>
                Use {mac ? "⌘⌥⇧N" : "Ctrl+Alt+Shift+N"} to save an idea to your
                inbox.
              </small>
            </span>
            <input
              type="checkbox"
              role="switch"
              checked={workspace.captureShortcut}
              onChange={(event) =>
                update({ captureShortcut: event.target.checked })
              }
            />
          </label>
          {workspace.locations.length > 0 && (
            <SelectField
              label="Daily file at launch"
              description="Open or create today’s file in this location."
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
        </>
      ),
    },
    {
      section: "System",
      name: "Finder",
      Icon: FolderSearch,
      keywords: "markdown files .md .canvas default app quick look extensions preview",
      controls: finder && (
        <>
          <DefaultApp extension="md" />
          <DefaultApp extension="canvas" />
        </>
      ),
    },
  ].filter((group) => group.controls);
  const term = query.trim().toLowerCase();
  const words = term.split(/\s+/);
  const visible = groups.filter(({ section, name, keywords }) => {
    if (!term) return !category || category === name;
    const text = `${section} ${name} ${keywords}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
  const title = mobile ? category || "Settings" : term ? "Search results" : category;
  return (
    <dialog
      ref={dialog}
      onClose={close}
      className="md-settings md-settings-panel"
      aria-label="Settings"
      onKeyDown={(event) => {
        if (
          event.key === "/" &&
          !event.metaKey &&
          !event.ctrlKey &&
          !event.altKey &&
          event.target !== search.current &&
          !event.currentTarget.querySelector('[role="listbox"]')
        ) {
          event.preventDefault();
          search.current?.focus();
        }
        if (
          event.key === "Escape" &&
          event.target === search.current &&
          query
        ) {
          event.preventDefault();
          setQuery("");
        }
      }}
    >
      <nav aria-label="Settings section" hidden={detail}>
        <div className="md-settings-search">
          <Search />
          <input
            ref={search}
            type="search"
            placeholder="Search"
            aria-label="Search settings"
            aria-keyshortcuts="/"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {!query && <kbd>/</kbd>}
        </div>
        {(["Editor", "System"] as const).map((section) => {
          const links = (mobile ? visible : groups).filter((group) => group.section === section);
          if (!links.length) return null;
          return (
            <div
              key={section}
              className="md-settings-links"
              role="group"
              aria-label={section}
            >
              <span>{section}</span>
              {links.map(({ name, Icon, summary }) => (
                <button
                  key={name}
                  aria-pressed={mobile ? undefined : title === name}
                  onClick={() => show(name)}
                >
                  <Icon />
                  {name}
                  {mobile && <><span aria-hidden="true">{summary}</span><ChevronRight /></>}
                </button>
              ))}
            </div>
          );
        })}
        {mobile && !visible.length && <p role="status">No matching settings.</p>}
        {!mobile && <img src={icon} width="26" height="26" alt="" />}
      </nav>
      <header>
        {detail && (
          <button className="md-bubble" data-glass="chevron.left" aria-label="Back to settings" onClick={() => show("")}>
            <ChevronLeft />
          </button>
        )}
        <h2>
          {!mobile && <><span>Settings</span> <span>/</span></>} {title}
        </h2>
        {!detail && <button
          className={mobile ? "md-restore md-bubble" : "md-restore"}
          data-glass={mobile ? "arrow.counterclockwise" : undefined}
          aria-label="Restore device defaults"
          title="Restore device defaults"
          disabled={updater?.busy}
          onClick={restore}
        >
          <RotateCcw />
          {!mobile && <span>Restore device defaults</span>}
        </button>}
        <button
          className={mobile ? "md-bubble" : undefined}
          data-glass={mobile ? "xmark" : undefined}
          aria-label="Close settings"
          title="Close settings"
          onClick={() => dialog.current?.close()}
        >
          <X />
        </button>
      </header>
      {(!mobile || detail) && <div className="md-preference-body" key={title}>
        {visible.map(({ name, controls }) => (
          <section key={name}>
            {term && <h3>{name}</h3>}
            <div className="md-options">{controls}</div>
          </section>
        ))}
        {!visible.length && <p role="status">No matching settings.</p>}
      </div>}
    </dialog>
  );
}

export function locationIcon(
  root: Workspace["locations"][number],
  books: Bookmark[],
  book?: Target,
) {
  if (!root.icon) {
    if (root.branch) return <FolderSync />;
    if (
      (book?.root.id === root.id && !book.path) ||
      books.some((b) => b.id === root.id && !b.path)
    )
      return <BookExpanded className="md-book-icon" />;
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
    .replace(/\.(md|markdown|mdx|canvas)$/i, "")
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
    !/\.(md|markdown|mdx|csv|canvas)$/i.test(path)
  )
    throw Error(
      "Only web links, relative Markdown, MDX, CSV, Canvas and heading links can be opened here.",
    );
  if (!document)
    throw Error(
      "Add this document’s folder as a location to follow links to other files.",
    );
  // Canvas file cards use location-root paths, even in nested boards.
  return { anchor, path, target: relativePath(isCanvas(document) ? "" : document, path) };
}

export function documentLabel(path: string, title?: string | null) {
  return isCsv(path) ? basename(path) : title || pageLabel(basename(path));
}

export type PagePreview = {
  title: string | null;
  icon?: string | null;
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
  manual?: string[],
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
  const rank = manual && new Map(manual.map((name, i) => [name, i]));
  const position = (entry: Entry) => rank?.get(basename(entry.path)) ?? rank?.size ?? 0;
  return entries.sort(
    (a, b) =>
      position(a) - position(b) ||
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
  image: (id: string, path: string) => Promise<ArrayBuffer | Blob>;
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
    if (isCanvas(path)) return validPageIcon(prefix);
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
        isCanvas(documentPath) ? "" : documentPath,
        decodeURIComponent(src.split(/[?#]/)[0]),
      );
      const ext = path.split(".").pop()!.toLowerCase();
      const video = videoType(path);
      // An encoded suffix must not bypass the video's click-to-load control.
      if (video && !videoType(src.split(/[?#]/)[0]))
        throw Error("Use an unescaped video extension.");
      const type =
        video ??
        (ext === "svg"
          ? "image/svg+xml"
          : `image/${ext === "jpg" ? "jpeg" : ext}`);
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
  if (!wiki && (await openWebLink(href))) return {};
  const { anchor, path, target } = documentLink(href, file?.path);
  if (!file || !path || !target) return { anchor };
  let resolved = target;
  if (wiki && !isCanvas(path) && !path.includes("/") && target !== file.path) {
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
  { docs, hideEmpty, books, sidebarOrder }: Workspace,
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
        (entry) => !entry.directory && !isCsv(entry.path) && !isCanvas(entry.path),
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
            order: saved?.order ?? (sidebarOrder[`${encodeURIComponent(file.root.id)}/${path}`] ? "manual" : "name"),
            sidebarOrder,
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
      { path, page, order }: Bookmark,
    ): Promise<OpenTarget> {
      const manual = sidebarOrder[`${encodeURIComponent(root.id)}/${path}`];
      order ??= manual ? "manual" : "name";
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
              order === "name" || order === "manual"
                ? listing
                : await bookPreviews(source, root.id, listing),
              true,
              order,
              order === "manual" ? manual : undefined,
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
  contextMenu,
  drops,
  unsaved,
  currentIcon,
  open,
  team,
  history,
  disclosure,
}: {
  disclosure: Navigation["disclosure"];
  contextMenu?: Navigation["contextMenu"];
  drops?: ReturnType<typeof useSidebarDrops>;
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
      manual: ListOrdered,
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
      <nav aria-label="Documentation" onKeyDown={drops?.onKeyDown}>
        <div className="md-book-heading" data-root={drops && root.id} data-folder={drops && path}>
          <h2>
            {readme ? (
              <button
                data-nav-item=""
                title={home}
                onContextMenu={(event) => contextMenu?.(event, { root, path: readme, bookPath: path })}
                onPointerDown={(event) => drops?.start(event, { root, path: readme })}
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
              {Object.entries(bookOrders).map(([key, text]) => (key !== "manual" || drops) && (
                <option key={key} value={key}>
                  {text}
                </option>
              ))}
            </select>
          </label>
        </div>
        <Directory
          root={root}
          folder={path}
          readme={readme}
          listing={listing}
          nav={{
            drops,
            contextMenu: contextMenu && ((event, target, folder) =>
              contextMenu(event, { ...target, bookPath: path }, folder)),
            sidebarOrder: order === "manual" ? book.sidebarOrder : undefined,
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
  contextMenu?: (event: React.MouseEvent, target: OpenTarget, folder?: boolean, settings?: () => void) => void;
  source?: LibrarySource;
  builtIn?: boolean;
  mobileRoot?: (id: string) => { name: string; account?: string } | undefined;
  browse?: (folder: Target) => void;
  createIn?: (folder: Target) => void;
  overview?: (root: Location) => void;
  overviewId?: string;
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
  drops?: ReturnType<typeof useSidebarDrops>;
  sidebarOrder?: Workspace["sidebarOrder"];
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
    // Browser and mobile already cache the parsed Canvas preview for the title.
    const load = isCanvas(path) && source.preview
      ? async () => validPageIcon((await source.preview!(id, path)).icon)
      : source.pageIcon;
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
      {icon ? <PageIcon icon={icon} /> : (children ?? (isCanvas(path) ? <Whiteboard /> : csv ? <Table /> : <Note />))}
    </>
  );
}

const FileRow = memo(function FileRow({
  root,
  path,
  title,
  docs,
  builtIn,
  source,
  current,
  currentIcon,
  tree,
  active,
  dirty,
  draggable,
  actions,
}: Target &
  Pick<Navigation, "docs" | "builtIn" | "current" | "currentIcon"> & {
    title?: string;
    source: LibrarySource;
    tree?: TeamTree;
    active?: React.Ref<HTMLButtonElement>;
    dirty?: boolean;
    draggable: boolean;
    actions: React.RefObject<{ nav: Navigation; listing: Listing }>;
  }) {
  const target = { root, path };
  const csv = isCsv(path);
  return (
    <button
      data-nav-item=""
      data-entry={draggable ? basename(path) : undefined}
      ref={active}
      aria-current={active ? "page" : undefined}
      aria-description={dirty ? "Unsaved changes" : draggable ? reorderHint : undefined}
      title={builtIn ? undefined : fullPath(target)}
      onContextMenu={(event) => actions.current.nav.contextMenu?.(event, target)}
      onPointerDown={(event) => actions.current.nav.drops?.start(event, target)}
      onClick={() =>
        actions.current.nav.open({
          ...target,
          listing: actions.current.listing,
        })
      }
    >
      <FileIcon file={target} nav={{ source, current, currentIcon }} />
      <span title={docs && !builtIn ? title : undefined}>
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
  folder = "",
  depth = 0,
}: {
  folder?: string;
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
  const loadPreviews = source.preview && nav.order && nav.order !== "name" && nav.order !== "manual";
  useEffect(() => {
    if (!loadPreviews) return;
    const controller = new AbortController();
    void bookPreviews(source, id, listing, controller.signal).then((result) => {
      if (!controller.signal.aborted) setPreviews({ listing, result });
    });
    return () => controller.abort();
  }, [source, id, listing, loadPreviews]);
  const pages = previews?.listing === listing ? previews.result : listing;
  const orderKey = `${encodeURIComponent(id)}/${folder}`;
  const manual = nav.sidebarOrder?.[orderKey];
  const ordered = useMemo(
    () => orderedEntries(pages, docs, nav.order, manual),
    [docs, pages, nav.order, manual],
  );
  const entries = tree?.only
    ? ordered.filter((entry) =>
        (entry.directory ? tree.counts : tree.changed).has(entry.path),
      )
    : ordered;
  const { current, reveal } = nav;
  const active = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (current && !reveal && !active.current?.closest("[inert], .md-home"))
      active.current?.scrollIntoView?.({ block: "nearest" });
  }, [current, reveal, listing]);
  return (
    <DirectoryRevision value={nav.revision}>
      <div
        className="md-branch"
        data-order={nav.drops && orderKey}
        style={{ "--depth": depth } as CSSProperties}
      >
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
              builtIn={nav.builtIn}
              source={source}
              current={selected ? current : undefined}
              currentIcon={selected ? nav.currentIcon : undefined}
              active={selected ? active : undefined}
              draggable={!!nav.drops}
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
          <p>No Markdown, MDX, CSV or Canvas files</p>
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
};

function LocationCard({
  root,
  mobile,
  writing,
  styleButton,
  builtIn,
  children,
}: LocationControls & {
  root: Location;
  children: ReactNode;
}) {
  const id = useId();
  const card = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(false);
  const [anchor, setAnchor] = useState<DOMRect>();
  const dismiss = useCallback(() => {
    setActive(false);
    setAnchor(undefined);
  }, []);
  useEffect(() => {
    if (!active || mobile || builtIn) return;
    const timer = window.setTimeout(() => {
      setAnchor(card.current?.getBoundingClientRect());
    }, 350);
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") dismiss();
    }
    const panel = card.current?.closest(".md-sidebar-scroll");
    window.addEventListener("keydown", escape);
    panel?.addEventListener("scroll", dismiss);
    window.addEventListener("resize", dismiss);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", escape);
      panel?.removeEventListener("scroll", dismiss);
      window.removeEventListener("resize", dismiss);
    };
  }, [active, mobile, builtIn, dismiss]);

  function preview(target: Element) {
    if (target.closest("button[aria-label]")) dismiss();
    else setActive(true);
  }
  const beside = window.innerWidth >= 760;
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
      {children}
      {(mobile || builtIn || styleButton) && (
        <div className="md-sync-row">
          {(mobile || builtIn) && (
            <span className="md-location-parent">
              {builtIn ? <BookOpen /> : root.branch ? <FolderSync /> : <Files />}
              <span>
                {builtIn ? "Built in" : (root.branch ?? "Files")}
                {mobile && root.branch && !mobile.account && " · Read only"}
              </span>
            </span>
          )}
          {styleButton}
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
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}

const reorderHint = "Drag or press Alt+Up or Alt+Down to reorder";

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
  const overview = !path && !!nav.overview;
  const readme = useMemo(
    () => (!overview && listing ? folderReadme(listing) : undefined),
    [overview, listing],
  );
  const source = nav.source ?? desktopLibrary;
  const selected = readme && nav.current === source.key({ root, path: readme });
  const leaf = readme && listing?.entries.length === 1 && !listing.truncated;
  const nameToggles = !overview && listing && !resume && !readme;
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
    if (overview) {
      toggle();
      return nav.overview?.(root);
    }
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
  const dragFolder = path && nav.drops
    ? (event: React.PointerEvent<HTMLElement>) => nav.drops?.start(event, { root, path })
    : undefined;
  const header = (
    <div
      className="md-row md-folder"
      onContextMenu={(event) => nav.contextMenu?.(event, { root, path }, true, settings)}
      data-destination={destination || undefined}
      data-root={nav.drops && root.id}
      data-folder={nav.drops && path}
    >
      {!leaf && (
        <button
          className="md-disclosure"
          aria-label={`${expanded ? "Collapse" : "Expand"} ${label}`}
          aria-expanded={expanded}
          onPointerDown={dragFolder}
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
        onPointerDown={dragFolder}
        {...reorder}
        aria-current={
          (overview ? nav.overviewId === root.id : book)
            ? "location"
            : selected ? "page" : undefined
        }
        title={nav.builtIn ? undefined : folder}
        aria-description={
          readme && nav.unsaved?.has(source.key({ root, path: readme }))
            ? "Unsaved changes"
            : destination
              ? "New document destination"
              : reorder || dragFolder ? reorderHint : undefined
        }
        aria-expanded={overview || (nameToggles && !nav.browse) ? expanded : undefined}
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
    <div
      className="md-tree-node"
      data-location-id={reorder && root.id}
      data-entry={dragFolder ? basename(start) : undefined}
    >
      {card ? (
        <LocationCard root={root} {...card}>
          {header}
        </LocationCard>
      ) : (
        header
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
              folder={path}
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

const mcpApps = new Map([
  ["Claude Desktop", <Claude />],
  ["Claude Code", <Terminal />],
  ["Codex", <ChatGpt />],
  ["Pi", <Pi />],
  ["Custom", <Plus />],
]);

export function McpDialog({ close }: { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [connected, setConnected] = useState<string[] | null>();
  const [client, setClient] = useState("");
  const [skill, setSkill] = useState(true);
  const custom = client === "Custom";
  const supportsSkill = !!client && !custom && client !== "Claude Desktop";
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    dialog.current?.showModal();
    let closed = false;
    let timer: number;
    async function refresh() {
      const apps = await invoke<string[]>("connected_mcp_apps").catch(() => null);
      if (closed) return;
      setConnected(apps);
      timer = window.setTimeout(refresh, 2000);
    }
    void refresh();
    return () => {
      closed = true;
      window.clearTimeout(timer);
    };
  }, []);
  function reset() {
    setMessage("");
    setError("");
  }
  function appTile(name: string) {
    const icon = mcpApps.get(name);
    const content = (
      <>
        <span className="md-mcp-avatar" aria-hidden="true">
          {icon ?? <AppWindowMac />}
        </span>
        <span dir="auto">{name}</span>
      </>
    );
    return icon ? (
      <button
        key={name}
        data-app={name}
        disabled={busy}
        aria-pressed={client === name}
        onClick={() => {
          setClient(name);
          reset();
        }}
      >
        {content}
      </button>
    ) : (
      <div key={name}>{content}</div>
    );
  }
  async function install() {
    if (busy) return;
    setBusy(true);
    reset();
    try {
      const created = await invoke<boolean | null>("install_mcp", {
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
      aria-label="MCP hotspot"
      onClose={(event) => {
        event.stopPropagation();
        close();
      }}
      onCancel={(event) => {
        if (busy) event.preventDefault();
      }}
    >
      <header>
        <h2>
          <Hotspot />
          MCP hotspot
        </h2>
        <button aria-label="Close MCP setup" onClick={close} disabled={busy}>
          <X />
        </button>
      </header>
      <section aria-label="Connected apps" aria-live="polite">
        <h3>Connected apps</h3>
        {connected?.length ? (
          <div className="md-mcp-apps md-mcp-connected">
            {connected.map(appTile)}
          </div>
        ) : (
          <p>
            {connected === undefined
              ? "Checking connections…"
              : connected === null
                ? "Couldn’t check connections. Retrying…"
                : "No apps connected"}
          </p>
        )}
      </section>
      <section aria-label="Available apps">
        <h3>Available apps</h3>
        <div className="md-mcp-apps">
          {[...mcpApps.keys()]
            .filter((name) => !connected?.includes(name))
            .map(appTile)}
        </div>
      </section>
      {client ? (
        <>
          <p>
            {custom ? "Your client" : client} can read saved Markdown and CSV files
            in all connected folders, including folders you add later, and send them
            to its provider. Disconnect a folder to revoke access.
          </p>
          {canShareDraft && (
            <p>
              It can also read the open draft’s unsaved edits and propose changes.
              Only you can accept and save them.
            </p>
          )}
        </>
      ) : (
        <p>Choose an app to set up access to all connected folders.</p>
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
            {client === "Claude Code" ? "Claude Code" : "Codex and Pi"}. This
            doesn’t grant access to more files.
          </p>
        </>
      )}
      {custom && (
        <p>
          Choose an existing JSON file with <code>mcpServers</code> or a TOML
          file with <code>mcp_servers</code>. Beepky will add one connection
          named <code>beepky</code>.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      {client && !message && (
        <button className="md-install" disabled={busy} onClick={install}>
          <Hotspot />
          {busy
            ? "Installing…"
            : custom
              ? "Install in config file…"
              : `Install in ${client}`}
        </button>
      )}
      {client && <ManualMcp key={client} client={client} />}
    </dialog>
  );
}

function ManualMcp({ client }: { client: string }) {
  type Config = {
    command: string;
    args: string[];
    pi: string | null;
    sockets: Record<string, string>;
  };
  const [config, setConfig] = useState<Config>();
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<string>();
  const locations = Object.entries(config?.sockets ?? {});
  const socket = selected ?? locations[0]?.[1];
  const [format, setFormat] = useState("JSON");
  const [copied, setCopied] = useState("");
  const custom = client === "Custom";
  const text = !config
    ? ""
    : client === "Codex" || format === "TOML"
      ? `[mcp_servers.beepky]\ncommand = ${JSON.stringify(config.command)}\nargs = ${JSON.stringify(config.args)}`
      : format === "Command"
        ? config.command
        : format === "Arguments"
          ? JSON.stringify(config.args)
          : JSON.stringify(
              {
                mcpServers: {
                  beepky: { command: config.command, args: config.args },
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
          void invoke<Config>("mcp_config", { streaming: client === "Pi" })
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
          {client === "Pi" && config.pi && socket && (
            <>
              <p>
                For live previews as Pi writes, launch Pi with the optional
                draft extension. Only this extension uses a single folder.
              </p>
              <SelectField
                label="Live preview folder"
                value={socket}
                onChange={setSelected}
                options={Object.fromEntries(
                  locations.map(([path, id]) => [id, path]),
                )}
              />
              <textarea
                aria-label="Pi streaming command"
                readOnly
                rows={3}
                onFocus={(e) => e.target.select()}
                value={`pi -e '${config.pi.replaceAll("'", "'\\''")}' --editor-location '${socket}'`}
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
  autosave,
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
  autosave?: ReactNode;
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
        {autosave}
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
                <Hotspot />
                Install MCP…
              </button>
            </div>
            {mcp && (
              <McpDialog close={() => setMcp(false)} />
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
export function whenVisible(row: Element | null, load: () => void) {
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
  autosave,
  builtIn,
  locationStyleKey,
  styleButton,
  activeLocation,
  footer,
  locationRevisions,
  teams = [],
  gitTools,
  toggleUpdates,
  stopTrust,
  repositories,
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
  autosave?: (id: string) => ReactNode;
  builtIn?: { id: string; icon: ReactNode };
  locationStyleKey?: (location: Location) => string;
  styleButton?: (location: Location) => ReactNode;
  activeLocation?: string;
  footer?: ReactNode;
  locationRevisions?: Map<string, number>;
  teams?: Team[];
  gitTools?: (root: Location) => void;
  toggleUpdates?: (id: string) => void;
  stopTrust?: (id: string) => void;
  repositories?: Map<string, boolean>;
  workspace: Workspace;
  update: Update;
  nav: Navigation;
  add?: () => void;
  remove: (root: Location) => void;
  pick?: () => void;
  actions?: ReactNode;
}) {
  const [editing, setEditing] = useState<Workspace["locations"][number]>();
  const [allRecent, setAllRecent] = useState(false);
  function revision(id: string) {
    return nav.revision + (locationRevisions?.get(id) ?? 0);
  }
  const empty =
    !workspace.locations.length &&
    !workspace.pins.length &&
    !workspace.recent.length;
  const source = nav.source ?? desktopLibrary;
  const desktop = source === desktopLibrary;
  function icon(root: Workspace["locations"][number]) {
    return builtIn?.id === root.id && !root.icon
      ? builtIn.icon
      : locationIcon(root, workspace.books, nav.book);
  }
  function location(root: Workspace["locations"][number], index: number) {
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
        nav={{
          ...nav,
          sidebarOrder: workspace.sidebarOrder,
          builtIn: builtIn?.id === root.id,
          revision: revision(root.id),
        }}
        settings={() => setEditing(root)}
        card={
          (nav.overview || builtIn || nav.mobileRoot) && {
            mobile: nav.mobileRoot?.(root.id),
            writing: nav.mobileRoot && writingStyle(workspace, root.id),
            styleButton: styleButton?.(root),
            builtIn: builtIn?.id === root.id,
          }
        }
      />
    );
  }
  function group(label: "Pinned" | "Recent", files: Target[]) {
    const recent = label === "Recent";
    const drafts = recent ? recentDrafts ?? [] : [];
    const count = drafts.length + files.length;
    if (!count) return null;
    const expandable = desktop && recent && count > 3;
    const limit = expandable ? (allRecent ? 10 : 3) : count;
    const open = workspace.expanded[label] ?? true;
    return (
      <details open={open} className={recent && !desktop ? "md-recent" : undefined}>
        <summary
          onClick={(event) => {
            event.preventDefault();
            nav.disclosure.setExpanded(label, !open);
          }}
        >
          {!desktop && (recent ? <History /> : <Pin />)}
          {label}
        </summary>
        <div
          role="group"
          aria-label={label}
          className={recent && !desktop ? "md-sidebar-scroll" : undefined}
        >
          {drafts.slice(0, limit)}
          {files.slice(0, Math.max(0, limit - drafts.length)).map((file) => (
            <button
              key={source.key(file)}
              data-nav-item=""
              title={builtIn?.id === file.root.id ? undefined : fullPath(file)}
              aria-current={
                nav.current === source.key(file) ? "page" : undefined
              }
              aria-description={
                nav.unsaved?.has(source.key(file))
                  ? "Unsaved changes"
                  : undefined
              }
              onContextMenu={(event) => nav.contextMenu?.(event, file)}
              onPointerDown={(event) => {
                if (!nav.drops) return;
                const connected = connectedFile(workspace.locations, file);
                if (connected) nav.drops.start(event, connected);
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
          {expandable && (
            <button
              className="md-recent-more"
              aria-expanded={allRecent}
              onClick={() => setAllRecent(!allRecent)}
            >
              <Ellipsis />
              {allRecent ? "Show less" : count > 10 ? "Show 10" : "Show all"}
            </button>
          )}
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
  const recents = group("Recent", [...recent.values()]);
  return (
    <>
      {editing && (
        <LocationSettings
          location={editing}
          source={source}
          name={rootName(editing)}
          icon={icon(editing)}
          autosave={autosave?.(editing.id)}
          writing={
            (nav.overview || locationStyleKey) && (
              <WritingSettings
                workspace={workspace}
                update={update}
                locationPath={locationStyleKey?.(editing) ?? editing.path}
                locationOnly
              />
            )
          }
          mcpEnabled={!!nav.overview}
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
        onKeyDown={nav.drops?.onKeyDown}
      >
        <div className="md-sidebar-scroll">
          {pick && empty && (
            <button onClick={pick} aria-keyshortcuts="Meta+O">
              <FolderOpen />
              Open file…
            </button>
          )}
          {group("Pinned", workspace.pins)}
          {desktop && recents}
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
                  {!!Object.keys(workspace.sidebarOrder).length && (
                    <button onClick={() => update({
                      sidebarOrder: {},
                      books: workspace.books.map((book) =>
                        book.order === "manual" ? { ...book, order: "name" } : book,
                      ),
                    })}>
                      Reset file and folder order
                    </button>
                  )}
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
                          : "Hide folders without Markdown, MDX, CSV or Canvas files"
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
        {!desktop && recents}
        {footer}
      </nav>
    </>
  );
}
