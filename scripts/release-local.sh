#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
[[ ${1:-} == editor ]] || { echo 'Usage: pnpm release:local editor main|preview ACTION [--dry-run]' >&2; exit 1; }
shift
node apps/editor/scripts/release.mjs "$@" --plan
if [[ ${3:-} == --dry-run ]]; then exit 0; fi

[[ -z $(git status --porcelain) ]] || { echo 'Working directory is not clean' >&2; exit 1; }
if [[ $2 != install ]]; then
  [[ $(git branch --show-current) == main ]] || { echo 'Releases must run from main' >&2; exit 1; }
  : "${BEEPKY_REPOSITORY:?Set BEEPKY_REPOSITORY to the GitHub owner/repository}"
  origin=$(git remote get-url origin)
  [[ $origin == "$(git remote get-url --push --all origin)" &&
     $(gh repo view "$origin" --json nameWithOwner --jq .nameWithOwner) == "$BEEPKY_REPOSITORY" ]] || {
    echo 'The configured Beepky repository must match the fetch and push origin.' >&2
    exit 1
  }
  git fetch origin main --tags
  [[ $(git rev-parse HEAD) == "$(git rev-parse origin/main)" ]] || { echo 'main must exactly match origin/main' >&2; exit 1; }
  [[ $(gh api "repos/$BEEPKY_REPOSITORY/actions/permissions" --jq .enabled) == false ]] || {
    echo 'GitHub Actions must remain disabled for local releases' >&2
    exit 1
  }
fi
exec node apps/editor/scripts/release.mjs "$@" --execute
