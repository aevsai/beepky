import { useEffect, useRef, useState, type CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import { confirm } from "@tauri-apps/plugin-dialog";
import { isCsv } from "@beepky/ui/csv";
import {
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Ellipsis,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Library,
  PanelLeft,
  PanelLeftClose,
  Pin,
  PinOff,
  Save,
  SquarePen,
  Table2,
  X,
} from "lucide-react";
import { DocumentEditor } from "./DocumentEditor";
import { useMobileShare, type Note } from "./MobileShare";
import { documentLabel, SidebarDivider } from "./Workspace";
import { useWelcomeNote } from "./welcome";
import "./mobile.css";

type Page = {
  id: number;
  name: string;
  saved: string;
  draft: string;
  pinned?: boolean;
  placeholder?: boolean;
  notes?: Note[];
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
  const { name, draft, saved } = current;
  const dirty = saved !== draft;
  const recentPages = recent
    .map((id) => pages.findIndex((page) => page.id === id))
    .filter((i) => i >= 0 && i !== index);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      setWidth(entry.contentRect.width),
    );
    observer.observe(frame.current!);
    const system = matchMedia("(prefers-color-scheme: dark)");
    const theme = () =>
      document.documentElement.classList.toggle("dark", system.matches);
    theme();
    system.addEventListener("change", theme);
    return () => {
      observer.disconnect();
      system.removeEventListener("change", theme);
      document.documentElement.classList.remove("dark");
    };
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
    busy,
    (text, newName) => {
      if (!newName) return update({ draft: text, placeholder: false });
      sharing.switched();
      setPages([
        ...pages,
        { id: nextId.current++, name: newName, saved: "", draft: text },
      ]);
      setIndex(pages.length);
    },
    (notes) => update({ notes, placeholder: false }),
    setError,
  );
  function select(next: number) {
    if (sharing.review) return;
    if (next !== index) sharing.switched();
    drawer.current?.close();
    setError("");
    if (next !== index)
      setRecent((ids) =>
        [current.id, ...ids.filter((id) => id !== current.id)].slice(0, 4),
      );
    setIndex(next);
  }
  async function run(action: "open" | "new" | "csv" | "export" | "close") {
    if (busy || sharing.review) return;
    drawer.current?.close();
    setBusy(true);
    setError("");
    try {
      if (action === "export") {
        if (await invoke<boolean>("export_document", { name, content: draft }))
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
            ? [["Untitled.csv", ",,\n,,\n,,\n"]]
            : [[blank.name, ""]];
      if (!files.length) return;
      const keep =
        pages.length === 1 &&
        current.placeholder &&
        !dirty &&
        !draft &&
        !current.pinned
          ? []
          : pages;
      if (!keep.length) sharing.switched();
      setPages([
        ...keep,
        ...files.map(([name, text]) => ({
          id: nextId.current++,
          name,
          draft: text,
          saved: text,
        })),
      ]);
      select(keep.length);
    } catch (cause) {
      setError(String(cause));
    } finally {
      setBusy(false);
    }
  }

  function icon(file: string) {
    if (icons === "No icons") return null;
    if (icons === "Emoji") return isCsv(file) ? "📊" : "📝";
    return isCsv(file) ? <FileSpreadsheet /> : <FileText />;
  }
  function pageRow(page: Page, i: number) {
    return (
      <button
        key={page.id}
        aria-current={index === i ? "page" : undefined}
        onClick={() => select(i)}
      >
        {icon(page.name)}
        <span>{page.name}</span>
        {page.saved !== page.draft && <small>Edited</small>}
      </button>
    );
  }
  const open = (
    <button aria-label="Open file" onClick={() => run("open")}>
      <FolderOpen /> Open files…
    </button>
  );
  const library = (
    <>
      <div>
        <strong>Library</strong>
        <button
          className="md-bubble"
          aria-label="Close library"
          onClick={() => (wide ? setCollapsed(true) : drawer.current?.close())}
        >
          <PanelLeftClose />
        </button>
      </div>
      {open}
      {pages.some((page) => page.pinned) && (
        <>
          <h2>Pinned</h2>
          {pages.map((page, i) => page.pinned && pageRow(page, i))}
        </>
      )}
      <h2>Open pages</h2>
      {pages.map(pageRow)}
      {recentPages.length > 0 && (
        <>
          <h2>Recent</h2>
          {recentPages.map((i) => pageRow(pages[i], i))}
        </>
      )}
    </>
  );
  function showLibrary() {
    if (wide) setCollapsed(!collapsed);
    else drawer.current?.showModal();
  }
  return (
    <main className="md-app md-mobile" inert={busy} aria-busy={busy}>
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
            {library}
          </dialog>
        )}
        <DocumentEditor
          key={`${current.id}:${sharing.generation}`}
          compact
          review={sharing.review}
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
              {error && (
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
                  onClick={showLibrary}
                >
                  <PanelLeft />
                </button>
              )}
              <nav className="md-mobile-path" aria-label="Breadcrumbs">
                <button aria-label="Library" onClick={showLibrary}>
                  <Library />
                  <span>Library</span>
                </button>
                <ChevronRight />
                <button aria-label="Open pages" popoverTarget="mobile-pages">
                  <Ellipsis />
                  <span>Open pages</span>
                </button>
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
                  <button aria-label="Choose page" popoverTarget="mobile-pages">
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
          fileActions={() => (
            <>
              {open}
              {sharing.action}
              <button onClick={() => run("export")}>
                <Save /> Save copy
              </button>
              <button onClick={() => run("new")}>
                <SquarePen /> New document
              </button>
              <button onClick={() => run("csv")}>
                <Table2 /> New CSV
              </button>
              <button onClick={() => update({ pinned: !current.pinned })}>
                {current.pinned ? (
                  <>
                    <PinOff /> Unpin page
                  </>
                ) : (
                  <>
                    <Pin /> Pin page
                  </>
                )}
              </button>
              <button onClick={() => run("close")}>
                <X /> Close page
              </button>
            </>
          )}
        />
      </div>
    </main>
  );
}
