import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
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
  BookSearch,
  ChevronRight,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  GitBranch,
  History,
  SquarePen,
} from "@beepky/ui/icons";
import {
  CalendarDays,
  Palette,
  StickyNote,
  Check,
  ChevronLeft,
  ChevronUp,
  Download,
  Plus,
  Ellipsis,
  GitCommitHorizontal,
  Save,
  Share,
  X,
} from "lucide-react";
import {
  blankCsv,
  dismissBackdrop,
  DocumentEditor,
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
  OverviewMenu,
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
import { useNavigationSwipe } from "./navigation-swipe";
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
  reload?: number;
  pinned?: boolean;
  placeholder?: boolean;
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
  const [search, setSearch] = useState<SearchMode | "go" | "go-text">();
  const [browsing, setBrowsing] = useState<
    Target & { top?: number; fresh?: boolean }
  >();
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
  const preview = useRef<HTMLSpanElement>(null);
  const overview = search === "go" || search === "go-text";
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
  const selectedFolder =
    browsing ??
    current.folder ??
    (linked && parentFolder(linked)) ??
    (icloud && { root: reference(icloud), path: "" });
  const destinationFolder = selectedFolder?.root.branch
    ? undefined
    : selectedFolder;
  const documentPath = linked && pageKey(linked);
  const documentKey = documentPath ?? `draft:${current.id}`;
  const pageIcon = usePageIcon(isCsv(name) ? "" : draft);
  const locationId = linked?.root.id ?? current.folder?.root.id;
  const writing = writingStyle(workspace, locationId, documentPath);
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
    location<{ entries: Location[] }>({
      action: "locations",
      openFiles: session?.files.map(({ root }) => root).filter(singleFile),
    })
      .then(async (result) => {
        if (!mounted || !result?.entries) return;
        if (session?.files.length) {
          const opened: Page[] = [];
          for (const { id, root, path, bookPath } of session.files) {
            const provider = singleFile(root)
              ? fileRoot(root)
              : result.entries.find((item) => item.id === root);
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

  function alignPreview(editor: HTMLElement, card: HTMLElement) {
    if (!card.offsetWidth || !editor.offsetWidth) return;
    const rect = card.getBoundingClientRect();
    editor.style.setProperty(
      "--preview-transform",
      `translate(${rect.left - editor.offsetLeft}px, ${rect.top - editor.offsetTop}px) scale(${rect.width / editor.offsetWidth})`,
    );
  }
  // Keep the live editor under its card, including while the strip scrolls.
  useLayoutEffect(() => {
    if (!overview) return;
    const editor = frame.current!;
    const card = preview.current!;
    const strip = card.closest(".md-go-pages")!;
    const position = () => alignPreview(editor, card);
    function scroll() {
      editor.style.transition = "none";
      position();
    }
    position();
    const observer = new ResizeObserver(position);
    observer.observe(card);
    observer.observe(editor);
    strip.addEventListener("scroll", scroll);
    return () => {
      observer.disconnect();
      strip.removeEventListener("scroll", scroll);
      editor.style.transition = "";
      editor.style.removeProperty("--preview-transform");
    };
  }, [overview]);

  function update(patch: Partial<Page>) {
    if (current.autoName && patch.draft !== undefined) {
      const name = draftName(patch.draft);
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
    setSearch("go");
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
      setSearch("go");
      setBrowsing(view);
    }
  }
  function select(next: number, anchor?: string, returning = false) {
    if (busy || sharing.review || review) return;
    setSearch(undefined);
    if (!returning && (browsing || next !== index)) rememberView();
    setBrowsing(undefined);
    if (next !== index) sharing.switched();
    setJump(anchor ? { anchor } : undefined);
    setError("");
    if (next !== index && !linked)
      setRecent((ids) =>
        [current.id, ...ids.filter((id) => id !== current.id)].slice(0, 4),
      );
    setIndex(next);
  }
  async function run(
    action:
      | "open"
      | "csv"
      | "export"
      | "pdf"
      | "share"
      | "close"
      | "add"
      | "icloud"
      | "github"
      | "reload"
      | "commit"
      | "save"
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
        if (!github && linked) remember(linked, Date.now());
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
            input += folder.csv ? ".csv" : ".md";
          if (folder?.csv && !isCsv(input))
            throw Error("Enter a filename ending in .csv.");
          if (folder && !folder.csv && !/\.(md|markdown)$/i.test(input))
            throw Error("Enter a filename ending in .md or .markdown.");
          const path = action.directory
            ? [...action.directory.split("/"), input]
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
          const content = folder?.csv ? blankCsv.content : draft;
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
          if (folder && !folder.csv) {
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
              (page.file ?? page.folder)?.root.id === root.id
                ? {
                    ...page,
                    file: undefined,
                    folder: undefined,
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
        if (file && singleFile(file.root.id))
          await location({ action: "remove", id: file.root.id });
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
      if (
        overview &&
        (action === "files" || action === "search" || action === "find")
      ) {
        setSearch(action === "search" ? "go-text" : "go");
        preview.current?.closest("dialog")?.querySelector("input")?.focus();
        return;
      }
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
      onClick={() => setSearch("files")}
    >
      <BookSearch /> <span>Search locations…</span>
    </button>
  );
  function icon(file: string) {
    if (icons === "No icons") return null;
    if (icons === "Emoji") return isCsv(file) ? "📊" : "📝";
    return isCsv(file) ? <FileSpreadsheet /> : <FileText />;
  }
  function pageRow(page: Page, i: number) {
    const file = page.file && !singleFile(page.file.root.id) ? page.file : undefined;
    return (
      <button
        key={page.id}
        data-nav-item=""
        aria-current={index === i ? "page" : undefined}
        onClick={() => select(i)}
      >
        {file ? rootIcon(file.root.id) : icon(page.name)}
        <span>
          {file && workspace.docs && !isCsv(page.name) ? (
            <SavedPageTitle
              file={targetOf(file)}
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
  function newDraft(folder?: Target) {
    if (busy || sharing.review || review) return;
    openPages([
      {
        ...blank,
        id: nextId.current++,
        placeholder: false,
        copy: true,
        folder,
      },
    ]);
  }
  function createHere(csv = false) {
    if (!csv) return newDraft(destinationFolder);
    if (!destinationFolder) return void run("csv");
    setError("");
    setCreating({ ...destinationFolder, csv });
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
        <GitBranch />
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
        data-nav-item=""
        onClick={() => openTarget(target)}
      >
        {icon(target.path)}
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
  function savedPages(label: string, files: Target[]) {
    const items = files.filter(connected);
    if (!items.length) return null;
    return (
      <details
        open={workspace.expanded[label] ?? true}
        onToggle={(event) => {
          const expanded = event.currentTarget.open;
          if (expanded !== (workspace.expanded[label] ?? true))
            disclosure.setExpanded(label, expanded);
        }}
      >
        <summary>{label}</summary>
        {items.map((target) => savedPage(target))}
      </details>
    );
  }
  function reviewPush(page: Page) {
    if (
      !page.file?.root.account ||
      !edited(page) ||
      busy ||
      sharing.review ||
      review
    )
      return;
    if (overview) select(pages.indexOf(page));
    setError("");
    setStaged([]);
    setMessage(`Update ${page.name}`);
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
          <button aria-haspopup="dialog" onClick={() => reviewPush(publish)}>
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
  const parentName = file
    ? (file.path.at(-2) ?? file.root.name)
    : current.folder &&
      (basename(current.folder.path) || current.folder.root.path);
  const popovers = (
    <>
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
  const openOverview = () => setSearch("go");
  function closeOverview() {
    resetFolder();
    setSearch(undefined);
  }
  const swipeUp = useNavigationSwipe("up", openOverview);
  const swipeDown = useNavigationSwipe("down", closeOverview);
  const refresh = () => setRevision((value) => value + 1);
  function save() {
    if (!current.folder) return void run("save");
    setError("");
    setCreating({ ...current.folder, csv: false });
  }
  const canSaveInPlace = !!current.folder || (!!file && !github);
  function bar(menuId: string) {
    return (
      <nav
        className="md-mobile-bar"
        aria-label="Document navigation"
        {...swipeUp}
      >
        <button
          className="md-bubble"
          aria-label="Back"
          disabled={previous < 0}
          onClick={back}
        >
          <ChevronLeft />
        </button>
        <div className="md-mobile-path md-bubble" {...locationLook}>
          <button
            className="md-mobile-name"
            aria-label="Browse files"
            aria-keyshortcuts="Meta+L Meta+E"
            aria-description={
              address
                ? [address.root.path, address.path].filter(Boolean).join("/")
                : name
            }
            aria-haspopup="dialog"
            onClick={openOverview}
          >
            <span>
              {parentName && <small>{parentName}</small>}
              {name}
            </span>
            <ChevronUp />
          </button>
          {(dirty || current.folder) && (
            <button
              className="md-mobile-save"
              aria-label={canSaveInPlace ? "Save" : "Save as…"}
              title={canSaveInPlace ? "Save" : "Save as…"}
              aria-description={dirty ? "Unsaved changes" : undefined}
              disabled={busy}
              onClick={canSaveInPlace ? save : () => run("export")}
            >
              {dirty && <small aria-label="Unsaved changes">●</small>}
              {canSaveInPlace ? <Save /> : <Download />}
            </button>
          )}
          <button popoverTarget={menuId} aria-label="File actions">
            <Ellipsis />
          </button>
        </div>
        <button
          className="md-bubble"
          aria-label="New document"
          title={
            destinationFolder
              ? `New document in ${destinationFolder.path || destinationFolder.root.path}`
              : "New note"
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
      aria-keyshortcuts={
        !file && !current.folder && icloud ? "Meta+S" : undefined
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
      <button popoverTarget="mobile-icons">
        <FileText /> File icons
      </button>
    </>
  );
  return (
    <main
      className="md-app md-mobile"
      onClick={dismissBackdrop}
      data-overview={overview || undefined}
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
          location={linked?.root.id}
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
      {search && (
        <SearchDialog
          source={source}
          locations={locations}
          recent={overview ? undefined : workspace.recent}
          current={address?.root.id}
          mode={
            search === "go" ? "files" : search === "go-text" ? "search" : search
          }
          preview={
            overview && (
              <div
                className="md-go-pages"
                role="group"
                aria-label="Open pages"
                {...swipeDown}
              >
                {[
                  index,
                  ...pages.map((_, i) => i).filter((i) => i !== index),
                ].map((i) => {
                  const page = pages[i];
                  const active = i === index;
                  const status = page.stale
                    ? "Check file"
                    : edited(page)
                      ? "Edited"
                      : "";
                  return (
                    <button
                      key={page.id}
                      className="md-go-preview"
                      data-nav-item=""
                      aria-current={active ? "page" : undefined}
                      aria-label={active ? `Return to ${page.name}` : page.name}
                      aria-description={[
                        page.file && fullPath(targetOf(page.file)),
                        status,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                      onClick={(event) => {
                        if (active) return closeOverview();
                        // Start the return transition at the tapped card, not the old page.
                        const editor = frame.current!;
                        editor.style.transition = "none";
                        alignPreview(
                          editor,
                          event.currentTarget.querySelector(
                            ".md-go-thumbnail",
                          )!,
                        );
                        editor.getBoundingClientRect();
                        select(i);
                      }}
                    >
                      <span
                        className="md-go-thumbnail"
                        ref={active ? preview : undefined}
                      >
                        <span>
                          {page.draft.slice(0, 900).replace(/^#+ /gm, "") ||
                            "Blank page"}
                        </span>
                      </span>
                      <span className="md-go-caption">
                        {icon(page.name)}
                        <strong>{page.name}</strong>
                        {status && <small title={status}>●</small>}
                      </span>
                    </button>
                  );
                })}
              </div>
            )
          }
          home={
            overview && (
              <>
                {error && !creating && (
                  <div role="alert">
                    {error}
                    <button onClick={() => setError("")}>Dismiss</button>
                  </div>
                )}
                <nav className="md-go-actions" aria-label="Documents">
                  <OverviewMenu label="New" trigger={<SquarePen />}>
                    <strong>
                      {destinationFolder
                        ? `Create in ${destinationFolder.path ? fullPath(destinationFolder) : destinationFolder.root.path}`
                        : "Choose where to save later"}
                    </strong>
                    <button
                      aria-keyshortcuts="Meta+N"
                      onClick={() => createHere()}
                    >
                      <SquarePen />
                      New note
                    </button>
                    <button onClick={() => createHere(true)}>
                      <FileSpreadsheet />
                      New CSV
                    </button>
                    {destinationFolder && (
                      <button onClick={() => newDraft()}>
                        <FileText /> Note without a folder
                      </button>
                    )}
                    {!!destinations.length && (
                      <button
                        onClick={() => {
                          closeOverview();
                          setDaily(true);
                        }}
                      >
                        <CalendarDays />
                        Daily file…
                      </button>
                    )}
                  </OverviewMenu>
                  <button
                    aria-label="Open file"
                    title="Open file"
                    aria-keyshortcuts="Meta+O"
                    onClick={() => run("open")}
                  >
                    <FolderOpen />
                  </button>
                  <button
                    aria-label="Sticky note"
                    title="Sticky note"
                    onClick={() => {
                      closeOverview();
                      setStickies({ add: true });
                    }}
                  >
                    <StickyNote />
                  </button>
                </nav>
                <LocationPicker
                  current={selectedFolder}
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
                    {savedPages("Pinned", workspace.pins)}
                    {savedPages("Recent", workspace.recent)}
                    {book && (
                      <details>
                        <summary>Book pages</summary>
                        <PageNavigation
                          book={book}
                          currentIcon={pageIcon}
                          disclosure={disclosure}
                          open={openTarget}
                        />
                      </details>
                    )}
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
                    {pages.some((page) => page.pinned) && (
                      <>
                        <h3>Pinned pages</h3>
                        {pages.map(
                          (page, i) => page.pinned && pageRow(page, i),
                        )}
                      </>
                    )}
                    {!!recentPages.length && (
                      <>
                        <h3>Recent pages</h3>
                        {recentPages.map((i) => pageRow(pages[i], i))}
                      </>
                    )}
                  </>
                )}
              </>
            )
          }
          wikiFrom={linked?.path}
          docs={workspace.docs}
          setSearch={(mode) => {
            if (!mode) return closeOverview();
            setSearch(overview ? (mode === "search" ? "go-text" : "go") : mode);
          }}
          open={(target) => {
            if (!overview) setSearch(undefined);
            if (typeof search === "object")
              void run({
                action: "read",
                target: linkedPage(target, book),
                anchor: search.anchor,
              });
            else openTarget(target);
          }}
          add={() => {
            closeOverview();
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
              {folder?.csv
                ? "New CSV"
                : folder
                  ? "New document"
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
                    ? folder.csv
                      ? ""
                      : name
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
            {label(file.root)} › {file.path.join(" › ")}
          </p>
          {review === "commit" ? (
            <>
              <Comparison before={saved} after={draft} />
              {changes.length > 0 && (
                <>
                  <h3>Include other edits on this branch</h3>
                  {changes.length < 32 ? (
                    <button
                      onClick={() =>
                        setStaged(
                          selected.length === changes.length
                            ? []
                            : changes.map((page) => page.id),
                        )
                      }
                    >
                      {selected.length === changes.length
                        ? "Deselect others"
                        : "Select all"}
                    </button>
                  ) : (
                    <p>Publish up to 32 files at a time.</p>
                  )}
                </>
              )}
              {changes.map((page) => (
                <div key={page.id}>
                  <label>
                    <input
                      type="checkbox"
                      checked={staged.includes(page.id)}
                      disabled={
                        selected.length >= 31 && !staged.includes(page.id)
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
      <div className="md-mobile-frame" ref={frame}>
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
            navigation={popovers}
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
                      disabled={!!file && !dirty}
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
                  {!isMdx(name) && sharing.action}
                </>
              ),
              focus: workspace.writingFocus,
              exitFocus: () => preferences({ writingFocus: "" }),
              saveAs: () => run("export"),
              exportPdf: () => run("pdf"),
              saveAsDefault: (!file && !current.folder && !icloud) || !!github,
              settings: () => setSettings(true),
              pin: () =>
                linked
                  ? togglePin(linked)
                  : update({ pinned: !current.pinned }),
              pinned: linked ? isPinned(linked) : current.pinned,
              reload: file ? () => run("reload") : undefined,
              reloadLabel: github ? "Pull latest file…" : "Reload from Files…",
              extra: (
                <button aria-keyshortcuts="Meta+W" onClick={() => run("close")}>
                  <X /> Close page
                </button>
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
                <button onClick={() => run("share")}>
                  <Share /> Share a copy…
                </button>
              </>
            }
          />
        </FileImageLoader.Provider>
      </div>
    </main>
  );
}
