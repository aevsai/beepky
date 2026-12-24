import { useEffect, useMemo } from "react";
import { NotebookPen, UserRoundSearch } from "@beepky/ui/icons";
import { DocumentOutline } from "@beepky/ui/document-outline";
import { TableMenu } from "@beepky/ui/table-menu";
import {
  copySelectionMarkdown,
  SelectionMenu,
} from "@beepky/ui/editor-selection-menu";
import type { RichEditorInstance } from "@beepky/ui/rich-editor";

export function Formatting({
  editor,
  register,
  authors,
  sticky,
}: {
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
  return (
    <>
      <SelectionMenu editor={editor}>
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
            onClick={() => {
              const { from, to } = editor.state.selection;
              authors(editor.state.doc.textBetween(from, to, "\n"));
            }}
          >
            <UserRoundSearch />
          </button>
        )}
      </SelectionMenu>
      <TableMenu editor={editor} />
      <DocumentOutline editorRef={editorRef} editorKey="file" />
    </>
  );
}
