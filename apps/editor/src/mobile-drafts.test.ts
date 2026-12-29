import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { edited, openSession, useRecovery } from "./mobile-drafts";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

const note = { id: 1, name: "Note.md", saved: "", draft: "Draft" };
const root = {
  id: "github",
  name: "org/repo",
  account: "author",
  branch: "main",
};
const file = {
  root,
  path: ["docs", note.name],
  bookPath: "docs",
  version: "v1",
};

test("GitHub recovery uses only a matching live read, never the stored account or base", () => {
  renderHook(() =>
    useRecovery([{ ...note, saved: "Old base", file }], 1, false),
  );
  expect(JSON.stringify(localStorage)).not.toMatch(/author|Old base/);
  localStorage.removeItem("beepky.pages");
  const session = openSession();
  expect(session.files).toMatchObject([
    { id: 1, root: root.id, path: file.path, bookPath: "docs", version: "v1" },
  ]);
  const fresh = { ...note, saved: "Base", draft: "Base", file };
  expect(session.restore([fresh])).toEqual([{ ...fresh, draft: note.draft }]);
  for (const opened of [
    [],
    [{ ...fresh, file: { ...file, version: "v2" } }],
    [{ ...fresh, file: { ...file, path: ["Other.md"] } }],
    [{ ...fresh, file: { ...file, root: { ...root, branch: "dev" } } }],
    [{ ...fresh, file: { ...file, root: { ...root, id: "other" } } }],
    [{ ...fresh, file: { ...file, root: { ...root, account: undefined } } }],
  ]) {
    const pages = session.restore(opened);
    expect(pages).toHaveLength(1);
    expect(pages[0]).toMatchObject({ recovered: true, draft: note.draft });
    expect(pages[0].file).toBeUndefined();
  }
});

test("GitHub backups survive reopening until the provider confirms the save", () => {
  const page = { ...note, file };
  renderHook(() => useRecovery([page], 1, false)).unmount();
  const session = openSession();
  const fresh = { ...page, draft: page.saved };
  const hook = renderHook(
    ({ pages, restoring }) => useRecovery(pages, 1, restoring),
    { initialProps: { pages: session.drafts, restoring: true } },
  );
  expect(openSession().files[0].version).toBe("v1");
  hook.rerender({ pages: session.restore([fresh]), restoring: false });
  expect(openSession().drafts[0].draft).toBe(note.draft);
  hook.rerender({ pages: [{ ...page, saved: note.draft }], restoring: false });
  expect(openSession().drafts).toEqual([]);
  expect(openSession().files[0].root).toBe(root.id);
});

test("local notes retain pins, naming and recency; dirty Files and legacy edits remain detached", () => {
  const local = { ...note, autoName: true };
  const dirty = {
    ...note,
    id: 2,
    file: { ...file, root: { id: "files", name: "Files" } },
  };
  const hook = renderHook(
    (pinned) => useRecovery([dirty, { ...local, pinned }], 2, false, [1]),
    { initialProps: false },
  );
  hook.rerender(true);
  localStorage.setItem("beepky.recovery.3", JSON.stringify(note));
  const session = openSession();
  expect(session.files).toEqual([]);
  expect(session.active).toBe(2);
  expect(session.recent).toEqual([1]);
  expect(session.drafts.map(({ id }) => id)).toEqual([2, 1, 3]);
  expect(session.drafts.map(edited)).toEqual([true, false, true]);
  expect(session.drafts[1]).toMatchObject({
    copy: true,
    pinned: true,
    autoName: true,
  });
});

test("failed conversion keeps the recovery copy until its replacement is safe", () => {
  const recovered = { ...note, recovered: true };
  const hook = renderHook((page) => useRecovery([page], 1, false), {
    initialProps: recovered,
  });
  const write = vi
    .spyOn(Storage.prototype, "setItem")
    .mockImplementation(() => {
      throw Error("quota");
    });
  const page = { ...note, recovered: false, copy: true, draft: "Exported" };
  hook.rerender(page);
  expect(hook.result.current).toBe(true);
  expect(openSession().drafts[0]).toMatchObject(recovered);
  write.mockRestore();
  hook.rerender(page);
  expect(hook.result.current).toBe(false);
  expect(openSession().drafts[0]).toMatchObject({
    draft: "Exported",
    copy: true,
  });
  expect(localStorage.getItem("beepky.recovery.1")).toBeNull();
});
