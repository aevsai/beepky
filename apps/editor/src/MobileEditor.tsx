import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { confirm } from "@tauri-apps/plugin-dialog";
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
import appIcon from "../src-tauri/icons/icon.png";
import {
  BookOpen,
  ChevronRight,
  FileSearch,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  GitBranch,
  History,
  PanelLeft,
  PanelLeftClose,
  RefreshCw,
  SquarePen,
} from "@beepky/ui/icons";
import {
  CalendarDays,
  Palette,
  StickyNote,
  Check,
  ChevronLeft,
  Plus,
  Ellipsis,
  GitCommitHorizontal,
  Save,
  Share,
  X,
} from "lucide-react";
import { blankCsv, DocumentEditor, isMdx } from "./DocumentEditor";
import { Comparison } from "./Versions";
import { MobileGit } from "./MobileGit";
import {
  FolderContents,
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
  Sidebar,
  SidebarDivider,
  styleOverride,
  useBook,
  useWorkspace,
  withoutLocation,
  writingStyle,
  type Bookmark,
  type Location as LocationRef,
  type OpenTarget,
  type Target,
} from "./Workspace";
import { usePageIcon } from "./Metadata";
import { writingAttributes } from "./Writing";
import { dateKey } from "./Notes";
import { MobileStickies } from "./MobileStickies";
import { edited, openSession, useRecovery } from "./mobile-drafts";
import { useWelcomeNote } from "./welcome";
import { useEditorActions } from "./navigation-shortcuts";
import "./mobile.css";

