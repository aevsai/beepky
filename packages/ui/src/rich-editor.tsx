import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
import {
  EditorContent,
  useEditor,
  useEditorState,
  type Editor,
} from "@tiptap/react";

import StarterKit from "@tiptap/starter-kit";
import type { Node } from "@tiptap/core";
import { Selection, TextSelection } from "@tiptap/pm/state";
import { closeHistory } from "@tiptap/pm/history";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import Placeholder from "@tiptap/extension-placeholder";
import Typography from "@tiptap/extension-typography";
import { Table } from "@tiptap/extension-table";
import { TableRow } from "@tiptap/extension-table-row";
import { TableCell } from "@tiptap/extension-table-cell";
import { TableHeader } from "@tiptap/extension-table-header";
import "katex/dist/katex.min.css";

import { cn } from "./cn";
import { SearchHighlightExtension } from "./editor-search";
import {
  fileDocument,
  FileReference,
  SourceBlock,
  fencedScript,
} from "./lib/file-markdown";
import { FileEmbed, FileHtmlBlock } from "./lib/file-embed";
export {
  FileImageLoader,
  FileImageTools,
  prepareFileImages,
  imageAttrs,
} from "./lib/file-embed";
import { EditorBlockMath, EditorInlineMath } from "./lib/editor-math";
import {
  editorHtmlToMarkdown,
  editorMarkdownToHtml,
} from "./lib/editor-markdown";
import { mediaEmbed } from "./lib/media-embed";

export type RichEditorInstance = Editor;

// Handle the native change before TaskItem's node view toggles and focuses the
// editor. Moving the whole item in one transaction keeps children and undo intact.
function sortCheckedTasks(editor: Editor) {
  const { view } = editor;
  function toggle(event: Event) {
    const input = event.target;
    if (!editor.isEditable || !(input instanceof HTMLInputElement)) return;
    const row = input.closest('li[data-type="taskItem"]');
    if (!row || input.parentElement?.parentElement !== row) return;
    const { doc, selection } = view.state;
    const pos = view.posAtDOM(row, 0) - 1;
    const item = doc.nodeAt(pos);
    const $pos = doc.resolve(pos);
    if (item?.type.name !== "taskItem" || $pos.parent.type.name !== "taskList")
      return;
    event.stopPropagation();
    const tr = closeHistory(view.state.tr);
    const checked = input.checked;
    const attrs = { ...item.attrs, checked };
    let dest = $pos.end() - item.nodeSize;
    if (!checked) {
      dest = $pos.start();
      for (let i = 0; i < $pos.index(); i++) {
        const sibling = $pos.parent.child(i);
        if (sibling.attrs.checked) break;
        dest += sibling.nodeSize;
      }
    }
    if (dest === pos) tr.setNodeMarkup(pos, undefined, attrs);
    else {
      tr.delete(pos, pos + item.nodeSize).insert(
        dest,
        item.type.create(attrs, item.content, item.marks),
      );
      if (
        selection instanceof TextSelection &&
        selection.from > pos &&
        selection.to < pos + item.nodeSize
      ) {
        tr.setSelection(
          TextSelection.create(
            tr.doc,
            dest + selection.anchor - pos,
            dest + selection.head - pos,
          ),
        );
      }
    }
    view.dispatch(tr);
  }
  view.dom.addEventListener("change", toggle, true);
  return () => view.dom.removeEventListener("change", toggle, true);
}

export interface RichEditorProps {
  /** Markdown content. */
  content?: string;
  /** Called with markdown whenever the document changes. */
  onChange?: (markdown: string) => void;
  /** Editable files are uncontrolled; read-only previews follow content updates. */
  preserveSource?: boolean;
  /** Change only when another view has edited this file. */
  sourceRevision?: number;
  /** Optional host syntax highlighter in place of StarterKit's plain code block. */
  codeBlock?: Node;
  ariaLabel?: string;
  editable?: boolean;
  placeholder?: string;
  autoFocus?: boolean | "start";
  sortTasks?: boolean;
  /** Defer editor creation until mount when used inside a Suspense boundary. */
  immediatelyRender?: boolean;
  className?: string;
  /** Optional controls, updated with the document and selection. */
  renderToolbar?: (editor: Editor) => ReactNode;
}

/**
 * Shared TipTap rich text editor. Mirrors the desktop editor's core extension
 * set (StarterKit, Typography, task lists, tables) and speaks markdown on both
 * sides so notes/documents round-trip identically across desktop and mobile.
 */
