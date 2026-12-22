---
layout: ../../Guide.astro
title: Plan a post with Claude
description: Turn field notes and a CSV timetable into a sourced outline, then catch a claim the notes don’t support.
---

You want to write about a sunset walk. Your journal describes the route, a spreadsheet lists ferry times and a second note says the last boat leaves earlier. Can you promise readers they’ll get back in time?

Claude Desktop can compare those files without you pasting each one into a chat. Beepky gives you a place to check the original passages and write the post. The useful result here is an outline that separates what you saw from what you still need to verify.

## Start with three small files

Try this with a new folder called `Field notes`. These are fictional examples. Save the first two as Markdown and the third as a CSV. You can substitute your own research later.

**Sunset walk.md**

```markdown
# Sunset walk
On Saturday we left the harbour at 18:10.
We followed the white markers and reached the headland at 18:45.
We took a different path back. I forgot to time it.
```

**Pier notice.md**

```markdown
# Notice at the west pier
The handwritten sign said “Last boat 19:45”.
I didn't write down the date or which days it applies to.
```

**Ferries.csv**

```csv
day,pier,last_departure
Saturday,West,20:15
Sunday,West,19:30
```

## Give Claude access to this folder

In Beepky, choose **Locations → Add location…** and select `Field notes`. Open **File actions (⋯) → Install MCP…**. MCP is the connection Claude Desktop uses to list, search and read documents through Beepky.

Check the **Location** path, select **Claude Desktop** and choose **Install in Claude Desktop**. Quit and reopen Claude Desktop so it loads the connection. Use the desktop client for this setup, not the Claude website.

**What you’re sharing:** Claude can read saved Markdown and CSV files throughout the selected folder and may send their contents to its provider. On macOS and Linux, it can also read unsaved edits to the open file in that location by default. **File actions → Pause MCP for this draft** pauses live access, not saved-file reads. Keep unrelated notes outside the connected folder.

## Check the connection before asking for a draft

In Claude Desktop, try this first:

> Use Beepky to list the saved files in Field notes. Return only their filenames. Don’t edit anything.

Look for the three names above. If you see the wrong files, check the selected location. If one file is missing, make sure it’s saved inside the folder with a `.md` or `.csv` extension. If Claude can’t find Beepky at all, fully quit and reopen the desktop app after installation.

## Ask for evidence with each point

> Read the three saved files in Field notes through Beepky. Outline a short post for Saturday visitors who want to walk to the headland and catch the last ferry. For each point, give the filename and a short quote or CSV row. Label calculations separately from observations. Flag conflicting times and missing information. Don’t use outside sources or edit my files.

A useful answer should give you something like this:

- **The way out.** Follow the white markers from the harbour. `Sunset walk.md` records a start at 18:10 and arrival at 18:45. That’s 35 minutes outbound, calculated from the two timestamps.
- **The way back.** The writer used a different path and didn’t time it. There’s no evidence that the return also takes 35 minutes.
- **The last ferry.** `Ferries.csv` lists `Saturday,West,20:15`, but `Pier notice.md` says “Last boat 19:45” without a date. Neither file establishes which time is current.

## Turn the outline into a post you can stand behind

In Beepky, open **Search locations → Text** and look up `19:45` and `20:15` separately. Open each result and read the surrounding note or CSV row. A citation can be accurate while the conclusion drawn from it is wrong.

![Text search for “harbour” in Beepky, with matching passages from two Markdown notes.](../../../public/screens/search.webp)

Instead of “Leave the headland at 19:40 to catch the last ferry,” you can now write: “It took us 35 minutes to reach the headland. We returned by a different path.” Keep the timetable out of the post until you confirm it with the operator.

Start a new **Untitled** draft for the article. It stays private from Beepky’s assistants unless you share it or save it in a connected location. When you’re ready, [turn the draft into a blog post](/use-cases/blogs-as-code/). To stop future reads of the research folder, choose **Disconnect location…** from its menu.
