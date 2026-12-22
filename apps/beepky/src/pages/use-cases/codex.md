---
layout: ../../Guide.astro
title: Update docs with Codex
description: Ask Codex to revise examples after a command changes, then review the proposed edits in Beepky before saving.
screenshot: review
alt: A proposed change in Beepky with Preview, Discard and Accept controls.
---

## Connect Codex to the project

In Beepky, choose **File actions → Install MCP…**, select the project folder and click **Install in Codex**. Restart Codex. The connection gives read access to saved Markdown and CSV files in that folder. Live draft sharing is available on macOS and Linux.

## Share the guide you’re editing

Open the guide in Beepky and choose **File actions → Share draft with MCP…**. This includes unsaved edits. Give Codex the exact change and ask it to propose the update through Beepky:

> In the shared Beepky draft, replace `--out` with `--output` in the export examples and flag descriptions. Leave other commands alone. Propose the edits through Beepky instead of writing to disk.

## Check the proposal

Use **Changes** to inspect the diff or **Preview** to read the revised guide. Choose **Discard** to keep your original draft or **Accept** to put the edits in the editor. Check the new examples, then **Save** to write the file.
