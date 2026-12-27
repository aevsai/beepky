import { Node as Extension, InputRule, nodePasteRule } from "@tiptap/core";
import { fileMarkdownToHtml } from "./editor-markdown";
import { flushSync } from "react-dom";
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

// The host owns folder permissions. A Save As can change the resolver without
// replacing the editor (and losing selection, undo or an unsaved draft).
export const FileImageLoader = createContext<
  ((src: string) => Promise<Blob>) | undefined
>(undefined);
export const FileImageTools = createContext<
  ((src: string, alt: string) => ReactNode) | undefined
>(undefined);

// Printing needs offscreen local images too. Never opt into remote downloads.
const localImages = new WeakMap<Element, () => Promise<void>>();
export async function prepareFileImages(page: HTMLElement) {
  for (const slot of page.querySelectorAll(".file-image")) {
    if (!page.isConnected) return;
    await localImages.get(slot)?.();
  }
  await Promise.allSettled(
    Array.from(page.querySelectorAll("img"), (img) => img.decode?.()),
  );
}

function ImagePreview({
  src,
  alt,
  title,
  width,
  height,
}: {
  src: string;
  alt: string;
  title?: string;
  width?: number;
  height?: number;
}) {
  const load = useContext(FileImageLoader);
  const tools = useContext(FileImageTools);
  const slot = useRef<HTMLSpanElement>(null);
  const [url, setUrl] = useState<string>();
  const [error, setError] = useState<string>();
  const remote =
    /^https:\/\//i.test(src) && URL.canParse(src) ? new URL(src) : null;
  const embedded = /^data:image\/(?:png|jpeg|gif|webp|avif|svg\+xml)[;,]/i.test(
    src,
  );
  const local = !!src && !/^(?:[a-z][\w+.-]*:|[\\/])/i.test(src);
  useEffect(() => {
    if (!local || !load) return;
    const element = slot.current!;
    let active = true;
    let printing = false;
    let pending: Promise<void> | undefined;
    let objectUrl: string | undefined;
    setUrl(undefined);
    setError(undefined);
    const read = async () => {
      try {
        const blob = await load(src);
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        if (printing) flushSync(() => setUrl(objectUrl));
        else setUrl(objectUrl);
      } catch (cause) {
        if (active) setError(String(cause));
      }
    };
    let observer: IntersectionObserver | undefined;
    const start = () => {
      observer?.disconnect();
      return (pending ??= read());
    };
    localImages.set(element, () => {
      printing = true;
      return start();
    });
    if (typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) void start();
        },
        { rootMargin: "400px" },
      );
      observer.observe(element);
    } else void start();
    return () => {
      active = false;
      localImages.delete(element);
      observer?.disconnect();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [src, local, load]);
  const label = alt || (embedded ? "Image" : src.split("/").pop()) || "Image";
  const reason =
    error ||
    (local && !load
      ? "Add this document’s folder as a location to see local images."
      : undefined);
  return (
    <span ref={slot} className="file-image" data-alt={label}>
      {reason ? (
        <span title={reason}>
          {label} · {reason}
        </span>
      ) : url || embedded ? (
        <>
          <img
            src={embedded ? src : url}
            alt={alt}
            title={title}
            width={width}
            height={height}
            referrerPolicy="no-referrer"
            draggable={false}
            onError={() => setError("Image unavailable")}
          />
          {tools?.(src, alt)}
        </>
      ) : remote && !remote.username && !remote.password ? (
        <button
          type="button"
          title={remote.href}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            setUrl(remote.href);
          }}
        >
          Load image from {remote.host}
        </button>
      ) : (
        <span>
          {label}
          {!local && " · Image unavailable"}
        </span>
      )}
    </span>
  );
}

const tags = new Set(
  "a abbr article b blockquote br caption center code dd del details div dl dt em figcaption figure h1 h2 h3 h4 h5 h6 hr i img ins kbd li mark ol p picture pre s section small span strike strong sub summary sup table tbody td tfoot th thead time tr u ul".split(
    " ",
  ),
);

