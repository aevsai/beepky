---
layout: ../../Guide.astro
title: Plan a post with Claude
description: Turn field notes and a CSV timetable into a sourced outline, then catch a claim the notes don’t support.
---

Your spreadsheet says **20:15**. The sign at the west pier says **19:45**. Your draft says, “Leave the headland at 19:40 to catch the last ferry.”

Before you publish that advice, ask Claude to show which part of it your notes actually support.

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
# Pier notice
West pier sign: “Last boat 19:45”.
I didn't write down the date or which days it applies to.
```

**Ferries.csv**

```csv
day,pier,last_departure
Saturday,West,20:15
Sunday,West,19:30
```

## Connect Claude to Beepky

In Beepky, choose **Locations → Add location…** and select `Field notes`. Check your other locations first. Claude can read saved Markdown and CSV files in **every connected folder**, including those added later, and may send their contents to its provider. Disconnect private folders before continuing.

Choose **File actions (⋯) → Install MCP… → Claude Desktop → Install in Claude Desktop**. Quit and reopen Claude Desktop. Use the desktop app for this setup, not the Claude website.

On macOS and Linux, Claude can also read unsaved edits to the open document in a connected folder. **File actions → Pause MCP for this draft** pauses live access, not saved-file reads.

## Check the connection before asking for a draft

In Claude Desktop, try this first:

> Use Beepky to list the saved files in Field notes. Return only their filenames. Don’t edit anything.

Look for the three names above. If you see the wrong files, specify the full path of `Field notes` in your request. If one file is missing, make sure it’s saved inside the folder with a `.md` or `.csv` extension. If Claude can’t find Beepky at all, fully quit and reopen the desktop app after installation.

## Ask for evidence with each point

> Read the three saved files in Field notes through Beepky. Outline a short post for Saturday visitors who want to walk to the headland and catch the last ferry. For each point, give the filename and a short quote or CSV row. Label calculations separately from observations. Flag conflicting times and missing information. Don’t use outside sources or edit my files.

Compare Claude’s outline with these three checks:

- **The way out.** Follow the white markers from the harbour. `Sunset walk.md` records a start at 18:10 and arrival at 18:45. That’s 35 minutes outbound, calculated from the two timestamps.
- **The way back.** The writer used a different path and didn’t time it. There’s no evidence that the return also takes 35 minutes.
- **The last ferry.** `Ferries.csv` lists `Saturday,West,20:15`, but `Pier notice.md` says “Last boat 19:45” without a date. Neither file establishes which time is current.

## Turn the outline into a post you can stand behind

In Beepky, open **Search locations → Text**, choose `Field notes` and search for `West`. Both departure times appear together. Open `Ferries.csv` to check the day, then `Pier notice.md` to see whether you dated the sign.

![A text search for West finds Saturday,West,20:15 in Ferries.csv and “Last boat 19:45” in Pier notice.md.](../../../public/screens/search.webp)

Leaving at 19:40 gives readers either **five minutes** or **35 minutes** to reach the pier. Your notes don’t say how long the return takes. Here’s a version you can publish without guessing:

> It took us 35 minutes to reach the headland. We took a different path back and didn’t time it. Check the last sailing with the ferry operator before you set out.

Start a new **Untitled** draft for the article. It stays private from Beepky’s assistants unless you share it or save it in a connected location. When you’re ready, [turn the draft into a blog post](/use-cases/blogs-as-code/). To stop future reads of the research folder, choose **Disconnect location…** from its menu.
