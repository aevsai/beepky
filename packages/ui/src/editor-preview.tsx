import { useCallback, useLayoutEffect, useRef } from "react";
import type { Editor, JSONContent } from "@tiptap/core";
import type { Fragment, Node } from "@tiptap/pm/model";
import { diffLines, diffWordsWithSpace } from "diff";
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
  // Keep the entire first unchanged line, even if it starts with the same
  // words as a deleted paragraph. Otherwise the deletion lands mid-sentence.
  while (
    last &&
    ((last < before.length && before[before.length - last - 1] !== "\n") ||
      (last < after.length && after[after.length - last - 1] !== "\n"))
  )
    last--;
  const old = before.slice(first, before.length - last);
  const next = after.slice(first, after.length - last);
  // Anchor unchanged paragraphs before matching words. A deletion and an
  // addition on opposite sides of a kept paragraph are separate edits.
  const limits = { timeout: 10, maxEditLength: 250 };
  const lines = diffLines(old, next, limits) ?? [
    { removed: true, added: false, value: old },
    { removed: false, added: true, value: next },
  ];
  const changes: (typeof lines)[number][] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const replacement = lines[i + 1];
    if (line.removed && replacement?.added) {
      changes.push(
        ...(diffWordsWithSpace(line.value, replacement.value, limits) ?? [
          line,
          replacement,
        ]),
      );
      i++;
    } else changes.push(line);
  }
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

function proposalMarks(before: Fragment, after: Node, newText: string) {
  const marks: Decoration[] = [];
  const oldText = previewText(before);
  if (oldText === newText) {
    const range = changedRange(before, after.content);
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
      // Keep deleted paragraphs outside the surviving paragraph (or list).
      const block = value.endsWith("\n") && (!pos || newText[pos - 1] === "\n");
      let anchor = pos;
      if (block) {
        const at = after.resolve(pos);
        let depth = at.depth;
        while (depth > 1 && at.index(depth - 1) === 0) depth--;
        if (depth && !at.parentOffset) anchor = at.before(depth);
      }
      // A widget is visual only: removed text never enters the proposed file.
      marks.push(
        Decoration.widget(
          anchor,
          () => {
            const del = document.createElement("del");
            del.className = block ? "md-removed md-removed-block" : "md-removed";
            // An inline span lets the strike continue across soft line wraps.
            const strike = document.createElement("span");
            strike.textContent = text;
            strike.style.animationDuration = `${Math.min(900, Math.max(160, text.length * 3))}ms`;
            del.append(strike);
            return del;
          },
          { side: -1, key: `deleted:${block}:${text}`, marks: [] },
        ),
      );
      continue;
    }
    const end = pos + value.length;
    if (added) marks.push(Decoration.inline(pos, end, { class: "md-proposed" }));
    pos = end;
  }
  return marks;
}

const symbols = new Intl.Segmenter();
const step = 1000 / 60;
export type RevealPair = { from: number; to: number; time: number };

// Snapshots supersede each other. Keep the clock and the already visible text,
// including the unchanged suffix of an edit in the middle of a document.
export function useStreamReveal() {
  const due = useRef(0);
  const recent = useRef<RevealPair[]>([]);
  return useCallback(
    (
      before: string,
      after: string,
      paint: (edge: number, end: number, pairs: RevealPair[]) => void,
      range?: { start: number; end: number },
    ) => {
      let edge = range?.start ?? 0;
      let end = range?.end ?? after.length;
      while (edge < end && before[edge] === after[edge]) edge++;
      if (!range) {
        const offset = before.length - after.length;
        while (
          end > edge &&
          end + offset > edge &&
          before[end + offset - 1] === after[end - 1]
        )
          end--;
      }
      if (
        edge === end ||
        window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ) {
        recent.current = [];
        paint(end, end, []);
        return;
      }
      const segments = symbols.segment(after);
      edge = segments.containing(edge)!.index;
      const last = segments.containing(end - 1)!;
      end = last.index + last.segment.length;
      let frame: number;
      function tick(now: number) {
        if (now + 1 >= due.current) {
          // Allow 1 ms of frame jitter, but don't bank time between chunks.
          due.current = (now - due.current >= step ? now : due.current) + step;
          const from = edge;
          for (let i = 0; i < 2 && edge < end; i++)
            edge += segments.containing(edge)!.segment.length;
          // Keep each pair mounted for its fade, not the whole stream.
          recent.current = recent.current.filter(
            (pair) => now - pair.time < 160 && pair.to <= from,
          );
          recent.current.push({ from, to: edge, time: now });
          paint(edge, end, recent.current);
        }
        if (edge < end) frame = requestAnimationFrame(tick);
      }
      frame = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(frame);
    },
    [],
  );
}

// Keep the view and its scroll container. Restoring the immutable state also
// restores the selection, undo stack and node identities used by the serializer.
export function useEditorPreview(
  editor: Editor | null,
  content: string | JSONContent | undefined,
  streaming: boolean,
) {
  const reveal = useStreamReveal();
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
    const next = editor.schema.nodeFromJSON(json);
    const original = draft.current.doc.content;
    const previous = editor.state.doc.content;
    const change = changedRange(original, next.content);
    const text = previewText(next.content);
    // Parse and diff once per snapshot, not once per animation frame.
    const marks = DecorationSet.create(
      next,
      change ? proposalMarks(original, next, text) : [],
    );
    const paint = (edge: number, end: number, pairs: RevealPair[] = []) => {
      const { doc, tr } = editor.state;
      tr.replaceWith(0, doc.content.size, next.content);
      let visible = marks;
      if (edge < end) {
        const from = tr.steps.length;
        tr.delete(edge, end);
        const cut = tr.mapping.slice(from);
        visible = marks.map(cut, tr.doc);
        edge = cut.map(edge, -1);
      }
      if (change) {
        const pos =
          Selection.findFrom(tr.doc.resolve(edge), -1, true)?.head ?? edge;
        visible = visible.add(tr.doc, [
          ...pairs.map(({ from, to }) =>
            Decoration.inline(from, to, { "data-reveal": String(from) }),
          ),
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
        ]);
      }
      tr.setMeta("preventUpdate", true)
        .setMeta("addToHistory", false)
        .setMeta(preview, visible);
      // Intermediate frames need no toolbar or menu transaction listeners.
      if (streaming) editor.view.updateState(editor.state.apply(tr));
      else editor.view.dispatch(tr);
      editor.view.dom
        .querySelector(".md-change-end")
        ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    };
    // Follow the latest snapshot, not an earlier edit later in the file.
    const range = changedRange(previous, next.content);
    if (streaming && range)
      return reveal(previewText(previous), text, paint, range);
    const edge = range?.end ?? change?.end ?? 0;
    paint(edge, edge);
  }, [editor, content, streaming, reveal]);
}
