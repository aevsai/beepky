---
layout: ../../Guide.astro
title: Documentation as code
description: Update Markdown guides on the same branch as your code so reviewers can check both in one pull request.
screenshot: github
alt: Open pull requests for a shared writing project in Beepky.
---

## Open the repository

Check out your feature branch. In Beepky, choose **Locations → Add location…** and select the repository root. Switch to **Documentation view** to browse the `docs/` folder by page title.

## Find every example that changed

Suppose a command now takes `--output` instead of `--out`. Search the location for `--out` and check the quickstart, reference and tutorials. Switch to **Source** to see the exact command a reader will copy.

## Review the guide with the code

Save the edited pages and check the diff. Commit them on your feature branch and push it. In the pull request, ask a reviewer to run the updated quickstart against that branch. Saving in Beepky alone doesn’t commit or publish anything.
