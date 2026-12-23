import { useEffect, useRef, useState } from "react";
import { isMap, isScalar, parseDocument } from "yaml";
import { splitMarkdownFrontmatter } from "@beepky/ui/editor-markdown";

// Edit the original YAML ranges, not a re-serialized object. Comments, quoting,
// block scalars, delimiters and the gap before the document belong to the file.
function metadata(value: string) {
  const bom = value.startsWith("\ufeff") ? "\ufeff" : "";
  const source = value.slice(bom.length);
  const { body } = splitMarkdownFrontmatter(source);
  const prefix = source.slice(0, source.length - body.length);
  const eol = source.match(/\r?\n/)?.[0] ?? "\n";
  const opening = prefix.match(/^[ \t]*---[ \t]*\r?\n/)?.[0] ?? "";
  const tail = prefix.slice(opening.length);
  const closing =
    tail.match(/(?:^|\r?\n)(?:---|\.\.\.)[ \t]*(?:\r?\n[ \t]*)*$/)?.[0] ??
    tail.match(/(?:\r?\n[ \t]*)+$/)?.[0] ??
    "";
  const yaml = tail.slice(0, tail.length - closing.length);
  return {
    yaml,
    eol,
    apply(next: string) {
      if (next === yaml) return value;
      if (!next.trim()) return bom + body;
      const original = opening + next + closing + body;
      if (prefix && splitMarkdownFrontmatter(original).body === body)
        return bom + original;
      const fenced = `---${eol}${next}${eol}---${eol}${eol}${body}`;
      if (
        splitMarkdownFrontmatter(fenced).body !==
        body.replace(/^(?:[ \t]*\r?\n)+/, "")
      )
        throw Error("Use a YAML mapping without document separators.");
      return bom + fenced;
    },
  };
}

export function Metadata({
  value,
  apply,
  close,
}: {
  value: string;
  apply: (next: string) => void;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [original] = useState(() => metadata(value));
  const [text, setText] = useState(original.yaml);
  const [changes, setChanges] = useState<Record<number, string>>({});
  const [error, setError] = useState("");
  const doc = parseDocument(text, { prettyErrors: false });
  const fields = isMap(doc.contents)
    ? doc.contents.items.flatMap(({ key, value }) => {
        if (!isScalar(key) || !isScalar(value) || !value.range) return [];
        const [start, end] = value.range;
        const raw = text.slice(start, end);
        if (raw.includes("\n")) return [];
        return [{ key: String(key.value), start, end, raw }];
      })
    : [];
  const [raw, setRaw] = useState(!fields.length || !!doc.errors.length);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  function edited() {
    return fields.reduceRight(
      (s, field) =>
        changes[field.start] === undefined
          ? s
          : s.slice(0, field.start) + changes[field.start] + s.slice(field.end),
      text,
    );
  }
  function submit() {
    try {
      const next = edited();
      if (next.trim()) {
        const parsed = parseDocument(next);
        if (parsed.errors.length) throw parsed.errors[0];
        if (!isMap(parsed.contents))
          throw Error("Enter metadata as YAML keys and values.");
      }
      apply(original.apply(next));
    } catch (cause) {
      setError(String(cause));
    }
  }
  return (
    <dialog
      ref={ref}
      className="md-settings md-inspector"
      aria-label="Metadata"
      onClose={close}
    >
      <header>
        <h2>Metadata</h2>
        <button
          onClick={() => {
            setText(edited());
            setChanges({});
            setRaw(!raw);
            setError("");
          }}
          disabled={raw && (!fields.length || !!doc.errors.length)}
        >
          {raw ? "Fields" : "Edit YAML"}
        </button>
      </header>
      {raw ? (
        <>
          <p>
            YAML frontmatter. Add or remove properties here. Leave empty to
            remove the header.
          </p>
          <textarea
            aria-label="YAML frontmatter"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            rows={10}
            placeholder={"title: Untitled\ntags: [notes, draft]"}
            value={text}
            onChange={(e) =>
              setText(e.target.value.replaceAll("\n", original.eol))
            }
          />
        </>
      ) : (
        <>
          <p>
            Edit values as YAML. Use Edit YAML for lists, nested properties and
            new fields.
          </p>
          {fields.map(({ key, raw, start }) => (
            <label key={start}>
              {key}
              <input
                autoCapitalize="off"
                autoCorrect="off"
                value={changes[start] ?? raw}
                onChange={(e) =>
                  setChanges({ ...changes, [start]: e.target.value })
                }
              />
            </label>
          ))}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <footer>
        <button onClick={close}>Cancel</button>
        <button onClick={submit}>Apply</button>
      </footer>
    </dialog>
  );
}
