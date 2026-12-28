import { parseFrontmatter } from "astro/markdown";

const pages = import.meta.glob<string>("./Features/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
});

export const features = Object.entries(pages)
  .map(([path, page]) => {
    const { frontmatter, content } = parseFrontmatter(page);
    const { "beepky-icon": icon, order, screenshot: src, alt } = frontmatter;
    const title = content.match(/^# (.+)$/m)?.[1];
    if (!title) throw new Error(`Missing feature heading in ${path}`);
    const slug = path.split("/").pop()!.slice(0, -3);
    return { slug, title, icon, order, src, alt, content };
  })
  .sort((a, b) => a.order - b.order);
