---
layout: ../../Guide.astro
title: Blogs as code
description: Already write your blog in Markdown or MDX? See where Beepky fits between your first draft and your next Git push.
---

Last week you sent readers a link to `/blog/sunset-walk/`. Today you’ve written a better ending, and “A sunset walk” no longer fits. You want to call the post “Why we missed the last boat” without breaking that link.

Open the Markdown file in your site’s repository. If your post has an `.mdx` extension, [edit it in Source mode](#what-if-your-blog-uses-mdx).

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

Open `sunset-walk.md` in **Editor**. Use the outline to jump to **The last boat home** and replace the old ending.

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

Open **File actions → Metadata…**. This site uses the `slug` field at the top of the file to build each post’s address. Here’s the original *frontmatter*:

```yaml
title: "A sunset walk"
slug: sunset-walk
pubDate: 2026-06-14
tags: [island, walking]
```

Change only `title` to `Why we missed the last boat`. Check that `slug` still says `sunset-walk`.

![The Metadata panel shows the new title “Why we missed the last boat” and the unchanged slug sunset-walk before Apply.](../../../public/screens/metadata.webp)

Choose **Apply**. If the post also has a `# A sunset walk` heading in the body, edit that separately. **Save**, then open last week’s link in your site preview. Here’s what you should see on this site:

- **Before:** `/blog/sunset-walk/` → A sunset walk
- **After:** `/blog/sunset-walk/` → Why we missed the last boat

If the old link returns a 404, check how your site builds URLs before publishing. Some sites use the title or filename instead of `slug`.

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

Push or open a pull request as you normally do. After your site deploys, open the link you sent last week one more time.
