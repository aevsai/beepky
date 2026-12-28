---
beepky-icon: "diagram:green"
order: 5
screenshot: /screens/code.webp
alt: "A Mermaid route diagram above a Python code block"
---

# Diagrams

Describe a route or workflow in a Mermaid code block. The diagram stays in your Markdown file, so you can change it without exporting another image.

## Change the route

Choose **File actions → Source** and find the block marked **mermaid**. Replace “Beach” with “Lighthouse”, then return to rich text to see the new stop.

```mermaid
flowchart LR
  Ferry --> Beach --> Campsite
```

[More about rich text](rich-text.md)

[← All features](../README.md#features)
