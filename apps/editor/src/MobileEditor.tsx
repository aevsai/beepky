import {
  useEffect,
  useEffectEvent,
  type ReactNode,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { confirm } from "@tauri-apps/plugin-dialog";
import { blankCanvas, isCanvas } from "./canvas";
import { isCsv } from "@beepky/ui/csv";
import { FileImageLoader } from "@beepky/ui/rich-editor";
import { SearchDialog, type SearchMode } from "./SearchDialog";
import {
  label,
  location,
  mobileLibrary,
  pageKey,
  type MobileRoot as Location,
} from "./mobile-library";
import { forgetGitHub } from "./github-cache";
import appIcon from "../src-tauri/icons/icon.png";
import {
  BookOpen,
  BookSearch,
  ChevronRight,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderSync,
  Note as NoteIcon,
  PanelLeft,
  Table,
  History,
  SquarePen,
  Whiteboard,
} from "@beepky/ui/icons";
import {
  CalendarDays,
  Palette,
  StickyNote,
  ChevronLeft,
  ArrowUp,
  House,
  Search,
  Settings as SettingsIcon,
  Ellipsis,
  GitCommitHorizontal,
  Save,
  FileMinus,
  Share,
  X,
} from "lucide-react";
import {
  blankCsv,
  dismissBackdrop,
  DocumentEditor,
  canvasDraftName,
  draftName,
  isMdx,
} from "./DocumentEditor";
import { attachNotes } from "./Sticky";
import { Comparison } from "./Versions";
import { DriveLogo } from "./DriveLogo";
import { MobileGit } from "./MobileGit";
import {
  FolderContents,
  LocationChanges,
  LocationPicker,
  LocationStyleDialog,
} from "./MobileBrowser";
import { useMobileShare, type Note } from "./MobileShare";
import {
  basename,
  linkedPage,
  parentFolder,
  resolveLink,
  useFileImages,
  locationIcon,
  PageNavigation,
  SavedPageTitle,
  Settings,
  fullPath,
  FileIcon,
  useBook,
  useWorkspace,
  withoutLocation,
  writingStyle,
  type Bookmark,
  type Location as LocationRef,
  type OpenTarget,
  type Target,
} from "./Workspace";
import { readPageIcon, usePageIcon } from "./Metadata";
import { PageIcon } from "./PageIcon";
import { writingAttributes } from "./Writing";
import { dateKey } from "./Notes";
import { MobileMargins, MobileStickies } from "./MobileStickies";
import { edited, openSession, useRecovery } from "./mobile-drafts";
import { useWelcomeNote } from "./welcome";
import { installGlassButtons } from "./mobile-glass";
import { useEditorActions } from "./navigation-shortcuts";
import "./mobile.css";

type Snapshot = { content: string; version: string };
type Incoming = {
  files: { name: string; content: string; id?: string; version?: string }[];
  errors: string[];
};
// Single-file grants can save and reload, but are never folder destinations.
const singleFile = (id: string) => id.startsWith("file:");
const fileRoot = (id: string) => ({ id, name: "Files" });
const reference = (root: Location) => ({
  id: root.id,
  path: label(root),
  branch: root.branch,
});
type FolderPath = { root: Location; path: string[]; bookPath?: string };
const targetOf = ({ root, path }: FolderPath): Target => ({
  root: reference(root),
  path: path.join("/"),
});
type Browse =
  | { action: "daily"; id: string }
  | { action: "remove"; id: string }
  | { action: "link"; href: string; wiki?: string }
  | { action: "create"; id: string; path: string; directory?: string }
  | {
      action: "read";
      target: OpenTarget;
      anchor?: string;
      bookmark?: Bookmark;
    };

type Page = {
  id: number;
  name: string;
  saved: string;
  draft: string;
  recovered?: boolean;
  copy?: boolean;
  stale?: string;
  saveError?: string;
  saving?: boolean;
  manual?: boolean;
  reload?: number;
  pinned?: boolean;
  placeholder?: boolean;
  quiet?: boolean;
  autoName?: boolean;
  folder?: Target;
  notes?: Note[];
  file?: FolderPath & { version: string };
};
const blank: Page = {
  id: 0,
  name: "Untitled.md",
  autoName: true,
  saved: "",
  draft: "",
  placeholder: true,
};
async function readPage(
  id: number,
  root: Location,
  path: string[],
  bookPath?: string,
): Promise<Page> {
  const { content, version } = await location<Snapshot>({
    action: "read",
    id: root.id,
    path,
  });
  return {
    id,
    name: path[path.length - 1],
    saved: content,
    draft: content,
    file: { root, path, version, bookPath },
  };
}
const emptyCapture = (page: Page) =>
  page.autoName && !page.draft.trim() && !page.pinned && !page.notes?.length;
const canAutosave = (page: Page) =>
  page.file &&
  !page.file.root.branch &&
  edited(page) &&
  !page.stale &&
  !page.saveError &&
  !page.saving &&
  !page.manual &&
  !page.recovered;

function focusCapture(node: HTMLElement | null) {
  if (node) void invoke("focus_capture").catch(console.warn);
}

export function MobileEditor() {
  useLayoutEffect(installGlassButtons, []);
  const welcome = useWelcomeNote("mobile");
  const {
    workspace,
    canvasTheme,
    update: preferences,
    disclosure,
    remember,
    readingPosition,
    isPinned,
    togglePin,
  } = useWorkspace(pageKey);
  const [settings, setSettings] = useState(false);
  const [styling, setStyling] = useState<LocationRef>();
  const [search, setSearch] = useState<SearchMode>();
  const [media] = useState(() => ({
    large: matchMedia("(min-width: 1000px)"),
    medium: matchMedia("(min-width: 900px) and (min-height: 540px)"),
  }));
  function layout() {
    if (media.large.matches) return "large" as const;
    if (media.medium.matches) return "medium" as const;
  }
  const [rail, setRail] = useState(layout);
  const [overview, setOverview] = useState(false);
  const home = rail ? workspace.mobileSidebar[rail] : overview;
  function setHome(open: boolean) {
    if (!rail) return setOverview(open);
    preferences({
      mobileSidebar: { ...workspace.mobileSidebar, [rail]: open },
    });
  }
  useEffect(() => {
    const resize = () => {
      setRail(layout());
      setOverview(false);
      setBrowsing(undefined);
    };
    for (const query of Object.values(media))
      query.addEventListener("change", resize);
    return () => {
      for (const query of Object.values(media))
        query.removeEventListener("change", resize);
    };
  }, [media]);
  const [browsing, setBrowsing] = useState<
    Target & { top?: number; fresh?: boolean }
  >();
  const [trail, setTrail] = useState<(number | (Target & { top?: number }))[]>(
    [],
  );
  const draftPositions = useRef(new Map<number, number>());
  const [creating, setCreating] = useState<
    "copy" | (Target & { format?: "csv" })
  >();
  const folder = creating === "copy" ? undefined : creating;
  const template = folder?.format === "csv" ? blankCsv : undefined;
  const [history, setHistory] = useState(false);
  const [stickies, setStickies] = useState<{
    quote?: string;
    add?: boolean;
    all?: boolean;
    noteId?: string;
  }>();
  const [daily, setDaily] = useState(false);
  const [incoming, setIncoming] = useState<Incoming[]>([]);
  const [launchLocation, setLaunchLocation] = useState<string>();
  const destination = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    if (creating) destination.current?.showModal();
  }, [creating]);
  const [jump, setJump] = useState<{ anchor: string }>();
  const [review, setReview] = useState<"commit" | Snapshot>();
  const [commitText, setMessage] = useState<string>();
  const [staged, setStaged] = useState<number[]>([]);
  const [merge, setMerge] = useState<string>();
  const comparison = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    if (review) comparison.current?.showModal();
  }, [review]);
  const [session, setSession] = useState<
    ReturnType<typeof openSession> | undefined
  >(openSession);
  const restoring = !!session?.files.length;
  const [pages, setPages] = useState<Page[]>(() => {
    const id =
      Math.max(
        Date.now(),
        ...session!.drafts.map((p) => p.id),
        ...session!.files.map((p) => p.id),
      ) + 1;
    const previous: Page[] = [...session!.drafts];
    if (welcome)
      previous.push({
        id: id + 1,
        name: welcome.name,
        saved: welcome.content,
        draft: welcome.content,
        copy: true,
      });
    return [...previous, { ...blank, id }];
  });
  const [index, setIndex] = useState(pages.length - 1);
  const [recent, setRecent] = useState<number[]>(session?.recent ?? []);
  const recoveryFailed = useRecovery(pages, pages[index].id, restoring, recent);
  const [roots, setRoots] = useState<Location[]>([]);
  const [revision, setRevision] = useState(0);
  const source = useMemo(() => mobileLibrary(roots), [roots, revision]);
  const nextId = useRef(0);
  if (!nextId.current)
    nextId.current =
      Math.max(
        Date.now(),
        ...pages.map((page) => page.id),
        ...(session?.files.map((file) => file.id) ?? []),
      ) + 1;
  const [working, setBusy] = useState(false);
  const busy = restoring || working;
  const [error, setError] = useState("");
  const frame = useRef<HTMLDivElement>(null);
  const current = pages[index];
  const { name, draft, saved, file } = current;
  const dirty = edited(current);
  const linked = file && !singleFile(file.root.id) ? targetOf(file) : undefined;
  const address = browsing ?? linked ?? current.folder;
  const locationLook =
    address && writingAttributes(writingStyle(workspace, address.root.id));
  const icloud = roots.find(
    (root) => root.id === workspace.cloudLocation && !root.branch,
  );
  const cloudFolder = icloud && { root: reference(icloud), path: "" };
  const selectedFolder =
    browsing ?? current.folder ?? (linked && parentFolder(linked)) ?? cloudFolder;
  // The pencil and launch capture stay local until the first confirmed Save.
  const saveFolder =
    current.folder ??
    (!file && current.autoName && draft.trim() ? cloudFolder : undefined);
  const destinationFolder = selectedFolder?.root.branch
    ? undefined
    : selectedFolder;
  const documentPath = linked && pageKey(linked);
  const documentKey = documentPath ?? `draft:${current.id}`;
  const pageIcon = usePageIcon(isCsv(name) ? "" : draft, name);
  const locationId = linked?.root.id ?? current.folder?.root.id;
  const writing = writingStyle(workspace, locationId, documentPath);
  const github = file?.root.branch;
  const changes =
    github && review === "commit"
      ? [current, ...pages.filter((page) => page !== current)].filter(
          (page) => page.file?.root.id === file.root.id && edited(page),
        )
      : [];
  const selected = changes.filter((page) => staged.includes(page.id));
  const message =
    commitText ??
    (selected.length === 1
      ? `Update ${selected[0].name}`
      : selected.length
        ? `Update ${selected.length} files`
        : "");
  const { book, rememberListing, resumeBook } = useBook(
    linked && { ...linked, bookPath: file?.bookPath },
    workspace,
    revision,
    preferences,
    source,
  );
  const loadImage = useFileImages(linked, source);
  const { locations, destinations } = useMemo(() => {
    // Preferences can order and decorate grants, never supply them.
    const saved = new Map(
      workspace.locations.map(({ id, icon }, index) => [id, { icon, index }]),
    );
    const rank = (root: Location) => saved.get(root.id)?.index ?? saved.size;
    const ordered = [...roots].sort((a, b) => rank(a) - rank(b));
    return {
      locations: ordered.map((root) => ({
        ...reference(root),
        readOnly: !!root.branch && !root.account,
        icon: saved.get(root.id)?.icon,
      })),
      destinations: ordered.filter((root) => !root.branch),
    };
  }, [roots, workspace.locations]);
  const defaultFilesId = (github ? undefined : locationId) ?? icloud?.id;
  function rootIcon(id: string) {
    const root = locations.find((item) => item.id === id);
    if (root && !root.icon && id === icloud?.id)
      return <DriveLogo provider="iCloud Drive" />;
    return root ? locationIcon(root, workspace.books, book) : <Folder />;
  }
  useEffect(() => {
    if (file && !singleFile(file.root.id)) remember(targetOf(file));
  }, [file, remember]);
  const capture = emptyCapture(current) && !current.folder;
  useEffect(() => {
    if (!emptyCapture(current))
      setRecent((ids) =>
        ids[0] === current.id
          ? ids
          : [current.id, ...ids.filter((id) => id !== current.id)].slice(
              0,
              100,
            ),
      );
  }, [current.id, !!emptyCapture(current)]);
  const byId = new Map(pages.map((page) => [page.id, page]));
  const ordered = [...new Set([...recent, ...byId.keys()])].flatMap((id) => {
    const page = byId.get(id);
    return page && !emptyCapture(page) ? [page] : [];
  });

  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    // WKWebView pans as well as resizes. Fixed controls already account for
    // document scroll; don't count it again or treat scaling as a keyboard.
    const root = document.documentElement;
    let frame = 0;
    const fit = (event?: Event) => {
      if (viewport.scale !== 1) return;
      // WebKit can finish panning a focused dialog after its resize event.
      if (event) {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => fit());
      }
      const top = Math.max(
        0,
        Math.round(viewport.offsetTop ?? viewport.pageTop - window.scrollY),
      );
      const hidden = Math.max(
        0,
        Math.round(window.innerHeight - viewport.height),
      );
      root.style.setProperty("--visual-top", `${top}px`);
      root.style.setProperty(
        "--visual-bottom",
        `${Math.max(0, hidden - top)}px`,
      );
      root.toggleAttribute("data-keyboard", hidden > 80);

      // A keyboard resize doesn't produce a ProseMirror selection change.
      // Reveal only the caret, never the entire paragraph or the outer page.
      if (hidden <= 80 || event?.type !== "resize") return;
      const panel = document.activeElement?.closest(".md-prose");
      const selection = window.getSelection();
      if (
        !panel ||
        !selection?.isCollapsed ||
        !panel.contains(selection.anchorNode)
      )
        return;
      const caret = selection.getRangeAt(0).getBoundingClientRect();
      if (!caret.height) return;
      const bounds = panel.getBoundingClientRect();
      const visibleTop =
        bounds.top + parseFloat(getComputedStyle(panel).scrollPaddingTop);
      if (caret.top < visibleTop) panel.scrollTop += caret.top - visibleTop;
      else if (caret.bottom > bounds.bottom - 12)
        panel.scrollTop += caret.bottom - bounds.bottom + 12;
    };
    fit();
    viewport.addEventListener("resize", fit);
    viewport.addEventListener("scroll", fit);
    window.addEventListener("scroll", fit);
    window.addEventListener("resize", fit);
    return () => {
      cancelAnimationFrame(frame);
      viewport.removeEventListener("resize", fit);
      viewport.removeEventListener("scroll", fit);
      window.removeEventListener("scroll", fit);
      window.removeEventListener("resize", fit);
      root.style.removeProperty("--visual-top");
      root.style.removeProperty("--visual-bottom");
      root.removeAttribute("data-keyboard");
    };
  }, []);

  useEffect(() => {
    let mounted = true;
    location<{ entries: Location[] }>({
      action: "locations",
      openFiles: session?.files.map(({ root }) => root).filter(singleFile),
    })
      .then(async (result) => {
        if (!mounted || !result?.entries) return;
        if (session?.files.length) {
          const opened: Page[] = [];
          for (const { id, root, path, bookPath, pinned } of session.files) {
            const provider = singleFile(root)
              ? fileRoot(root)
              : result.entries.find((item) => item.id === root);
            if (!provider) continue;
            try {
              const page = await readPage(id, provider, path, bookPath);
              if (singleFile(root) && pinned === true) page.pinned = true;
              opened.push(page);
            } catch {
              // A missing file must not block other pages or recovered edits.
            }
            if (!mounted) return;
          }
          if (opened.length !== session.files.length)
            setError("Some pages couldn’t be reopened. Check their locations.");
          if (opened.length) {
            const restored = session.restore(opened);
            // Keep the live capture (including typing during provider reads).
            setPages((all) => [
              ...restored,
              ...all.slice(session.drafts.length),
            ]);
            setIndex((i) => i + restored.length - session.drafts.length);
          }
        }
        setRoots(result.entries);
      })
      .catch((cause) => {
        if (mounted) setError(String(cause));
      })
      .finally(() => {
        if (mounted) setSession(undefined);
      });
    return () => {
      mounted = false;
    };
  }, []);

  // Serialize writes per document. A later edit must keep its own draft and
  // use the version returned for the preceding snapshot, even after navigation.
  const writes = useRef(new Set<number>());
  async function saveFile(page: Page) {
    const { file, id, draft } = page;
    if (!file || file.root.branch || !edited(page) || writes.current.has(id))
      return;
    const patch = (change: Partial<Page>, version?: string) =>
      setPages((all) =>
        all.map((item) => {
          if (item.id !== id || !item.file) return item;
          // Opening a book during a write can change the reading context.
          return {
            ...item,
            ...change,
            file: version ? { ...item.file, version } : item.file,
          };
        }),
      );
    writes.current.add(id);
    patch({ saving: true, saveError: undefined });
    try {
      const { version } = await location<{ version: string }>({
        action: "save",
        id: file.root.id,
        path: file.path,
        version: file.version,
        content: draft,
      });
      if (!version)
        throw Error("Missing file version. Compare before retrying.");
      patch(
        {
          saved: draft,
          saving: false,
          stale: undefined,
          manual: false,
        },
        version,
      );
      if (!singleFile(file.root.id)) remember(targetOf(file), Date.now());
      if (workspace.docs || book) setRevision((value) => value + 1);
    } catch (cause) {
      patch({ saving: false, saveError: String(cause) });
    } finally {
      writes.current.delete(id);
    }
  }
  function update(patch: Partial<Page>) {
    if (patch.draft === saved && !current.saving) {
      patch.manual = false;
      patch.saveError = undefined;
    }
    if (current.autoName && patch.draft !== undefined) {
      patch.copy = !!patch.draft.trim();
      const name = isCanvas(current.name) ? canvasDraftName(patch.draft) : draftName(patch.draft);
      patch.name = name === "Untitled" ? blank.name : name;
    }
    setPages((all) =>
      all.map((page) =>
        page.id === current.id ? { ...page, ...patch } : page,
      ),
    );
  }
  const sharing = useMobileShare(
    current,
    busy ||
      !!current.saving ||
      overview ||
      !!review ||
      !!creating ||
      !!search ||
      history ||
      !!stickies ||
      daily,
    (text, newName) => {
      // Sharing grants draft access only, never provider write access.
      if (!newName)
        return update({
          draft: text,
          placeholder: false,
          manual: !!file && !github,
        });
      sharing.switched();
      setJump(undefined);
      const page = {
        id: nextId.current++,
        name: newName,
        saved: "",
        draft: text,
      };
      setPages((all) => [...all, page]);
      setIndex(pages.length);
    },
    (notes) => update({ notes, placeholder: false }),
    setError,
  );
  const flushFiles = useEffectEvent(() => {
    if (busy || review || sharing.review) return;
    for (const page of pages) if (canAutosave(page)) void saveFile(page);
  });
  useEffect(() => {
    if (!pages.some(canAutosave) || busy || review || sharing.review) return;
    const timer = window.setTimeout(flushFiles, 750);
    const background = () => {
      if (document.hidden) flushFiles();
    };
    document.addEventListener("visibilitychange", background);
    window.addEventListener("pagehide", flushFiles);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", background);
      window.removeEventListener("pagehide", flushFiles);
    };
  }, [pages, busy, review, sharing.review]);

  function rememberView() {
    const view = browsing
      ? {
          ...browsing,
          top: frame.current?.parentElement?.querySelector(".md-go-list")
            ?.scrollTop,
        }
      : current.id;
    setTrail((previous) => [view, ...previous.slice(0, 99)]);
  }
  function resetFolder() {
    if (!browsing) return;
    setBrowsing(undefined);
    setTrail((views) => {
      const page = views.findIndex((v) => typeof v === "number");
      return page < 0
        ? []
        : views.slice(page + Number(views[page] === current.id));
    });
  }
  function browse(target: Target & { fresh?: boolean }) {
    if (busy || sharing.review || review) return;
    if (browsing && pageKey(browsing) === pageKey(target)) return;
    rememberView();
    setError("");
    setHome(true);
    setBrowsing(target);
  }
  const previous = trail.findIndex((view) =>
    typeof view === "number"
      ? pages.some((page) => page.id === view) &&
        (!!browsing || view !== current.id)
      : roots.some((root) => root.id === view.root.id),
  );
  function up() {
    if (!browsing?.path) return resetFolder();
    const parent = parentFolder(browsing);
    const last = trail[previous];
    if (last && typeof last !== "number" && pageKey(last) === pageKey(parent))
      return back();
    setBrowsing(parent);
  }
  function back() {
    if (previous < 0 || busy || sharing.review || review) return;
    const view = trail[previous];
    setTrail(trail.slice(previous + 1));
    if (typeof view === "number")
      select(
        pages.findIndex((page) => page.id === view),
        undefined,
        true,
      );
    else {
      setError("");
      setHome(true);
      setBrowsing(view);
    }
  }
  function select(next: number, anchor?: string, returning = false) {
    if (busy || sharing.review || review) return;
    setSearch(undefined);
    setOverview(false);
    if (!returning && (browsing || next !== index)) rememberView();
    setBrowsing(undefined);
    if (next !== index) sharing.switched();
    setJump(anchor ? { anchor } : undefined);
    setError("");
    setIndex(next);
  }
  async function run(
    action:
      | "open"
      | "csv"
      | "export"
      | "pdf"
      | "share"
      | "forget"
      | "add"
      | "icloud"
      | "github"
      | "reload"
      | "commit"
      | Browse,
  ) {
    if (busy || sharing.review || (review && action !== "commit")) return;
    setBusy(true);
    setError("");
    try {
      if (action === "add" || action === "icloud" || action === "github") {
        if (
          action === "icloud" &&
          !(await confirm(
            "In Files, choose or create the Beepky folder at the top of iCloud Drive. It will be the default for new files on this device.",
            { title: "Use Beepky in iCloud?", okLabel: "Choose folder" },
          ))
        )
          return;
        const result = await location<{ entries?: Location[]; added?: string }>(
          { action },
        );
        if (!result.entries) return;
        setRoots(result.entries);
        const added = result.entries.find((item) => item.id === result.added);
        if (added && action === "icloud")
          preferences({ cloudLocation: added.id });
        if (added)
          browse({
            root: reference(added),
            path: "",
            fresh: !roots.some((item) => item.id === added.id),
          });
        return;
      }
      if (action === "reload") {
        if (!file || writes.current.has(current.id)) return;
        const latest = await location<Snapshot>({
          action: "read",
          id: file.root.id,
          path: file.path,
        });
        setMerge(undefined);
        setReview(latest);
        return;
      }
      if (action === "commit") {
        if (
          !file ||
          !github ||
          review !== "commit" ||
          !file.root.account ||
          !message.trim() ||
          !selected.length
        )
          return;
        const { root } = file;
        if (selected.length > 1) {
          const batch = selected;
          if (batch.length > 32)
            throw Error("Publish up to 32 files at a time.");
          const { versions } = await location<{
            versions: Record<string, string>;
          }>({
            action: "publish",
            id: root.id,
            path: [],
            message: message.trim(),
            documents: batch.map((page) => ({
              path: page.file!.path,
              version: page.file!.version,
              content: page.draft,
            })),
          });
          if (batch.some((page) => !versions?.[page.file!.path.join("/")]))
            throw Error("Missing commit result. Check GitHub before retrying.");
          setPages((all) =>
            all.map((page) => {
              const published = batch.find((item) => item.id === page.id);
              if (!published || !page.file) return page;
              return {
                ...page,
                saved: published.draft,
                file: {
                  ...page.file,
                  version: versions[page.file.path.join("/")],
                },
              };
            }),
          );
        } else {
          const [page] = selected;
          const target = page.file!;
          const { version } = await location<{ version: string }>({
            action: "save",
            message: message.trim(),
            id: root.id,
            path: target.path,
            version: target.version,
            content: page.draft,
          });
          if (!version)
            throw Error("Missing commit result. Check GitHub before retrying.");
          setPages((all) =>
            all.map((item) =>
              item.id === page.id
                ? { ...item, saved: page.draft, file: { ...target, version } }
                : item,
            ),
          );
        }
        setRevision((value) => value + 1);
        setReview(undefined);
        setMessage("");
        return;
      }
      if (typeof action === "object") {
        if (action.action === "link") {
          const attachment = /^beepky-attachments\/([a-f0-9-]{36})$/i.exec(action.href);
          if (attachment && !action.wiki) {
            await location({ action: "previewAttachment", id: attachment[1] });
            return;
          }
          const link = await resolveLink(
            action.href,
            action.wiki,
            linked,
            source,
          );
          if (link.wiki)
            return setSearch({ wiki: link.wiki, anchor: link.anchor });
          if (!link.target) {
            if (link.anchor) setJump({ anchor: link.anchor });
            return;
          }
          action = {
            action: "read",
            target: linkedPage(link.target, book),
            anchor: link.anchor,
          };
        }
        const id = action.action === "read" ? action.target.root.id : action.id;
        const root = roots.find((item) => item.id === id);
        if (!root) throw Error("Add this location again.");
        if (action.action === "daily") {
          if (root.branch) throw Error("Choose a Files location.");
          const date = dateKey(new Date());
          const name = `${date}.md`;
          const open = pages.findIndex(
            (page) =>
              page.file?.root.id === id && page.file.path.join("/") === name,
          );
          if (open !== -1) return select(open);
          const listing = await location<{ entries: { name: string }[] }>({
            action: "list",
            id,
            path: [],
          });
          if (!listing.entries.some((item) => item.name === name)) {
            const content = `# ${date}\n\n`;
            const { version } = await location<Snapshot>({
              action: "create",
              id,
              path: [name],
              content,
            });
            remember(targetOf({ root, path: [name] }), Date.now());
            setRevision((value) => value + 1);
            openPages([
              {
                id: nextId.current++,
                name,
                draft: content,
                saved: content,
                file: { root, path: [name], version },
              },
            ]);
            return;
          }
          action = {
            action: "read",
            target: { root: reference(root), path: name },
          };
        }
        if (action.action === "create") {
          if (root.branch || !creating) return;
          let input = action.path.trim();
          if (folder && input.includes("/"))
            throw Error("Enter a filename without slashes.");
          if (folder && input && !input.includes("."))
            input += `.${folder.format ?? (isCanvas(name) ? "canvas" : "md")}`;
          if (folder?.format && !input.toLowerCase().endsWith(`.${folder.format}`))
            throw Error(`Enter a filename ending in .${folder.format}.`);
          if (folder && !template && (isCanvas(name) ? !isCanvas(input) : !/\.(md|markdown)$/i.test(input)))
            throw Error(isCanvas(name) ? "Enter a filename ending in .canvas." : "Enter a filename ending in .md or .markdown.");
          const path = action.directory
            ? [...action.directory.split("/"), input]
            : input.split("/");
          const filename = path.at(-1)!;
          if (
            path.some(
              (part) => !part || part.startsWith(".") || part.includes("\\"),
            ) ||
            !/\.(md|markdown|mdx|csv|canvas)$/i.test(filename) ||
            (!folder && isCanvas(filename) !== isCanvas(name))
          )
            throw Error(
              "Enter a relative path in the original format (.md, .markdown, .mdx, .csv or .canvas).",
            );
          if (
            pages.some(
              (page) =>
                page.file?.root.id === id &&
                page.file.path.join("/") === path.join("/"),
            )
          )
            throw Error("This file is already open. Choose a new name.");
          const content = template?.content ?? draft;
          const { version } = await location<{ version: string }>({
            action: "create",
            id,
            path,
            content,
          });
          setCreating(undefined);
          setRevision((value) => value + 1);
          const target = targetOf({ root, path });
          remember(target, Date.now());
          if (folder && !template) {
            attachNotes(documentKey, pageKey(target));
            if (current.pinned && !isPinned(target)) togglePin(target);
            update({
              name: filename,
              saved: content,
              file: { root, path, version },
              folder: undefined,
              autoName: false,
              copy: false,
              pinned: false,
            });
            return;
          }
          openPages([
            {
              id: nextId.current++,
              name: filename,
              saved: content,
              draft: content,
              file: { root, path, version },
            },
          ]);
          return;
        }
        if (action.action === "remove") {
          if (
            pages.some(
              (page) =>
                page.file?.root.id === id && writes.current.has(page.id),
            )
          )
            throw Error(
              "Wait for the file to finish saving before disconnecting.",
            );
          if (
            !(await confirm(
              `Remove ${label(root)} from Beepky? Open pages stay as copies. No files will be deleted.`,
              { okLabel: "Remove", cancelLabel: "Cancel" },
            ))
          )
            return;
          const result = await location<{ entries: Location[] }>({
            action: "remove",
            id: root.id,
          });
          if (root.branch) await forgetGitHub(root.id).catch(console.error);
          setRoots(result.entries);
          preferences(withoutLocation(workspace, root.id));
          if (browsing?.root.id === id) setBrowsing(undefined);
          setPages((all) =>
            all.map((page) =>
              (page.file ?? page.folder)?.root.id === root.id
                ? {
                    ...page,
                    file: undefined,
                    folder: undefined,
                    copy: true,
                    manual: false,
                    saveError: undefined,
                    stale: undefined,
                  }
                : page,
            ),
          );
          return;
        }
        const target = action.bookmark
          ? await resumeBook(reference(root), action.bookmark)
          : action.target;
        const { bookPath } = target;
        const path = target.path.split("/");
        const existing = pages.findIndex(
          (page) =>
            page.file?.root.id === root.id &&
            page.file.path.join("/") === target.path,
        );
        if (existing >= 0) {
          rememberListing(target);
          if (bookPath !== undefined)
            setPages((all) =>
              all.map((page, i) =>
                i === existing && page.file
                  ? { ...page, file: { ...page.file, bookPath } }
                  : page,
              ),
            );
          select(existing, action.anchor);
          if (target.find) sharing.setFind({ query: target.find });
          return;
        }
        const page = await readPage(nextId.current++, root, path, bookPath);
        rememberListing(target);
        openPages([page], action.anchor);
        if (target.find) sharing.setFind({ query: target.find });
        return;
      }
      if (action === "share" || action === "pdf") {
        await location({
          action,
          path: [name],
          content: action === "share" ? draft : undefined,
        });
        return;
      }
      if (action === "export") {
        if (
          (await invoke<boolean>("export_document", {
            name,
            content: draft,
          })) &&
          !file
        )
          update({
            saved: draft,
            recovered: false,
            copy: true,
            autoName: false,
          });
        return;
      }
      if (action === "forget") {
        if (writes.current.has(current.id)) return;
        if (
          (dirty || (current.autoName && draft.trim())) &&
          !(await confirm(
            current.autoName
              ? `Discard the local note ${name}?`
              : `Discard unsaved changes to ${name}?`,
            {
              kind: "warning",
              okLabel: "Discard",
              cancelLabel: "Keep editing",
            },
          ))
        )
          return;
        if (file && singleFile(file.root.id))
          await location({ action: "remove", id: file.root.id });
        sharing.switched();
        setJump(undefined);
        draftPositions.current.delete(current.id);
        const fallback = { ...blank, id: nextId.current++ };
        setPages((all) =>
          all.length === 1
            ? [fallback]
            : all.filter((page) => page.id !== current.id),
        );
        setIndex(Math.max(0, Math.min(index, pages.length - 2)));
        return;
      }
      if (action === "open")
        return openDocuments(await location<Incoming>({ action }));
      openDocuments({ files: [blankCsv], errors: [] });
    } catch (cause) {
      setError(String(cause));
    } finally {
      setBusy(false);
    }
  }

  function openDocuments({ files, errors }: Incoming) {
    const opened: Page[] = [];
    let existing = -1;
    for (const { name, content, id, version } of files) {
      if (id) {
        const index = pages.findIndex((page) => page.file?.root.id === id);
        if (index >= 0) {
          if (existing < 0) existing = index;
          continue;
        }
        if (opened.some((page) => page.file?.root.id === id)) continue;
      }
      const file =
        id && version
          ? { root: fileRoot(id), path: [name], version }
          : undefined;
      opened.push({
        id: nextId.current++,
        name,
        draft: content,
        saved: content,
        file,
        copy: !file,
      });
    }
    if (opened.length) openPages(opened);
    else if (existing >= 0) select(existing);
    if (errors.length) setError([...new Set(errors)].join(" "));
  }
  useEditorActions(
    frame,
    (action) => {
      if (action === "incoming") {
        void invoke<Incoming>("incoming_documents")
          .then((batch) => {
            setLaunchLocation(
              (previous) =>
                previous ??
                (batch.files.length || batch.errors.length
                  ? ""
                  : workspace.dailyLocation),
            );
            if (batch.files.length || batch.errors.length)
              setIncoming((all) => [...all, batch]);
          })
          .catch((cause) => setError(String(cause)));
        return;
      }
      if (busy || sharing.review || review) return;
      if (action === "open" || action === "add") return void run(action);
      if (overview && action === "find") return setSearch("files");
      if (action === "find") {
        setSearch(undefined);
        sharing.setFind({});
      }
      if (action === "files" || action === "search") setSearch(action);
    },
    setError,
  );
  // An Open In event can arrive while a picker, a save or a proposal is active.
  // Use the latest pages, not the snapshot at the time of the native event.
  const receive = useEffectEvent(() => {
    openDocuments({
      files: incoming.flatMap((batch) => batch.files),
      errors: incoming.flatMap((batch) => batch.errors),
    });
    setIncoming([]);
  });
  useEffect(() => {
    if (!launchLocation || !roots.length || restoring) return;
    setLaunchLocation("");
    if (
      (current.placeholder || current.copy || file) &&
      !dirty &&
      !incoming.length &&
      roots.some((root) => root.id === launchLocation && !root.branch)
    )
      void run({ action: "daily", id: launchLocation });
  }, [roots, launchLocation, restoring]);
  const blocked =
    busy ||
    !!sharing.review ||
    !!review ||
    !!creating ||
    !!search ||
    overview ||
    !!styling ||
    settings ||
    !!stickies ||
    daily ||
    history;
  // One scan at a time; a changed file object means Save, Disconnect or Reload won the race.
  const checking = useRef(false);
  const canReload = useEffectEvent(
    () =>
      !blocked &&
      !sharing.connected &&
      !document.hidden &&
      !document.querySelector("dialog[open], :popover-open"),
  );
  const checkFiles = useEffectEvent(async (only?: number) => {
    if (checking.current || document.hidden || (blocked && !overview)) return;
    checking.current = true;
    try {
      if (overview) {
        if (!busy && only === undefined && (await source.foldersChanged()))
          setRevision((value) => value + 1);
        return;
      }
      for (const page of pages) {
        const original = page.file;
        if (
          !original ||
          page.saving ||
          original.root.branch ||
          (only !== undefined && page.id !== only)
        )
          continue;
        if (document.hidden) break;
        const target = { id: original.root.id, path: original.path };
        let latest: Snapshot | undefined;
        let stale: string | undefined;
        try {
          const { version } = await location<{ version: string }>({
            action: "version",
            ...target,
          });
          if (version !== original.version) {
            stale =
              "This file changed in Files. Reload to compare it with your draft.";
            if (!edited(page) && canReload())
              latest = await location<Snapshot>({ action: "read", ...target });
          }
        } catch (cause) {
          stale = `Couldn’t check for changes. ${String(cause)}`;
        }
        if (!latest && stale === page.stale) continue;
        const safe = canReload();
        setPages((all) =>
          all.map((item) => {
            if (item.file !== original || item.saving) return item;
            if (!safe || !latest || edited(item)) return { ...item, stale };
            return {
              ...item,
              stale: undefined,
              saved: latest.content,
              draft: latest.content,
              file: { ...original, version: latest.version },
              reload: (item.reload ?? 0) + 1,
            };
          }),
        );
        if (latest) setRevision((value) => value + 1);
      }
    } finally {
      checking.current = false;
    }
  });
  useEffect(() => {
    const check = () => void checkFiles();
    const timer = window.setInterval(check, 15000);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  const visited = useRef(new WeakSet<FolderPath>());
  useEffect(() => {
    if (!file || file.root.branch) return;
    if (visited.current.has(file)) void checkFiles(current.id);
    visited.current.add(file);
  }, [current.id, file]);
  useEffect(() => {
    if (!incoming.length || blocked) return;
    const drain = () => {
      if (
        document.querySelector('dialog[open], [role="dialog"], :popover-open')
      )
        return;
      observer.disconnect();
      receive();
    };
    const observer = new MutationObserver(drain);
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["open"],
    });
    document.addEventListener("toggle", drain, true);
    drain();
    return () => {
      observer.disconnect();
      document.removeEventListener("toggle", drain, true);
    };
  }, [incoming, blocked]);

  function openPages(opened: Page[], anchor?: string) {
    const keep = (page: Page) => !emptyCapture(page);
    const next = pages.filter(keep).length;
    if (next === index) sharing.switched();
    setPages((all) => [...all.filter(keep), ...opened]);
    select(next, anchor);
  }
  function replaceDraft(text: string, latest?: Snapshot) {
    if (!file) return;
    sharing.switched();
    setJump(undefined);
    const next = {
      id: nextId.current++,
      name,
      draft: text,
      // Restoring history must keep the original blob SHA for a later conditional push.
      saved: latest?.content ?? saved,
      file: latest ? { ...file, version: latest.version } : file,
      manual: current.manual && text !== latest?.content,
    };
    const keep = dirty && draft !== text;
    const all = [...pages];
    if (keep)
      all.splice(
        index,
        1,
        {
          ...current,
          file: undefined,
          stale: undefined,
          manual: false,
          saveError: undefined,
        },
        next,
      );
    else all[index] = next;
    setPages(all);
    setIndex(index + Number(keep));
    if (latest) setRevision((value) => value + 1);
    setReview(undefined);
    setHistory(false);
    setError("");
  }
  const searchButton = (
    <button
      aria-label="Search locations…"
      aria-haspopup="dialog"
      aria-keyshortcuts="Meta+P"
      onClick={() => setSearch("files")}
    >
      <BookSearch /> <span>Search locations…</span>
    </button>
  );
  function icon(file: string) {
    return isCanvas(file) ? <Whiteboard /> : isCsv(file) ? <Table /> : <NoteIcon />;
  }
  function pageRow(page: Page) {
    const target =
      page.file && !singleFile(page.file.root.id)
        ? targetOf(page.file)
        : undefined;
    const custom = !isCsv(page.name) && readPageIcon(page.draft, page.name);
    return (
      <button
        key={page.id}
        data-nav-item=""
        aria-current={page === current ? "page" : undefined}
        aria-label={page === current ? `Return to ${page.name}` : page.name}
        title={target && fullPath(target)}
        onClick={() => select(pages.indexOf(page))}
      >
        {custom ? <PageIcon icon={custom} /> : icon(page.name)}
        <span>
          {target && workspace.docs && !isCsv(page.name) ? (
            <SavedPageTitle file={target} source={source} revision={revision} />
          ) : (
            page.name
          )}
        </span>
        {page.stale || page.saveError ? (
          <small>Check file</small>
        ) : page.file?.root.branch && edited(page) ? (
          <i className="md-unpublished" aria-label="Unpublished changes" />
        ) : null}
      </button>
    );
  }
  const openTarget = (target: OpenTarget) =>
    void run({ action: "read", target });
  const connected = (item: Target) =>
    roots.some((root) => root.id === item.root.id);
  // Leave the page in Recents, including pending writes and single-file grants.
  function closePage() {
    if (busy || sharing.review || review || capture) return;
    openPages([{ ...blank, id: nextId.current++, quiet: true }]);
    if (!home || !rail) openOverview();
  }
  function newDraft(folder?: Target, canvas = false) {
    if (busy || sharing.review || review) return;
    openPages([
      {
        ...blank,
        ...(canvas && { name: blankCanvas.name, draft: blankCanvas.content, saved: blankCanvas.content, copy: true }),
        id: nextId.current++,
        placeholder: false,
        folder,
      },
    ]);
  }
  function createHere(format?: "csv" | "canvas") {
    if (format !== "csv") return newDraft(destinationFolder, format === "canvas");
    if (!destinationFolder) return void run(format);
    setError("");
    setCreating({ ...destinationFolder, format });
  }
  const addLocations = (
    <div className="md-go-providers">
      <button aria-keyshortcuts="Shift+Meta+O" onClick={() => run("add")}>
        <FolderPlus />
        <span>
          Files folder…
          <small>Edit originals on this device or in cloud storage</small>
        </span>
      </button>
      <button onClick={() => run("github")}>
        <FolderSync />
        <span>
          GitHub repository…<small>Choose a repository and branch</small>
        </span>
      </button>
      {!icloud && (
        <button onClick={() => run("icloud")}>
          <DriveLogo provider="iCloud Drive" />
          <span>
            Beepky in iCloud…<small>Set a default folder for new notes</small>
          </span>
        </button>
      )}
    </div>
  );
  function savedPage(target: Target, status?: string) {
    return (
      <button
        key={pageKey(target)}
        title={fullPath(target)}
        aria-current={pageKey(target) === documentPath ? "page" : undefined}
        data-nav-item=""
        onClick={() => openTarget(target)}
      >
        <FileIcon
          file={target}
          nav={{
            source,
            current: documentPath,
            currentIcon: pageIcon,
            revision,
          }}
        />
        <span>
          {workspace.docs && !isCsv(target.path) ? (
            <SavedPageTitle file={target} source={source} revision={revision} />
          ) : (
            basename(target.path)
          )}
        </span>
        {status !== "" && (
          <small>
            {status ?? target.path.split("/").at(-2) ?? target.root.path}
          </small>
        )}
      </button>
    );
  }
  const [allRecent, setAllRecent] = useState(false);
  function showRecent() {
    openOverview();
    setAllRecent(true);
    disclosure.setExpanded("Recents", true);
    requestAnimationFrame(() => {
      const list = frame.current?.parentElement?.querySelector(".md-go-list");
      if (list) list.scrollTop = 0;
    });
  }
  function collection(label: "Pinned" | "Recents") {
    const pins = label === "Pinned";
    const open = ordered.filter((page) => (pins ? page.pinned : !page.pinned));
    const saved = (pins ? workspace.pins : workspace.recent).filter(
      (target) => connected(target) && (pins || !isPinned(target)),
    );
    const rows = [
      ...open
        .filter(
          (page) =>
            !page.file ||
            singleFile(page.file.root.id) ||
            !isPinned(targetOf(page.file)),
        )
        .map(pageRow),
      ...saved
        .filter(
          (target) =>
            !open.some(
              (p) => p.file && pageKey(targetOf(p.file)) === pageKey(target),
            ),
        )
        .map((target) => savedPage(target, "")),
    ];
    if (!rows.length) return null;
    return (
      <details
        className="md-home-group"
        open={workspace.expanded[label] ?? true}
        onToggle={(event) => {
          const expanded = event.currentTarget.open;
          if (expanded !== (workspace.expanded[label] ?? true))
            disclosure.setExpanded(label, expanded);
        }}
      >
        <summary>
          {label} <ChevronRight />
        </summary>
        {pins || allRecent ? rows : rows.slice(0, 3)}
        {!pins && rows.length > 3 && (
          <button
            className="md-recent-more"
            onClick={() => setAllRecent(!allRecent)}
          >
            {allRecent ? "Show less" : `All ${rows.length} pages`}
          </button>
        )}
      </details>
    );
  }
  function reviewPush(page: Page, fromHome = false) {
    if (
      !page.file?.root.account ||
      !edited(page) ||
      busy ||
      sharing.review ||
      review
    )
      return;
    if (home || page !== current) select(pages.indexOf(page));
    setError("");
    setStaged(fromHome ? [] : [page.id]);
    setMessage(undefined);
    setReview("commit");
  }
  function locationOverview(root: LocationRef) {
    const drafts = pages.filter((page) => page.folder?.root.id === root.id);
    const files = new Map<string, Target>();
    for (const item of workspace.recent)
      if (item.root.id === root.id)
        files.set(item.path, { root, path: item.path });
    const unsaved = new Set<string>();
    let publish: Page | undefined;
    for (const page of pages) {
      if (page.file?.root.id !== root.id) continue;
      const target = targetOf(page.file);
      files.set(target.path, target);
      if (edited(page)) {
        unsaved.add(target.path);
        if (page.file.root.account && (!publish || page === current))
          publish = page;
      }
    }
    return (
      <section
        className="md-go-overview"
        aria-label="Location overview"
        key={root.id}
      >
        {browsing?.fresh && (
          <button onClick={() => setStyling(root)}>
            <Palette /> Writing space
          </button>
        )}
        <details open>
          <summary>Continue working</summary>
          {drafts.map((page) => (
            <button
              key={page.id}
              data-nav-item=""
              onClick={() => select(pages.indexOf(page))}
            >
              {icon(page.name)} <span>{page.name}</span> <small>Draft</small>
            </button>
          ))}
          {[...files.values()]
            .slice(0, 5)
            .map((target) =>
              savedPage(
                target,
                unsaved.has(target.path)
                  ? "Unsaved"
                  : parentFolder(target).path,
              ),
            )}
          {!drafts.length &&
            !files.size &&
            (root.branch ? (
              <p>Open a file below to start reading.</p>
            ) : (
              <button onClick={() => createHere()}>
                <SquarePen /> Create a document
              </button>
            ))}
        </details>
        {publish && (
          <button
            aria-haspopup="dialog"
            onClick={() => reviewPush(publish, true)}
          >
            <GitCommitHorizontal /> Publish changes…
          </button>
        )}
        <LocationChanges
          root={root}
          workspace={workspace}
          update={preferences}
          source={source}
          open={openTarget}
        />
        <h3>Files</h3>
      </section>
    );
  }
  const openOverview = () => {
    setHome(true);
    resetFolder();
  };
  function closeOverview() {
    resetFolder();
    setHome(false);
  }
  const [swiping, setSwiping] = useState(false);
  const sidebar = useRef<HTMLElement>(null);
  const homeList = useRef<HTMLDivElement>(null);
  const swipe = useRef<{
    x: number;
    y: number;
    distance: number;
    width?: number;
    settling?: Animation[];
  } | null>(null);
  function resetSwipe() {
    swipe.current?.settling?.forEach((a) => a.cancel());
    swipe.current = null;
    if (frame.current) {
      frame.current.style.translate = "";
      frame.current.style.filter = "";
    }
    if (sidebar.current) {
      sidebar.current.style.translate = "";
      sidebar.current.style.opacity = "";
    }
    if (homeList.current) homeList.current.style.translate = "";
    setSwiping(false);
  }
  // Rotation can replace full-screen Home with a rail mid-gesture.
  useLayoutEffect(() => resetSwipe, [home, rail]);
  function swipePanels(width: number, distance: number) {
    const revealed = home ? width - distance : distance;
    // On phones the list slides, but the glass dock and editor stay put.
    if (!rail) {
      const progress = revealed / width;
      return [
        [frame.current!, "filter", `blur(${16 * progress}px)`],
        [sidebar.current!, "opacity", String(progress)],
        [homeList.current!, "translate", `${revealed - width}px`],
      ] as const;
    }
    // An open iPad rail already occupies its width in the flex layout.
    return [
      [frame.current!, "translate", `${revealed - (home ? width : 0)}px`],
      [sidebar.current!, "translate", `${revealed - width}px`],
    ] as const;
  }
  function beginSwipe(event: React.TouchEvent<HTMLElement>) {
    if (swipe.current) return endSwipe(false);
    const target = event.target as Element;
    if (
      busy || review || sharing.review || event.touches.length !== 1 ||
      (window.visualViewport?.scale ?? 1) !== 1 ||
      target.closest(
        "dialog, [popover], input, select, .md-note-tools, .md-outline, .canvas-editor, .tableWrapper, pre, .file-embed, [data-table-focus]",
      ) ||
      !target.closest(home ? ".md-home" : ".md-mobile-frame")
    ) return;
    const { clientX: x, clientY: y } = event.touches[0];
    if (!home && (
      x - frame.current!.getBoundingClientRect().left > 32 ||
      window.getSelection()?.isCollapsed === false
    )) return;
    swipe.current = { x, y, distance: 0 };
  }
  function moveSwipe(event: React.TouchEvent<HTMLElement>) {
    const start = swipe.current;
    if (!start || start.settling) return;
    if (event.touches.length !== 1) return endSwipe(false);
    const { clientX, clientY } = event.touches[0];
    const dx = (clientX - start.x) * (home ? -1 : 1);
    const dy = Math.abs(clientY - start.y);
    if (dx < -8 || (dy > 8 && dy * 2 > dx)) return endSwipe(false);
    start.distance = Math.max(0, dx);
    if (!start.width) {
      if (dx < 8 || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      // Mount Home once, without committing navigation or reflowing the editor.
      flushSync(() => setSwiping(true));
      start.width = (rail ? sidebar : frame).current!.offsetWidth;
    }
    const distance = Math.min(start.width, start.distance);
    for (const [node, property, value] of swipePanels(start.width, distance))
      node.style[property] = value;
  }
  async function endSwipe(released: boolean) {
    const start = swipe.current;
    if (!start || start.settling) return;
    const commit = released && start.distance >= 64;
    if (!start.width) {
      swipe.current = null;
      if (commit) (home ? closeOverview : openOverview)();
      return;
    }
    const panels = swipePanels(start.width, commit ? start.width : 0);
    start.settling = panels.map(([node, property, value]) =>
      node.animate([{ [property]: node.style[property] }, { [property]: value }], {
        duration: 250,
        easing: "cubic-bezier(0.32, 0.72, 0, 1)",
        fill: "forwards",
      }),
    );
    await Promise.allSettled(start.settling.map((a) => a.finished));
    if (swipe.current !== start) return;
    flushSync(() => {
      resetSwipe();
      if (commit) (home ? closeOverview : openOverview)();
    });
  }
  const refresh = () => setRevision((value) => value + 1);
  function save() {
    if (!saveFolder) return void saveFile(current);
    setError("");
    setCreating(saveFolder);
  }
  const canSaveInPlace = !!saveFolder || (!!file && !github);
  function bar(menuId: string, sidebarButton?: ReactNode) {
    return (
      <nav className="md-mobile-bar" aria-label="Document navigation">
        <button
          className="md-bubble"
          data-glass={
            rail ? "sidebar.left" : capture ? "house" : "chevron.left"
          }
          aria-label={rail ? (home ? "Hide sidebar" : "Show sidebar") : "Home"}
          aria-expanded={rail ? home : undefined}
          aria-keyshortcuts="Meta+L Meta+E"
          onClick={home ? closeOverview : openOverview}
        >
          {rail ? <PanelLeft /> : capture ? <House /> : <ChevronLeft />}
        </button>
        {dirty && (
          <span
            className="md-save-status"
            role="status"
            aria-label="Unsaved changes"
          />
        )}
        {saveFolder && (
          <button
            className="md-bubble"
            data-glass="document.badge.plus"
            aria-label={
              current.folder ? "Create file in folder" : "Save to iCloud Drive"
            }
            onClick={save}
          >
            <Save />
          </button>
        )}
        {sidebarButton}
        <button
          className="md-bubble"
          data-glass="ellipsis"
          aria-description={linked ? fullPath(linked) : name}
          popoverTarget={menuId}
          aria-label="File actions"
        >
          <Ellipsis />
        </button>
        {!capture && (
          <button
            className="md-bubble"
            data-glass="xmark"
            aria-label="Close file"
            aria-keyshortcuts="Meta+W"
            onClick={closePage}
          >
            <X />
          </button>
        )}
      </nav>
    );
  }
  function shortcuts() {
    const previous = ordered[0];
    return (
      <nav
        ref={focusCapture}
        className="md-capture-actions"
        aria-label="Capture shortcuts"
      >
        {previous && (
          <button
            className="md-bubble md-resume"
            data-glass={isCanvas(previous.name) ? "rectangle.and.pencil.and.ellipsis" : isCsv(previous.name) ? "tablecells" : "doc.text"}
            aria-label={`Resume ${previous.name}`}
            onClick={() => select(pages.indexOf(previous))}
          >
            {icon(previous.name)}
            <span>{previous.name.replace(/\.md$/i, "")}</span>
          </button>
        )}
        <button
          className="md-bubble"
          data-glass="magnifyingglass"
          aria-label="Search notes"
          onClick={() => setSearch("files")}
        >
          <Search />
        </button>
        <button
          className="md-bubble"
          data-glass="note"
          aria-label="Sticky note"
          onClick={() => setStickies({ all: true, add: true })}
        >
          <StickyNote />
        </button>
      </nav>
    );
  }
  const newFileActions = (
    <>
      <button onClick={() => createHere("csv")}>
        <FileSpreadsheet /> New CSV
      </button>
      <button onClick={() => createHere("canvas")}>
        <Whiteboard /> New canvas
      </button>
      {destinationFolder && (
        <button onClick={() => newDraft()}>
          <FileText /> Note without a folder
        </button>
      )}
      {!!destinations.length && (
        <button
          onClick={() => {
            if (overview) closeOverview();
            setDaily(true);
          }}
        >
          <CalendarDays /> Daily file…
        </button>
      )}
    </>
  );
  const saveAsNew = (
    <button
      aria-keyshortcuts={
        !file && !saveFolder && icloud ? "Meta+S" : undefined
      }
      onClick={() => {
        setError("");
        setCreating("copy");
      }}
    >
      <FolderPlus /> Save to folder…
    </button>
  );
  const navigationActions = (
    <>
      <button onClick={openOverview}>
        <BookOpen /> Open pages
      </button>
      {pages.length > 1 && (
        <>
          <button
            aria-label="Previous page"
            disabled={!index}
            onClick={() => select(index - 1)}
          >
            <ChevronLeft />
            Previous page
          </button>
          <button
            aria-label="Next page"
            disabled={index === pages.length - 1}
            onClick={() => select(index + 1)}
          >
            <ChevronRight />
            Next page
          </button>
        </>
      )}
      {previous >= 0 && (
        <button aria-label="Back" onClick={back}>
          <ChevronLeft />
          Back
        </button>
      )}
    </>
  );
  return (
    <main
      className="md-app md-mobile"
      onClick={dismissBackdrop}
      onTouchStartCapture={beginSwipe}
      onTouchMoveCapture={moveSwipe}
      onTouchEndCapture={() => endSwipe(true)}
      onTouchCancelCapture={() => endSwipe(false)}
      data-swiping={swiping || undefined}
      data-overview={overview || undefined}
      data-size={workspace.size}
      data-width={workspace.width}
      {...writingAttributes(writing, pageIcon)}
      inert={working}
      aria-busy={busy}
    >
      {stickies && (
        <MobileStickies
          {...stickies}
          source={(key) => {
            const page = pages.find(
              (p) =>
                (p.file && !singleFile(p.file.root.id)
                  ? pageKey(targetOf(p.file))
                  : `draft:${p.id}`) === key,
            );
            const root = locations.find(
              (r) => key === r.id || key.startsWith(r.id + "/"),
            );
            if (!page && !root) return;
            const path = root ? key.slice(root.id.length + 1) : "";
            return {
              name: page?.name ?? (basename(path) || root!.path),
              open: () => {
                setStickies(undefined);
                if (page) select(pages.indexOf(page));
                else if (root) {
                  if (path) openTarget({ root, path });
                  else browse({ root, path });
                }
              },
            };
          }}
          target={documentKey}
          location={linked?.root.id}
          close={() => setStickies(undefined)}
          insert={
            isCsv(name) || isMdx(name) || isCanvas(name)
              ? undefined
              : (text) => {
                  sharing.edited();
                  update({
                    draft: draft + (draft ? "\n\n" : "") + text,
                    placeholder: false,
                    reload: (current.reload ?? 0) + 1,
                  });
                  setStickies(undefined);
                }
          }
        />
      )}
      {daily && (
        <dialog
          ref={(node) => {
            if (node && !node.open) node.showModal();
          }}
          className="md-pair"
          aria-label="Daily file"
          onCancel={() => setDaily(false)}
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              const id = String(data.get("location"));
              preferences({ dailyLocation: data.has("launch") ? id : "" });
              setDaily(false);
              void run({ action: "daily", id });
            }}
          >
            <h2>Daily file</h2>
            <p>Open {dateKey(new Date())}.md or create it if missing.</p>
            <label>
              Files location
              <select
                name="location"
                defaultValue={workspace.dailyLocation || defaultFilesId}
              >
                {destinations.map((root, i) => (
                  <option key={root.id} value={root.id}>
                    {root.name} · {i + 1}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <input
                type="checkbox"
                name="launch"
                defaultChecked={!!workspace.dailyLocation}
              />{" "}
              Open at launch
            </label>
            <footer>
              <button type="button" onClick={() => setDaily(false)}>
                Cancel
              </button>
              <button>Open today</button>
            </footer>
          </form>
        </dialog>
      )}
      {styling && (
        <LocationStyleDialog
          root={styling}
          workspace={workspace}
          update={preferences}
          close={() => setStyling(undefined)}
        />
      )}
      {settings && (
        <Settings
          icon={appIcon}
          writingEnabled
          documentPath={documentPath}
          locationPath={locationId}
          workspace={workspace}
          update={preferences}
          close={() => setSettings(false)}
        />
      )}
      {(home || swiping) && (
        <aside
          ref={sidebar}
          className="md-home"
          data-rail={rail}
          data-preview={!home || undefined}
          aria-label="Home"
          inert={restoring || !home}
          onKeyDown={(event) => {
            if (
              event.key === "Escape" &&
              !event.currentTarget.querySelector(":popover-open")
            )
              closeOverview();
          }}
        >
          <div className={rail ? "md-home-bar" : "md-home-bar md-bubble"}>
            <button
              className={rail ? "md-bubble md-home-search" : "md-home-search"}
              data-glass="magnifyingglass"
              aria-label="Search notes"
              aria-haspopup="dialog"
              aria-keyshortcuts="Meta+P"
              onClick={() => setSearch("files")}
            >
              <Search />{rail && " Search"}
            </button>
            <button
              className={rail ? "md-bubble" : undefined}
              data-glass="gearshape"
              aria-label="Settings"
              aria-keyshortcuts="Meta+,"
              onClick={() => setSettings(true)}
            >
              <SettingsIcon />
            </button>
          </div>
          <div
            className="md-go-list"
            ref={(node) => {
              homeList.current = node;
              if (node && browsing?.top && !node.scrollTop)
                node.scrollTop = browsing.top;
            }}
          >
            {error && !creating && !review && (
              <div role="alert">
                {error}
                <button onClick={() => setError("")}>Dismiss</button>
              </div>
            )}
            {!browsing && collection("Recents")}
            <LocationPicker
              current={selectedFolder}
              currentPage={documentPath}
              currentIcon={pageIcon}
              openPage={openTarget}
              newPage={newDraft}
              openFile={() => void run("open")}
              connectCloud={() => void run("icloud")}
              pending={(root) => {
                const changes = pages.filter(
                  (page) =>
                    page.file?.root.id === root.id &&
                    page.file.root.account &&
                    edited(page),
                );
                if (!changes.length) return null;
                return (
                  <button
                    className="md-pending"
                    data-glass="arrow.up"
                    aria-label={`Review ${changes.length} unpublished changes in ${root.path}`}
                    onClick={() => reviewPush(changes[0], true)}
                  >
                    <ArrowUp />
                    {changes.length}
                  </button>
                );
              }}
              folder={browsing}
              workspace={workspace}
              update={preferences}
              style={setStyling}
              locations={locations}
              icon={rootIcon}
              browse={browse}
              up={up}
              source={source}
              refresh={refresh}
              remove={(id) => void run({ action: "remove", id })}
              add={addLocations}
              options={!rail && (
                <>
                  <button
                    aria-keyshortcuts="Meta+E Meta+L"
                    onClick={closeOverview}
                  >
                    <FileText /> Return to editor
                  </button>
                  <button onClick={() => setStickies({ all: true })}>
                    <StickyNote /> Stickies
                  </button>
                  <hr />
                  {destinationFolder && (
                    <>
                      <strong>
                        Create in{" "}
                        {destinationFolder.path
                          ? fullPath(destinationFolder)
                          : destinationFolder.root.path}
                      </strong>
                      <button onClick={() => createHere()}>
                        <SquarePen /> New note
                      </button>
                    </>
                  )}
                  {newFileActions}
                </>
              )}
            >
              {browsing && (
                <div className="md-browser" {...locationLook}>
                  {!browsing.path && locationOverview(browsing.root)}
                  <FolderContents
                    key={pageKey(browsing)}
                    folder={browsing}
                    source={source}
                    current={documentPath}
                    currentIcon={pageIcon}
                    docs={workspace.docs}
                    hideEmpty={workspace.hideEmpty}
                    revision={revision}
                    icon={icon}
                    browse={browse}
                    open={openTarget}
                    refresh={refresh}
                  />
                </div>
              )}
            </LocationPicker>
            {!browsing && (
              <>
                {collection("Pinned")}
                {workspace.books.map((bookmark) => {
                  if (
                    bookmark.id === book?.root.id &&
                    bookmark.path === book.path
                  )
                    return null;
                  const root = locations.find((r) => r.id === bookmark.id);
                  return (
                    root && (
                      <button
                        data-nav-item=""
                        key={pageKey({ root, path: bookmark.path })}
                        title={fullPath({ root, path: bookmark.path })}
                        onClick={() =>
                          run({
                            action: "read",
                            target: { root, path: bookmark.page },
                            bookmark,
                          })
                        }
                      >
                        <BookOpen />
                        Resume {basename(bookmark.path) || root.path}
                      </button>
                    )
                  );
                })}
              </>
            )}
          </div>
          <button
            className="md-home-compose md-bubble md-primary"
            data-glass="square.and.pencil"
            aria-label="New note"
            aria-keyshortcuts="Meta+N"
            onClick={() =>
              newDraft(browsing && !browsing.root.branch ? browsing : undefined)
            }
          >
            <SquarePen />{!rail && <span>New</span>}
          </button>
        </aside>
      )}
      {search && (
        <SearchDialog
          source={source}
          locations={locations}
          recent={workspace.recent}
          current={address?.root.id}
          mode={search}
          local={ordered
            .filter((p) => !p.file || singleFile(p.file.root.id))
            .map((p) => ({
              id: p.id,
              name: p.name,
              content: p.draft,
              open: () => select(pages.indexOf(p)),
            }))}
          wikiFrom={linked?.path}
          docs={workspace.docs}
          setSearch={setSearch}
          open={(target) => {
            setSearch(undefined);
            if (typeof search === "object")
              void run({
                action: "read",
                target: linkedPage(target, book),
                anchor: search.anchor,
              });
            else openTarget(target);
          }}
          add={() => {
            setSearch(undefined);
            void run("add");
          }}
        />
      )}
      {creating && (
        <dialog
          ref={destination}
          className="md-pair md-create"
          aria-labelledby="create-heading"
          onCancel={(event) => {
            if (busy) event.preventDefault();
            else {
              setCreating(undefined);
              setError("");
            }
          }}
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              const id = String(data.get("id"));
              const subfolder = id ? undefined : folder;
              void run({
                action: "create",
                id: subfolder?.root.id ?? id,
                directory: subfolder?.path,
                path: String(data.get("path")),
              });
            }}
          >
            <h2 id="create-heading">
              {template
                ? "New CSV"
                : folder
                  ? isCanvas(name) ? "New canvas" : "New document"
                  : "Save as new file"}
            </h2>
            {!folder && (
              <p>
                Creates a new file in a connected folder. Future saves update
                that file. The original stays open.
              </p>
            )}
            <label>
              {folder ? "Filename" : "Path in an existing folder"}
              <input
                name="path"
                required
                defaultValue={
                  folder
                    ? template
                      ? ""
                      : name
                    : file && !github
                      ? file.path.join("/").replace(/(\.[^.]+)$/, " copy$1")
                      : name
                }
                placeholder={
                  template
                    ? template.name
                    : folder
                      ? "Untitled.md"
                      : "Notes/Idea.md"
                }
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
              />
            </label>
            <label>
              Files location
              <select
                name="id"
                defaultValue={
                  folder?.path ? "" : (folder?.root.id ?? defaultFilesId)
                }
              >
                {folder?.path && (
                  <option value="">
                    {folder.root.path} / {folder.path}
                  </option>
                )}
                {destinations.map((root, i) => (
                  <option key={root.id} value={root.id}>
                    {root.name}
                    {root.id === icloud?.id
                      ? " · iCloud"
                      : destinations.some(
                            (other) =>
                              other !== root && other.name === root.name,
                          )
                        ? ` · ${i + 1}`
                        : ""}
                  </option>
                ))}
              </select>
            </label>
            {error && <p role="alert">{error}</p>}
            <footer>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setCreating(undefined);
                  setError("");
                }}
              >
                Cancel
              </button>
              <button type="submit" disabled={busy}>
                Create file
              </button>
            </footer>
          </form>
        </dialog>
      )}
      {history && github && file && (
        <MobileGit
          root={file.root}
          sharedAuthors={source.sharedAuthors}
          path={file.path}
          draft={draft}
          saved={saved}
          restore={(text) => replaceDraft(text)}
          close={() => setHistory(false)}
        />
      )}
      {review && file && (
        <dialog
          ref={comparison}
          className="md-pair md-comparison"
          aria-labelledby="review-heading"
          onCancel={(event) => {
            if (busy) event.preventDefault();
          }}
          onClose={() => setReview(undefined)}
        >
          <h2 id="review-heading">
            {review === "commit" ? "Review changes" : "Review latest version"}
          </h2>
          <p>
            {label(file.root)}
            {review !== "commit" && ` › ${file.path.join(" › ")}`}
          </p>
          {review === "commit" ? (
            <>
              {changes.length > 1 && changes.length <= 32 && (
                <button
                  onClick={() =>
                    setStaged(
                      selected.length === changes.length
                        ? []
                        : changes.map((p) => p.id),
                    )
                  }
                >
                  {selected.length === changes.length
                    ? "Deselect all"
                    : "Select all"}
                </button>
              )}
              {changes.length > 32 && <p>Publish up to 32 files at a time.</p>}
              {changes.map((page) => (
                <div key={page.id}>
                  <label>
                    <input
                      type="checkbox"
                      checked={staged.includes(page.id)}
                      disabled={
                        selected.length >= 32 && !staged.includes(page.id)
                      }
                      onChange={(event) =>
                        setStaged(
                          event.target.checked
                            ? [...staged, page.id]
                            : staged.filter((id) => id !== page.id),
                        )
                      }
                    />{" "}
                    {page.file!.path.join("/")}
                  </label>
                  {staged.includes(page.id) && (
                    <Comparison before={page.saved} after={page.draft} />
                  )}
                </div>
              ))}
              <label>
                Commit message
                <input
                  maxLength={240}
                  value={message}
                  onChange={(event) => setMessage(event.target.value)}
                />
              </label>
              <p>
                Publish{" "}
                {selected.length === 1
                  ? "one file"
                  : `${selected.length} files`}{" "}
                directly to {github} as @{file.root.account}.
              </p>
            </>
          ) : (
            <>
              <Comparison before={draft} after={review.content} />
              {dirty && draft !== review.content && (
                <>
                  <p>
                    Opening the latest version keeps your edits as a separate
                    copy.
                  </p>
                  {merge === undefined ? (
                    <button onClick={() => setMerge(draft)}>
                      Merge edits…
                    </button>
                  ) : (
                    <label>
                      Merge into the latest version
                      <textarea
                        rows={8}
                        value={merge}
                        onChange={(event) => setMerge(event.target.value)}
                      />
                    </label>
                  )}
                </>
              )}
            </>
          )}
          {error && <p role="alert">{error}</p>}
          <footer>
            <button disabled={busy} onClick={() => setReview(undefined)}>
              Cancel
            </button>
            {review === "commit" ? (
              <button
                className="md-publish-confirm"
                data-glass=""
                disabled={busy || !selected.length || !message.trim()}
                onClick={() => run("commit")}
              >
                Commit and push
              </button>
            ) : (
              <button
                onClick={() => replaceDraft(merge ?? review.content, review)}
              >
                {merge === undefined ? "Open latest" : "Use merged draft"}
              </button>
            )}
          </footer>
        </dialog>
      )}
      <div
        className="md-mobile-frame md-mobile-editor"
        ref={frame}
        inert={overview}
      >
        <FileImageLoader.Provider value={loadImage}>
          <DocumentEditor
            key={`${current.id}:${sharing.generation}:${current.reload ?? 0}`}
            canvasTheme={canvasTheme}
            pageIcon={pageIcon}
            photoKey={documentKey}
            onSticky={(quote) => setStickies({ add: true, quote })}
            position={
              linked
                ? readingPosition(linked)
                : {
                    key: documentKey,
                    top: draftPositions.current.get(current.id) ?? 0,
                    save: (top) => draftPositions.current.set(current.id, top),
                  }
            }
            compact
            review={sharing.review}
            jump={jump}
            onLink={(href, wiki) => void run({ action: "link", href, wiki })}
            findRequest={sharing.find}
            name={name}
            value={draft}
            onChange={(draft) => {
              sharing.edited();
              update({ draft, placeholder: false });
            }}
            notice={
              <>
                {sharing.notice}
                {recoveryFailed && (
                  <div role="alert">
                    Recovery storage unavailable. Save a copy before leaving.
                  </div>
                )}
                {current.recovered && (
                  <div role="status" className="md-sharing">
                    Recovered draft · Save a copy to keep it.
                  </div>
                )}
                {current.saveError && (
                  <div role="alert">
                    {current.saveError} <button onClick={save}>Retry</button>{" "}
                    <button onClick={() => run("reload")}>Compare…</button>
                  </div>
                )}
                {current.manual && !current.saveError && (
                  <div className="md-sharing">
                    Shared edits are draft only.{" "}
                    <button onClick={save}>Save to original</button>
                  </div>
                )}
                {current.stale && (
                  <div role="alert">
                    {current.stale}
                    <button onClick={() => run("reload")}>Compare…</button>
                  </div>
                )}
                {error && !review && !creating && !overview && (
                  <div role="alert">
                    {error}
                    <button onClick={() => setError("")}>Dismiss</button>
                  </div>
                )}
              </>
            }
            breadcrumbs={bar}
            navigation={book && (
              <PageNavigation book={book} currentIcon={pageIcon} disclosure={disclosure} open={openTarget} />
            )}
            quickActions={
              capture && (
                <>
                  <button onClick={() => setSearch("files")}>
                    <Search /> Search notes
                  </button>
                  <button onClick={() => setStickies({ all: true })}>
                    <StickyNote /> Stickies
                  </button>
                  <button onClick={() => run("open")}>
                    <FolderOpen /> Open file…
                  </button>
                </>
              )
            }
            capture={
              capture && !working && !current.quiet ? shortcuts : undefined
            }
            searchAction={
              <>
                {navigationActions}
                {searchButton}
              </>
            }
            actions={{
              save: (
                <>
                  {canSaveInPlace && (
                    <button
                      aria-keyshortcuts="Meta+S"
                      aria-label="Save"
                      disabled={!!file && (!dirty || current.saving)}
                      onClick={save}
                    >
                      <Save /> Save
                    </button>
                  )}
                  {destinations.length > 0 && saveAsNew}
                </>
              ),
              edit: (
                <>
                  <hr />
                  <button onClick={() => setStickies({ add: true })}>
                    <StickyNote /> Add sticky
                  </button>
                  <button onClick={() => setStickies({})}>
                    <StickyNote /> Saved stickies…
                  </button>
                  {!isMdx(name) && !isCanvas(name) && sharing.action}
                </>
              ),
              focus: workspace.writingFocus,
              exitFocus: () => preferences({ writingFocus: "" }),
              saveAs: () => run("export"),
              exportPdf: () => run("pdf"),
              saveAsDefault: (!file && !current.folder && !icloud) || !!github,
              settings: () => setSettings(true),
              recent: showRecent,
              pin: () =>
                linked
                  ? togglePin(linked)
                  : update({ pinned: !current.pinned }),
              pinned: linked ? isPinned(linked) : current.pinned,
              reload: file && !current.saving ? () => run("reload") : undefined,
              reloadLabel: github ? "Pull latest file…" : "Reload from Files…",
              extra: (
                <>
                  <button
                    aria-keyshortcuts="Meta+N"
                    aria-label="New document"
                    onClick={() => createHere()}
                  >
                    <SquarePen /> New note
                  </button>
                  {rail && newFileActions}
                  {!capture && (
                    <>
                      <button onClick={closePage}>
                        <X /> Close page
                      </button>
                      <button
                        disabled={current.saving}
                        onClick={() => run("forget")}
                      >
                        <FileMinus /> Forget page…
                      </button>
                    </>
                  )}
                </>
              ),
            }}
            fileActions={
              <>
                {file && github && (
                  <button
                    disabled={!dirty || !file.root.account}
                    onClick={() => reviewPush(current)}
                  >
                    <GitCommitHorizontal />
                    {file.root.account
                      ? "Review and push…"
                      : "GitHub · Read only"}
                  </button>
                )}
                {github && (
                  <button onClick={() => setHistory(true)}>
                    <History /> Version history…
                  </button>
                )}
                <button onClick={() => setStickies({ all: true })}>
                  <StickyNote /> All stickies
                </button>
                <button onClick={() => run("share")}>
                  <Share /> Share a copy…
                </button>
              </>
            }
          />
        </FileImageLoader.Provider>
        {!sharing.review && !isCsv(name) && !isMdx(name) && !isCanvas(name) && (
          <MobileMargins
            key={documentKey}
            target={documentKey}
            location={linked?.root.id}
            open={(noteId) => setStickies({ noteId })}
          />
        )}
        {github && file.root.account && dirty && !sharing.review && (
          <button
            className="md-bubble md-primary md-publish"
            data-glass="arrow.up"
            aria-label="Review and publish changes"
            aria-haspopup="dialog"
            onClick={() => reviewPush(current)}
          >
            <ArrowUp />
          </button>
        )}
      </div>
    </main>
  );
}
