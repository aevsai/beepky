import {
  Activity,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { Channel, invoke, isTauri, Resource } from "@tauri-apps/api/core";
import { getVersion } from "@tauri-apps/api/app";
import mainIcon from "../src-tauri/icons/icon.png";
import previewIcon from "../src-tauri/icons/preview/icon.png";
import { confirm } from "@tauri-apps/plugin-dialog";
import { ArrowDownCircle, Hotspot, Note, PanelLeft, SquarePen, Table, Whiteboard } from "@beepky/ui/icons";
import {
  ChevronRight,
  CircleAlert,
  CircleArrowUp,
  GitBranch,
  History,
  ListChecks,
  Search,
  Settings as SettingsIcon,
  StickyNote,
  MessageSquare,
  PictureInPicture2,
  PanelsLeftRight,
  Share,
  Save,
  X,
} from "lucide-react";
import { FileImageLoader } from "@beepky/ui/rich-editor";
import { isCsv } from "@beepky/ui/csv";
import { blankCanvas, isCanvas } from "./canvas";
import { SelectField } from "@beepky/ui/select";
import { AskAgent } from "./AskAgent";
import { attachNotes, noteText, storeNote } from "./Sticky";
import { StickyBoard } from "./StickyBoard";
import { DocumentLink } from "./DocumentNote";
import { LocationDialog } from "./LocationDialog";
import { confirmNoteDeletion, dateKey, useStickies } from "./Notes";
import {
  blankCsv,
  dismissBackdrop,
  DocumentEditor,
  canvasDraftName,
  draftName,
  isMdx,
  sourceEdit,
  type DocumentView,
} from "./DocumentEditor";
import { usePageIcon } from "./Metadata";
import { movePhotoFrames, writingAttributes } from "./Writing";
import { SearchButton, SearchDialog, type SearchMode } from "./SearchDialog";
import { GitDialog, Timeline, type GitRequest } from "./GitDialog";
import {
  git as projectGit,
  canCommitDocument,
  canGetLatest,
  revision as gitRevision,
  GitIcon,
  gitNextStep,
  syncStatus,
  useLastCheck,
  teamTree,
  hasMultipleAuthors,
  type Team,
  type Profiles,
  type Project,
} from "./Versions";
import { ShareDialog, useSharedDraft } from "./SharedDraft";
import { useEditorActions } from "./navigation-shortcuts";
import { inFolder, useSidebarDrops, type DropPoint } from "./file-drag";
import { useUpdater } from "./useUpdater";
import { desktopWelcome, useWelcomeNote } from "./welcome";
import guide from "../../../docs/editor.md?raw";
import { DesktopMenu, useMenuCommands } from "./desktop-menu";
import {
  basename,
  Breadcrumbs,
  connectedFile,
  parentFolder,
  desktopLibrary,
  documentLabel,
  rootName,
  SavedPageTitle,
  canShareDraft,
  linkedPage,
  resolveLink,
  useFileImages,
  fullPath,
  withinPath,
  movedPath,
  movedTarget,
  inCloudStorage,
  locationIcon,
  LocationSettings,
  withLocationIcon,
  mac,
  McpDialog,
  PageNavigation,
  Settings,
  Sidebar,
  SidebarDivider,
  transitionLocations,
  useBook,
  useWorkspace,
  useWorkspaceViewport,
  withoutLocation,
  writingStyle,
  WritingSettings,
  type Location,
  type OpenTarget,
  type Target,
} from "./Workspace";

type IncomingItem = Target | { location: Location } | { error: string };
type NativeItem = (IncomingItem | { cancelled: true }) & {
  position?: DropPoint;
};
type FileData = { content: string; version: string };
type Document = Target & FileData & { bookPath?: string };
type Tab = {
  temporary: string;
  view: React.RefObject<DocumentView>;
  file?: Document;
  folder?: Target;
  template?: { name: string; content: string };
  origin?: { beside: Target; name?: string };
  draft: string;
  floating?: boolean;
  noteRevision?: number;
  recovered?: string;
  manual?: boolean;
  autosaveAt?: number;
  autosaveError?: string;
  placeholder?: boolean;
};
function newTab(file?: Document, template?: Tab["template"]): Tab {
  return {
    temporary: `draft:${crypto.randomUUID()}`,
    view: { current: {} },
    file,
    template,
    draft: file?.content ?? template?.content ?? "",
  };
}
const draftId = (tab: Tab) => tab.temporary.slice("draft:".length);
function tabName({ file, origin, template, draft, recovered }: Tab) {
  if (file) return basename(file.path);
  if (recovered) return recovered;
  if (origin?.name) return origin.name;
  return template === blankCanvas ? canvasDraftName(draft) : template?.name ?? draftName(draft);
}
const edited = ({ file, origin, template, draft, recovered }: Tab) =>
  !!recovered || !!origin?.name || (file?.content ?? template?.content ?? "") !== draft;

const recoveryPrefix = "beepky.desktop.draft:";
const activeBackup = "beepky.desktop.active";

function recoverTabs(): Tab[] {
  const tabs: Tab[] = [];
  // A backup is text, never a file grant, save destination or sharing session.
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(recoveryPrefix)) continue;
    const id = key.slice(recoveryPrefix.length);
    if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) continue;
    try {
      const { name, draft } = JSON.parse(localStorage.getItem(key)!);
      if (typeof draft !== "string" || typeof name !== "string" ||
          !name || /[\\/\p{Cc}]/u.test(name)) continue;
      tabs.push({ ...newTab(), temporary: `draft:${id}`, recovered: name, draft });
    } catch {
      // A damaged record must not prevent recovery of other documents.
    }
  }
  return tabs;
}

function useDraftBackups(tabs: Tab[], active: Tab) {
  const [backups] = useState(() => new Map(
    tabs.filter((tab) => tab.recovered).map((tab) => [recoveryPrefix + draftId(tab), tab]),
  ));
  const [failed, setFailed] = useState(false);
  useLayoutEffect(() => {
    const keep = new Set<string>();
    let failed = false;
    for (const tab of tabs) {
      if (!edited(tab)) continue;
      const key = recoveryPrefix + draftId(tab);
      keep.add(key);
      if (backups.get(key) === tab) continue;
      try {
        const name = tab.recovered ?? `Recovered ${tabName(tab).replace(/[\\/\p{Cc}]/gu, "-")}`;
        localStorage.setItem(key, JSON.stringify({ name, draft: tab.draft }));
        backups.set(key, tab);
      } catch {
        // Keep the last successful snapshot when storage is full.
        failed = true;
      }
    }
    try {
      for (const key of backups.keys()) {
        if (keep.has(key)) continue;
        localStorage.removeItem(key);
        backups.delete(key);
      }
      const id = edited(active) ? active.temporary : null;
      if (id !== localStorage.getItem(activeBackup)) {
        if (id) localStorage.setItem(activeBackup, id);
        else localStorage.removeItem(activeBackup);
      }
    } catch {
      failed = true;
    }
    setFailed(failed);
  }, [tabs, active, backups]);
  return failed;
}

function readFile({ root, path }: Target) {
  return invoke<FileData>("folder_files", { id: root.id, path, read: true });
}

const defaultSidebarWidth = 288;

