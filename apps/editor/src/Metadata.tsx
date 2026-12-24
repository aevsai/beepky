import { useEffect, useMemo, useRef, useState } from "react";
import { locationEmoji } from "@beepky/ui/location-icon";
import { glyph } from "./page-icons";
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

// Use a namespaced scalar so other tools' icon fields are never overwritten.
const iconKey = "beepky-icon";
export const iconPrefixSize = 32 * 1024;

function iconHeader(value: string) {
  const prefix = value.slice(0, iconPrefixSize);
  if (!/^beepky-icon:/m.test(prefix)) return "";
  return metadata(prefix).yaml;
}
function parseIcon(yaml: string) {
  if (!yaml) return;
  const doc = parseDocument(yaml, { prettyErrors: false });
  if (doc.errors.length || !isMap(doc.contents)) return;
  const value = doc.get(iconKey);
  if (typeof value !== "string") return;
  if (
    glyph(value) ||
    /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+=*$/.test(value)
  )
    return value;
  if (
    value.length <= 100 &&
    /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u.test(value) &&
    locationEmoji(value) === value
  )
    return value;
}
export function readPageIcon(value: string) {
  return parseIcon(iconHeader(value));
}
export function usePageIcon(value: string) {
  const header = iconHeader(value);
  return useMemo(() => parseIcon(header), [header]);
}

export function setPageIcon(value: string, icon?: string) {
  const { yaml, eol, apply } = metadata(value);
  const doc = parseDocument(yaml, { prettyErrors: false });
  const map = doc.contents;
  if (doc.errors.length || (map && (!isMap(map) || map.flow)))
    throw Error(
      "Edit the YAML mapping in Metadata before changing the page icon.",
    );
  const field =
    isMap(map) &&
    map.items.find(({ key }) => isScalar(key) && key.value === iconKey);
  let next: string;
  if (field) {
    const { key, value: scalar } = field;
    if (
      !isScalar(key) ||
      !key.range ||
      !isScalar(scalar) ||
      !scalar.range ||
      scalar.anchor ||
      scalar.tag
    )
      throw Error("Use a single line of text for beepky-icon in Metadata.");
    const [start, end] = scalar.range;
    const line = key.range[0];
    if (
      !/^beepky-icon:[ \t]*$/.test(yaml.slice(line, start)) ||
      yaml.slice(start, end).includes("\n")
    )
      throw Error("Use a single line of text for beepky-icon in Metadata.");
    next = icon
      ? yaml.slice(0, start) + JSON.stringify(icon) + yaml.slice(end)
      : yaml.slice(0, line) + yaml.slice(end).replace(/^[ \t]*(?:\r?\n|$)/, "");
  } else {
    if (!icon) return value;
    next = `${iconKey}: ${JSON.stringify(icon)}` + (yaml ? eol + yaml : "");
  }
  const result = apply(next);
  const header = result.slice(
    0,
    result.length - splitMarkdownFrontmatter(result).body.length,
  );
  if (
    icon &&
    (new TextEncoder().encode(header).length > iconPrefixSize ||
      readPageIcon(header) !== icon)
  )
    throw Error(
      "Choose an emoji, a built-in icon or a small image. Keep the YAML header under 32 KB.",
    );
  return result;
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
