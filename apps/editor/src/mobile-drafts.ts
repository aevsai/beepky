import { useLayoutEffect, useRef, useState } from "react";

// A recovery copy has no provider grant, sharing session, or publication target.
const prefix = "beepky.recovery.";
const copyPrefix = "beepky.copy.";
const sessionKey = "beepky.pages";
type FileRef = { root: string; path: string[]; bookPath?: string };
type Session = { active?: number; pages: { id: number; file?: FileRef }[] };
type Draft = {
  id: number;
  name: string;
  draft: string;
  saved: string;
  recovered?: boolean;
  copy?: boolean;
};
type Page = Draft & {
  file?: { root: { id: string }; path: string[]; bookPath?: string };
};
export const edited = (page: Draft) =>
  page.recovered || page.saved !== page.draft;

function backupKey(page: Draft) {
  if (edited(page)) return prefix + page.id;
  if (page.copy) return copyPrefix + page.id;
}

export function openSession() {
  const drafts = new Map<number, Draft>();
  let session: Session = { pages: [] };
  try {
    // Recover edits even if the page list is missing or damaged.
    for (const key of Object.keys(localStorage)) {
      const copy = key.startsWith(copyPrefix);
      if (!copy && !key.startsWith(prefix)) continue;
      try {
        const id = Number(key.slice((copy ? copyPrefix : prefix).length));
        const { name, draft } = JSON.parse(localStorage.getItem(key)!);
        if (
          Number.isSafeInteger(id) &&
          id > 0 &&
          (copy ? copyPrefix : prefix) + id === key &&
          typeof name === "string" &&
          typeof draft === "string" &&
          (!copy || !drafts.has(id))
        )
          drafts.set(id, {
            id,
            name,
            draft,
            saved: copy ? draft : "",
            recovered: !copy,
            copy,
          });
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
        if (
          file &&
          (typeof file.root !== "string" ||
            !Array.isArray(file.path) ||
            !file.path.length ||
            file.path.some((part) => typeof part !== "string" || !part) ||
            (file.bookPath !== undefined && typeof file.bookPath !== "string"))
        )
          continue;
        seen.add(id);
        session.pages.push({ id, file });
      }
    }
  } catch {
    // The editor can still export copies when WebKit denies storage.
  }
  const order = new Map(session.pages.map(({ id }, index) => [id, index]));
  const rank = (id: number) => order.get(id) ?? Infinity;
  const sort = (a: { id: number }, b: { id: number }) =>
    rank(a.id) - rank(b.id) || a.id - b.id;
  return {
    active: session.active,
    drafts: [...drafts.values()].sort(sort),
    files: session.pages.flatMap(({ id, file }) =>
      file && !drafts.has(id) ? [{ ...file, id }] : [],
    ),
    sort,
  };
}

export function useRecovery(pages: Page[], active: number, restoring: boolean) {
  const previous = useRef("");
  const [backups] = useState(
    () =>
      new Map(
        pages
          .filter((page) => page.recovered || page.copy)
          .map((page) => [backupKey(page)!, page.draft]),
      ),
  );
  const [failed, setFailed] = useState(false);
  useLayoutEffect(() => {
    // WKWebView may be suspended without a final visibility event. Write only
    // the changed page, synchronously, and never discard a previous good write.
    if (restoring) return;
    const session: Session = { active, pages: [] };
    const keep = new Set<string>();
    let failed = false;
    for (const page of pages) {
      const { id, name, draft, file } = page;
      const key = backupKey(page);
      if (key) {
        session.pages.push({ id });
        keep.add(key);
        if (backups.get(key) === draft) continue;
        try {
          localStorage.setItem(key, JSON.stringify({ name, draft }));
          backups.set(key, draft);
        } catch {
          failed = true;
          keep.add(prefix + id);
          keep.add(copyPrefix + id);
        }
      } else if (file) {
        session.pages.push({
          id,
          file: {
            root: file.root.id,
            path: file.path,
            bookPath: file.bookPath,
          },
        });
      }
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
  }, [pages, active, restoring, backups]);
  return failed;
}
