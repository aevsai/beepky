import { InputRule } from "@tiptap/core";
import { BlockMath, InlineMath } from "@tiptap/extension-mathematics";

// A trailing space confirms the closing delimiter, avoiding conversion while a
// user is still typing a second currency value such as "$50 and $5".
export const editorBlockMathInputPattern = /^\$\$(.+)\$\$ $/;
export const editorInlineMathInputPattern =
  /(?<![$\\])\$([^\s$\n](?:[^$\n]*[^\s$\n])?)\$ $/;

export const EditorBlockMath = BlockMath.extend({
  addInputRules() {
    return [
      new InputRule({
        find: editorBlockMathInputPattern,
        handler: ({ state, range, match }) => {
          const latex = match[1]?.trim() ?? "";
          state.tr.replaceWith(
            range.from,
            range.to,
            this.type.create({ latex }),
          );
        },
      }),
    ];
  },
  addKeyboardShortcuts() {
    return {
      Enter: ({ editor }) => {
        const { $from } = editor.state.selection;
        const match = $from.parent.textContent.match(/^\$\$([^$]+)\$\$$/);
        if (!match) return false;

        editor
          .chain()
          .selectParentNode()
          .deleteSelection()
          .insertContent({
            type: "blockMath",
            attrs: { latex: match[1]?.trim() ?? "" },
          })
          .run();
        return true;
      },
    };
  },
});

export const EditorInlineMath = InlineMath.extend({
  addInputRules() {
    return [
      new InputRule({
        find: editorInlineMathInputPattern,
        handler: ({ state, range, match }) => {
          const latex = match[1]?.trim() ?? "";
          const { tr } = state;
          tr.replaceWith(range.from, range.to, this.type.create({ latex }));
          tr.insertText(" ", range.from + 1);
        },
      }),
    ];
  },
});
