---
layout: ../../Guide.astro
title: Work with an agent in Beepky
description: Connect Claude, Codex or Pi. Try three edits to a walking guide, review one combined diff and choose what to publish.
---

The timetable has changed. Your guide still says the last boat leaves at **7pm**. You want to correct it to **8pm** and try adding a reminder to arrive early. Can you keep the new time if you don’t like the reminder?

## Connect your chat app

In **Beepky for desktop**, choose **Locations → Add location…**. For this example, add a practice folder called `Field notes`. Save this as `Sunset walk.md` inside it:

```markdown
# Sunset walk

## Getting back

The last boat leaves at 7pm from the west pier.
```

**Check all your Locations before connecting.** If `Field notes` and `Island guide` are both in the sidebar, the agent can read saved Markdown and CSV files in both. It may send their contents to its provider. Disconnect private folders first. The same `beepky` connection includes folders you add later.

1. Open **File actions (⋯) → Install MCP…**. MCP (Model Context Protocol) connects your chat app to Beepky’s document tools.
2. For Claude Desktop, choose **Claude Desktop → Install in Claude Desktop**. For **Claude Code**, **Codex** or **Pi**, select that app and click its install button. The optional **Install Beepky agent skill** adds instructions, not permissions.
3. Close the setup dialog. Quit and reopen your chat app, or run `/reload` in Pi.

![Install MCP with Claude Desktop selected. Field notes and Island guide share one connection.](../../../public/screens/mcp.webp)

In the chat app, ask:

> Use Beepky to read the saved copy of Sunset walk.md in Field notes. Quote the sentence about the last boat. Don’t edit anything.

Look for **“The last boat leaves at 7pm from the west pier.”** If the agent can’t find the file, try the [connection checks](#connection-checks) below.

On **Windows**, Beepky shares saved files only. Ask for the revised sentence in chat and apply it yourself. The live review below works on **macOS and Linux**.

## Check that the agent sees your unsaved draft

Open `Sunset walk.md`. Type **Bring a torch.** below the title. Don’t save it. Ask:

> Use Beepky’s `current_document` tool. Tell me the folder, filename and first sentence below the title. Don’t change anything.

You should get `Field notes`, `Sunset walk.md` and **“Bring a torch.”** That sentence exists only in your open draft. If it’s missing, check which file is open and look for **File actions → Resume MCP for this draft**.

## Three requests, one review

Send each request separately. Wait for the edit to appear, then **leave the proposal open** while you ask for the next one.

**1. Correct the time.**

> In the open Beepky draft, change the last boat’s departure from 7pm to 8pm. Use Beepky’s proposal tools only. Don’t write to disk or use Git.

Choose **Changes** in the assistant panel. Compare the proposal with your starting draft. Here, `-` marks the old line and `+` marks its replacement.

```diff
- The last boat leaves at 7pm from the west pier.
+ The last boat leaves at 8pm from the west pier.
```

**2. Try a reminder.**

> Keep the new time. Add a new line after the boat sentence: “Arrive ten minutes early.”

Choose **Preview**. The panel now says **2 edits to review**. The new time and the reminder are both highlighted.

![Two edits to review: 7pm changes to 8pm and “Arrive ten minutes early.” appears on the next line.](../../../public/screens/agent-reminder.webp)

The timetable confirms the departure time. Does it say when passengers need to arrive?

**3. Take out just the reminder.**

> Remove the reminder you just added. Keep the 8pm departure and everything else as it is.

![Three edits to review: only the time correction remains highlighted. “Bring a torch.” is unchanged.](../../../public/screens/agent-final.webp)

The panel says **3 edits to review**. Open **Changes** and you’ll find just one time correction. The reminder disappeared because it wasn’t in your starting draft or the final proposal. “Bring a torch.” is still there, but it doesn’t show up as an agent edit because you wrote it before the first request.

**Accept** and **Discard** apply to the whole proposal. The edit count isn’t a list of revisions you can undo individually. To review a change separately, finish the current review before asking for the next one.

## Check what’s on disk

Choose **Accept**. The editor now says **8pm**. Ask the agent to read the **saved copy** again. It should still say **7pm**. If you’d chosen **Discard** instead, the editor would also say 7pm and your unsaved torch reminder would still be there.

Now choose **Save** and repeat the check. The saved file says **8pm** and includes **“Bring a torch.”** If you’re working in an ordinary folder, you’re done.

## Publish just the correction

For this step, suppose `Field notes` is a [Git repository](/use-cases/what-is-git/) on a shared branch called `main`. The team’s copy still says 7pm. You also have an unfinished change in `Itinerary.csv`.

1. Remove the test sentence **Bring a torch.** and **Save** again. Publishing includes your edits as well as the agent’s.
2. If you haven’t enabled Git, add the repository root as a location. Click its name and choose **Trust Git… → Trust repository** only if you trust its contents.
3. Choose **Publish** in the document toolbar or **Publish changes…** in the location overview. Check that the branch is `main`, `Sunset walk.md` shows only the time correction and `Itinerary.csv` is unchecked.

![The Publish dialog shows 1 of 2 selected. Sunset walk.md changes 7pm to 8pm. Itinerary.csv is unchecked.](../../../public/screens/publish.webp)

**Check earlier unpublished commits, too.** They go with the push, even if you leave a file’s latest changes unchecked. Choose **Cancel** if anything should stay private. Otherwise, confirm **Publish** to record the selected changes and push them to the shared branch.

## Connection checks

- **No Beepky tools?** Look for `beepky` in your client’s MCP settings. If you see only older `documents-…` connections, run **Install MCP…** again in the updated app, then restart the client. Beepky combines its standard entries and leaves customized ones alone.
- **Wrong folder?** Ask the agent to call `list_documents` without arguments. Give it the full folder path from the results. Opening one file doesn’t share its neighbors. Beepky doesn’t share MDX through MCP.
- **Stale revision?** Ask: “Reread `current_document`. Check whether the time is already 8pm. Propose only what’s missing.”
- **Want to stop sharing unsaved edits?** Choose **File actions → Pause MCP for this draft**. Saved files remain readable. An untitled draft stays private until you choose **Share draft with MCP…** or save it in a connected folder.
- **Using another client?** For a local stdio client, choose **Custom → Install in config file…** and select an existing JSON or TOML configuration. You can also copy the command and arguments. There’s no server URL to paste into a web chat.
- **Using Ask agent on macOS?** Choose a running chat app and **Arrange windows** to put it beside Beepky. This arranges windows only. It doesn’t install MCP, send a prompt or change permissions.
