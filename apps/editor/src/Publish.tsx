import { diffWordsWithSpace } from "diff";
import { isCanvas } from "./canvas";
import { csvTable, isCsv } from "@beepky/ui/csv";
import { editorMarkdownToHtml } from "@beepky/ui/editor-markdown";
import { isMdx, richSource } from "./DocumentEditor";

// Read text from an inert template. Never insert document HTML into the app.
function prose(source: string) {
  const template = document.createElement("template");
  template.innerHTML = editorMarkdownToHtml(source);
  template.content
    .querySelectorAll("script,style,pre")
    .forEach((node) => node.remove());
  return template.content.textContent?.replace(/\s+/g, " ").trim() ?? "";
}

function excerpt(value: string) {
  return `“${value.length > 120 ? value.slice(0, 117) + "…" : value}”`;
}

// Keep only a small source excerpt per selection, even for Select all.
export function publicationDiff(before: string, after: string) {
  if (before === after) return <p>No text changes.</p>;
  const parts = diffWordsWithSpace(before, after, {
    timeout: 15,
    maxEditLength: 500,
  });
  if (!parts) return <p>Large rewrite. Review the full diff in Git tools.</p>;
  return (
    <pre className="md-draft-diff" aria-label="Change preview" tabIndex={0}>
      {parts.slice(0, 9).map(({ added, removed, value }, i) => {
        if (added || removed) {
          const text = value.length > 160 ? value.slice(0, 160) + "…" : value;
          return added ? <ins key={i}>{text}</ins> : <del key={i}>{text}</del>;
        }
        if (value.length <= 80) return value;
        return (
          (i ? value.slice(0, 40) : "") +
          "…" +
          (i < parts.length - 1 ? value.slice(-40) : "")
        );
      })}
      {parts.length > 9 && "…"}
    </pre>
  );
}

export function publicationSummary({
  path,
  before,
  after,
}: {
  path: string;
  before: string;
  after: string;
}) {
  if (isCanvas(path)) return <p>{before ? "Updates the canvas." : "Adds a new canvas."}</p>;
  if (isCsv(path)) {
    const old = csvTable(before),
      next = csvTable(after);
    if (old.error || next.error) return <p>Updates the table.</p>;
    const delta = next.rows.length - old.rows.length;
    if (delta)
      return (
        <p>
          {delta > 0 ? "Adds" : "Removes"} {Math.abs(delta)}{" "}
          {Math.abs(delta) === 1 ? "row" : "rows"} overall.
        </p>
      );
    const changed = next.rows.filter(
      (row, i) =>
        row.length !== old.rows[i].length ||
        row.some((value, j) => value !== old.rows[i][j]),
    ).length;
    return (
      <p>
        {changed
          ? `Updates ${changed} ${changed === 1 ? "row" : "rows"}.`
          : "Updates table formatting."}
      </p>
    );
  }
  if (isMdx(path))
    return <p>{before ? "Updates the page." : "Adds a new page."}</p>;
  const previous = richSource(before),
    next = richSource(after);
  const metadata = previous.metadata !== next.metadata;
  const parts = diffWordsWithSpace(
    prose(previous.content),
    prose(next.content),
    { timeout: 40, maxEditLength: 1000 },
  );
  const edits: string[] = [];
  parts?.forEach((part, i) => {
    const text = part.value.trim();
    if (!text) return;
    if (part.removed) {
      const replacement = parts[i + 1];
      edits.push(
        replacement?.added && replacement.value.trim()
          ? `Changes ${excerpt(text)} to ${excerpt(replacement.value.trim())}`
          : `Removes ${excerpt(text)}`,
      );
    } else if (
      part.added &&
      !(parts[i - 1]?.removed && parts[i - 1].value.trim())
    )
      edits.push(`Adds ${excerpt(text)}`);
  });
  if (!edits.length && previous.content !== next.content)
    edits.push(
      parts
        ? "Updates formatting, links or embedded content."
        : "Rewrites the document.",
    );
  if (metadata) edits.push("Updates document details.");
  if (!edits.length) return <p>Updates the saved document.</p>;
  return (
    <div className="md-publish-summary">
      {edits.slice(0, 3).map((text, index) => (
        <p key={index}>{text}</p>
      ))}
      {edits.length > 3 && (
        <p>
          And {edits.length - 3} more {edits.length === 4 ? "edit" : "edits"}.
        </p>
      )}
    </div>
  );
}
