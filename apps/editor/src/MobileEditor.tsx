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
  Check,
  ChevronLeft,
  ChevronUp,
  Ellipsis,
  GitCommitHorizontal,
  Library,
  Save,
  Share,
  X,
} from "lucide-react";
import { blankCsv, DocumentEditor, isMdx } from "./DocumentEditor";
import { Comparison } from "./Versions";
import { MobileGit } from "./MobileGit";
import { useMobileShare, type Note } from "./MobileShare";
import {
  documentLabel,
  linkedPage,
  resolveLink,
  useFileImages,
  locationIcon,
  PageNavigation,
  SavedPageTitle,
  Settings,
  Sidebar,
  SidebarDivider,
  useBook,
  useWorkspace,
  withoutLocation,
  type Bookmark,
  type OpenTarget,
  type Target,
} from "./Workspace";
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
  const [search, setSearch] = useState<SearchMode>();
  const [creating, setCreating] = useState(false);
  const [history, setHistory] = useState(false);
  const [incoming, setIncoming] = useState<Incoming[]>([]);
  const destination = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    if (creating) destination.current?.showModal();
  }, [creating]);
  const [jump, setJump] = useState<{ anchor: string }>();
  const [review, setReview] = useState<"commit" | Snapshot>();
  const [message, setMessage] = useState("");
  const comparison = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    if (review) comparison.current?.showModal();
  }, [review]);
  const [pages, setPages] = useState<Page[]>(() => [
    welcome
      ? {
          id: 0,
          name: welcome.name,
          saved: welcome.content,
          draft: welcome.content,
        }
      : blank,
  ]);
  const [index, setIndex] = useState(0);
  const [roots, setRoots] = useState<Location[]>([]);
  const [reveal, setReveal] = useState<Target>();
  const [revision, setRevision] = useState(0);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const source = useMemo(() => mobileLibrary(roots), [roots, revision]);
  const nextId = useRef(1);
  const [busy, setBusy] = useState(false);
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
  const dirty = saved !== draft;
  const linked = file && targetOf(file);
  const github = file?.root.branch;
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
  useEffect(() => {
    if (!file || file.root.branch || busy) return;
    let active = true;
    const check = async () => {
      if (document.hidden) return;
      try {
        const { version } = await location<{ version: string }>({
          action: "version",
          id: file.root.id,
          path: file.path,
        });
        if (active && version !== file.version)
          setError(
            (message) =>
              message ||
              "This file changed in Files. Reload to compare it with your draft.",
          );
      } catch (cause) {
        if (active)
          setError(
            (message) =>
              message || `Couldn’t check for changes. ${String(cause)}`,
          );
      }
    };
    document.addEventListener("visibilitychange", check);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", check);
    };
  }, [file, busy]);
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
      .then((result) => {
        if (mounted && result?.entries) setRoots(result.entries);
      })
      .catch((cause) => {
        if (mounted) setError(String(cause));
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
    busy || !!review || creating || !!search || history,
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
  function select(next: number, anchor?: string) {
    if (busy || sharing.review || review) return;
    if (next !== index) sharing.switched();
    setJump(anchor ? { anchor } : undefined);
    setReveal(undefined);
    drawer.current?.close();
    setError("");
    if (next !== index && !file)
      setRecent((ids) =>
        [current.id, ...ids.filter((id) => id !== current.id)].slice(0, 4),
      );
    setIndex(next);
  }
  function revealFolder(root: Location, path: string[]) {
    setReveal({ root: reference(root), path: path.join("/") });
    if (wide) setCollapsed(false);
    else if (!drawer.current?.open) showLibrary();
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
        if (added) revealFolder(added, []);
        return;
      }
      if (action === "reload") {
        if (!file) return;
        const latest = await location<Snapshot>({
          action: "read",
          id: file.root.id,
          path: file.path,
        });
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
        const result = await location<{ version: string }>({
          action: "save",
          ...(github && { message: message.trim() }),
          id: root.id,
          path,
          version,
          content: draft,
        });
        update({ saved: draft, file: { ...file, version: result.version } });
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
        if (action.action === "create") {
          if (root.branch || !creating) return;
          const path = action.path.trim().split("/");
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
          const { version } = await location<{ version: string }>({
            action: "create",
            id,
            path,
            content: draft,
          });
          setCreating(false);
          setRevision((value) => value + 1);
          openPages([
            {
              id: nextId.current++,
              name: filename,
              saved: draft,
              draft,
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
          setReveal(undefined);
          setPages((all) =>
            all.map((page) =>
              page.file?.root.id === root.id
                ? { ...page, file: undefined }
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
        const { content, version } = await location<Snapshot>({
          action: "read",
          id: root.id,
          path,
        });
        const page = {
          id: nextId.current++,
          name: path[path.length - 1],
          saved: content,
          draft: content,
          file: { root, path, version, bookPath },
        };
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
          update({ saved: draft });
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
      drawer.current?.close();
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
      })),
    );
  }
  useEditorActions(
    frame,
    (action) => {
      if (action === "incoming") {
        void invoke<Incoming>("incoming_documents")
          .then((batch) => {
            if (batch.files.length || batch.errors.length)
              setIncoming((all) => [...all, batch]);
          })
          .catch((cause) => setError(String(cause)));
        return;
      }
      if (busy || sharing.review || review) return;
      drawer.current?.close();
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
  const blocked =
    busy ||
    !!sharing.review ||
    !!review ||
    creating ||
    !!search ||
    settings ||
    history;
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
    if (keep) all.splice(index, 1, { ...current, file: undefined }, next);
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
      aria-haspopup="dialog"
      aria-keyshortcuts="Meta+P"
      onClick={() => {
        drawer.current?.close();
        setSearch("files");
      }}
    >
      <FileSearch /> Search locations…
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
        aria-current={index === i ? "page" : undefined}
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
        {page.saved !== page.draft && <small>Edited</small>}
      </button>
    );
  }
  const openTarget = (target: OpenTarget) =>
    void run({ action: "read", target });
  const connected = (item: Target) =>
    roots.some((root) => root.id === item.root.id);
  const open = (
    <button
      aria-label="Open file"
      aria-keyshortcuts="Meta+O"
      onClick={() => run("open")}
    >
      <FolderOpen /> Open files…
    </button>
  );
  const add = (
    <>
      <button aria-keyshortcuts="Shift+Meta+O" onClick={() => run("add")}>
        <FolderPlus /> Add location…
      </button>
      <button onClick={() => run("github")}>
        <GitBranch /> Add GitHub repository…
      </button>
    </>
  );
  const library = (
    <>
      <div>
        <strong>Library</strong>
        <button
          className="md-bubble"
          aria-label="Refresh locations"
          onClick={() => setRevision((value) => value + 1)}
        >
          <RefreshCw />
        </button>
        <button
          className="md-bubble"
          aria-label="Close library"
          aria-keyshortcuts="Meta+E"
          onClick={() => (wide ? setCollapsed(true) : drawer.current?.close())}
        >
          <PanelLeftClose />
        </button>
      </div>
      {book && (
        <PageNavigation book={book} disclosure={disclosure} open={openTarget} />
      )}
      <Sidebar
        workspace={{
          ...workspace,
          locations,
          pins: workspace.pins.filter(connected),
          recent: workspace.recent.filter(connected),
        }}
        update={preferences}
        actions={
          <>
            {searchButton}
            {open}
            {add}
          </>
        }
        remove={({ id }) => void run({ action: "remove", id })}
        nav={{
          source,
          disclosure,
          current: linked && pageKey(linked),
          revision,
          reveal,
          clearReveal: () => setReveal(undefined),
          book,
          books: workspace.books,
          docs: workspace.docs,
          hideEmpty: workspace.hideEmpty,
          savedIcon: rootIcon,
          fileIcon: icon,
          readOnly: ({ id, branch }) =>
            !!branch && !roots.find((root) => root.id === id)?.account,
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
  return (
    <main
      className="md-app md-mobile"
      data-size={workspace.size}
      data-width={workspace.width}
      inert={busy}
      aria-busy={busy}
    >
      {settings && (
        <Settings
          icon={appIcon}
          workspace={workspace}
          update={preferences}
          close={() => setSettings(false)}
        />
      )}
      {search && (
        <SearchDialog
          source={source}
          locations={locations}
          current={linked?.root.id}
          mode={search}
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
              setCreating(false);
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
                id: String(data.get("id")),
                path: String(data.get("path")),
              });
            }}
          >
            <h2 id="create-heading">Save as new file</h2>
            <p>Opens a linked copy. Existing files won’t be replaced.</p>
            <label>
              Path in an existing folder
              <input
                name="path"
                required
                defaultValue={
                  file && !github
                    ? file.path.join("/").replace(/(\.[^.]+)$/, " copy$1")
                    : name
                }
                placeholder="Notes/Idea.md"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
              />
            </label>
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
            {error && <p role="alert">{error}</p>}
            <footer>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setCreating(false);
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
              <label>
                Commit message
                <input
                  maxLength={240}
                  value={message}
                  onChange={(event) => setMessage(event.target.value)}
                />
              </label>
              <p>
                Publish this file directly to {github} as @{file.root.account}.
              </p>
            </>
          ) : (
            <>
              <Comparison before={draft} after={review.content} />
              {dirty && draft !== review.content && (
                <p>Your edited draft will stay open as a separate copy.</p>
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
              <button onClick={() => replaceDraft(review.content, review)}>
                Open latest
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
            onClick={(event) => {
              if (
                event.target === event.currentTarget &&
                event.clientX >
                  event.currentTarget.getBoundingClientRect().right
              )
                drawer.current?.close();
            }}
          >
            {drawerOpen && library}
          </dialog>
        )}
        <FileImageLoader.Provider value={loadImage}>
          <DocumentEditor
            key={`${current.id}:${sharing.generation}`}
            position={linked && readingPosition(linked)}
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
                {error && !review && !creating && (
                  <div role="alert">
                    {error}
                    <button onClick={() => setError("")}>Dismiss</button>
                  </div>
                )}
              </>
            }
            breadcrumbs={
              <>
                {!sidebar && (
                  <button
                    className="md-bubble"
                    aria-label="Show library"
                    aria-keyshortcuts="Meta+E"
                    onClick={showLibrary}
                  >
                    <PanelLeft />
                  </button>
                )}
                <nav className="md-mobile-path" aria-label="Breadcrumbs">
                  <button aria-label="Library" onClick={showLibrary}>
                    {file ? rootIcon(file.root.id) : <Library />}
                    <span>Library</span>
                  </button>
                  <ChevronRight />
                  {file ? (
                    <button
                      aria-label="Show folders"
                      popoverTarget="mobile-folders"
                    >
                      <Ellipsis />
                      <span>{file.path.at(-2) ?? file.root.name}</span>
                    </button>
                  ) : (
                    <button
                      aria-label="Open pages"
                      popoverTarget="mobile-pages"
                    >
                      <Ellipsis />
                      <span>Open pages</span>
                    </button>
                  )}
                  <ChevronRight />
                  <button
                    className="md-mobile-name"
                    popoverTarget="mobile-icons"
                    title={name}
                  >
                    {icon(name)}
                    <span>{name}</span>
                    {dirty && <small aria-label="Unsaved changes">●</small>}
                  </button>
                </nav>
                {file && (
                  <div
                    id="mobile-folders"
                    popover="auto"
                    onClick={(event) => event.currentTarget.hidePopover?.()}
                  >
                    {[label(file.root), ...file.path.slice(0, -1)].map(
                      (part, i) => (
                        <button
                          key={i}
                          onClick={() =>
                            revealFolder(file.root, file.path.slice(0, i))
                          }
                        >
                          {i === 0 ? rootIcon(file.root.id) : <Folder />}
                          <span>{part}</span>
                        </button>
                      ),
                    )}
                  </div>
                )}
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
            }
            navigation={
              <>
                <div
                  id="mobile-pages"
                  popover="auto"
                  aria-label="Open pages"
                  onClick={(event) => event.currentTarget.hidePopover?.()}
                >
                  {pages.map(pageRow)}
                </div>
                {pages.length > 1 && (
                  <nav className="md-pager" aria-label="Page navigation">
                    <button
                      disabled={!index}
                      aria-label="Previous page"
                      onClick={() => select(index - 1)}
                    >
                      <ChevronLeft />
                      <span>
                        {index
                          ? documentLabel(pages[index - 1].name)
                          : "First page"}
                      </span>
                    </button>
                    <button
                      aria-label="Choose page"
                      popoverTarget="mobile-pages"
                    >
                      <BookOpen />
                      {index + 1} of {pages.length}
                      <ChevronUp />
                    </button>
                    <button
                      disabled={index === pages.length - 1}
                      aria-label="Next page"
                      onClick={() => select(index + 1)}
                    >
                      <span>
                        {pages[index + 1]
                          ? documentLabel(pages[index + 1].name)
                          : "Last page"}
                      </span>
                      <ChevronRight />
                    </button>
                  </nav>
                )}
              </>
            }
            actions={{
              newCsv: () => run("csv"),
              saveAs: () => run("export"),
              saveAsDefault: !file || !!github,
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
                {file && github ? (
                  <button
                    disabled={!dirty || !file.root.account}
                    onClick={() => {
                      setError("");
                      setMessage(`Update ${name}`);
                      setReview("commit");
                    }}
                  >
                    <GitCommitHorizontal />
                    {file.root.account
                      ? "Review and push…"
                      : "GitHub · Read only"}
                  </button>
                ) : (
                  file && (
                    <button
                      aria-keyshortcuts="Meta+S"
                      disabled={!dirty}
                      onClick={() => run("save")}
                    >
                      <Save /> Save
                    </button>
                  )
                )}
                {github && (
                  <button onClick={() => setHistory(true)}>
                    <History /> Version history…
                  </button>
                )}
                {searchButton}
                {destinations.length > 0 && (
                  <button
                    onClick={() => {
                      setError("");
                      setCreating(true);
                    }}
                  >
                    <Save /> Save as new file…
                  </button>
                )}
                {open}
                {add}
                <button onClick={() => run("share")}>
                  <Share /> Share a copy…
                </button>
                {!isMdx(name) && sharing.action}
                <button aria-keyshortcuts="Meta+N" onClick={() => run("new")}>
                  <SquarePen /> New document
                </button>
              </>
            }
          />
        </FileImageLoader.Provider>
      </div>
    </main>
  );
}
