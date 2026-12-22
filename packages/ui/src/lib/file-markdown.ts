import {
  createDocument,
  type Editor,
  getHTMLFromFragment,
  Node as Extension,
  InputRule,
  nodePasteRule,
} from "@tiptap/core";
import { Fragment, type Node, type Schema } from "@tiptap/pm/model";
import { lexer } from "marked";
import {
  editorHtmlToMarkdown,
  fileMarkdownToHtml,
  fileMarkdownBlocks,
  fileReferencePattern,
} from "./editor-markdown";

// Comments and unsupported blocks stay editable as literal Markdown at
// their original position, rather than making the entire file read-only.
export const SourceBlock = Extension.create({
  name: "sourceBlock",
  group: "block",
  content: "text*",
  marks: "",
  code: true,
  parseHTML: () => [
    {
      tag: "pre[data-markdown-source]",
      preserveWhitespace: "full",
      priority: 100,
    },
  ],
  renderHTML: () => ["pre", { "data-markdown-source": "" }, ["code", 0]],
});

const reference = new RegExp(`^(?:${fileReferencePattern.source})$`);
const inlineReference = `(?<![!\\\\])(?:${fileReferencePattern.source})`;

// Number the rendered atoms only. Renumbering after an edit must not change
// other ProseMirror blocks or invalidate their original Markdown.
function numberFootnotes({ editor }: { editor: Editor }) {
  const numbers = new Map<string, number>();
  for (const link of editor.view.dom.querySelectorAll<HTMLAnchorElement>(
    'a[data-md-ref^="[^"]',
  )) {
    const id = link.dataset.mdRef!.replace(/:$/, "");
    if (!numbers.has(id)) numbers.set(id, numbers.size + 1);
    const marker = link.querySelector("sup");
    const label = String(numbers.get(id));
    if (marker && marker.textContent !== label) marker.textContent = label;
  }
}

// Keep the Markdown token on the node: editing surrounding prose or copying a
// selection must not turn an alias into a normal link or a number into text.
export const FileReference = Extension.create({
  name: "fileReference",
  group: "inline",
  inline: true,
  atom: true,
  addAttributes: () => ({ raw: { default: "", rendered: false } }),
  onCreate: numberFootnotes,
  onUpdate: numberFootnotes,
  parseHTML: () => [
    {
      tag: "span[data-md-ref],a[data-md-ref]",
      priority: 100,
      getAttrs(element) {
        const raw = element.getAttribute("data-md-ref");
        return raw && reference.test(raw) ? { raw } : false;
      },
    },
  ],
  renderText: ({ node }) => node.attrs.raw,
  renderHTML({ node }) {
    const raw: string = node.attrs.raw;
    if (raw.startsWith("[^")) {
      const definition = raw.endsWith(":");
      const id = raw.slice(2, definition ? -2 : -1);
      const title = `${definition ? "Back to reference" : "Footnote"}: ${id}`;
      return [
        "a",
        {
          "data-md-ref": raw,
          href: `#${definition ? "fnref" : "fn"}-${encodeURIComponent(id)}`,
          title,
          "aria-label": title,
        },
        ["sup", id],
      ];
    }
    const inner = raw.slice(2, -2);
    const bar = inner.indexOf("|");
    const target = (bar < 0 ? inner : inner.slice(0, bar)).trim();
    const label = bar < 0 ? target : inner.slice(bar + 1).trim() || target;
    const [page = "", ...fragment] = target.split("#");
    const path =
      page && !/\.(?:md|markdown|mdx)$/i.test(page) ? `${page}.md` : page;
    const href =
      (path.startsWith("/")
        ? encodeURIComponent(path)
        : path.split("/").map(encodeURIComponent).join("/")) +
      (fragment.length ? `#${encodeURIComponent(fragment.join("#"))}` : "");
    // A wiki name isn't a web URL. Let the host resolve it instead of letting
    // WebKit preview, copy or open it against the webview's localhost origin.
    return [
      "a",
      {
        "data-md-ref": raw,
        "data-md-target": href,
        role: "link",
        tabindex: 0,
        title: target,
      },
      label,
    ];
  },
  addInputRules() {
    return [
      new InputRule({
        find: new RegExp(`${inlineReference}$`),
        handler: ({ state, range, match }) => {
          const raw = match[0];
          const { $from } = state.selection;
          // TipTap matches the raw text of an existing atom, but it occupies
          // only one position. A typed definition colon must replace just it.
          if (raw.endsWith(":") && $from.nodeBefore?.type === this.type) {
            if (
              $from.parentOffset !== 1 ||
              raw !== `${$from.nodeBefore.attrs.raw}:`
            )
              return null;
            range.from = $from.pos - 1;
          }
          if (range.from < $from.start()) return null;
          state.tr.replaceWith(range.from, range.to, this.type.create({ raw }));
        },
      }),
    ];
  },
  addPasteRules() {
    return [
      nodePasteRule({
        type: this.type,
        find: new RegExp(inlineReference, "g"),
        getAttributes: (match) => ({ raw: match[0] }),
      }),
    ];
  },
});

