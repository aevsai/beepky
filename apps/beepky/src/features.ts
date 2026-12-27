export const guidePath = (path: string) =>
  `/editor/${path.slice(0, -3).toLowerCase().replaceAll(" ", "-")}/`;

// The landing page gallery and the editor's Features folder describe the same tools.
export const features = [
  {
    slug: "local-folders",
    title: "Local folders",
    icon: "folder:yellow",
    src: "/screens/folders.webp",
    alt: "Beepky editing a travel journal with local folders on the left and the document outline on the right",
    summary:
      "Open the folder you already use for a journal, blog or project. Beepky reads the files where they are, without uploading them.",
    body: `## Open a project

1. Select **+** beside **Locations** and choose a folder.
2. Expand a subfolder or use **File actions → Search locations** to find a page.
3. Open a file and choose **Pin document** in the file menu to keep it near the top of the sidebar.

Desktop Chrome and Edge can save your changes to disk. If your browser opens a copy, download your edits before closing the tab. Reconnect the folder after a reload.

Try it with [a folder of blog posts](../Use%20cases/blogs-as-code.md).`,
  },
  {
    slug: "book-view",
    title: "Book view",
    icon: "book:purple",
    src: "/screens/book.webp",
    alt: "An island guide with chapter navigation and a page outline",
    summary:
      "Read a folder of Markdown files as chapters. The chapter list takes you between files, and the outline takes you to a heading on the current page.",
    body: `## Turn a folder into a book

1. Put at least four Markdown pages directly in one folder. **Features** is an example.
2. Start each page with a title. Use filenames like \`01-arrival.md\` and \`02-trails.md\` to set the order.
3. Add a \`README.md\` for the introduction. Select the folder name to open it, or use the arrow to browse its chapters.

For a blog, choose **Newest first** from the sort icon beside the book title. Beepky uses dates like \`pubDate: 2026-06-14\` in frontmatter or a date at the start of the filename. You can also sort alphabetically by title or filename.

Use the book icon beside **Locations** to switch between page titles and filenames. See [Documentation as code](../Use%20cases/documentation-as-code.md) for a larger example.`,
  },
  {
    slug: "rich-text",
    title: "Rich text",
    icon: "pen:blue",
    src: "/screens/format.webp",
    alt: "A formatting toolbar above selected text in a journal entry",
    summary:
      "Format a paragraph as you write, then switch to Source to see the Markdown behind it. Both views edit the same document.",
    body: `## Try it on this page

Select **a few words in this sentence**. Use the toolbar to make them italic or turn them into a link.

Choose **File actions → Source**. Look for the punctuation around the words you changed. Switch back to see the result.

To keep your experiment, save a copy. You can also try a [diagram](diagrams.md) in the same file.`,
  },
  {
    slug: "writing-styles",
    title: "Writing styles",
    icon: "bookmark:purple",
    src: "/screens/settings.webp",
    alt: "Beepky’s Writing settings with a style preview and separate settings for the location and file",
    summary:
      "Try Source Serif 4 for essays, Shantell Sans for your journal or Geist Mono for project notes. Changing the style leaves the Markdown untouched.",
    body: `## One note, four styles

![“Morning train. Meet me at Gate 4.” in Default, Editorial, Handwritten and Technical.](writing-styles.webp)

## Customize a style

Open **File actions (⋯) → Settings**. Under **Writing space**, choose **Match app** or **Blueprint** as the **Space theme**. Blueprint uses a blue grid in Light mode and a black grid in Dark mode. **Writing style** sets the typeface and spacing independently of the theme. **Accent color** sets the link underline and highlights details in diagrams and formulas. **Auto** uses the page icon’s color or the theme’s default.

## Set a style for a folder or file

Choose **Edit for → This location** and set your notes folder to **Handwritten**. Then open a project plan and choose **Edit for → This document** to give it the **Technical** style. Its theme and accent still follow the folder unless you change them.

Choose **Use location settings** to reset the document or **Use app defaults** to reset the folder.

Styles apply to [rich text](rich-text.md). Source, code blocks and CSV tables keep their own fonts.`,
  },
  {
    slug: "diagrams",
    title: "Diagrams",
    icon: "diagram:green",
    src: "/screens/code.webp",
    alt: "A Mermaid route diagram above a Python code block",
    summary:
      "Describe a route or workflow in a Mermaid code block. The diagram stays in your Markdown file, so you can change it without exporting another image.",
    body: `## Change the route

Choose **File actions → Source** and find the block marked **mermaid**. Replace “Beach” with “Lighthouse”, then return to rich text to see the new stop.

\`\`\`mermaid
flowchart LR
  Ferry --> Beach --> Campsite
\`\`\`

[More about rich text](rich-text.md)`,
  },
  {
    slug: "csv-tables",
    title: "CSV tables",
    icon: "table:coral",
    src: "/screens/csv.webp",
    alt: "A seven-day hiking itinerary in an editable CSV grid",
    summary:
      "Keep a trip budget or itinerary beside your notes. Open a CSV file to edit the values in a grid instead of counting commas.",
    body: `## Plan a day hike

1. Open a CSV from [a local folder](local-folders.md), or create one from **File actions**.
2. Enter **Day**, **Trail** and **Distance** in the first row.
3. Fill in a route on the next row. Choose **Save** to keep it as a CSV you can open in a spreadsheet.

Use **Source** if you need to inspect a quoted value or a line break.`,
  },
  {
    slug: "git-history",
    title: "Git history",
    icon: "git:pink",
    src: "/screens/history.webp",
    alt: "Previous versions of a journal entry with commit messages, authors and dates",
    summary:
      "**Desktop only.** Compare a chapter with an earlier version, see who changed it and decide when to publish your own edits.",
    body: `## Review before publishing

1. Add a folder that already contains a Git repository. Only trust repositories you know, because Git hooks can run code.
2. Open the location’s Git controls and review the changed files. Save a version locally with a message describing the change.
3. Review any incoming changes before you publish to the shared repository.

Saving a file writes it to disk. Publishing shares commits with other people. [What is Git?](../Use%20cases/what-is-git.md) explains the difference.`,
  },
  {
    slug: "floating-notes",
    title: "Floating notes",
    icon: "note:teal",
    src: "/screens/small.webp",
    alt: "A packing checklist in a compact floating window",
    summary:
      "**Desktop only.** Keep a checklist or a quote in sight while you work in another window. The note stays separate from your document.",
    body: `## Keep a checklist nearby

1. Choose **Add sticky** and type a short list.
2. Open **Note options** and choose **Float on desktop**.
3. Turn on **Always on top** to keep the note visible over your other windows.

## Pin a note to a location

In the browser or desktop editor, open **Note options → Pin to location**. The sticky follows you between files in that location. Choose **Unpin from location** to keep it only on its original page. The pushpin controls whether it stays in view while scrolling.

Browser folder connections last for this tab. Find your private notes under **File actions → Saved stickies**. Download important notes before clearing site data.`,
  },
  {
    slug: "mcp-tools",
    title: "MCP tools",
    icon: "plug:peach",
    src: "/screens/mcp.webp",
    alt: "MCP setup for connecting an assistant to a selected folder",
    summary:
      "**Desktop only.** The Model Context Protocol (MCP) lets an AI assistant search a folder you choose and suggest changes for you to review.",
    body: `## Choose what to share

1. Add a folder that contains only the documents you want the assistant to access.
2. Choose **File actions → Install MCP** and follow the setup for your assistant.
3. Ask for a small change, review the proposal in Beepky, then decide whether to accept and save it.

On macOS and Linux, the assistant can also read unsaved edits by default. Choose **Pause MCP for this draft** to stop sharing those edits.

[Plan a post with Claude](../Use%20cases/claude.md) or [update docs with Codex](../Use%20cases/codex.md).`,
  },
];
