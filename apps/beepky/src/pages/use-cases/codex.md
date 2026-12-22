---
layout: ../../Guide.astro
title: Update docs with Codex
description: Ask Codex to revise examples after a command changes, then review the proposed edits in Beepky before saving.
screenshot: review
alt: A proposed change in Beepky with Preview, Discard and Accept controls.
---

## Connect Codex to the project

In Beepky, choose **File actions → Install MCP…**, select the project folder and click **Install in Codex**. Restart Codex. The connection gives read access to saved Markdown and CSV files in that folder. On macOS and Linux, Codex can also read the open file’s unsaved edits by default.

## Open the guide you’re editing

Open the guide from the connected folder in Beepky. Give Codex the exact change and ask it to propose the update through Beepky:

> In the open Beepky draft, replace `--out` with `--output` in the export examples and flag descriptions. Leave other commands alone. Propose the edits through Beepky instead of writing to disk.

## Check the proposal

Beepky shows the formatted guide as edits arrive. Choose **Changes** to inspect the source diff or **Preview** to return. Choose **Discard** to keep your original draft or **Accept** to put the edits in the editor. Check the new examples, then **Save** to write the file.
