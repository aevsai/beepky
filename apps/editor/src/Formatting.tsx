import { useEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import { MobileToolbar } from "./MobileToolbar";
import { NotebookPen, UserRoundSearch } from "@beepky/ui/icons";
import { DocumentOutline } from "@beepky/ui/document-outline";
import { TableMenu } from "@beepky/ui/table-menu";
import {
  copySelectionMarkdown,
  SelectionMenu,
} from "@beepky/ui/editor-selection-menu";
import type { RichEditorInstance } from "@beepky/ui/rich-editor";
import { useMenuCommands } from "./desktop-menu";

export function insertTable(editor: RichEditorInstance) {
  if (!editor.isActive("table"))
    editor
      .chain()
      .focus()
      .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
      .run();
}

export function Formatting({
  editor,
  register,
  mobile,
  authors,
  sticky,
}: {
  mobile?: { target?: HTMLElement | null; markdown: string };
  sticky?: () => void;
  authors?: (selection: string) => void;
  editor: RichEditorInstance;
  register: (editor: RichEditorInstance | null) => void;
}) {
  useEffect(() => {
    register(editor);
    return () => register(null);
  }, [editor, register]);
  const editorRef = useMemo(
    () => ({ current: { getEditor: () => editor } }),
    [editor],
  );
  useEffect(() => {
    if (editor.isDestroyed) return;
    const surface = editor.view.dom;
    function copy(event: KeyboardEvent) {
      if (
        (event.metaKey || event.ctrlKey) &&
        event.shiftKey &&
        event.key.toLowerCase() === "m" &&
        !editor.state.selection.empty
      ) {
        event.preventDefault();
        void copySelectionMarkdown(editor.view).catch(console.error);
      }
    }
    surface.addEventListener("keydown", copy);
    return () => surface.removeEventListener("keydown", copy);
  }, [editor]);
  function showAuthors() {
    const { from, to } = editor.state.selection;
    authors?.(editor.state.doc.textBetween(from, to, "\n"));
  }
  const selected = !editor.state.selection.empty;
  const format =
    !editor.state.selection.$from.parent.type.spec.code &&
    !editor.isActive("inlineMath") &&
    !editor.isActive("blockMath");
  const chain = () => editor.chain().focus();
  useMenuCommands({
    bold: format && (() => chain().toggleBold().run()),
    italic: format && (() => chain().toggleItalic().run()),
    strike: format && (() => chain().toggleStrike().run()),
    code: format && (() => chain().toggleCode().run()),
    paragraph: format && (() => chain().setParagraph().run()),
    "heading-1": format && (() => chain().toggleHeading({ level: 1 }).run()),
    "heading-2": format && (() => chain().toggleHeading({ level: 2 }).run()),
    "heading-3": format && (() => chain().toggleHeading({ level: 3 }).run()),
    "bullet-list": format && (() => chain().toggleBulletList().run()),
    "ordered-list": format && (() => chain().toggleOrderedList().run()),
    "task-list": format && (() => chain().toggleTaskList().run()),
    quote: format && (() => chain().toggleBlockquote().run()),
    "code-block": () => chain().toggleCodeBlock().run(),
    table: format && !editor.isActive("table") && (() => insertTable(editor)),
    "copy-markdown":
      selected &&
      (() => void copySelectionMarkdown(editor.view).catch(console.error)),
    "margin-note": selected && sticky,
    authors: selected && authors && showAuthors,
  });
  const extras = (
    <>
      {sticky && (
        <button
          aria-label="Add margin note"
          title="Add margin note"
          onClick={sticky}
        >
          <NotebookPen />
        </button>
      )}
      {authors && (
        <button
          title="Who wrote this?"
          aria-label="Who wrote this?"
          onClick={showAuthors}
        >
          <UserRoundSearch />
        </button>
      )}
    </>
  );
  return (
    <>
      {mobile === undefined ? (
        <SelectionMenu editor={editor}>{extras}</SelectionMenu>
      ) : (
        mobile.target &&
        createPortal(
          <MobileToolbar
            editor={editor}
            markdown={mobile.markdown}
            table={() => insertTable(editor)}
          >
            {extras}
          </MobileToolbar>,
          mobile.target,
        )
      )}
      <TableMenu editor={editor} />
      <DocumentOutline editorRef={editorRef} editorKey="file" />
    </>
  );
}
