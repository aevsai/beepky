---
layout: ../../Guide.astro
title: What is Git?
description: Git keeps a history of a folder. You choose which changes to record on your computer and when to share them.
---

Imagine you’ve rewritten the opening of a chapter. You want to keep the new draft, but you might want the old opening back. Instead of making copies named `Chapter-final.md` and `Chapter-final-2.md`, you can keep one file and record versions with Git.

A folder with Git history is called a **repository**. A **branch** is a line of work within that history. You might see a branch named `main` on the folder in Beepky.

## Why does Beepky ask whether I trust this repository?

Beepky can recognize a Git repository without running Git. Some repositories include settings or hooks that can run programs on your computer when you use Git. Choose **Trust repository** only if you know where the folder came from and trust its contents.

Not sure? Choose **Not now**. You can still edit and save your documents. Beepky remembers trusted repositories on this device across restarts. To turn it off without running Git, choose **Location settings (⋯) → Stop trusting this repository**.

## Save or publish?

**Save** (⌘S) writes the chapter to your computer. Nobody else receives your edits through Git.

After saving, choose **Publish** in the document toolbar to review your changes. To start from the whole folder, click the location name in the sidebar and choose **Publish changes…**.

Beepky checks for updates and shows a preview for each changed document, even the ones you haven’t selected. In this example, the ferry time is ready to share, but the hiking itinerary is still a draft. Leave `Itinerary.csv` unchecked, verify the branch and choose **Publish** to share or **Cancel** to keep writing.

![The Publish dialog shows the ferry time changing from 7pm to 8pm in Sunset walk.md. Itinerary.csv is unchecked and will stay local.](../../../public/screens/publish.webp)

Beepky records a version of the selected documents (a **commit**) and sends it to the shared repository (a **push**). If you want to record a version without sharing it, use **Location settings (⋯) → Git tools… → Commit locally only**.

## What will other people receive?

Everyone with access to the shared branch can see what you publish. Earlier unpublished versions go with it, including files you later deleted. Beepky lists those files before you confirm. Publishing a new branch shares its entire history.

The list of changes staying on your device matters too. If you linked a new `map.png` in your chapter but only committed the text, your reader won’t get the map. Commit supporting files in your Git client before pushing.

Git and GitHub are different. Git keeps the history. GitHub is one place you can host a shared repository. If your team publishes a website from a branch, pushing to that branch might also trigger a deployment.

## What if someone else changed the chapter?

Choose **Keep documents up to date** when you trust the folder or in **Location settings**. Beepky checks while you work and downloads newer versions when it’s safe. If you have edits of your own, it won’t replace them. When updates are available, the location overview offers **Pull changes…** or **Review updates**, depending on whether your local work needs attention.

In **Git tools…**, **Pull updates** brings incoming commits into your branch and can update files on your computer. Save and commit your changes first. If you both edited the same passage, Git may ask you to resolve a conflict. Review both versions, save the text you want to keep and mark the conflict resolved before finishing the merge. If you edit it again, choose **Use latest save in merge** so the correction is included.
