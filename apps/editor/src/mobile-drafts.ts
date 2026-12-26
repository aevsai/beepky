import { useLayoutEffect, useState } from "react";

// A recovery copy has no provider grant, sharing session, or publication target.
const prefix = "beepky.recovery.";
type Draft = {
  id: number;
  name: string;
  draft: string;
  saved: string;
  recovered?: boolean;
};
export const edited = (page: Draft) =>
  page.recovered || page.saved !== page.draft;

export function recoveredDrafts() {
  let keys: string[];
  try {
    keys = Object.keys(localStorage);
  } catch {
    // The editor can still export copies when WebKit denies storage.
    return [];
  }
  return keys
    .filter((key) => key.startsWith(prefix))
    .flatMap((key) => {
      try {
        const id = Number(key.slice(prefix.length));
        const { name, draft } = JSON.parse(localStorage.getItem(key)!);
        if (
          Number.isSafeInteger(id) &&
          id > 0 &&
          prefix + id === key &&
          typeof name === "string" &&
          typeof draft === "string"
        )
          return [{ id, name, draft, saved: "", recovered: true }];
      } catch {
        /* Leave unreadable backups untouched. */
      }
      return [];
    })
    .sort((a, b) => a.id - b.id);
}

export function useRecovery(pages: Draft[]) {
  const [backups] = useState(
    () =>
      new Map(
        pages
          .filter((page) => page.recovered)
          .map((page) => [page.id, page.draft]),
      ),
  );
  const [failed, setFailed] = useState(false);
  useLayoutEffect(() => {
    // WKWebView may be suspended without a final visibility event. Write only
    // the changed page, synchronously, and never discard a previous good write.
    const pending = pages.filter(edited);
    let failed = false;
    for (const id of backups.keys()) {
      if (pending.some((page) => page.id === id)) continue;
      try {
        localStorage.removeItem(prefix + id);
        backups.delete(id);
      } catch {
        failed = true;
      }
    }
    for (const { id, name, draft } of pending) {
      if (backups.get(id) === draft) continue;
      try {
        localStorage.setItem(prefix + id, JSON.stringify({ name, draft }));
        backups.set(id, draft);
      } catch {
        failed = true;
      }
    }
    setFailed(failed);
  }, [pages, backups]);
  return failed;
}