export function RichEditor({
  content = "",
  onChange,
  preserveSource = false,
  sourceRevision,
  codeBlock,
  ariaLabel,
  editable = true,
  placeholder = "Start writing…",
  autoFocus = false,
  sortTasks = false,
  immediatelyRender,
  className,
  renderToolbar,
}: RichEditorProps) {
  const file = useRef<ReturnType<typeof fileDocument> | null>(null);
  const extensions = useMemo(
    () => [
      ...(preserveSource
        ? [
            SourceBlock,
            FileReference,
            FileEmbed,
            FileHtmlBlock,
            SearchHighlightExtension,
          ]
        : []),
      StarterKit.configure({
        heading: { levels: preserveSource ? [1, 2, 3, 4, 5, 6] : [1, 2, 3] },
        ...(preserveSource && {
          link: {
            openOnClick: false,
            // Some relative paths (e.g. guides/01-install.md) fail TipTap's URI check.
            isAllowedUri: (url, { defaultValidate }) =>
              defaultValidate(url) ||
              /^(?!\/)[^:\s\\?#]+\.(?:md|markdown|mdx|csv|canvas)(?:[?#][^:\s\\]*)?$/i.test(
                url,
              ),
          },
        }),
        codeBlock: codeBlock
          ? false
          : { HTMLAttributes: { class: "editor-code-block" } },
      }),
      ...(codeBlock ? [codeBlock] : []),
      Typography,
      TaskList.configure({ HTMLAttributes: { class: "task-list" } }),
      TaskItem.configure({
        nested: true,
        HTMLAttributes: { class: "task-item", "data-type": "taskItem" },
      }),
      Table.configure({
        resizable: false,
        renderWrapper: preserveSource,
        HTMLAttributes: { class: "editor-table" },
      }),
      TableRow,
      TableCell,
      TableHeader,
      EditorInlineMath.configure({ katexOptions: { throwOnError: false } }),
      EditorBlockMath.configure({
        katexOptions: { throwOnError: false, displayMode: true },
      }),
      Placeholder.configure({
        placeholder,
        emptyEditorClass: "is-editor-empty",
      }),
    ],
    [placeholder, preserveSource, codeBlock],
  );

  const editor = useEditor({
    immediatelyRender,
    extensions,
    content: preserveSource ? "" : editorMarkdownToHtml(content),
    onBeforeCreate: ({ editor }) => {
      if (!preserveSource) return;
      file.current = fileDocument(content, editor.schema);
      editor.options.content = file.current.content;
    },
    editable,
    autofocus: autoFocus === true ? "end" : false,
    editorProps: {
      handlePaste(view, event) {
        if (!preserveSource || view.state.selection.$from.parent.type.spec.code)
          return false;
        const source = event.clipboardData?.getData("text/plain");
        const raw = (
          source || event.clipboardData?.getData("text/html")
        )?.trimEnd();
        const { schema, tr, selection } = view.state;
        const paragraph = selection.$from.parent;
        const standalone =
          paragraph.type.name === "paragraph" &&
          selection.$from.sameParent(selection.$to) &&
          selection.to - selection.from === paragraph.content.size;
        if (
          raw &&
          (standalone || /^ {0,3}<iframe\s/i.test(raw)) &&
          mediaEmbed(raw)
        ) {
          const block = schema.node("fileHtmlBlock", { raw, html: raw });
          view.dispatch(tr.replaceSelectionWith(block, false).scrollIntoView());
          return true;
        }
        if (!source) return false;
        const node = fencedScript(source.replace(/\r\n?/g, "\n"), schema);
        if (!node) return false;
        view.dispatch(tr.replaceSelectionWith(node, false).scrollIntoView());
        // A caret inside the fence forces code view. StarterKit has now added
        // the trailing paragraph if the diagram was pasted at the end.
        const { $from } = view.state.selection;
        if (
          node.attrs.language?.toLowerCase() === "mermaid" &&
          $from.parent === node
        ) {
          const after = Selection.findFrom(
            view.state.doc.resolve($from.after()),
            1,
            true,
          );
          if (after)
            view.dispatch(view.state.tr.setSelection(after).scrollIntoView());
        }
        return true;
      },
      attributes: {
        class: "rich-editor-surface focus:outline-none",
        ...(ariaLabel ? { "aria-label": ariaLabel } : {}),
      },
    },
    onCreate: ({ editor }) => {
      file.current?.bind(editor.state.doc);
      if (autoFocus === "start" && editor.isEditable) editor.view.focus();
    },
    onUpdate: ({ editor }) => {
      onChange?.(
        file.current?.serialize(editor.state.doc) ??
          editorHtmlToMarkdown(editor.getHTML()),
      );
    },
  });

  useEffect(() => {
    if (editor && sortTasks) return sortCheckedTasks(editor);
  }, [editor, sortTasks]);

  useEditorState({
    editor,
    selector: ({ transactionNumber }) =>
      renderToolbar ? transactionNumber : null,
  });

  // Local keystrokes must not round-trip through the Markdown parser. Only
  // explicit external edits and streaming read-only previews replace content.
  const loaded = useRef({ content, sourceRevision });
  useLayoutEffect(() => {
    if (!editor || !preserveSource) return;
    if (
      editable
        ? loaded.current.sourceRevision !== sourceRevision
        : loaded.current.content !== content
    ) {
      loaded.current = { content, sourceRevision };
      file.current = fileDocument(content, editor.schema);
      editor
        .chain()
        .setMeta("addToHistory", false)
        .setContent(file.current.content, { emitUpdate: false })
        .run();
      file.current.bind(editor.state.doc);
    }
  }, [editor, editable, preserveSource, content, sourceRevision]);

  // Apply *external* content changes only. While the editor is focused the user
  // is typing, and the incoming `content` is just our own onChange echoing back
  // (a render behind) — re-applying it would reset the doc and scramble input.
  // When unfocused we compare against the editor's real content and only reset
  // if it genuinely differs, so programmatic updates still land.
  useEffect(() => {
    if (!editor || editor.isFocused || preserveSource) return;
    const current = editorHtmlToMarkdown(editor.getHTML());
    if (content === current) return;
    editor.commands.setContent(editorMarkdownToHtml(content), {
      emitUpdate: false,
    });
  }, [content, editor, preserveSource]);

  useEffect(() => {
    editor?.setEditable(editable, false);
  }, [editable, editor]);

  if (!editor) return null;

  return (
    <>
      {renderToolbar?.(editor)}
      <EditorContent editor={editor} className={cn("rich-editor", className)} />
    </>
  );
}

export default RichEditor;