export function App() {
  const {
    workspace,
    update,
    canvasTheme,
    disclosure,
    remember,
    arrange: arrangeEntries,
    moved,
    readingPosition,
    isPinned,
    togglePin,
  } = useWorkspace(fullPath, { sidebarWidth: defaultSidebarWidth });
  const workspaceElement = useRef<HTMLDivElement>(null);
  const { locations, recent, rememberedAgent } = workspace;
  const [agentPicker, setAgentPicker] = useState<{
    error?: string;
    preferenceOnly?: boolean;
  }>();
  const [agent, setAgent] = useState<string>();
  const [compactSidebar, setCompactSidebar] = useState(false);
  const { viewport, overlay, setOverlay } = useWorkspaceViewport();
  const sidebarPreference = viewport < 1000 ? "compactLocations" : "sidebar";
  const [browsing, setBrowsing] = useState(false);
  function showSidebar(visible: boolean) {
    if (window.innerWidth < 760) {
      if (visible) setGit(undefined);
      return setOverlay(visible);
    }
    if (agent) setCompactSidebar(visible);
    else {
      setBrowsing(visible);
      update({ [sidebarPreference]: visible });
    }
  }
  function agentChosen(name: string, bundleId?: string | null) {
    if (bundleId !== undefined) {
      update({ rememberedAgent: bundleId ? { name, bundleId } : null });
    }
    if (!agentPicker?.preferenceOnly) {
      setCompactSidebar(false);
      setOverlay(false);
      setAgent(name);
    }
    setAgentPicker(undefined);
  }
  async function askAgent() {
    if (!rememberedAgent) return setAgentPicker({});
    const { name, bundleId } = rememberedAgent;
    try {
      await invoke("arrange_agent", { name, bundleId });
      agentChosen(name);
    } catch (error) {
      setAgentPicker({ error: String(error) });
    }
  }
  async function restoreWindows() {
    await invoke("restore_windows");
    setAgent(undefined);
  }
  const [settings, setSettings] = useState<{ section: "App theme" | "Updates" }>();
  const [version, setVersion] = useState("");
  const updater = useUpdater(version, workspace.updates, workspace.stream);
  const icon = updater.preview ? previewIcon : mainIcon;
  const updateLabel = updater.ready ? "Restart to update" : "Update available";
  const [mcp, setMcp] = useState(false);
  const [git, setGit] = useState<GitRequest>();
  const [gitBlocked, blockGit] = useState(false);
  const [shared, setShared] = useState("");
  useEffect(() => {
    if (!shared) return;
    const timer = window.setTimeout(() => setShared(""), 4000);
    return () => window.clearTimeout(timer);
  }, [shared]);
  // Git trust lives with the native folder grant. Branch data is session-only.
  const [teams, setTeams] = useState<Team[]>([]);
  function setTeam(id: string, update: React.SetStateAction<Team | undefined>) {
    setTeams((all) => {
      const current = all.find((item) => item.id === id);
      const next = typeof update === "function" ? update(current) : update;
      if (current === next) return all;
      const rest = all.filter((item) => item.id !== id);
      return next ? [next, ...rest] : rest;
    });
  }
  const photoTeam = useMemo(
    () =>
      teams.find(
        (item) =>
          item.photos &&
          item.project.origin &&
          item.photoTip !== item.project.tip &&
          hasMultipleAuthors(item.project),
      ),
    [teams],
  );
  const photoLocation = photoTeam?.id;
  const publishedTip = photoTeam?.project.tip;
  useEffect(() => {
    if (!photoLocation) return;
    let active = true;
    function publish(profiles: Profiles, photoError?: string) {
      if (active && photoLocation)
        setTeam(photoLocation, (current) =>
          current?.photos &&
          current.id === photoLocation &&
          current.project.tip === publishedTip
            ? { ...current, profiles, photoError, photoTip: publishedTip }
            : current,
        );
    }
    // Never send a local HEAD, author email or document path to match a photo.
    void projectGit<Profiles>(photoLocation, {
      kind: "github",
      request: { kind: "profiles", head: publishedTip },
    })
      .then((profiles) => publish(profiles))
      .catch((cause) => publish({}, String(cause)));
    return () => {
      active = false;
    };
  }, [photoLocation, publishedTip]);
  function activity(target: Target) {
    if (!pending.current) setGit({ ...target, folder: true });
  }
  function sync(root: Location, tools = false) {
    if (pending.current) return;
    const team = teams.find((t) => t.id === root.id);
    const path = gitFile?.root.id === root.id ? gitFile.path : "";
    if (window.innerWidth < 760) showSidebar(false);
    setGit(
      git?.sync && git.root?.id === root.id
        ? undefined
        : {
            root,
            path,
            folder: !path,
            sync: true,
            trustOnly: !repositories.get(root.id) && !tools,
            quick: !!team && !tools && !team.project.busy,
          },
    );
  }
  const [commands] = useState(() => new Map<string, () => void>());
  const [reveal, setReveal] = useState<Target>();
  const [selectedFolder, selectFolder] = useState<Target>();
  const [jump, setJump] = useState<{ anchor: string }>();
  const [search, setSearch] = useState<SearchMode>();
  const [board, setBoard] = useState(false);
  const [previous, setPrevious] = useState<string>();
  const [findRequest, setFindRequest] = useState<{ query?: string }>();
  const [revision, setRevision] = useState(0);
  const [repositories, setRepositories] = useState(new Map<string, boolean>());
  const detection = useRef(0);
  async function setTrust(id: string, trusted: boolean) {
    await invoke("set_git_trust", { id, trusted });
    detection.current++;
    setRepositories((current) => new Map(current).set(id, trusted));
    if (!trusted) {
      setTeam(id, undefined);
      if (git?.root?.id === id) setGit(undefined);
    }
  }
  const [overview, setOverview] = useState<{
    id: string;
    previous?: (typeof workspace.locationViews)[string];
  }>();
  const overviewId = overview?.id;
  const home = locations.find((root) => root.id === overviewId);
  const [newLocations, setNewLocations] = useState<string[]>([]);
  const [editingIcon, setEditingIcon] = useState(false);
  const [justSaved, setJustSaved] = useState<string>();
  const welcome = useWelcomeNote("desktop");
  const [tabs, setTabs] = useState<Tab[]>(() => {
    const recovered = recoverTabs();
    return recovered.length ? recovered : [{ ...newTab(undefined, welcome), placeholder: true }];
  });
  useEffect(() => {
    const count = tabs.filter((item) => item.recovered).length;
    if (count) setShared(count === 1 ? "Recovered 1 draft" : `Recovered ${count} drafts`);
  }, []);
  const [resumeBackup] = useState(() => localStorage.getItem(activeBackup));
  const [index, setIndex] = useState(() =>
    Math.max(0, tabs.findIndex((tab) => tab.temporary === resumeBackup)),
  );
  const [session, setSession] = useState(0);
  const tab = tabs[index];
  const backupFailed = useDraftBackups(tabs, tab);
  const { temporary, draft } = tab;
  const { file, origin, folder } = home ? {} : tab;
  function patchTab(patch: Partial<Tab>, target = temporary) {
    setTabs((all) =>
      all.map((item) =>
        item.temporary === target ? { ...item, ...patch } : item,
      ),
    );
  }
  const [actionError, setError] = useState("");
  const [diskNotice, setDiskNotice] = useState("");
  const error = actionError || diskNotice || (!home && tab.autosaveError);
  function clearErrors() {
    setError("");
    setDiskNotice("");
  }
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const incoming = useRef<
    (IncomingItem | { copy: Target; folder: Target } | { note: string })[]
  >([]);
  const [adding, setAdding] = useState(false);
  const [creating, setCreating] = useState<{
    initial: Target;
    template?: Tab["template"];
    selected?: Target;
    entry?: { action: "Rename" | "Duplicate"; source: Target; directory: boolean };
  }>();
  const entry = creating?.entry;
  const original = entry && basename(entry.source.path);
  const template = creating?.template ?? blankCsv;
  const filename = original ?? template.name;
  const extension = entry?.directory ? "" : filename.slice(filename.lastIndexOf("."));
  const suggested = original && entry?.action === "Duplicate"
    ? `${original.slice(0, -extension.length)} copy${extension}`
    : filename;
  const createIn = creating?.selected ?? creating?.initial;
  const folders = creating && [
    ...(creating.initial.path ? [creating.initial] : []),
    ...locations.map((root) => ({ root, path: "" })),
  ];
  const [saving, setSaving] = useState(false);
  const dirty = !home && edited(tab);
  const unsaved = new Set(
    tabs
      .filter(edited)
      .map((item) => (item.file ? fullPath(item.file) : item.temporary)),
  );
  const anyDirty = unsaved.size > 0;
  const drafts = tabs.filter((item) => !item.file);
  const name = tabName(tab);
  const newCsv = !file && !origin?.name && isCsv(name);
  const current = file && fullPath(file);
  // Keep the workspace path-only, separate from private recovery copies.
  useEffect(() => {
    if (!session && !file) return;
    const files = tabs.flatMap(({ file }) => (file ? [file] : []));
    const activeDocument = tab.file ? fullPath(tab.file) : "";
    if (
      activeDocument === workspace.activeDocument &&
      files.length === workspace.openDocuments.length &&
      files.every(({ root, path, bookPath }, i) => {
        const saved = workspace.openDocuments[i];
        return (
          saved.root.id === root.id &&
          saved.path === path &&
          saved.bookPath === bookPath
        );
      })
    )
      return;
    update({
      activeDocument,
      openDocuments: files.map(({ root, path, bookPath }) => ({
        root: { id: root.id, path: root.path },
        path,
        bookPath,
      })),
    });
  }, [tabs, current, session]);
  const pageIcon = usePageIcon(home || isCsv(name) ? "" : draft, name);
  const shortcuts = useRef({ captureShortcut: false, floatingShortcut: false });
  useEffect(() => {
    if (!isTauri()) return;
    for (const key of ["captureShortcut", "floatingShortcut"] as const) {
      const enabled = workspace[key];
      if (shortcuts.current[key] === enabled) continue;
      shortcuts.current[key] = enabled;
      const floating = key === "floatingShortcut";
      void invoke("note_shortcut", { enabled, floating }).catch((cause) => {
        if (shortcuts.current[key] !== enabled) return;
        shortcuts.current[key] = !enabled;
        update({ [key]: !enabled });
        const name = floating ? "floating note" : "quick capture";
        setError(`Couldn’t change the ${name} shortcut. ${String(cause)}`);
      });
    }
  }, [workspace.captureShortcut, workspace.floatingShortcut]);

  const saveName = name === "Untitled" ? "Untitled.md" : name;
  const draftFolder = folder && locations.some((root) => root.id === folder.root.id)
    ? folder
    : undefined;
  const draftTarget = draftFolder && inFolder(saveName, draftFolder);
  const beside = file ?? draftTarget ?? origin?.beside;
  const connected = connectedFile(locations, beside);
  const defaultRoot =
    locations.find((root) => root.id === workspace.cloudLocation) ??
    (locations.length === 1 ? locations[0] : undefined);
  const destination =
    selectedFolder ??
    (home && { root: home, path: "" }) ??
    (connected && parentFolder(connected)) ??
    (!beside && defaultRoot ? { root: defaultRoot, path: "" } : undefined);
  // Draft origins are save hints, not permission to share the draft with MCP.
  const projectFile = file &&
    connected && {
      ...connected,
      bookPath: file.root.id === connected.root.id ? file.bookPath : undefined,
    };
  // A location can publish the draft we just left, but is never itself a document.
  const gitFile = home ? connectedFile(locations, tab.file) : projectFile;
  const breadcrumb = projectFile ?? draftTarget;
  const location = home ?? locations.find((root) => root.id === breadcrumb?.root.id);
  const writing = writingStyle(workspace, location?.path, current);

  const id = home?.id ?? projectFile?.root.id;
  const documentPath = projectFile?.path;
  const sharing = useSharedDraft(
    draft,
    name,
    isMdx(name) || isCanvas(name) ? undefined : projectFile,
    dirty,
    pending,
    setError,
  );
  const { live } = sharing;
  const reviewText = live?.preview?.text ?? live?.proposal;
  const reviewing = reviewText !== undefined;
  const [locationRevisions, setLocationRevisions] = useState(
    new Map<string, number>(),
  );
  const [diskCheck, setDiskCheck] = useState<{
    path: string;
    reload: boolean;
  }>();
  function refreshLocation(rootId: string) {
    setLocationRevisions((old) =>
      new Map(old).set(rootId, (old.get(rootId) ?? 0) + 1),
    );
  }
  const changed = useEffectEvent((rootId: string) => {
    refreshLocation(rootId);
    if (current && rootId === id) setDiskCheck({ path: current, reload: true });
  });
  // Fall back to focus checks for unavailable watches and cloud providers that miss events.
  const checkOnFocus = useEffectEvent((watching: Set<string>) => {
    for (const root of locations)
      if (!watching.has(root.id) || inCloudStorage(root.path)) changed(root.id);
    if (current && !id && inCloudStorage(current))
      setDiskCheck({ path: current, reload: false });
  });
  useEffect(() => {
    let active = true;
    const watching = new Set<string>();
    const focus = () => checkOnFocus(watching);
    window.addEventListener("focus", focus);
    const watch =
      locations.length && isTauri()
        ? invoke<[number, string[]]>("watch_locations", {
            ids: locations.map((root) => root.id),
            channel: new Channel<string>((rootId) => {
              if (active) changed(rootId);
            }),
          })
            .then(([rid, ids]) => {
              for (const id of ids) watching.add(id);
              return new Resource(rid);
            })
            .catch(() => undefined)
        : undefined;
    return () => {
      active = false;
      window.removeEventListener("focus", focus);
      void watch?.then((resource) => resource?.close()).catch(console.error);
    };
  }, [locations]);
  // Recheck the live draft after I/O: typing or an assistant proposal can arrive during the read.
  const checkedDisk = useEffectEvent((data?: FileData, cause?: unknown) => {
    if (pending.current) return;
    setDiskCheck(undefined);
    if (!file || !diskCheck || diskCheck.path !== current) return;
    if (!data)
      return setDiskNotice(
        `Couldn’t check for changes on disk. ${String(cause)}`,
      );
    if (data.version === file.version) return setDiskNotice("");
    if (dirty) patchTab({ manual: true });
    if (!diskCheck.reload || dirty || reviewing || git)
      return setDiskNotice(
        "This file changed on disk. Reload to see the changes or use Save as to keep your draft.",
      );
    setDiskNotice("");
    replaceFromDisk(file, data);
  });
  useEffect(() => {
    if (!diskCheck || busy || saving) return;
    if (!file || diskCheck.path !== current) {
      setDiskCheck(undefined);
      return;
    }
    let active = true;
    void readFile(file).then(
      (data) => {
        if (active) checkedDisk(data);
      },
      (cause) => {
        if (active) checkedDisk(undefined, cause);
      },
    );
    return () => {
      active = false;
    };
  }, [diskCheck, file, current, busy, saving]);
  const outlineKey = id && `${encodeURIComponent(id)}/page-outline`;
  const repository = !!id && repositories.has(id);
  const trusted = !!id && repositories.get(id);
  const activeTeam = trusted ? teams.find((item) => item.id === id) : undefined;
  // Don't run Git in every remembered location at launch. Restore the one in use.
  const dialogRoot = git?.root?.id;
  useEffect(() => {
    if (!id || !trusted || activeTeam || dialogRoot === id) return;
    let active = true;
    void projectGit<Project>(id, { kind: "overview" })
      .then((project) => {
        if (active)
          setTeam(
            id,
            (current) =>
              current ?? {
                id,
                project,
                profiles: {},
                only: false,
                photos: true,
              },
          );
      })
      .catch((cause) => console.error("Git status unavailable", cause));
    return () => {
      active = false;
    };
  }, [id, trusted, activeTeam, dialogRoot]);
  const project = activeTeam?.project;
  const lastCheck = useLastCheck(home && activeTeam?.checked, project);
  // Keep the previous visit fixed while the user reviews or fetches new changes.
  useEffect(() => {
    if (!home) return;
    const view = {
      ...workspace.locationViews[home.id],
      at: Date.now(),
      ...(project && {
        branch: project.branch,
        head: project.head,
        tip: project.tip,
        changes: project.changes.length,
      }),
    };
    update({ locationViews: { ...workspace.locationViews, [home.id]: view } });
  }, [overviewId, project]);
  const keepUpdated = !!(file && activeTeam?.keepUpdated && project?.supported);
  const checking = useRef(false);
  const receiveLatest = useEffectEvent((item: Team, latest?: Project) => {
    if (
      !activeTeam?.keepUpdated ||
      project !== item.project ||
      git ||
      pending.current ||
      !file
    )
      return;
    if (!latest || latest.branch !== project.branch) {
      setTeam(item.id, (old) => old && { ...old, checkFailed: true });
      return;
    }
    const checked = { branch: latest.branch, tip: latest.tip, at: Date.now() };
    setTeam(
      item.id,
      (old) => old && { ...old, project: latest, checked, checkFailed: false },
    );
    if (anyDirty || reviewing || document.querySelector("dialog[open]")) return;
    if (latest.head !== project.head) {
      if (
        latest.head === latest.tip &&
        !latest.busy &&
        !latest.changes.some((change) => change.path === documentPath)
      )
        void run(() => refreshOpenFile(item.id));
      return;
    }
    if (!canGetLatest(latest)) return;
    void run(async () => {
      if ((await readFile(file)).version !== file.version) return;
      await projectGit(item.id, {
        kind: "fastForward",
        expected: gitRevision(latest),
      });
      await refreshOpenFile(item.id);
      const updated = await projectGit<Project>(item.id, { kind: "overview" });
      setTeam(item.id, (old) => old && { ...old, project: updated });
      if (updated.head === latest.tip) setShared("Documents updated");
    });
  });
  const checkLatest = useEffectEvent(async () => {
    const item = activeTeam;
    if (
      !item ||
      !keepUpdated ||
      git ||
      pending.current ||
      checking.current ||
      item.project.busy ||
      document.hidden
    )
      return;
    checking.current = true;
    try {
      await projectGit(item.id, { kind: "fetch" });
      receiveLatest(
        item,
        await projectGit<Project>(item.id, { kind: "overview" }),
      );
    } catch {
      receiveLatest(item);
    } finally {
      checking.current = false;
    }
  });
  useEffect(() => {
    if (!keepUpdated) return;
    void checkLatest();
    const timer = window.setInterval(() => void checkLatest(), 180000);
    return () => window.clearInterval(timer);
  }, [keepUpdated, id, documentPath]);
  const detectRepositories = useEffectEvent(
    (found: Map<string, boolean>, focused: boolean) => {
      setRepositories(found);
      if (git?.root && !gitBlocked && !found.has(git.root.id))
        setGit(undefined);
      for (const item of teams) {
        if (!found.get(item.id)) setTeam(item.id, undefined);
        else if (focused && !git && !pending.current && item.id === id) {
          if (keepUpdated) void checkLatest();
          else refreshProject(item);
        }
      }
    },
  );
  useEffect(() => {
    if (!locations.length) return;
    const detect = async (event?: Event) => {
      const token = ++detection.current;
      const found = await invoke<[string, boolean][]>("git_repositories", {
        ids: locations.map((root) => root.id),
      }).catch(() => []);
      if (detection.current === token)
        detectRepositories(new Map(found), !!event);
    };
    void detect();
    window.addEventListener("focus", detect);
    return () => {
      detection.current++;
      window.removeEventListener("focus", detect);
    };
  }, [locations]);
  const change = project?.changes.find((c) => c.path === documentPath);
  const checked = activeTeam?.checked;
  const synced =
    !dirty &&
    !activeTeam?.checkFailed &&
    project?.tip &&
    project.head === project.tip &&
    checked?.branch === project.branch &&
    checked.tip === project.tip &&
    !project.busy &&
    !change;
  // Clean folder status omits ignored files. Verify the open version before
  // calling it published, not every file in the sidebar or every keystroke.
  const [published, setPublished] = useState<{
    file: Document;
    project: Project;
  }>();
  useEffect(() => {
    setPublished(undefined);
    if (!synced || !id || !documentPath || !file || !project) return;
    let active = true;
    void invoke<{ status: string }>("file_git", {
      id,
      path: documentPath,
      version: file.version,
      expected: gitRevision(project),
    })
      .then(({ status }) => {
        if (active && status === "") setPublished({ file, project });
      })
      .catch((cause) => {
        if (active) console.error("Couldn’t verify publication", cause);
      });
    return () => {
      active = false;
    };
  }, [synced, id, documentPath, file, project]);
  const team = activeTeam ?? teams[0];
  const changedPath = dirty && team?.id === id ? documentPath : undefined;
  const tree = useMemo(
    () => team && teamTree(team, changedPath),
    [team, changedPath],
  );
  const outgoing =
    documentPath && tree?.changed.get(documentPath) === "Not yet published";
  const canPublish = !!(
    project?.supported &&
    project.origin &&
    !project.busy &&
    !project.behind &&
    !saving &&
    !reviewing &&
    !error &&
    (dirty || (change ? canCommitDocument(change) : outgoing))
  );
  // The native Publish command can also review a draft before saving it.
  const showPublish = !dirty && canPublish;
  const gitStatus =
    synced && published?.file === file && published?.project === project
      ? "Published"
      : project &&
          (change || !project.tip || justSaved === current || outgoing)
        ? "Saved locally"
        : undefined;
  function history(selection?: string) {
    if (home) return activity({ root: home, path: "" });
    if (!pending.current)
      setGit({
        root: projectFile?.root,
        path: documentPath ?? name,
        selection,
      });
  }
  const loadImage = useFileImages(projectFile);
  const { book, rememberListing, resumeBook } = useBook(
    projectFile,
    workspace,
    revision + (id ? (locationRevisions.get(id) ?? 0) : 0),
    update,
  );
  // Reserve writing space on both sides of the window center, not the pane center.
  const maxRail = Math.min(420, Math.max(180, Math.floor(viewport / 2) - 190));
  const rail = Math.max(180, Math.min(workspace.sidebarWidth, maxRail));
  const both = viewport >= 720 + 2 * (rail + 224);
  const sidebar =
    viewport < 760
      ? !git && overlay
      : agent
        ? compactSidebar
        : workspace[sidebarPreference] && (!book || both || browsing);

  // Native menu events can arrive before a disabled button has re-rendered.
  async function run(action: () => Promise<unknown>, writing: boolean | "auto" = false) {
    if (pending.current) return;
    pending.current = true;
    if (writing !== "auto") {
      setFindRequest(undefined);
      clearErrors();
    }
    setBusy(!writing);
    setSaving(!!writing);
    try {
      await action();
    } catch (cause) {
      setError(String(cause));
    } finally {
      pending.current = false;
      setSaving(false);
      setBusy(false);
      if (incoming.current.length) window.setTimeout(openIncoming, 0);
    }
  }

  async function canLeave(closing: Tab[] = [tab], proposal = reviewing, quitting = false) {
    const changes = closing.filter(edited).map(tabName).join(", ");
    if (quitting && changes) {
      const message = backupFailed
        ? `Recovery is incomplete. Quitting may lose changes to ${changes}.`
        : `Unsaved changes to ${changes} will reopen as separate drafts on this device. Original files won’t change.`;
      return confirm(message + (proposal ? " The assistant proposal will be discarded." : ""), {
        title: "Unsaved changes",
        kind: "warning",
        okLabel: backupFailed ? "Quit anyway" : "Quit and keep drafts",
        cancelLabel: "Keep editing",
      });
    }
    return (
      (!changes && !proposal) ||
      confirm(
        proposal
          ? `Discard the assistant proposal for ${name}${changes ? ` and unsaved changes to ${changes}` : ""}?`
          : `Discard unsaved changes to ${changes}?`,
        {
          title: "Unsaved changes",
          kind: "warning",
          okLabel: "Discard",
          cancelLabel: "Keep editing",
        },
      )
    );
  }

  function showBoard() {
    if (pending.current || document.querySelector("dialog[open]")) return;
    if (window.innerWidth < 760) showSidebar(false);
    setGit(undefined);
    setBoard(true);
  }

  function changeOverview(next?: string) {
    setBoard(false);
    if (home) setNewLocations((ids) => ids.filter((id) => id !== home.id));
    setEditingIcon(false);
    setOverview(next ? { id: next, previous: workspace.locationViews[next] } : undefined);
  }

  function showOverview(root: Location) {
    const cached = teams.find((team) => team.id === root.id);
    if (cached && repositories.get(root.id)) refreshProject(cached);
    sharing.switched();
    changeOverview(root.id);
    selectFolder(undefined);
    setGit(undefined);
    setReveal(undefined);
    setJump(undefined);
    setDiskCheck(undefined);
    if (window.innerWidth < 760) showSidebar(false);
  }

  function activate(all: Tab[], next: number, recheck = false) {
    changeOverview();
    const selected = all[next];
    setTabs(all);
    setIndex(next);
    setGit(undefined);
    selectFolder(undefined);
    setBrowsing(false);
    if (window.innerWidth < 760) showSidebar(false);
    if (selected.file) remember(selected.file);
    setSearch(undefined);
    if (!home && selected.temporary === temporary) return;
    if (tab.file || tab.draft || tab.recovered) setPrevious(temporary);
    sharing.switched();
    setReveal(undefined);
    setJump(undefined);
    setFindRequest(undefined);
    setJustSaved(undefined);
    setDiskCheck(
      recheck && selected.file
        ? { path: fullPath(selected.file), reload: true }
        : undefined,
    );
    setSession((value) => value + 1);
  }

  function floatDocument() {
    if (home || pending.current || reviewing) return;
    if (typeof BroadcastChannel === "undefined")
      return setError("This system doesn’t support syncing a floating document.");
    patchTab({ floating: true });
    void invoke("open_document_note", { id: draftId(tab) }).catch((cause) => {
      if (!tab.floating) patchTab({ floating: false });
      setError(String(cause));
    });
  }

  function retainedTabs() {
    return tabs.length === 1 && tab.placeholder && !edited(tab) && !tab.floating
      ? []
      : tabs;
  }

  function addTab(next: Tab) {
    const keep = retainedTabs();
    activate([...keep, next], keep.length);
  }

  function removeTabs(remaining: Tab[]) {
    const keep = remaining.indexOf(tab);
    if (keep >= 0) {
      setTabs(remaining);
      setIndex(keep);
    } else if (remaining.length) {
      activate(remaining, Math.min(index, remaining.length - 1), true);
    } else activate([{ ...newTab(), placeholder: true }], 0);
  }

  function selectTab(next: number) {
    if (next === index && !home && !board) return;
    void run(async () => {
      if (await canLeave([])) activate(tabs, next, true);
    });
  }

  function closeTab() {
    if (board) return setBoard(false);
    if (home) return selectTab(index);
    void run(async () => {
      if (await canLeave()) removeTabs(tabs.filter((item) => item !== tab));
    });
  }

  async function openMany(
    targets: OpenTarget[],
    restored: OpenTarget[] = [],
    anchor?: string,
    reviewGit = false,
  ) {
    if (!targets.length && !restored.length) return;
    const preferred = targets.length
      ? fullPath(targets[0])
      : workspace.activeDocument;
    if (current !== preferred && !(await canLeave([]))) return;
    const all = [...retainedTabs()];
    const existing = new Map(
      all.map((item, i) => [item.file && fullPath(item.file), i]),
    );
    const unique = new Map(
      [...restored, ...targets].map((target) => [fullPath(target), target]),
    );
    const errors: string[] = [];
    for (const [key, { root, path, bookPath }] of unique) {
      if (existing.has(key)) continue;
      try {
        const data = await readFile({ root, path });
        existing.set(key, all.length);
        all.push(newTab({ root, path, bookPath, ...data }));
      } catch (cause) {
        errors.push(`${path}: ${String(cause)}`);
      }
    }
    if (errors.length) setError(errors.join(" "));
    if (!targets.length && restored.length && temporary === resumeBackup) {
      setTabs(all);
      setSession((value) => value + 1);
      return true;
    }
    const available = (item: Target) => existing.has(fullPath(item));
    const requested = targets.filter(available);
    const target =
      requested[0] ??
      (existing.has(preferred) ? unique.get(preferred) : undefined) ??
      restored.find(available);
    if (!target) {
      if (!session && !file) update({ openDocuments: [], activeDocument: "" });
      return;
    }
    const next = existing.get(fullPath(target))!;
    const { root, path, bookPath } = target;
    const display = () => {
      rememberListing(target);
      if (bookPath !== undefined && all[next].file?.root.id === root.id)
        all[next] = { ...all[next], file: { ...all[next].file!, bookPath } };
      for (const other of requested.slice(1, 10).reverse()) remember(other);
      activate(all, next, tabs[next]?.temporary === all[next].temporary);
      if (reviewGit) setGit({ root, path });
      if (target.find) setFindRequest({ query: target.find });
      if (anchor) setJump({ anchor });
    };
    if (sidebar && viewport < 760) await transitionLocations(display);
    else display();
    return true;
  }

  async function open(
    target: OpenTarget,
    reload = false,
    anchor?: string,
    reviewGit = false,
  ) {
    if (!reload) return openMany([target], [], anchor, reviewGit);
    if (file && (await canLeave())) replaceFromDisk(file, await readFile(file));
  }

  async function follow(href: string, wiki?: string) {
    const link = await resolveLink(href, wiki, projectFile);
    if (link.wiki) setSearch({ wiki: link.wiki, anchor: link.anchor });
    else if (link.target)
      await open(linkedPage(link.target, book), false, link.anchor);
    else if (link.anchor) setJump({ anchor: link.anchor });
  }

  function addLocation() {
    if (pending.current) return;
    if (mac) setAdding(true);
    else void run(pickFolder);
  }

  async function pickFolder(options?: { reconnect?: string; directory?: string }) {
    const root = options
      ? await invoke<Location | null>("open_folder", options)
      : await invoke<Location | null>("open_folder");
    if (root) addLocations([root], !!options?.reconnect);
  }

  async function connectDrive(drive: string) {
    const root = await invoke<Location | null>("cloud_location", { drive });
    if (!root) return;
    addLocations([root]);
    update({ cloudLocation: root.id });
    setReveal({ root, path: "" });
  }

  function addLocations(roots: Location[], reconnect = false) {
    // A replacement folder at the same path must not inherit Git trust.
    for (const root of roots) {
      if (git?.root?.id === root.id) setGit(undefined);
      setTeam(root.id, undefined);
    }
    const fresh = roots.filter(
      (root) => !locations.some((item) => item.id === root.id),
    );
    if (fresh.length)
      setNewLocations((ids) => [...ids, ...fresh.map((root) => root.id)]);
    const next = new Map<string, Location>();
    if (!reconnect) for (const root of roots) next.set(root.id, root);
    for (const root of locations) next.set(root.id, root);
    update({ locations: [...next.values()] });
    showSidebar(true);
    // Connecting a loose file’s parent should keep the newly linked file in view.
    if (fresh.length && !dirty && !reviewing && !connectedFile(fresh, file))
      showOverview(fresh[0]);
    setRevision((value) => value + 1);
  }

  async function disconnect(root: Location) {
    const remaining = tabs.filter((item) => item.file?.root.id !== root.id);
    const discarding = tabs.some(
      (item) => item.file?.root.id === root.id && edited(item),
    );
    if (
      !(await confirm(
        `Disconnect ${root.path}? Files will stay on disk.${discarding ? " Unsaved changes in this location will be discarded." : ""}${live?.id === root.id && reviewing ? " The assistant proposal will be discarded." : ""}`,
        {
          title: "Disconnect location",
          kind: "warning",
          okLabel: discarding ? "Discard and disconnect" : "Disconnect",
          cancelLabel: "Cancel",
        },
      ))
    )
      return;
    await invoke("disconnect_folder", { id: root.id });
    setNewLocations((ids) => ids.filter((id) => id !== root.id));
    if (home?.id === root.id) setOverview(undefined);
    if (selectedFolder?.root.id === root.id) selectFolder(undefined);
    if (git?.root?.id === root.id) setGit(undefined);
    setTeam(root.id, undefined);
    removeTabs(remaining);
    if (live?.id === root.id) sharing.switched();
    update(withoutLocation(workspace, root.id));
  }

  function autosaves(item: Tab) {
    const target = connectedFile(locations, item.file);
    return target && locations.some((root) => root.id === target.root.id && root.autosave === true);
  }
  function userEdit(item: Tab, draft: string): Partial<Tab> {
    return {
      draft,
      placeholder: false,
      manual: item.manual && draft !== item.file?.content,
      autosaveError: draft === item.file?.content ? undefined : item.autosaveError,
      autosaveAt: autosaves(item) ? Date.now() + 750 : undefined,
    };
  }
  // Keep the deadline with the draft so switching tabs doesn't lose or delay a write.
  useLayoutEffect(() => {
    if (busy || saving || git || gitBlocked || reviewing || diskCheck) return;
    const next = tabs
      .filter((item) => item.autosaveAt && !item.manual && edited(item) && autosaves(item))
      .sort((a, b) => a.autosaveAt! - b.autosaveAt!)[0];
    if (!next) return;
    const timer = window.setTimeout(
      () => void run(() => save("auto", next), "auto"),
      Math.max(0, next.autosaveAt! - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [tabs, locations, busy, saving, git, gitBlocked, reviewing, diskCheck]);

  async function save(action: "save" | "save-as" | "copy" | "git" | "auto" = "save", item = tab) {
    const { file, draft, temporary } = item;
    const automatic = action === "auto";
    const copy = action === "copy";
    const as = action === "save-as" || copy;
    if (automatic && !file) return;
    if (home && !automatic && action !== "git") return;
    if (reviewing)
      throw Error("Accept or discard the assistant changes before saving.");
    if (file && !as && !edited(item)) return;
    let target: (Target & { version?: string }) | null = file ?? null;
    if (!file && draftFolder && draftTarget && !as) {
      const { root, path } = draftFolder;
      const { entries } = await desktopLibrary.list(root.id, path, false, false);
      const taken = new Set(
        entries.map(({ path }) => fullPath({ root, path }).toLowerCase()),
      );
      for (const item of tabs)
        if (item.file) taken.add(fullPath(item.file).toLowerCase());
      target = draftTarget;
      for (let n = 2; taken.has(fullPath(target).toLowerCase()); n++)
        target = inFolder(saveName.replace(/(\.[^.]+)$/, ` ${n}$1`), draftFolder);
    } else if (!file || as) {
      const hint = selectedFolder ? inFolder(name, selectedFolder) : beside;
      target = await invoke<(Target & { version?: string }) | null>(
        "save_destination",
        {
          name: copy ? saveName.replace(/(\.[^.]+)$/, " copy$1") : saveName,
          location: hint?.root.id ?? destination?.root.id ?? null,
          beside: hint?.path,
        },
      );
      if (!target) return;
      if (isCsv(target.path) !== isCsv(name) || isCanvas(target.path) !== isCanvas(name) ||
          (copy && isMdx(target.path) !== isMdx(name)))
        throw Error("Save using the original file format.");
      if (copy && (target.version != null || fullPath(target) === current))
        throw Error("Choose a new filename for the copy. Existing files won’t be replaced.");
      if (!file && target.version)
        throw Error(
          "Choose a new filename. Existing documents won’t be replaced.",
        );
      const destinationPath = fullPath(target);
      if (
        tabs.some(
          (item) =>
            item !== tab &&
            item.file &&
            fullPath(item.file) === destinationPath,
        )
      )
        throw Error("This file is already open. Close it before replacing it.");
      if (file && destinationPath === current) target = file;
      else if (
        target.version &&
        !(await confirm(`Replace ${fullPath(target)} with this document?`, {
          title: "Replace file",
          kind: "warning",
          okLabel: "Replace",
          cancelLabel: "Cancel",
        }))
      )
        return;
    }
    if (!target) return;
    const { root, path } = target;
    let version: string;
    try {
      const saved = await invoke<{ version: string }>("save_folder_file", {
        id: root.id,
        path,
        content: draft,
        version: target.version ?? null,
      });
      if (!saved?.version) throw Error("Missing file version. Check the saved file before retrying.");
      version = saved.version;
    } catch (cause) {
      if (automatic) {
        const autosaveError = `Couldn’t autosave ${path}. Save manually to retry. ${String(cause)}`;
        patchTab({ manual: true, autosaveError }, temporary);
        if (item !== tab || home) setShared(`Couldn’t autosave ${path}`);
        return;
      }
      if (!as && file) patchTab({ manual: true, autosaveError: undefined }, temporary);
      throw cause;
    }
    remember(target, Date.now());
    if (!file || as || workspace.docs || book)
      setRevision((value) => value + 1);
    if (copy) {
      setShared(`Saved a copy as ${basename(path)}`);
      return;
    }
    if (!file) attachNotes(temporary, fullPath(target));
    // Commit the snapshot, never reset text typed while the save was in flight.
    patchTab({
      file: {
        root,
        path,
        version,
        content: draft,
        bookPath: target === file ? file.bookPath : undefined,
      },
      placeholder: false,
      recovered: undefined,
      manual: false,
      autosaveError: undefined,
      folder: undefined,
      origin: undefined,
      template: undefined,
    }, temporary);
    if (!file || as) {
      selectFolder(undefined);
      if (fullPath(target) !== current) sharing.switched();
      setReveal(undefined);
    }
    if (item === tab) setJustSaved(fullPath(target));
    if (action === "git") return version;
    for (const item of teams) {
      const location = locations.find((root) => root.id === item.id);
      if (!location || !fullPath(target).startsWith(`${location.path}/`))
        continue;
      refreshProject(item);
    }
  }

  function replaceDraft(draft: string, document = tab.file) {
    sharing.reset();
    patchTab({
      file: document,
      draft,
      // Assistant acceptance and version restores never authorize disk writes.
      manual: !!document && document.content !== draft,
      autosaveAt: undefined,
      autosaveError: undefined,
      placeholder: false,
      view: { current: {} },
    });
    setSession((value) => value + 1);
  }

  function replaceFromDisk(target: Document, data: FileData) {
    replaceDraft(data.content, { ...target, ...data });
  }

  async function refreshOpenFile(rootId: string) {
    setRevision((value) => value + 1);
    const root = locations.find((location) => location.id === rootId);
    if (!file || !root || !fullPath(file).startsWith(`${root.path}/`)) return;
    try {
      const data = await readFile(file);
      if (data.version !== file.version) replaceFromDisk(file, data);
    } catch (cause) {
      throw Error(
        `The folder changed. The previous text is still open; use Save as to keep a copy. ${String(cause)}`,
      );
    }
  }

  function refreshProject(item: Team) {
    void projectGit<Project>(item.id, { kind: "overview" })
      .then((project) =>
        setTeam(item.id, (active) =>
          active?.project === item.project ? { ...active, project } : active,
        ),
      )
      .catch((cause) => {
        console.error("Version refresh failed", cause);
        setTeam(item.id, (active) =>
          active?.project === item.project ? undefined : active,
        );
      });
  }

  const noteRoot =
    location ?? (!file ? (connected?.root ?? destination?.root) : undefined);
  const stickies = useStickies(location?.path, noteRoot?.path);
  function openSticky(id?: string) {
    return invoke<void>("open_note", id ? { id } : { id: null, fresh: true });
  }
  function capture(checklist: () => void) {
    const last = tabs.find((item) => item.temporary === previous && item !== tab);
    const resume = last ? tabName(last) : recent[0] && basename(recent[0].path);
    return (
      <div role="group" className="md-blank-actions" aria-label="Capture shortcuts">
        {resume && (
          <button
            aria-label={`Resume ${resume}`}
            title={`Resume ${resume}`}
            onClick={() => last ? selectTab(tabs.indexOf(last)) : void run(() => open(recent[0]))}
          >
            <History /> Resume <span>{documentLabel(resume)}</span>
          </button>
        )}
        <button onClick={() => setSearch("files")} aria-haspopup="dialog">
          <Search /> Search
        </button>
        <button onMouseDown={(event) => event.preventDefault()} onClick={checklist}>
          <ListChecks /> Checklist
        </button>
        <button onClick={() => void openSticky().catch((cause) => setError(String(cause)))}>
          <StickyNote /> Sticky
        </button>
      </div>
    );
  }
  async function createDocument(target: Target, content: string) {
    if (!(await canLeave([]))) return;
    if (
      tabs.some((item) => item.file && fullPath(item.file) === fullPath(target))
    )
      throw Error("Already exists. Choose a new filename.");
    const { root, path } = target;
    const { version } = await invoke<{ version: string }>("save_folder_file", {
      id: root.id,
      path,
      content,
      version: null,
    });
    addTab(newTab({ root, path, content, version }));
    remember(target, Date.now());
    refreshLocation(root.id);
    setJustSaved(fullPath(target));
    const team = teams.find((item) => item.id === root.id);
    if (team) refreshProject(team);
  }
  function daily(root: Location) {
    const date = dateKey(new Date());
    void run(async () => {
      const path = `${date}.md`;
      const listing = await desktopLibrary.list(root.id, "", false, false);
      if (listing.entries.some((e) => e.path === path))
        return open({ root, path });
      await createDocument({ root, path }, `# ${date}\n\n`);
    });
  }
  function exportNote(
    content: string,
    done?: (name: string) => void,
    link = false,
  ) {
    void run(async () => {
      const destination = await invoke<(Target & { version?: string }) | null>(
        "save_destination",
        {
          name: "Note.md",
          location: beside?.root.id ?? noteRoot?.id ?? null,
          beside: beside?.path,
        },
      );
      if (!destination) return;
      const { root, path } = destination;
      if (destination.version || !/\.(md|markdown)$/i.test(path))
        throw Error(
          "Choose a new Markdown file. Existing documents won’t be replaced.",
        );
      if (
        link &&
        (!projectFile ||
          !current ||
          fullPath(destination) !==
            current.slice(0, current.lastIndexOf("/") + 1) + path ||
          path.trim() !== path ||
          /[\[\]#|\n\r\\/]/.test(path))
      )
        throw Error(
          "Choose a new file beside the current document with a simple name for the wiki link.",
        );
      await invoke("save_folder_file", {
        id: root.id,
        path,
        content,
        version: null,
      });
      remember({ root, path }, Date.now());
      setRevision((v) => v + 1);
      done?.(path);
      setShared(`Saved ${path}`);
    });
  }
  function startDraft(template?: Tab["template"], suggestedName?: string, text?: string) {
    const next = newTab(undefined, template);
    if (beside) {
      const { root, path } = beside;
      next.origin = { beside: { root, path }, name: suggestedName };
    }
    if (text !== undefined) next.draft = text;
    addTab(next);
  }

  function newDocument(template?: Tab["template"], folder = destination) {
    if (pending.current) return;
    if (template && !folder && !beside && locations.length)
      folder = { root: locations[0], path: "" };
    if (template === blankCsv && folder) {
      setError("");
      setCreating({ initial: folder, template });
      return;
    }
    void run(async () => {
      if (!(await canLeave([]))) return;
      if (folder) addTab({ ...newTab(undefined, template), folder });
      else startDraft(template);
    });
  }

  function cancelCreation() {
    setCreating(undefined);
    setError("");
  }

  function refreshDrop(id: string) {
    refreshLocation(id);
    const team = teams.find((item) => item.id === id);
    if (team) refreshProject(team);
  }

  function revealDrop(folder: Target) {
    setReveal(folder);
    showSidebar(true);
    refreshDrop(folder.root.id);
  }

  const drops = useSidebarDrops(
    locations,
    (locations) => update({ locations }),
    (key, names, inBook) => {
      arrangeEntries(key, names);
      if (inBook) book?.setOrder("manual");
    },
    moveEntry,
  );
  function moveEntry(source: Target, folder: Target, directory: boolean, copy: boolean, newName?: string) {
    if (gitBlocked || pending.current) return;
    if (copy) {
      incoming.current.push({ copy: source, folder });
      return openIncoming();
    }
    void run(async () => {
      const before = fullPath(source);
      if (current && withinPath(current, before) && reviewing)
        throw Error("Finish reviewing assistant changes before moving this file.");
      if (directory && locations.some((root) => withinPath(root.path, before)))
        throw Error("Disconnect the location inside this folder before moving it.");
      const target = inFolder(newName ?? source.path, folder);
      const after = fullPath(target);
      if (before === after) return setCreating(undefined);
      if (tabs.some((item) => item.file && withinPath(fullPath(item.file), after)))
        throw Error("A file at the destination is already open. Close it before moving.");
      await invoke("move_folder_file", {
        id: source.root.id,
        path: source.path,
        folder: folder.path,
        ...(newName && { newName }),
        ...(directory && { directory }),
        ...(source.root.id !== folder.root.id && { destinationId: folder.root.id }),
      });
      if (current && withinPath(current, before)) {
        selectFolder(undefined);
        setJustSaved(movedPath(current, before, after));
      } else {
        selectFolder((item) => item && movedTarget(item, source, target));
      }
      setTabs((all) =>
        all.map((item) => {
          if (item.file) {
            const file = movedTarget(item.file, source, target);
            if (file === item.file) return item;
            const bookPath = directory && file.bookPath !== undefined
              ? movedPath(file.bookPath, source.path, target.path)
              : newName ? file.bookPath : undefined;
            file.bookPath = !bookPath || file.path.startsWith(`${bookPath}/`) ? bookPath : undefined;
            return { ...item, file };
          }
          if (item.folder)
            return { ...item, folder: movedTarget(item.folder, source, target) };
          if (item.origin) {
            const beside = movedTarget(item.origin.beside, source, target);
            return { ...item, origin: { ...item.origin, beside } };
          }
          return item;
        }),
      );
      if (git?.root?.id === source.root.id) setGit(undefined);
      attachNotes(before, after);
      movePhotoFrames(before, after, directory);
      moved(source, target, directory);
      if (source.root.id !== folder.root.id) refreshDrop(source.root.id);
      revealDrop(folder);
      if (newName) setCreating(undefined);
      setShared(newName
        ? `Renamed ${basename(source.path)} to ${newName}`
        : `Moved ${basename(source.path)} to ${folder.path || basename(folder.root.path)}`,
      );
    });
  }

  // Finder and native drops can arrive while a picker or save is running.
  const [dailyRoot, setDailyRoot] = useState<Location>();
  useEffect(() => {
    if (!dailyRoot || pending.current) return;
    setDailyRoot(undefined);
    if (!dirty && !reviewing && !incoming.current.length) daily(dailyRoot);
  }, [dailyRoot, busy]);
  const openIncoming = useEffectEvent((launch = false) => {
    if (pending.current || gitBlocked || creating || adding) return;
    const resume =
      launch &&
      !file &&
      (!dirty || !!tab.recovered) &&
      !reviewing &&
      !session &&
      !document.querySelector("dialog[open]");
    const restored = resume ? workspace.openDocuments : [];
    if (resume && !incoming.current.length)
      setDailyRoot(
        locations.find((item) => item.id === workspace.dailyLocation),
      );
    if (!incoming.current.length && !restored.length) return;
    // A note opens its own draft. Finish each tab change before the next batch.
    const first = incoming.current[0];
    if (first && "note" in first) {
      incoming.current.shift();
      void run(async () => {
        if (!(await canLeave([]))) return;
        setSettings(undefined);
        startDraft(undefined, undefined, first.note);
      });
      return;
    }
    const nextNote = incoming.current.findIndex((item) => "note" in item);
    const items = incoming.current.splice(
      0,
      nextNote < 0 ? incoming.current.length : nextNote,
    );
    void run(async () => {
      const folders = items.flatMap((item) =>
        "location" in item ? [item.location] : [],
      );
      const files = items.filter((item) => "root" in item);
      if (folders.length) addLocations(folders);
      const copied = new Map<string, Target>();
      const errors: string[] = [];
      for (const item of items) {
        if ("error" in item) errors.push(item.error);
        if (!("copy" in item)) continue;
        const { copy, folder } = item;
        try {
          const { content } = await readFile(copy);
          const { root, path } = inFolder(copy.path, folder);
          await invoke("save_folder_file", {
            id: root.id,
            path,
            content,
            version: null,
          });
          copied.set(root.id, folder);
        } catch (cause) {
          errors.push(`Couldn’t copy ${copy.path}. ${String(cause)}`);
        }
      }
      for (const folder of copied.values()) {
        revealDrop(folder);
        setShared(`Copied to ${folder.path || basename(folder.root.path)}`);
      }
      await openMany(files, restored);
      if (errors.length) setError(errors.join(" "));
    });
  });

  useEffect(() => {
    if (!gitBlocked && !creating && !adding) openIncoming();
  }, [gitBlocked, creating, adding]);
  const launching = useRef(true);
  const receiving = useRef(Promise.resolve());
  const shareable = !home && canShareDraft && !isMdx(name) && !isCanvas(name) && (!!id || !file);
  const { size } = workspace;
  const pin = file ? () => togglePin(file) : undefined;
  const pinned = file && isPinned(file);
  const reload = file ? () => void run(() => open(file, true)) : undefined;
  const arrange = () => void run(agent ? restoreWindows : askAgent);
  useMenuCommands(
    {
      "next-document":
        tabs.length > 1 && (() => selectTab((index + 1) % tabs.length)),
      "previous-document":
        tabs.length > 1 &&
        (() => selectTab((index + tabs.length - 1) % tabs.length)),
      pin: !board && pin &&
        !reviewing && [pinned ? "Unpin Document" : "Pin Document", pin],
      reload: !board && !reviewing && reload,
      history: !board && repository && !reviewing && (() => history()),
      publish: !board && canPublish && projectFile && (() => sync(projectFile.root)),
      agent: mac && [agent ? "Restore Windows" : "Ask Agent…", arrange],
      "share-draft": !board && shareable &&
        !reviewing && [
          live
            ? "Pause MCP for This Draft"
            : id
              ? "Resume MCP for This Draft"
              : "Share Draft with MCP…",
          sharing.toggle,
        ],
      larger:
        size !== "Large" &&
        (() => update({ size: size === "Small" ? "Standard" : "Large" })),
      smaller:
        size !== "Small" &&
        (() => update({ size: size === "Large" ? "Standard" : "Small" })),
    },
    commands,
  );
  const menuSticky = useRef<string>(undefined);
  function stickyAction(action: string) {
    const note = stickies.all.find((item) => item.id === menuSticky.current);
    menuSticky.current = undefined;
    if (!board || !note || pending.current || document.querySelector("dialog[open]")) return;
    if (action === "open") return void run(() => openSticky(note.id));
    if (action === "delete") return void run(async () => {
      if (await confirmNoteDeletion()) storeNote(note, note, true);
    });
    const text = noteText(note);
    if (!text) return;
    if (action === "copy") return void run(() => copyText(text));
    if (action === "save") return exportNote(text);
    if (action === "draft") {
      incoming.current.push({ note: text });
      openIncoming();
    }
  }
  const menuRow = useRef<
    | { target: OpenTarget; directory: boolean; settings?: () => void }
    | { draft: string }
    | undefined
  >(undefined);
  function sidebarMenu(
    event: React.MouseEvent,
    target: OpenTarget | string,
    directory = false,
    settings?: () => void,
  ) {
    if (!isTauri()) return;
    event.preventDefault();
    if (pending.current || reviewing || gitBlocked) return;
    menuRow.current = typeof target === "string"
      ? { draft: target }
      : { target, directory, settings };
    const kind = typeof target === "string" ? "draft"
      : settings ? "location" : directory ? "folder"
      : connectedFile(locations, target) ? "file" : "loose";
    void invoke("sidebar_context_menu", {
      kind,
      pinned: typeof target !== "string" && !directory && isPinned(target),
    }).catch((cause) => setError(String(cause)));
  }

  const [pdfTarget, setPdfTarget] = useState<string>();
  useEffect(() => {
    if (!pdfTarget || busy || diskCheck) return;
    // Let the selected document mount and register its own export command.
    const frame = requestAnimationFrame(() => {
      setPdfTarget(undefined);
      if (!home && (current ?? temporary) === pdfTarget && !reviewing)
        commands.get("export-pdf")?.();
    });
    return () => cancelAnimationFrame(frame);
  }, [pdfTarget, busy, diskCheck, home, current, temporary, reviewing, commands]);

  function openTabFor(target: Target) {
    return tabs.find((item) => item.file && fullPath(item.file) === fullPath(target));
  }
  async function contents(target: Target) {
    return openTabFor(target)?.draft ?? (await readFile(target)).content;
  }
  async function copyText(text: string) {
    if (mac) await invoke("copy_sidebar_text", { text });
    else await navigator.clipboard.writeText(text);
    setShared("Copied to clipboard");
  }
  async function deleteDocument(target: Target) {
    const { root, path } = target;
    const item = openTabFor(target);
    const version = item?.file?.version ?? (await readFile(target)).version;
    const label = mac ? "Move to Trash" : "Delete permanently";
    const question = mac
      ? `Move “${fullPath(target)}” to the Trash?`
      : `Permanently delete “${fullPath(target)}”?`;
    const warning = item && edited(item) ? " Unsaved changes will be discarded." : "";
    if (!(await confirm(question + warning, {
      title: label, kind: "warning", okLabel: label, cancelLabel: "Cancel",
    }))) return;
    await invoke("delete_folder_file", { id: root.id, path, version });
    const keep = (file: Target) => fullPath(file) !== fullPath(target);
    update({
      recent: recent.filter(keep),
      pins: workspace.pins.filter(keep),
      books: workspace.books.map((book) => book.id === root.id && book.page === path ? { ...book, page: "" } : book),
    });
    if (item) removeTabs(tabs.filter((other) => other !== item));
    if (git?.root?.id === root.id) setGit(undefined);
    refreshDrop(root.id);
    setShared(mac ? `Moved ${basename(path)} to Trash` : `Deleted ${basename(path)}`);
  }
  function sidebarAction(action: string) {
    const row = menuRow.current;
    menuRow.current = undefined;
    if (!row || reviewing || pending.current || document.querySelector("dialog[open]")) return;
    if ("draft" in row) {
      const item = drafts.find((item) => item.temporary === row.draft);
      if (!item) return;
      if (action === "copy") return void run(() => copyText(item.draft));
      if (action === "close") return void run(async () => {
        if (await canLeave([item])) removeTabs(tabs.filter((other) => other !== item));
      });
      selectTab(tabs.indexOf(item));
      if (action === "pdf") setPdfTarget(item.temporary);
      return;
    }
    const { target, directory, settings } = row;
    if (action === "settings") return settings?.();
    if (action === "finder") return void run(() => invoke("show_in_finder", { id: target.root.id, path: target.path }));
    if (action === "new-canvas") return newDocument(blankCanvas, target);
    if (action === "new" || action === "new-csv") return newDocument(action === "new-csv" ? blankCsv : undefined, target);
    if (action === "path") return void run(() => copyText(target.path ? fullPath(target) : target.root.path));
    if (action === "pin") return togglePin(target);
    if (action === "copy") return void run(async () => copyText(await contents(target)));
    if (action === "open" || action === "pdf") return void run(async () => {
      if (await open(target) && action === "pdf") setPdfTarget(fullPath(target));
    });
    const source = connectedFile(locations, target);
    if (!source?.path) return;
    if (action === "delete" && !directory) return void run(() => deleteDocument(source));
    if (action === "rename" || action === "duplicate") {
      setError("");
      setCreating({
        initial: parentFolder(source),
        entry: { source, directory, action: action === "rename" ? "Rename" : "Duplicate" },
      });
    }
  }

  const recentPaths = JSON.stringify(recent.map(fullPath));
  useEffect(() => {
    if (isTauri())
      void invoke("update_menu", { recent: JSON.parse(recentPaths) }).catch(
        console.error,
      );
  }, [recentPaths]);
  useEditorActions(
    workspaceElement,
    (action) => {
      if (action.startsWith("unfloat:")) {
        patchTab({ floating: false }, action.slice("unfloat:".length));
        return;
      }
      if (action.startsWith("draft:")) {
        const next = tabs.findIndex((item) => item.temporary === action);
        if (next >= 0) selectTab(next);
        return;
      }
      if (action.startsWith("note:")) {
        incoming.current.push({ note: action.slice(5) });
        openIncoming();
        return;
      }
      if (gitBlocked && action !== "incoming") return;
      if ((creating || adding) && action !== "incoming" && action !== "quit")
        return;
      if (board && ["save", "save-as", "small-window", "find"].includes(action)) return;
      if (action.startsWith("board:")) return stickyAction(action.slice("board:".length));
      if (action.startsWith("sidebar:")) return sidebarAction(action.slice("sidebar:".length));
      const command = commands.get(action);
      if (command) {
        if (!busy && !document.querySelector("dialog[open]")) command();
        return;
      }
      if (action.startsWith("recent:")) {
        const target = recent[Number(action.slice(7))];
        if (target) void run(() => open(target));
        return;
      }
      if (action === "small-window") return floatDocument();
      if (git && action !== "incoming" && action !== "sidebar")
        setGit(undefined);
      if (action === "incoming") {
        // Keep native grant replies in drop order, even if a folder opens a permission dialog.
        receiving.current = receiving.current
          .then(() => invoke<NativeItem[]>("incoming_files"))
          .then((files) => {
            const launch = launching.current;
            launching.current = false;
            for (const item of files) {
              const folder = item.position && drops.destination(item.position);
              if ("cancelled" in item) continue;
              if (!("root" in item)) incoming.current.push(item);
              else {
                const { root, path } = item;
                incoming.current.push(
                  folder ? { copy: { root, path }, folder } : { root, path },
                );
              }
            }
            openIncoming(launch);
          })
          .catch((cause) => setError(String(cause)));
      }
      if (action === "save" || action === "save-as")
        void run(() => save(action), true);
      if (action === "new-canvas") newDocument(blankCanvas);
      if (action === "new" || action === "new-csv")
        newDocument(action === "new-csv" ? blankCsv : undefined);
      if (action === "open") pick();
      if (action === "close-tab" && !document.querySelector("dialog[open]"))
        closeTab();
      if (action === "add-location") addLocation();
      if (action === "settings" || action === "check-updates")
        setSettings({ section: action === "check-updates" ? "Updates" : "App theme" });
      if (action === "check-updates") void updater.perform("check");
      if (action === "sidebar") showSidebar(!sidebar);
      if (action === "standard") update({ size: "Standard" });
      if (action === "mcp") setMcp(true);
      if (action === "sticky-board") showBoard();
      if (action === "capture")
        void invoke("open_note", { id: null }).catch((cause) =>
          setError(String(cause)),
        );
      if (action === "welcome" || action === "help")
        void run(async () => {
          if (!(await canLeave([]))) return;
          const note =
            action === "welcome"
              ? desktopWelcome
              : { name: "Beepky Help.md", content: guide };
          addTab(newTab(undefined, note));
        });
      if (action === "find" && !home && !reviewing) {
        setSearch(undefined);
        if (window.innerWidth < 760) showSidebar(false);
        setFindRequest({});
      }
      if (action === "search" || action === "files") setSearch(action);
      if (action === "quit")
        void run(async () => {
          if (await canLeave(tabs, reviewing, true)) await invoke("quit");
        });
    },
    setError,
  );
  useEffect(() => {
    if (isTauri()) void getVersion().then(setVersion, console.error);
  }, []);

  function pick() {
    void run(async () => {
      const files = await invoke<(Target | { error: string })[]>("open_file");
      await openMany(files.filter((item) => "root" in item));
      const errors = files.flatMap((item) =>
        "error" in item ? [item.error] : [],
      );
      if (errors.length) setError(errors.join(" "));
    });
  }
  function locationHome(root: Location) {
    const files = new Map<string, Target>();
    const saves: { target: Target; at: number }[] = [];
    for (const item of [...recent, ...workspace.openDocuments]) {
      const target = connectedFile(locations, item);
      if (target?.root.id !== root.id) continue;
      files.set(target.path, target);
      if ("savedAt" in item && item.savedAt)
        saves.push({ target, at: item.savedAt });
    }
    const localDrafts = drafts.filter(
      (item) => (item.folder ?? item.origin?.beside)?.root.id === root.id,
    );
    const previous = overview?.previous;
    const newActivity = previous && (
      saves.some(({ at }) => at > previous.at) ||
      (project && previous.branch !== undefined && (
        previous.branch !== project.branch ||
        previous.head !== project.head ||
        (project.behind > 0 && previous.tip !== project.tip) ||
        project.changes.length > (previous.changes ?? 0)
      ))
    );
    const step = project && gitNextStep(
      project,
      gitFile?.root.id === root.id && edited(tab),
      anyDirty || reviewing,
      activeTeam?.checkFailed,
    );
    const details = project && [
      syncStatus(project),
      project.changes.length > 0 &&
        `${project.changes.length} changed ${project.changes.length === 1 ? "file" : "files"}`,
      project.origin && (lastCheck ?? "Remote not checked this session"),
    ].filter(Boolean).join(" · ");
    function fileRow(target: Target, savedAt?: number) {
      return (
        <button
          key={target.path}
          title={fullPath(target)}
          onClick={() => void run(() => open(target))}
        >
          {savedAt ? <Save /> : isCanvas(target.path) ? <Whiteboard /> : isCsv(target.path) ? <Table /> : <Note />}
          <span>
            {savedAt ? target.path : isCsv(target.path) ? basename(target.path) : (
              <SavedPageTitle
                file={target}
                source={desktopLibrary}
                revision={revision + (locationRevisions.get(root.id) ?? 0)}
              />
            )}
          </span>
          {savedAt ? (
            <small>
              {new Date(savedAt).toLocaleString(undefined, {
                dateStyle: "medium",
                timeStyle: "short",
              })}
            </small>
          ) : unsaved.has(fullPath(target)) && <small>Unsaved</small>}
        </button>
      );
    }
    return (
      <section
        className="md-page md-location-home"
        key={root.id}
        aria-label="Location overview"
      >
        <header data-tauri-drag-region>
          <button
            onClick={closeTab}
            aria-label="Back to document"
            title={`Back to ${name} (⌘W)`}
          >
            <X />
          </button>
        </header>
        <div className="md-preference-body">
          <div className="md-location-heading">
            <h1>
              <button
                className="md-heading-icon"
                aria-label="Change location icon"
                aria-haspopup="dialog"
                onClick={() => setEditingIcon(true)}
              >
                {locationIcon(root, workspace.books)}
              </button>
              {rootName(root)}
            </h1>
            {repository && (
              <div role="group" aria-label="Location actions">
                {trusted ? (
                  <>
                    <button
                      aria-label={project ? `Git tools for ${project.branch}` : "Git tools"}
                      aria-description={details}
                      title={details ? `Git tools · ${details}` : "Git tools"}
                      onClick={() => sync(root, true)}
                    >
                      <GitBranch /> <span>{project?.branch || "Git tools"}</span>
                    </button>
                    {step && (
                      <button
                        className="md-publish-button"
                        aria-haspopup="dialog"
                        onClick={() => sync(root)}
                      >
                        {step}
                      </button>
                    )}
                  </>
                ) : (
                  <button onClick={() => sync(root)} aria-haspopup="dialog">
                    <GitIcon /> Trust Git…
                  </button>
                )}
              </div>
            )}
          </div>
          <p>{root.path}</p>
          <section aria-label="Continue working">
            <h2>Continue working</h2>
            {localDrafts.map((item) => (
              <button
                key={item.temporary}
                onClick={() => selectTab(tabs.indexOf(item))}
              >
                {isCanvas(tabName(item)) ? <Whiteboard /> : <Note />} <span>{documentLabel(tabName(item))}</span> <small>Draft</small>
              </button>
            ))}
            {[...files.values()].slice(0, 5).map((target) => fileRow(target))}
            {!files.size && !localDrafts.length && (
              <button onClick={() => newDocument(undefined, { root, path: "" })}>
                <SquarePen /> Create a document
              </button>
            )}
          </section>
          {(trusted || saves.length > 0) && <section aria-label="Changes" className="md-activity">
            <div className="md-changes-heading">
              <h2>Changes</h2>
              {newActivity && <small role="status">New since last view</small>}
              {trusted && (
                <button onClick={() => history()} aria-haspopup="dialog">
                  View all
                </button>
              )}
            </div>
            {trusted ? (
              project && (
                <Timeline
                  activity="summary"
                  commits={project.activity}
                  profiles={hasMultipleAuthors(project) ? activeTeam?.profiles : undefined}
                  select={(commit, path) =>
                    setGit({
                      root,
                      path: "",
                      folder: true,
                      snapshot: { commit, path },
                    })
                  }
                />
              )
            ) : (
              saves
                .sort((a, b) => b.at - a.at)
                .slice(0, 5)
                .map(({ target, at }) => fileRow(target, at))
            )}
          </section>}
          {newLocations.includes(root.id) && (
            <section>
              <h2>Writing space</h2>
              <div className="md-options">
                <WritingSettings
                  workspace={workspace}
                  update={update}
                  locationPath={root.path}
                  locationOnly
                />
              </div>
            </section>
          )}
        </div>
      </section>
    );
  }
  function autosaveSetting(id: string) {
    return (
      <>
        <h3>Saving</h3>
        <div className="md-options">
          <label>
            Autosave edits in this location
            <input
              type="checkbox"
              checked={locations.find((root) => root.id === id)?.autosave === true}
              onChange={(event) => {
                const autosave = event.target.checked;
                if (!autosave) {
                  setTabs((all) => all.map((item) =>
                    item.autosaveAt && connectedFile(locations, item.file)?.root.id === id
                      ? { ...item, autosaveAt: undefined }
                      : item,
                  ));
                }
                update({ locations: locations.map((root) => root.id === id ? { ...root, autosave } : root) });
              }}
            />
          </label>
          <p>Save after a pause. Assistant edits and restored versions still need Save. Nothing is published.</p>
        </div>
      </>
    );
  }
  const toggle = sidebar ? "Hide locations" : "Show locations";
  const updateButton = updater.offer && (
    <button
      className="md-app-update"
      aria-label={updateLabel}
      title={`${updateLabel} · Beepky ${updater.offer.version}`}
      aria-haspopup="dialog"
      onClick={() => setSettings({ section: "Updates" })}
    >
      {sidebar ? <CircleArrowUp /> : <ArrowDownCircle />}
      {!sidebar && viewport < 760 && <span>{updateLabel}</span>}
    </button>
  );
  const documentName = (
    <strong
      className="md-document-name"
      aria-current={location ? "page" : undefined}
      title={current ?? name}
      data-tauri-drag-region
    >
      <span data-tauri-drag-region>{name}</span>
      {dirty && (
        <i role="img" aria-label="Unsaved changes" title="Unsaved changes" />
      )}
    </strong>
  );
  const narrow = viewport < 600;
  const agentAction = mac && (
    <button
      aria-label={agent ? "Restore windows" : "Ask agent"}
      aria-haspopup={agent || rememberedAgent ? undefined : "dialog"}
      title={
        agent
          ? `Restore Beepky and ${agent}`
          : rememberedAgent
            ? `Arrange Beepky and ${rememberedAgent.name}`
            : "Ask agent"
      }
      onClick={arrange}
    >
      {agent ? <PanelsLeftRight /> : <MessageSquare />}
      {narrow && <span>{agent ? "Restore windows" : "Ask agent"}</span>}
    </button>
  );
  return (
    <main
      className="md-app"
      onClick={dismissBackdrop}
      data-desktop=""
      data-size={workspace.size}
      data-width={workspace.width}
      {...writingAttributes(writing, pageIcon)}
      aria-busy={busy}
    >
      <div
        className="md-workspace"
        ref={workspaceElement}
        inert={busy || gitBlocked}
        style={{ "--sidebar-width": `${rail}px` } as CSSProperties}
      >
        <div className="md-tools" data-tauri-drag-region>
          <button
            aria-label={toggle}
            title={`${toggle} (⌘E)`}
            aria-keyshortcuts="Meta+E"
            aria-expanded={sidebar}
            onClick={() =>
              void transitionLocations(() => showSidebar(!sidebar))
            }
          >
            <PanelLeft />
          </button>
          {!sidebar && viewport >= 760 && updateButton}
          <SearchButton onClick={() => setSearch("search")} />
          <button
            aria-label="New document"
            title={
              destination
                ? `New document in ${destination.path || destination.root.path} (⌘N)`
                : "New document (⌘N)"
            }
            aria-keyshortcuts="Meta+N"
            onClick={() => newDocument()}
          >
            <SquarePen />
          </button>
        </div>
        {sidebar && viewport >= 760 && (
          <SidebarDivider
            width={rail}
            max={maxRail}
            reset={defaultSidebarWidth}
            resize={(sidebarWidth) => {
              setBrowsing(true);
              update({ sidebarWidth });
            }}
          />
        )}
        {sidebar && (
          <Sidebar
            autosave={autosaveSetting}
            locationProps={drops.locationProps}
            recentDrafts={drafts
              .flatMap((item, i) => {
                if (home || board ? item.placeholder && !edited(item) : item === tab)
                  return [];
                const label = tabName(item);
                return (
                  <button
                    key={item.temporary}
                    data-nav-item=""
                    title={`Switch to ${label}`}
                    onContextMenu={(event) => sidebarMenu(event, item.temporary)}
                    aria-description={
                      unsaved.has(item.temporary)
                        ? "Unsaved changes"
                        : undefined
                    }
                    onClick={() => selectTab(tabs.indexOf(item))}
                  >
                    {isCanvas(label) ? <Whiteboard /> : isCsv(label) ? <Table /> : <Note />}
                    <span>{label}</span>
                    <small>
                      {drafts.length > 1 ? `Draft ${i + 1}` : "Draft"}
                    </small>
                  </button>
                );
              })
              .reverse()}
            activeLocation={location?.id}
            footer={
              <footer className="md-sidebar-footer">
                <button aria-current={board ? "page" : undefined} onClick={showBoard}>
                  <span>Sticky board</span>
                  {stickies.all.length}
                  <ChevronRight />
                </button>
                <div>
                  <button
                    aria-label="Open settings"
                    title="Settings (⌘,)"
                    aria-haspopup="dialog"
                    onClick={() => setSettings({ section: "App theme" })}
                  >
                    <SettingsIcon />
                  </button>
                  <button
                    aria-label="Git tools"
                    title={noteRoot ? `Git tools for ${rootName(noteRoot)}` : "Select a location to use Git tools"}
                    disabled={!noteRoot || reviewing}
                    onClick={() => noteRoot && sync(noteRoot, true)}
                  >
                    <GitBranch />
                  </button>
                  <button
                    aria-label="New floating note"
                    title="New floating note"
                    onClick={() => void openSticky().catch((cause) => setError(String(cause)))}
                  >
                    <StickyNote />
                  </button>
                  <button
                    aria-label="MCP hotspot"
                    title="MCP hotspot"
                    aria-haspopup="dialog"
                    onClick={() => setMcp(true)}
                  >
                    <Hotspot />
                  </button>
                  {updateButton}
                </div>
              </footer>
            }
            locationRevisions={locationRevisions}
            teams={teams}
            gitTools={(root) => sync(root, true)}
            toggleUpdates={(id) =>
              setTeam(
                id,
                (old) =>
                  old && {
                    ...old,
                    keepUpdated: !old.keepUpdated,
                    checkFailed: false,
                  },
              )
            }
            stopTrust={(id) => void run(() => setTrust(id, false))}
            repositories={repositories}
            workspace={workspace}
            update={update}
            nav={{
              contextMenu: sidebarMenu,
              disclosure,
              current: board ? undefined : current,
              unsaved,
              currentIcon: pageIcon,
              reveal,
              clearReveal: () => setReveal(undefined),
              reconnect: (root) => void run(() => pickFolder({ reconnect: root.path })),
              drops,
              selectedFolder,
              selectFolder,
              overviewId: board ? undefined : overviewId,
              overview: (root) => {
                if (root.id === overviewId) {
                  setBoard(false);
                  if (viewport < 760) showSidebar(false);
                  return;
                }
                void run(async () => {
                  if (await canLeave([])) showOverview(root);
                });
              },
              createIn: (folder) => newDocument(undefined, folder),
              team: tree,
              toggleChanges: () =>
                setTeam(team.id, (old) => old && { ...old, only: !old.only }),
              book,
              books: workspace.books,
              resume: (root, bookmark) =>
                void run(async () => open(await resumeBook(root, bookmark))),
              docs: workspace.docs,
              hideEmpty: workspace.hideEmpty,
              revision,
              open: (target) => void run(() => open(target)),
            }}
            add={addLocation}
            pick={pick}
            remove={(root) => void run(() => disconnect(root))}
          />
        )}
        {tabs.map(
          (item) =>
            item.floating && (
              <DocumentLink
                key={item.temporary}
                id={draftId(item)}
                draft={item.draft}
                markdown={!isCsv(tabName(item)) && !isMdx(tabName(item)) && !isCanvas(tabName(item))}
                revision={item.noteRevision}
                locked={busy || (item === tab && reviewing)}
                edit={(text) => {
                  if (pending.current && !saving) return false;
                  if (item === tab) sharing.edited();
                  patchTab(
                    {
                      ...userEdit(item, sourceEdit(item.draft, text)),
                      noteRevision: (item.noteRevision ?? 0) + 1,
                    },
                    item.temporary,
                  );
                  return true;
                }}
              />
            ),
        )}
        {board && (
          <StickyBoard
            notes={stickies.all}
            document={home ? undefined : current ?? temporary}
            location={noteRoot?.path}
            drafts={new Map(drafts.map((item) => [item.temporary, tabName(item)]))}
            open={openSticky}
            contextMenu={(note) => {
              if (pending.current) return;
              menuSticky.current = note.id;
              void invoke("sticky_context_menu", { hasText: !!noteText(note) })
                .catch((cause) => setError(String(cause)));
            }}
            close={closeTab}
          />
        )}
        <DesktopMenu value={reviewing ? null : commands}>
          <FileImageLoader.Provider value={loadImage}>
            <Activity mode={board ? "hidden" : "visible"}>
            {home ? locationHome(home) : <DocumentEditor
              session={session}
              canvasTheme={canvasTheme}
              noteRevision={tab.noteRevision}
              view={tab.view}
              pageIcon={pageIcon}
              position={file && readingPosition(file)}
              notes={{
                document: current ?? temporary,
                ...stickies,
                export: exportNote,
                fail: setError,
              }}
              name={name}
              newCsv={newCsv}
              capture={!file && !draft && !tab.template && !dirty ? capture : undefined}
              breadcrumbs={
                !file && !draftTarget && !dirty && !newCsv && !isCanvas(name) ? (
                  <strong data-tauri-drag-region>
                    <img
                      className="md-keycap"
                      src={icon}
                      width="23"
                      height="23"
                      alt="Beepky"
                    />
                    {name}
                  </strong>
                ) : breadcrumb && location ? (
                  <Breadcrumbs
                    target={breadcrumb}
                    icon={locationIcon(location, workspace.books, book)}
                    reveal={(folder) => {
                      setReveal(folder);
                      selectFolder(folder);
                      showSidebar(true);
                    }}
                  >
                    {documentName}
                  </Breadcrumbs>
                ) : (
                  documentName
                )
              }
              navigation={
                book &&
                (!sidebar || both) && (
                  <PageNavigation
                    key={`${book.root.id}\0${book.path}`}
                    disclosure={disclosure}
                    drops={drops}
                    contextMenu={sidebarMenu}
                    book={book}
                    unsaved={unsaved}
                    currentIcon={pageIcon}
                    team={tree}
                    history={activity}
                    open={(target) => void run(() => open(target))}
                  />
                )
              }
              authors={repository && !reviewing ? history : undefined}
              outlinePreference={
                outlineKey
                  ? {
                      visible: workspace.expanded[outlineKey] ?? true,
                      change: (visible) =>
                        disclosure.setExpanded(outlineKey, visible),
                    }
                  : undefined
              }
              findRequest={busy ? undefined : findRequest}
              jump={jump}
              onLink={(href, wiki) => void run(() => follow(href, wiki))}
              value={draft}
              onChange={(next) => {
                sharing.edited();
                patchTab(userEdit(tab, next));
              }}
              review={
                live && reviewing
                  ? {
                      proposal: reviewText,
                      newName: live.newName,
                      changes: live.changes,
                      discard: live.preview ? sharing.edited : sharing.reset,
                      accept: live.preview
                        ? undefined
                        : () => {
                            if (live.newName) {
                              startDraft(
                                isCsv(live.newName) ? blankCsv : undefined,
                                live.newName,
                                reviewText,
                              );
                              sharing.share(live.id);
                            } else replaceDraft(reviewText);
                            setError("");
                          },
                    }
                  : undefined
              }
              publishAction={
                showPublish &&
                projectFile && (
                  <button
                    className="md-publish-button"
                    aria-haspopup="dialog"
                    title="See what will be shared before publishing"
                    onClick={() => sync(projectFile.root)}
                  >
                    Publish
                  </button>
                )
              }
              saveActions={
                <>
                  {!narrow && agentAction}
                  <span className="md-save-status" aria-live="polite">
                    {saving
                      ? ""
                      : dirty
                        ? "Unsaved"
                        : file
                          ? (gitStatus ?? "Saved")
                          : ""}
                  </span>
                  <button
                    aria-label="Open in small window"
                    title="Open in small window (⇧⌘K)"
                    aria-keyshortcuts="Shift+Meta+K"
                    onClick={floatDocument}
                  >
                    <PictureInPicture2 />
                  </button>
                </>
              }
              actions={{
                newCsv: () => newDocument(blankCsv),
                newCanvas: () => newDocument(blankCanvas),
                saveAs: () => void run(() => save("save-as"), true),
                saveCopy: () => void run(() => save("copy")),
                settings: () => setSettings({ section: "App theme" }),
                focus: workspace.writingFocus,
                toggleFocus: () =>
                  update({
                    writingFocus: workspace.writingFocus ? "" : "Dim others",
                  }),
                exitFocus: () => update({ writingFocus: "" }),
                narrow,
                save: (dirty || saving) && (
                  <button
                    className="md-save"
                    disabled={saving}
                    title="Save on this device (⌘S)"
                    aria-keyshortcuts="Meta+S"
                    onClick={() => void run(save, true)}
                  >
                    <Save /> {saving ? "Saving…" : "Save"}
                    <kbd aria-hidden="true">⌘S</kbd>
                  </button>
                ),
                pinned,
                pin,
                reload,
                extra: !sidebar && viewport < 760 && updateButton,
              }}
              fileActions={
                <>
                  <button onClick={showBoard}>
                    <StickyNote /> Sticky board
                  </button>
                  {narrow && agentAction}
                  <button onClick={closeTab} title="Close document (⌘W)">
                    <X /> Close document
                  </button>
                  {repository && (
                    <button
                      title="Git versions and team activity"
                      onClick={() => history()}
                    >
                      <GitIcon />
                      Version history…
                    </button>
                  )}
                  <button onClick={() => setMcp(true)}>
                    <Hotspot /> Install MCP…
                  </button>
                  {shareable && (
                    <button onClick={sharing.toggle}>
                      <Share />
                      {live
                        ? "Pause MCP for this draft"
                        : id
                          ? "Resume MCP for this draft"
                          : "Share draft with MCP…"}
                    </button>
                  )}
                </>
              }
            />}
            </Activity>
          </FileImageLoader.Provider>
        </DesktopMenu>
        {backupFailed && !error && !sharing.unavailable && (
          <div className="md-toast" role="alert">
            <CircleAlert aria-hidden="true" />
            <div>Draft recovery is incomplete. Save your changes before quitting.</div>
          </div>
        )}
        {!creating && (error || sharing.unavailable) && (
          <div className="md-toast" role="alert">
            <CircleAlert aria-hidden="true" />
            <div>
              {error || sharing.unavailable}
              {error && reload && (
                <button onClick={reload}>Reload from disk…</button>
              )}
            </div>
            <button
              aria-label="Dismiss"
              onClick={() => {
                if (actionError) setError("");
                else if (diskNotice) setDiskNotice("");
                else if (!home && tab.autosaveError) patchTab({ autosaveError: undefined });
                else sharing.dismiss();
              }}
            >
              <X />
            </button>
          </div>
        )}
      </div>
      {editingIcon && home && (
        <LocationSettings
          name="Location icon"
          location={home}
          autosave={autosaveSetting(home.id)}
          mcpEnabled={false}
          close={() => setEditingIcon(false)}
          save={(icon) => {
            update({ locations: withLocationIcon(workspace, home.id, icon) });
            setEditingIcon(false);
          }}
        />
      )}
      {adding && (
        <LocationDialog
          current={workspace.cloudLocation}
          close={() => setAdding(false)}
          connect={(drive) => {
            setAdding(false);
            void run(() => connectDrive(drive));
          }}
          browse={(directory) => {
            setAdding(false);
            void run(() => pickFolder(directory ? { directory } : undefined));
          }}
        />
      )}
      {creating && createIn && folders && (
        <dialog
          className="md-settings md-inspector"
          aria-labelledby="create-heading"
          ref={(node) => {
            if (node && !node.open) node.showModal();
          }}
          onCancel={(event) => {
            if (busy) event.preventDefault();
            else cancelCreation();
          }}
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const input = String(
                new FormData(event.currentTarget).get("filename"),
              ).trim();
              const name = input.includes(".") ? input : input + extension;
              if (
                !input || name.startsWith(".") || /[/\\:\p{Cc}]/u.test(name) ||
                (entry ? !name.endsWith(extension) : !name.toLowerCase().endsWith(extension))
              ) return setError(extension
                ? `Enter a filename ending in ${extension} without folders.`
                : "Enter a folder name without a path.");
              if (entry?.action === "Rename")
                return moveEntry(entry.source, createIn, entry.directory, false, name);
              void run(async () => {
                const content = entry ? await contents(entry.source) : template.content;
                await createDocument(inFolder(name, createIn), content);
                setCreating(undefined);
              });
            }}
          >
            <h2 id="create-heading">{entry ? `${entry.action} ${original}` : "New CSV"}</h2>
            <p>{createIn.path ? fullPath(createIn) : createIn.root.path}</p>
            <label>
              {entry?.directory ? "Folder name" : "Filename"}
              <input
                name="filename"
                required
                defaultValue={suggested}
                onFocus={({ currentTarget }) => {
                  if (entry && currentTarget.value.endsWith(extension))
                    currentTarget.setSelectionRange(0, currentTarget.value.length - extension.length);
                  else currentTarget.select();
                }}
                spellCheck={false}
                disabled={busy}
              />
            </label>
            {entry?.action !== "Rename" && folders.length > 1 && (
              <SelectField
                label="Destination"
                disabled={busy}
                value={fullPath(createIn)}
                options={Object.fromEntries(
                  folders.map((folder) => {
                    const { root, path } = folder;
                    const label = rootName(root);
                    const duplicate = locations.some(
                      (other) =>
                        other.id !== root.id && rootName(other) === label,
                    );
                    return [
                      fullPath(folder),
                      [duplicate ? root.path : label, path]
                        .filter(Boolean)
                        .join(" / "),
                    ];
                  }),
                )}
                onChange={(value) => {
                  setError("");
                  setCreating({
                    ...creating,
                    selected: folders.find((item) => fullPath(item) === value),
                  });
                }}
              />
            )}
            {actionError && <p role="alert">{actionError}</p>}
            <footer>
              <button type="button" disabled={busy} onClick={cancelCreation}>
                Cancel
              </button>
              <button disabled={busy}>{entry?.action ?? "Create"}</button>
            </footer>
          </form>
        </dialog>
      )}
      {search && (
        <SearchDialog
          locations={locations}
          recent={recent}
          local={tabs.flatMap((item, id) =>
            !item.file && edited(item) && (board || home || item !== tab)
              ? [{ id, name: tabName(item), content: item.draft, open: () => selectTab(id) }]
              : [],
          )}
          current={location?.id}
          mode={search}
          wikiFrom={projectFile?.path}
          docs={workspace.docs}
          setSearch={setSearch}
          open={(target) => {
            setSearch(undefined);
            void run(() =>
              typeof search === "object"
                ? open(linkedPage(target, book), false, search.anchor)
                : open(target),
            );
          }}
          add={() => {
            setSearch(undefined);
            addLocation();
          }}
        />
      )}
      {agentPicker && (
        <AskAgent
          icon={icon}
          rememberedId={rememberedAgent?.bundleId}
          initialError={agentPicker.error}
          close={() => setAgentPicker(undefined)}
          preferenceOnly={agentPicker.preferenceOnly}
          onChoose={agentChosen}
        />
      )}
      {mcp && <McpDialog close={() => setMcp(false)} />}
      {sharing.choosing && (
        <ShareDialog
          name={name}
          locations={locations}
          share={sharing.share}
          close={sharing.close}
        />
      )}
      {shared && (
        <div className="md-shared" role="status">
          {shared}
        </div>
      )}
      {git && (
        <GitDialog
          key={[git.root?.id, git.path, git.sync, git.folder].join("\0")}
          block={blockGit}
          shared={(message) => {
            setShared(message);
            if (window.innerWidth < 760) showSidebar(false);
            setGit(undefined);
          }}
          request={git}
          trusted={!!git.root && !!repositories.get(git.root.id)}
          setTrust={setTrust}
          team={teams.find((item) => item.id === git.root?.id)}
          setTeam={(update) => git.root && setTeam(git.root.id, update)}
          file={
            gitFile && tab.file && gitFile.root.id === git.root?.id && (!home || git.sync)
              ? {
                  ...gitFile,
                  justSaved: justSaved === fullPath(tab.file),
                  version: tab.file.version,
                  content: tab.file.content,
                  draft,
                }
              : undefined
          }
          locked={anyDirty || reviewing}
          save={() => save("git")}
          open={(path, reviewGit) => {
            if (git.root) {
              setGit(undefined);
              void run(() =>
                open({ root: git.root!, path }, false, undefined, reviewGit),
              );
            }
          }}
          restore={async (text, copyPath) => {
            if (!(await canLeave(copyPath ? [] : [tab]))) return;
            if (copyPath) {
              const next = newTab(
                undefined,
                isCanvas(copyPath) ? blankCanvas : isCsv(copyPath) ? blankCsv : undefined,
              );
              if (git.root)
                next.origin = {
                  beside: { root: git.root, path: copyPath },
                  name: isMdx(copyPath) ? "Untitled.mdx" : undefined,
                };
              addTab({ ...next, draft: text });
            } else {
              replaceDraft(text);
              setGit(undefined);
            }
            setError("");
          }}
          updated={() => refreshOpenFile(git.root!.id)}
          close={() => {
            if (window.innerWidth < 760 && projectFile) showSidebar(false);
            setGit(undefined);
          }}
        />
      )}
      {settings && (
        <Settings
          openTo={settings}
          chooseAgent={
            mac ? () => setAgentPicker({ preferenceOnly: true }) : undefined
          }
          locationPath={location?.path}
          documentPath={current && !isCsv(name) && !isMdx(name) ? current : undefined}
          icon={icon}
          version={version}
          updater={updater}
          installLocked={anyDirty || reviewing || saving || busy || !!git}
          install={() => void run(() => updater.perform("install"))}
          workspace={workspace}
          update={update}
          close={() => setSettings(undefined)}
        />
      )}
    </main>
  );
}
