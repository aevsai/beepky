# Welcome to Beepky

👋 Hi! This is a Markdown note you can edit. Let’s make a cup of coffee while you try it out.

## ☕ Your morning brew

- [ ] Pick a coffee: **Ethiopian light roast**.
- [ ] Weigh out 18 g of beans.
- [ ] Put on your favorite song.

Check a box or replace the coffee with your favorite. Choose **⋯ → Source** to see what changed, then **Editor** to come back.

## 🎨 Sketch the steps

```mermaid
flowchart LR
  A[Grind] --> B[Brew] --> C[Enjoy]
  style A fill:#ffe4ad,stroke:#bf7924,color:#563208
  style B fill:#e4d8ff,stroke:#9270cf,color:#402369
  style C fill:#bcf3dc,stroke:#33947c,color:#134e40
```

Choose **Show code**, change `Enjoy` to `Share`, then choose **Show diagram**.

## 🧮 How much water?

For every gram of coffee, use 15 grams of water. Here’s the recipe in LaTeX:

$$
18\,\text{g} \times 15 = 270\,\text{g}
$$

And here it is in JavaScript:

```js
const water = grams => grams * 15;
console.log(`${water(18)} g of water`);
```

Beepky highlights the code without running it.

## 📝 Write your own note

Choose **New document** for a blank page or **Open file** to edit a single Markdown or CSV file. Want to keep this recipe? Choose **⋯ → Save as…** and pick a folder.

## 📂 Open a folder

A **location** is a folder you can browse and search in Beepky. Your files stay where they are.

1. Choose **Show locations** in the top left.
2. Choose **Add location…** and pick a folder. On Mac, pick a cloud shortcut for a default `Beepky` folder on iCloud Drive, Google Drive, OneDrive or Dropbox, or choose **Open in Finder…** for another folder. Use **+** beside **Locations** to add another.
3. Choose **New document** to write beside the open file, or click **+** on another folder. Your first line becomes the filename when you save.

## 🌿 Review changes with Git

If your notes are in Git, add the repository’s top-level folder as a location. Click the location name and choose **Trust Git…** to see recent document changes under **Changes**. The overview shows what’s new since your last visit. Choose **Publish changes…** to review what you’ll share before confirming. Open a file and choose **⋯ → Version history…** for that file’s history. Only enable Git for repositories you trust, since Git hooks can run programs.

Compare your draft with an earlier version, or choose **Restore as draft** to try it without overwriting the file.

- **Save** writes your edits to disk.
- **Save version** commits the saved file locally.
- **Push** sends your branch’s commits to the remote. Beepky never pushes automatically.
