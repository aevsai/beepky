import {
  Fragment,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
  type Touch,
} from "react";
import { createPortal } from "react-dom";
import { invoke, isTauri } from "@tauri-apps/api/core";
import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import { createLowlight } from "lowlight";
import {
  headingAnchors,
  headingSlug,
  MIN_OUTLINE_ITEMS,
  OutlineSlot,
} from "@beepky/ui/document-outline";
import { mermaidNodeView } from "@beepky/ui/mermaid-code-block";
import { csvTable, isCsv } from "@beepky/ui/csv";
import { CsvEditor, csvDocument } from "@beepky/ui/csv-editor";
import {
  proposalParts,
  type RevealPair,
  sequenceReview,
  useEditorPreview,
  useStreamReveal,
} from "@beepky/ui/editor-preview";
import {
  BookOpen,
  CodeXml,
  Ellipsis,
  PanelRight,
  X,
  Eye,
  EyeOff,
  Copy,
  FileDown,
  FilePenLine,
  FileSliders,
  Folder,
  History,
  ListTree,
  LoaderCircle,
  Maximize2,
  Minimize2,
  Pin,
  PinOff,
  RotateCw,
  Save,
  Search,
  Settings2,
  Smile,
  StickyNote,
  Table2,
} from "lucide-react";
import { Whiteboard } from "@beepky/ui/icons";
import { canvasTitle, isCanvas, parseCanvas } from "./canvas";
import { SelectionFiles, Stickies, type NoteTools } from "./Notes";
import { usePhotoFrames, useWritingFocus } from "./Writing";
import { FindBar } from "./FindBar";
import { Metadata } from "./Metadata";
import { PageIcon, PageIconDialog } from "./PageIcon";
import { Formatting, insertTable } from "./Formatting";
import { useMenuCommands } from "./desktop-menu";
import {
  markdownHeadings,
  splitMarkdownFrontmatter,
} from "@beepky/ui/editor-markdown";
import {
  FileImageTools,
  prepareFileImages,
  RichEditor,
  type RichEditorInstance,
} from "@beepky/ui/rich-editor";
import "./editor.css";
import "./print.css";

const CanvasEditor = lazy(() => import("./CanvasEditor"));
const lowlight = createLowlight();
export const scripts = CodeBlockLowlight.extend({
  addProseMirrorPlugins() {
    // Keep paste handling active. Install decorations only once the grammars
    // are ready, so they initialize against the latest document without edits.
    const plugins = this.parent?.() ?? [];
    this.storage.highlighter = plugins.find(
      (plugin) => plugin.props.decorations,
    );
    return plugins.filter((plugin) => plugin !== this.storage.highlighter);
  },
  addNodeView() {
    const view = mermaidNodeView();
    return (props) => {
      const language = props.node.attrs.language?.toLowerCase();
      if (language && language !== "mermaid" && !this.storage.loading) {
        this.storage.loading = true;
        import("./grammars").then(
          ({ common }) => {
            if (!lowlight.listLanguages().length) lowlight.register(common);
            if (!this.editor.isDestroyed && this.storage.highlighter)
              this.editor.registerPlugin(this.storage.highlighter);
          },
          () => {
            // Plain code remains editable offline.
            this.storage.loading = false;
          },
        );
      }
      return view(props);
    };
  },
  addAttributes() {
    return {
      ...this.parent?.(),
      fence: { default: "```", rendered: false },
      info: { default: null, rendered: false },
    };
  },
  renderHTML({ node, HTMLAttributes }) {
    const language = node.attrs.language;
    return [
      "pre",
      {
        ...HTMLAttributes,
        class: "editor-code-block",
        "data-language": language,
      },
      ["code", language ? { class: `language-${language}` } : {}, 0],
    ];
  },
}).configure({
  lowlight: {
    ...lowlight,
    highlightAuto: () => ({ children: [] }),
  },
  enableTabIndentation: true,
});

// A textarea exposes LF regardless of the file's line endings. Replace only the
// edited span, retaining even mixed endings on either side of a source edit.
export function sourceEdit(original: string, next: string) {
  const lf = original.replace(/\r\n?/g, "\n");
  if (lf === original) return next;
  let start = 0;
  while (start < lf.length && lf[start] === next[start]) start++;
  let end = 0;
  while (
    end < Math.min(lf.length, next.length) - start &&
    lf.at(-end - 1) === next.at(-end - 1)
  )
    end++;
  const eol = original.match(/\r\n?|\n/)![0];
  const position = (index: number) => {
    let raw = 0;
    for (let i = 0; i < index; i++)
      raw += original.startsWith("\r\n", raw) ? 2 : 1;
    return raw;
  };
  return (
    original.slice(0, position(start)) +
    next.slice(start, next.length - end).replaceAll("\n", eol) +
    original.slice(position(lf.length - end))
  );
}

export function isMdx(name: string) {
  return /\.mdx$/i.test(name);
}

export function richSource(raw: string) {
  const bom = raw.startsWith("\ufeff") ? "\ufeff" : "";
  const { body, withBody } = splitMarkdownFrontmatter(raw.slice(bom.length));
  const suffix = body.match(/(?:\r?\n)+$/)?.[0] ?? "";
  const original = body.slice(0, body.length - suffix.length);
  return {
    metadata: raw.slice(0, raw.length - body.length),
    content: original.replace(/\r\n?/g, "\n"),
    encode: (text: string) =>
      bom + withBody(sourceEdit(original, text) + suffix),
  };
}

function SourceOutline({
  value,
  minimum,
  register,
  jump,
}: {
  value: string;
  minimum: number;
  register: Ref<HTMLElement>;
  jump: (offset: number, anchor: string) => void;
}) {
  const headings = markdownHeadings(value);
  if (headings.length < minimum) return null;
  const first = Math.min(...headings.map((item) => item.level));
  return (
    <nav ref={register} aria-label="Table of contents">
      {headings.map(({ text, level, offset }, index) => (
        <button
          key={offset}
          title={text}
          style={{ paddingLeft: 12 + (level - first) * 12 }}
          onClick={() =>
            jump(offset, headingAnchors(headings.map((h) => h.text))[index])
          }
        >
          <span>{text}</span>
        </button>
      ))}
    </nav>
  );
}

