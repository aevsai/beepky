# Beepky privacy on iPhone and iPad

Effective [date] · [publisher name] · [privacy contact email]

You don’t need a Beepky account to edit documents. Beepky doesn’t upload a copy of your library to a Beepky server when you connect a folder. The mobile editor doesn’t use advertising or analytics trackers.

## Files and settings

Beepky uses the files and folders you select in Files. A storage provider such as iCloud Drive may sync them under its own terms. Beepky remembers location permissions, names, icons, reading positions, open pages, recent paths, pins and preferences on your device. On restart it rereads linked files from their providers, including connected GitHub repositories. Opening an individual file does not grant access to its folder. Closing that page removes its individual file permission. Edits to linked Files documents save automatically to their originals, except assistant edits, which require an explicit save. For local notes and unlinked copies, Beepky keeps the name and text on this device across launches. Closing the page removes that local copy. Beepky stores private stickies and local recovery copies of edited drafts (filename and text, including edits to GitHub files) on this device. Beepky does not sync these backups. Pending Files edits reopen as separate copies. For unpublished GitHub drafts, Beepky also stores a location identifier, branch, path and version. Only a matching authorized read reconnects a draft; otherwise it opens separately. Recovery never publishes changes. Saving or discarding a draft removes its recovery copy. Delete stickies separately in Saved stickies. Save files you want to keep. Sharing a copy sends the file, including unsaved edits, to the destination you choose.

Disconnect a location to remove its access from Beepky. This does not erase the original files. Manage saved copies in Files. Deleting the app removes its local app data; it does not delete files stored with other providers.

## GitHub

If you connect a repository, Beepky requests files, version history and related information directly from GitHub. It may load contributor images. Beepky caches folder and file names, page titles, dates, icons and commit summaries on your device. It checks the branch revision before reusing this cache after a refresh or restart. Disconnecting the branch clears its cache. If you authorize access, Beepky stores credentials in the device Keychain. Private repository authorization can cover more repositories than the one you open. Content you push and comments or reviews you submit go to GitHub and may be public.

Text search downloads documents in batches and matches your query on this device. Disconnecting a branch removes its local credentials, not private notes or unsaved recovery copies. Revoke the app authorization or a personal access token on GitHub separately. Disconnecting does not remove published content. See the [GitHub Privacy Statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement).

## Embedded content

YouTube embeds load automatically as they approach the visible part of a note, even if you don’t press Play. This contacts beepky.app and YouTube’s privacy-enhanced player. Other embeds contact the named provider (Vimeo, Loom, Figma, Spotify, SoundCloud, Google Maps, CodePen or CodeSandbox) when you choose **Load**. Providers receive the requested content identifier or map query and network information such as your IP address, not the rest of the note. Their privacy policies apply. Code previews can run third-party code in a sandbox.

## Optional assistant access

Starting a connection contacts Beepky’s relay, hosted by Cloudflare. After you approve access, the client can request the open draft, including its filename, unsaved edits and selected text. It cannot browse other pages or folders through that connection. Depending on your permission, it may suggest changes or edit the draft directly.

The relay handles requests and responses to connect the two devices. Each connection is encrypted in transit, but the relay can read the content. The relay does not write documents or tool payloads to storage. It uses authorization records and connection metadata to manage access and expiration. Network services process technical information such as IP addresses to route requests and limit abuse.

A pairing code expires after five minutes. Approved sharing ends after at most one hour, when you disconnect, switch or close pages, when the connection drops or when Beepky leaves the foreground. Activity shown on the device clears when you switch pages. Your assistant provider may retain material already received. Consult that provider about its terms, retention and deletion options.

## Help and privacy requests

If you contact support, we use the contact details and information you send to respond to you. Public issue reports are visible to others. For questions or requests to access or delete information, contact [privacy contact email].
