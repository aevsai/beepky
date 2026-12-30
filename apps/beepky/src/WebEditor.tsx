import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Download, RefreshCw, Save, Share, StickyNote, X } from "lucide-react";
import { FolderOpen, FolderPlus, PanelLeft, SquarePen } from "@beepky/ui/icons";
import { FileImageLoader } from "@beepky/ui/rich-editor";
import { blankCsv, canvasDraftName, DocumentEditor } from "../../editor/src/DocumentEditor";
import { usePageIcon } from "../../editor/src/Metadata";
import { writingAttributes } from "../../editor/src/Writing";
import { isCanvas } from "../../editor/src/canvas";
import { isCsv } from "@beepky/ui/csv";
import { SearchButton, SearchDialog, type SearchMode } from "../../editor/src/SearchDialog";
import { pageKey } from "../../editor/src/mobile-library";
import { useEditorActions } from "../../editor/src/navigation-shortcuts";
import { useSidebarDrops } from "../../editor/src/file-drag";
import { NoteCard, useStickies } from "../../editor/src/Notes";
import {
  attachNotes,
  newNote,
  noteText,
  Paper,
  storeNote,
  useNotes,
  type Note,
} from "../../editor/src/Sticky";
import {
  Breadcrumbs,
  linkedPage,
  locationIcon,
  PageNavigation,
  resolveLink,
  Settings,
  Sidebar,
  SidebarDivider,
  useBook,
  useFileImages,
  useWorkspace,
  useWorkspaceViewport,
  withoutLocation,
  writingStyle,
  type Location,
  type OpenTarget,
  type Target,
  type Workspace,
} from "../../editor/src/Workspace";
import {
  browserLibrary,
  copyFile,
  directory,
  documentName,
  download,
  extensions,
  importedDirectory,
  lookup,
  pickers,
  read,
  types,
  write,
  type BrowserRoot,
  type Directory,
  type LocalFile,
} from "./browser-files";
import { ShareDialog } from "./ShareDialog";
import {
  beepky,
  home,
  intro,
  table,
  canvas,
  untitled,
  webNavigation,
  type Draft,
  type Guides,
} from "./web-navigation";

const logo = <img src="/beepky.png" alt="" width="18" height="18" />;

// Browser grants are tab-scoped. Don't persist local folder names, paths, or handles.
function preferences(workspace: Workspace) {
  const builtIn = (file: Target) => file.root.id === beepky.id;
  const local = <T,>(entries: Record<string, T>) =>
    Object.fromEntries(Object.entries(entries).filter(([key]) => key.startsWith(`${beepky.id}/`)));
  return {
    ...workspace,
    locations: workspace.locations.filter((item) => item.id === beepky.id),
    pins: workspace.pins.filter(builtIn),
    recent: workspace.recent.filter(builtIn),
    books: workspace.books.filter((item) => item.id === beepky.id),
    expanded: local(workspace.expanded),
    locationStyles: { [beepky.id]: workspace.locationStyles[beepky.id] },
    pageStyles: local(workspace.pageStyles),
  };
}

function GitHubSticky({
  note,
  setNote,
  position,
  dismiss,
}: {
  note: Note;
  setNote: (next: Note) => void;
  position?: Note["position"];
  dismiss: () => void;
}) {
  const sheet = (handle?: ReactNode) => (
    <aside
      aria-label="GitHub sticky"
      className="sticky-sheet"
      data-typeface={note.typeface}
    >
      <div className="note-actions">
        {handle}
        <button className="note-options" aria-label="Dismiss GitHub sticky" onClick={dismiss}>
          <X />
        </button>
      </div>
      ⭐ Enjoying Beepky?
      <br />
      <br />
      <a href="https://github.com/aevsai/beepky" target="_blank" rel="noopener noreferrer">
        Star Beepky on GitHub
      </a>{" "}
      to help others find it.
    </aside>
  );
  if (!position) return sheet();
  return (
    <div className="note-margin">
      <NoteCard
        note={{ ...note, position: note.position ?? position }}
        commit={(next) => {
          setNote(next);
          return true;
        }}
      >
        {sheet}
      </NoteCard>
    </div>
  );
}

