# TestFlight and App Review · English (US)

## Beta app description

Beepky is a Markdown and CSV editor for the files you already have. Open a folder, read its pages like chapters and save edits back to Files. You can also browse GitHub history and review suggestions from a compatible MCP assistant. No account is needed for local editing. Please use test files, not your only copy of a document.

## What to Test

Tap the filename to browse. Under search, the icons are New, Open file and Sticky note. The folder with a + adds a location. The disk saves edits in place; the download arrow saves a copy.

Start with the welcome note. Check a box, tap ⋯ → Edit → Source and look for [x]. Return via ⋯ → Edit → Editor. Under “Sketch the steps,” tap Show code, change Enjoy to Share, then tap Show diagram. The last box should say Share.

1. In Files, create an empty folder called Beepky Test. Use ⋯ → File → Save as… to put the note there. In Beepky, tap Browse and choose Files folder… under Locations (tap Add location first if you already have locations). Connect the folder, open the file, edit it and tap Save next to its name. Close and reopen the file to check the change. Repeat offline with a file stored on the device.
2. Use + to make three more .md pages with different headings in that folder. Tap the bottom path, jump up a folder and use Back to return. Switch locations with an unsaved edit and verify that the draft stays open. Tap Browse and select the folder. Check that you can switch chapters and jump to a heading. Use the search field, then Text, to find a phrase you saved. ⋯ → Edit → Find in document should also find an unsaved edit.
3. Choose Browse → New → New CSV. Enter a value containing a comma, such as Bay, east. Switch to Source and back. The value should stay in one cell. Save a copy and reopen it.
4. Use Browse → Open file to select a document outside any connected folder. Edit it and tap the disk. Verify the change in Files and after restarting Beepky. Edit again and use Save as… with a different name. Only the copy should have the second edit. Cancel a picker and check that your draft stays open.
5. Rotate, show and hide the keyboard, and switch between light and dark palettes. On iPad, resize the window. On iPhone Duo, fold and unfold mid-edit. Check that the same draft stays open and Browse, the toolbar and the Save action remain reachable.
6. Optional: Browse → Add location → GitHub repository… → enter aevsai/beepky → Choose branch → main. Open README.md and try ⋯ → Version history…. Compare an earlier version. Restore as draft must not publish anything.
7. Optional: On a throwaway note, open ⋯ → Edit → Connect assistant…. If you have an OAuth-capable remote MCP client, choose Suggest edits, pair it and request one wording change. Inspect Changes, then Discard. Repeat and Accept. Neither should save to disk automatically. Disconnect when finished.

Send feedback through TestFlight. Include device, OS, build, file type and provider, steps, and what you expected versus what happened. For layout problems, include orientation, window size or fold state. Remove private text, account details, pairing codes and tokens from reports and screenshots.

## App Review notes

No Beepky account, purchase or sign-in is required for the editor. The first launch opens an editable sample. On subsequent launches, tap + and enter a heading and a line of text, or use Browse → New → New CSV.

Local editing: Check a task in the welcome note. Choose ⋯ → Edit → Source, then ⋯ → Edit → Editor. Use Save as… to export to a new folder in Files. Tap Browse and choose Files folder… under Locations (tap Add location first if you already have locations). Select that folder. Open the file through the location, change it and tap Save. This updates the original. Browse → Open file also edits the original without connecting a folder. Unsaved edits recover as separate local drafts after relaunch. The sample data in the product images is illustrative, not preinstalled.

GitHub (optional, online): Browse → Add location → GitHub repository… → Public repository · read only → aevsai/beepky → Choose branch → main. Open README.md. Choose ⋯ → Version history…, select a version and compare it with the draft. No sign-in is required for this path. Restore as draft does not publish. Writing or posting reviews requires a GitHub account with permission for the chosen repository. Review and push… shows a diff and can include other edited files from that branch; Commit and push publishes the selected changes. Do not publish to the example repository.

Assistant (optional, online): This is an MCP connection to a separate client, not a built-in chatbot. On a disposable Markdown page choose ⋯ → Edit → Connect assistant… → Suggest edits → Get pairing code. On a second device, add https://mcp.beepky.app/mcp to an OAuth-capable remote MCP client. Enter the code only on the Beepky authorization page within five minutes. Confirm the callback and permission on the phone or tablet, then tap Approve sharing. Keep Beepky in the foreground. Ask the client to read the current document and suggest a one-word change. Inspect Changes and Accept or Discard. Disconnect ends access. The relay can read content in transit. No other folder or page is shared.

## Release checks for the team (not for pasting)

- **Conflicts:** Open a linked file, edit it in Beepky, then change the original elsewhere. Return, use Reload from Files… and compare. Open latest should preserve a differing draft as a copy. Try Save to folder… with an existing filename; it must not overwrite it.
- **GitHub writes:** Use only a disposable repository you control. Authorize public access, return to the app, select a test branch, edit a page and cancel Review and push…. Check the branch has not changed. Repeat and confirm a commit. Verify one file changed. Check a test PR, disconnect the location and revoke the OAuth grant separately on GitHub.
- **Sharing:** Test denial, read-only rejection of writes, proposal review, explicit live edits, disconnect and backgrounding. Confirm the client loses access and no edit auto-saves. See the [pairing guide](../../apps/relay/README.md).
- **Devices:** Check minimum OS and current OS, iPad narrow and wide, and both Duo displays in Xcode 27.1 or later. Try a hardware keyboard (⌘E, ⌘F, ⌘S), VoiceOver, dark mode and a large text setting. Confirm that ⌘S on a GitHub page saves a copy, never a commit.
