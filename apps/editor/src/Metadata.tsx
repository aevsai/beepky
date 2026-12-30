import { useEffect, useMemo, useRef, useState } from "react";
import { locationEmoji } from "@beepky/ui/location-icon";
import { glyph } from "./page-icons";
import { isCanvas, serializeCanvas, type Board } from "./canvas";
import { isMap, isScalar, parseDocument, stringify } from "yaml";
import { FileSliders, Plus, Trash2, X } from "lucide-react";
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
  return validPageIcon(doc.get(iconKey));
}
export function validPageIcon(value: unknown) {
  if (typeof value !== "string" || value.length > iconPrefixSize) return;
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
export function readPageIcon(value: string, name = "") {
  if (!isCanvas(name)) return parseIcon(iconHeader(value));
  if (!value.includes("beepkyIcon")) return;
  try {
    return validPageIcon(JSON.parse(value.replace(/^\uFEFF/, ""))?.beepkyIcon);
  } catch {
    return; // Incomplete JSON while editing Source.
  }
}
export function usePageIcon(value: string, name: string) {
  const canvas = isCanvas(name);
  const header = canvas ? value : iconHeader(value);
  return useMemo(() => canvas ? readPageIcon(header, name) : parseIcon(header), [canvas, header, name]);
}

export function setPageIcon(value: string, icon?: string, board?: Board) {
  if (board) {
    if (icon !== undefined && !validPageIcon(icon))
      throw Error("Choose an emoji, a built-in icon or a small image.");
    return serializeCanvas(value, { ...board, beepkyIcon: icon });
  }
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

type Property = { id: number; name: string; value: string };

// Keep offsets into the original mapping. A row owns its inline comment, but
// never a comment or blank line introducing the next property.
function properties(text: string) {
  const fields = [];
  if (!text.trim()) return [];
  const doc = parseDocument(text, { prettyErrors: false });
  if (doc.errors.length || !isMap(doc.contents) || doc.contents.flow) return;
  for (const { key, value } of doc.contents.items) {
    if (
      !isScalar(key) ||
      !key.range ||
      typeof key.value !== "string" ||
      !value?.range ||
      key.anchor ||
      key.tag ||
      key.value.includes("\n")
    )
      return;
    const [id, keyEnd] = key.range;
    const [start, end, after] = value.range;
    if (
      (id && text[id - 1] !== "\n") ||
      !/^\s*:/.test(text.slice(keyEnd, start))
    )
      return;
    const raw = text.slice(start, end).replace(/\r?\n$/, "");
    const display =
      isScalar(value) &&
      typeof value.value === "string" &&
      (value.type === "QUOTE_SINGLE" || value.type === "QUOTE_DOUBLE")
        ? { quote: value.type, value: value.value }
        : { quote: undefined, value: raw };
    fields.push({
      id,
      name: key.value,
      keyEnd,
      start,
      end: start + raw.length,
      after,
      ...display,
    });
  }
  return fields;
}

function editProperties(
  text: string,
  fields: NonNullable<ReturnType<typeof properties>>,
  rows: Property[],
  eol: string,
) {
  if (!rows.length) return "";
  const names = new Set<string>();
  for (const { name } of rows) {
    if (!name.trim()) throw Error("Enter a name for each property.");
    if (names.has(name))
      throw Error(`“${name}” already exists. Choose a different name.`);
    names.add(name);
  }
  const byId = new Map(rows.map((row) => [row.id, row]));
  let result = "";
  let cursor = 0;
  for (const field of fields) {
    const { id, keyEnd, start, end, after } = field;
    const row = byId.get(id);
    result += text.slice(cursor, id);
    if (!row) {
      cursor = after;
      continue;
    }
    result +=
      row.name === field.name
        ? text.slice(id, keyEnd)
        : stringify(row.name).trimEnd();
    result += text.slice(keyEnd, start);
    if (row.value && start === end && text[start - 1] === ":") result += " ";
    // Keep original escapes and wrapping unless the decoded string changed.
    if (row.value === field.value) result += text.slice(start, end);
    else if (field.quote) {
      result += stringify(row.value.replaceAll("\r\n", "\n"), {
        defaultStringType: row.value.includes("\n")
          ? "QUOTE_DOUBLE"
          : field.quote,
        lineWidth: 0,
      }).trimEnd();
    } else result += row.value;
    if (row.value && start === end && text[end] === "#") result += " ";
    cursor = end;
  }
  result += text.slice(cursor);
  for (const row of rows) {
    if (row.id >= 0) continue;
    if (result && !result.endsWith("\n")) result += eol;
    result += `${stringify(row.name).trimEnd()}: ${row.value}`;
  }
  return result.replace(/\r?\n$/, "");
}

export function Metadata({
  value,
  apply,
  close,
  compact,
}: {
  value: string;
  apply: (next: string) => void;
  close: () => void;
  compact: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const nextId = useRef(-1);
  const current = useMemo(() => metadata(value), [value]);
  const [draft, setDraft] = useState<{
    base: string;
    text: string;
    rows?: Property[];
  }>();
  const text = draft?.text ?? current.yaml;
  const fields = useMemo(() => properties(text), [text]);
  const rows = draft?.rows ?? fields;
  const [raw, setRaw] = useState(false);
  const yaml = raw || !rows;
  const [error, setError] = useState("");
  useEffect(() => {
    if (compact) ref.current?.showModal();
  }, [compact]);
  function edit(next: string, rows?: Property[]) {
    setError("");
    setDraft({ base: draft?.base ?? current.yaml, text: next, rows });
  }
  function submit(switchMode = false) {
    try {
      const next =
        !yaml && draft?.rows && fields
          ? editProperties(text, fields, draft.rows, current.eol)
          : text;
      if (next.trim()) {
        const parsed = parseDocument(next);
        if (parsed.errors.length) throw parsed.errors[0];
        if (!isMap(parsed.contents))
          throw Error("Enter metadata as YAML keys and values.");
        if (
          !yaml &&
          rows &&
          (parsed.contents.items.length !== rows.length ||
            rows.some((row) => !parsed.has(row.name)))
        )
          throw Error("Use one YAML value per property or choose Edit YAML.");
      }
      if (switchMode) {
        if (yaml && !fields)
          throw Error("Use a block mapping with text keys to edit fields.");
        if (draft) edit(next);
        setRaw(!yaml);
        setError("");
        return;
      }
      if (draft && draft.base !== current.yaml)
        throw Error(
          "Metadata changed in Source. Cancel and reopen to see the latest values.",
        );
      apply(current.apply(next));
      setDraft(undefined);
      setError("");
    } catch (cause) {
      setError(String(cause));
    }
  }
  const body = (
    <>
      <header>
        <h2>
          <FileSliders /> Metadata
        </h2>
        <button onClick={() => submit(true)}>
          {yaml ? "Fields" : "Edit YAML"}
        </button>
        <button
          aria-label="Close metadata"
          title="Close metadata"
          onClick={close}
        >
          <X />
        </button>
      </header>
      <div className="md-properties">
        {yaml ? (
          <textarea
            aria-label="YAML frontmatter"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            rows={10}
            placeholder={"title: Untitled\ntags: [notes, draft]"}
            value={text}
            onChange={(e) => edit(e.target.value.replaceAll("\n", current.eol))}
          />
        ) : (
          <>
            {!rows.length && (
              <p>
                {fields?.length
                  ? "Apply to remove all metadata."
                  : "No properties yet."}
              </p>
            )}
            {rows.map(({ id, name, value }, index) => {
              function change(update: Partial<Property>) {
                edit(
                  text,
                  rows!.map((row) =>
                    row.id === id ? { ...row, ...update } : row,
                  ),
                );
              }
              return (
                <div key={id} className="md-property" data-value={value}>
                  <input
                    aria-label={`Property name ${index + 1}`}
                    title={name}
                    placeholder="Name"
                    autoFocus={id < 0}
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                    value={name}
                    onChange={(e) => change({ name: e.target.value })}
                  />
                  <textarea
                    aria-label={name || `Property value ${index + 1}`}
                    placeholder="Value"
                    autoCapitalize="off"
                    autoCorrect="off"
                    rows={1}
                    value={value}
                    onChange={(e) =>
                      change({
                        value: e.target.value.replaceAll("\n", current.eol),
                      })
                    }
                  />
                  <button
                    aria-label={`Remove ${name || `property ${index + 1}`}`}
                    title="Remove property"
                    onClick={() =>
                      edit(
                        text,
                        rows.filter((row) => row.id !== id),
                      )
                    }
                  >
                    <Trash2 />
                  </button>
                </div>
              );
            })}
          </>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      <footer>
        {!yaml && (
          <button
            className="md-add-property"
            onClick={() =>
              edit(text, [
                ...rows,
                { id: nextId.current--, name: "", value: "" },
              ])
            }
          >
            <Plus /> Add property
          </button>
        )}
        {(draft || yaml) && (
          <>
            <button onClick={close}>Cancel</button>
            <button onClick={() => submit()}>Apply</button>
          </>
        )}
      </footer>
    </>
  );
  const className = "md-settings md-inspector md-island md-metadata";
  return compact ? (
    <dialog
      ref={ref}
      className={className}
      aria-label="Metadata"
      onClose={close}
    >
      {body}
    </dialog>
  ) : (
    <aside
      className={className}
      role="dialog"
      aria-label="Metadata"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.nativeEvent.isComposing) {
          event.stopPropagation();
          close();
        }
      }}
    >
      {body}
    </aside>
  );
}
