---
layout: ../../Guide.astro
title: What is Git?
description: Correct a ferry time, keep an unfinished itinerary on your computer and see exactly what your team will receive.
---

Two files have changed in `Field notes`. The last boat now leaves at **8pm**, and you’ve penciled in an earlier start for Monday’s walk. The ferry operator confirmed the time. Your walking group hasn’t agreed to the early start.

How do you share the correction without sending the unfinished plan?

## Open the shared folder

Git keeps a history of changes to a folder, called a **repository**. In Beepky, choose **Locations → Add location…** and select the root of an existing repository. In this example, the folder is `Field notes` and the team works on a shared **branch** called `main`.

Click the location name. If Beepky asks about trust, review the prompt before continuing.

## Why does Beepky ask whether I trust this repository?

If you see **Trust Git…**, Beepky has recognized a repository but hasn’t run Git yet. Git settings and hooks can run programs on your computer. Choose **Trust repository** only if you know where the folder came from and trust its contents.

Not sure? Choose **Not now**. You can still edit and save your documents. To revoke trust later, choose **Location settings (⋯) → Stop trusting this repository**.

Once you trust the repository, look under **Changes** in the location overview. Each entry is a recorded version called a **commit**. You can have several commits on your computer that nobody else has received yet.

## Save or publish?

Open `Sunset walk.md`, change `7pm` to `8pm` and choose **Save**. Then save your tentative change in `Itinerary.csv`, moving Monday’s start from `09:00` to `08:30`. Both files have changed on your computer. Neither change has gone to the team through Git.

Click **Field notes → Publish changes…**. You can also choose **Publish** in a saved document’s toolbar. Beepky checks for updates and shows the changes in both files.

![The Publish dialog shows 1 of 2 selected on main. Sunset walk.md changes 7pm to 8pm. The earlier start in Itinerary.csv is unchecked.](../../../public/screens/publish.webp)

Check **Sunset walk.md** and uncheck **Itinerary.csv**. Look for **1 of 2 selected** and the branch name **main**. Before you confirm, check for earlier unpublished commits. Those go with the push, too.

## What will other people receive?

Suppose there are no earlier unpublished commits. Confirm **Publish**. Beepky records the selected change in a commit and sends it to the shared branch. Sending commits is called a **push**.

- **On your computer:** the boat leaves at **8pm** and Monday’s walk starts at **08:30**.
- **On the shared branch:** the boat leaves at **8pm** and Monday’s walk still starts at **09:00**.

What if you already committed the 08:30 start yesterday? Unchecking the CSV today won’t hold back yesterday’s commit. Choose **Cancel** if the list includes anything you don’t want to share. Publishing a new branch shares its entire history.

To record a version without sending it now, open **Location settings (⋯) → Git tools…**, select the files, enter a commit message and choose **Commit locally only**. That commit will travel with a later push of the branch.

GitHub is one place to host the shared repository. If your website deploys from `main`, pushing the ferry correction may also update the live site.

## What if someone else changed the same sentence?

You changed the time. A teammate corrected the pier. Compare the two versions:

- **Yours:** The last boat leaves at **8pm** from the west pier.
- **Theirs:** The last boat leaves at 7pm from the **east pier**.

Check both details with the operator. If both corrections are right, the sentence you want is “The last boat leaves at **8pm from the east pier**.”

If Git reports a conflict when you pull updates, open the file in **Git tools…**, edit the sentence, save it and mark the conflict resolved. Review the result before finishing the merge. If you edit it again, choose **Use latest save in merge** so both corrections make it into the final version.

To check for updates while you work, turn on **Keep documents up to date** in **Location settings**. When Beepky can’t apply an update safely, open the location overview and choose **Review updates**.
