import { useLayoutEffect, useRef, useState } from "react";
import type { MobileRoot } from "./mobile-library";

const prefix = "beepky.recovery.";
const copyPrefix = "beepky.copy.";
const sessionKey = "beepky.pages";
type FileRef = {
  root: string;
  path: string[];
  bookPath?: string;
  pinned?: boolean;
};
type GitRef = FileRef & { branch: string; version: string };
type Session = {
  active?: number;
  recent?: number[];
  pages: { id: number; file?: FileRef }[];
};
type Draft = {
  id: number;
  name: string;
  draft: string;
  saved: string;
  recovered?: boolean;
  copy?: boolean;
  pinned?: boolean;
  autoName?: boolean;
};
type Page = Draft & {
  saving?: boolean;
  file?: {
    root: MobileRoot;
    path: string[];
    bookPath?: string;
    version: string;
  };
};
export const edited = (page: Draft) =>
  page.recovered || page.saved !== page.draft;

function backupKey(page: Page) {
  if (page.recovered || (page.file && (page.saving || edited(page))))
    return prefix + page.id;
  if (!page.file && (page.copy || page.pinned || edited(page)))
    return copyPrefix + page.id;
}

function validFile(file: FileRef) {
  return (
    typeof file.root === "string" &&
    file.root &&
    Array.isArray(file.path) &&
    file.path.length &&
    file.path.every(
      (part) =>
        typeof part === "string" &&
        part &&
        part !== "." &&
        part !== ".." &&
        !part.includes("/"),
    ) &&
    (file.bookPath === undefined || typeof file.bookPath === "string")
  );
}

export function openSession() {
  const drafts = new Map<number, Draft>();
  const github = new Map<number, GitRef>();
  const session: Session = { pages: [] };
  try {
    // Recover edits even if the page list is missing or damaged.
    for (const key of Object.keys(localStorage)) {
      const copy = key.startsWith(copyPrefix);
      if (!copy && !key.startsWith(prefix)) continue;
      try {
        const id = Number(key.slice((copy ? copyPrefix : prefix).length));
        const { name, draft, autoName, pinned, git } = JSON.parse(
          localStorage.getItem(key)!,
        );
        if (
          Number.isSafeInteger(id) &&
          id > 0 &&
          (copy ? copyPrefix : prefix) + id === key &&
          typeof name === "string" &&
          typeof draft === "string" &&
          (!copy || !drafts.has(id))
        ) {
          drafts.set(id, {
            id,
            name,
            draft,
            saved: copy ? draft : "",
            recovered: !copy,
            copy,
            autoName: copy && autoName === true,
            pinned: pinned === true,
          });
          if (
            !copy &&
            git &&
            validFile(git) &&
            !git.root.startsWith("file:") &&
            typeof git.branch === "string" &&
            git.branch &&
            typeof git.version === "string" &&
            git.version
          )
            github.set(id, git);
        }
      } catch {
        /* Leave unreadable backups untouched. */
      }
    }
    const stored: Session = JSON.parse(
      localStorage.getItem(sessionKey) ?? "null",
    );
    if (Array.isArray(stored?.pages)) {
      session.active = stored.active;
      const seen = new Set<number>();
      for (const page of stored.pages) {
        if (
          !Number.isSafeInteger(page?.id) ||
          page.id <= 0 ||
          seen.has(page.id)
        )
          continue;
        const { id, file } = page;
        if (file && !validFile(file)) continue;
        seen.add(id);
        session.pages.push({ id, file });
      }
      if (Array.isArray(stored.recent))
        session.recent = [
          ...new Set(stored.recent.filter((id) => seen.has(id))),
        ];
    }
  } catch {
    // The editor can still export copies when WebKit denies storage.
  }
  const order = new Map(session.pages.map(({ id }, index) => [id, index]));
  const rank = (id: number) => order.get(id) ?? Infinity;
  const sort = (a: { id: number }, b: { id: number }) =>
    rank(a.id) - rank(b.id) || a.id - b.id;
  const files: (FileRef & { id: number; version?: string })[] = [];
  for (const { id, file } of session.pages)
    if (file && !drafts.has(id)) files.push({ ...file, id });
  for (const [id, git] of github) files.push({ ...git, id });
  return {
    active: session.active,
    recent: session.recent ?? [],
    drafts: [...drafts.values()].sort(sort),
    files,
    sort,
    restore(opened: Page[]) {
      // A backup is never a grant. Only a fresh read can supply the live file
      // and the comparison base for a later, explicit GitHub review.
      const pages = new Map<number, Page>(drafts);
      for (const page of opened) {
        const { id, file } = page;
        const draft = drafts.get(id);
        const git = github.get(id);
        if (!draft) pages.set(id, page);
        else if (
          git &&
          file?.root.account &&
          file.root.id === git.root &&
          file.root.branch === git.branch &&
          file.version === git.version &&
          file.path.join("/") === git.path.join("/")
        )
          pages.set(id, { ...page, draft: draft.draft });
      }
      return [...pages.values()].sort(sort);
    },
  };
}

export function useRecovery(
  pages: Page[],
  active: number,
  restoring: boolean,
  recent?: number[],
) {
  const previous = useRef("");
  const [backups] = useState(
    () =>
      new Map<string, Page | undefined>(
        pages
          .filter((page) => page.recovered || page.copy)
          .map((page) => [backupKey(page)!, undefined]),
      ),
  );
  const [failed, setFailed] = useState(false);
  useLayoutEffect(() => {
    // WKWebView may be suspended without a final visibility event. Write only
    // the changed page, synchronously, and never discard a previous good write.
    const session: Session = { active, recent, pages: [] };
    const keep = new Set<string>();
    let failed = false;
    for (const page of pages) {
      // A slow provider must not delay capture or replace pending Git backups.
      if (restoring && page.id !== active) continue;
      const { id, name, draft, file, autoName, pinned } = page;
      const key = backupKey(page);
      const ref = file && {
        root: file.root.id,
        pinned: pinned || undefined,
        path: file.path,
        bookPath: file.bookPath,
      };
      if (key || file) session.pages.push({ id, file: key ? undefined : ref });
      if (!key || (restoring && page.recovered)) continue;
      keep.add(key);
      if (backups.get(key) === page) continue;
      const git =
        file?.root.branch && file.root.account && !page.recovered
          ? { ...ref, branch: file.root.branch, version: file.version }
          : undefined;
      try {
        localStorage.setItem(
          key,
          JSON.stringify({ name, draft, autoName, pinned, git }),
        );
        backups.set(key, page);
      } catch {
        failed = true;
        keep.add(prefix + id);
        keep.add(copyPrefix + id);
      }
    }
    if (restoring) {
      setFailed(failed);
      return;
    }
    for (const key of backups.keys()) {
      if (keep.has(key)) continue;
      try {
        localStorage.removeItem(key);
        backups.delete(key);
      } catch {
        failed = true;
      }
    }
    const value = JSON.stringify(session);
    if (previous.current !== value) {
      try {
        localStorage.setItem(sessionKey, value);
        previous.current = value;
      } catch {
        failed = true;
      }
    }
    setFailed(failed);
  }, [pages, active, restoring, backups, recent]);
  return failed;
}