export function CsvPreview({ text }: { text: string }) {
  const grid = csvTable(text);
  if (grid.error) return <pre className="md-draft-diff">{text}</pre>;
  return (
    <div className="md-version-grid">
      <table>
        <tbody>
          {grid.rows.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => (
                <td key={j}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type Review = {
  proposal: string;
  newName?: string;
  changes: number;
  accept?: () => void;
  discard: () => void;
};

// A source mirror keeps the textarea's native undo stack and selection intact.
function ProposalSource({
  original,
  proposal,
  streaming,
  diff,
}: {
  original: string;
  proposal: string;
  streaming: boolean;
  diff: boolean;
}) {
  const edge = useRef<HTMLSpanElement>(null);
  const mirror = useRef<HTMLPreElement>(null);
  const reveal = useStreamReveal();
  // Opening Changes mid-stream shouldn't replay everything written so far.
  const [{ shown, pairs }, setShown] = useState({
    shown: streaming && !diff ? original : proposal,
    pairs: [] as RevealPair[],
  });
  const visible = useRef(shown);
  useLayoutEffect(() => {
    if (!streaming) {
      visible.current = proposal;
      setShown({ shown: proposal, pairs: [] });
      return;
    }
    return reveal(
      visible.current,
      proposal,
      (start, end, pairs) => {
        visible.current = proposal.slice(0, start) + proposal.slice(end);
        setShown({ shown: visible.current, pairs });
      },
      undefined,
      diff ? mirror.current : null,
    );
  }, [proposal, streaming, reveal, diff]);
  const parts = useMemo(
    () => proposalParts(original, shown),
    [original, shown],
  );
  const last = parts.reduce(
    (index, part, i) => (part.added || part.removed ? i : index),
    -1,
  );
  useLayoutEffect(() => {
    if (diff && !streaming && mirror.current) sequenceReview(mirror.current, false);
    edge.current?.scrollIntoView?.({ block: "nearest" });
  }, [shown, diff, streaming]);
  function insertion(start: number, end: number) {
    const nodes: ReactNode[] = [];
    for (const { from, to } of pairs) {
      if (from >= end || to <= start) continue;
      if (from > start) nodes.push(shown.slice(start, from));
      nodes.push(
        <span key={from} data-reveal={from}>
          {shown.slice(Math.max(start, from), Math.min(end, to))}
        </span>,
      );
      start = to;
    }
    return <ins>{nodes}{shown.slice(start, end)}</ins>;
  }
  let offset = 0;
  return (
    <pre className="md-draft-diff" ref={mirror}>
      {parts.map(({ added, removed, value, rewrite }, i) => {
        const start = offset;
        if (!removed) offset += value.length;
        return (
          <Fragment key={i}>
            {removed ? (
              diff && (
                <del
                  className={
                    rewrite && !value.endsWith("\n") ? "md-removed-block" : undefined
                  }
                >
                  {value}
                </del>
              )
            ) : added ? (
              insertion(start, offset)
            ) : (
              value
            )}
            {i === last && (
              <span ref={edge} className="md-change-end" aria-hidden="true" />
            )}
          </Fragment>
        );
      })}
    </pre>
  );
}

export const blankCsv = { name: "Untitled.csv", content: ",,\n,,\n,,\n" };

export function canvasDraftName(draft: string) {
  const stem = draftName(canvasTitle(draft)).replace(/\.md$/i, "");
  return isCanvas(stem) ? stem : `${stem}.canvas`;
}

export function draftName(draft: string) {
  const { body } = splitMarkdownFrontmatter(draft);
  // Leave room for a numbered suffix and extension even with four-byte characters.
  const stem = body.trimStart().slice(0, 256).split(/[\r\n]/, 1)[0]
    .replace(/^#{1,6}(?:\s+|$)/, "")
    .replace(/^[-*+]\s+\[[ xX]\](?:\s+|$)/, "")
    .replace(/^!\[([^\]]*)\]\(data:image\/.*/, "$1")
    .replace(/\s+#+\s*$/, "")
    .replace(/[<>:"/\\|?*\p{Cc}\p{Cf}\s]+/gu, " ")
    .replace(/^[. ]+|[. ]+$/g, "")
    .replace(/\.(md|markdown)$/i, "")
    .match(/^.{1,60}/u)?.[0].trimEnd();
  if (!stem) return "Untitled";
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(stem)
    ? `_${stem}.md`
    : `${stem}.md`;
}

export function dismissBackdrop({ target, clientX, clientY }: React.MouseEvent) {
  if (!(target instanceof HTMLDialogElement) || !target.open) return;
  // The dialog itself receives clicks on both its padding and its backdrop.
  const { left, right, top, bottom } = target.getBoundingClientRect();
  if (clientX >= left && clientX < right && clientY >= top && clientY < bottom)
    return;
  // Older WebViews lack requestClose(). Preserve Escape's cancel guards.
  if ("requestClose" in target && typeof target.requestClose === "function")
    target.requestClose();
  else if (target.dispatchEvent(new Event("cancel", { cancelable: true })))
    target.close();
}

const tabs = { outline: ["Outline", ListTree], metadata: ["Metadata", FileSliders], book: ["Book", BookOpen] } as const;
type SidebarTab = keyof typeof tabs;

function horizontalSwipe(event: React.TouchEvent, start: Touch, direction: number) {
  const end = event.changedTouches[0];
  const dx = (end.clientX - start.clientX) * direction;
  return !event.touches.length && start.identifier === end.identifier && dx >= 64 && dx > 2 * Math.abs(end.clientY - start.clientY);
}

function MobileSidebar({ tab, select, close, children }: {
  tab: SidebarTab;
  select: (tab: SidebarTab) => void;
  close: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const start = useRef<Touch | null>(null);
  const id = useId();
  useLayoutEffect(() => {
    dialog.current!.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="md-document-sidebar"
      aria-label={tabs[tab][0]}
      onClose={close}
      onTouchStart={(event) => {
        start.current = event.touches.length === 1 &&
          !(event.target as Element).closest("input, textarea, select") &&
          (window.visualViewport?.scale ?? 1) === 1 ? event.touches[0] : null;
      }}
      onTouchCancel={() => { start.current = null; }}
      onTouchEnd={(event) => {
        if (start.current && horizontalSwipe(event, start.current, 1)) close();
        start.current = null;
      }}
    >
      <div role="tablist" aria-label="Document tools" onKeyDown={(event) => {
        const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
        const index = buttons.indexOf(event.target as HTMLButtonElement);
        const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: buttons.length - 1 }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        const button = buttons[(next + buttons.length) % buttons.length];
        button.focus();
        button.click();
      }}>
        {(Object.keys(tabs) as SidebarTab[]).map((key) => {
          const [label, Icon] = tabs[key];
          return (
            <button
              key={key} id={`${id}-${key}`} role="tab" aria-label={label}
              aria-controls={id} aria-selected={tab === key} tabIndex={tab === key ? 0 : -1}
              onClick={() => select(key)}
            >
              <Icon />{tab === key && <span>{label}</span>}
            </button>
          );
        })}
      </div>
      <button aria-label="Close document sidebar" onClick={close}><X /></button>
      <div id={id} role="tabpanel" aria-labelledby={`${id}-${tab}`} tabIndex={0}>
        {children}
      </div>
    </dialog>
  );
}

type DocumentActions = {
  narrow?: boolean;
  save?: ReactNode;
  focus?: string;
  toggleFocus?: () => void;
  exitFocus?: () => void;
  newCsv?: () => void;
  newCanvas?: () => void;
  edit?: ReactNode;
  saveAs: () => void;
  saveCopy?: () => void;
  exportPdf?: () => Promise<void>;
  saveAsDefault?: boolean;
  settings: () => void;
  pin?: () => void;
  pinned?: boolean;
  recent?: () => void;
  reload?: () => void;
  reloadLabel?: string;
  extra?: ReactNode;
};

// Book navigation outlives individual editor sessions. Keep its rows, scroll
// position and loaded subfolders when only the document changes.
export function DocumentEditor({
  session,
  navigation,
  ...props
}: Omit<React.ComponentProps<typeof DocumentSession>, "zen" | "toggleZen"> & {
  session?: string | number;
}) {
  const [zen, setZen] = useState(false);
  const [rail] = useState(() => {
    if (session === undefined || typeof document === "undefined") return;
    const node = document.createElement("div");
    node.style.display = "contents";
    return node;
  });
  const attach = useCallback(
    (slot: HTMLDivElement | null) => {
      if (!rail || !slot) return;
      slot.append(rail);
      return () => rail.remove();
    },
    [rail],
  );
  return (
    <>
      <DocumentSession
        key={session}
        {...props}
        zen={zen}
        toggleZen={() => setZen(!zen)}
        navigation={
          rail && navigation ? (
            <div ref={attach} style={{ display: "contents" }} />
          ) : (
            navigation
          )
        }
      />
      {rail && navigation && createPortal(navigation, rail)}
    </>
  );
}

export type DocumentView = {
  source?: boolean;
  top?: number;
  sourceTop?: number;
};

/** Key by opened document, not by save version, to isolate selection and undo. */
function DocumentSession({
  name,
  noteRevision,
  pageIcon,
  photoKey,
  onSticky,
  notes,
  newCsv,
  canvasTheme,
  value,
  onChange,
  searchAction,
  publishAction,
  saveActions,
  fileActions,
  actions,
  authors,
  notice,
  review,
  breadcrumbs,
  navigation,
  zen,
  toggleZen,
  compact = false,
  quickActions,
  capture,
  view,
  position,
  outlinePreference,
  findRequest,
  onLink,
  onHeading,
  jump,
}: {
  name: string;
  noteRevision?: number;
  pageIcon?: string;
  photoKey?: string;
  onSticky?: (quote: string) => void;
  notes?: NoteTools;
  newCsv?: boolean;
  canvasTheme?: React.ComponentProps<typeof CanvasEditor>["theme"];
  value: string;
  onChange: (value: string) => void;
  searchAction?: ReactNode;
  publishAction?: ReactNode;
  saveActions?: ReactNode;
  authors?: (selection: string) => void;
  fileActions?: ReactNode;
  actions?: DocumentActions;
  notice?: ReactNode;
  review?: Review;
  breadcrumbs?: ReactNode | ((menuId: string, sidebarButton?: ReactNode) => ReactNode);
  navigation?: ReactNode;
  zen: boolean;
  toggleZen: () => void;
  compact?: boolean;
  quickActions?: ReactNode;
  capture?: (checklist: () => void) => ReactNode;
  view?: React.RefObject<DocumentView>;
  position?: { key: string; top: number; save: (top: number) => void };
  outlinePreference?: { visible: boolean; change: (visible: boolean) => void };
  findRequest?: { query?: string };
  onLink?: (href: string, wiki?: string) => void;
  onHeading?: (anchor: string) => void;
  jump?: { anchor: string };
}) {
  const csv = isCsv(name);
  const mdx = isMdx(name);
  const canvas = isCanvas(name);
  const board = useMemo(() => canvas ? parseCanvas(value) : undefined, [canvas, value]);
  const invalidCanvas = canvas && !board;
  const commitCanvas = useRef<((next: string) => void) | null>(null);
  const canChangeIcon = !csv && !invalidCanvas && !review;
  const markdown = !csv && !canvas;
  const [grid, setGrid] = useState(() => (csv ? csvTable(value) : undefined));
  const [rich, setRich] = useState(() => richSource(!markdown || mdx ? "" : value));
  const [editingSource, setSource] = useState(
    () => invalidCanvas || !!grid?.error || !!view?.current.source,
  );
  // The Markdown serializer cannot round-trip JSX, expressions or imports.
  const source = mdx || editingSource || invalidCanvas;
  if (invalidCanvas && !editingSource) setSource(true);
  // Source follows value directly. Refresh the parsed views only for external edits.
  const [loadedRevision, setLoadedRevision] = useState(noteRevision);
  if (loadedRevision !== noteRevision) {
    setLoadedRevision(noteRevision);
    if (!source && csv) {
      const next = csvTable(value);
      setGrid(next);
      if (next.error) setSource(true);
    } else if (!source && markdown) setRich(richSource(value));
  }
  const outlineId = useId();
  const [outline, setOutline] = useState<HTMLDivElement | null>(null);
  const [contents, setContents] = useState<HTMLElement | null>(null);
  const [localOutline, setLocalOutline] = useState(!compact);
  const setVisible = outlinePreference?.change ?? setLocalOutline;
  const page = useRef<HTMLElement>(null);
  const [area, setArea] = useState<HTMLTextAreaElement | null>(null);
  const [prose, setProse] = useState<HTMLDivElement | null>(null);
  const sourceMargin = source && !review && !!notes?.scope;
  const addSticky = useRef<(selection?: boolean) => void>(null);
  const [editor, setEditor] = useState<RichEditorInstance | null>(null);
  const [diff, setDiff] = useState(false);
  if (!review && diff) setDiff(false);
  const original = review?.newName ? "" : value;
  const proposal = review?.proposal;
  const streaming = !!review && !review.accept;
  const proposedCsv = isCsv(review?.newName ?? name);
  const differentFormat = proposedCsv !== csv;
  const preview = useMemo(() => {
    if (proposal === undefined) return;
    if (!proposedCsv) return richSource(proposal);
    if (source || differentFormat) return;
    const table = csvTable(proposal);
    if (!table.error) return { content: csvDocument(table) };
  }, [proposal, proposedCsv, source, differentFormat]);
  const metadataChanged =
    preview && "metadata" in preview &&
    preview.metadata !== richSource(original).metadata;
  const mirror = !!review && (diff || source || differentFormat || !preview);
  useEditorPreview(
    editor,
    source || differentFormat ? undefined : preview?.content,
    streaming && !mirror,
  );
  const focus = actions?.focus ?? "";
  const writing = markdown && !source && !review ? editor : null;
  useWritingFocus(writing, focus);
  const photoTools = usePhotoFrames(photoKey ?? notes?.document);
  const [find, setFind] = useState(findRequest);
  const [inspector, setInspector] = useState<SidebarTab | "icon">();
  const tab = compact && markdown && !review && inspector !== "icon" ? inspector : undefined;
  const sidebarButton = useRef<HTMLButtonElement>(null);
  const edge = useRef<Touch | null>(null);
  const minimum = compact ? 1 : MIN_OUTLINE_ITEMS;
  const metadataOpen = inspector === "metadata" && !review;
  const showMetadataButton =
    !compact && markdown && splitMarkdownFrontmatter(value).body !== value;
  const canToggleOutline = (compact ? markdown : !!contents) && !zen && !(writing && focus);
  const visible = compact ? tab === "outline" :
    !zen && !metadataOpen && !review &&
    (outlinePreference?.visible ?? localOutline);
  function toggleOutline() {
    if (compact) return setInspector(visible ? undefined : "outline");
    if (metadataOpen) setInspector(undefined);
    setVisible(!visible);
  }
  const metadataButton = useRef<HTMLButtonElement>(null);
  const fileActionsButton = useRef<HTMLButtonElement>(null);
  function closeMetadata() {
    if (compact) outline?.closest<HTMLDialogElement>("dialog[open]")?.close();
    setInspector(undefined);
    (sidebarButton.current ?? metadataButton.current ?? fileActionsButton.current)?.focus({ preventScroll: true });
  }
  function applyMetadata(next: string) {
    if (markdown && !mdx) setRich(richSource(next));
    (commitCanvas.current ?? onChange)(next);
    if (compact || inspector === "icon") setInspector(undefined);
  }
  const [inTable, setInTable] = useState(false);
  const menuId = useId();
  const sourceTop = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    if (!source) sourceTop.current = undefined;
    if (!source && !view && (!position || csv)) return;
    const panel = source
      ? sourceMargin
        ? area?.parentElement
        : area
      : csv
        ? prose
        : editor?.view.dom.closest<HTMLElement>(".md-prose");
    if (!panel) return;
    const mobilePage = compact && !source ? page.current : null;
    // Source hands scrolling to the page while margin notes are visible.
    const bookmark = (source && !mdx) || csv ? undefined : position;
    const offset = source ? "sourceTop" : "top";
    const saved = view?.current[offset] ?? bookmark?.top;
    let top = sourceTop.current ?? (!jump && !findRequest ? saved : 0) ?? 0;
    if (top > 0) panel.scrollTop = top;
    let turn = top;
    let timer: number | undefined;
    const flush = () => {
      if (timer === undefined) return;
      window.clearTimeout(timer);
      timer = undefined;
      bookmark?.save(top);
    };
    const moved = () => {
      if (
        panel.closest("[hidden], [data-proposal]") ||
        panel.querySelector("[data-table-focus]")
      )
        return;
      top = Math.max(0, Math.round(panel.scrollTop));
      if (mobilePage) {
        // Measure from the last direction change, ignoring iOS rubber-banding.
        const end = Math.max(0, panel.scrollHeight - panel.clientHeight);
        const y = Math.min(top, end);
        const reading = mobilePage.hasAttribute("data-reading");
        turn = reading ? Math.min(end, Math.max(turn, y)) : Math.min(turn, y);
        const threshold = 24;
        if (
          reading
            ? y <= threshold || turn - y >= threshold
            : y > 72 && y - turn >= threshold
        ) {
          mobilePage.toggleAttribute("data-reading", !reading);
          turn = y;
        }
      }
      if (source) sourceTop.current = top;
      if (view) view.current[offset] = top;
      if (!bookmark) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(flush, 300);
    };
    panel.addEventListener("scroll", moved);
    document.addEventListener("visibilitychange", flush);
    return () => {
      mobilePage?.removeAttribute("data-reading");
      panel.removeEventListener("scroll", moved);
      document.removeEventListener("visibilitychange", flush);
      flush();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- never reapply the position while reading.
  }, [
    position?.key,
    editor,
    area,
    prose,
    csv,
    mdx,
    source,
    sourceMargin,
    compact,
    view,
  ]);
  useEffect(() => {
    if (findRequest) {
      if (canvas) setSource(true);
      setFind(findRequest);
    }
  }, [findRequest]);
  function jumpToSource(offset: number) {
    if (!area) return;
    area.focus({ preventScroll: true });
    area.setSelectionRange(offset, offset);
    const line = area.value.slice(0, offset).split("\n").length - 1;
    const scroller = sourceMargin ? area.parentElement! : area;
    scroller.scrollTop = line * parseFloat(getComputedStyle(area).lineHeight);
  }
  useEffect(() => {
    if (!jump) return;
    const frame = requestAnimationFrame(() => {
      if (source && area) {
        const headings = markdownHeadings(area.value);
        const anchors = headingAnchors(headings.map((h) => h.text));
        const heading = headings[anchors.indexOf(headingSlug(jump.anchor))];
        if (!jump.anchor || heading) jumpToSource(heading?.offset ?? 0);
        return;
      }
      const headings = page.current?.querySelectorAll<HTMLElement>(
        ".tiptap :is(h1,h2,h3,h4,h5,h6)",
      );
      if (!jump.anchor) {
        page.current?.querySelector(".md-prose")?.scrollTo(0, 0);
        return;
      }
      const anchors = headingAnchors(
        Array.from(headings ?? [], (heading) => heading.textContent ?? ""),
      );
      headings?.[anchors.indexOf(headingSlug(jump.anchor))]?.scrollIntoView({
        block: "start",
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [jump]);
  function toggleSource() {
    if (source) {
      if (csv) {
        const next = csvTable(value);
        setGrid(next);
        if (next.error) return;
      } else if (canvas) {
        if (!board) return;
        setFind(undefined);
      } else setRich(richSource(value));
    }
    if (view) view.current.source = !source;
    setSource(!source);
  }
  function toggleStickies() {
    notes?.show(notes.scope ? undefined : "Document");
  }
  function toggleWorkspaceStickies() {
    notes?.show(notes.scope === "Workspace" ? "Document" : "Workspace");
  }
  const [exporting, setExporting] = useState(false);
  async function exportPdf() {
    const content = prose ?? area;
    if (!content || review || exporting) return;
    setExporting(true);
    try {
      if (prose) await prepareFileImages(prose);
      await document.fonts?.ready;
      if (!content.isConnected || content.closest("[hidden]")) return;
      if (actions?.exportPdf) await actions.exportPdf();
      else {
        const previous = document.title;
        document.title = name.replace(/\.(md|markdown|mdx|csv|canvas)$/i, "");
        try {
          await window.print();
        } finally {
          document.title = previous;
        }
      }
    } catch (error) {
      window.alert(`Couldn’t export PDF. ${String(error)}`);
    } finally {
      setExporting(false);
    }
  }
  const canExport = !canvas || source;
  const workspaceSticky = notes?.scope === "Workspace" && notes.workspace;
  const stickyLabel = workspaceSticky ? "Add workspace sticky" : "Add sticky";
  useMenuCommands({
    "export-pdf": canExport && !review && !exporting && exportPdf,
    "save-copy": !review && actions?.saveCopy,
    source: !mdx && [source ? "Return to Editor" : "Show Source", toggleSource],
    outline: canToggleOutline && [
      visible ? "Hide Outline" : "Show Outline",
      toggleOutline,
    ],
    focus: writing &&
      actions?.toggleFocus && [
        focus ? "Exit Writing Focus" : "Enter Writing Focus",
        actions.toggleFocus,
      ],
    metadata: markdown && (() => setInspector("metadata")),
    "page-icon": canChangeIcon && (() => setInspector("icon")),
    sticky: notes && [
      workspaceSticky ? "Add Workspace Sticky" : "Add Sticky",
      () => addSticky.current?.(),
    ],
    stickies: notes && [
      notes.scope ? "Hide Stickies" : "Show Stickies",
      toggleStickies,
    ],
    "workspace-stickies": !!notes?.workspace && [
      notes.scope === "Workspace" ? "Document Stickies" : "Workspace Stickies",
      toggleWorkspaceStickies,
    ],
  });
  const menuSearch = compact || actions?.narrow;
  const sections = ["File", "Edit", "View"] as const;
  const [section, setSection] = useState<(typeof sections)[number] | "Quick">(
    "File",
  );
  const group = (name: typeof section, items: ReactNode) =>
    compact ? <div hidden={section !== name}>{items}</div> : items;
  const outlineButton = canToggleOutline && (
    <button
      aria-label={visible ? "Hide outline" : "Show outline"}
      aria-expanded={visible}
      aria-controls={outlineId}
      title="Toggle outline (⇧⌘L)"
      aria-keyshortcuts="Shift+Meta+L"
      onClick={toggleOutline}
    >
      <ListTree />
      {compact && (visible ? "Hide outline" : "Show outline")}
    </button>
  );
  const pinButton = actions?.pin && (
    <button onClick={actions.pin}>
      {actions.pinned ? <PinOff /> : <Pin />}
      {actions.pinned ? "Unpin" : "Pin document"}
    </button>
  );
  const findButton = (
    <button
      aria-label="Find in document"
      title="Find in document (⌘F)"
      aria-keyshortcuts="Meta+F"
      aria-expanded={!!find}
      onClick={() => {
        if (canvas) setSource(true);
        setFind(find ? undefined : {});
      }}
    >
      <Search />
      {menuSearch && <span>{compact && section === "File" ? "Find" : "Find in document"}</span>}
    </button>
  );
  function navigateHeading(anchor: string) {
    if (compact) setInspector(undefined);
    onHeading?.(anchor);
  }
  const headings = (
    <div id={outlineId} ref={setOutline} hidden={!visible} className="md-outline">
      {source && markdown && (
        <SourceOutline
          value={value}
          minimum={minimum}
          register={setContents}
          jump={(offset, anchor) => {
            // Release modal focus before moving the source caret.
            if (compact) outline?.closest("dialog")?.close();
            jumpToSource(offset);
            navigateHeading(anchor);
          }}
        />
      )}
    </div>
  );
  const metadata = (
    <Metadata value={value} compact={compact} close={closeMetadata} apply={applyMetadata} />
  );
  return (
    <FileImageTools.Provider value={review ? undefined : photoTools}>
      <section
        className="md-page"
        ref={page}
        aria-label={name}
        data-zen={zen || undefined}
        data-table-tools=""
        onTouchStart={compact ? (event) => {
          const touch = event.touches[0];
          edge.current = event.touches.length === 1 && markdown && !zen && !find && !review &&
            !inspector && (window.visualViewport?.scale ?? 1) === 1 &&
            event.currentTarget.getBoundingClientRect().right - touch.clientX <= 32 &&
            !(event.target as Element).closest("button, dialog, [popover], input, pre, .tableWrapper, .file-embed, [data-table-focus]") &&
            window.getSelection()?.isCollapsed !== false ? touch : null;
        } : undefined}
        onTouchCancel={compact ? () => { edge.current = null; } : undefined}
        onTouchEnd={compact ? (event) => {
          const start = edge.current;
          edge.current = null;
          if (start && horizontalSwipe(event, start, -1)) setInspector("outline");
        } : undefined}
        onContextMenu={(event) => {
          if (
            compact || review || !notes || notes.browser || !isTauri() ||
            event.defaultPrevented
          ) return;
          const target = event.target as Element;
          if (
            !event.currentTarget.contains(target) ||
            target.closest(
              'button, input, select, a, img, nav, [popover], dialog, [role="dialog"], .note-margin, .md-find, .md-docs, .md-outline',
            )
          ) return;
          event.preventDefault();
          void invoke("document_context_menu", {
            editing: !!target.closest('textarea, [contenteditable="true"]'),
          }).catch((error) => notes.fail(String(error)));
        }}
      >
        <header data-tauri-drag-region>
          {!compact && (source || canvas) && pageIcon && canChangeIcon && (
            <button
              aria-label="Change page icon"
              aria-haspopup="dialog"
              onClick={() => setInspector("icon")}
            >
              <PageIcon icon={pageIcon} />
            </button>
          )}
          {typeof breadcrumbs === "function"
            ? !find && !review && breadcrumbs(menuId, compact && markdown && (
              <button
                ref={sidebarButton}
                className="md-bubble"
                data-glass="sidebar.right"
                aria-label="Document sidebar"
                aria-haspopup="dialog"
                aria-expanded={!!tab}
                onClick={() => setInspector("outline")}
              >
                <PanelRight />
              </button>
            ))
            : (breadcrumbs ?? (
                <strong title={name} data-tauri-drag-region>
                  {name}
                </strong>
              ))}
          {find && !review && (
            <FindBar
              request={find}
              compact={compact}
              editor={source ? null : editor}
              field={source ? area : null}
              value={value}
              close={() => setFind(undefined)}
            />
          )}
          <div className="md-actions" hidden={(compact && !!find) || !!review}>
            {publishAction}
            {!menuSearch && findButton}
            {!menuSearch && searchAction}
            {!compact && writing && focus && (
              <button onClick={actions?.exitFocus}>Exit focus</button>
            )}
            {showMetadataButton && (
              <button
                ref={metadataButton}
                className="md-metadata-toggle"
                aria-label="Metadata"
                title="Metadata"
                aria-expanded={metadataOpen}
                onClick={() =>
                  setInspector(metadataOpen ? undefined : "metadata")
                }
              >
                <FileSliders />
              </button>
            )}
            {!compact && outlineButton}
            {!compact && source && !mdx && (
              <button title="Return to editor" onClick={toggleSource}>
                Editor
              </button>
            )}
            {saveActions}
            {typeof breadcrumbs !== "function" && (
              <button
                ref={fileActionsButton}
                popoverTarget={menuId}
                title="File actions"
                aria-label="File actions"
              >
                <Ellipsis />
              </button>
            )}
            <div
              id={menuId}
              popover="auto"
              aria-label="File actions menu"
              onBeforeToggle={(event) => {
                if (event.newState !== "open") {
                  if (section === "Quick") setSection("File");
                  return;
                }
                if (compact) {
                  const menu = event.currentTarget;
                  const anchor = menu.closest("header")
                    ?.querySelector(".md-mobile-bar [popovertarget]")
                    ?.getBoundingClientRect();
                  if (anchor) {
                    menu.style.setProperty("--anchor-bottom", `${anchor.bottom + 8}px`);
                    menu.style.setProperty("--anchor-right", `${anchor.right}px`);
                  }
                  setSection(quickActions && !source && !zen ? "Quick" : "File");
                  menu.scrollTop = 0;
                }
                setInTable(!!editor?.isActive("table"));
              }}
              onClick={(event) => event.currentTarget.hidePopover?.()}
            >
              {section === "Quick" ? (
                <div className="md-quick-actions">
                  {quickActions}
                  <button
                    onClick={(event) => {
                      event.stopPropagation();
                      setSection("File");
                      event.currentTarget.closest("[popover]")!.scrollTop = 0;
                    }}
                  >
                    <Ellipsis /> More actions…
                  </button>
                </div>
              ) : compact && (
                <div
                  className="md-menu-sections"
                  role="group"
                  aria-label="Document actions"
                  onClick={(event) => event.stopPropagation()}
                >
                  {sections.map((name) => (
                    <button
                      key={name}
                      aria-pressed={section === name}
                      onClick={(event) => {
                        setSection(name);
                        event.currentTarget.closest("[popover]")!.scrollTop = 0;
                      }}
                    >
                      {name}
                    </button>
                  ))}
                </div>
              )}
              {group(
                "View",
                <>
                  {compact && outlineButton}
                  {!review && (
                    <button
                      aria-keyshortcuts="Shift+Escape"
                      onClick={toggleZen}
                    >
                      {zen ? <Minimize2 /> : <Maximize2 />}
                      <span>{zen ? "Exit zen mode" : "Enter zen mode"}</span>
                      <kbd aria-hidden="true">⇧Esc</kbd>
                    </button>
                  )}
                  {compact && searchAction}
                </>,
              )}
              {group(
                "Edit",
                <>
                  {compact && source && !mdx && (
                    <button onClick={toggleSource}>
                      <CodeXml /> Editor
                    </button>
                  )}
                  {menuSearch && (
                    <>
                      {(!compact || section === "Edit") && findButton}
                      {!compact && searchAction}
                      <hr />
                    </>
                  )}
                  {!source && (
                    <button onClick={toggleSource}>
                      <CodeXml />
                      Source
                    </button>
                  )}
                  {compact && writing && focus && (
                    <button onClick={actions?.exitFocus}>Exit focus</button>
                  )}
                  {canChangeIcon && (
                    <button
                      aria-haspopup="dialog"
                      onClick={() => setInspector("icon")}
                    >
                      <Smile /> Page icon…
                    </button>
                  )}
                  {markdown && (
                    <button onClick={() => setInspector("metadata")}>
                      <FileSliders />
                      Metadata…
                    </button>
                  )}
                  {!source && !csv && editor && (
                    <button
                      disabled={inTable}
                      onClick={() => insertTable(editor)}
                    >
                      <Table2 /> Insert table
                    </button>
                  )}
                  {writing && notes && (
                    <SelectionFiles editor={writing} tools={notes} />
                  )}
                  {actions?.edit}
                </>,
              )}
              {group(
                "File",
                <>
                  {actions && (
                    <>
                      {compact && (
                        <div className="md-note-shortcuts">
                          {pinButton}
                          {section === "File" && findButton}
                          {actions.recent && (
                            <button onClick={actions.recent}>
                              <History /> Recent notes
                            </button>
                          )}
                        </div>
                      )}
                      {!compact && (!source || !csv) && <hr />}
                      {actions.save}
                      {actions.newCsv && (
                        <button onClick={actions.newCsv}>
                          <Table2 /> New CSV
                        </button>
                      )}
                      {actions.newCanvas && (
                        <button onClick={actions.newCanvas}>
                          <Whiteboard /> New canvas
                        </button>
                      )}
                      <button
                        aria-keyshortcuts={
                          actions.saveAsDefault
                            ? "Meta+S Shift+Meta+S"
                            : "Shift+Meta+S"
                        }
                        onClick={actions.saveAs}
                      >
                        <Save />
                        Save as…
                      </button>
                      {actions.saveCopy && (
                        <button onClick={actions.saveCopy}>
                          <Copy /> Save a copy…
                        </button>
                      )}
                      {canExport && <button disabled={exporting} onClick={exportPdf}>
                        <FileDown /> Export to PDF…
                      </button>}
                      {!compact && pinButton}
                      {actions.reload && (
                        <button onClick={actions.reload}>
                          <RotateCw />
                          {actions.reloadLabel ?? "Reload from disk…"}
                        </button>
                      )}
                    </>
                  )}
                  {notes && (
                    <>
                      <hr />
                      <button
                        aria-label={stickyLabel}
                        onClick={() => addSticky.current?.()}
                      >
                        <StickyNote />
                        <span>{stickyLabel}</span>
                      </button>
                      <button onClick={toggleStickies}>
                        {notes.scope ? <EyeOff /> : <Eye />}
                        {notes.scope ? "Hide stickies" : "Show stickies"}
                      </button>
                      {notes.workspace && (
                        <button onClick={toggleWorkspaceStickies}>
                          {notes.scope === "Workspace" ? (
                            <StickyNote />
                          ) : (
                            <Folder />
                          )}
                          {notes.scope === "Workspace"
                            ? "Document stickies"
                            : "Workspace stickies"}
                        </button>
                      )}
                    </>
                  )}
                  {fileActions && <hr />}
                  {fileActions}
                  {actions?.extra}
                </>,
              )}
              {actions && section !== "Quick" && (
                <div className="md-menu-footer">
                  <hr />
                  <button
                    aria-label="Settings"
                    title="Settings (⌘,)"
                    aria-keyshortcuts="Meta+,"
                    onClick={actions.settings}
                  >
                    <Settings2 />
                    <span>Settings…</span>
                    {!compact && <kbd aria-hidden="true">⌘,</kbd>}
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>
        {notice}
        {invalidCanvas && (
          <div role="status" className="md-csv-warning">
            Can’t display this JSON Canvas. Check the JSON, card fields and connections in Source.
          </div>
        )}
        {!review && grid?.error && (
          <div role="status" className="md-csv-warning">
            {grid.error}. Editing the complete file in Source.
          </div>
        )}
        <div
          className="md-body"
          data-writing-focus={(writing && focus) || undefined}
          data-source={source ? value.replace(/\r\n?/g, "\n") : undefined}
          data-margin-source={sourceMargin || undefined}
          data-proposal={
            review ? (streaming ? "streaming" : "ready") : undefined
          }
          role={review ? "group" : undefined}
          aria-label={review ? "Assistant proposal" : undefined}
          aria-busy={review ? streaming : undefined}
        >
          {mirror && review && (
            <div
              className="md-prose editor-document-scroll"
              tabIndex={0}
              onClickCapture={(event) => {
                if ((event.target as Element).closest("a")) event.preventDefault();
              }}
            >
              {diff || !differentFormat ? (
                <ProposalSource
                  original={original}
                  proposal={review.proposal}
                  streaming={streaming}
                  diff={diff}
                />
              ) : preview && "metadata" in preview ? (
                <RichEditor
                  content={preview.content}
                  editable={false}
                  preserveSource
                  codeBlock={scripts}
                  placeholder=""
                  ariaLabel={review.newName}
                />
              ) : (
                <CsvPreview text={review.proposal} />
              )}
            </div>
          )}
          {source ? (
            <textarea
              ref={setArea}
              hidden={mirror}
              readOnly={!!review}
              autoFocus
              aria-label={
                canvas ? "Canvas source" : csv ? "CSV source" : mdx ? "MDX source" : "Markdown source"
              }
              spellCheck={false}
              autoCorrect="off"
              autoCapitalize="off"
              value={value.replace(/\r\n?/g, "\n")}
              onChange={(event) =>
                onChange(sourceEdit(value, event.currentTarget.value))
              }
            />
          ) : board ? (
            <Suspense fallback={<span role="status">Loading canvas…</span>}>
              <CanvasEditor
                key={noteRevision}
                commitRef={commitCanvas}
                theme={canvasTheme}
                codeBlock={scripts}
                board={board}
                value={value}
                onChange={onChange}
                onLink={onLink}
              />
            </Suspense>
          ) : grid ? (
            <div
              ref={setProse}
              hidden={mirror}
              tabIndex={review ? 0 : undefined}
              className="md-prose editor-document-scroll md-csv"
            >
              <CsvEditor
                table={grid}
                autoFocus={newCsv}
                register={setEditor}
                onChange={onChange}
              />
            </div>
          ) : (
            <div
              ref={setProse}
              hidden={mirror}
              tabIndex={review ? 0 : undefined}
              className="md-prose editor-document-scroll"
              onKeyDownCapture={(event) => {
                if (
                  event.key === "Enter" &&
                  (event.target as Element).matches("a[data-md-target]")
                ) {
                  event.preventDefault();
                  event.stopPropagation();
                  (event.target as HTMLElement).click();
                }
              }}
              onClickCapture={(event) => {
                if (
                  (event.target as Element).closest(
                    ".file-image button, .file-media :is(button, textarea, video)",
                  )
                ) return;
                const link = (event.target as Element).closest("a");
                const href =
                  link?.dataset.mdTarget ?? link?.getAttribute("href");
                if (href == null) return;
                event.preventDefault();
                event.stopPropagation();
                if (review) return;
                const raw = link?.dataset.mdRef;
                if (raw?.startsWith("[^")) {
                  const target = raw.endsWith(":")
                    ? raw.slice(0, -1)
                    : `${raw}:`;
                  Array.from(
                    event.currentTarget.querySelectorAll<HTMLAnchorElement>(
                      "a[data-md-ref]",
                    ),
                  )
                    .find((item) => item.dataset.mdRef === target)
                    ?.scrollIntoView({ block: "center" });
                  return;
                }
                if (raw?.startsWith("[[")) onLink?.(href, raw);
                else onLink?.(href);
              }}
            >
              {pageIcon && !review?.newName && (
                <button
                  disabled={!!review}
                  className="md-heading-icon"
                  aria-label="Change page icon"
                  title="Change page icon"
                  aria-haspopup="dialog"
                  onClick={() => setInspector("icon")}
                >
                  <PageIcon icon={pageIcon} />
                </button>
              )}
              <OutlineSlot.Provider
                value={{
                  container: outline,
                  register: setContents,
                  visible,
                  minimum,
                  onNavigate: navigateHeading,
                }}
              >
                <RichEditor
                  ariaLabel="Document text"
                  sortTasks={compact}
                  autoFocus={!compact && rich.content === ""}
                  content={rich.content}
                  sourceRevision={noteRevision}
                  preserveSource
                  codeBlock={scripts}
                  renderToolbar={(instance) => (
                    <Formatting
                      editor={instance}
                      register={setEditor}
                      mobile={compact ? {
                        target: review || find || zen || inspector ? null : prose?.parentElement,
                        markdown: value,
                      } : undefined}
                      authors={authors}
                      sticky={
                        onSticky
                          ? () => {
                              const { from, to } = instance.state.selection;
                              onSticky(
                                instance.state.doc.textBetween(from, to, "\n"),
                              );
                            }
                          : notes && (() => addSticky.current?.(true))
                      }
                    />
                  )}
                  onChange={(text) => onChange(rich.encode(text))}
                />
              </OutlineSlot.Provider>
            </div>
          )}
          {capture && editor && !source && !review && !find && !zen &&
            capture(() => editor.chain().focus().toggleTaskList().run())}
          {!compact && !zen && navigation}
          {!compact && !review && !metadataOpen && !visible && canToggleOutline && (
            <button
              className="md-outline-restore"
              aria-label="Expand page outline"
              aria-controls={outlineId}
              aria-expanded={false}
              title="Expand page outline"
              onClick={() => setVisible(true)}
            >
              <ListTree />
            </button>
          )}
          {!compact && headings}
          {notes && !review && (
            <Stickies
              ref={addSticky}
              tools={notes}
              page={
                source
                  ? ((sourceMargin ? area?.parentElement : area) ?? null)
                  : prose
              }
              editor={writing}
            />
          )}
        </div>
      </section>
      {review && (
        <aside
          className="md-settings md-inspector md-island md-proposal"
          aria-label="Assistant edits"
        >
          <header>
            <h2>
              {review.accept ? (
                <FilePenLine aria-hidden="true" />
              ) : (
                <LoaderCircle aria-hidden="true" />
              )}
              <span role="status">
                {review.accept
                  ? `${review.changes} ${review.changes === 1 ? "edit" : "edits"} to review`
                  : "Assistant is writing…"}
              </span>
            </h2>
            <button onClick={() => setDiff(!diff)}>
              {diff ? "Preview" : "Changes"}
            </button>
          </header>
          {review.newName && <p>New file: {review.newName}</p>}
          {metadataChanged && <p>Metadata changed</p>}
          <footer>
            <button onClick={review.discard}>
              {review.accept ? "Discard" : "Stop preview"}
            </button>
            {review.accept && (
              <button onClick={review.accept}>Accept</button>
            )}
          </footer>
        </aside>
      )}
      {!compact && metadataOpen && metadata}
      {tab && (
        <MobileSidebar tab={tab} select={setInspector} close={closeMetadata}>
          {headings}
          {visible && !contents && <p>Add headings to see them here.</p>}
          <div hidden={tab !== "metadata"} className="md-settings md-inspector md-island md-metadata">
            {metadata}
          </div>
          {tab === "book" && (navigation || <p>Open a page in a folder with at least four Markdown pages to browse its chapters.</p>)}
        </MobileSidebar>
      )}
      {inspector === "icon" && canChangeIcon && (
        <PageIconDialog
          value={value}
          board={board}
          icon={pageIcon}
          close={() => setInspector(undefined)}
          apply={applyMetadata}
        />
      )}
    </FileImageTools.Provider>
  );
}