// Keep the full info string separate from the language used for highlighting.
export function fencedScript(source: string, schema: Schema) {
  const header = /^(`{3,}|~{3,})([^\n]*)\n/.exec(source);
  if (!header) return;
  const tokens = lexer(source);
  const block = tokens[0];
  if (tokens.length !== 1 || block?.type !== "code") return;
  const close = source.slice(header[0].length).trimEnd().split("\n").at(-1)!;
  if (!close.startsWith(header[1]!) || !/^(?:`+|~+)$/.test(close)) return;
  return schema.node(
    "codeBlock",
    {
      language: block.lang?.split(/\s+/)[0] || null,
      fence: header[1],
      info: header[2],
    },
    block.text ? schema.text(block.text) : undefined,
  );
}

function scriptSource(node: Node) {
  const { fence = "```", info, language } = node.attrs;
  const code = node.textContent;
  // An excerpt can itself contain a closing fence. Lengthen the outer pair.
  let length = fence.length;
  for (const match of code.matchAll(/^ {0,3}(`{3,}|~{3,})[ \t]*$/gm)) {
    if (match[1]![0] === fence[0])
      length = Math.max(length, match[1]!.length + 1);
  }
  const delimiter = fence[0].repeat(length);
  return `${delimiter}${info ?? language ?? ""}\n${code}\n${delimiter}`;
}

export function fileDocument(source: string, schema: Schema) {
  const blocks: { node: Node; raw: string; before: string }[] = [];
  let gap = "";
  for (const { raw, literal, html } of fileMarkdownBlocks(source)) {
    if (!raw.trim()) {
      gap += raw;
      continue;
    }
    const text = raw.replace(/\n+$/, "");
    const script = !literal && fencedScript(text, schema);
    const markup = !literal && !script && (html ?? fileMarkdownToHtml(text));
    const parsed = markup && createDocument(markup, schema);
    // Keep an ambiguous region together when it cannot map to one rich block.
    const node =
      script ||
      (parsed && parsed.childCount === 1
        ? parsed.child(0)
        : schema.node("sourceBlock", null, schema.text(text)));
    blocks.push({ node, raw: text, before: gap });
    gap = raw.slice(text.length);
  }
  const original = new WeakMap<Node, (typeof blocks)[number]>();
  const encoded = new WeakMap<Node, string>();
  const nodes = blocks.map((block) => block.node);
  // Otherwise StarterKit appends this on focus, invalidating a selection
  // ProseMirror has already calculated for the first click on an atom.
  if (nodes.at(-1)?.type.name !== "paragraph")
    nodes.push(schema.node("paragraph"));
  const initial = schema.topNodeType.create(null, nodes);
  return {
    content: initial.toJSON(),
    blockAt(offset: number) {
      for (const [index, block] of blocks.entries()) {
        offset -= block.before.length + block.raw.length;
        if (offset < 0) return index;
      }
      return blocks.length - 1;
    },
    bind(doc: Node) {
      doc.forEach((node, _, index) => {
        const block = blocks[index];
        if (block && node.eq(block.node)) original.set(node, block);
      });
    },
    serialize(doc: Node) {
      if (doc.eq(initial)) return source;
      // StarterKit adds a caret-only paragraph after lists, headings and tables.
      const count =
        doc.childCount -
        Number(
          doc.lastChild?.type.name === "paragraph" &&
            !doc.lastChild.content.size,
        );
      let result = "";
      doc.forEach((node, _, index) => {
        if (index >= count) return;
        // ProseMirror reuses untouched nodes even when inserting above them.
        const same = original.get(node);
        const previous =
          same ?? (count === blocks.length ? blocks[index] : undefined);
        const before =
          index === 0 ? (blocks[0]?.before ?? "") : previous?.before || "\n\n";
        let text = encoded.get(node);
        if (text === undefined) {
          if (previous && node.eq(previous.node)) text = previous.raw;
          else if (node.type.name === "sourceBlock") text = node.textContent;
          else if (node.type.name === "codeBlock") text = scriptSource(node);
          else if (node.type.name === "fileHtmlBlock")
            text = node.attrs.raw as string;
          else {
            text = editorHtmlToMarkdown(
              getHTMLFromFragment(Fragment.from(node), schema),
            );
            if (
              node.type.name === "taskList" &&
              !previous?.raw.includes("\n\n")
            ) {
              text = text.replace(/\n\n(?= *- \[[ x]\] )/g, "\n");
            }
          }
          encoded.set(node, text);
        }
        result += before + text;
      });
      return result + gap;
    },
  };
}
