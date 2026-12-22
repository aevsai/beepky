export const editorListConformanceFixtures = [
  {
    name: "nested checkboxes",
    markdown:
      "- [ ] Parent\n  - [x] Child\n    - [ ] Grandchild\n- [ ] Sibling",
    selector:
      'ul[data-type="taskList"] > li > div > ul[data-type="taskList"] > li[data-checked="true"] > div > ul[data-type="taskList"] > li[data-checked="false"] > div > p',
    text: "Grandchild",
  },
  {
    name: "bullets inside a checkbox",
    markdown: "- [ ] Parent\n  - Child\n    - Grandchild",
    selector:
      'ul[data-type="taskList"] > li > div > ul:not([data-type]) > li > ul:not([data-type]) > li > p',
    text: "Grandchild",
  },
  {
    name: "numbered items inside a checkbox",
    markdown: "- [x] Parent\n  3. Child\n  4. Sibling",
    selector:
      'ul[data-type="taskList"] > li > div > ol[start="3"] > li:first-child > p',
    text: "Child",
  },
  {
    name: "checkbox inside a bullet",
    markdown: "- Parent\n  - [x] Child",
    selector:
      'ul:not([data-type]) > li > ul[data-type="taskList"] > li[data-checked="true"] > div > p',
    text: "Child",
  },
  {
    name: "ordinary list before a checklist",
    markdown: "- Ordinary\n\nParagraph\n\n- [ ] Task",
    selector: "ul:not([data-type]) > li > p",
    text: "Ordinary",
  },
  {
    name: "mixed siblings",
    markdown: "- Ordinary\n- [x] Task\n- Ordinary again",
    selector:
      'ul:not([data-type]) + ul[data-type="taskList"] + ul:not([data-type]) > li > p',
    text: "Ordinary again",
  },
  {
    name: "loose checklist",
    markdown:
      "- [ ] Parent\n\n  Continuation\n\n  - [x] Child\n\n- [ ] Sibling",
    selector:
      'ul[data-type="taskList"] > li > div > ul[data-type="taskList"] > li[data-checked="true"] > div > p',
    text: "Child",
  },
] as const;

export const editorMarkdownConformanceFixture = {
  markdown: [
    "# Shared editor contract",
    "",
    "Budget is $50 and tax is $5.",
    "",
    "Area is $\\pi r^2$.",
    "",
    "Escaped \\$20 and \\$4 stay literal.",
    "",
    "Use `$HOME` and `$PATH`.",
    "",
    "Placeholder %%INLINEMATH0%% stays text.",
    "",
    "$$",
    "E = mc^2",
    "$$",
  ].join("\n"),
  literalText: [
    "Budget is $50 and tax is $5.",
    "Escaped $20 and $4 stay literal.",
    "$HOME",
    "$PATH",
    "%%INLINEMATH0%% stays text.",
  ],
  inlineLatex: "\\pi r^2",
  blockLatex: "E = mc^2",
  blockMathInput: {
    accepted: "$$E = mc^2$$ ",
    rejected: "Prose $$E = mc^2$$ ",
  },
} as const;
