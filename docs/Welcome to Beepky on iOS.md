# Welcome to Beepky

👋 Hi! This is a Markdown note you can edit. Let’s make a cup of coffee while you try it out.

## ☕ Your morning brew

- [ ] Pick a coffee: **Ethiopian light roast**.
- [ ] Weigh out 18 g of beans.
- [ ] Put on your favorite song.

Check a box or replace the coffee with your favorite. Choose **⋯ → Edit → Source** to see what changed, then **⋯ → Edit → Editor** to come back.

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

Tap **+** for a blank note. Its first nonblank line suggests the filename: `# Trip plans` becomes `Trip plans.md`.

Tap the **filename** or swipe up on the bottom bar to browse. The three icons below search are **New**, **Open file** and **Sticky note**. **Back** retraces your visits without closing pages.

- **Open a file:** Tap the open folder below search and choose a document in Files. After editing, tap the disk icon to update the original.
- **Browse a folder:** Under **Locations**, choose **Files folder…**. If you already have a location, tap the folder with a **+** first.
- **Make a copy:** Choose **⋯ → File → Save as…** and pick a different name or destination. The open page stays linked to the original.
- **Start a spreadsheet:** Choose **New → New CSV**.

Use **⋯** for **File**, **Edit** and **View**. Choose **View → Enter zen mode** to hide the path and outline. The **⋯** button stays available to exit.

After a restart, Beepky reopens your pages in order and returns to the selected page. Saved files reload from their locations. Unsaved edits recover as private copies on this device. Recovery never updates an original or pushes to GitHub.

If another app sends a copy instead of the original, tap the download arrow to save it in Files. **⋯ → Share a copy…** sends your draft through the iOS share sheet without marking it saved.

With a keyboard, use **⌘N** for a new page, **⌘O** to open files, **⌘E** or **⌘L** for locations, **⇧Esc** for zen mode, **⌘F** to find text and **⌘P** to find a file. **⌘S** updates a linked Files document. For an unlinked draft, it offers to create a file in Beepky in iCloud if connected. Otherwise it opens **Save as…**. It never pushes to GitHub.

## 📂 Working on a desktop too?

To sync without Git, choose **Beepky in iCloud…** under **Browse → Locations**. If you already have locations, tap **Add location** first. In Files, choose or create `iCloud Drive/Beepky`. Connect that same folder on each device. It’s the default for new files when you’re not in another folder.

In a folder, choose **New → New note** to start a draft there. Nothing is written until you tap **Save**, confirm the filename and location, then tap **Create file**. Changing the first line later won’t rename the saved file. Choose **New → Note without a folder** to pick a destination later.

Choose **⋯ → Save to folder…** for a linked copy in an existing Files folder, such as `Plans/Trip.md`. The original page stays open. If another app changes the file, use **Reload from Files…** to compare versions.

Choose **⋯ → View → Search locations…** for filenames and paths, or switch to **Text** for saved text in Files or GitHub. Choose **Search next files** to continue a branch search. **⋯ → Edit → Find in document** searches your current draft. Links and local images resolve inside the connected folder or repository.

Tap a location for **Continue working**, **Changes** and its files. Changes shows recent saves or GitHub commits. Tap a commit to inspect its files. To rearrange locations, tap the three horizontal lines beside **Locations**, then **Reorder locations**. This doesn’t move any files.

Tap the three horizontal lines and turn on **Documentation view** to show page titles. Folders with four or more Markdown pages get a chapter list under **Book pages**. Use **Style for…** in the same menu inside a location to change its theme, typeface, spacing or accent color. Tap **Use app defaults** to reset it.

Tap the **location title** above its files to set a colored icon, emoji or logo. Choose **⋯ → Settings** for focus, colors and layout. Choose **⋯ → Edit → Page icon…** for a document icon. Tap a photo to find its frame control or tap a table cell for **Wide table** and **Focus table**.

Choose **Browse → Sticky note** to jot down a thought. **⋯ → Edit → Saved stickies…** shows private notes for this document, a location or all pages. **Browse → New → Daily file…** opens today’s note in a connected Files folder and can open it at launch.

Choose **GitHub repository…** under **Browse → Locations**. If you already have locations, tap **Add location** first. You can read public repositories without signing in. To publish edits, choose **Sign in with GitHub → Copy code and open GitHub**. Paste the code only at `github.com/login/device`, approve Beepky and return to choose or create a branch. Turn on **Include private repositories** before signing in only if needed: it requests access to all repositories you can access, not just the one you choose.

If your build asks for a fine-grained token instead, grant Contents read and write for the repositories you choose. To publish an edit, choose **⋯ → Review and push…**. Check the branch, diff and message. You can include other edited files on the same branch before tapping **Commit and push**. **Save as…** never publishes.

When several people have worked on a GitHub branch recently, the file list shows who last edited each page. Photos appear automatically, with initials when a photo is unavailable. If you’re the only author, the badges stay hidden.

From a GitHub file, open **⋯ → Version history…** to compare earlier versions and restore one as a draft. Your unsaved edits stay open separately. Choose **Activity** for branch changes or **Authors** for published line history when signed in. Choose **Pull requests** to read discussions and patches or confirm a merge into your connected branch. Posting a review or creating a PR requires Pull requests write access and your confirmation.

For Git history on desktop, add a trusted repository’s top-level folder as a location. Open a file and choose **⋯ → Version history… → View local history** to compare versions or restore an earlier draft.
