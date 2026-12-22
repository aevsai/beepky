import {
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getVersion } from "@tauri-apps/api/app";
import mainIcon from "../src-tauri/icons/icon.png";
import previewIcon from "../src-tauri/icons/preview/icon.png";
import { listen } from "@tauri-apps/api/event";
import { confirm } from "@tauri-apps/plugin-dialog";
import {
  ArrowDownCircle,
  ChevronDown,
  Cloud,
  FileSearch,
  GitBranch,
  Plug,
  FolderOpen,
  Maximize2,
  MessageSquare,
  Minimize2,
  PanelsLeftRight,
  PanelLeft,
  Pin,
  PinOff,
  RotateCw,
  Save,
  Settings2,
  Share,
  SquarePen,
  Table2,
} from "lucide-react";
import { FileImageLoader } from "@beepky/ui/rich-editor";
import { isCsv } from "@beepky/ui/csv";
import { AskAgent } from "./AskAgent";
import { DocumentEditor, isMdx } from "./DocumentEditor";
import { SearchDialog } from "./SearchDialog";
import { GitDialog, type GitRequest } from "./GitDialog";
import {
  git as projectGit,
  teamTree,
  type Team,
  type SyncAction,
  type Profiles,
  type Project,
} from "./Versions";
import { ShareDialog, useSharedDraft } from "./SharedDraft";
import { navigationShortcuts } from "./navigation-shortcuts";
import { useUpdater } from "./useUpdater";
import {
  basename,
  Breadcrumbs,
  canShareDraft,
  fullPath,
  inICloudDrive,
  locationIcon,
  mac,
  McpDialog,
  PageNavigation,
  Settings,
  Sidebar,
  SidebarDivider,
  useBook,
  useWorkspace,
  type Location,
  type Listing,
  type OpenTarget,
  type Target,
} from "./Workspace";

const blankCsv = ",,\n,,\n,,\n";
type FileData = { content: string; version: string };
type Document = Target & FileData & { bookPath?: string };

function readFile({ root, path }: Target) {
  return invoke<FileData>("folder_files", { id: root.id, path, read: true });
}

