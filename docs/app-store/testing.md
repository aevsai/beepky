# TestFlight and App Review · English (US)

## Beta app description

Beepky is a Markdown and CSV editor for the files you already have. Open a folder, read its pages like chapters and save edits back to Files. You can also browse GitHub history and review suggestions from a compatible MCP assistant. No account is needed for local editing. Please use test files, not your only copy of a document.

## What to Test

Capture a thought, leave the app, then find it again after relaunch. Try starting a checklist. Tell us which controls, if any, were hard to recognize.

Find the welcome note. Check a box, tap ⋯ → Edit → Source and look for [x]. Return via ⋯ → Edit → Editor. Under “Sketch the steps,” tap Show code, change Enjoy to Share, then tap Show diagram. The last box should say Share.

1. In Files, create an empty folder called Beepky Test. Use ⋯ → File → Save as… to put the note there. Connect that folder, open the file, edit it and pause. Close and reopen the file to check the change. Repeat offline with a file stored on the device.
2. Make three more .md pages with different headings in that folder. Add a note in a subfolder. Switch locations and verify that the draft stays open. Swipe in from the right edge. Jump to a heading in Outline, reopen the sidebar and swipe left to Metadata. Edit a property, swipe to Book and back, and check that the edit is still there. Switch chapters in Book. Use the search field, then Text, to find a phrase you saved. ⋯ → Edit → Find in document should also find an unsaved edit.
3. Create a CSV. Enter a value containing a comma, such as Bay, east. Switch to Source and back. The value should stay in one cell. Save a copy and reopen it.
4. Open a document outside any connected folder. Edit it and verify the change in Files and after restarting Beepky. Use Save as… with a different name. Edit again and check that the original, not the copy, receives the next change. Cancel a picker and check that your draft stays open.
5. With Beepky set to Dark and iOS set to Light, quit and relaunch. Check for a white flash. Rotate, show and hide the keyboard, and switch between light and dark palettes. On iPad, resize the window. On iPhone Duo, fold and unfold mid-edit. Check that the same draft stays open and Home and the toolbar remain reachable. Attach a sticky to a paragraph, scroll vertically, then pull sideways and release. Text should not reflow or stay off center.
6. On a device, tap the paperclip. Cancel each picker, then try a file, a photo, a video with sound, a multipage document scan and a text scan. Check that the text is editable. Reopen the note: the photo should appear inline and the local links should open the file, video and PDF. Check camera denial and retry after granting access.
7. Optional: Home → Add location → GitHub repository… → enter aevsai/beepky → Choose branch → main. Open README.md and try ⋯ → Version history…. Compare an earlier version. Restore as draft must not publish anything.
8. Optional: On a throwaway note, open ⋯ → Edit → Connect assistant…. If you have an OAuth-capable remote MCP client, choose Suggest edits, pair it and request one wording change. Inspect Changes, then Discard. Repeat and Accept. Neither should save to disk automatically. Disconnect when finished.

Send feedback through TestFlight. Include device, OS, build, file type and provider, steps, and what you expected versus what happened. For layout problems, include orientation, window size or fold state. Remove private text, account details, pairing codes and tokens from reports and screenshots.

## App Review notes

No Beepky account, purchase or sign-in is required for the editor. The app opens a blank note. Type a heading and a line of text or tap the top left button for Home. Home includes an editable welcome note on first use. For New CSV, tap Browse options beside Locations on full-screen Home or open the editor’s ⋯ → File menu on wide screens (choose More actions… on a blank note).

Local editing: Check a task in the welcome note. Choose ⋯ → Edit → Source, then ⋯ → Edit → Editor. Use Save as… to export to a new folder in Files. Use Home → Add location → Files folder… to select that folder. Open the file through the location and edit it. After a pause the original updates. Home → Open file also edits the original without connecting a folder. Unfinished Files saves recover as separate local drafts after relaunch. The sample data in the product images is illustrative, not preinstalled.

GitHub (optional, online): Home → Add location → GitHub repository… → Public repository · read only → aevsai/beepky → Choose branch → main. Open README.md. Choose ⋯ → Version history…, select a version and compare it with the draft. No sign-in is required for this path. Restore as draft does not publish. Writing or posting reviews requires a GitHub account with permission for the chosen repository. Review and push… shows a diff and can include other edited files from that branch; Commit and push publishes the selected changes. Do not publish to the example repository.

Assistant (optional, online): This is an MCP connection to a separate client, not a built-in chatbot. On a disposable Markdown page choose ⋯ → Edit → Connect assistant… → Suggest edits → Get pairing code. On a second device, add https://mcp.beepky.app/mcp to an OAuth-capable remote MCP client. Enter the code only on the Beepky authorization page within five minutes. Confirm the callback and permission on the phone or tablet, then tap Approve sharing. Keep Beepky in the foreground. Ask the client to read the current document and suggest a one-word change. Inspect Changes and Accept or Discard. Disconnect ends access. The relay can read content in transit. No other folder or page is shared.

## Release checks for the team (not for pasting)

- **Conflicts:** Open a linked file, edit it in Beepky, then change the original elsewhere. Return, use Reload from Files… and compare. Open latest should preserve a differing draft as a copy. Try Save to folder… with an existing filename; it must not overwrite it.
- **GitHub writes:** Use only a disposable repository you control. Authorize public access, return to the app, select a test branch, edit two pages and cancel review. Relaunch and check the branch has not changed. The repository count should open an empty selection; the document arrow should preselect that file. Confirm a commit with just one file. Verify the other edit stays local. Check a test PR, disconnect the location and revoke the OAuth grant separately on GitHub.
- **Sharing:** Test denial, read-only rejection of writes, proposal review, explicit live edits, disconnect and backgrounding. Confirm the client loses access and no edit auto-saves. See the [pairing guide](../../apps/relay/README.md).
- **Devices:** Check minimum OS and current OS, iPad narrow and wide, and both Duo displays in Xcode 27.1 or later. Try a hardware keyboard (⌘E, ⌘F, ⌘S), VoiceOver, dark mode and a large text setting. Confirm that ⌘S on a GitHub page saves a copy, never a commit.
