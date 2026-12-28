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
import { Selection } from "@tiptap/pm/state";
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
} from "./lib/file-embed";
import { EditorBlockMath, EditorInlineMath } from "./lib/editor-math";
import {
  editorHtmlToMarkdown,
  editorMarkdownToHtml,
} from "./lib/editor-markdown";

export type RichEditorInstance = Editor;

export interface RichEditorProps {
  /** Markdown content. */
  content?: string;
  /** Called with markdown whenever the document changes. */
  onChange?: (markdown: string) => void;
  /** Editable files are uncontrolled; read-only previews follow content updates. */
  preserveSource?: boolean;
  /** Change only when another view has edited this file. */
  sourceRevision?: number;
  /** Bring the block containing this Markdown offset into view in a preview. */
  revealOffset?: number;
  /** Optional host syntax highlighter in place of StarterKit's plain code block. */
  codeBlock?: Node;
  ariaLabel?: string;
  editable?: boolean;
  placeholder?: string;
  autoFocus?: boolean | "start";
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
  revealOffset,
  codeBlock,
  ariaLabel,
  editable = true,
  placeholder = "Start writing…",
  autoFocus = false,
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
              /^(?!\/)[^:\s\\?#]+\.(?:md|markdown|mdx|csv)(?:[?#][^:\s\\]*)?$/i.test(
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
        if (!source) return false;
        const { schema, tr } = view.state;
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
    if (revealOffset !== undefined && file.current) {
      const index = file.current.blockAt(revealOffset);
      editor.view.dom.children[index]?.scrollIntoView?.({ block: "nearest" });
    }
  }, [editor, editable, preserveSource, content, sourceRevision, revealOffset]);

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