type Snapshot = { content: string; version: string };
type Incoming = { files: [string, string][]; errors: string[] };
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
  | { action: "create"; id: string; path: string }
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
  reload?: number;
  pinned?: boolean;
  placeholder?: boolean;
  notes?: Note[];
  file?: FolderPath & { version: string };
};
const blank: Page = {
  id: 0,
  name: "Untitled.md",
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
const iconModes = ["Line icons", "Emoji", "No icons"] as const;

export function MobileEditor() {
  const welcome = useWelcomeNote("mobile");
  const {
    workspace,
    update: preferences,
    disclosure,
    remember,
    readingPosition,
    isPinned,
    togglePin,
  } = useWorkspace(pageKey, { hideEmpty: false });
  const [settings, setSettings] = useState(false);
  const [styling, setStyling] = useState<LocationRef>();
  const [search, setSearch] = useState<SearchMode | "go">();
  const [browsing, setBrowsing] = useState<Target & { top?: number }>();
  const [trail, setTrail] = useState<(number | (Target & { top?: number }))[]>(
    [],
  );
  const draftPositions = useRef(new Map<number, number>());
  const [creating, setCreating] = useState<
    "copy" | (Target & { csv: boolean })
  >();
  const folder = creating === "copy" ? undefined : creating;
  const [history, setHistory] = useState(false);
  const [stickies, setStickies] = useState<{ quote?: string; add?: boolean }>();
  const [daily, setDaily] = useState(false);
  const [incoming, setIncoming] = useState<Incoming[]>([]);
  const [launchLocation, setLaunchLocation] = useState<string>();
  const destination = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    if (creating) destination.current?.showModal();
  }, [creating]);
  const [jump, setJump] = useState<{ anchor: string }>();
  const [review, setReview] = useState<"commit" | Snapshot>();
  const [message, setMessage] = useState("");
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
    if (session?.drafts.length) return session.drafts;
    const id = Date.now();
    return [
      welcome
        ? {
            id,
            name: welcome.name,
            saved: welcome.content,
            draft: welcome.content,
          }
        : { ...blank, id },
    ];
  });
  const [index, setIndex] = useState(() =>
    Math.max(
      0,
      pages.findIndex((page) => page.id === session?.active),
    ),
  );
  const recoveryFailed = useRecovery(pages, pages[index].id, restoring);
  const [roots, setRoots] = useState<Location[]>([]);
  const [revision, setRevision] = useState(0);
  const [drawerOpen, setDrawerOpen] = useState(false);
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
  const [icons, setIcons] = useState<(typeof iconModes)[number]>("Line icons");
  const [recent, setRecent] = useState<number[]>([]);
  const frame = useRef<HTMLDivElement>(null);
  const drawer = useRef<HTMLDialogElement>(null);
  const [width, setWidth] = useState(window.innerWidth);
  const [ratio, setRatio] = useState(0.3);
  const [collapsed, setCollapsed] = useState(false);
  const wide = width >= 600;
  const sidebar = wide && !collapsed;
  const min = Math.max(200, Math.round(width * 0.3));
  const max = Math.min(width - 360, Math.round(width * 0.6));
  const rail = Math.max(min, Math.min(max, Math.round(width * ratio)));
  const current = pages[index];
  const { name, draft, saved, file } = current;
  const dirty = edited(current);
  const linked = file && targetOf(file);
  const address = browsing ?? linked;
  const locationLook =
    address && writingAttributes(writingStyle(workspace, address.root.id));
  const selectedFolder = browsing ?? (linked && parentFolder(linked));
  const destinationFolder = selectedFolder?.root.branch
    ? undefined
    : selectedFolder;
  const documentPath = linked && pageKey(linked);
  const documentKey = documentPath ?? `draft:${current.id}`;
  const pageIcon = usePageIcon(isCsv(name) ? "" : draft);
  const writing = writingStyle(workspace, file?.root.id, documentPath);
  const github = file?.root.branch;
  const changes =
    github && review === "commit"
      ? pages.filter(
          (page) =>
            page.id !== current.id &&
            page.file?.root.id === file.root.id &&
            edited(page),
        )
      : [];
  const selected = changes.filter((page) => staged.includes(page.id));
  const { book, rememberListing, resumeBook } = useBook(
    linked && { ...linked, bookPath: file?.bookPath },
    workspace,
    revision,
    preferences,
    source,
  );
  const loadImage = useFileImages(linked, source);
  const locations = useMemo(
    () =>
      roots.map((root) => ({
        ...reference(root),
        icon: workspace.locations.find((item) => item.id === root.id)?.icon,
      })),
    [roots, workspace.locations],
  );
  const destinations = roots.filter((root) => !root.branch);
  function rootIcon(id: string) {
    const root = locations.find((item) => item.id === id);
    return root ? locationIcon(root, workspace.books, book) : <Folder />;
  }
  useEffect(() => {
    if (file) remember(targetOf(file));
  }, [file, remember]);
  const recentPages = recent
    .map((id) => pages.findIndex((page) => page.id === id))
    .filter((i) => i >= 0 && i !== index);

  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    // WKWebView pans as well as resizes. Fixed controls already account for
    // document scroll; don't count it again or treat scaling as a keyboard.
    const root = document.documentElement;
    const fit = (event?: Event) => {
      if (viewport.scale !== 1) return;
      const top = Math.max(0, Math.round(viewport.pageTop - window.scrollY));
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
      if (caret.top < bounds.top + 12)
        panel.scrollTop += caret.top - bounds.top - 12;
      else if (caret.bottom > bounds.bottom - 12)
        panel.scrollTop += caret.bottom - bounds.bottom + 12;
    };
    fit();
    viewport.addEventListener("resize", fit);
    viewport.addEventListener("scroll", fit);
    window.addEventListener("scroll", fit);
    window.addEventListener("resize", fit);
    return () => {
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
    location<{ entries: Location[] }>({ action: "locations" })
      .then(async (result) => {
        if (!mounted || !result?.entries) return;
        if (session?.files.length) {
          const opened: Page[] = [];
          for (const { id, root, path, bookPath } of session.files) {
            const provider = result.entries.find((item) => item.id === root);
            if (!provider) continue;
            try {
              opened.push(await readPage(id, provider, path, bookPath));
            } catch {
              // A missing file must not block other pages or recovered edits.
            }
            if (!mounted) return;
          }
          if (opened.length !== session.files.length)
            setError("Some pages couldn’t be reopened. Check their locations.");
          if (opened.length) {
            const all = [...session.drafts, ...opened].sort(session.sort);
            setPages(all);
            setIndex(
              Math.max(
                0,
                all.findIndex((page) => page.id === session.active),
              ),
            );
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

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      setWidth(entry.contentRect.width),
    );
    observer.observe(frame.current!);
    return () => observer.disconnect();
  }, []);

  function update(patch: Partial<Page>) {
    setPages((all) =>
      all.map((page) =>
        page.id === current.id ? { ...page, ...patch } : page,
      ),
    );
  }
  const sharing = useMobileShare(
    current,
    busy ||
      !!browsing ||
      !!review ||
      !!creating ||
      !!search ||
      history ||
      !!stickies ||
      daily,
    (text, newName) => {
      if (!newName) return update({ draft: text, placeholder: false });
      sharing.switched();
      setJump(undefined);
      setPages([
        ...pages,
        { id: nextId.current++, name: newName, saved: "", draft: text },
      ]);
      setIndex(pages.length);
    },
    (notes) => update({ notes, placeholder: false }),
    setError,
  );
  function rememberView() {
    const view = browsing
      ? {
          ...browsing,
          top: frame.current?.querySelector(".md-folder-contents")?.scrollTop,
        }
      : current.id;
    setTrail((previous) => [view, ...previous.slice(0, 99)]);
  }
  function browse(target: Target) {
    if (busy || sharing.review || review) return;
    setSearch(undefined);
    drawer.current?.close();
    if (browsing && pageKey(browsing) === pageKey(target)) return;
    rememberView();
    sharing.switched();
    setError("");
    setBrowsing(target);
  }
  const previous = trail.findIndex((view) =>
    typeof view === "number"
      ? pages.some((page) => page.id === view) &&
        (!!browsing || view !== current.id)
      : roots.some((root) => root.id === view.root.id),
  );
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
      sharing.switched();
      setError("");
      setBrowsing(view);
    }
  }
  function select(next: number, anchor?: string, returning = false) {
    if (busy || sharing.review || review) return;
    if (!returning && (browsing || next !== index)) rememberView();
    setBrowsing(undefined);
    if (next !== index) sharing.switched();
    setJump(anchor ? { anchor } : undefined);
    drawer.current?.close();
    setError("");
    if (next !== index && !file)
      setRecent((ids) =>
        [current.id, ...ids.filter((id) => id !== current.id)].slice(0, 4),
      );
    setIndex(next);
  }
  async function run(
    action:
      | "open"
      | "new"
      | "csv"
      | "export"
      | "share"
      | "close"
      | "add"
      | "github"
      | "reload"
      | "commit"
      | "save"
      | Browse,
  ) {
    if (busy || sharing.review || (review && action !== "commit")) return;
    if (typeof action === "string" && action !== "add" && action !== "github")
      drawer.current?.close();
    setBusy(true);
    setError("");
    try {
      if (action === "add" || action === "github") {
        const result = await location<{ entries?: Location[]; added?: string }>(
          { action },
        );
        if (!result.entries) return;
        setRoots(result.entries);
        const added = result.entries.find((item) => item.id === result.added);
        if (added) browse({ root: reference(added), path: "" });
        return;
      }
      if (action === "reload") {
        if (!file) return;
        const latest = await location<Snapshot>({
          action: "read",
          id: file.root.id,
          path: file.path,
        });
        setMerge(undefined);
        setReview(latest);
        return;
      }
      if (action === "save" || action === "commit") {
        if (!file || !dirty || !!github !== (action === "commit")) return;
        if (
          github &&
          (review !== "commit" || !file.root.account || !message.trim())
        )
          return;
        const { root, path, version } = file;
        if (action === "commit" && selected.length) {
          const batch = [current, ...selected];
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
          const result = await location<{ version: string }>({
            action: "save",
            ...(github && { message: message.trim() }),
            id: root.id,
            path,
            version,
            content: draft,
          });
          update({
            saved: draft,
            stale: undefined,
            file: { ...file, version: result.version },
          });
        }
        if (github || workspace.docs || book) setRevision((value) => value + 1);
        setReview(undefined);
        setMessage("");
        return;
      }
      if (typeof action === "object") {
        if (action.action === "link") {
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
            input += folder.csv ? ".csv" : ".md";
          if (folder?.csv && !isCsv(input))
            throw Error("Enter a filename ending in .csv.");
          const path = folder?.path
            ? [...folder.path.split("/"), input]
            : input.split("/");
          const filename = path.at(-1)!;
          if (
            path.some(
              (part) => !part || part.startsWith(".") || part.includes("\\"),
            ) ||
            !/\.(md|markdown|mdx|csv)$/i.test(filename)
          )
            throw Error(
              "Enter a relative path ending in .md, .markdown, .mdx or .csv.",
            );
          if (
            pages.some(
              (page) =>
                page.file?.root.id === id &&
                page.file.path.join("/") === path.join("/"),
            )
          )
            throw Error("This file is already open. Choose a new name.");
          const content = folder
            ? isCsv(filename)
              ? blankCsv.content
              : ""
            : draft;
          const { version } = await location<{ version: string }>({
            action: "create",
            id,
            path,
            content,
          });
          setCreating(undefined);
          setRevision((value) => value + 1);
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
          setRoots(result.entries);
          preferences(withoutLocation(workspace, root.id));
          if (browsing?.root.id === id) setBrowsing(undefined);
          setPages((all) =>
            all.map((page) =>
              page.file?.root.id === root.id
                ? { ...page, file: undefined, stale: undefined }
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
      if (action === "share") {
        await location({ action: "share", path: [name], content: draft });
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
          update({ saved: draft, recovered: false, copy: true });
        return;
      }
      if (action === "close") {
        if (
          dirty &&
          !(await confirm(`Discard unsaved changes to ${name}?`, {
            kind: "warning",
            okLabel: "Discard",
            cancelLabel: "Keep editing",
          }))
        )
          return;
        sharing.switched();
        setJump(undefined);
        draftPositions.current.delete(current.id);
        const remaining = pages.filter((page) => page.id !== current.id);
        setPages(
          remaining.length ? remaining : [{ ...blank, id: nextId.current++ }],
        );
        setIndex(Math.max(0, Math.min(index, remaining.length - 1)));
        return;
      }
      const files: [string, string][] =
        action === "open"
          ? await invoke("import_documents")
          : action === "csv"
            ? [[blankCsv.name, blankCsv.content]]
            : [[blank.name, ""]];
      openCopies(files);
    } catch (cause) {
      if (!creating) drawer.current?.close();
      setError(String(cause));
    } finally {
      setBusy(false);
    }
  }

  function openCopies(files: Incoming["files"]) {
    if (!files.length) return;
    openPages(
      files.map(([name, text]) => ({
        id: nextId.current++,
        name,
        draft: text,
        saved: text,
        copy: true,
      })),
    );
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
      drawer.current?.close();
      if (action === "find" && browsing) return setSearch("files");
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
    openCopies(incoming.flatMap((batch) => batch.files));
    const errors = incoming.flatMap((batch) => batch.errors);
    if (errors.length) setError([...new Set(errors)].join(" "));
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
      !document.querySelector("dialog[open]:not(.md-library), :popover-open"),
  );
  const checkFiles = useEffectEvent(async (only?: number) => {
    if (checking.current || blocked || document.hidden) return;
    checking.current = true;
    try {
      for (const page of pages) {
        const original = page.file;
        if (
          !original ||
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
            if (item.file !== original) return item;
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
      if (
        only === undefined &&
        (sidebar || drawerOpen || browsing) &&
        (await source.foldersChanged())
      )
        setRevision((value) => value + 1);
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
        document.querySelector(
          'dialog[open]:not(.md-library), [role="dialog"], :popover-open',
        )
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
    const keep =
      pages.length === 1 &&
      current.placeholder &&
      !dirty &&
      !draft &&
      !current.pinned
        ? []
        : pages;
    if (!keep.length) sharing.switched();
    setPages([...keep, ...opened]);
    select(keep.length, anchor);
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
    };
    const keep = dirty && draft !== text;
    const all = [...pages];
    if (keep)
      all.splice(
        index,
        1,
        { ...current, file: undefined, stale: undefined },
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
      onClick={() => {
        drawer.current?.close();
        setSearch("files");
      }}
    >
      <FileSearch /> <span>Search locations…</span>
    </button>
  );
  function icon(file: string) {
    if (icons === "No icons") return null;
    if (icons === "Emoji") return isCsv(file) ? "📊" : "📝";
    return isCsv(file) ? <FileSpreadsheet /> : <FileText />;
  }
  function pageRow(page: Page, i: number) {
    return (
      <button
        key={page.id}
        data-nav-item=""
        aria-current={!browsing && index === i ? "page" : undefined}
        onClick={() => select(i)}
      >
        {page.file ? rootIcon(page.file.root.id) : icon(page.name)}
        <span>
          {page.file && workspace.docs && !isCsv(page.name) ? (
            <SavedPageTitle
              file={targetOf(page.file)}
              source={source}
              revision={revision}
            />
          ) : (
            page.name
          )}
        </span>
        {page.stale ? (
          <small>Check file</small>
        ) : (
          edited(page) && <small>Edited</small>
        )}
      </button>
    );
  }
  const openTarget = (target: OpenTarget) =>
    void run({ action: "read", target });
  const connected = (item: Target) =>
    roots.some((root) => root.id === item.root.id);
  function createHere(csv = false) {
    if (!destinationFolder) return void run(csv ? "csv" : "new");
    drawer.current?.close();
    setError("");
    setCreating({ ...destinationFolder, csv });
  }
  const newDocument = (
    <button
      aria-label="New document"
      title="New document"
      aria-keyshortcuts="Meta+N"
      onClick={() => createHere()}
    >
      <SquarePen /> <span>New document</span>
    </button>
  );
  const open = (
    <button
      aria-label="Open file"
      aria-keyshortcuts="Meta+O"
      onClick={() => run("open")}
    >
      <FolderOpen /> <span>Open files…</span>
    </button>
  );
  const githubButton = (
    <button aria-label="Add GitHub repository…" onClick={() => run("github")}>
      <GitBranch /> <span>Add GitHub repository…</span>
    </button>
  );
  const add = (
    <>
      <button aria-keyshortcuts="Shift+Meta+O" onClick={() => run("add")}>
        <FolderPlus /> Add location…
      </button>
      {githubButton}
    </>
  );
  function styleButton(root: LocationRef) {
    return (
      <button
        className="md-style-button"
        aria-label={`Style for ${root.path}`}
        aria-haspopup="dialog"
        onClick={() => setStyling(root)}
      >
        <Palette /> Style
      </button>
    );
  }
  const library = (
    <>
      <header>
        <div className="md-library-tools">
          <strong>Library</strong>
          <div className="md-bubble">
            {newDocument}
            {searchButton}
            {open}
          </div>
          <button
            className="md-bubble"
            aria-label="Close library"
            aria-keyshortcuts="Meta+E"
            onClick={() =>
              wide ? setCollapsed(true) : drawer.current?.close()
            }
          >
            {wide ? <PanelLeftClose /> : <X />}
          </button>
        </div>
      </header>
      <button
        onClick={() => {
          drawer.current?.close();
          setStickies({ add: true });
        }}
      >
        <StickyNote /> Quick capture
      </button>
      {destinations.length > 0 && (
        <button
          onClick={() => {
            drawer.current?.close();
            setDaily(true);
          }}
        >
          <CalendarDays /> Daily file…
        </button>
      )}
      {!browsing && book && (
        <PageNavigation
          book={book}
          currentIcon={pageIcon}
          disclosure={disclosure}
          open={openTarget}
        />
      )}
      <Sidebar
        workspace={{
          ...workspace,
          locations,
          pins: workspace.pins.filter(connected),
          recent: workspace.recent.filter(connected),
        }}
        update={preferences}
        styleButton={styleButton}
        activeLocation={address?.root.id}
        actions={
          <>
            <button
              aria-label="Refresh locations"
              onClick={() => setRevision((value) => value + 1)}
            >
              <RefreshCw />
            </button>
            {githubButton}
          </>
        }
        add={() => void run("add")}
        remove={({ id }) => void run({ action: "remove", id })}
        nav={{
          source,
          disclosure,
          current: browsing ? `${pageKey(browsing)}/` : documentPath,
          currentIcon: pageIcon,
          revision,
          book,
          books: workspace.books,
          docs: workspace.docs,
          hideEmpty: workspace.hideEmpty,
          savedIcon: rootIcon,
          fileIcon: icon,
          mobileRoot: (id) => roots.find((root) => root.id === id),
          browse,
          open: openTarget,
          resume: (root, bookmark) =>
            void run({
              action: "read",
              target: { root, path: bookmark.page },
              bookmark,
            }),
        }}
      />
      {pages.some((page) => page.pinned) && (
        <>
          <h2>Pinned copies</h2>
          {pages.map((page, i) => page.pinned && pageRow(page, i))}
        </>
      )}
      <h2>Open pages</h2>
      {pages.map(pageRow)}
      {recentPages.length > 0 && (
        <>
          <h2>Recent copies</h2>
          {recentPages.map((i) => pageRow(pages[i], i))}
        </>
      )}
    </>
  );
  function showLibrary() {
    if (wide) setCollapsed(!collapsed);
    else {
      setDrawerOpen(true);
      drawer.current?.showModal();
    }
  }
  const title = browsing ? basename(browsing.path) || browsing.root.path : name;
  const parentName = browsing
    ? browsing.path
      ? (browsing.path.split("/").at(-2) ?? browsing.root.path)
      : undefined
    : file && (file.path.at(-2) ?? file.root.name);
  const popovers = (
    <>
      <div
        id="mobile-pages"
        popover="auto"
        aria-label="Open pages"
        onClick={(event) => event.currentTarget.hidePopover?.()}
      >
        {pages.map(pageRow)}
        {!browsing && pages.length > 1 && (
          <>
            <hr />
            <button
              aria-label="Previous page"
              disabled={!index}
              onClick={() => select(index - 1)}
            >
              <ChevronLeft /> Previous page
            </button>
            <button
              aria-label="Next page"
              disabled={index === pages.length - 1}
              onClick={() => select(index + 1)}
            >
              <ChevronRight /> Next page
            </button>
          </>
        )}
      </div>
      <div
        id="mobile-icons"
        popover="auto"
        onClick={(event) => event.currentTarget.hidePopover?.()}
      >
        {iconModes.map((mode) => (
          <button key={mode} onClick={() => setIcons(mode)}>
            {mode}
            {mode === icons && <Check />}
          </button>
        ))}
      </div>
    </>
  );
  function bar(menuId: string) {
    return (
      <nav className="md-mobile-bar" aria-label="Document navigation">
        <button aria-label="Back" disabled={previous < 0} onClick={back}>
          <ChevronLeft />
        </button>
        <div className="md-mobile-path" {...locationLook}>
          <button
            className="md-mobile-name"
            aria-label="Go to"
            aria-keyshortcuts="Meta+L"
            aria-description={
              address
                ? [address.root.path, address.path].filter(Boolean).join("/")
                : name
            }
            aria-haspopup="dialog"
            onClick={() => setSearch("go")}
          >
            {browsing ? <Folder /> : icon(name)}
            {parentName && <span className="md-parent-name">{parentName}</span>}
            {parentName && <span aria-hidden="true">/</span>}
            <span>{title}</span>
            {!browsing && dirty && (
              <small aria-label="Unsaved changes">●</small>
            )}
          </button>
          <button popoverTarget={menuId} aria-label="File actions">
            <Ellipsis />
          </button>
        </div>
        <button
          aria-label="New document"
          title={
            destinationFolder
              ? `New document in ${destinationFolder.path || destinationFolder.root.path}`
              : "New unlinked draft"
          }
          aria-keyshortcuts="Meta+N"
          onClick={() => createHere()}
        >
          <Plus />
        </button>
      </nav>
    );
  }
  const saveAsNew = (
    <button
      onClick={() => {
        setError("");
        setCreating("copy");
      }}
    >
      <Save /> Save as new file…
    </button>
  );
  const navigationActions = (
    <>
      <button popoverTarget="mobile-pages">
        <BookOpen /> Open pages
      </button>
      {!sidebar && (
        <button
          aria-label="Show library"
          aria-keyshortcuts="Meta+E"
          onClick={showLibrary}
        >
          <PanelLeft /> Library
        </button>
      )}
      <button popoverTarget="mobile-icons">
        <FileText /> File icons
      </button>
    </>
  );
  return (
    <main
      className="md-app md-mobile"
      data-size={workspace.size}
      data-width={workspace.width}
      {...writingAttributes(writing, pageIcon)}
      inert={busy}
      aria-busy={busy}
    >
      {stickies && (
        <MobileStickies
          {...stickies}
          target={documentKey}
          location={file?.root.id}
          close={() => setStickies(undefined)}
          insert={
            isCsv(name) || isMdx(name)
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
                defaultValue={workspace.dailyLocation || file?.root.id}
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
          change={(style) =>
            preferences({
              locationStyles: styleOverride(
                workspace.locationStyles,
                styling.id,
                style,
              ),
            })
          }
          close={() => setStyling(undefined)}
        />
      )}
      {settings && (
        <Settings
          icon={appIcon}
          writingEnabled
          documentPath={documentPath}
          locationPath={file?.root.id}
          workspace={workspace}
          update={preferences}
          close={() => setSettings(false)}
        />
      )}
      {search && (
        <SearchDialog
          source={source}
          locations={locations}
          current={address?.root.id}
          mode={search === "go" ? "files" : search}
          home={
            search === "go" && (
              <LocationPicker
                current={address}
                workspace={workspace}
                styleButton={styleButton}
                locations={locations}
                icon={rootIcon}
                browse={browse}
                close={() => setSearch(undefined)}
                add={(action) => {
                  setSearch(undefined);
                  void run(action);
                }}
              />
            )
          }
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
              void run({
                action: "create",
                id: folder?.root.id ?? String(data.get("id")),
                path: String(data.get("path")),
              });
            }}
          >
            <h2 id="create-heading">
              {folder?.csv
                ? "New CSV"
                : folder
                  ? "New document"
                  : "Save as new file"}
            </h2>
            <p>
              {folder
                ? [folder.root.path, folder.path].filter(Boolean).join(" / ")
                : "Opens a linked copy. Existing files won’t be replaced."}
            </p>
            <label>
              {folder ? "Filename" : "Path in an existing folder"}
              <input
                name="path"
                required
                defaultValue={
                  folder
                    ? ""
                    : file && !github
                      ? file.path.join("/").replace(/(\.[^.]+)$/, " copy$1")
                      : name
                }
                placeholder={
                  folder?.csv
                    ? blankCsv.name
                    : folder
                      ? "Untitled.md"
                      : "Notes/Idea.md"
                }
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
              />
            </label>
            {!folder && (
              <label>
                Files location
                <select
                  name="id"
                  defaultValue={github ? undefined : file?.root.id}
                >
                  {destinations.map((root, i) => (
                    <option key={root.id} value={root.id}>
                      {root.name}
                      {destinations.some(
                        (other) => other !== root && other.name === root.name,
                      )
                        ? ` · ${i + 1}`
                        : ""}
                    </option>
                  ))}
                </select>
              </label>
            )}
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
            {label(file.root)} › {file.path.join(" › ")}
          </p>
          {review === "commit" ? (
            <>
              <Comparison before={saved} after={draft} />
              {changes.length > 0 && (
                <h3>Include other edits on this branch</h3>
              )}
              {changes.map((page) => (
                <div key={page.id}>
                  <label>
                    <input
                      type="checkbox"
                      checked={staged.includes(page.id)}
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
                {selected.length ? `${selected.length + 1} files` : "this file"}{" "}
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
                disabled={busy || !message.trim()}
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
        className="md-mobile-frame"
        ref={frame}
        style={{ "--library-width": `${rail}px` } as CSSProperties}
      >
        {sidebar && (
          <>
            <aside
              className="md-library"
              aria-label="Library"
              inert={!!sharing.review}
            >
              {library}
            </aside>
            <SidebarDivider
              width={rail}
              min={min}
              max={max}
              reset={min}
              resize={(value) => setRatio(value / width)}
            />
          </>
        )}
        {!wide && (
          <dialog
            ref={drawer}
            onClose={() => setDrawerOpen(false)}
            className="md-library"
            aria-label="Library"
          >
            {drawerOpen && library}
          </dialog>
        )}
        {browsing && (
          <section
            className="md-page md-browser"
            aria-label={title}
            {...locationLook}
          >
            {error && !creating && (
              <div role="alert">
                {error}
                <button onClick={() => setError("")}>Dismiss</button>
              </div>
            )}
            <FolderContents
              key={pageKey(browsing)}
              folder={browsing}
              styleButton={styleButton(browsing.root)}
              source={source}
              docs={workspace.docs}
              hideEmpty={workspace.hideEmpty}
              revision={revision}
              icon={icon}
              browse={browse}
              open={openTarget}
              refresh={() => setRevision((value) => value + 1)}
            />
            <header>
              {bar("folder-actions")}
              <div
                id="folder-actions"
                popover="auto"
                onClick={(event) => event.currentTarget.hidePopover?.()}
              >
                {navigationActions}
                <button onClick={() => setRevision((value) => value + 1)}>
                  <RefreshCw /> Refresh folder
                </button>
                {searchButton}
                {open}
                {add}
                <button onClick={() => run("new")}>
                  <SquarePen /> New unlinked draft
                </button>
              </div>
            </header>
            {popovers}
          </section>
        )}
        <div className="md-editor-view" hidden={!!browsing}>
          <FileImageLoader.Provider value={loadImage}>
            <DocumentEditor
              key={`${current.id}:${sharing.generation}:${current.reload ?? 0}`}
              pageIcon={pageIcon}
              photoKey={documentKey}
              onSticky={(quote) => setStickies({ add: true, quote })}
              position={
                linked
                  ? readingPosition(linked)
                  : {
                      key: documentKey,
                      top: draftPositions.current.get(current.id) ?? 0,
                      save: (top) =>
                        draftPositions.current.set(current.id, top),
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
                  {current.stale && (
                    <div role="alert">
                      {current.stale}
                      <button onClick={() => run("reload")}>Compare…</button>
                    </div>
                  )}
                  {error && !review && !creating && (
                    <div role="alert">
                      {error}
                      <button onClick={() => setError("")}>Dismiss</button>
                    </div>
                  )}
                </>
              }
              breadcrumbs={browsing ? () => null : bar}
              navigation={!browsing && popovers}
              searchAction={
                !browsing && (
                  <>
                    {file && !github && (
                      <button
                        aria-keyshortcuts="Meta+S"
                        disabled={!dirty}
                        onClick={() => run("save")}
                      >
                        <Save /> Save
                      </button>
                    )}
                    {!file && destinations.length > 0 && saveAsNew}
                    {navigationActions}
                  </>
                )
              }
              actions={{
                focus: workspace.writingFocus,
                exitFocus: () => preferences({ writingFocus: "" }),
                newCsv: () => createHere(true),
                saveAs: () => run("export"),
                saveAsDefault: !file || !!github,
                settings: () => setSettings(true),
                pin: () =>
                  linked
                    ? togglePin(linked)
                    : update({ pinned: !current.pinned }),
                pinned: linked ? isPinned(linked) : current.pinned,
                reload: file ? () => run("reload") : undefined,
                reloadLabel: github
                  ? "Pull latest file…"
                  : "Reload from Files…",
                extra: (
                  <button
                    aria-keyshortcuts="Meta+W"
                    onClick={() => run("close")}
                  >
                    <X /> Close page
                  </button>
                ),
              }}
              fileActions={
                <>
                  {file && github && (
                    <button
                      disabled={!dirty || !file.root.account}
                      onClick={() => {
                        setError("");
                        setStaged([]);
                        setMessage(`Update ${name}`);
                        setReview("commit");
                      }}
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
                  {searchButton}
                  <button onClick={() => setStickies({ add: true })}>
                    <StickyNote /> Add sticky
                  </button>
                  <button onClick={() => setStickies({})}>
                    <StickyNote /> Saved stickies…
                  </button>
                  {file && destinations.length > 0 && saveAsNew}
                  {open}
                  {add}
                  <button onClick={() => run("share")}>
                    <Share /> Share a copy…
                  </button>
                  {!isMdx(name) && sharing.action}
                  <button onClick={() => run("new")}>
                    <SquarePen /> New unlinked draft
                  </button>
                </>
              }
            />
          </FileImageLoader.Provider>
        </div>
      </div>
    </main>
  );
}
