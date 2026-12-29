import { Marked, type MarkedExtension } from "marked";
import TurndownService from "turndown";
import { mapMarkdownProse, separateTableProse } from "./markdown-tables";
import { mediaEmbed } from "./media-embed";
export { videoType } from "./media-embed";

// Keep the raw header out of Markdown parsing: a closing --- is also a Setext underline.
// Only recognize unfenced post metadata when title is followed by another known field.
export function splitMarkdownFrontmatter(source: string) {
  const fenced = source.match(
    /^\uFEFF?[ \t]*---[ \t]*\r?\n(?:[^\n]*\n)*?(?:---|\.\.\.)[ \t]*(?:\r?\n|$)(?:[ \t]*\r?\n)*/,
  )?.[0];
  const prefix =
    fenced && /^[^\s:#][^:\r\n]*:(?:[ \t]|\r?$)/m.test(fenced)
      ? fenced
      : (source.match(
          /^\uFEFF?title:[^\n]*\n(?:(?:description|pubDate):[^\n]*(?:\n|$))+(?:---[ \t]*(?:\r?\n|$))?(?:[ \t]*\r?\n)*/,
        )?.[0] ?? "");
  return {
    body: source.slice(prefix.length),
    withBody(body: string) {
      if (!prefix) return body;
      return prefix + (body && !prefix.endsWith("\n") ? "\n" : "") + body;
    },
  };
}

export function normalizeMarkdown(markdown: string): string {
  if (!markdown) return markdown;

  const text = markdown.replace(/\r\n/g, "\n");
  const prose = (part: string) =>
    part
      .replace(/^-\s{2,}/gm, "- ")
      .replace(/^\*\s{2,}/gm, "* ")
      .replace(/^(\d+\.)\s{2,}/gm, "$1 ")
      .replace(/[ \t]+$/gm, "")
      .replace(/\n{3,}/g, "\n\n");

  return mapMarkdownProse(text, prose);
}

function escapeHtmlAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

const editorSyntax: MarkedExtension = {
  breaks: true,
  gfm: true,
  renderer: {
    // TipTap lists are homogeneous. Split mixed siblings without changing
    // ordinary items into tasks, and let Marked handle nesting via tokens.
    list({ ordered, start, items }) {
      if (!items.some((item) => item.task)) return false;
      let html = "";
      let currentType = "";
      let closingTag = "";
      for (const [index, item] of items.entries()) {
        const type = item.task ? "task" : ordered ? "ordered" : "bullet";
        if (type !== currentType) {
          html += closingTag;
          html += item.task
            ? '<ul data-type="taskList" class="task-list">\n'
            : ordered
              ? `<ol start="${Number(start) + index}">\n`
              : "<ul>\n";
          closingTag = !item.task && ordered ? "</ol>\n" : "</ul>\n";
          currentType = type;
        }
        html += this.listitem(item);
      }
      return html + closingTag;
    },
    listitem(item) {
      if (!item.task) return false;
      const checked = item.checked ? "true" : "false";
      const content = this.parser.parse(item.tokens);
      return `<li data-type="taskItem" class="task-item" data-checked="${checked}"><label><input type="checkbox"${item.checked ? ' checked=""' : ""}></label><div>${content}</div></li>\n`;
    },
    checkbox: () => "",
  },
  extensions: [
    {
      name: "blockMath",
      level: "block",
      start(source) {
        const match = /(?:^|\n) {0,3}\$\$/.exec(source);
        if (!match) return;
        return match.index + (match[0].startsWith("\n") ? 1 : 0);
      },
      tokenizer(source) {
        const match =
          /^(?: {0,3})\$\$(?:[ \t]*\n)?([\s\S]*?)\$\$(?:[ \t]*(?:\n|$))/.exec(
            source,
          );
        if (!match) return;
        return {
          type: "blockMath",
          raw: match[0],
          latex: match[1]?.trim() ?? "",
        };
      },
      renderer(token) {
        return `<div data-type="block-math" data-latex="${escapeHtmlAttribute(token.latex)}"></div>`;
      },
    },
    {
      name: "inlineMath",
      level: "inline",
      start: (source) => source.indexOf("$"),
      tokenizer(source) {
        if (!source.startsWith("$") || source.startsWith("$$")) return;
        const match = /^\$([^$\n]+)\$/.exec(source);
        if (!match) return;

        const latex = match[1] ?? "";
        const following = source[match[0].length] ?? "";
        if (
          latex !== latex.trim() ||
          !latex ||
          /[\p{L}\p{N}_$]/u.test(following)
        ) {
          return;
        }
        return { type: "inlineMath", raw: match[0], latex };
      },
      renderer(token) {
        return `<span data-type="inline-math" data-latex="${escapeHtmlAttribute(token.latex)}"></span>`;
      },
    },
  ],
};

const editorMarkdownParser = new Marked(editorSyntax);

// File-only syntax. Let Marked handle escapes, code spans, fences and nesting.
export const fileReferencePattern =
  /\[\[[^[\]|\r\n]+(?:\|[^[\]\r\n]+)?\]\]|\[\^[^\s[\]]+\](?![[(]):?/;
const referenceStart = new RegExp(`^(?:${fileReferencePattern.source})`);
// Give TipTap inert placeholders, never file-supplied DOM or live image URLs.
function embed(raw: string, html = raw, block = false) {
  const tag = block ? "div" : "span";
  return `<${tag} data-md-embed="${escapeHtmlAttribute(raw)}" data-md-html="${escapeHtmlAttribute(html)}"></${tag}>`;
}

const fileParser = new Marked(editorSyntax, {
  renderer: {
    paragraph({ tokens }) {
      // A soft line break needn't separate Markdown paragraphs. Only replace
      // whole bare links, never Markdown link labels or URLs inside code.
      if (!tokens.some((token) => token.type === "br")) return false;
      const parts = tokens.map((token, index) => {
        if (
          token.type === "link" &&
          (!index || tokens[index - 1]?.type === "br") &&
          (index === tokens.length - 1 || tokens[index + 1]?.type === "br") &&
          mediaEmbed(token.raw)
        )
          return embed(token.raw);
        return this.parser.parseInline([token]);
      });
      return `<p>${parts.join("")}</p>\n`;
    },
    image({ raw, href, text, title }) {
      return embed(
        raw,
        `<img src="${escapeHtmlAttribute(href)}" alt="${escapeHtmlAttribute(text)}" title="${escapeHtmlAttribute(title ?? "")}">`,
      );
    },
    html({ raw, block }) {
      return embed(raw, raw, block);
    },
  },
  tokenizer: {
    def(source) {
      // A one-word footnote would otherwise become a link definition.
      if (/^ {0,3}\[\^[^\s[\]]+\]:/.test(source)) return;
      return false;
    },
  },
  extensions: [
    {
      // A blank line inside a disclosure ends Marked's HTML block. Keep the
      // disclosure together but let Markdown render the paragraphs inside it.
      name: "fileDetails",
      level: "block",
      tokenizer(source) {
        const raw =
          /^ {0,3}<details\b[^>]*>[\s\S]*?<\/details>[ \t]*(?:\n|$)/i.exec(
            source,
          )?.[0];
        if (raw) return { type: "fileDetails", raw };
      },
      renderer({ raw }) {
        return embed(
          raw,
          editorMarkdownParser.parse(raw, { async: false }),
          true,
        );
      },
    },
    {
      name: "fileInlineHtml",
      level: "inline",
      tokenizer(source) {
        // Marked normally splits the opening and closing tags into separate tokens.
        const raw =
          /^<(kbd|mark|sub|sup|span|del|ins|u|b|i|em|strong|s|small|code|a|abbr|time|strike|picture)\b[^>]*>[\s\S]*?<\/\1\s*>/i.exec(
            source,
          )?.[0];
        if (raw) return { type: "fileInlineHtml", raw };
      },
      renderer: (token) => embed(token.raw),
    },
    {
      name: "fileReference",
      level: "inline",
      tokenizer(source) {
        if (this.lexer.state.inLink) return;
        if (source.startsWith("![[")) {
          const embed = referenceStart.exec(source.slice(1))?.[0];
          if (embed) {
            const [href = "", label] = embed.slice(2, -2).split("|");
            if (/\.(?:png|jpe?g|gif|webp|avif|svg)$/i.test(href))
              return {
                type: "image",
                raw: `!${embed}`,
                href,
                text: label || href,
                tokens: [],
              };
            return { type: "text", raw: `!${embed}`, text: `!${embed}` };
          }
        }
        const raw = referenceStart.exec(source)?.[0];
        if (raw) return { type: "fileReference", raw };
      },
      renderer(token) {
        return `<span data-md-ref="${escapeHtmlAttribute(token.raw)}"></span>`;
      },
    },
  ],
});

// Textarea selection offsets use LF even for files stored with CRLF.
export function markdownHeadings(markdown: string) {
  const source = markdown.replace(/\r\n?/g, "\n");
  const { body } = splitMarkdownFrontmatter(source);
  let offset = source.length - body.length;
  const headings: { text: string; level: number; offset: number }[] = [];
  for (const token of editorMarkdownParser.lexer(body)) {
    if (token.type === "heading" && token.text.trim()) {
      headings.push({ text: token.text, level: token.depth, offset });
    }
    offset += token.raw.length;
  }
  return headings;
}

// Keep comments, declarations and executable blocks editable as source.
export function fileMarkdownBlocks(
  source: string,
): { raw: string; literal: boolean; html?: string }[] {
  const tokens = fileParser.lexer(source);
  if (tokens.map((token) => token.raw).join("") !== source) {
    return [{ raw: source, literal: true }];
  }
  const hasDefinitions = Object.keys(tokens.links).length > 0;
  return tokens.flatMap((token) => {
    if (
      (token.type === "paragraph" || token.type === "html") &&
      mediaEmbed(token.raw)
    ) {
      const text = token.raw.replace(/\n+$/, "");
      return [
        { raw: token.raw, literal: false, html: embed(text, text, true) },
      ];
    }
    const literal =
      token.type === "def" ||
      (token.type === "html" &&
        /^\s*<(?:[!?]|(?:script|style|iframe|object|embed)\b)/i.test(
          token.raw,
        ));
    // The rich renderer splits mixed task/bullet lists into sibling nodes.
    // Split the corresponding source at exactly the same item boundaries.
    if (!literal && token.type === "list" && "items" in token) {
      const groups: { raw: string; literal: boolean }[] = [];
      let offset = 0;
      for (const [index, item] of token.items.entries()) {
        if (!index || item.task !== token.items[index - 1].task)
          groups.push({ raw: "", literal: false });
        groups.at(-1)!.raw += item.raw;
        offset += item.raw.length;
      }
      if (
        groups.length > 1 &&
        token.raw.startsWith(groups.map((group) => group.raw).join(""))
      ) {
        groups.at(-1)!.raw += token.raw.slice(offset);
        return groups;
      }
    }
    // Re-lexing an isolated block would lose reference-style image destinations.
    if (hasDefinitions && !literal && token.raw.includes("!["))
      return [{ raw: token.raw, literal, html: fileParser.parser([token]) }];
    return [{ raw: token.raw, literal }];
  });
}

export interface EditorTurndownOptions {
  blankNodeReplacement?: (element: HTMLElement) => string | undefined;
}

export function createEditorTurndownService(
  options: EditorTurndownOptions = {},
): TurndownService {
  const service = new TurndownService({
    headingStyle: "atx",
    codeBlockStyle: "fenced",
    bulletListMarker: "-",
    blankReplacement: (_content, node) => {
      const element = node as HTMLElement;
      const custom = options.blankNodeReplacement?.(element);
      if (custom !== undefined) return custom;

      const dataType = element.getAttribute?.("data-type");
      const latex = element.getAttribute?.("data-latex") || "";
      if (dataType === "block-math") return latex ? `\n$$${latex}$$\n` : "";
      if (dataType === "inline-math") return latex ? `$${latex}$` : "";
      return node.nodeName === "BR" ? "\n" : "";
    },
  });

  // Turndown's base escaping does not cover GFM strikethrough.
  const escape = service.escape.bind(service);
  service.escape = (text) => text.split("~").map(escape).join("\\~");

  service.addRule("fileEmbed", {
    filter: (node) =>
      (node.nodeName === "SPAN" || node.nodeName === "DIV") &&
      node.hasAttribute("data-md-embed"),
    replacement: (_content, node) =>
      (node as HTMLElement).getAttribute("data-md-embed")!,
  });

  service.addRule("fileReference", {
    filter: (node) => node.nodeName === "A" && node.hasAttribute("data-md-ref"),
    replacement: (_content, node) =>
      (node as HTMLElement).getAttribute("data-md-ref")!,
  });

  service.addRule("editorParagraph", {
    filter: (node) =>
      node.nodeName === "P" &&
      (node as HTMLElement).classList.contains("editor-paragraph"),
    replacement: (content) => `${content}\n\n`,
  });

  service.addRule("strikethrough", {
    filter: (node) => {
      const element = node as HTMLElement;
      if (["S", "STRIKE", "DEL"].includes(node.nodeName)) return true;
      const decoration =
        element.style?.textDecoration || element.getAttribute("style") || "";
      return /\bline-through\b/i.test(decoration);
    },
    replacement: (content) => {
      if (!content) return "";
      const leadingWhitespace = content.match(/^\s*/)?.[0] ?? "";
      const trailingWhitespace = content.match(/\s*$/)?.[0] ?? "";
      const trimmedContent = content.trim();
      return trimmedContent
        ? `${leadingWhitespace}~~${trimmedContent}~~${trailingWhitespace}`
        : content;
    },
  });

  service.addRule("taskItem", {
    filter: (node) =>
      node.nodeName === "LI" &&
      (node as HTMLElement).getAttribute("data-type") === "taskItem",
    replacement: (content, node) => {
      const element = node as HTMLElement;
      const checked = element.getAttribute("data-checked") === "true";
      // GFM counts the bullet's two columns, not the checkbox, for nesting.
      // Parent items add their own indentation to these continuation lines.
      const body = content.replace(/^\n+|\n+$/g, "").replace(/\n/g, "\n  ");
      return `- [${checked ? "x" : " "}] ${body}\n`;
    },
  });

  service.addRule("table", {
    filter: "table",
    replacement: (_content, node) => {
      const rows = (node as HTMLTableElement).querySelectorAll("tr");
      if (rows.length === 0) return "";
      const lines: string[] = [];
      rows.forEach((row, rowIndex) => {
        const cells = row.querySelectorAll("th, td");
        const values = Array.from(cells).map((cell) =>
          service
            .turndown(cell.innerHTML)
            .trim()
            .replace(/[ \t]*\n[ \t]*/g, "<br>")
            .replace(/\|/g, "\\|"),
        );
        lines.push(`| ${values.join(" | ")} |`);
        if (rowIndex === 0) {
          lines.push(`| ${values.map(() => "---").join(" | ")} |`);
        }
      });
      return `\n${lines.join("\n")}\n`;
    },
  });
  service.addRule("tableCell", {
    filter: ["th", "td"],
    replacement: (content) => content,
  });
  service.addRule("tableRow", {
    filter: "tr",
    replacement: (content) => content,
  });

  service.addRule("mathBlock", {
    filter: (node) =>
      node.nodeName === "DIV" &&
      (node as HTMLElement).getAttribute("data-type") === "block-math",
    replacement: (_content, node) =>
      `\n$$${(node as HTMLElement).getAttribute("data-latex") || ""}$$\n`,
  });
  service.addRule("mathInline", {
    filter: (node) =>
      node.nodeName === "SPAN" &&
      (node as HTMLElement).getAttribute("data-type") === "inline-math",
    replacement: (_content, node) =>
      `$${(node as HTMLElement).getAttribute("data-latex") || ""}$`,
  });

  return service;
}

export const editorTurndownService = createEditorTurndownService();

export function editorHtmlToMarkdown(html: string): string {
  return normalizeMarkdown(editorTurndownService.turndown(html));
}

export function editorMarkdownToHtml(markdownContent: string): string {
  return renderMarkdown(markdownContent, editorMarkdownParser);
}

export function fileMarkdownToHtml(markdownContent: string): string {
  return renderMarkdown(markdownContent, fileParser);
}

function renderMarkdown(markdownContent: string, parser: Marked): string {
  if (!markdownContent) return markdownContent;

  try {
    let html = parser.parse(separateTableProse(markdownContent)) as string;
    html = html.replace(
      /(<pre><code[^>]*>)([\s\S]*?)\n(<\/code><\/pre>)/g,
      "$1$2$3",
    );
    return html;
  } catch (error) {
    console.error("Failed to parse markdown:", error);
    if (parser === fileParser) return "";
    return markdownContent
      .split(/\n\n+/)
      .map((paragraph) =>
        paragraph.trim() ? `<p>${paragraph.replace(/\n/g, "<br>")}</p>` : "",
      )
      .filter(Boolean)
      .join("");
  }
}
