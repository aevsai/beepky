# Welcome to Beepky

👋 Hi! This is a Markdown note you can edit. Let’s make a cup of coffee while you try it out.

## ☕ Your morning brew

- [ ] Pick a coffee: **Ethiopian light roast**.
- [ ] Weigh out 18 g of beans.
- [ ] Put on your favorite song.

Tap a circle to move a finished task to the bottom of its checklist. Tap it again to return it to the unfinished tasks. Choose **⋯ → Edit → Source** to see what changed, then **⋯ → Edit → Editor** to come back.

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

Beepky opens a blank note at launch. Start typing to keep a note on this device. The first line suggests a filename: `# Trip plans` becomes `Trip plans.md`. Before you type, you can resume your last note, search, start a checklist or jot down a sticky.

Tap the checklist at the bottom left to start a list. Tap the paperclip to attach a file, choose or capture a photo or video, scan documents into a PDF, or scan text into your note. Photos are resized and embedded in the note. Scanned text is editable. Files, videos and PDFs stay on this device. Tap their links to open them. Sharing or syncing the Markdown alone won’t transfer those attachments.

Swipe along the bar above the keyboard for more formatting tools. On a canvas, pinch to zoom or move two fingers together to pan.

Swipe right from the left edge of a note or tap the top left button for **Home**. Swipe left on Home to return to the note. Find your notes in **Recents** or **Pinned**. On a phone, tap **New** at the bottom left to write a note. Search and Settings are at the bottom right. To start a CSV or canvas, open a daily file, or find your stickies, tap **Browse options** beside Locations on full-screen Home. With a sidebar, use **⋯ → File** in the editor. On a blank note, tap **More actions…** first.

On a wide screen, the top left button toggles the sidebar. Tap **×** or press **⌘W** to close the page without losing your draft. Pick it again in Recents or Pinned. To discard a draft instead, choose **⋯ → File → Forget page…**.

Choose **⋯ → Stickies** on a blank note or **⋯ → File → All stickies** on an open page to search or edit private notes. Use **⋯ → Edit → Add sticky** to attach one to a page. On wide pages, stickies sit beside the text. If they’re tucked away, pull the page sideways to peek at them and release to recenter. Stickies stay on this device, outside your files and GitHub commits.

## 📂 Work with Files

- **Open a file:** Tap the open folder beside **Locations**. Beepky saves edits to the original automatically after a pause. Assistant edits stay in the draft until you choose to save them.
- **Connect a folder:** Tap the folder with a **+**, then **Files folder…**. Tap folder names to expand or collapse them.
- **Create a file:** Tap **+** beside a Files folder, write your note, then tap the disk and confirm its name. Changing the first line later won’t rename the file.
- **Make a copy:** Choose **⋯ → File → Save as…** and pick a different name or destination. The open page stays linked to the original. **Share a copy…** sends your draft without saving it.

If a save fails, retry or compare versions. On restart, edits that didn’t reach Files recover as separate copies. Recovery never updates an original or pushes to GitHub.

Tap **Connect iCloud Drive…** under **Locations**, or choose **Add location → Beepky in iCloud…** if you already have folders. In Files, choose or create `iCloud Drive/Beepky` on each device. This becomes the default for new notes. Confirm the filename on first Save. Later edits save to that file automatically. Existing notes stay where they are.

## 📖 Find your way around

Search from Home for notes and paths, or switch to **Text** for saved text in Files or GitHub. **⋯ → Edit → Find in document** searches your current draft.

Tap a location’s icon for **Continue working**, **Changes** and its files. Tap the location title to set a colored icon, emoji or logo. Choose **⋯ → Edit → Page icon…** for a document icon.

Open the list menu beside **Locations** for **Documentation view**, **Hide empty folders** and **Reorder locations**. With empty folders hidden, Beepky skips folders that only lead to one other folder. Turn this off to see the full path or create a note in an empty folder.

Swipe left from the right edge of a Markdown page or tap **Document sidebar** beside **⋯**. Swipe between **Outline**, **Metadata** and **Book** to jump to headings, edit properties or switch chapters. Swipe right from Outline to close the sidebar, or drag from its left edge on any tab. The sidebar button shows your last tab and reopens it, even after you switch documents. A folder becomes a book when it contains at least four Markdown pages. Reopen a chapter from **Recents** to pick up where you left off.

With a keyboard, use **⌘N** for a new page, **⌘O** to open files, **⌘E** or **⌘L** for Home, **⇧Esc** for zen mode, **⌘F** to find text and **⌘P** to find a file. **⌘S** saves a linked Files document. It never pushes to GitHub.

## 🗂️ Work with GitHub

Choose **Home → Add location → GitHub repository…**. You can read public repositories without signing in. To publish edits, choose **Sign in with GitHub → Copy code and open GitHub**. Paste the code only at `github.com/login/device`, approve Beepky and return to choose or create a branch. **Include private repositories** requests access to all repositories you can access, not just the one you choose.

Edits stay local until you publish. Tap the arrow at the bottom right of an edited note or the count beside the repository on Home. Select the files, check the branch, diffs and commit message, then tap **Commit and push**. **Save as…** never publishes.

Open **⋯ → File → Version history…** to compare earlier versions and restore one as a draft. Choose **Activity** for branch changes, **Authors** for published line history or **Pull requests** to review discussions and patches.