function SavedNotes({ close }: { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const notes = useNotes();
  useEffect(() => {
    dialog.current!.showModal();
  }, []);
  return (
    <dialog className="web-share" ref={dialog} onClose={close} aria-label="Saved stickies">
      <form method="dialog">
        <h2>Saved stickies</h2>
        <button aria-label="Close saved stickies">
          <X />
        </button>
      </form>
      <p>
        These notes stay in this browser, not in your files. Download important notes before
        clearing site data.
      </p>
      {!notes.length && <p>No saved stickies.</p>}
      {notes.map((note) => (
        <Paper key={note.id} note={note}>
          <button onClick={() => download(copyFile("Note.md", noteText(note)))}>
            <Download /> Download note
          </button>
          <button
            onClick={() => {
              if (confirm("Delete this note and its linked stickies?")) storeNote(note, note, true);
            }}
          >
            Delete note
          </button>
        </Paper>
      ))}
    </dialog>
  );
}

export default function WebEditor({ guides, welcomeTop }: { guides: Guides; welcomeTop?: number }) {
  const [roots, setRoots] = useState<BrowserRoot[]>(() => [
    {
      id: beepky.id,
      name: beepky.path,
      list: async () => [
        copyFile(intro.path, home.text),
        ...["Features", "Use cases"].map((name) => ({
          name,
          list: async () =>
            Object.entries(guides)
              .filter(([path]) => path.startsWith(`${name}/`))
              .map(([path, page]) => copyFile(path.slice(name.length + 1), page)),
        })),
      ],
    },
  ]);
  const {
    workspace: stored,
    update,
    canvasTheme,
    disclosure,
    remember,
    readingPosition,
    togglePin,
    isPinned,
  } = useWorkspace(pageKey, { hideEmpty: false, docs: true }, preferences);
  const locations = useMemo(
    () =>
      roots.map(({ id, name }) => ({
        id,
        path: name,
        icon: stored.locations.find((item) => item.id === id)?.icon,
      })),
    [roots, stored.locations],
  );
  const workspace = { ...stored, locations };
  const drops = useSidebarDrops(locations, (ordered) => {
    const byId = new Map(roots.map((root) => [root.id, root]));
    setRoots(ordered.map(({ id }) => byId.get(id)!));
  });
  const [revision, refresh] = useState(0);
  const source = useMemo(() => browserLibrary(roots), [roots, revision]);
  const [navigation] = useState(() => webNavigation(guides));
  const [initial] = useState(() => {
    try {
      return { ...navigation.page(), error: "" };
    } catch (cause) {
      return { draft: home, anchor: undefined, error: String(cause) };
    }
  });
  const [draft, setDraft] = useState<Draft>(initial.draft);
  const [saved, setSaved] = useState(draft.text);
  const [session, setSession] = useState(() => crypto.randomUUID());
  const [firstSession] = useState(session);
  const { viewport, height, overlay, setOverlay } = useWorkspaceViewport();
  const [wideSidebar, setWideSidebar] = useState(true);
  const sidebar = viewport < 760 ? overlay : wideSidebar;
  const setSidebar = viewport < 760 ? setOverlay : setWideSidebar;
  const [busy, setBusy] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [settings, setSettings] = useState(false);
  const [savedNotes, setSavedNotes] = useState(false);
  // Keep the example's position across guide changes without saving it as a private note.
  const [github, setGithub] = useState<Note>(() => ({
    ...newNote("Document", pageKey(intro)),
    pinnedLocation: beepky.id,
    pinned: true,
  }));
  const [search, setSearch] = useState<SearchMode>();
  const [find, setFind] = useState<{ query?: string }>();
  const [reveal, setReveal] = useState<Target>();
  const [error, setError] = useState(initial.error);
  const [status, setStatus] = useState("");
  const [jump, setJump] = useState(initial.anchor ? { anchor: initial.anchor } : undefined);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const workspaceElement = useRef<HTMLDivElement>(null);
  const [selectedFolder, selectFolder] = useState<Target>();
  const [origin, setOrigin] = useState<{ handle?: FileSystemFileHandle; id?: string }>();
  const dirty = saved !== draft.text;
  const file = draft.target;
  const current = file && pageKey(file);
  const position = file && readingPosition(file);
  if (position && session === firstSession && initial.draft === home && welcomeTop)
    position.top = welcomeTop;
  const id = file?.root.id;
  const pageIcon = usePageIcon(isCsv(draft.name) || isCanvas(draft.name) ? "" : draft.text);
  const root = roots.find((item) => item.id === id);
  const stickies = useStickies(id, root?.handle ? id : undefined);
  const locationInfo = locations.find((item) => item.id === id);
  const writingLocation = draft.autoName ? selectedFolder?.root.id ?? origin?.id : id;
  const writing = writingStyle(workspace, writingLocation, current);
  const images = useFileImages(file, source);
  const { book, rememberListing, resumeBook } = useBook(file, workspace, revision, update, source);
  const maxRail = Math.min(420, Math.max(180, Math.floor(viewport / 2) - 190));
  const rail = Math.min(maxRail, Math.max(180, workspace.sidebarWidth));
  const narrow = viewport - (sidebar ? rail : 0) < 600;
  // Use the location tree for chapters until both sidebars fit beside the document.
  const pageBook = !sidebar || viewport >= 720 + 2 * (rail + 224) ? book : undefined;
  // Leave the 240px sticky below the outline and outside the writing column.
  const gutter = (viewport - (workspace.width === "Wide" ? 960 : 720)) / 2;
  const stickyPosition =
    height >= 640 && gutter >= 272
      ? { x: viewport - Math.min(288, gutter - 8), y: height - 360 }
      : undefined;
  const outlineKey = `${id}/page-outline`;
  const noteKey = current ?? `draft:${session}`;
  const icon =
    locationInfo &&
    (id === beepky.id && !locationInfo.icon
      ? logo
      : locationIcon(locationInfo, workspace.books, book));

  useEffect(() => navigation.start(!!initial.error), [navigation, initial.error]);
  useEffect(() => {
    document.title = id === beepky.id ? `${draft.name} — Beepky` : "Beepky — Editor";
  }, [id, draft.name]);
  useEffect(() => {
    if (!dirty && !busy) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, busy]);

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await action();
    } catch (cause) {
      if (!(cause instanceof DOMException && cause.name === "AbortError"))
        setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }
  function replace(next: Draft, anchor?: string) {
    if (dirty && !confirm(`Discard unsaved changes to ${draft.name}?`)) return false;
    if (next.target) {
      remember(next.target);
      rememberListing(next.target);
    }
    setSession(crypto.randomUUID());
    setJump(anchor ? { anchor } : undefined);
    setFind(next.target?.find ? { query: next.target.find } : undefined);
    setReveal(undefined);
    if (next === untitled || next === table || next === canvas) {
      if (draft.handle || (next === canvas && id)) setOrigin({ handle: draft.handle, id });
    } else {
      selectFolder(undefined);
      setOrigin(undefined);
    }
    setDraft(next);
    setSaved(next.text);
    setError("");
    setStatus("");
    setOverlay(false);
    return true;
  }
  async function load(item: LocalFile, target?: OpenTarget): Promise<Draft> {
    return {
      name: item.name,
      text: await read(item),
      target,
      handle: item instanceof File ? undefined : item,
    };
  }
  useEffect(() => {
    function follow() {
      if (navigation.current) return navigation.accept();
      if (busy || document.querySelector("dialog[open]")) return navigation.cancel();
      const address = location.href;
      void run(async () => {
        try {
          const local = navigation.file;
          const { draft: next, anchor } = local
            ? { draft: await load(local.item, local.target), anchor: undefined }
            : navigation.page();
          if (location.href !== address) return;
          if (id === beepky.id && next.target?.root.id === id && next.target.path === file?.path) {
            setJump({ anchor: anchor ?? "" });
          } else if (!replace(next, anchor)) return navigation.cancel();
          navigation.accept();
        } catch (cause) {
          if (location.href === address) navigation.unavailable();
          throw cause;
        }
      });
    }
    window.addEventListener("popstate", follow);
    return () => window.removeEventListener("popstate", follow);
  });
  async function open(item: LocalFile, target?: OpenTarget, anchor?: string) {
    const next = await load(item, target);
    if (replace(next, anchor)) navigation.visit(next, item, anchor);
  }
  async function openTarget(target: OpenTarget, anchor?: string) {
    if (pageKey(target) === current) {
      selectFolder(undefined);
      if (target.find) setFind({ query: target.find });
      if (anchor) {
        if (id === beepky.id && !dirty) navigation.heading(anchor);
        setJump({ anchor });
      }
      setOverlay(false);
      return;
    }
    const folder = roots.find((item) => item.id === target.root.id);
    if (!folder) throw Error("Location disconnected.");
    await open(await lookup(folder, target.path), target, anchor);
  }
  function navigate(target: OpenTarget) {
    void run(() => openTarget(target));
  }
  function pickFile() {
    if (!pickers.showOpenFilePicker) return fileInput.current!.click();
    void run(async () => open((await pickers.showOpenFilePicker!({ types }))[0]));
  }
  function connect(folder: Directory, handle?: FileSystemDirectoryHandle) {
    const next = { ...folder, handle, id: crypto.randomUUID() };
    setRoots((items) => [next, ...items]);
    const target = { root: { id: next.id, path: next.name }, path: "" };
    setReveal(target);
    if (handle && !root?.handle) selectFolder(target);
    if (!handle) setStatus("Folder opened as a copy. Download edits to keep them.");
    setSidebar(true);
    setError("");
  }
  function disconnect(location: Location) {
    navigation.disconnect(location.id);
    if (selectedFolder?.root.id === location.id) selectFolder(undefined);
    if (origin?.id === location.id) setOrigin(undefined);
    setRoots((items) => items.filter((item) => item.id !== location.id));
    update(withoutLocation(workspace, location.id));
    if (id === location.id) {
      setDraft({ name: draft.name, text: draft.text });
      setStatus("Location disconnected · Save a copy to keep this draft.");
    }
  }
  function pickFolder() {
    if (!pickers.showDirectoryPicker) return folderInput.current!.click();
    void run(async () => {
      const handle = await pickers.showDirectoryPicker!();
      for (const item of roots) {
        if (await item.handle?.isSameEntry(handle)) {
          setSidebar(true);
          setReveal({ root: { id: item.id, path: item.name }, path: "" });
          setStatus(`${item.name} is already connected.`);
          return;
        }
      }
      connect(directory(handle), handle);
    });
  }
  async function saveFolder() {
    if (selectedFolder) {
      let folder = roots.find((item) => item.id === selectedFolder.root.id)?.handle;
      if (folder && selectedFolder.path)
        for (const part of selectedFolder.path.split("/"))
          folder = await folder.getDirectoryHandle(part);
      return folder;
    }
    // The browser starts a picker in a file handle’s parent. Never bind a new draft to that file.
    const writable = roots.filter((item) => item.handle);
    return (
      draft.handle ??
      origin?.handle ??
      root?.handle ??
      (writable.length === 1 ? writable[0].handle : undefined)
    );
  }
  function save(as = false) {
    void run(async () => {
      let handle = as ? undefined : draft.handle;
      if (!handle) {
        if (!pickers.showSaveFilePicker) {
          download(copyFile(draft.name, draft.text));
          setStatus("Download started · original unchanged");
          return;
        }
        handle = await pickers.showSaveFilePicker({
          suggestedName: draft.name,
          startIn: await saveFolder(),
          types,
        });
        if (!documentName(handle.name)) throw Error("Save as .md, .markdown, .mdx, .csv or .canvas.");
        if (isCanvas(handle.name) !== isCanvas(draft.name)) throw Error("Save using the original file format.");
      }
      const same =
        draft.handle && (draft.handle === handle || (await handle.isSameEntry(draft.handle)));
      await write(handle, draft.text, same ? saved : draft.handle ? undefined : "");
      if (!same) {
        const next: Draft = { name: handle.name, text: draft.text, handle };
        for (const item of roots) {
          const parts = await item.handle?.resolve(handle).catch(() => null);
          if (!parts) continue;
          next.target = { root: { id: item.id, path: item.name }, path: parts.join("/") };
          remember(next.target);
          if (!current) attachNotes(noteKey, pageKey(next.target));
          break;
        }
        if (handle.name !== draft.name) setSession(crypto.randomUUID());
        navigation.visit(next, handle, undefined, !file && !draft.handle);
        selectFolder(undefined);
        setOrigin(undefined);
        setDraft(next);
      }
      refresh((n) => n + 1);
      setSaved(draft.text);
      setStatus("Saved to disk");
    });
  }
  function exportNote(text: string, done?: (name: string) => void, link?: boolean) {
    void run(async () => {
      if (!pickers.showSaveFilePicker) return download(copyFile("Note.md", text));
      const handle = await pickers.showSaveFilePicker({
        suggestedName: "Note.md",
        startIn: draft.handle ?? origin?.handle ?? root?.handle,
        types,
      });
      if (!/\.(md|markdown)$/i.test(handle.name)) throw Error("Choose a Markdown filename.");
      if (draft.handle && (await draft.handle.isSameEntry(handle)))
        throw Error("Choose a different file from the open document.");
      const parts = await root?.handle?.resolve(handle);
      if (
        link &&
        (!parts ||
          !file ||
          parts.slice(0, -1).join("/") !== file.path.split("/").slice(0, -1).join("/") ||
          /[\[\]#|]/.test(handle.name))
      )
        throw Error("Choose a simple filename in the current document’s folder.");
      await write(handle, text, "");
      refresh((n) => n + 1);
      done?.(handle.name);
    });
  }
  const newPage = () => replace(untitled) && navigation.visit(untitled);
  const newCsv = () => replace(table) && navigation.visit(table);
  useEditorActions(
    workspaceElement,
    (action) => {
      if (action === "find") {
        setSearch(undefined);
        setFind({});
      }
      if (action === "files" || action === "search") setSearch(action);
    },
    setError,
  );
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        document.querySelector("dialog[open], :popover-open")
      )
        return;
      if (event.key === "Escape") setOverlay(false);
      if (!(event.metaKey || event.ctrlKey)) return;
      const key = event.key.toLowerCase();
      const action =
        key === "s"
          ? () => save(event.shiftKey)
          : key === "o"
            ? event.shiftKey
              ? pickFolder
              : pickFile
            : key === ","
              ? () => setSettings(true)
              : key === "e"
                ? () => setSidebar(!sidebar)
                : key === "l" && event.shiftKey
                  ? () =>
                      workspaceElement.current
                        ?.querySelector<HTMLButtonElement>(
                          'button[aria-keyshortcuts="Shift+Meta+L"]',
                        )
                        ?.click()
                  : key === "n"
                    ? event.shiftKey
                      ? newCsv
                      : newPage
                    : undefined;
      if (!action) return;
      event.preventDefault();
      if (!busy && !event.repeat) action();
    }
    window.addEventListener("keydown", shortcut, true);
    return () => window.removeEventListener("keydown", shortcut, true);
  });

  return (
    <main
      className="md-app web-editor"
      data-welcome={draft === home || undefined}
      {...writingAttributes(writing, pageIcon)}
      data-size={workspace.size}
      data-width={workspace.width}
    >
      <input
        ref={fileInput}
        type="file"
        hidden
        accept={extensions.join(",")}
        onChange={(event) => {
          const chosen = event.target.files?.[0];
          event.target.value = "";
          if (chosen) void run(() => open(chosen));
        }}
      />
      <input
        ref={folderInput}
        type="file"
        hidden
        multiple
        {...{ webkitdirectory: "" }}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          if (files.length) connect(importedDirectory(files));
        }}
      />
      <div
        ref={workspaceElement}
        className="md-workspace"
        inert={busy}
        aria-busy={busy}
        style={{ "--sidebar-width": `${rail}px` } as CSSProperties}
      >
        <div className="md-tools">
          <button
            aria-expanded={sidebar}
            aria-keyshortcuts="Meta+E"
            aria-label={sidebar ? "Hide locations" : "Show locations"}
            onClick={() => setSidebar(!sidebar)}
          >
            <PanelLeft />
          </button>
          {sidebar && <SearchButton onClick={() => setSearch("search")} />}
          <button
            title="New document"
            aria-label="New document"
            aria-keyshortcuts="Meta+N"
            onClick={newPage}
          >
            <SquarePen />
          </button>
          {!sidebar && viewport >= 760 && (
            <button
              aria-label="Open file"
              title="Open file"
              aria-keyshortcuts="Meta+O"
              onClick={pickFile}
            >
              <FolderOpen />
            </button>
          )}
        </div>
        {sidebar && viewport >= 760 && (
          <SidebarDivider
            width={rail}
            max={maxRail}
            resize={(sidebarWidth) => update({ sidebarWidth })}
          />
        )}
        {sidebar && (
          <Sidebar
            locationProps={drops.locationProps}
            activeLocation={id}
            add={pickFolder}
            workspace={workspace}
            update={update}
            remove={disconnect}
            builtIn={{ id: beepky.id, icon: logo }}
            locationStyleKey={(item) => item.id}
            nav={{
              source,
              disclosure: {
                ...disclosure,
                expanded: {
                  "beepky/folder/Features": true,
                  "beepky/folder/Use cases": true,
                  ...disclosure.expanded,
                },
              },
              current,
              currentIcon: pageIcon,
              book: pageBook,
              books: workspace.books,
              resume: (root, bookmark) =>
                void run(async () => openTarget(await resumeBook(root, bookmark))),
              revision,
              reveal,
              clearReveal: () => setReveal(undefined),
              selectedFolder,
              selectFolder: (folder) =>
                selectFolder(
                  roots.some((item) => item.id === folder.root.id && item.handle)
                    ? folder
                    : undefined,
                ),
              docs: workspace.docs,
              hideEmpty: workspace.hideEmpty,
              open: navigate,
            }}
            footer={
              <button aria-haspopup="dialog" aria-controls="downloads">
                <Download /> Download Beepky
              </button>
            }
          />
        )}
        <FileImageLoader.Provider value={images}>
          <DocumentEditor
            session={session}
            canvasTheme={canvasTheme}
            pageIcon={pageIcon}
            name={draft.name}
            value={draft.text}
            jump={jump}
            onHeading={id === beepky.id && !dirty ? navigation.heading : undefined}
            findRequest={find}
            newCsv={!draft.target && !draft.handle && draft.name === blankCsv.name}
            onChange={(text) => {
              setDraft((item) => ({ ...item, text, name: item.autoName ? canvasDraftName(text) : item.name }));
              setStatus("");
            }}
            outlinePreference={
              id
                ? {
                    visible: workspace.expanded[outlineKey] ?? true,
                    change: (visible) => disclosure.setExpanded(outlineKey, visible),
                  }
                : undefined
            }
            position={position}
            breadcrumbs={
              file ? (
                <Breadcrumbs
                  target={file}
                  icon={icon}
                  reveal={(target) => {
                    setReveal(target);
                    selectFolder(root?.handle ? target : undefined);
                    setSidebar(true);
                  }}
                />
              ) : (
                <strong>{draft.name}</strong>
              )
            }
            navigation={
              pageBook && (
                <PageNavigation
                  key={`${pageBook.root.id}\0${pageBook.path}`}
                  book={pageBook}
                  currentIcon={pageIcon}
                  disclosure={disclosure}
                  open={navigate}
                />
              )
            }
            notes={{
              browser: true,
              ...stickies,
              aside: id === github.pinnedLocation &&
                !workspace.writingFocus &&
                workspace.expanded["beepky/github-sticky"] !== false && (
                  <GitHubSticky
                    note={github}
                    setNote={setGithub}
                    position={stickyPosition}
                    dismiss={() => disclosure.setExpanded("beepky/github-sticky", false)}
                  />
                ),
              copyOnly: !pickers.showSaveFilePicker,
              document: noteKey,
              fail: setError,
              export: exportNote,
            }}
            saveActions={
              <>
                {dirty && (
                  <span className="md-save-status" role="status">
                    Edited
                  </span>
                )}
                <button
                  title="Save (Ctrl/⌘S)"
                  aria-keyshortcuts="Meta+S"
                  aria-label="Save"
                  onClick={() => save()}
                >
                  <Save />
                  <span>Save</span>
                </button>
                <button
                  className="web-share-button"
                  aria-label="Share"
                  aria-haspopup="dialog"
                  onClick={() => setSharing(true)}
                >
                  <Share />
                  <span>Share</span>
                </button>
              </>
            }
            actions={{
              narrow,
              newCsv,
              newCanvas: () => replace(canvas) && navigation.visit(canvas),
              saveAs: () => save(true),
              settings: () => setSettings(true),
              focus: workspace.writingFocus,
              exitFocus: () => update({ writingFocus: "" }),
              pin: file ? () => togglePin(file) : undefined,
              pinned: file && isPinned(file),
              reload: draft.handle
                ? () =>
                    void run(async () => {
                      replace(await load(draft.handle!, file));
                    })
                : undefined,
            }}
            fileActions={
              <>
                <button onClick={newPage}>
                  <SquarePen /> New document
                </button>
                <button onClick={pickFile}>
                  <FolderOpen /> Open file
                </button>
                <button onClick={pickFolder}>
                  <FolderPlus /> Add location
                </button>
                {!sidebar && <SearchButton onClick={() => setSearch("search")} label />}
                <button onClick={() => refresh((n) => n + 1)}>
                  <RefreshCw /> Refresh locations
                </button>
                <button onClick={() => setSavedNotes(true)}>
                  <StickyNote /> Saved stickies…
                </button>
                <button onClick={() => download(copyFile(draft.name, draft.text))}>
                  <Download /> Download a copy
                </button>
              </>
            }
            notice={
              error ? (
                <div role="alert">
                  {error}
                  <button aria-label="Dismiss" onClick={() => setError("")}>
                    <X />
                  </button>
                </div>
              ) : (
                (status || draft.shared) && (
                  <div className="md-sharing" role="status">
                    {status || "Shared snapshot · Your edits won’t change the original."}
                  </div>
                )
              )
            }
            onLink={(href, wiki) =>
              void run(async () => {
                if (id === beepky.id && href.startsWith("https://")) {
                  const url = href.replace(/^https:\/\/beepky\.app\//, `${location.origin}/`);
                  window.open(url, "_blank", "noopener,noreferrer");
                  return;
                }
                const link = await resolveLink(href, wiki, file, source);
                if (link.wiki) setSearch({ wiki: link.wiki, anchor: link.anchor });
                else if (link.target) await openTarget(linkedPage(link.target, book), link.anchor);
                else if (link.anchor && file) await openTarget(file, link.anchor);
                else if (link.anchor) setJump({ anchor: link.anchor });
              })
            }
          />
        </FileImageLoader.Provider>
      </div>
      {settings && (
        <Settings
          icon="/beepky.png"
          workspace={workspace}
          update={update}
          documentPath={current}
          locationPath={writingLocation}
          writingEnabled
          close={() => setSettings(false)}
        />
      )}
      {search && (
        <SearchDialog
          locations={locations}
          recent={workspace.recent}
          current={id}
          mode={search}
          source={source}
          wikiFrom={file?.path}
          docs={workspace.docs}
          setSearch={setSearch}
          add={() => {
            setSearch(undefined);
            pickFolder();
          }}
          open={(target) => {
            setSearch(undefined);
            void run(() =>
              openTarget(target, typeof search === "object" ? search.anchor : undefined),
            );
          }}
        />
      )}
      {sharing && <ShareDialog draft={draft} close={() => setSharing(false)} />}
      {savedNotes && <SavedNotes close={() => setSavedNotes(false)} />}
    </main>
  );
}
