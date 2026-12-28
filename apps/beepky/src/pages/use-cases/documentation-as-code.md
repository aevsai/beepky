---
layout: ../../Guide.astro
title: Documentation as code
description: Follow a change from a development script to the quickstart, then review the code and instructions in one pull request.
---

Imagine a new contributor follows your README. The development server starts, but the link opens an empty browser tab. Someone changed the port in the startup script and forgot to change the guide.

**Documentation as code** means the guide lives in the same [Git repository](/use-cases/what-is-git/) as the script. You can fix both on the same branch, test the instructions against that branch and merge them together. Anyone checking out an older release still gets the instructions for that release.

## Start with the change, not the README

Take a real example from [Beepky’s website](https://github.com/aevsai/beepky/tree/main/apps/beepky). The command contributors type at the repository root is `pnpm dev:beepky`. It runs the site’s `dev` script, which sets the port:

```json
"dev": "astro dev --port 4322"
```

Suppose your branch just changed that port from `4321` to `4322`. The command contributors type hasn’t changed. The URL they open next has. That distinction tells you what to look for in the docs.

## Find the instructions a reader will follow

Check out the feature branch in your usual Git client. In the Beepky desktop app, choose **Locations → Add location…** and select the repository root. Opening just `docs/` would leave the root `README.md` outside your search.

1. Open **View options** beside **Locations** and turn on **Documentation view**. This shows page titles instead of filenames. Open the quickstart and look for the section on running the site locally.
2. Open **Search locations**, select **Text** and search this repository for `4321`. Check the README, tutorials and troubleshooting notes. Leave historical release notes alone if they describe the old version correctly.
3. Search for `dev:beepky` as well. A page may say “open the default Astro port” without mentioning a number. Searching only for the old port would miss it.

Location search reads saved Markdown and CSV files. Check the script itself in your code editor. If a docs page is missing from search, check whether Git ignores it or a build generates it from another file.

## Make the quickstart testable

Open **File actions (⋯) → Source** to see the Markdown a reviewer will see. Replace a vague instruction like “start the server and open localhost” with a command, a location and an expected result:

```markdown
From the repository root, run `pnpm dev:beepky`.
Open http://localhost:4322/ and look for the “Download Beepky” button.
If that port is busy, use the local URL printed by Astro.
```

Switch back to **Editor** and read the paragraph in context. Does the preceding step tell a new contributor how to install dependencies? With the project set up, run the command in a terminal on that branch. Open the printed URL and check that the button is there. Beepky displays code examples but doesn’t execute them.

## Put the fix in the same review

**Save** writes the file to disk. If the code change is still uncommitted, use your Git client to review and commit both files together. If the code is already committed, a separate docs commit on the same branch works just as well.

To make that second commit in Beepky, choose **Location settings (⋯) → Git tools…** after saving. If you’re prompted and you know the repository, choose **Trust repository**. Check only the guide, compare the saved changes, enter a **Commit message** such as `Point the quickstart at port 4322`, then choose **Commit locally only**.

Push the branch and open or update its pull request. Give the reviewer a concrete check: “Follow the README from the repository root. Does the link open the site you just started?” With a GitHub.com origin and an authenticated GitHub CLI, you can also open **Version history → More tools → GitHub → Load pull requests** to review the change in Beepky.

![Beepky’s GitHub tab lists open pull requests and offers a New pull request option.](../../../public/screens/github.webp)
