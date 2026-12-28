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

type ProposalPart = {
  value: string;
  added: boolean;
  removed: boolean;
  rewrite?: boolean;
};

const limits = { timeout: 10, maxEditLength: 250 };

function replacementParts(old: string, next: string): ProposalPart[] {
  const words = diffWordsWithSpace(old, next, limits);
  if (words) {
    // A single correction stays inline. For fragmented edits, compare actual
    // words rather than letting shared spaces and punctuation anchor a rewrite.
    let kept = 0, removed = 0, added = 0, edits = 0;
    for (const part of words) {
      const size = part.value.replace(/[^\p{L}\p{N}]/gu, "").length;
      if (part.added || part.removed) edits++;
      if (part.added) added += size;
      else if (part.removed) removed += size;
      else kept += size;
    }
    if (edits < 4 || kept >= Math.min(removed, added)) return words;
  }
  return [
    { removed: true, added: false, value: old, rewrite: true },
    { removed: false, added: true, value: next },
  ];
}

export function proposalParts(before: string, after: string): ProposalPart[] {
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
  const lines = diffLines(old, next, limits) ?? [
    { removed: true, added: false, value: old },
    { removed: false, added: true, value: next },
  ];
  const changes: ProposalPart[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const replacement = lines[i + 1];
    if (line.removed && replacement?.added) {
      // Markdown list items can be adjacent lines with no blank separator.
      const from = line.value.split(/(?<=\n)/);
      const to = replacement.value.split(/(?<=\n)/);
      if (from.length === to.length && from.length <= limits.maxEditLength) {
        for (const [j, value] of from.entries())
          changes.push(...replacementParts(value, to[j]!));
      } else changes.push(...replacementParts(line.value, replacement.value));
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
  const parts = proposalParts(oldText, newText);
  for (const [index, part] of parts.entries()) {
    const { added, removed, value, rewrite } = part;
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
        // A replacement belongs inside its list item, above the new paragraph.
        while (!rewrite && depth > 1 && at.index(depth - 1) === 0) depth--;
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
    if (added)
      marks.push(
        Decoration.inline(
          pos,
          end,
          { class: "md-proposed" },
          { replacement: !!parts[index - 1]?.removed },
        ),
      );
    pos = end;
  }
  return marks;
}

// Use the browser's actual strike timeline, including delays, rather than a
// second timeout that can drift or outlive a cancelled preview.
const scheduled = new WeakSet<Animation>();
export function sequenceReview(root: Element, streaming: boolean) {
  const strikes = root.getAnimations?.({ subtree: true }).filter(
    (animation) => (animation as CSSAnimation).animationName === "md-strike",
  );
  if (!strikes?.length) return;
  let delay = 0;
  let pending = false;
  const byElement = new Map(
    strikes.map((strike) => [(strike.effect as KeyframeEffect).target, strike]),
  );
  const nodes = root.querySelectorAll(".md-removed > span, del, .md-proposed, ins");
  for (const node of nodes) {
    const strike = byElement.get(node);
    if (strike) {
      if (pending) delay += 160;
      pending = false;
      if (!scheduled.has(strike)) {
        strike.effect!.updateTiming({ delay, fill: "backwards" });
        scheduled.add(strike);
      }
      delay = Number(strike.effect!.getComputedTiming().endTime) -
        Number(strike.currentTime ?? 0);
    } else if (!streaming && delay > 0 && node.matches(".md-proposed, ins")) {
      node.animate(
        [{ opacity: 0, filter: "blur(2px)" }, { opacity: 1, filter: "blur(0)" }],
        { duration: 160, delay, fill: "backwards" },
      );
      pending = true;
    }
  }
  return Promise.allSettled(strikes.map((strike) => strike.finished));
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
      range?: { start: number; end: number; replacements?: Decoration[] },
      container?: Element | null,
    ) => {
      let edge = range?.start ?? 0;
      let end = range?.end ?? after.length;
      const replacements = range?.replacements ?? [];
      if (replacements.length) {
        // Hide shared letters and punctuation with the rest of the replacement.
        edge = Math.min(edge, replacements[0]!.from);
        const last = replacements.at(-1)!;
        end = Math.max(end, last.from + after.slice(last.from, last.to).trimEnd().length);
      } else {
        while (edge < end && before[edge] === after[edge]) edge++;
      }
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
      let cancelled = false;
      const stops = replacements
        .map((mark) => mark.from)
        .filter((pos) => pos > edge && pos < end);
      function afterStrike(now: number) {
        const strike = container && sequenceReview(container, true);
        if (!strike) return tick(now);
        void strike.then(() => {
          if (!cancelled) frame = requestAnimationFrame(tick);
        });
      }
      function tick(now: number) {
        if (now + 1 >= due.current) {
          // Allow 1 ms of frame jitter, but don't bank time between chunks.
          due.current = (now - due.current >= step ? now : due.current) + step;
          const from = edge;
          const stop = stops[0] ?? end;
          for (let i = 0; i < 2 && edge < stop; i++)
            edge += segments.containing(edge)!.segment.length;
          // Keep each pair mounted for its fade, not the whole stream.
          recent.current = recent.current.filter(
            (pair) => now - pair.time < 160 && pair.to <= from,
          );
          recent.current.push({ from, to: edge, time: now });
          paint(edge, end, recent.current);
          if (stops.length && edge >= stop) {
            stops.shift();
            frame = requestAnimationFrame(afterStrike);
            return;
          }
        }
        if (edge < end) frame = requestAnimationFrame(tick);
      }
      // Mount the deletion first. Later snapshots join its existing animation.
      if (container && end - edge > after.length - before.length)
        paint(edge, end, []);
      frame = requestAnimationFrame(afterStrike);
      return () => {
        cancelled = true;
        cancelAnimationFrame(frame);
      };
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
    if (streaming && range) {
      const before = previewText(previous);
      const replacing = before !== text &&
        range.end - range.start > text.length - before.length;
      const replacements = replacing
        ? marks
            .find(range.start, range.end, (spec) => spec.replacement)
            .sort((a, b) => a.from - b.from)
        : [];
      return reveal(
        before, text, paint, { ...range, replacements }, editor.view.dom,
      );
    }
    const edge = range?.end ?? change?.end ?? 0;
    paint(edge, edge);
    sequenceReview(editor.view.dom, streaming);
  }, [editor, content, streaming, reveal]);
}
