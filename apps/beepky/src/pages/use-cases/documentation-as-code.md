---
layout: ../../Guide.astro
title: Documentation as code
description: Follow a change from a development script to the quickstart, then review the code and instructions in one pull request.
---

The README says to open `http://localhost:4321/`. Your terminal says the site is running at `http://localhost:4322/`. You follow the README and the browser can’t connect.

The README and the startup script live in the same [Git repository](/use-cases/what-is-git/). Fix them on the same branch and a reviewer can check both changes in one pull request.

## Start with the change, not the README

Here’s a sample change to the `dev` script in [Beepky’s website package](https://github.com/aevsai/beepky/blob/main/apps/beepky/package.json):

```diff
- "dev": "astro dev --port 4321",
+ "dev": "astro dev --port 4322",
```

Contributors still run `pnpm dev:beepky` from the repository root. Leave that command alone. Look for the URL on the next line.

## Find the instructions a reader will follow

Check out the feature branch in your usual Git client. In the Beepky desktop app, choose **Locations → Add location…** and select the repository root. Opening just `docs/` would leave the root `README.md` outside your search.

1. Open **View options** beside **Locations** and turn on **Documentation view**. This shows page titles instead of filenames. Open the quickstart and look for the section on running the site locally.
2. Open **Search locations**, select **Text** and search this repository for `4321`. Check the README, tutorials and troubleshooting notes. Leave historical release notes alone if they describe the old version correctly.
3. Search for `dev:beepky` as well. A page may say “open the default Astro port” without mentioning a number. Searching only for the old port would miss it.

Location search reads saved Markdown, MDX and CSV files. Check the script itself in your code editor. If a docs page is missing from search, check whether Git ignores it or a build generates it from another file.

## Make the quickstart testable

Open **File actions (⋯) → Source**. In the quickstart, change the URL from `4321` to `4322`. Here’s the corrected section:

```markdown
From the repository root, run `pnpm dev:beepky`.
Open http://localhost:4322/ and look for the “Download Beepky” button.
If that port is busy, use the local URL printed by Astro.
```

Switch back to **Editor** and read the paragraph in context. Does the preceding step tell a new contributor how to install dependencies? With the project set up, run the command in a terminal on that branch. Open the printed URL and check that the button is there. Beepky displays code examples but doesn’t execute them.

## Put the fix in the same review

**Save** writes the file to disk. If the code change is still uncommitted, use your Git client to review and commit both files together. If the code is already committed, a separate docs commit on the same branch works just as well.

To make that second commit in Beepky, choose **Location settings (⋯) → Git tools…** after saving. If you’re prompted and you know the repository, choose **Trust repository**. Check only the guide, compare the saved changes, enter a **Commit message** such as `Point the quickstart at port 4322`, then choose **Commit locally only**.

Push the branch and open or update its pull request. If your origin is on GitHub.com and you’ve signed in with the GitHub CLI, choose **Version history → More tools → GitHub → Load pull requests**. Open the pull request and expand both files under **Changed files**.

![A sample pull request in Beepky shows port 4321 changing to 4322 in both apps/beepky/package.json and README.md.](../../../public/screens/github.webp)

Check the two added lines: the script starts Astro on `4322` and the README sends readers to `4322`. If only the script changed, the next contributor would still follow the old link.
