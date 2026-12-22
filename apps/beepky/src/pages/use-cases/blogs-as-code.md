---
layout: ../../Guide.astro
title: Blogs as code
description: Draft posts in your site’s Markdown folder, edit YAML frontmatter and publish through your existing site build.
screenshot: metadata
alt: Beepky’s Metadata panel with editable YAML fields for a Markdown post.
---

## Start from a published post

Add your site repository as a location in Beepky. Open a post in a folder such as `src/content/blog/` and use **Save as…** to make a new file, for example `a-weekend-by-the-lake.md`. This keeps the fields your site expects.

## Give the post its own metadata

Choose **File actions → Metadata…** to change the title, date and any custom slug. Use **Edit YAML** for lists such as tags. Apply the changes, replace the old text and check that relative image links point to the right photos.

## Preview before publishing

Save the file and run your site’s usual preview command. Check the post URL, byline and images in the site template. Commit the post and any new photos together, then publish through your usual Git workflow.
