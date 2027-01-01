import { Node as Extension, InputRule, nodePasteRule } from "@tiptap/core";
import { fileMarkdownToHtml } from "./editor-markdown";
import { mediaEmbed, videoType } from "./media-embed";
import { closeHistory } from "@tiptap/pm/history";
import { Selection } from "@tiptap/pm/state";
import { Play, Trash2 } from "lucide-react";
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

function localFile(src: string) {
  return !!src && !/^(?:[a-z][\w+.-]*:|[\\/])/i.test(src);
}

function localVideo(src: string) {
  return localFile(src) && !!videoType(src.split(/[?#]/)[0]!);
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
  const local = localFile(src);
  const video = localVideo(src);
  const [requested, setRequested] = useState(false);
  useEffect(() => {
    if (!local || !load || (video && !requested)) return;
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
    if (!video)
      localImages.set(element, () => {
        printing = true;
        return start();
      });
    if (!video && typeof IntersectionObserver !== "undefined") {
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
  }, [src, local, load, video, requested]);
  const label = alt || (embedded ? "Image" : src.split("/").pop()) || "Image";
  const reason =
    error ||
    (local && !load
      ? `Add this document’s folder as a location to see local ${video ? "videos" : "images"}.`
      : undefined);
  if (video)
    return (
      <span ref={slot} className="file-video">
        {reason ? (
          <span role="status">{reason}</span>
        ) : url ? (
          <video
            controls
            playsInline
            src={url}
            aria-label={label}
            onError={() =>
              setError("Video unavailable or unsupported by this device.")
            }
          />
        ) : (
          <button
            type="button"
            disabled={requested}
            onClick={() => setRequested(true)}
          >
            <Play /> {requested ? "Loading video…" : "Load local video"}
          </button>
        )}
        <span>{label}</span>
      </span>
    );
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

function MediaPreview({
  provider,
  src,
  href,
  title,
  width,
  height,
  link,
}: NonNullable<ReturnType<typeof mediaEmbed>>) {
  const [loaded, setLoaded] = useState(provider === "YouTube");
  const video = ["YouTube", "Vimeo", "Loom"].includes(provider);
  const audio = provider === "Spotify" || provider === "SoundCloud";
  const code = provider === "CodePen" || provider === "CodeSandbox";
  return (
    <span className="file-video">
      {loaded ? (
        <iframe
          src={src}
          title={title}
          width={width}
          height={height}
          style={
            video
              ? { aspectRatio: `${width} / ${height}`, minHeight: 200 }
              : { height }
          }
          loading="lazy"
          referrerPolicy="strict-origin-when-cross-origin"
          sandbox="allow-scripts allow-same-origin allow-presentation"
          allow={
            video
              ? "encrypted-media; picture-in-picture"
              : audio
                ? "encrypted-media"
                : undefined
          }
          allowFullScreen={video || provider === "Figma"}
        />
      ) : (
        <button type="button" onClick={() => setLoaded(true)}>
          {video || audio ? <Play /> : null}
          {video
            ? `Load video from ${provider}`
            : `Load ${provider}${code ? " (runs code)" : ""}`}
        </button>
      )}
      <a href={link ?? href}>
        {link ?? `${title} · ${video ? "Watch" : "Open"} on ${provider}`}
      </a>
    </span>
  );
}

const tags = new Set(
  "a abbr article b blockquote br caption center code dd del details div dl dt em figcaption figure h1 h2 h3 h4 h5 h6 hr i img ins kbd li mark ol p picture pre s section small span strike strong sub summary sup table tbody td tfoot th thead time tr u ul".split(
    " ",
  ),
);

function preview(html: string, raw: string) {
  const media = mediaEmbed(raw);
  if (media)
    return {
      content: <MediaPreview key={raw} {...media} />,
      label: media.provider,
      width: media.width,
    };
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
          key={`${key}:${attr("src")}`}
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
  const first = template.content.firstElementChild;
  const src =
    first?.matches("img:only-child") && first.getAttribute("src")?.trim();
  return {
    content: children.some(Boolean) ? children : raw,
    label: src && localVideo(src) ? "Local video" : undefined,
    width: undefined,
  };
}

function Preview({ node, editor, getPos, updateAttributes }: NodeViewProps) {
  const { raw, html } = node.attrs;
  const { content, label, width } = useMemo(
    () => preview(html, raw),
    [html, raw],
  );
  const [original, setOriginal] = useState<typeof node.attrs>();
  const editing = !!original;
  function remove() {
    const pos = getPos();
    if (!editor.isEditable || pos === undefined) return;
    const $pos = editor.state.doc.resolve(pos);
    // Don't leave an empty paragraph after removing a standalone Markdown video.
    const whole =
      $pos.depth === 1 &&
      $pos.parent.type.name === "paragraph" &&
      $pos.parent.childCount === 1;
    const from = whole ? $pos.before() : pos;
    const to = whole ? $pos.after() : pos + node.nodeSize;
    const tr = closeHistory(editor.state.tr).delete(from, to);
    editor.view.dispatch(tr.setSelection(Selection.near(tr.doc.resolve(from))));
    editor.view.focus();
  }
  function cancel() {
    if (original && editor.isEditable && raw !== original.raw)
      updateAttributes(original);
    setOriginal(undefined);
  }
  return (
    <NodeViewWrapper
      as={node.isInline ? "span" : "div"}
      className="file-embed"
      contentEditable={false}
    >
      {label || editing ? (
        <span
          className="file-media"
          data-code={editing || undefined}
          style={{ maxWidth: editing ? undefined : width }}
        >
          <span className="file-media-bar">
            {editing && <span>{label ?? "Embed"}</span>}
            {editing && raw !== original.raw && (
              <button type="button" onClick={cancel}>
                Revert
              </button>
            )}
            <button
              type="button"
              disabled={editing && !label}
              onClick={() => setOriginal(editing ? undefined : node.attrs)}
            >
              {editing ? "Show preview" : "Show code"}
            </button>
            {editor.isEditable && (
              <button
                type="button"
                aria-label="Remove embed"
                title="Remove embed"
                onClick={remove}
              >
                <Trash2 aria-hidden="true" />
              </button>
            )}
          </span>
          {editing ? (
            <>
              <textarea
                aria-label="Embed code"
                aria-invalid={!label}
                data-sensitive=""
                autoFocus
                rows={raw.trimStart().startsWith("<") ? 6 : 2}
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
                readOnly={!editor.isEditable}
                value={raw}
                onChange={(event) => {
                  if (!editor.isEditable) return;
                  const text = event.currentTarget.value;
                  // Keep saves and undo in the document, even mid-edit. Only the
                  // validated preview can mount a player, never this source text.
                  if (text === original.raw) return updateAttributes(original);
                  const attrs = text.startsWith("![") && imageAttrs(text);
                  updateAttributes(attrs || { raw: text, html: text });
                }}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing) return;
                  if (event.key === "Escape") cancel();
                  else if (
                    event.key === "Enter" &&
                    (event.metaKey || event.ctrlKey) &&
                    label
                  )
                    setOriginal(undefined);
                  else return;
                  event.preventDefault();
                  event.stopPropagation();
                }}
              />
              {!label && (
                <span role="status">
                  No preview. Enter a supported URL, iframe or local video.
                </span>
              )}
            </>
          ) : (
            content
          )}
        </span>
      ) : (
        content
      )}
    </NodeViewWrapper>
  );
}

// Use the file renderer for completed image tokens, including wiki embeds.
const image =
  /(?<![\\`])(?:!\[[^\]\n]*\]\([^()\n]+\)|!\[\[[^\]\n]+\]\]|<img\s+[^>\n]+>)(?!`)/i;
export function imageAttrs(raw: string) {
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
        !!event.target.closest("button,summary,a,video,textarea"),
    }),
});
export const FileHtmlBlock = FileEmbed.extend({
  name: "fileHtmlBlock",
  inline: false,
  group: "block",
});
