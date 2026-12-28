import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { Node } from "@tiptap/core";
import {
  Table,
  TableCell,
  TableHeader,
  TableRow,
} from "@tiptap/extension-table";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { SearchHighlightExtension } from "./editor-search";
import { TableMenu } from "./table-menu";
import { encodeCsv, type CsvTable } from "./lib/csv";

// A CSV document is exactly one table. Its cells contain literal text, never
// Markdown, formulas, HTML or editor marks that CSV couldn't serialize.
const extensions = [
  Node.create({ name: "doc", topNode: true, content: "table" }),
  StarterKit.configure({
    document: false,
    trailingNode: false,
    blockquote: false,
    bulletList: false,
    orderedList: false,
    listItem: false,
    listKeymap: false,
    codeBlock: false,
    horizontalRule: false,
    heading: false,
    bold: false,
    code: false,
    italic: false,
    strike: false,
    underline: false,
    link: false,
    hardBreak: false,
  }),
  Table.configure({ renderWrapper: true }),
  TableRow.extend({ content: "(tableCell | tableHeader)+" }),
  TableHeader.extend({ content: "paragraph+" }),
  TableCell.extend({ content: "paragraph+" }),
  SearchHighlightExtension,
];

export function csvDocument(table: CsvTable) {
  const rows = table.rows.length ? table.rows : [[""]];
  return {
    type: "doc",
    content: [
      {
        type: "table",
        content: rows.map((row, i) => ({
          type: "tableRow",
          content: row.map((text) => ({
            type: i ? "tableCell" : "tableHeader",
            content: [
              {
                type: "paragraph",
                content: text ? [{ type: "text", text }] : [],
              },
            ],
          })),
        })),
      },
    ],
  };
}

export function CsvEditor({
  table,
  autoFocus,
  register,
  onChange,
}: {
  table: CsvTable;
  autoFocus?: boolean;
  register: (editor: Editor | null) => void;
  onChange: (value: string) => void;
}) {
  const content = useMemo(() => csvDocument(table), [table]);
  const editor = useEditor({
    extensions,
    content,
    autofocus: autoFocus ? "start" : false,
    editorProps: {
      attributes: {
        class: "rich-editor-surface csv-grid",
        "aria-label": "CSV table",
        spellcheck: "false",
        autocorrect: "off",
        autocapitalize: "off",
      },
      handlePaste(view, event) {
        const text = event.clipboardData?.getData("text/plain");
        if (text)
          view.dispatch(
            view.state.tr
              .insertText(text.replace(/\r\n?/g, "\n"))
              .scrollIntoView(),
          );
        return true;
      },
      handleDrop: () => true,
    },
    onUpdate({ editor }) {
      const rows: string[][] = [];
      editor.state.doc.firstChild!.forEach((row) => {
        const fields: string[] = [];
        row.forEach((cell) =>
          fields.push(cell.textBetween(0, cell.content.size, "\n")),
        );
        rows.push(fields);
      });
      onChange(encodeCsv(table, rows));
    },
  });
  // Only edits from the floating window replace the parsed table while mounted.
  const loaded = useRef(content);
  useLayoutEffect(() => {
    if (!editor || loaded.current === content) return;
    loaded.current = content;
    editor
      .chain()
      .setMeta("addToHistory", false)
      .setContent(content, { emitUpdate: false })
      .run();
  }, [editor, content]);
  useEffect(() => {
    register(editor);
    return () => register(null);
  }, [editor, register]);
  return (
    <>
      <TableMenu editor={editor} csv />
      <EditorContent editor={editor} className="rich-editor" />
    </>
  );
}
