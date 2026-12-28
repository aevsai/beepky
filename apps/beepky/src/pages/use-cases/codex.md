---
layout: ../../Guide.astro
title: Update docs with Codex
description: Give Codex a small documentation change, inspect the proposed diff and save only after checking the examples.
---

You’ve renamed a command-line option. The quickstart needs the new spelling, but a migration note still needs the old one. A global replacement would erase the distinction. It might even turn `--output-format` into `--outputput-format`.

Beepky lets Codex suggest changes to the draft you’re reading, including edits you haven’t saved yet. You can compare the suggestion with your own text before it becomes part of the file. This walkthrough uses the desktop app on macOS or Linux. On Windows, you can ask Codex to read saved files through Beepky and return a suggested diff in chat instead.

## Set up a small test case

Suppose version 2 of a fictional tool called `atlas` renamed `--out` to `--output` for exports. To try the workflow without touching a project, make a folder named `Guide demo`. In Beepky, choose **Locations → Add location…** and select it. Create a Markdown file called `export.md` and paste this into **Source**:

```markdown
# Export a map

Run `atlas export --out map.png --output-format png`.
The `--out` flag sets the destination file.

## Migrating from version 1

Version 1 used `--out` to set the destination.
```

Save the file. Now add a sentence below the title, such as “Start in the folder that contains your map.” Leave that sentence **unsaved**. It’s a quick way to tell whether Codex is looking at the open draft or just the last copy on disk.

## Connect Codex to Beepky

Open **File actions (⋯) → Install MCP…**, choose **Codex** and click **Install in Codex**. Restart Codex. MCP is the connection that gives Codex access to Beepky’s document tools.

Codex can read saved Markdown and CSV files in every connected folder, including folders you add later, and may send their contents to its provider. On macOS and Linux, the open file’s unsaved edits are available by default. You can choose **Pause MCP for this draft** to stop live access without disabling saved-file reads.

Keep `export.md` open. In Codex, ask:

> Use Beepky’s `current_document` tool. Tell me the file path and the sentence immediately below the title. Don’t change anything.

Check that the path ends in `export.md` and that the reply includes your unsaved sentence. If it doesn’t, check the active file and location. If the menu offers **Resume MCP for this draft**, live access is paused.

## Ask for a proposal, not a file write

Codex may also have its own filesystem tools. Ask it to use Beepky for the edit so you can review the result before saving:

> Read the current Beepky draft again and confirm it’s export.md. In the opening section only, rename the standalone `--out` option to `--output` in the command and its description. Keep `--output-format`, the version 1 migration note and my introduction unchanged. Propose the two edits through Beepky. Don’t use shell commands or write to disk.

In a real project, tell Codex where to check the new syntax, such as the command’s help output or the relevant code change. Beepky’s MCP connection provides Markdown and CSV documents, not the project’s source code.

## Read the diff like a reviewer

Beepky highlights proposed edits in your draft as Codex writes. Choose **Changes** in the review panel to inspect the Markdown. The two lines should now read:

```markdown
Run `atlas export --output map.png --output-format png`.
The `--output` flag sets the destination file.
```

Check the parts that **shouldn’t** change, too. The version 1 note must still say `--out`, the format flag should appear exactly once and your unsaved introduction should still be there. Choose **Preview** to check that the command renders as code.

![Beepky highlights the change from --out to --output in two places, with Discard and Accept in the review panel.](../../../public/screens/review.webp)

- **Wrong section changed?** Choose **Discard**. Your original draft, including the unsaved sentence, stays in the editor. Ask for a narrower change.
- **Codex reports a stale revision?** The draft changed after Codex read it. Ask it to reread the current draft and reconsider the edit rather than replaying the old proposal.
- **The change looks right?** Choose **Accept** to put it in your draft. Then **Save** to write the file. Accepting alone doesn’t save or commit anything.

For a real command, run the updated example against the feature branch and check the output before you [submit the guide with the code](/use-cases/documentation-as-code/).
