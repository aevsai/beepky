import { useLayoutEffect, useRef } from "react";
import type { Editor, JSONContent } from "@tiptap/core";
import type { Fragment } from "@tiptap/pm/model";
import { diffWordsWithSpace } from "diff";
import {
  Plugin,
  PluginKey,
  Selection,
  type EditorState,
} from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { fileDocument } from "./lib/file-markdown";

const preview = new PluginKey<DecorationSet>("documentPreview");
const readOnly = new Plugin({
  key: preview,
  filterTransaction: (tr) => !tr.docChanged || !!tr.getMeta(preview),
  state: {
    init: () => DecorationSet.empty,
    apply: (tr, previous) => tr.getMeta(preview) ?? previous,
  },
  props: { decorations: (state) => preview.getState(state) },
});

// Keep one UTF-16 unit per ProseMirror position, including block boundaries.
function previewText(content: Fragment) {
  let result = "";
  content.descendants((node, pos) => {
    if (node.isLeaf)
      result = result.padEnd(pos, "\n") + (node.text ?? "\ufffc");
  });
  return result.padEnd(content.size, "\n");
}

export function proposalParts(before: string, after: string) {
  // Don't tokenize the whole file for a streamed append or a local edit.
  let first = 0,
    last = 0;
  while (first < before.length && before[first] === after[first]) first++;
  first = before.slice(0, first).lastIndexOf("\n") + 1;
  const limit = Math.min(before.length, after.length) - first;
  while (last < limit && before.at(-1 - last) === after.at(-1 - last)) last++;
  const line = before.indexOf("\n", before.length - last);
  last = line < 0 ? 0 : before.length - line;
  const old = before.slice(first, before.length - last);
  const next = after.slice(first, after.length - last);
  const changes = diffWordsWithSpace(old, next, {
    timeout: 10,
    maxEditLength: 250,
  }) ?? [
    { removed: true, added: false, value: old },
    { removed: false, added: true, value: next },
  ];
  const keep = (value: string) => ({ removed: false, added: false, value });
  return [
    keep(before.slice(0, first)),
    ...changes,
    keep(before.slice(before.length - last)),
  ];
}

function changedRange(before: Fragment, after: Fragment) {
  const start = before.findDiffStart(after);
  if (start === null) return;
  const { a, b } = before.findDiffEnd(after)!;
  // Repeated text can make the common prefix and suffix overlap.
  return { start, end: b + Math.max(0, start - Math.min(a, b)) };
}

function proposalMarks(before: Fragment, after: Fragment, edge: number) {
  const marks: Decoration[] = [];
  const oldText = previewText(before);
  const newText = previewText(after);
  if (oldText === newText) {
    const range = changedRange(before, after);
    if (range && range.start < range.end)
      marks.push(
        Decoration.inline(range.start, range.end, { class: "md-proposed" }),
      );
    return marks;
  }
  let pos = 0;
  for (const { added, removed, value } of proposalParts(oldText, newText)) {
    if (removed) {
      const text = value
        .replace(/^\n+|\n+$/g, "")
        .replaceAll("\ufffc", "[object]");
      if (!text) continue;
      // A widget is visual only: removed text never enters the proposed file.
      marks.push(
        Decoration.widget(
          pos,
          () => {
            const del = document.createElement("del");
            del.className = "md-removed";
            del.textContent =
              text.length > 200 ? `${text.length} characters removed` : text;
            return del;
          },
          { side: -1, key: `deleted:${text}`, marks: [] },
        ),
      );
      continue;
    }
    const end = pos + value.length;
    if (added) {
      marks.push(Decoration.inline(pos, end, { class: "md-proposed" }));
      if (pos < edge && edge <= end) {
        const line = newText.lastIndexOf("\n", edge - 1) + 1;
        if (line < edge)
          marks.push(
            Decoration.inline(Math.max(line, pos), edge, {
              class: "md-stream-tail",
            }),
          );
      }
    }
    pos = end;
  }
  return marks;
}

// Keep the view and its scroll container. Restoring the immutable state also
// restores the selection, undo stack and node identities used by the serializer.
export function useEditorPreview(
  editor: Editor | null,
  content: string | JSONContent | undefined,
) {
  const active = content !== undefined;
  const draft = useRef<EditorState | null>(null);
  useLayoutEffect(() => {
    if (!active || !editor || editor.isDestroyed) return;
    const original = (draft.current = editor.state);
    const panel = editor.view.dom.closest(".editor-document-scroll");
    const top = panel?.scrollTop;
    editor.setEditable(false, false);
    editor.registerPlugin(readOnly);
    return () => {
      draft.current = null;
      if (editor.isDestroyed) return;
      // Code highlighting can finish loading while the proposal is open.
      const plugins = editor.state.plugins.filter(
        (plugin) => plugin !== readOnly,
      );
      editor.view.updateState(original.reconfigure({ plugins }));
      editor.setEditable(true, false);
      editor.view.dispatch(editor.state.tr);
      if (panel && top !== undefined) panel.scrollTop = top;
    };
  }, [editor, active]);

  useLayoutEffect(() => {
    if (!editor || !draft.current || content === undefined) return;
    const json =
      typeof content === "string"
        ? fileDocument(content, editor.schema).content
        : content;
    const next = editor.schema.nodeFromJSON(json).content;
    const { doc, tr } = editor.state;
    tr.replaceWith(0, doc.content.size, next);
    const original = draft.current.doc.content;
    const change = changedRange(original, next);
    let marks: Decoration[] = [];
    if (change) {
      // Follow the latest snapshot, not an earlier edit later in the file.
      const edge = changedRange(doc.content, next)?.end ?? change.end;
      const pos =
        Selection.findFrom(tr.doc.resolve(edge), -1, true)?.head ?? edge;
      marks = proposalMarks(original, next, pos);
      marks.push(
        Decoration.widget(
          pos,
          () => {
            const caret = document.createElement("span");
            caret.className = "md-change-end";
            caret.setAttribute("aria-hidden", "true");
            return caret;
          },
          { key: "preview-caret" },
        ),
      );
    }
    editor.view.dispatch(
      tr
        .setMeta("preventUpdate", true)
        .setMeta("addToHistory", false)
        .setMeta(preview, DecorationSet.create(tr.doc, marks)),
    );
    editor.view.dom
      .querySelector(".md-change-end")
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [editor, content]);
}
