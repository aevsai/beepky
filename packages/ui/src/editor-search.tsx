import { Extension, type Editor } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

const highlights = new PluginKey<DecorationSet>("search-highlight");

export const SearchHighlightExtension = Extension.create({
  name: "searchHighlight",
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: highlights,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, old) {
            return tr.getMeta(highlights) ?? old.map(tr.mapping, tr.doc);
          },
        },
        props: { decorations: (state) => highlights.getState(state) },
      }),
    ];
  },
});

type Match = { from: number; to: number };

// A literal case-insensitive match keeps offsets in the original UTF-16 text,
// even when converting to lowercase would change the number of characters.
export function findMatches(content: Editor | string | null, query: string) {
  const matches: Match[] = [];
  const needle = query.trim();
  if (!content || !needle) return matches;
  const pattern = new RegExp(
    needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    "giu",
  );
  function scan(text: string, offset: number) {
    for (const match of text.matchAll(pattern)) {
      const from = offset + match.index;
      matches.push({ from, to: from + match[0].length });
    }
  }
  if (typeof content === "string") scan(content, 0);
  else
    content.state.doc.descendants((node, pos) => {
      if (!node.isTextblock) return;
      // Formatting boundaries do not split words. Inline atoms occupy one position.
      scan(node.textBetween(0, node.content.size, "", "\uFFFC"), pos + 1);
      return false;
    });
  return matches;
}

export function highlightMatches(
  editor: Editor,
  matches: Match[],
  index: number,
  select = false,
) {
  const active = matches[index];
  // Avoid creating hundreds of thousands of DOM spans for a one-letter query.
  const visible = matches.length > 2000 ? (active ? [active] : []) : matches;
  const decorations = visible.map((match) =>
    Decoration.inline(match.from, match.to, {
      class:
        match === active
          ? "editor-search-match editor-search-match-active"
          : "editor-search-match",
    }),
  );
  editor.view.dispatch(
    editor.state.tr.setMeta(
      highlights,
      DecorationSet.create(editor.state.doc, decorations),
    ),
  );
  if (!active || (!select && editor.isFocused)) return;
  if (select) editor.commands.setTextSelection(active);
  // The find input owns focus, so ProseMirror selection scrolling can't be used.
  editor.view.dom
    .querySelector(".editor-search-match-active")
    ?.scrollIntoView({ block: "center", inline: "nearest" });
}
