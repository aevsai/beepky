---
layout: ../../Guide.astro
title: Blogs as code
description: Already write your blog in Markdown or MDX? See where Beepky fits between your first draft and your next Git push.
---

You open your code editor to finish a blog post. You see the files for your site, a test you need to fix and six open tabs. All you want to do is read the story and write a better ending.

Open your blog folder in Beepky instead. You can read your posts by title, see photos next to the text and work offline. Keep the same files, the same Git history and the same way to publish.

Where you start depends on the files you use:

- **Markdown (`.md` or `.markdown`):** Open the post in Beepky and edit it where it is. There’s no need to import or export it.
- **MDX (`.mdx`):** Open the post in [Source mode](#what-if-your-blog-uses-mdx). You can edit your words and see the code for maps, charts and videos in the same file.

## Open your blog, not just one post

In Beepky, choose **Locations → Add location…**. Pick the folder that holds both your posts and your photos. For example, if your site looks like this, choose `my-site`:

```text
my-site/
  src/content/blog/
    first-ferry.md
    sunset-walk.md
  public/photos/
    sunset.jpg
```

Open **View options** beside **Locations** and turn on **Documentation view**. Instead of `first-ferry.md`, you might see “The first ferry to the island”. Beepky looks for the `title` at the top of the file or a heading that starts with `#`.

Can’t remember which post had the story about the last boat? Open **Search locations**, choose **Text** and search for `last boat`. You can read a few words around each match before you open a post.

## Write in one view, check the file in another

Let’s say you’re working on `sunset-walk.md`. Open it in **Editor** and read it from the start. Use the outline to jump to the last section. Write your new ending there.

Choose **File actions (⋯) → Source** to see the Markdown. Here’s what the end of the post might look like:

```markdown
## The last boat home

We could see the last boat from the beach.
For once, we were glad we had missed it.

![Two boats in the evening sun](../../../public/photos/sunset.jpg)
```

Switch back to **Editor** to see the photo in the story. You’re looking at the same file in both views.

**Photo missing?** Your site may use `/photos/sunset.jpg`. A web browser knows where the site starts. Beepky looks for a file on your computer. In this example, `../../../` goes up three folders from `blog` to `my-site`. From there, `public/photos/sunset.jpg` leads to the photo.

Check that your site supports this kind of link before you change it. If your site needs `/photos/sunset.jpg`, keep that link and check the photo in your site preview.

## Change the title without changing the address

Maybe the post started as “A sunset walk”. Now the best part is the missed boat. You want a new title, but people already have a link to the post.

Open **File actions → Metadata…**. This shows the details at the top of your post, often called *frontmatter*. Here’s an example:

```yaml
title: "A sunset walk"
slug: sunset-walk
pubDate: 2026-06-14
tags: [island, walking]
```

Change `title` to `Why we missed the last boat`. Leave the filename and `slug` alone. Many blogs use one of them for the web address. Other blogs use the title itself, so check the old link in your site preview.

Use **Edit YAML** if you want to change the list of tags. Keep the field names your blog already uses. Choose **Apply** to update the draft, then **Save** to write the file.

![Beepky’s Metadata panel shows the post title, slug and publication date.](../../../public/screens/metadata.webp)

## What if your blog uses MDX?

Open `sunset-walk.mdx` in Beepky. It opens in **Source** only. You see the text and the code together. For example, your post might look like this:

```mdx
import RouteMap from './RouteMap.jsx'

## Our walk

We started at the beach.

<RouteMap stops={['Beach', 'Pier']} />
```

Change “We started at the beach” to “We left the beach just before sunset”. Keep the `import` line and the `<RouteMap />` code in place. Choose **Save**. You don’t need a second file.

Beepky doesn’t run the code or draw the map. Open your site preview to see the new sentence above the map and check that the map still works.

## Check what will go live

**Save** in Beepky changes the file on your computer. It doesn’t publish the post. Before you push, open your usual site preview and follow the link from the blog home page. Look for the new title, the photo and the last paragraph.

Then check the changes in Git. For a Markdown post, you should see the `.md` file you edited. For an MDX post, check that only the words you meant to change are different. If you added a photo, include it in the same commit. A photo can look fine on your computer and still be missing from the live site.

Push or open a pull request as you normally do. You don’t need to change how your blog goes online to change where you write.
