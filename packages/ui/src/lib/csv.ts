export const isCsv = (name: string) => /\.csv$/i.test(name);

// The desktop preview may show a prefix. Never edit a partial grid as a file.
export function csvTable(body: string) {
  const rows: string[][] = [];
  const raw: string[][] = [];
  const endings: string[] = [];
  const bom = body.startsWith("\ufeff") ? "\ufeff" : "";
  let row: string[] = [],
    fields: string[] = [];
  let value = "",
    start = bom.length,
    cells = 0;
  let quoted = false,
    closed = false,
    malformed = false,
    truncated = false;
  for (let i = start; i <= body.length; i++) {
    const c = body[i];
    if (i === body.length && start === i && !row.length) break;
    if (c === '"' && (quoted || i === start)) {
      if (quoted && body[i + 1] === '"') {
        value += '"';
        i++;
      } else {
        closed = quoted;
        quoted = !quoted;
      }
    } else if (
      c === undefined ||
      (!quoted && (c === "," || c === "\r" || c === "\n"))
    ) {
      if (++cells > 10000) {
        truncated = true;
        break;
      }
      row.push(value.replace(/\r\n?/g, "\n"));
      fields.push(body.slice(start, i));
      value = "";
      closed = false;
      if (c !== ",") {
        rows.push(row);
        raw.push(fields);
        row = [];
        fields = [];
        const crlf = c === "\r" && body[i + 1] === "\n";
        endings.push(crlf ? "\r\n" : (c ?? ""));
        if (crlf) i++;
      }
      start = i + 1;
    } else {
      if (closed || c === '"') malformed = true;
      value += c;
    }
  }
  const error = truncated
    ? "More than 10,000 cells"
    : malformed || quoted
      ? "Invalid CSV quoting"
      : rows.some((r) => r.length !== rows[0]!.length)
        ? "Uneven CSV rows"
        : undefined;
  return { rows, raw, endings, bom, truncated, error };
}

export type CsvTable = ReturnType<typeof csvTable>;

export function encodeCsv(table: CsvTable, rows: string[][]) {
  const eol = table.endings[0] || "\n";
  return (
    table.bom +
    rows
      .map((row, i) => {
        const fields = row.map((text, j) => {
          if (table.rows[i]?.[j] === text) return table.raw[i]![j]!;
          if (!table.raw[i]?.[j]?.startsWith('"') && !/[",\n\r]/.test(text))
            return text;
          return `"${text.replaceAll('"', '""').replaceAll("\n", eol)}"`;
        });
        const last = i === rows.length - 1;
        const ending = last
          ? (table.endings.at(-1) ?? "")
          : table.endings[i] || eol;
        // An empty final one-column record without a newline would disappear.
        if (
          last &&
          !ending &&
          rows.length > 1 &&
          fields.length === 1 &&
          !fields[0]
        )
          fields[0] = '""';
        return fields.join(",") + ending;
      })
      .join("")
  );
}