function preview(html: string, raw: string) {
  // Template contents are inert. Never adopt their nodes or spread attributes:
  // build only known elements, text, safe presentation and scoped links.
  const template = document.createElement("template");
  template.innerHTML = html;
  function render(node: Node, key: number): ReactNode {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent;
    if (node.nodeType !== Node.ELEMENT_NODE) return null;
    const element = node as Element;
    const tag = element.localName;
    if (!tags.has(tag)) return null;
    const attr = (name: string) => element.getAttribute(name) ?? "";
    const dimension = (name: string) =>
      /^\d{1,4}$/.test(attr(name)) ? Number(attr(name)) : undefined;
    const title = attr("title") || undefined;
    if (tag === "img")
      return (
        <ImagePreview
          key={key}
          src={attr("src").trim()}
          alt={attr("alt")}
          title={title}
          width={dimension("width")}
          height={dimension("height")}
        />
      );
    const align = attr("align");
    const href = attr("href");
    return createElement(
      tag,
      {
        key,
        title,
        ...(tag === "a" &&
          /^(?:#|[^:\\/?#][^:\\?#]*\.(?:md|markdown|mdx)(?:[?#]|$))/i.test(
            href,
          ) && { href }),
        ...(tag === "details" &&
          element.hasAttribute("open") && { open: true }),
        ...(/^(left|center|right)$/i.test(align) && {
          style: { textAlign: align },
        }),
        ...((tag === "td" || tag === "th") && {
          colSpan: dimension("colspan"),
          rowSpan: dimension("rowspan"),
        }),
      },
      element.hasChildNodes()
        ? Array.from(element.childNodes, render)
        : undefined,
    );
  }
  const children = Array.from(template.content.childNodes, render);
  return children.some(Boolean) ? children : raw;
}

function Preview({ node }: NodeViewProps) {
  const { raw, html } = node.attrs;
  const content = useMemo(() => preview(html, raw), [html, raw]);
  return (
    <NodeViewWrapper
      as={node.isInline ? "span" : "div"}
      className="file-embed"
      contentEditable={false}
    >
      {content}
    </NodeViewWrapper>
  );
}

// Use the file renderer for completed image tokens, including wiki embeds.
const image =
  /(?<![\\`])(?:!\[[^\]\n]*\]\([^()\n]+\)|!\[\[[^\]\n]+\]\]|<img\s+[^>\n]+>)(?!`)/i;
function imageAttrs(raw: string) {
  const template = document.createElement("template");
  template.innerHTML = fileMarkdownToHtml(raw);
  const token = template.content.querySelector<HTMLElement>("[data-md-embed]");
  return token?.dataset.mdEmbed === raw
    ? { raw, html: token.dataset.mdHtml }
    : null;
}

export const FileEmbed = Extension.create({
  name: "fileEmbed",
  inline: true,
  group: "inline",
  atom: true,
  addAttributes: () => ({
    raw: { default: "", rendered: false },
    html: { default: "", rendered: false },
  }),
  parseHTML() {
    return [
      {
        tag: `${this.name === "fileEmbed" ? "span" : "div"}[data-md-embed][data-md-html]`,
        priority: 100,
        getAttrs: (element) => ({
          raw: element.getAttribute("data-md-embed"),
          html: element.getAttribute("data-md-html"),
        }),
      },
    ];
  },
  renderText: ({ node }) => node.attrs.raw,
  // Clipboard and Turndown see the source token, never a blob URL or preview text.
  renderHTML: ({ node }) => [
    node.isInline ? "span" : "div",
    { "data-md-embed": node.attrs.raw, "data-md-html": node.attrs.html },
    node.attrs.raw,
  ],
  addInputRules() {
    if (!this.type.isInline) return [];
    return [
      new InputRule({
        find: new RegExp(`${image.source}$`, "i"),
        handler: ({ state, range, match }) => {
          const raw = match[0];
          // A prior atom contributes its full source to TipTap's text matcher, but
          // only one document position. Never replace across an existing atom.
          if (
            range.from < state.selection.$from.start() ||
            state.doc.textBetween(range.from, range.to) !== raw.slice(0, -1)
          )
            return null;
          const attrs = imageAttrs(raw);
          if (!attrs) return null;
          state.tr.replaceWith(range.from, range.to, this.type.create(attrs));
        },
      }),
    ];
  },
  addPasteRules() {
    if (!this.type.isInline) return [];
    return [
      nodePasteRule({
        type: this.type,
        find: new RegExp(image.source, "gi"),
        getAttributes: (match) => imageAttrs(match[0]) ?? false,
      }),
    ];
  },
  addNodeView: () =>
    ReactNodeViewRenderer(Preview, {
      stopEvent: ({ event }) =>
        event.target instanceof Element &&
        !!event.target.closest("button,summary,a"),
    }),
});
export const FileHtmlBlock = FileEmbed.extend({
  name: "fileHtmlBlock",
  inline: false,
  group: "block",
});