function relativePath(document: string, path: string) {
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

export function App() {
  const { workspace, update, disclosure } = useWorkspace();
  const workspaceElement = useRef<HTMLDivElement>(null);
  useEffect(() => navigationShortcuts(workspaceElement.current!), []);
  const { locations, pins, recent, rememberedAgent } = workspace;
  const [small, setSmall] = useState(false);
  const [agentPicker, setAgentPicker] = useState<{ error?: string }>();
  const [agent, setAgent] = useState<string>();
  const [compactSidebar, setCompactSidebar] = useState(false);
  const [viewport, setViewport] = useState(window.innerWidth);
  useEffect(() => {
    const resize = () => setViewport(window.innerWidth);
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  const [browsing, setBrowsing] = useState(false);
  function showSidebar(visible: boolean) {
    if (small || agent) setCompactSidebar(visible);
    else {
      setBrowsing(visible);
      update({ sidebar: visible });
    }
  }
  function arranged(name: string, bundleId?: string | null) {
    if (bundleId !== undefined) {
      update({ rememberedAgent: bundleId ? { name, bundleId } : null });
    }
    setCompactSidebar(false);
    setAgent(name);
    setAgentPicker(undefined);
  }
  async function askAgent() {
    if (!rememberedAgent) return setAgentPicker({});
    const { name, bundleId } = rememberedAgent;
    try {
      await invoke("arrange_agent", { name, bundleId });
      arranged(name);
    } catch (error) {
      setAgentPicker({ error: String(error) });
    }
  }
  async function restoreWindows() {
    await invoke("restore_windows");
    setAgent(undefined);
  }
  function toggleWindow() {
    void run(async () => {
      setAgentPicker(undefined);
      if (agent) await restoreWindows();
      const compact = await invoke<boolean>("toggle_small_window");
      setCompactSidebar(false);
      setSmall(compact);
    });
  }
  const [settings, setSettings] = useState(false);
  const [version, setVersion] = useState("");
  const updater = useUpdater(version, workspace.updates, workspace.stream);
  const icon = updater.preview ? previewIcon : mainIcon;
  const updateLabel = updater.ready ? "Restart to update" : "Update available";
  const [mcp, setMcp] = useState(false);
  const [git, setGit] = useState<GitRequest>();
  // Trust and fetched branch state belong to the location, never to a loose file.
  const [teams, setTeams] = useState<Team[]>([]);
  const team = teams[0];
  function setTeam(id: string, update: React.SetStateAction<Team | undefined>) {
    setTeams((all) => {
      const current = all.find((item) => item.id === id);
      const next = typeof update === "function" ? update(current) : update;
      if (current === next) return all;
      const rest = all.filter((item) => item.id !== id);
      return next ? [next, ...rest] : rest;
    });
  }
  const photoLocation = team?.photos ? team.id : undefined;
  const publishedTip = team?.project.tip;
  useEffect(() => {
    if (!photoLocation) return;
    let active = true;
    function publish(profiles: Profiles, photoError?: string) {
      if (active && photoLocation)
        setTeam(photoLocation, (current) =>
          current?.photos &&
          current.id === photoLocation &&
          current.project.tip === publishedTip
            ? { ...current, profiles, photoError }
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
  function sync(root: Location, action?: SyncAction) {
    if (!pending.current)
      setGit({ root, path: "", folder: true, sync: action ?? "review" });
  }
  const outlineButton = useRef<HTMLButtonElement>(null);
  const [reveal, setReveal] = useState<Target>();
  const [jump, setJump] = useState<{ anchor: string }>();
  const [search, setSearch] = useState<
    "files" | "search" | { wiki: string; anchor?: string }
  >();
  const [findRequest, setFindRequest] = useState<{ query?: string }>();
  const [revision, setRevision] = useState(0);
  const [file, setFile] = useState<Document>();
  const [session, setSession] = useState(0);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const incoming = useRef<Target[]>([]);
  const [newCsv, setNewCsv] = useState(false);
  const [origin, setOrigin] = useState<{ beside: Target; name?: string }>();
  const [saving, setSaving] = useState(false);
  const dirty =
    !!origin?.name || (file?.content ?? (newCsv ? blankCsv : "")) !== draft;
  const name = file
    ? basename(file.path)
    : (origin?.name ?? (newCsv ? "Untitled.csv" : "Untitled"));
  const current = file && fullPath(file);
  const pinned = pins.some((item) => fullPath(item) === current);

  // Refresh listings, but never replace a draft or its undo history on focus.
  const [cloudRevision, setCloudRevision] = useState(0);
  const cloudFolders = locations.some((root) => inICloudDrive(root.path));
  useEffect(() => {
    const cloudFile = file && inICloudDrive(fullPath(file)) ? file : undefined;
    if (!cloudFile && !cloudFolders) return;
    let active = true;
    const check = async () => {
      if (pending.current) return;
      if (cloudFolders) setCloudRevision((value) => value + 1);
      if (!cloudFile) return;
      let notice: string;
      try {
        const { version } = await readFile(cloudFile);
        if (version === cloudFile.version) return;
        notice =
          "This file changed in iCloud Drive. Reload to see the changes or use Save as to keep your draft.";
      } catch (cause) {
        notice = `Couldn’t check iCloud Drive. ${String(cause)}`;
      }
      if (active && !pending.current) setError((message) => message || notice);
    };
    window.addEventListener("focus", check);
    return () => {
      active = false;
      window.removeEventListener("focus", check);
    };
  }, [file, cloudFolders]);

  // Finder and Save As issue file-only grants. Use an existing location for
  // navigation, never the loose file's parent or a similarly named sibling.
  const location =
    locations.find((root) => root.id === file?.root.id) ??
    locations
      .filter((root) => current?.startsWith(`${root.path}/`))
      .sort((a, b) => b.path.length - a.path.length)[0];
  const projectFile =
    location && current
      ? {
          root: { id: location.id, path: location.path },
          path: current.slice(location.path.length + 1),
          bookPath: file?.root.id === location.id ? file.bookPath : undefined,
        }
      : undefined;

  const id = projectFile?.root.id;
  const documentPath = projectFile?.path;
  const sharing = useSharedDraft(
    draft,
    name,
    isMdx(name) ? undefined : projectFile,
    dirty,
    pending,
    setError,
  );
  const { live } = sharing;
  const reviewText = live?.preview?.text ?? live?.proposal;
  const reviewing = reviewText !== undefined;
  const project = teams.find((item) => item.id === id)?.project;
  const changedPath = dirty && team?.id === id ? documentPath : undefined;
  const tree = useMemo(
    () => team && teamTree(team, changedPath),
    [team, changedPath],
  );
  function history(selection?: string) {
    if (!pending.current)
      setGit({
        root: projectFile?.root,
        path: documentPath ?? name,
        selection,
      });
  }
  const loadImage = useMemo(() => {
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
      const bytes = await invoke<ArrayBuffer>("read_image", { id, path });
      return new Blob([bytes], { type });
    };
  }, [id, documentPath]);
  const { book, rememberListing, resumeBook } = useBook(
    projectFile,
    workspace,
    location && inICloudDrive(location.path) ? revision + cloudRevision : revision,
    update,
  );
  // Reserve writing space on both sides of the window center, not the pane center.
  const maxRail = Math.min(420, Math.max(180, Math.floor(viewport / 2) - 190));
  const rail = Math.max(180, Math.min(workspace.sidebarWidth, maxRail));
  const both = viewport >= 720 + 2 * (rail + 224);
  const sidebar =
    small || agent
      ? compactSidebar
      : workspace.sidebar && (!book || both || browsing);

  // Native menu events can arrive before a disabled button has re-rendered.
  async function run(action: () => Promise<void>, writing = false) {
    if (pending.current) return;
    pending.current = true;
    setFindRequest(undefined);
    setBusy(!writing);
    setSaving(writing);
    setError("");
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

  async function canLeave() {
    return (
      (!dirty && !reviewing) ||
      confirm(
        reviewing
          ? `Discard the assistant proposal${dirty ? " and your unsaved changes" : ""} to ${name}?`
          : `Discard unsaved changes to ${name}?`,
        {
          title: "Unsaved changes",
          kind: "warning",
          okLabel: "Discard",
          cancelLabel: "Keep editing",
        },
      )
    );
  }

  function show(document?: Document, csv = false) {
    if (document && fullPath(document) === current) sharing.reset();
    else sharing.switched();
    setGit(undefined);
    setNewCsv(csv);
    setOrigin(undefined);
    setBrowsing(false);
    setReveal(undefined);
    setJump(undefined);
    setFindRequest(undefined);
    setSearch(undefined);
    setFile(document);
    setDraft(document?.content ?? (csv ? blankCsv : ""));
    setSession((value) => value + 1);
    if (window.innerWidth < 760) showSidebar(false);
  }

  function remember({ root, path }: Target) {
    // Never persist document bodies or versions in workspace preferences.
    const target = { root, path };
    update({
      recent: [
        target,
        ...recent.filter((item) => fullPath(item) !== fullPath(target)),
      ].slice(0, 10),
    });
  }

  async function open(target: OpenTarget, reload = false, anchor?: string) {
    if (!reload && current === fullPath(target)) {
      if (
        target.bookPath !== undefined &&
        file &&
        target.root.id === projectFile?.root.id
      ) {
        rememberListing(target);
        setFile({ ...file, bookPath: target.bookPath });
      }
      setBrowsing(false);
      if (target.find) setFindRequest({ query: target.find });
      if (anchor) setJump({ anchor });
      if (window.innerWidth < 760) showSidebar(false);
      return;
    }
    if (!(await canLeave())) return;
    const { root, path } = target;
    const data = await readFile(target);
    rememberListing(target);
    show({ root, path, ...data, bookPath: target.bookPath });
    if (target.find) setFindRequest({ query: target.find });
    if (anchor) setJump({ anchor });
    remember(target);
  }

  async function follow(href: string, wiki?: string) {
    const [relative, fragment] = href.split("#");
    const anchor = fragment && decodeURIComponent(fragment);
    if (!relative && anchor) {
      setJump({ anchor });
      return;
    }
    const path = decodeURIComponent(relative.split("?")[0]);
    if (
      /^(?:[a-z][a-z\d+.-]*:|\/)/i.test(path) ||
      !/\.(md|markdown|mdx|csv)$/i.test(path)
    )
      throw Error(
        "Only relative Markdown, MDX, CSV and heading links can be opened here.",
      );
    if (!projectFile)
      throw Error(
        "Add this document’s folder as a location to follow links to other files.",
      );
    let target = relativePath(projectFile.path, path);
    if (wiki && !path.includes("/") && target !== projectFile.path) {
      const page = wiki.slice(2, -2).split(/[|#]/)[0].trim();
      const { entries, truncated } = await invoke<Listing>("find_files", {
        id: projectFile.root.id,
        query: page,
        wikiFrom: projectFile.path,
      });
      if (truncated || entries.length > 1) {
        setSearch({ wiki: page, anchor });
        return;
      }
      if (!entries.length)
        throw Error(
          `Couldn’t find “${page}” in ${basename(projectFile.root.path)}.`,
        );
      target = entries[0].path;
    }
    await openLinkedPage({ root: projectFile.root, path: target }, anchor);
  }

  async function openLinkedPage(target: Target, anchor?: string) {
    const bookPath =
      book &&
      book.root.id === target.root.id &&
      (!book.path || target.path.startsWith(`${book.path}/`))
        ? book.path
        : undefined;
    await open({ ...target, bookPath }, false, anchor);
  }

  async function addLocation(icloud = false) {
    const root = await invoke<Location | null>("open_folder", { icloud });
    if (!root) return;
    const existing = locations.find((item) => item.id === root.id);
    update({
      locations: [
        existing ?? root,
        ...locations.filter((item) => item.id !== root.id),
      ],
    });
    showSidebar(true);
    setRevision((value) => value + 1);
  }

  async function disconnect(root: Location) {
    const active = file?.root.id === root.id;
    if (
      !(await confirm(
        `Disconnect ${root.path}? Files will stay on disk.${active && dirty ? " Your unsaved changes will be discarded." : ""}${live?.id === root.id && reviewing ? " The assistant proposal will be discarded." : ""}`,
        {
          title: "Disconnect location",
          kind: "warning",
          okLabel: active && dirty ? "Discard and disconnect" : "Disconnect",
          cancelLabel: "Cancel",
        },
      ))
    )
      return;
    await invoke("disconnect_folder", { id: root.id });
    setTeam(root.id, undefined);
    if (active) show();
    else if (live?.id === root.id) sharing.switched();
    update({
      locations: locations.filter((item) => item.id !== root.id),
      expanded: Object.fromEntries(
        Object.entries(workspace.expanded).filter(
          ([key]) => !key.startsWith(`${root.id}/`),
        ),
      ),
      books: workspace.books.filter((item) => item.id !== root.id),
      pins: pins.filter((item) => item.root.id !== root.id),
      recent: recent.filter((item) => item.root.id !== root.id),
    });
  }

  async function save(action: "save" | "save-as" | "save-icloud" = "save") {
    const as = action !== "save";
    if (reviewing)
      throw Error("Accept or discard the assistant changes before saving.");
    if (file && !as && !dirty) return;
    let target: (Target & { version?: string }) | null = file ?? null;
    if (!file || as) {
      const beside =
        action === "save-icloud" ? undefined : (file ?? origin?.beside);
      target = await invoke<(Target & { version?: string }) | null>(
        "save_destination",
        {
          name: file || newCsv || origin?.name ? name : "Untitled.md",
          icloud: action === "save-icloud",
          location: beside?.root.id ?? locations[0]?.id ?? null,
          beside: beside?.path,
        },
      );
      if (!target) return;
      if (isCsv(target.path) !== isCsv(name))
        throw Error("Save using the original file format.");
      if (file && fullPath(target) === current) target = file;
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
    const { version } = await invoke<{ version: string }>("save_folder_file", {
      id: root.id,
      path,
      content: draft,
      version: target.version ?? null,
    });
    // Commit the snapshot, never reset text typed while the save was in flight.
    setFile({
      root,
      path,
      version,
      content: draft,
      bookPath: target === file ? file.bookPath : undefined,
    });
    if (!file || as) {
      setOrigin(undefined);
      if (fullPath(target) !== current) sharing.switched();
      setReveal(undefined);
      remember(target);
    }
    if (!file || as || workspace.docs || book)
      setRevision((value) => value + 1);
    for (const item of teams) {
      const location = locations.find((root) => root.id === item.id);
      if (!location || !fullPath(target).startsWith(`${location.path}/`))
        continue;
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
  }

  function startDraft(csv: boolean, suggestedName?: string) {
    const beside = file ?? origin?.beside;
    show(undefined, csv);
    if (beside) {
      const { root, path } = beside;
      setOrigin({ beside: { root, path }, name: suggestedName });
    }
  }

  function newDocument(csv = false) {
    void run(async () => {
      if (await canLeave()) startDraft(csv);
    });
  }

  // Finder can deliver more files while a picker or save is still running.
  const openIncoming = useEffectEvent(() => {
    if (pending.current || git || !incoming.current.length) return;
    const files = incoming.current.splice(0);
    void run(async () => {
      await open(files[0]);
      if (files.length > 1) {
        const paths = new Set(files.map(fullPath));
        showSidebar(true);
        update({
          recent: [
            ...files,
            ...recent.filter((item) => !paths.has(fullPath(item))),
          ].slice(0, 10),
        });
      }
    });
  });

  useEffect(() => {
    if (!git) openIncoming();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Drain queued Finder opens only when the Git dialog closes.
  }, [git]);
  const onAction = useEffectEvent((action: string) => {
    if (git && action !== "incoming") return;
    if (action === "incoming") {
      void invoke<Target[]>("incoming_files")
        .then((files) => {
          incoming.current.push(...files);
          openIncoming();
        })
        .catch((cause) => setError(String(cause)));
    }
    if (action === "save" || action === "save-as" || action === "save-icloud")
      void run(() => save(action), true);
    if (action === "new" || action === "new-csv")
      newDocument(action === "new-csv");
    if (action === "open") pick();
    if (action === "add-location" || action === "add-icloud")
      void run(() => addLocation(action === "add-icloud"));
    if (action === "settings" || action === "check-updates") setSettings(true);
    if (action === "check-updates") void updater.perform("check");
    if (action === "small-window") toggleWindow();
    if (action === "sidebar") showSidebar(!sidebar);
    if (action === "outline") outlineButton.current?.click();
    if (action === "find" && !reviewing) {
      setSearch(undefined);
      if (window.innerWidth < 760) showSidebar(false);
      setFindRequest({});
    }
    if (action === "search" || action === "files") setSearch(action);
    if (action === "quit")
      void run(async () => {
        if (await canLeave()) await invoke("quit");
      });
  });
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (
        !(event.metaKey || event.ctrlKey) ||
        event.altKey ||
        event.isComposing ||
        workspaceElement.current?.inert ||
        document.querySelector(
          'dialog[open]:not(.md-search-dialog), [role="dialog"], :popover-open',
        )
      )
        return;
      const key = event.key.toLowerCase();
      if (key !== "f" && (key !== "p" || event.shiftKey)) return;
      event.preventDefault();
      event.stopPropagation();
      onAction(key === "p" ? "files" : event.shiftKey ? "search" : "find");
    }
    window.addEventListener("keydown", shortcut, true);
    return () => window.removeEventListener("keydown", shortcut, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onAction is an Effect Event shared with native menus.
  }, []);
  useEffect(() => {
    if (!isTauri()) return;
    void getVersion().then(setVersion, console.error);
    const subscription = listen<string>("editor-action", ({ payload }) =>
      onAction(payload),
    );
    void subscription
      .then(() => onAction("incoming"))
      .catch((cause) => setError(String(cause)));
    return () => {
      void subscription.then((off) => off(), console.error);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Menu events must read the latest draft without resubscribing on each keystroke.
  }, []);

  function pick() {
    void run(async () => {
      const target = await invoke<Target | null>("open_file");
      if (target) await open(target);
    });
  }
  const toggle = sidebar ? "Hide locations" : "Show locations";
  const updateButton = updater.offer && (
    <button
      aria-label={updateLabel}
      title={`${updateLabel} · Beepky ${updater.offer.version}`}
      aria-haspopup="dialog"
      onClick={() => setSettings(true)}
    >
      <ArrowDownCircle /> {(sidebar || viewport < 760) && updateLabel}
    </button>
  );
  return (
    <main
      className="md-app"
      data-small={small}
      data-size={workspace.size}
      data-width={workspace.width}
      aria-busy={busy}
    >
      <div
        className="md-workspace"
        ref={workspaceElement}
        inert={busy}
        style={{ "--sidebar-width": `${rail}px` } as CSSProperties}
      >
        <div className="md-tools" data-tauri-drag-region>
          <button
            aria-label={toggle}
            title={`${toggle} (⌘E)`}
            aria-keyshortcuts="Meta+E"
            aria-expanded={sidebar}
            onClick={() => showSidebar(!sidebar)}
          >
            <PanelLeft />
          </button>
          {!sidebar && viewport >= 760 && updateButton}
          {small ? (
            <button
              aria-label="Return to full window"
              title="Return to full window (⇧⌘K)"
              aria-keyshortcuts="Shift+Meta+K"
              onClick={toggleWindow}
            >
              <Maximize2 />
            </button>
          ) : (
            <button
              aria-label="New document"
              title="New document (⌘N)"
              aria-keyshortcuts="Meta+N"
              onClick={() => newDocument()}
            >
              <SquarePen />
            </button>
          )}
          {!sidebar && !small && (
            <button
              aria-label="Open file"
              title="Open file (⌘O)"
              aria-keyshortcuts="Meta+O"
              onClick={pick}
            >
              <FolderOpen />
            </button>
          )}
        </div>
        {sidebar && viewport >= 760 && (
          <SidebarDivider
            width={rail}
            max={maxRail}
            resize={(sidebarWidth) => {
              setBrowsing(true);
              update({ sidebarWidth });
            }}
          />
        )}
        {sidebar && (
          <Sidebar
            appUpdate={updateButton}
            cloudRevision={cloudRevision}
            teams={teams}
            sync={sync}
            locked={dirty || reviewing || saving}
            workspace={workspace}
            update={update}
            nav={{
              disclosure,
              current,
              reveal,
              clearReveal: () => setReveal(undefined),
              team: tree,
              history: activity,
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
            add={(icloud) => void run(() => addLocation(icloud))}
            pick={pick}
            remove={(root) => void run(() => disconnect(root))}
          />
        )}
        <FileImageLoader.Provider value={loadImage}>
          <DocumentEditor
            key={session}
            name={name}
            newCsv={newCsv && !file && !origin?.name}
            title={current}
            breadcrumbs={
              !file && !dirty && !newCsv ? (
                <strong data-tauri-drag-region>
                  <img className="md-keycap" src={icon} width="23" height="23" alt="Beepky" />
                  {name}
                </strong>
              ) : projectFile && location && (
                <Breadcrumbs
                  target={projectFile}
                  icon={locationIcon(location, workspace.books, book)}
                  reveal={(folder) => {
                    setReveal(folder);
                    showSidebar(true);
                  }}
                />
              )
            }
            navigation={
              book &&
              (!sidebar || both) && (
                <PageNavigation
                  disclosure={disclosure}
                  book={book}
                  team={tree}
                  history={activity}
                  open={(target) => void run(() => open(target))}
                />
              )
            }
            authors={projectFile && !reviewing ? history : undefined}
            outlineButton={outlineButton}
            findRequest={busy ? undefined : findRequest}
            jump={jump}
            onLink={(href, wiki) => void run(() => follow(href, wiki))}
            value={draft}
            onChange={(next) => {
              sharing.edited();
              setDraft(next);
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
                            startDraft(isCsv(live.newName), live.newName);
                            sharing.share(live.id);
                          } else {
                            sharing.reset();
                            setSession((value) => value + 1);
                          }
                          setDraft(reviewText);
                          setError("");
                        },
                  }
                : undefined
            }
            notice={
              <>
                {error && (
                  <div role="alert">
                    {error}
                    {file && (
                      <button onClick={() => void run(() => open(file, true))}>
                        Reload from disk…
                      </button>
                    )}
                    <button onClick={() => setError("")}>Dismiss</button>
                  </div>
                )}
              </>
            }
            searchAction={
              <button
                aria-label="Search locations"
                title="Search locations (⇧⌘F) · Find files (⌘P)"
                aria-keyshortcuts="Shift+Meta+F"
                aria-haspopup="dialog"
                onClick={() => setSearch("search")}
              >
                <FileSearch />
              </button>
            }
            saveActions={
              <>
                {projectFile &&
                  project &&
                  !project.merge &&
                  project.incomingFiles.includes(projectFile.path) && (
                    <button
                      className="md-incoming-file"
                      aria-label="Newer version available"
                      title={`Newer version of ${name} on origin/${project.branch} · Review updates`}
                      aria-haspopup="dialog"
                      onClick={() => sync(projectFile.root)}
                    >
                      <ArrowDownCircle /> <span>Newer version</span>
                    </button>
                  )}
                {mac && !small && (
                  <button
                    className="md-ask-agent"
                    aria-label={agent ? "Restore windows" : "Ask agent"}
                    aria-haspopup={
                      agent || rememberedAgent ? undefined : "dialog"
                    }
                    title={
                      agent
                        ? `Restore Beepky and ${agent}`
                        : rememberedAgent
                          ? `Arrange Beepky and ${rememberedAgent.name}`
                          : "Ask agent"
                    }
                    onClick={() => void run(agent ? restoreWindows : askAgent)}
                  >
                    {agent ? <PanelsLeftRight /> : <MessageSquare />}
                    <span>{agent ? "Restore windows" : "Ask agent"}</span>
                  </button>
                )}
                {mac && !small && !agent && rememberedAgent && (
                  <button
                    aria-label="Choose another agent"
                    title="Choose another agent"
                    aria-haspopup="dialog"
                    onClick={() => setAgentPicker({})}
                  >
                    <ChevronDown />
                  </button>
                )}
                <span
                  className="md-save-status"
                  aria-live="polite"
                  data-unsaved={dirty && !saving}
                >
                  {saving ? "" : dirty ? "Unsaved" : file ? "Saved" : ""}
                </span>
                {(dirty || saving) && (
                  <button
                    className="md-save"
                    disabled={saving}
                    title="Save (⌘S)"
                    aria-keyshortcuts="Meta+S"
                    onClick={() => void run(save, true)}
                  >
                    {saving ? "Saving…" : "Save"}
                  </button>
                )}
              </>
            }
            fileActions={(editor, inTable) => (
              <>
                <button
                  onClick={toggleWindow}
                  title="Toggle small window (⇧⌘K)"
                >
                  {small ? <Maximize2 /> : <Minimize2 />}
                  {small ? "Return to full window" : "Open in small window"}
                </button>
                {file && (
                  <button
                    title="Git versions and team activity"
                    onClick={() => history()}
                  >
                    <GitBranch />
                    Version history…
                  </button>
                )}
                <button onClick={() => setMcp(true)}>
                  <Plug /> Install MCP…
                </button>
                {canShareDraft && !isMdx(name) && (id || !file) && (
                  <button onClick={sharing.toggle}>
                    <Share />
                    {live
                      ? "Pause MCP for this draft"
                      : id
                        ? "Resume MCP for this draft"
                        : "Share draft with MCP…"}
                  </button>
                )}
                {editor && (
                  <button
                    disabled={inTable}
                    onClick={() =>
                      editor
                        .chain()
                        .focus()
                        .insertTable({
                          rows: 3,
                          cols: 3,
                          withHeaderRow: true,
                        })
                        .run()
                    }
                  >
                    <Table2 />
                    Insert table
                  </button>
                )}
                <button onClick={() => newDocument(true)}>
                  <Table2 />
                  New CSV
                </button>
                <button onClick={() => void run(() => save("save-as"), true)}>
                  <Save />
                  Save as…
                </button>
                {mac && (
                  <button
                    title="Save a copy and keep editing it in iCloud Drive"
                    onClick={() => void run(() => save("save-icloud"), true)}
                  >
                    <Cloud />
                    Save to iCloud Drive…
                  </button>
                )}
                {file && (
                  <>
                    <button
                      onClick={() =>
                        update({
                          pins: pinned
                            ? pins.filter((item) => fullPath(item) !== current)
                            : [{ root: file.root, path: file.path }, ...pins],
                        })
                      }
                    >
                      {pinned ? <PinOff /> : <Pin />}
                      {pinned ? "Unpin" : "Pin document"}
                    </button>
                    <button onClick={() => void run(() => open(file, true))}>
                      <RotateCw />
                      Reload from disk…
                    </button>
                  </>
                )}
                <hr />
                {!sidebar && viewport < 760 && updateButton}
                <button
                  aria-label="Settings"
                  title="Settings (⌘,)"
                  aria-keyshortcuts="Meta+,"
                  onClick={() => setSettings(true)}
                >
                  <Settings2 />
                  <span>Settings…</span>
                </button>
              </>
            )}
          />
        </FileImageLoader.Provider>
      </div>
      {search && (
        <SearchDialog
          locations={locations}
          current={location?.id}
          files={search !== "search"}
          wiki={typeof search === "object" ? search.wiki : undefined}
          wikiFrom={projectFile?.path}
          docs={workspace.docs}
          switchMode={(files) => setSearch(files ? "files" : "search")}
          close={() => setSearch(undefined)}
          open={(target) => {
            setSearch(undefined);
            void run(() =>
              typeof search === "object"
                ? openLinkedPage(target, search.anchor)
                : open(target),
            );
          }}
          add={() => {
            setSearch(undefined);
            void run(addLocation);
          }}
        />
      )}
      {agentPicker && (
        <AskAgent
          icon={icon}
          rememberedId={rememberedAgent?.bundleId}
          initialError={agentPicker.error}
          close={() => setAgentPicker(undefined)}
          arranged={arranged}
        />
      )}
      {mcp && (
        <McpDialog
          locations={locations}
          current={location?.id}
          close={() => setMcp(false)}
          add={() => {
            setMcp(false);
            void run(async () => {
              await addLocation();
              setMcp(true);
            });
          }}
        />
      )}
      {sharing.choosing && (
        <ShareDialog
          name={name}
          locations={locations}
          share={sharing.share}
          close={sharing.close}
        />
      )}
      {git && (
        <GitDialog
          request={git}
          team={teams.find((item) => item.id === git.root?.id)}
          setTeam={(update) => git.root && setTeam(git.root.id, update)}
          file={
            projectFile && file && id === git.root?.id
              ? {
                  ...projectFile,
                  version: file.version,
                  content: file.content,
                  draft,
                }
              : undefined
          }
          locked={dirty || reviewing}
          open={(path) => {
            if (git.root) {
              setGit(undefined);
              void run(() => open({ root: git.root!, path }));
            }
          }}
          restore={async (text, copyPath) => {
            if (!(await canLeave())) return;
            if (copyPath) {
              show(undefined, isCsv(copyPath));
              if (isMdx(copyPath) && git.root)
                setOrigin({
                  beside: { root: git.root, path: copyPath },
                  name: "Untitled.mdx",
                });
            } else {
              sharing.reset();
              setSession((value) => value + 1);
              setGit(undefined);
            }
            setDraft(text);
            setError("");
          }}
          updated={async () => {
            setRevision((value) => value + 1);
            if (
              !file ||
              !git.root ||
              !fullPath(file).startsWith(`${git.root.path}/`)
            )
              return;
            try {
              const data = await readFile(file);
              if (data.version !== file.version) {
                sharing.reset();
                setFile({ ...file, ...data });
                setDraft(data.content);
                setSession((value) => value + 1);
              }
            } catch (cause) {
              setError(
                `The repository changed. The previous text is still open; use Save as to keep a copy. ${String(cause)}`,
              );
            }
          }}
          close={() => setGit(undefined)}
        />
      )}
      {settings && (
        <Settings
          icon={icon}
          version={version}
          updater={updater}
          installLocked={dirty || reviewing || saving || busy || !!git}
          install={() => void run(() => updater.perform("install"))}
          workspace={workspace}
          update={update}
          close={() => setSettings(false)}
        />
      )}
    </main>
  );
}
