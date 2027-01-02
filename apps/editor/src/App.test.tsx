import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import {
  editorListConformanceFixtures,
  editorMarkdownConformanceFixture,
} from "@beepky/ui/editor-markdown-conformance";
import { isTauri, type invoke as tauriInvoke } from "@tauri-apps/api/core";
import { resolveLink } from "./Workspace";
import { confirm } from "@tauri-apps/plugin-dialog";
import { getVersion } from "@tauri-apps/api/app";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { DocumentEditor } from "./DocumentEditor";
import { readPageIcon, setPageIcon } from "./Metadata";
import { App } from "./App";
import { FloatingNote } from "./Sticky";
import { MobileEditor } from "./MobileEditor";
import { mobileLibrary } from "./mobile-library";
import { FolderContents } from "./MobileBrowser";
import { ConflictReview } from "./GitDialog";
import { selectedLines, teamTree } from "./Versions";
import { patchLines } from "./GitHub";

const noIncoming = { files: [], errors: [] };
const trusted = new Set<string>();
function gitTrust(cmd: string, args: unknown, ...ids: string[]) {
  if (cmd === "git_repositories") return ids.map((id) => [id, trusted.has(id)]);
  const { id, trusted: allow } = args as { id: string; trusted: boolean };
  if (allow) trusted.add(id);
  else trusted.delete(id);
}
const { invoke, updateMenu } = vi.hoisted(() => ({
  invoke: vi.fn() as typeof tauriInvoke,
  updateMenu: vi.fn().mockResolvedValue(undefined),
}));
let menu: (event: { payload: string }) => void;
const dragEvents = new Map<string, (event: { payload: unknown }) => void>();
vi.mock("@tauri-apps/api/app", () => ({ getVersion: vi.fn() }));
vi.mock("@tauri-apps/plugin-updater", () => ({ check: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: Parameters<typeof tauriInvoke>) =>
    args[0] === "focus_capture" ? Promise.resolve() :
      args[0] === "update_menu" ? updateMenu(args[1]) : invoke(...args),
  isTauri: vi.fn(() => true),
  Channel: class {
    constructor(public onmessage: (message: unknown) => void) {}
  },
  Resource: class {
    async close() {}
  },
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ confirm: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string, handler: typeof menu) => {
    if (name === "editor-action") menu = handler;
    else dragEvents.set(name, handler as (event: { payload: unknown }) => void);
    return () => dragEvents.delete(name);
  },
}));
beforeEach(() => {
  trusted.clear();
  updateMenu.mockClear();
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  HTMLElement.prototype.scrollIntoView = vi.fn();
  vi.mocked(invoke)
    .mockReset()
    .mockImplementation(async (cmd) =>
      cmd === "incoming_documents" ? noIncoming : undefined,
    );
  vi.mocked(confirm).mockReset();
  vi.mocked(getVersion).mockReset().mockResolvedValue("1.0.0-preview");
  vi.mocked(check).mockReset().mockResolvedValue(null);
  localStorage.clear();
  localStorage.setItem("workspace", "{}");
  localStorage.setItem("welcomed", "true");
  // jsdom does not implement modal dialogs.
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new Event("close"));
  };
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(document, "elementFromPoint");
  vi.unstubAllGlobals();
});

function choose(label: string, name: string) {
  const trigger = screen.getByRole("combobox", { name: label });
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  const dialog = within(trigger.closest("dialog") ?? document.body);
  const list = dialog.getByRole("listbox", { name: label });
  const option = within(list).getByRole("option", { name });
  fireEvent.pointerDown(option);
  fireEvent.click(option);
}

test("iOS starts with capture and makes the welcome note available from Home", async () => {
  localStorage.clear();
  const view = render(<MobileEditor />);
  expect(screen.getByRole("region", { name: "Untitled.md" })).toBeTruthy();
  fireEvent.click(overview().getByLabelText("Welcome to Beepky.md"));
  await screen.findByRole("heading", { name: "Welcome to Beepky" });
  expect(
    screen.getByText(/automatically after a pause/),
  ).toBeTruthy();
  await act(async () => fireEvent.click(screen.getByText("Close page")));
  const home = overview();
  expect(home.getByLabelText("Welcome to Beepky.md")).toBeTruthy();
  expect(home.queryByLabelText("Close navigation")).toBeNull();
  expect(home.queryByLabelText("New")).toBeNull();
  fireEvent.click(home.getByText("Return to editor"));
  expect(confirm).not.toHaveBeenCalled();
  expect(screen.getByRole("region", { name: "Untitled.md" })).toBeTruthy();
  view.unmount();
  render(<MobileEditor />);
  expect(screen.getByRole("region", { name: "Untitled.md" })).toBeTruthy();
});

function overview() {
  if (!screen.queryByRole("complementary", { name: "Home" }))
    fireEvent.click(screen.getByRole("button", { name: "Home" }));
  return within(screen.getByRole("complementary", { name: "Home" }));
}
async function openMobileBook() {
  fireEvent.click(screen.getByLabelText("Document sidebar"));
  fireEvent.click(screen.getByRole("tab", { name: "Book" }));
  return within(await screen.findByLabelText("Documentation"));
}
function renderOverview() {
  const view = render(<MobileEditor />);
  overview();
  return view;
}

test("iOS opens a file without its folder, protects edits and reopens the saved original", async () => {
  const id = "file:note";
  const name = "Note.md";
  const path = [name];
  let content = "Before";
  let version = "v1";
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_documents") return noIncoming;
    if (cmd === "export_document") return true;
    const { request } = args as {
      request: { action: string; content: string };
    };
    switch (request.action) {
      case "locations":
      case "remove":
        return { entries: [] };
      case "open":
        return { files: [{ id, name, content, version }], errors: [] };
      case "save":
        content = request.content;
        version = "v2";
        return { version };
      case "read":
      case "version":
        return { content, version };
      default:
        throw Error(request.action);
    }
  });
  const view = render(<MobileEditor />);
  fireEvent.click(overview().getByLabelText("Open file"));
  await screen.findByText(content);
  fireEvent.click(screen.getByText("Source"));
  fireEvent.change(screen.getByLabelText("Markdown source"), {
    target: { value: "Edited" },
  });
  await act(async () => fireEvent.click(screen.getByText("Save as…")));
  expect(invoke).toHaveBeenLastCalledWith("export_document", {
    name,
    content: "Edited",
  });
  expect(content).toBe("Before");
  const nav = overview();
  await act(async () => fireEvent.click(nav.getByLabelText("Open file")));
  expect(screen.getByDisplayValue("Edited")).toBeTruthy();
  expect(screen.queryByLabelText("Next page")).toBeNull();
  await act(async () => fireEvent.click(screen.getByLabelText("Save")));
  expect(invoke).toHaveBeenLastCalledWith("mobile_location", {
    request: { action: "save", id, path, version: "v1", content: "Edited" },
  });
  expect(screen.queryByLabelText("Unsaved changes")).toBeNull();
  fireEvent.click(screen.getByText("Pin document"));
  view.unmount();
  expect(JSON.stringify(localStorage)).not.toContain("Edited");
  content = "Updated elsewhere";
  render(<MobileEditor />);
  fireEvent.click(await screen.findByLabelText("Resume Note.md"));
  await screen.findByText(content);
  expect(screen.getByText("Unpin")).toBeTruthy();
  expect(invoke).toHaveBeenCalledWith("mobile_location", {
    request: { action: "locations", openFiles: [id] },
  });
  expect(invoke).toHaveBeenCalledWith("mobile_location", {
    request: { action: "read", id, path },
  });
  expect(screen.queryByText("Save to folder…")).toBeNull();
  expect(invoke).not.toHaveBeenCalledWith("mobile_location", {
    request: expect.objectContaining({ action: "list" }),
  });
  fireEvent.click(screen.getByLabelText("Close file"));
  expect(screen.getByRole("complementary", { name: "Home" })).toBeTruthy();
  expect(invoke).not.toHaveBeenCalledWith("mobile_location", {
    request: { action: "remove", id },
  });
  fireEvent.click(screen.getByLabelText(name));
  await act(async () => fireEvent.click(screen.getByText("Forget page…")));
  expect(invoke).toHaveBeenLastCalledWith("mobile_location", {
    request: { action: "remove", id },
  });
});

test("mobile serializes autosave, preserves later typing and retries only on request", async () => {
  const writes: { content: string; version: string }[] = [];
  let finish!: (value: { version: string }) => void;
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_documents")
      return {
        files: [
          {
            name: "Draft.md",
            content: "Start",
            version: "one",
            id: "file:draft",
          },
        ],
        errors: [],
      };
    const { request } = args as {
      request: { action: string; content: string; version: string };
    };
    if (request.action === "locations") return { entries: [] };
    if (request.action !== "save") throw Error(request.action);
    writes.push(request);
    if (writes.length === 1)
      return new Promise((resolve) => {
        finish = resolve;
      });
    if (writes.length === 2) throw Error("Provider offline");
    return { version: "three" };
  });
  render(<MobileEditor />);
  await screen.findByText("Start");
  fireEvent.click(screen.getByText("Source"));
  const field = screen.getByLabelText("Markdown source");
  const type = (value: string) =>
    fireEvent.change(field, { target: { value } });
  vi.useFakeTimers();
  try {
    type("First");
    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(writes).toHaveLength(0);
    act(() => {
      vi.advanceTimersByTime(200);
    });
    type("Second");
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(writes).toHaveLength(1);
    await act(async () => finish({ version: "two" }));
    expect(screen.getByDisplayValue("Second")).toBe(field);
    await act(async () => {
      vi.advanceTimersByTime(800);
    });
    expect(screen.getByText(/Provider offline/)).toBeTruthy();
    type("Third");
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(writes).toHaveLength(2);
    await act(async () => fireEvent.click(screen.getByText("Retry")));
    expect(writes.map((r) => [r.content, r.version])).toEqual([
      ["First", "one"],
      ["Second", "two"],
      ["Third", "two"],
    ]);
    expect(screen.queryByText(/Provider offline/)).toBeNull();
    type("Background");
    await act(async () => fireEvent(window, new Event("pagehide")));
    expect(writes[3]).toMatchObject({
      content: "Background",
      version: "three",
    });
  } finally {
    vi.useRealTimers();
  }
});

test("capture stays editable during a slow reopen and ignores unused blank pages", async () => {
  localStorage.setItem(
    "beepky.pages",
    JSON.stringify({
      pages: [{ id: 7, file: { root: "file:slow", path: ["Slow.md"] } }],
    }),
  );
  let finish!: (value: { version: string; content: string }) => void;
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === "incoming_documents") return noIncoming;
    if ((args as { request: { action: string } }).request.action === "read")
      return new Promise((resolve) => {
        finish = resolve;
      });
    return { entries: [] };
  });
  render(<MobileEditor />);
  await screen.findByLabelText("Start checklist");
  fireEvent.click(screen.getByText("Source"));
  fireEvent.change(screen.getByLabelText("Markdown source"), {
    target: { value: "On the train" },
  });
  expect(JSON.stringify(localStorage)).toContain("On the train");
  await act(async () => finish({ content: "Old file", version: "1" }));
  expect(screen.getByDisplayValue("On the train")).toBeTruthy();
  fireEvent.click(overview().getByLabelText("New note"));
  expect(await screen.findByLabelText("Resume On the train.md")).toBeTruthy();
  const home = overview();
  expect(home.queryByText("Untitled.md")).toBeNull();
  fireEvent.click(home.getByLabelText("Search notes"));
  fireEvent.change(screen.getByRole("searchbox"), {
    target: { value: "train" },
  });
  await waitFor(() =>
    expect(screen.getByRole("option").hasAttribute("disabled")).toBe(false),
  );
  fireEvent.click(screen.getByRole("option"));
  await screen.findByText("On the train");
});

test("iOS exports the edited copy and keeps a cancelled save dirty", async () => {
  vi.mocked(invoke)
    .mockResolvedValueOnce({ entries: [] })
    .mockResolvedValueOnce({
      files: [
        { name: "Note.md", content: "Before" },
        { name: "Other.md", content: "Second" },
      ],
      errors: [],
    })
    .mockResolvedValueOnce(false)
    .mockResolvedValueOnce(true);
  render(<MobileEditor />);
  await screen.findByText("Before");
  fireEvent.click(screen.getByText("Source"));
  const field = await screen.findByLabelText("Markdown source");
  fireEvent.change(field, { target: { value: "After" } });
  await act(async () => fireEvent.click(screen.getByText("Save as…")));
  expect(invoke).toHaveBeenLastCalledWith("export_document", {
    name: "Note.md",
    content: "After",
  });
  vi.mocked(confirm).mockResolvedValue(false);
  await act(async () => fireEvent.click(screen.getByText("Forget page…")));
  expect(confirm).toHaveBeenCalledOnce();
  expect(screen.getByDisplayValue("After")).toBe(field);
  fireEvent.click(screen.getByLabelText("Next page"));
  await screen.findByText("Second");
  fireEvent.click(screen.getByLabelText("Previous page"));
  await screen.findByText("After");
  expect(screen.getByLabelText("Unsaved changes")).toBeTruthy();
  await act(async () => fireEvent.click(screen.getByText("Save as…")));
  expect(screen.queryByLabelText("Unsaved changes")).toBeNull();
  fireEvent.click(overview().getByText("New CSV"));
  await screen.findByRole("region", { name: "Untitled.csv" });
  expect(confirm).toHaveBeenCalledOnce();
});

test("iOS opens incoming copies after dialogs, retains dirty pages and never saves when sharing", async () => {
  let files = [{ name: "Inbox.md", content: "# Imported" }];
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "incoming_documents") return { files, errors: [] };
    if (cmd === "mobile_location") return { entries: [] };
    throw Error(cmd);
  });
  render(<MobileEditor />);
  await screen.findByRole("heading", { name: "Imported" });
  fireEvent.click(screen.getByText("Source"));
  fireEvent.change(screen.getByLabelText("Markdown source"), {
    target: { value: "Unpublished draft" },
  });
  await act(async () => fireEvent.click(screen.getByText("Share a copy…")));
  expect(invoke).toHaveBeenLastCalledWith("mobile_location", {
    request: {
      action: "share",
      path: ["Inbox.md"],
      content: "Unpublished draft",
    },
  });
  expect(screen.getByLabelText("Unsaved changes")).toBeTruthy();
  fireEvent.click(screen.getByLabelText("Settings"));
  files = [
    { name: "Inbox.md", content: "# Another copy" },
    { name: "Page.mdx", content: "# Source only" },
  ];
  await act(async () => menu({ payload: "incoming" }));
  expect(screen.queryByText("Another copy")).toBeNull();
  fireEvent.click(screen.getByLabelText("Close settings"));
  await screen.findByRole("heading", { name: "Another copy" });
  expect(screen.queryByText("Save")).toBeNull();
  fireEvent.click(screen.getByLabelText("Previous page"));
  await screen.findByText("Unpublished draft");
  expect(screen.getByLabelText("Unsaved changes")).toBeTruthy();
  expect(localStorage.workspace).not.toContain("Inbox.md");
});

test("mobile Command keys use the same search, overview, save and close actions as touch", async () => {
  vi.stubGlobal("innerWidth", 390);
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_documents") return noIncoming;
    if (cmd === "mobile_location") {
      if ((args as { request: { action: string } }).request.action === "open")
        return {
          files: [
            {
              name: "Keys.md",
              content: "# External",
              id: "file:keys",
              version: "1",
            },
          ],
          errors: [],
        };
      return { entries: [] };
    }
    if (cmd === "export_document") return false;
    throw Error(cmd);
  });
  const key = (key: string, extra = {}) =>
    fireEvent.keyDown(window, { key, metaKey: true, ...extra });
  render(<MobileEditor />);
  await act(async () => key("o"));
  await screen.findByRole("heading", { name: "External" });
  key("e");
  const dialog = screen.getByRole("complementary", { name: "Home" });
  const row = within(dialog).getByLabelText("Return to Keys.md");
  row.closest(".md-go-list")!.getBoundingClientRect = () => new DOMRect(0, 0, 390, 260);
  row.getBoundingClientRect = () => new DOMRect(400, 68, 120, 144);
  key("1");
  expect(dialog.isConnected).toBe(true);
  row.getBoundingClientRect = () => new DOMRect(0, 112, 390, 44);
  key("Meta");
  await waitFor(() =>
    expect(row.getAttribute("aria-keyshortcuts")).toBe("Meta+1"),
  );
  key("1");
  fireEvent.keyUp(window, { key: "Meta" });
  expect(dialog.isConnected).toBe(false);
  key("p");
  expect(screen.getByRole("searchbox")).toBeTruthy();
  key("F", { shiftKey: true });
  expect(screen.getByText("Text").getAttribute("aria-pressed")).toBe("true");
  key("f");
  expect(screen.getByRole("search", { name: "Document" })).toBeTruthy();
  fireEvent.click(screen.getByLabelText("Close find"));
  key(",");
  key("n");
  expect(screen.queryByLabelText("Previous page")).toBeNull();
  fireEvent.click(screen.getByLabelText("Close settings"));
  await act(async () => key("O", { shiftKey: true }));
  expect(invoke).toHaveBeenLastCalledWith("mobile_location", {
    request: { action: "add" },
  });
  key("n", { repeat: true });
  key("n", { isComposing: true });
  key("n", { altKey: true });
  expect(screen.queryByLabelText("Previous page")).toBeNull();
  key("e");
  await act(async () => key("n"));
  expect(screen.queryByRole("complementary", { name: "Home" })).toBeNull();
  fireEvent.click(screen.getByText("Source"));
  fireEvent.change(screen.getByLabelText("Markdown source"), {
    target: { value: "Unsaved via keyboard" },
  });
  await act(async () => key("s"));
  expect(invoke).toHaveBeenLastCalledWith("export_document", {
    name: "Unsaved via keyboard.md",
    content: "Unsaved via keyboard",
  });
  await act(async () => key("w"));
  expect(confirm).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText("Unsaved via keyboard.md"));
  expect(await screen.findByText("Unsaved via keyboard")).toBeTruthy();
});

test("mobile keeps local notes through capture launches and forgets closed notes", async () => {
  vi.mocked(invoke).mockImplementation(async (cmd) =>
    cmd === "mobile_location"
      ? { entries: [] }
      : cmd === "incoming_documents"
        ? noIncoming
        : true,
  );
  const view = render(<MobileEditor />);
  for (const text of ["First recovery", "Second recovery"]) {
    fireEvent.click(screen.getByText("Source"));
    fireEvent.change(screen.getByLabelText("Markdown source"), {
      target: { value: text },
    });
    if (text.startsWith("First"))
      await act(async () =>
        fireEvent.click(screen.getByLabelText("New document")),
      );
  }
  view.unmount();
  const reopened = render(<MobileEditor />);
  fireEvent.click(await screen.findByLabelText("Resume Second recovery.md"));
  await screen.findByText("Second recovery");
  fireEvent.click(screen.getByLabelText("Previous page"));
  await screen.findByText("First recovery");
  expect(screen.queryByText(/Recovered draft/)).toBeNull();
  expect(screen.queryByText("Save")).toBeNull();
  await act(async () => fireEvent.click(screen.getByText("Save as…")));
  fireEvent.click(screen.getByLabelText("Next page"));
  await screen.findByText("Second recovery");
  vi.mocked(confirm).mockResolvedValueOnce(true);
  await act(async () => fireEvent.click(screen.getByText("Forget page…")));
  reopened.unmount();
  render(<MobileEditor />);
  expect(screen.queryByText(/Recovered draft/)).toBeNull();
  expect(
    Object.keys(localStorage).filter((key) =>
      key.startsWith("beepky.recovery."),
    ),
  ).toEqual([]);
});

test("mobile reopens linked files from their provider alongside open copies", async () => {
  const root = { id: "local", path: "Notes" };
  localStorage.workspace = JSON.stringify({
    recent: [{ root, path: "Home.md" }],
  });
  let content = "First read";
  let files = [{ name: "Copy.md", content: "Imported text" }];
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_documents") return { files, errors: [] };
    const { action } = (args as { request: { action: string } }).request;
    if (action === "locations")
      return { entries: [{ id: root.id, name: root.path }] };
    if (action === "read" || action === "icon")
      return { content, version: "1" };
    return { entries: [] };
  });
  const view = render(<MobileEditor />);
  await screen.findByText("Imported text");
  fireEvent.click(await overview().findByText("Home.md"));
  await screen.findByText(content);
  view.unmount();
  expect(JSON.stringify(localStorage)).not.toContain(content);
  content = "New provider version";
  files = [];
  const reopened = render(<MobileEditor />);
  fireEvent.click(await screen.findByLabelText("Resume Home.md"));
  await screen.findByText(content);
  fireEvent.click(screen.getByLabelText("Previous page"));
  await screen.findByText("Imported text");
  expect(screen.queryByLabelText("Unsaved changes")).toBeNull();
  await act(async () => fireEvent.click(screen.getByText("Forget page…")));
  reopened.unmount();
  expect(JSON.stringify(localStorage)).not.toContain("Imported text");
});

test("mobile keeps the last recovery copy and warns if storage fills", async () => {
  const view = render(<MobileEditor />);
  fireEvent.click(screen.getByText("Source"));
  const source = screen.getByLabelText("Markdown source");
  fireEvent.change(source, { target: { value: "Backed up" } });
  const write = vi
    .spyOn(Storage.prototype, "setItem")
    .mockImplementation(() => {
      throw Error("Quota exceeded");
    });
  try {
    fireEvent.change(source, { target: { value: "Still editing" } });
    expect(screen.getByRole("alert").textContent).toContain(
      "Recovery storage unavailable",
    );
    expect(screen.getByDisplayValue("Still editing")).toBeTruthy();
  } finally {
    write.mockRestore();
  }
  view.unmount();
  render(<MobileEditor />);
  fireEvent.click(await screen.findByLabelText("Resume Backed up.md"));
  await screen.findByText("Backed up");
});

test("mobile quick capture persists separately and inserts only on demand", async () => {
  const view = render(<MobileEditor />);
  fireEvent.click(await screen.findByLabelText("Sticky note"));
  fireEvent.change(await screen.findByLabelText("Sticky text"), {
    target: { value: "Remember this" },
  });
  expect(screen.queryByLabelText("Unsaved changes")).toBeNull();
  view.unmount();
  render(<MobileEditor />);
  fireEvent.click(screen.getByText("Saved stickies…"));
  fireEvent.change(screen.getByLabelText("Show stickies"), {
    target: { value: "All" },
  });
  fireEvent.click(screen.getByText("Remember this"));
  expect(screen.getByDisplayValue("Remember this")).toBeTruthy();
  fireEvent.click(screen.getByText("Insert into document"));
  await screen.findByText("Remember this");
  expect(screen.getByLabelText("Unsaved changes")).toBeTruthy();
});

test("mobile daily files are created once, rechecked on launch and refreshed without overwriting edits", async () => {
  let content = "";
  let version = "1";
  let created = 0;
  let filename = "";
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_documents") return noIncoming;
    const request = (
      args as { request: { action: string; content: string; path: string[] } }
    ).request;
    switch (request.action) {
      case "locations":
        return { entries: [{ id: "local", name: "Local" }] };
      case "list":
        return {
          entries: filename ? [{ name: filename, directory: false }] : [],
        };
      case "create":
        created++;
        filename = request.path[0];
        content = request.content;
        return { version };
      case "version":
        return { version };
      case "icon":
      case "read":
        return { content, version };
      default:
        throw Error(request.action);
    }
  });
  const view = renderOverview();
  fireEvent.click(await screen.findByText("Daily file…"));
  fireEvent.click(screen.getByLabelText("Open at launch"));
  await act(async () => fireEvent.click(screen.getByText("Open today")));
  expect(filename).toMatch(/^\d{4}-\d{2}-\d{2}\.md$/);
  view.unmount();
  render(<MobileEditor />);
  await screen.findByRole("region", { name: filename });
  expect(created).toBe(1);
  version = "2";
  content = "External edit";
  fireEvent(document, new Event("visibilitychange"));
  await screen.findByText(content);
  expect(screen.queryByLabelText("Unsaved changes")).toBeNull();
  fireEvent.click(screen.getByText("Source"));
  fireEvent.change(screen.getByLabelText("Markdown source"), {
    target: { value: "My edit" },
  });
  version = "3";
  content = "Remote edit";
  fireEvent(document, new Event("visibilitychange"));
  fireEvent.click(await screen.findByText("Compare…"));
  fireEvent.click(await screen.findByText("Merge edits…"));
  fireEvent.change(screen.getByLabelText("Merge into the latest version"), {
    target: { value: "Merged edit" },
  });
  fireEvent.click(screen.getByText("Use merged draft"));
  await screen.findByText("Merged edit");
  fireEvent.click(screen.getByLabelText("Previous page"));
  await screen.findByText("My edit");
});

test("mobile locations preserve drafts, check versions and disconnect without deleting files", async () => {
  const root = { id: "files", name: "Notes" };
  const previous = { id: "other", name: "Archive" };
  const file = { name: "Roadmap.md", directory: false };
  vi.mocked(invoke)
    .mockResolvedValueOnce({ entries: [previous] })
    .mockResolvedValueOnce(noIncoming)
    .mockResolvedValueOnce({ entries: [previous, root], added: root.id })
    .mockResolvedValueOnce({ entries: [{ name: "Plans", directory: true }] })
    .mockResolvedValueOnce({ entries: [file] })
    .mockResolvedValueOnce({ content: "Before" }) // icon prefix
    .mockResolvedValueOnce({ content: "Before", version: "one" });
  render(<MobileEditor />);
  const nav = overview();
  const tap = async (label: string) =>
    act(async () => {
      fireEvent.click(await nav.findByRole("button", { name: label }));
    });
  await nav.findByRole("group", { name: "Archive" });
  await tap("Add location");
  await act(async () => fireEvent.click(nav.getByText("Files folder…")));
  await tap("Plans");
  await tap(file.name);
  expect(invoke).toHaveBeenLastCalledWith("mobile_location", {
    request: { action: "read", id: "files", path: ["Plans", file.name] },
  });
  fireEvent.click(screen.getByText("Source"));
  const field = await screen.findByLabelText("Markdown source");
  fireEvent.change(field, { target: { value: "Edited" } });
  const reopened = overview();
  expect(await reopened.findByRole("group", { name: "Archive" })).toBeTruthy();
  const calls = vi.mocked(invoke).mock.calls.length;
  fireEvent.click(reopened.getByLabelText(`Return to ${file.name}`));
  expect(invoke).toHaveBeenCalledTimes(calls);
  vi.mocked(invoke).mockResolvedValueOnce(true);
  await act(async () =>
    fireEvent.keyDown(window, { key: "S", metaKey: true, shiftKey: true }),
  );
  expect(invoke).toHaveBeenLastCalledWith("export_document", {
    name: file.name,
    content: "Edited",
  });
  expect(screen.getByLabelText("Unsaved changes")).toBeTruthy();
  vi.mocked(invoke).mockRejectedValueOnce("The original changed.");
  await act(async () => fireEvent.click(screen.getByLabelText("Save")));
  expect(screen.getByText("The original changed.")).toBeTruthy();
  expect(screen.getByDisplayValue("Edited")).toBe(field);
  expect(screen.getByLabelText("Unsaved changes")).toBeTruthy();
  vi.mocked(invoke).mockResolvedValueOnce({ version: "two" });
  await act(async () => fireEvent.keyDown(window, { key: "s", metaKey: true }));
  expect(invoke).toHaveBeenLastCalledWith("mobile_location", {
    request: {
      action: "save",
      id: "files",
      path: ["Plans", file.name],
      content: "Edited",
      version: "one",
    },
  });
  expect(screen.queryByLabelText("Unsaved changes")).toBeNull();
  fireEvent.change(field, { target: { value: "Local" } });
  vi.mocked(invoke)
    .mockResolvedValueOnce({ entries: [] })
    .mockResolvedValueOnce({ entries: [previous] });
  fireEvent.click(overview().getByRole("button", { name: "Browse Notes" }));
  fireEvent.click(screen.getByLabelText("Browse options"));
  fireEvent.click(screen.getByLabelText("Location settings for Notes"));
  vi.mocked(confirm).mockResolvedValueOnce(true);
  await act(async () =>
    fireEvent.click(screen.getByLabelText("Disconnect Notes")),
  );
  expect(screen.queryByText("Save")).toBeNull();
  expect(screen.getByDisplayValue("Local")).toBe(field);
  expect(invoke).toHaveBeenLastCalledWith("mobile_location", {
    request: { action: "remove", id: "files" },
  });
  expect(screen.getByLabelText("Unsaved changes")).toBeTruthy();
});

test("mobile reuses location icons, writing settings and Markdown actions without desktop integrations", async () => {
  const roots = [
    { id: "first", name: "Notes" },
    { id: "second", name: "Archive" },
  ];
  vi.mocked(invoke).mockImplementation(async (cmd, args) =>
    cmd === "incoming_documents"
      ? noIncoming
      : {
          entries:
            (args as { request: { action: string } }).request.action ===
            "locations"
              ? roots
              : [],
        },
  );
  const view = renderOverview();
  fireEvent.click(await screen.findByText("Reorder locations"));
  fireEvent.click(screen.getByLabelText("Move Notes down"));
  const order = () =>
    Array.from(document.querySelectorAll(".md-go-location"), (row) =>
      row.getAttribute("aria-label"),
    );
  expect(order()).toEqual(["Archive", "Notes"]);
  fireEvent.click(screen.getByText("Finish reordering"));
  const icon = async () =>
    (await screen.findByRole("group", { name: "Notes" })).querySelector(
      ".md-location-icon",
    )!;
  const editIcon = async () => {
    fireEvent.click(await icon());
    expect(screen.getByRole("heading", { name: "Notes" })).toBeTruthy();
    expect(screen.queryByLabelText("Choose logo")).toBeNull();
    fireEvent.click(screen.getByLabelText("Browse options"));
    fireEvent.click(screen.getByLabelText("Location settings for Notes"));
  };
  await editIcon();
  expect(screen.queryByText("Install MCP…")).toBeNull();
  fireEvent.change(screen.getByLabelText("Choose logo"), {
    target: { files: [new File(["x"], "icon.svg", { type: "image/svg+xml" })] },
  });
  expect((await screen.findByRole("alert")).textContent).toContain("PNG");
  fireEvent.change(screen.getByLabelText("Emoji"), {
    target: { value: "👩🏽‍💻 more" },
  });
  fireEvent.click(screen.getByText("Set emoji"));
  fireEvent.click(screen.getByLabelText("Back to Locations"));
  expect((await icon()).textContent).toBe("👩🏽‍💻");
  expect(
    screen
      .getByRole("group", { name: "Archive" })
      .querySelector(".md-location-icon")!.textContent,
  ).toBe("");
  fireEvent.click(screen.getByText("Return to editor"));
  fireEvent.click(screen.getByLabelText("Settings"));
  expect(screen.queryByText("Finder")).toBeNull();
  expect(screen.queryByText("Updates")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "App theme" }));
  fireEvent.click(screen.getByRole("button", { name: "Dark" }));
  fireEvent.click(screen.getByLabelText("Back to settings"));
  fireEvent.click(screen.getByRole("button", { name: "Page layout" }));
  choose("Page width", "Wide");
  choose("Text size", "Large");
  choose("Writing focus", "Dim others");
  fireEvent.click(screen.getByLabelText("Back to settings"));
  fireEvent.change(screen.getByLabelText("Search settings"), { target: { value: "typeface" } });
  expect(screen.queryByRole("button", { name: "App theme" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Writing space" }));
  choose("Writing style", "Handwritten");
  fireEvent.click(screen.getByLabelText("Close settings"));
  expect(screen.getByRole("main").dataset.typeface).toBe("Shantell Sans");
  fireEvent.click(screen.getByText("Exit focus"));
  expect(invoke).toHaveBeenCalledTimes(3);
  view.unmount();
  renderOverview();
  expect((await icon()).textContent).toBe("👩🏽‍💻");
  expect(order()).toEqual(["Archive", "Notes"]);
  fireEvent.keyDown((await icon()).closest("button")!, {
    altKey: true,
    key: "ArrowUp",
  });
  expect(order()).toEqual(["Notes", "Archive"]);
  expect(document.documentElement.classList.contains("dark")).toBe(true);
  expect(screen.getByRole("main").dataset).toMatchObject({
    width: "Wide",
    size: "Large",
  });
  await editIcon();
  fireEvent.click(screen.getByText("Reset icon"));
  fireEvent.click(screen.getByLabelText("Back to Locations"));
  expect((await icon()).textContent).toBe("");
  fireEvent.click(screen.getByText("Return to editor"));
  fireEvent.click(screen.getByText("Page icon…"));
  fireEvent.change(screen.getByLabelText("Emoji"), { target: { value: "🍏" } });
  fireEvent.click(screen.getByText("Set emoji"));
  expect(screen.getByLabelText("Change page icon").textContent).toContain("🍏");
  fireEvent.click(await screen.findByText("Insert table"));
  expect(await screen.findByRole("table")).toBeTruthy();
});

test("phone location cards browse only the selected repository for an icon", async () => {
  vi.stubGlobal("innerWidth", 390);
  const root = { id: "repo", name: "org/docs", branch: "main" };
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_documents") return noIncoming;
    const { action, path } = (args as { request: { action: string; path: string[] } }).request;
    if (action === "locations") return { entries: [root] };
    if (action === "tree") return { entries: [], version: "tip", truncated: false };
    if (action === "images") return {
      entries: path.length ? [{ name: "logo.PNG", directory: false }] : [{ name: "assets", directory: true }],
    };
    if (action === "image") return { content: "AA==" };
    throw Error(action);
  });
  vi.stubGlobal("atob", () => "\0");
  vi.stubGlobal("createImageBitmap", async () => ({
    width: 20,
    height: 20,
    close() {},
  }));
  const png = "data:image/png;base64,AA==";
  const canvas = vi
    .spyOn(HTMLCanvasElement.prototype, "getContext")
    .mockReturnValue({ drawImage() {} } as unknown as CanvasRenderingContext2D);
  const encode = vi
    .spyOn(HTMLCanvasElement.prototype, "toDataURL")
    .mockReturnValue(png);
  try {
    render(<MobileEditor />);
    overview();
    const card = await screen.findByRole("group", { name: "org/docs · main" });
    expect(within(card).getByText("Read only")).toBeTruthy();
    fireEvent.click(within(card).getByLabelText("Browse org/docs · main"));
    fireEvent.click(screen.getByLabelText("Browse options"));
    fireEvent.click(
      screen.getByLabelText("Location settings for org/docs · main"),
    );
    fireEvent.click(screen.getByText("Choose from location…"));
    fireEvent.click(await screen.findByText("assets"));
    expect(invoke).toHaveBeenLastCalledWith("mobile_location", {
      request: { action: "images", id: "repo", path: ["assets"] },
    });
    fireEvent.click(await screen.findByText("logo.PNG"));
    expect(invoke).toHaveBeenLastCalledWith("mobile_location", {
      request: { action: "image", id: "repo", path: ["assets", "logo.PNG"] },
    });
    fireEvent.click(await screen.findByText("Use as location icon"));
    fireEvent.click(screen.getByLabelText("Back to Locations"));
    expect(
      screen
        .getByRole("group", { name: "org/docs · main" })
        .querySelector(".md-location-icon img")
        ?.getAttribute("src"),
    ).toBe(png);
  } finally {
    canvas.mockRestore();
    encode.mockRestore();
  }
});

test("mobile reviews multiple branch edits together and inspects published activity and authors", async () => {
  const root = {
    id: "repo",
    name: "org/docs",
    branch: "topic",
    account: "writer",
  };
  const commit = {
    hash: "a".repeat(40),
    subject: "Refresh both",
    time: "1",
    author: "Kit",
    paths: [],
    total: 2,
  };
  const pushes: unknown[] = [];
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_documents") return noIncoming;
    const request = (args as { request: { action: string; path: string[] } })
      .request;
    switch (request.action) {
      case "locations":
        return { entries: [root] };
      case "list":
        return {
          entries: ["A.md", "B.md"].map((name) => ({ name, directory: false })),
        };
      case "icon":
        return { content: "" };
      case "read":
        return { content: "Before", version: request.path[0] };
      case "history":
        return { history: request.path.length ? [] : [commit] };
      case "publish":
        pushes.push(request);
        return { versions: { "A.md": "changed-a", "B.md": "changed-b" } };
      case "changes":
        return {
          changes: [{ filename: "B.md", status: "modified", patch: "+edited" }],
        };
      case "blame":
        return {
          content: "Branch text",
          ranges: [
            {
              startingLine: 1,
              endingLine: 1,
              commit: { oid: commit.hash, author: { name: "Kit" } },
            },
          ],
        };
      default:
        throw Error(request.action);
    }
  });
  render(<MobileEditor />);
  for (const name of ["A.md", "B.md"]) {
    const nav = overview();
    fireEvent.click(
      within(
        await nav.findByRole("group", { name: "org/docs · topic" }),
      ).getByLabelText("Browse org/docs · topic"),
    );
    if (name === "B.md") {
      const home = within(nav.getByLabelText("Location overview"));
      expect(home.getByText("Unsaved")).toBeTruthy();
      fireEvent.click(home.getByText("Changes"));
      fireEvent.click(await home.findByText("Refresh both"));
      await home.findByText("+edited");
      expect(pushes).toEqual([]);
    }
    fireEvent.click(await nav.findByTitle(`org/docs · topic/${name}`));
    await screen.findByText("Before");
    fireEvent.click(screen.getByText("Source"));
    fireEvent.change(screen.getByLabelText("Markdown source"), {
      target: { value: `Edited ${name}` },
    });
  }
  await act(async () => fireEvent(window, new Event("pagehide")));
  expect(pushes).toEqual([]);
  fireEvent.click(overview().getByLabelText(/Review 2 unpublished changes/));
  expect(
    (screen.getByText("Commit and push") as HTMLButtonElement).disabled,
  ).toBe(true);
  fireEvent.click(screen.getByLabelText("B.md"));
  expect(
    (screen.getByLabelText("Commit message") as HTMLInputElement).value,
  ).toBe("Update B.md");
  fireEvent.click(
    within(screen.getByRole("dialog", { name: "Review changes" })).getByText(
      "Cancel",
    ),
  );
  fireEvent.click(overview().getByLabelText("B.md"));
  fireEvent.click(
    overview().getByRole("button", { name: "Browse org/docs · topic" }),
  );
  fireEvent.click(screen.getByText("Publish changes…"));
  const dialog = within(screen.getByRole("dialog", { name: "Review changes" }));
  fireEvent.click(dialog.getByText("Select all"));
  expect((dialog.getByLabelText("A.md") as HTMLInputElement).checked).toBe(true);
  expect(dialog.getAllByLabelText("Version comparison")).toHaveLength(2);
  expect(pushes).toEqual([]);
  await act(async () => fireEvent.click(dialog.getByText("Commit and push")));
  expect(pushes).toEqual([
    expect.objectContaining({
      id: root.id,
      documents: ["B.md", "A.md"].map((name) => ({
        path: [name],
        content: `Edited ${name}`,
        version: name,
      })),
    }),
  ]);
  expect(screen.queryByLabelText("Unsaved changes")).toBeNull();
  fireEvent.click(screen.getByText("Version history…"));
  await screen.findByText("No versions here yet.");
  fireEvent.click(screen.getByText("Activity"));
  fireEvent.click(await screen.findByText("Refresh both"));
  await screen.findByText("+edited");
  fireEvent.click(screen.getByText("Authors"));
  await screen.findByText("Branch text");
  fireEvent.click(screen.getByLabelText("Close version history"));
  fireEvent.click(screen.getByLabelText("Previous page"));
  expect(screen.queryByLabelText("Unsaved changes")).toBeNull();
});

test("mobile GitHub review publishes only on confirmation and keeps conflicting work on pull", async () => {
  const root = {
    id: "repo",
    name: "org/docs",
    branch: "feature/docs",
    account: "author",
  };
  const entry = { name: "Page.md", directory: false };
  const path = ["notes", entry.name];
  vi.mocked(invoke)
    .mockResolvedValueOnce({ entries: [] })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce(noIncoming)
    .mockRejectedValueOnce("GitHub rejected the token.")
    .mockResolvedValueOnce({ entries: [root], added: root.id })
    .mockResolvedValueOnce({ entries: [{ name: path.join("/") }], version: "tip", truncated: false })
    .mockImplementation(async (_, args) => {
      switch ((args as { request: { action: string } }).request.action) {
        case "icon": return { content: "Original" };
        case "history": return { history: [] };
        case "read": return { content: "Original", version: "one" };
        default: throw Error("Unexpected request");
      }
    });
  const view = render(<MobileEditor />);
  const nav = overview();
  const add = nav.getByText("GitHub repository…");
  await act(async () => fireEvent.click(add));
  expect(screen.queryByRole("alert")).toBeNull();
  await act(async () => fireEvent.click(add));
  expect(screen.getByRole("alert").textContent).toContain("rejected");
  await act(async () => fireEvent.click(add));
  fireEvent.click(await nav.findByText("notes"));
  fireEvent.click(await nav.findByText(entry.name));
  await screen.findByText("Original");
  expect(screen.queryByText("Save")).toBeNull();
  fireEvent.click(screen.getByText("Pin document"));
  fireEvent.click(screen.getByText("Source"));
  const field = screen.getByLabelText("Markdown source");
  fireEvent.change(field, { target: { value: "Revised" } });
  vi.mocked(invoke).mockResolvedValueOnce(true);
  await act(async () => fireEvent.keyDown(window, { key: "s", metaKey: true }));
  expect(invoke).toHaveBeenLastCalledWith("export_document", {
    name: entry.name,
    content: "Revised",
  });
  expect(screen.getByLabelText("Unsaved changes")).toBeTruthy();
  const calls = vi.mocked(invoke).mock.calls.length;
  fireEvent.click(screen.getByLabelText("Review and publish changes"));
  expect(screen.getByLabelText("Version comparison").textContent).toContain(
    "Revised",
  );
  fireEvent.change(screen.getByLabelText("Commit message"), {
    target: { value: "Edit notes" },
  });
  expect(invoke).toHaveBeenCalledTimes(calls);
  vi.mocked(invoke).mockResolvedValueOnce({ version: "two" });
  await act(async () => fireEvent.click(screen.getByText("Commit and push")));
  expect(invoke).toHaveBeenCalledWith("mobile_location", {
    request: {
      action: "save",
      id: root.id,
      path,
      version: "one",
      message: "Edit notes",
      content: "Revised",
    },
  });
  expect(screen.queryByLabelText("Unsaved changes")).toBeNull();
  fireEvent.change(field, { target: { value: "Unpublished" } });
  fireEvent.click(screen.getByText("Review and push…"));
  vi.mocked(invoke).mockRejectedValueOnce("Pull the latest version.");
  await act(async () => fireEvent.click(screen.getByText("Commit and push")));
  expect(screen.getByRole("alert").textContent).toContain("Pull");
  expect(invoke).toHaveBeenLastCalledWith("mobile_location", {
    request: expect.objectContaining({ version: "two" }),
  });
  fireEvent.click(
    within(screen.getByRole("dialog", { name: "Review changes" })).getByText(
      "Cancel",
    ),
  );
  vi.mocked(invoke).mockResolvedValueOnce({
    version: "three",
    content: "External change",
  });
  await act(async () => fireEvent.click(screen.getByText("Pull latest file…")));
  expect(screen.getByDisplayValue("Unpublished")).toBe(field);
  fireEvent.click(screen.getByText("Open latest"));
  await screen.findByText("External change");
  fireEvent.click(screen.getByLabelText("Previous page"));
  await screen.findByText("Unpublished");
  expect(screen.getByLabelText("Unsaved changes")).toBeTruthy();
  expect(screen.queryByText("Review and push…")).toBeNull();
  expect(localStorage.workspace).not.toContain("Unpublished");
  view.unmount();
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_documents") return noIncoming;
    const request = (args as { request: { action: string; path: string[] } })
      .request;
    if (request.action === "locations")
      return { entries: [{ ...root, account: undefined }] };
    if (request.action === "list")
      return {
        entries: request.path.length
          ? [entry]
          : [{ name: "notes", directory: true }],
      };
    if (request.action === "read")
      return { content: "Read only", version: "three" };
    throw Error(request.action);
  });
  renderOverview();
  fireEvent.click(
    await within(
      (await screen.findByText("Pinned")).closest("details")!,
    ).findByTitle("org/docs · feature/docs/notes/Page.md"),
  );
  expect(
    ((await screen.findByText("GitHub · Read only")) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  expect(invoke).toHaveBeenCalledWith("mobile_location", {
    request: { action: "read", id: root.id, path },
  });
});

test("mobile history restores to a draft, keeps unsaved work and uses the original blob on push", async () => {
  const root = {
    id: "repo",
    name: "org/docs",
    branch: "topic",
    account: "author",
  };
  const path = ["Guide.md"];
  const hash = "1".repeat(40);
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_documents") return noIncoming;
    if (cmd !== "mobile_location") throw Error(cmd);
    const { action } = (args as { request: { action: string } }).request;
    if (action === "locations") return { entries: [root] };
    if (action === "list")
      return { entries: [{ name: path[0], directory: false }] };
    if (action === "read")
      return { content: "# Today", version: "original-blob" };
    if (action === "history")
      return {
        history: [
          {
            hash,
            subject: "Initial guide",
            author: "Sam",
            profile: { id: 123, login: "sam" },
            time: "1700000000",
            paths: path,
            total: 1,
          },
        ],
      };
    if (action === "snapshot")
      return { content: "# Yesterday", version: "historic-blob" };
    if (action === "save") return { version: "new-blob" };
    throw Error(action);
  });
  renderOverview();
  fireEvent.click(
    await screen.findByRole("button", { name: "Browse org/docs · topic" }),
  );
  fireEvent.click(await screen.findByText("Guide.md"));
  await screen.findByRole("heading", { name: "Today" });
  fireEvent.click(screen.getByText("Source"));
  fireEvent.change(screen.getByLabelText("Markdown source"), {
    target: { value: "Unsaved alternative" },
  });
  fireEvent.click(screen.getByText("Version history…"));
  const dialog = within(
    screen.getByRole("dialog", { name: "Version history" }),
  );
  const initial = await dialog.findByText("Initial guide");
  expect(document.querySelector(".md-author")).toBeNull();
  expect(invoke).not.toHaveBeenCalledWith("mobile_location", {
    request: expect.objectContaining({ latestOnly: true }),
  });
  fireEvent.click(initial);
  await dialog.findByText("Restore as draft");
  expect(document.querySelector(".md-author")).toBeNull();
  expect(invoke).toHaveBeenLastCalledWith("mobile_location", {
    request: { action: "snapshot", id: root.id, path, version: hash },
  });
  const diff = dialog.getByLabelText("Version comparison");
  expect(diff.querySelector("ins")?.textContent).toContain("Unsaved");
  expect(diff.textContent).toContain("Yesterday");
  fireEvent.click(dialog.getByText("Preview"));
  await dialog.findByRole("heading", { name: "Yesterday" });
  fireEvent.click(dialog.getByText("Restore as draft"));
  await screen.findByRole("heading", { name: "Yesterday" });
  expect(invoke).not.toHaveBeenCalledWith("mobile_location", {
    request: expect.objectContaining({ action: "save" }),
  });
  expect(screen.getByLabelText("Unsaved changes")).toBeTruthy();
  fireEvent.click(screen.getByLabelText("Previous page"));
  await screen.findByText("Unsaved alternative");
  expect(screen.queryByText("Review and push…")).toBeNull();
  fireEvent.click(screen.getByLabelText("Next page"));
  fireEvent.click(screen.getByText("Review and push…"));
  await act(async () => fireEvent.click(screen.getByText("Commit and push")));
  expect(invoke).toHaveBeenCalledWith("mobile_location", {
    request: expect.objectContaining({
      action: "save",
      path,
      version: "original-blob",
      content: "# Yesterday",
    }),
  });
  expect(localStorage.workspace).not.toContain("Unsaved alternative");
  expect(localStorage.workspace).not.toContain("Yesterday");
});

test.each([390, 1024])(
  "mobile shows shared branch authors in navigation and history at %i px",
  async (width) => {
    vi.stubGlobal("innerWidth", width);
    const root = { id: "repo", name: "org/docs", branch: "topic" };
    const entries = ["Article.md", "Other.md", "Third.md", "Fourth.md"].map(
      (name) => ({ name, directory: false }),
    );
    const article = {
      author: "Jo Park",
      profile: { login: "jo", id: 123 },
      hash: "a".repeat(40),
      subject: "Write article",
      time: "1700000000",
      paths: ["Article.md"],
      total: 1,
    };
    const other = {
      ...article,
      author: "Sam",
      profile: null,
      hash: "b".repeat(40),
      paths: ["Other.md"],
    };
    let branches = 0;
    const latest: string[] = [];
    vi.mocked(invoke).mockImplementation(async (cmd, args) => {
      if (cmd === "incoming_documents") return noIncoming;
      if (cmd !== "mobile_location") throw Error(cmd);
      const { action, path, latestOnly } = (
        args as {
          request: { action: string; path: string[]; latestOnly?: boolean };
        }
      ).request;
      if (action === "locations") return { entries: [root] };
      if (action === "list") return { entries };
      if (action === "title") return { title: null };
      if (action === "read" || action === "snapshot")
        return { content: "# Today", version: "one" };
      if (action === "history") {
        if (!path.length) {
          branches++;
          return { history: [article, other] };
        }
        if (latestOnly) latest.push(path[0]);
        return { history: path[0] === "Article.md" ? [article] : [other] };
      }
      throw Error(action);
    });
    renderOverview();
    fireEvent.click(
      await screen.findByRole("button", { name: "Browse org/docs · topic" }),
    );
    const tree = within(
      screen.getByRole("region", { name: "org/docs · topic" }),
    );
    fireEvent.click((await tree.findByAltText("jo")).closest("button")!);
    await screen.findByRole("heading", { name: "Today" });
    const nav = await openMobileBook();
    expect((await nav.findByAltText("jo")).getAttribute("src")).toBe(
      "https://avatars.githubusercontent.com/u/123?s=48",
    );
    expect(nav.getAllByText("S").length).toBeGreaterThan(0);
    expect(latest.filter((name) => name === "Article.md")).toHaveLength(1);
    fireEvent.click(screen.getByLabelText("Close document sidebar"));
    fireEvent.click(screen.getByText("Version history…"));
    const dialog = within(
      screen.getByRole("dialog", { name: "Version history" }),
    );
    fireEvent.click(await dialog.findByAltText("jo"));
    await dialog.findByText("Restore as draft");
    expect(dialog.getByAltText("jo")).toBeTruthy();
    expect(branches).toBe(1);
  },
);

test("mobile uses the shared pull request review with explicit confirmation and anonymous read-only access", async () => {
  const root = { id: "repo", name: "org/docs", branch: "topic" };
  const pr = {
    number: 3,
    title: "New guide",
    user: { login: "writer", id: 1 },
    head: { ref: "topic", sha: "1".repeat(40) },
    base: { ref: "main", sha: "2".repeat(40) },
    changed_files: 1,
  };
  const posts: unknown[] = [];
  let changes = 2;
  let signedIn = false;
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_documents") return noIncoming;
    const { request } = args as { request: { action: string; kind: string } };
    if (cmd === "mobile_location") {
      if (request.action === "locations")
        return {
          entries: [{ ...root, account: signedIn ? "author" : undefined }],
        };
      if (request.action === "list")
        return { entries: [{ name: "Guide.md", directory: false }] };
      if (request.action === "read")
        return { content: "# Current guide", version: "sha" };
      if (request.action === "history") return { history: [] };
      if (request.action === "merge") {
        posts.push(request);
        return {};
      }
    }
    if (cmd !== "mobile_github") throw Error(cmd);
    if (request.kind === "list")
      return { repo: root.name, base: "main", pulls: [pr] };
    if (request.kind === "read")
      return {
        repo: root.name,
        pr,
        comments: [{ user: pr.user, id: 5, body: "Ready to review" }],
        reviews: [],
        inline: [],
        files: [
          { filename: "Guide.md", changes, patch: "@@ -1 +1 @@\n-Old\n+New" },
        ],
      };
    posts.push(request);
    if (request.kind === "suggest")
      throw Error("The pull request changed. Review the latest version first.");
    return {};
  });
  async function load() {
    const view = renderOverview();
    fireEvent.click(
      await screen.findByRole("button", { name: "Browse org/docs · topic" }),
    );
    fireEvent.click(await screen.findByText("Guide.md"));
    await screen.findByRole("heading", { name: "Current guide" });
    fireEvent.click(screen.getByText("Version history…"));
    const dialog = within(
      screen.getByRole("dialog", { name: "Version history" }),
    );
    await dialog.findByText("No versions here yet.");
    fireEvent.click(dialog.getByText("Pull requests"));
    fireEvent.click(dialog.getByText("Load pull requests"));
    await dialog.findByText("#3 · New guide");
    return { view, dialog };
  }
  const guest = await load();
  expect(guest.dialog.queryByText("New pull request")).toBeNull();
  expect(guest.dialog.getByAltText("writer")).toBeTruthy();
  fireEvent.click(guest.dialog.getByText("#3 · New guide"));
  await guest.dialog.findByText("Ready to review");
  expect(guest.dialog.queryByText("Send to GitHub")).toBeNull();
  expect(guest.dialog.queryByTitle("Suggest a change on line 1")).toBeNull();
  guest.view.unmount();
  localStorage.clear();
  localStorage.setItem("welcomed", "true");
  signedIn = true;
  const { dialog } = await load();
  fireEvent.click(dialog.getByText("New pull request"));
  fireEvent.change(dialog.getByLabelText("Title"), {
    target: { value: "My PR" },
  });
  vi.mocked(confirm).mockResolvedValueOnce(false).mockResolvedValue(true);
  await act(async () =>
    fireEvent.click(dialog.getByText("Create pull request")),
  );
  expect(posts).toEqual([]);
  expect(confirm).toHaveBeenCalledWith(
    expect.stringContaining("org/docs (topic → main) as @author"),
    expect.anything(),
  );
  await act(async () =>
    fireEvent.click(dialog.getByText("Create pull request")),
  );
  expect(posts[0]).toMatchObject({
    kind: "create",
    repo: root.name,
    head: "topic",
    base: "main",
    title: "My PR",
  });
  fireEvent.click(dialog.getByText("#3 · New guide"));
  await dialog.findByText("Ready to review");
  fireEvent.change(dialog.getByLabelText("Response to pull request"), {
    target: { value: "Looks good" },
  });
  await act(async () => fireEvent.click(dialog.getByText("Send to GitHub")));
  expect(posts[1]).toMatchObject({
    kind: "comment",
    repo: root.name,
    number: 3,
    body: "Looks good",
  });
  fireEvent.click(dialog.getByText("Guide.md"));
  fireEvent.click(dialog.getByTitle("Suggest a change on line 1"));
  fireEvent.change(dialog.getByLabelText("Suggested replacement"), {
    target: { value: "Better" },
  });
  fireEvent.click(dialog.getByText("Post suggestion"));
  await dialog.findByRole("alert");
  expect(posts[2]).toMatchObject({
    kind: "suggest",
    repo: root.name,
    head: pr.head.sha,
    base: pr.base.sha,
    path: "Guide.md",
    number: 3,
    line: 1,
    body: "Better",
  });
  expect(dialog.getByDisplayValue("Better")).toBeTruthy();
  fireEvent.click(dialog.getByText("Cancel"));
  choose("Response", "Approve");
  changes = 3;
  await act(async () => fireEvent.click(dialog.getByText("Send to GitHub")));
  expect(posts[3]).toMatchObject({
    kind: "review",
    event: "APPROVE",
    head: pr.head.sha,
    base: pr.base.sha,
    number: 3,
  });
  await dialog.findByText(/Some patches are unavailable/);
  const response = dialog.getByRole("combobox", { name: "Response" });
  fireEvent.keyDown(response, { key: "ArrowDown" });
  expect(
    dialog
      .getByRole("option", { name: "Approve" })
      .getAttribute("aria-disabled"),
  ).toBe("true");
  expect(posts).toHaveLength(4);
  fireEvent.keyDown(response, { key: "Escape" });
  pr.base.ref = root.branch;
  await act(async () => fireEvent.click(dialog.getByText("Refresh review")));
  expect(
    (dialog.getByText("Merge pull request…") as HTMLButtonElement).disabled,
  ).toBe(true);
  changes = 2;
  await act(async () => fireEvent.click(dialog.getByText("Refresh review")));
  vi.mocked(confirm).mockResolvedValueOnce(false);
  await act(async () =>
    fireEvent.click(dialog.getByText("Merge pull request…")),
  );
  expect(posts).toHaveLength(4);
  await act(async () =>
    fireEvent.click(dialog.getByText("Merge pull request…")),
  );
  expect(posts[4]).toMatchObject({
    action: "merge",
    id: root.id,
    pull: 3,
    version: pr.head.sha,
    base: pr.base.sha,
  });
});

test("mobile follows relative links only within the linked location", async () => {
  const root = { id: "root", name: "Docs" };
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_documents") return noIncoming;
    const { action, path } = (args as {
      request: { action: string; path: string[] };
    }).request;
    if (action === "locations") return { entries: [root] };
    if (action === "list")
      return { entries: [{ name: path.length ? "next.md" : "start.md", directory: false }] };
    if (action === "icon") return { content: "" };
    if (action === "read" && path.join("/") === "start.md")
      return {
        content: "[Outside](../no.md) [Next](folder/next.md#section)",
        version: "1",
      };
    if (action === "read" && path.join("/") === "folder/next.md")
      return { content: "# Section", version: "2" };
    throw Error(action);
  });
  renderOverview();
  fireEvent.click(await screen.findByRole("button", { name: "Browse Docs" }));
  fireEvent.click(await screen.findByText("start.md"));
  fireEvent.click(await screen.findByText("Outside"));
  expect((await screen.findByRole("alert")).textContent).toContain("outside");
  expect(invoke).not.toHaveBeenCalledWith("mobile_location", {
    request: expect.objectContaining({ path: expect.arrayContaining(["no.md"]) }),
  });
  fireEvent.click(screen.getByText("Next"));
  await screen.findByRole("heading", { name: "Section" });
  expect(invoke).toHaveBeenCalledWith("mobile_location", {
    request: { action: "read", id: root.id, path: ["folder", "next.md"] },
  });
});

test("mobile searches saved text and paths, resolves scoped wiki links and loads only granted images", async () => {
  vi.stubGlobal("innerWidth", 390);
  // Vitest's jsdom atob delegates to itself on Node 22.
  vi.stubGlobal("atob", (data: string) => {
    expect(data).toBe("AQI=");
    return "\x01\x02";
  });
  const revoke = vi.fn();
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = (blob: Blob) => `blob:${blob.type}`;
      static revokeObjectURL = revoke;
    },
  );
  const roots = [
    { id: "docs", name: "Notes" },
    { id: "repo", name: "team/repo", branch: "main" },
  ];
  const tree: Record<string, string[]> = {
    "": ["guide", "reference"],
    guide: ["start.md", "local.md", "a", "b"],
    "guide/a": ["choice.md"],
    "guide/b": ["choice.mdx"],
    reference: ["local.md", "other.markdown"],
  };
  const reads: string[] = [];
  const images: string[][] = [];
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_documents") return noIncoming;
    expect(cmd).toBe("mobile_location");
    const { action, id, path } = (
      args as { request: { action: string; id: string; path: string[] } }
    ).request;
    if (action === "locations") return { entries: roots };
    const key = path.join("/");
    if (action === "tree")
      return {
        entries: [{ name: "start.md" }],
        version: "tip",
        truncated: false,
      };
    if (action === "list")
      return {
        entries: (id === "repo" ? ["start.md"] : tree[key]).map((name) => ({
          name,
          directory: !name.includes("."),
        })),
      };
    if (action === "image") {
      images.push(path);
      return { content: "AQI=" };
    }
    if (action === "match")
      return key === "guide/start.md" || id === "repo"
        ? { snippet: "the little fox" }
        : {};
    if (action === "read") {
      reads.push(`${id}/${key}`);
      return {
        version: "1",
        content:
          key === "guide/start.md"
            ? "the little fox\n\n[[local]] [[choice|Choose]] [[other]]\n\n![Map](../images/road%20map.png)\n\n![Invalid](../../hidden.jpg)"
            : `# ${key}`,
      };
    }
    throw Error(action);
  });
  render(<MobileEditor />);
  await screen.findByText("Save to folder…");
  fireEvent.click(screen.getByLabelText("Search locations…"));
  const input = screen.getByRole("searchbox");
  fireEvent.change(input, { target: { value: "start" } });
  expect(await screen.findByTitle("team/repo · main/start.md")).toBeTruthy();
  expect(screen.getByTitle("Notes/guide/start.md")).toBeTruthy();
  expect(reads).toEqual([]);
  fireEvent.click(screen.getByLabelText("Search locations"));
  fireEvent.change(input, { target: { value: "fox" } });
  await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(2));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("mobile_location", {
      request: expect.objectContaining({
        action: "match",
        id: "repo",
        version: "tip",
        query: "fox",
      }),
    }),
  );
  fireEvent.click(screen.getByTitle("Notes/guide/start.md"));
  await waitFor(() =>
    expect(
      document.querySelector(".editor-search-match-active")?.textContent,
    ).toBe("fox"),
  );
  expect((await screen.findByAltText("Map")).getAttribute("src")).toBe(
    "blob:image/png",
  );
  expect(images).toEqual([["images", "road map.png"]]);
  fireEvent.click(screen.getByText("Choose"));
  const picker = within(
    await screen.findByRole("dialog", { name: "Search workspace" }),
  );
  await picker.findByTitle("Notes/guide/b/choice.mdx");
  expect(picker.getAllByRole("option")).toHaveLength(2);
  fireEvent.click(picker.getByTitle("Notes/guide/a/choice.md"));
  await screen.findByRole("heading", { name: "guide/a/choice.md" });
  expect(revoke).toHaveBeenCalledWith("blob:image/png");
  fireEvent.click(screen.getByLabelText("Previous page"));
  fireEvent.click(await screen.findByText("local"));
  await screen.findByRole("heading", { name: "guide/local.md" });
  fireEvent.click(screen.getByLabelText("Previous page"));
  fireEvent.click(screen.getByLabelText("Previous page"));
  fireEvent.click(await screen.findByText("other"));
  await screen.findByRole("heading", { name: "reference/other.markdown" });
  expect(reads).toEqual([
    "docs/guide/start.md",
    "docs/guide/a/choice.md",
    "docs/guide/local.md",
    "docs/reference/other.markdown",
  ]);
});

test("GitHub search continues beyond the first batch at the same branch revision", async () => {
  const library = mobileLibrary([
    { id: "repo", name: "org/docs", branch: "topic" },
  ]);
  const files = Array.from({ length: 18 }, (_, i) => ({
    name: `nested/${i}.md`,
  }));
  const read: string[] = [];
  vi.mocked(invoke).mockImplementation(async (_, args) => {
    const { action, path, version } = (
      args as { request: { action: string; path: string[]; version: string } }
    ).request;
    if (action === "tree")
      return { entries: files, version: "reviewed", truncated: false };
    expect(version).toBe("reviewed");
    read.push(path.join("/"));
    return path[1] === "17.md" ? { snippet: "the fox" } : {};
  });
  const page = await library.search({ id: "repo", query: "fox", files: false });
  expect(page.entries).toEqual([]);
  expect(read).toHaveLength(16);
  const next = await page.more!();
  expect(next.entries).toEqual([
    { path: "nested/17.md", directory: false, snippet: "the fox" },
  ]);
  expect(next.more).toBeUndefined();
  expect(read).toEqual(files.map((file) => file.name));
});

test("mobile search stops stale scans and reports incomplete results instead of guessing a wiki target", async () => {
  const source = mobileLibrary([
    { id: "repo", name: "org/docs", branch: "main" },
  ]);
  const options = {
    id: "repo",
    query: "page",
    files: true,
    wikiFrom: "index.md",
  };
  const controller = new AbortController();
  const folders = Array.from({ length: 10 }, (_, i) => ({
    name: `folder${i}`,
    directory: true,
  }));
  vi.mocked(invoke).mockImplementation(async (_, args) => {
    const { path } = (args as { request: { path: string[] } }).request;
    if (!path.length) {
      controller.abort();
      return { entries: folders };
    }
    return {
      entries:
        path[0] === "folder0" ? [{ name: "page.md", directory: false }] : [],
    };
  });
  await expect(
    source.search({ ...options, signal: controller.signal }),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(await source.search(options)).toEqual({
    entries: [{ path: "folder0/page.md", directory: false }],
    truncated: true,
  });
  expect(invoke).toHaveBeenCalledTimes(8);
});

test("iOS connects iCloud from empty Locations and links a pencil note only on confirmed Save", async () => {
  const cloud = { id: "cloud", name: "Beepky" };
  const create = vi.fn();
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_documents") return noIncoming;
    if (cmd !== "mobile_location") return;
    const { request } = args as { request: { action: string } };
    if (request.action === "icloud") return { entries: [cloud], added: cloud.id };
    if (request.action === "create") {
      create(request);
      return { version: "one" };
    }
    return { entries: [] };
  });
  render(<MobileEditor />);
  const nav = overview();
  const connect = await nav.findByText("Connect iCloud Drive…");
  vi.mocked(confirm).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  await act(async () => fireEvent.click(connect));
  expect(invoke).not.toHaveBeenCalledWith("mobile_location", { request: { action: "icloud" } });
  await act(async () => fireEvent.click(connect));
  fireEvent.click(await nav.findByLabelText("Back to Locations"));
  fireEvent.click(nav.getByLabelText("New note"));
  fireEvent.click(screen.getByText("Source"));
  fireEvent.change(screen.getByLabelText("Markdown source"), { target: { value: "# Lisbon" } });
  fireEvent.click(screen.getByLabelText("Save to iCloud Drive"));
  expect(screen.getByDisplayValue("Lisbon.md")).toBeTruthy();
  expect(create).not.toHaveBeenCalled();
  const dialog = within(screen.getByRole("dialog", { name: "New document" }));
  fireEvent.click(dialog.getByText("Cancel"));
  fireEvent.keyDown(window, { key: "s", metaKey: true });
  await act(async () => fireEvent.click(screen.getByText("Create file")));
  expect(create).toHaveBeenCalledWith({
    action: "create",
    id: cloud.id,
    path: ["Lisbon.md"],
    content: "# Lisbon",
  });
  expect(screen.queryByLabelText("Save to iCloud Drive")).toBeNull();
  expect(overview().getAllByLabelText(/Lisbon\.md$/)).toHaveLength(1);
});

test("iOS remembers the approved iCloud folder for new files and linked copies", async () => {
  const local = { id: "local", name: "Beepky" };
  const cloud = { id: "cloud", name: "Beepky" };
  let entries = [local];
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_documents") return noIncoming;
    const { action } = (args as { request: { action: string } }).request;
    if (action === "locations") return { entries };
    if (action === "icloud") {
      entries = [local, cloud];
      return { entries, added: cloud.id };
    }
    if (action === "create") return { version: "one" };
    return { entries: [] };
  });
  const view = render(<MobileEditor />);
  vi.mocked(confirm).mockResolvedValueOnce(true);
  const nav = overview();
  fireEvent.click(await nav.findByLabelText("Add location"));
  await act(async () => fireEvent.click(nav.getByText("Beepky in iCloud…")));
  expect(invoke).toHaveBeenCalledWith("mobile_location", {
    request: { action: "icloud" },
  });
  view.unmount();
  render(<MobileEditor />);
  await screen.findByText("Save to folder…");
  fireEvent.keyDown(window, { key: "s", metaKey: true });
  const copy = within(screen.getByRole("dialog", { name: "Save as new file" }));
  expect(
    (copy.getByLabelText("Files location") as HTMLSelectElement).value,
  ).toBe(cloud.id);
  fireEvent.click(copy.getByText("Cancel"));
  fireEvent.click(screen.getByLabelText("New document"));
  fireEvent.click(screen.getByText("Source"));
  const draft = screen.getByLabelText("Markdown source");
  const content = "---\ntitle: Private\n---\n\n# Trip: 1/2?\n\nNotes";
  fireEvent.change(draft, { target: { value: content } });
  expect(screen.getByRole("region", { name: "Trip 1 2.md" })).toBeTruthy();
  fireEvent.keyDown(window, { key: "s", metaKey: true });
  expect(screen.getByDisplayValue("Trip 1 2.md")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Filename"), {
    target: { value: "Trip" },
  });
  await act(async () => fireEvent.click(screen.getByText("Create file")));
  expect(invoke).toHaveBeenCalledWith("mobile_location", {
    request: { action: "create", id: cloud.id, path: ["Trip.md"], content },
  });
  expect(screen.queryByLabelText("Unsaved changes")).toBeNull();
  fireEvent.change(draft, { target: { value: "# Renamed heading" } });
  expect(screen.getByRole("region", { name: "Trip.md" })).toBeTruthy();
  fireEvent.click(overview().getByText("New CSV"));
  fireEvent.change(screen.getByLabelText("Files location"), {
    target: { value: local.id },
  });
  fireEvent.change(screen.getByLabelText("Filename"), {
    target: { value: "Costs" },
  });
  await act(async () => fireEvent.click(screen.getByText("Create file")));
  expect(invoke).toHaveBeenCalledWith("mobile_location", {
    request: {
      action: "create",
      id: local.id,
      path: ["Costs.csv"],
      content: ",,\n,,\n,,\n",
    },
  });
  fireEvent.click(overview().getByText("New canvas"));
  fireEvent.click(await screen.findByLabelText("More tools"));
  fireEvent.click(screen.getByLabelText("Add text card"));
  fireEvent.change(screen.getByLabelText("Card text"), { target: { value: "# Route\nDay 1" } });
  fireEvent.click(screen.getByText("Done", { selector: ".canvas-editor button" }));
  fireEvent.keyDown(window, { key: "s", metaKey: true });
  expect(screen.getByDisplayValue("Route.canvas")).toBeTruthy();
  await act(async () => fireEvent.click(screen.getByText("Create file")));
  expect(invoke).toHaveBeenCalledWith("mobile_location", {
    request: expect.objectContaining({ action: "create", path: ["Route.canvas"], content: expect.stringContaining("# Route") }),
  });
});

test("the phone location bar browses, creates siblings, and returns to a draft without saving it", async () => {
  localStorage.workspace = JSON.stringify({ hideEmpty: false }); // Create inside an empty folder.
  vi.stubGlobal("innerWidth", 390);
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_documents") return noIncoming;
    const { action, path } = (
      args as { request: { action: string; path: string[] } }
    ).request;
    if (action === "locations")
      return {
        entries: [
          { id: "other", name: "Other" },
          { id: "files", name: "Notes" },
          { id: "repo", name: "team/docs", branch: "main" },
        ],
      };
    if (action === "list" && !path.length)
      return { entries: [{ name: "Plans", directory: true }] };
    if (action === "create") return { version: "one" };
    if (action === "version")
      return { version: path.at(-1) === "Trip.md" ? "two" : "one" };
    if (action === "save") return { version: "two" };
    return { entries: [] };
  });
  render(<MobileEditor />);
  fireEvent.click(screen.getByText("Source"));
  fireEvent.change(screen.getByLabelText("Markdown source"), {
    target: { value: "Private draft" },
  });
  const nav = overview();
  fireEvent.click(await nav.findByRole("button", { name: "Browse Notes" }));
  fireEvent.click(nav.getByLabelText("Browse options"));
  fireEvent.click(await nav.findByText("Style for Notes"));
  choose("Writing style", "Editorial");
  fireEvent.click(screen.getByLabelText("Close location style"));
  expect(nav.getByLabelText("Current path").dataset.typeface).toBe(
    "Source Serif 4",
  );
  fireEvent.click(await nav.findByRole("button", { name: "Plans" }));
  fireEvent.keyDown(window, { key: "s", metaKey: true });
  expect(invoke).not.toHaveBeenCalledWith("export_document", expect.anything());
  fireEvent.click(nav.getByLabelText("Browse options"));
  expect(nav.getByText("Create in Notes/Plans")).toBeTruthy();
  fireEvent.click(nav.getByText("New note"));
  expect(screen.queryByLabelText("Filename")).toBeNull();
  fireEvent.click(screen.getByLabelText("Save"));
  expect(screen.getByText("Notes / Plans")).toBeTruthy();
  const field = screen.getByLabelText("Filename");
  fireEvent.change(field, { target: { value: "../Trip.md" } });
  fireEvent.click(screen.getByText("Create file"));
  await screen.findByText(/without slashes/);
  fireEvent.change(field, { target: { value: "Trip" } });
  fireEvent.click(screen.getByText("Create file"));
  await screen.findByRole("region", { name: "Trip.md" });
  expect(screen.getByRole("main").dataset.typeface).toBe("Source Serif 4");
  const target = { id: "files", path: ["Plans", "Trip.md"] };
  expect(invoke).toHaveBeenCalledWith("mobile_location", {
    request: { ...target, action: "create", content: "" },
  });
  fireEvent.click(screen.getByText("Source"));
  fireEvent.change(screen.getByLabelText("Markdown source"), {
    target: { value: "Itinerary" },
  });
  await act(async () => fireEvent.click(screen.getByLabelText("Save")));
  expect(screen.queryByLabelText("Unsaved changes")).toBeNull();
  expect(invoke).toHaveBeenCalledWith("mobile_location", {
    request: {
      ...target,
      action: "save",
      content: "Itinerary",
      version: "one",
    },
  });
  fireEvent.click(screen.getByLabelText("New document"));
  fireEvent.click(screen.getByLabelText("Save"));
  expect(screen.getByText("Notes / Plans")).toBeTruthy();
  fireEvent.click(
    within(screen.getByRole("dialog", { name: "New document" })).getByText(
      "Cancel",
    ),
  );
  await act(async () => fireEvent.click(screen.getByText("Forget page…")));
  fireEvent.click(overview().getByText("New CSV"));
  expect(screen.getByText("Notes / Plans")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Filename"), {
    target: { value: "Costs" },
  });
  fireEvent.click(screen.getByText("Create file"));
  await screen.findByRole("region", { name: "Costs.csv" });
  expect(invoke).toHaveBeenCalledWith("mobile_location", {
    request: {
      id: "files",
      path: ["Plans", "Costs.csv"],
      action: "create",
      content: ",,\n,,\n,,\n",
    },
  });
  fireEvent.click(screen.getByLabelText("Back"));
  fireEvent.click(overview().getByRole("button", { name: "Browse Other" }));
  await screen.findByRole("heading", { name: "Other" });
  expect(
    screen
      .getByRole("region", { name: "Other" })
      .closest(".md-browser")
      ?.getAttribute("data-typeface"),
  ).toBe("Geist Sans");
  fireEvent.click(screen.getByLabelText("Back to Locations"));
  fireEvent.click(screen.getByTitle("Notes/Plans"));
  await screen.findByRole("heading", { name: "Plans" });
  fireEvent.click(screen.getByLabelText("Back to Notes"));
  await screen.findByRole("heading", { name: "Notes" });
  const home = within(screen.getByLabelText("Location overview"));
  expect(home.getByText("Trip.md")).toBeTruthy();
  fireEvent.click(home.getByText("Changes"));
  expect(home.getByText("Plans/Trip.md")).toBeTruthy();
  expect(home.getByText("Plans/Costs.csv")).toBeTruthy();
  fireEvent.click(screen.getByText("Return to editor"));
  expect(screen.getByText("Itinerary")).toBeTruthy();
  fireEvent.click(screen.getByLabelText("Back"));
  await screen.findByRole("heading", { name: "Plans" });
  fireEvent.click(screen.getByLabelText("Back to Notes"));
  await screen.findByRole("heading", { name: "Notes" });
  fireEvent.click(screen.getByLabelText("Back to Locations"));
  fireEvent.click(
    screen.getByLabelText("Private draft.md"),
  );
  await screen.findByText("Private draft");
  expect(screen.getByLabelText("Unsaved changes")).toBeTruthy();
});

test("mobile creates a linked copy without overwriting or retargeting the draft and detects external changes", async () => {
  const root = { id: "files", name: "Notes" };
  const original = "My unsaved draft";
  const created: string[] = [];
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_documents") return noIncoming;
    const { action, path, content } = (
      args as { request: { action: string; path: string[]; content: string } }
    ).request;
    if (action === "locations")
      return {
        entries: [root, { id: "repo", name: "team/docs", branch: "main" }],
      };
    if (action === "list") return { entries: [] };
    if (action === "create") {
      created.push(path.join("/"));
      if (path[0] === "taken.md") throw Error("Already exists");
      expect(content).toBe(original);
      return { version: "one" };
    }
    if (action === "version") return { version: "two" };
    if (action === "read") return { content: "From Files", version: "two" };
    throw Error(action);
  });
  render(<MobileEditor />);
  fireEvent.click(screen.getByText("Source"));
  fireEvent.change(screen.getByLabelText("Markdown source"), {
    target: { value: original },
  });
  fireEvent.click(await screen.findByText("Save to folder…"));
  const dialog = within(
    screen.getByRole("dialog", { name: "Save as new file" }),
  );
  expect(dialog.getByDisplayValue("My unsaved draft.md")).toBeTruthy();
  expect(dialog.getAllByRole("option")).toHaveLength(1);
  const create = (value: string) => {
    fireEvent.change(dialog.getByRole("textbox"), { target: { value } });
    fireEvent.click(dialog.getByText("Create file"));
  };
  create("../escape.md");
  await dialog.findByText(/Enter a relative path/);
  create("taken.md");
  await dialog.findByText(/Already exists/);
  create("nested/new.md");
  await screen.findByRole("region", { name: "new.md" });
  expect(created).toEqual(["taken.md", "nested/new.md"]);
  fireEvent.click(screen.getByText("Source"));
  fireEvent.change(screen.getByLabelText("Markdown source"), {
    target: { value: "Later edit" },
  });
  fireEvent(document, new Event("visibilitychange"));
  await screen.findByText(/This file changed in Files/);
  expect(screen.getByDisplayValue("Later edit")).toBeTruthy();
  fireEvent.click(screen.getByText("Reload from Files…"));
  fireEvent.click(await screen.findByText("Open latest"));
  await screen.findByText("From Files");
  fireEvent.click(screen.getByLabelText("Previous page"));
  await screen.findByText("Later edit");
  fireEvent.click(screen.getByLabelText("Previous page"));
  await screen.findByText(original);
  expect(screen.queryByLabelText("Show folders")).toBeNull();
  expect(localStorage.workspace).not.toContain(original);
});

test("mobile keeps book navigation in the document sidebar and restores reading positions from Recents", async () => {
  localStorage.workspace = JSON.stringify({ hideEmpty: false });
  const root = { id: "native", name: "Notes" };
  const tree: Record<string, string[]> = {
    "": ["shelf", "empty", "loose.md"],
    empty: [],
    shelf: ["manual"],
    "shelf/manual": [
      "10-end.md",
      "02-setup.md",
      "01-start.md",
      "index.md",
      "examples",
    ],
    "shelf/manual/examples": ["sample.md"],
  };
  const reads: string[] = [];
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_documents") return noIncoming;
    if (cmd !== "mobile_location") throw Error(cmd);
    const { action, id, path } = (
      args as { request: { action: string; id: string; path: string[] } }
    ).request;
    if (action === "locations") return { entries: [root] };
    if (id !== root.id) throw Error("Wrong root");
    if (action === "remove") return { entries: [] };
    const key = path.join("/");
    if (action === "list")
      return {
        entries: tree[key].map((name) => ({
          name,
          directory: !name.endsWith(".md"),
        })),
      };
    if (action === "title")
      return {
        title: path.at(-1) === "01-start.md" ? "Welcome aboard" : null,
        date: path.at(-1) === "10-end.md" ? "2026-03-10" : "2025-01-15",
      };
    if (action === "read") {
      reads.push(key);
      return { content: `# Reading ${key}`, version: "v1" };
    }
    throw Error(action);
  });
  const view = renderOverview();
  const locations = () => within(screen.getByRole("complementary", { name: "Home" }));
  fireEvent.click(await locations().findByRole("button", { name: "Browse Notes" }));
  const list = (await locations().findByText("empty")).closest(".md-go-list")!;
  list.scrollTop = 175;
  fireEvent.click(locations().getByTitle("Notes/shelf"));
  await locations().findByTitle("Notes/shelf/manual");
  expect(list.scrollTop).toBe(0);
  fireEvent.click(locations().getByLabelText("Back to Notes"));
  // Returning to a local folder must render its rows in the click, not a loading frame.
  expect(locations().getByTitle("Notes/shelf")).toBeTruthy();
  await waitFor(() => expect(list.scrollTop).toBe(175));
  tree[""].push("new.md");
  fireEvent.click(locations().getByText("Refresh folder"));
  await locations().findByTitle("Notes/new.md");
  fireEvent.click(screen.getByText("Hide empty folders"));
  expect((await locations().findByTitle("Notes/shelf/manual")).textContent).toBe("manual");
  expect(locations().queryByText("empty")).toBeNull();
  fireEvent.click(screen.getByText("Documentation view"));
  fireEvent.click(locations().getByTitle("Notes/shelf/manual"));
  const first = await locations().findByText("Welcome aboard");
  expect(reads).toEqual([]);
  fireEvent.click(first);
  await screen.findByText("Reading shelf/manual/01-start.md");
  fireEvent.click(await (await openMobileBook()).findByText("setup"));
  const book = async () => {
    const toggle = screen.getByLabelText("Document sidebar");
    expect(toggle.getAttribute("data-glass")).toBe("book");
    fireEvent.click(toggle);
    expect(screen.getByRole("tab", { name: "Book", selected: true })).toBeTruthy();
    return within(await screen.findByLabelText("Documentation"));
  };
  await screen.findByText("Reading shelf/manual/02-setup.md");
  expect(screen.queryByLabelText("Close document sidebar")).toBeNull();
  fireEvent.click(await (await book()).findByText("Welcome aboard"));
  await screen.findByText("Reading shelf/manual/01-start.md");
  expect(
    (await book())
      .getAllByRole("button")
      .filter((b) => b.hasAttribute("data-nav-item"))
      .map((b) => b.textContent),
  ).toEqual(["index", "Welcome aboard", "setup", "end", "examples"]);
  fireEvent.click(screen.getByLabelText("Close document sidebar"));
  expect(overview().queryByText("Book pages")).toBeNull();
  fireEvent.click(screen.getByText("Return to editor"));
  fireEvent.click(screen.getByText("Source"));
  fireEvent.change(screen.getByLabelText("Markdown source"), {
    target: { value: "Still editing" },
  });
  const pages = await book();
  fireEvent.change(pages.getByLabelText("Sort book pages"), {
    target: { value: "newest" },
  });
  await waitFor(() =>
    expect(
      pages
        .getAllByRole("button")
        .filter((b) => b.hasAttribute("data-nav-item"))
        .map((b) => b.textContent),
    ).toEqual(["index", "end", "Welcome aboard", "setup", "examples"]),
  );
  fireEvent.click(pages.getByLabelText("Expand examples"));
  fireEvent.click(await pages.findByText("sample"));
  const sample = await screen.findByText(
    "Reading shelf/manual/examples/sample.md",
  );
  const panel = sample.closest(".md-prose")!;
  panel.scrollTop = 207;
  fireEvent.scroll(panel);
  fireEvent.click(await (await book()).findByText("Welcome aboard"));
  await screen.findByText("Still editing");
  expect(reads).toEqual([
    "shelf/manual/01-start.md",
    "shelf/manual/02-setup.md",
    "shelf/manual/examples/sample.md",
  ]);
  fireEvent.click(await (await book()).findByText("sample"));
  await screen.findByText("Reading shelf/manual/examples/sample.md");
  expect(localStorage.workspace).not.toContain("Still editing");
  expect(JSON.parse(localStorage.workspace).books).toEqual([
    {
      id: root.id,
      path: "shelf/manual",
      page: "shelf/manual/examples/sample.md",
      order: "newest",
    },
  ]);
  view.unmount();
  // Reopen the chapter from Recents without restoring open tabs.
  localStorage.removeItem("beepky.pages");
  renderOverview();
  const recent = await locations().findByTitle("Notes/shelf/manual/examples/sample.md");
  expect(locations().queryByText(/^Resume /)).toBeNull();
  fireEvent.click(recent);
  const resumed = await screen.findByText(
    "Reading shelf/manual/examples/sample.md",
  );
  await waitFor(() =>
    expect(resumed.closest(".md-prose")!.scrollTop).toBe(207),
  );
  expect(
    ((await book()).getByLabelText("Sort book pages") as HTMLSelectElement)
      .value,
  ).toBe("newest");
  fireEvent.click(screen.getByLabelText("Close document sidebar"));
  fireEvent.click(overview().getByLabelText("Browse Notes"));
  fireEvent.click(screen.getByLabelText("Location settings for Notes"));
  vi.mocked(confirm).mockResolvedValueOnce(true);
  fireEvent.click(screen.getByLabelText("Disconnect Notes"));
  await waitFor(() =>
    expect(JSON.parse(localStorage.workspace).books).toEqual([]),
  );
  expect(JSON.parse(localStorage.workspace).expanded).toEqual({});
  expect(
    within(screen.getByLabelText("Document text")).getByText(
      "Reading shelf/manual/examples/sample.md",
    ),
  ).toBeTruthy();
});

test("mobile shows local files before a slow subfolder finishes filtering", async () => {
  const root = { id: "local", path: "Notes" };
  const source = mobileLibrary([{ id: root.id, name: root.path }]);
  let finish!: () => void;
  const slow = new Promise<void>((resolve) => { finish = resolve; });
  vi.mocked(invoke).mockImplementation(async (_, args) => {
    const { path } = (args as { request: { path: string[] } }).request;
    if (path.length) {
      await slow;
      return { entries: [] };
    }
    return { entries: [{ name: "Draft.csv" }, { name: "Slow", directory: true }] };
  });
  render(<FolderContents folder={{ root, path: "" }} source={source} docs={false} hideEmpty
    branch={vi.fn()} browse={vi.fn()} open={vi.fn()} refresh={vi.fn()} />);
  await screen.findByText("Draft.csv");
  expect(screen.getByRole("status").textContent).toBe("Loading…");
  finish();
  await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  expect(screen.queryByText("Slow")).toBeNull();
  expect(invoke).toHaveBeenCalledTimes(2);
});

test("mobile compacts GitHub paths from one shared tree, never hiding unknown branches", async () => {
  const roots = ["main", "draft"].map((branch) => ({
    id: branch,
    name: "org/docs",
    branch,
  }));
  const source = mobileLibrary(roots);
  const folders = Array.from({ length: 10 }, (_, i) => ({
    name: `folder${i}`,
    directory: true,
  }));
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    expect(command).toBe("mobile_location");
    const { action, id, path } = (
      args as { request: { action: string; id: string; path: string[] } }
    ).request;
    if (action === "title") return { title: id, checkIcon: path[0] === "custom.md" };
    if (action === "icon") return { content: '---\nbeepky-icon: "🚋"\n---\n' };
    if (action === "tree") return {
      version: "tip", truncated: id === "draft",
      entries: ["src/content/blog/Post.md", "src/content/drafts/Draft.md", "docs/guide/Intro.md"].map(name => ({ name })),
    };
    if (action !== "list") throw Error(action);
    return { entries: path.length ? [] : folders };
  });
  expect((await source.list("main", "", true, false)).entries).toHaveLength(10);
  expect(invoke).toHaveBeenCalledTimes(1);
  const filtered = await source.list("main", "", true, true);
  expect(filtered.entries.map(entry => entry.compactPath)).toEqual(["src/content", "docs/guide"]);
  const nested = await source.browse("main", "src/content", true, true);
  expect(nested.entries.map(entry => entry.path)).toEqual(["src/content/blog", "src/content/drafts"]);
  expect(source.cachedList("main", "src/content", true, true)).toBe(nested);
  expect(invoke).toHaveBeenCalledTimes(2);
  const partial = await source.list("draft", "", false, true);
  expect(partial.truncated).toBe(true);
  expect(partial.entries).toHaveLength(10);
  expect(invoke).toHaveBeenCalledTimes(4);
  expect(await source.title("main", "note.md")).toBe("main");
  expect(await source.title("draft", "note.md")).toBe("draft");
  expect(await source.title("main", "note.md")).toBe("main");
  expect(await source.pageIcon!("main", "note.md")).toBeUndefined();
  expect(invoke).toHaveBeenCalledTimes(6);
  expect(await source.pageIcon!("main", "custom.md")).toBe("🚋");
  expect(await source.title("main", "custom.md")).toBe("main");
  expect(invoke).toHaveBeenCalledTimes(8);
});

test("iPhone browses GitHub folders without reopening README or writing to the branch", async () => {
  vi.stubGlobal("innerWidth", 390);
  const root = { id: "repo", name: "org/docs", branch: "main" };
  const entry = { name: "README.md", directory: false };
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_documents") return noIncoming;
    const { action } = (args as { request: { action: string } }).request;
    if (action === "locations") return { entries: [root] };
    if (action === "list") return { entries: [entry] };
    if (action === "history") return { history: [] };
    if (action === "icon") return { content: "" };
    if (action === "read") return { content: "# Home", version: "one" };
    throw Error(action);
  });
  render(<MobileEditor />);
  fireEvent.click(
    await overview().findByRole("button", { name: "Browse org/docs · main" }),
  );
  const readme = await screen.findByTitle("org/docs · main/README.md");
  expect(invoke).not.toHaveBeenCalledWith("mobile_location", {
    request: expect.objectContaining({ action: "read" }),
  });
  fireEvent.click(readme);
  await screen.findByRole("heading", { name: "Home" });
  fireEvent.click(screen.getByText("Source"));
  const draft = screen.getByLabelText("Markdown source");
  fireEvent.change(draft, { target: { value: "Unsaved README" } });
  fireEvent.click(screen.getByRole("button", { name: "Home" }));
  fireEvent.click(
    screen.getByLabelText("Browse org/docs · main"),
  );
  fireEvent.click(await screen.findByText("Refresh folder"));
  await screen.findByRole("button", { name: "README.md" });
  fireEvent.click(screen.getByText("Return to editor"));
  expect(screen.getByDisplayValue("Unsaved README")).toBe(draft);
  await act(async () => fireEvent.click(screen.getByLabelText("New document")));
  expect(screen.getByRole("region", { name: "Untitled.md" })).toBeTruthy();
  const actions = vi
    .mocked(invoke)
    .mock.calls.flatMap(
      ([, args]) =>
        (args as { request?: { action: string } })?.request?.action ?? [],
    );
  expect(actions.filter((a) => a === "read")).toHaveLength(1);
  expect(actions).not.toContain("create");
  expect(actions).not.toContain("save");
});

test("mobile MCP restricts access to one page and checks permissions and revisions", async () => {
  let socket: Phone;
  class Phone {
    static OPEN = 1;
    readyState = Phone.OPEN;
    close = vi.fn();
    send = vi.fn();
    onmessage?: (event: MessageEvent) => void;
    constructor(public url: string) {
      socket = this;
    }
    receive(value: object) {
      act(() =>
        this.onmessage?.(
          new MessageEvent("message", { data: JSON.stringify(value) }),
        ),
      );
    }
    call(name: string, args = {}) {
      this.receive({ token: "request", name, args });
      return JSON.parse(this.send.mock.lastCall![0]).data;
    }
  }
  vi.stubGlobal("WebSocket", Phone);
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  vi.mocked(invoke).mockImplementation(async (command) =>
    command === "incoming_documents"
      ? {
          files: [
            {
              id: "file:shared",
              name: "Shared.md",
              content: "Original",
              version: "one",
            },
          ],
          errors: [],
        }
      : { entries: [] },
  );
  render(<MobileEditor />);
  await screen.findByText("Original");
  const modes = {
    read: "Read only",
    suggest: "Suggest edits",
    live: "Edit live",
  };
  function request(mode: keyof typeof modes) {
    fireEvent.click(screen.getByText("Connect assistant…"));
    choose("Permission", modes[mode]);
    fireEvent.click(screen.getByText("Get pairing code"));
    expect(socket.url).toContain(`mode=${mode}`);
    socket.receive({ pair: "abcdef012345abcdef012345" });
    socket.receive({ request: "client.example" });
    expect(screen.getByText("client.example")).toBeTruthy();
    expect(socket.call("current_document")).toEqual({
      error: "Error: Document unavailable.",
    });
    return socket;
  }
  function pair(mode: keyof typeof modes) {
    const device = request(mode);
    fireEvent.click(screen.getByText("Approve sharing"));
    expect(device.send).toHaveBeenLastCalledWith("approve");
    return device;
  }
  fireEvent.click(screen.getByText("Source"));
  const field =
    await screen.findByLabelText<HTMLTextAreaElement>("Markdown source");
  fireEvent.change(field, { target: { value: "First draft" } });
  const denied = request("live");
  fireEvent.click(screen.getByText("Deny"));
  expect(denied.close).toHaveBeenCalledOnce();
  expect(denied.send).not.toHaveBeenCalledWith("approve");
  const reader = pair("read");
  reader.receive({ paired: "spoof.example" });
  expect(screen.queryByText(/spoof.example/)).toBeNull();
  field.setSelectionRange(0, 5);
  expect(reader.call("get_selection").selection).toBe("First");
  const read = reader.call("current_document");
  expect(read.content).toBe("First draft");
  expect(
    reader.call("write_document", { revision: read.revision, content: "No" })
      .error,
  ).toMatch(/Read-only/);
  fireEvent.click(screen.getByText("Disconnect"));
  fireEvent.click(screen.getByText("Assistant activity…"));
  const history = screen.getByRole("dialog", { name: "Assistant activity" });
  expect(history.textContent).toContain("client.example · current_document");
  expect(history.textContent).not.toMatch(/First draft|write_document/);
  fireEvent.click(within(history).getByText("Done"));
  const suggest = pair("suggest");
  const stale = suggest.call("current_document");
  fireEvent.change(field, { target: { value: "Local edit" } });
  expect(
    suggest.call("write_document", {
      revision: stale.revision,
      content: "Lost",
    }).error,
  ).toMatch(/changed/);
  const { revision } = suggest.call("current_document");
  expect(
    suggest.call("add_comment", {
      revision,
      quote: "Local",
      comment: "Explain this",
    }).commented,
  ).toBe(true);
  expect(screen.getByText("Explain this")).toBeTruthy();
  const edit = suggest.call("edit_document", {
    revision,
    old_text: "Local",
    new_text: "Proposed",
  });
  expect(edit.pendingReview).toBe(true);
  expect(field.value).toBe("Local edit");
  expect(suggest.call("current_document").content).toBe("Proposed edit");
  fireEvent.click(screen.getByText("Accept"));
  expect(suggest.call("current_document").content).toBe("Proposed edit");
  fireEvent.click(screen.getByText("Disconnect"));
  const live = pair("live");
  const result = live.call("append_document", {
    revision: live.call("current_document").revision,
    content: "!",
  });
  expect(result.pendingReview).toBe(false);
  expect(live.call("current_document").content).toBe("Proposed edit!");
  expect(screen.getByText("Save to original")).toBeTruthy();
  await act(async () => fireEvent(window, new Event("pagehide")));
  expect(
    live.call("create_document", {
      revision: result.revision,
      name: "../escape.md",
      content: "",
    }).error,
  ).toMatch(/folders/);
  expect(
    live.call("create_document", {
      revision: result.revision,
      name: "New.md",
      content: "Separate",
    }).pendingReview,
  ).toBe(true);
  fireEvent.click(screen.getByText("Accept"));
  expect(live.close).toHaveBeenCalledOnce();
  expect(screen.queryByText("Assistant activity…")).toBeNull();
  live.send.mockClear();
  live.receive({ token: "late", name: "current_document", args: {} });
  expect(live.send).not.toHaveBeenCalled();
  expect(vi.mocked(invoke).mock.calls).toEqual([
    ["mobile_location", { request: { action: "locations", openFiles: [] } }],
    ["incoming_documents"],
  ]);
});

test("mobile moves a checked subtree within its list, keeps the caret and undoes in one step", async () => {
  const initial = "- [ ] **One**\n  - [ ] Child\n- [ ] Two\n- [x] Done\n\nOther\n\n- [ ] Three";
  const change = vi.fn();
  render(<DocumentEditor compact name="Tasks.md" value={initial} onChange={change} />);
  const { editor } = await screen.findByLabelText("Document text") as HTMLElement & {
    editor: import("@beepky/ui/rich-editor").RichEditorInstance;
  };
  editor.view.setProps({ handleScrollToSelection: () => true });
  act(() => { editor.commands.setTextSelection(4); });
  fireEvent.click(screen.getAllByRole("checkbox")[0]);
  expect(change).toHaveBeenLastCalledWith("- [ ] Two\n- [x] Done\n- [x] **One**\n  - [ ] Child\n\nOther\n\n- [ ] Three");
  expect(editor.state.selection.$from.parent.textContent).toBe("One");
  act(() => { editor.commands.undo(); });
  expect(change).toHaveBeenLastCalledWith(initial);
  act(() => { editor.commands.redo(); });
  fireEvent.click(screen.getAllByRole("checkbox")[2]);
  expect(change).toHaveBeenLastCalledWith("- [ ] Two\n- [ ] **One**\n  - [ ] Child\n- [x] Done\n\nOther\n\n- [ ] Three");
});

test("pinching the canvas follows the midpoint without committing a drag", async () => {
  const change = vi.fn();
  render(<DocumentEditor compact name="Map.canvas" value='{"nodes":[],"edges":[]}' onChange={change} />);
  const stage = await screen.findByLabelText("Canvas");
  stage.setPointerCapture = vi.fn();
  const finger = (pointerId: number, clientX: number) => ({ pointerType: "touch", pointerId, clientX, clientY: 100 });
  fireEvent.pointerDown(stage, finger(1, 50));
  fireEvent.pointerMove(stage, finger(1, 60));
  fireEvent.pointerDown(stage, finger(2, 160));
  fireEvent.pointerMove(stage, finger(2, 260));
  expect(stage.querySelector<HTMLElement>(".canvas-plane")!.style.transform).toBe("translate(-60px, -100px) scale(2)");
  fireEvent.pointerCancel(stage, finger(2, 260));
  fireEvent.pointerUp(stage, finger(1, 60));
  expect(stage.querySelector(".canvas-marquee")).toBeNull();
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText("Zoom in"));
  expect(screen.getByText("250%")).toBeTruthy();
});

test("mobile editing follows keyboard pans without double-counting scroll or chasing pinch zoom", async () => {
  const viewport = Object.assign(new EventTarget(), {
    height: window.innerHeight,
    pageTop: 0,
    scale: 1,
  });
  vi.stubGlobal("visualViewport", viewport);
  const { unmount } = render(<MobileEditor />);
  fireEvent.click(screen.getByText("Source"));
  const field = await screen.findByLabelText("Markdown source");
  fireEvent.change(field, { target: { value: "draft" } });
  expect(field.getAttribute("autocorrect")).toBe("off");
  const root = document.documentElement;
  viewport.height -= 320;
  viewport.dispatchEvent(new Event("resize"));
  expect(root.hasAttribute("data-keyboard")).toBe(true);
  expect(root.style.getPropertyValue("--visual-bottom")).toBe("320px");
  vi.stubGlobal("scrollY", 60);
  viewport.pageTop = 108;
  viewport.dispatchEvent(new Event("scroll"));
  expect(root.style.getPropertyValue("--visual-top")).toBe("48px");
  expect(root.style.getPropertyValue("--visual-bottom")).toBe("272px");
  viewport.scale = 2;
  viewport.height /= 2;
  viewport.dispatchEvent(new Event("resize"));
  expect(root.style.getPropertyValue("--visual-bottom")).toBe("272px");
  Object.assign(viewport, {
    scale: 1,
    height: window.innerHeight,
    pageTop: 60,
  });
  window.dispatchEvent(new Event("scroll"));
  expect(root.hasAttribute("data-keyboard")).toBe(false);
  expect(root.style.getPropertyValue("--visual-bottom")).toBe("0px");
  expect(screen.getByDisplayValue("draft")).toBe(field);
  unmount();
  viewport.dispatchEvent(new Event("resize"));
  expect(root.style.getPropertyValue("--visual-top")).toBe("");
});

test("Home keeps a live editor and switches between drafts without a preview strip", async () => {
  render(<MobileEditor />);
  fireEvent.click(screen.getByText("Source"));
  const field = screen.getByLabelText("Markdown source");
  fireEvent.change(field, { target: { value: "Unpublished" } });
  const nav = overview();
  expect(screen.queryByLabelText("Show library")).toBeNull();
  expect(
    screen.queryByRole("separator", { name: "Resize sidebar" }),
  ).toBeNull();
  fireEvent.click(nav.getByLabelText("Return to Unpublished.md"));
  fireEvent.keyDown(window, { key: "Escape", shiftKey: true });
  fireEvent.click(screen.getByText("Exit zen mode"));
  fireEvent.click(screen.getByLabelText("Settings"));
  const dialog = screen.getByRole("dialog", { name: "Settings" });
  fireEvent.click(dialog, { clientX: -1 });
  await waitFor(() => expect(dialog.hasAttribute("open")).toBe(false));
  expect(screen.getByDisplayValue("Unpublished")).toBe(field);
  const csv = overview().getByText("New CSV");
  await act(async () => fireEvent.click(csv));
  const cards = within(overview().getByText("Recents").closest("details")!);
  expect(cards.getAllByRole("button")).toHaveLength(2);
  fireEvent.click(cards.getByLabelText("Unpublished.md"));
  await screen.findByText("Unpublished");
  expect(screen.getByLabelText("Unsaved changes")).toBeTruthy();
});

function addLocation() {
  fireEvent.click(screen.getByLabelText("Show locations"));
  fireEvent.click(screen.getByText("Add location…"));
  fireEvent.click(screen.getByText("Open in Finder…"));
}

const source = [
  "---",
  "title: Keep",
  "---",
  "",
  editorMarkdownConformanceFixture.markdown,
  editorListConformanceFixtures[0].markdown,
  "",
  "| a | b |\n| --- | --- |\n| c | d |",
  "",
  "[link](./notes.md)",
  "```md\n# Code\n```",
  "<!-- preserve -->",
  "",
]
  .join("\n")
  .replaceAll("\n", "\r\n");

test("noncanonical Markdown opens editable, keeps literal blocks and still allows manual source edits", async () => {
  const change = vi.fn();
  render(<DocumentEditor name="README.md" value={source} onChange={change} />);
  await screen.findByText("<!-- preserve -->");
  expect(
    screen.getByLabelText("Document text").getAttribute("contenteditable"),
  ).toBe("true");
  expect(
    screen.getByLabelText("Document text").querySelector("table"),
  ).toBeTruthy();
  fireEvent.click(screen.getByText("Source"));
  const area = await screen.findByLabelText("Markdown source");
  expect(change).not.toHaveBeenCalled();
  fireEvent.change(area, {
    target: { value: source.replace("Budget", "Total") },
  });
  expect(change).toHaveBeenCalledWith(source.replace("Budget", "Total"));
});

test("hover does not add a margin control; selection formatting preserves surrounding Markdown", async () => {
  const initial =
    "---\r\ntitle: Example\r\n---\r\n\r\n# Notes\r\n\r\n<!-- keep -->\r\n\r\nBudget\r\n\r\n\r\n|  A  | B |\r\n| :-- | -: |\r\n|  1  | 2 |\r\n";
  const change = vi.fn();
  render(
    <DocumentEditor name="Project.md" value={initial} onChange={change} />,
  );
  const paragraph = await screen.findByText("Budget");
  fireEvent.pointerMove(paragraph);
  expect(screen.queryByTitle("Format block")).toBeNull();
  expect(change).not.toHaveBeenCalled();
  const surface = screen.getByLabelText("Document text") as HTMLElement & {
    editor: import("@beepky/ui/rich-editor").RichEditorInstance;
  };
  act(() => {
    const editor = surface.editor;
    editor.state.doc.forEach((node, pos) => {
      if (node.textContent === "Budget")
        editor.commands.setTextSelection({ from: pos + 1, to: pos + 7 });
    });
    editor.commands.toggleBold();
  });
  expect(change).toHaveBeenLastCalledWith(
    initial.replace("Budget", "**Budget**"),
  );
});

test("bare wiki links resolve in the current location, not against the webview or another project", async () => {
  const root = { id: "wiki", path: "/project" };
  const path = "wiki/infra/architecture.md";
  const target = "wiki/technical/platform/data-flow-b2b.md";
  localStorage.setItem(
    "workspace",
    JSON.stringify({ locations: [root, { id: "other", path: "/other" }] }),
  );
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_files") return [{ root, path }];
    if (cmd === "git_repositories") return [];
    const request = args as { path: string; query: string; read: boolean };
    if (cmd === "find_files")
      return {
        entries:
          request.query === "missing"
            ? []
            : request.query === "duplicate"
              ? [{ path: "a/duplicate.md" }, { path: "b/duplicate.md" }]
              : [{ path: target }],
      };
    if (!request.read) return { entries: [] };
    if (request.path === path)
      return {
        version: "1",
        content:
          "[[data-flow-b2b]] — EU B2B data flow\n\n[[duplicate|Choose]] · [[missing]]",
      };
    if (request.path === target) return { version: "2", content: "# EU B2B" };
    throw Error("No such file or directory");
  });
  render(<App />);
  const link = await screen.findByRole("link", { name: "data-flow-b2b" });
  expect(link.hasAttribute("href")).toBe(false);
  fireEvent.click(screen.getByText("missing"));
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Couldn’t find “missing” in project",
  );
  fireEvent.click(screen.getByText("Choose"));
  await screen.findByTitle("/project/a/duplicate.md");
  expect(screen.getByTitle("/project/b/duplicate.md")).toBeTruthy();
  expect(invoke).not.toHaveBeenCalledWith(
    "find_files",
    expect.objectContaining({ id: "other" }),
  );
  fireEvent.keyDown(screen.getByRole("searchbox"), { key: "Escape" });
  fireEvent.keyDown(link, { key: "Enter" });
  await screen.findByRole("heading", { name: "EU B2B" });
  expect(invoke).toHaveBeenCalledWith("find_files", {
    id: root.id,
    query: "data-flow-b2b",
    wikiFrom: path,
  });
  expect(invoke).toHaveBeenCalledWith("folder_files", {
    id: root.id,
    path: target,
    read: true,
  });
});

test("file references render aliases, follow local paths and keep their tokens in edited paragraphs", async () => {
  const initial = [
    "([[rep-012-products|REP-012]] b).",
    "[[where-knowledge-lives|разделению намерения и текущего состояния]].[^change-mining-session-continuity]",
    "[[computable-guidelines-vision]] — draft",
    "",
    "[[notes/Планы.md#План|Next]] and again[^change-mining-session-continuity]. Also[^second].",
    "",
    "[^change-mining-session-continuity]: Details",
    "",
    "[^second]: More information",
    "",
    "`[[not a link]]` and `[^literal]`",
    "",
    "```md\n[[source]]\n```",
  ].join("\n");
  const change = vi.fn(),
    follow = vi.fn();
  render(
    <DocumentEditor
      name="References.md"
      value={initial}
      onChange={change}
      onLink={follow}
    />,
  );
  const surface = screen.getByLabelText("Document text") as HTMLElement & {
    editor: import("@beepky/ui/rich-editor").RichEditorInstance;
  };
  fireEvent.click(await screen.findByRole("link", { name: "REP-012" }));
  expect(follow).toHaveBeenLastCalledWith(
    "rep-012-products.md",
    "[[rep-012-products|REP-012]]",
  );
  expect(
    screen
      .getByText("разделению намерения и текущего состояния")
      .getAttribute("data-md-target"),
  ).toBe("where-knowledge-lives.md");
  expect(
    screen
      .getByText("computable-guidelines-vision")
      .getAttribute("data-md-target"),
  ).toBe("computable-guidelines-vision.md");
  expect(
    decodeURIComponent(
      screen.getByText("Next").getAttribute("data-md-target")!,
    ),
  ).toBe("notes/Планы.md#План");
  const markers = surface.querySelectorAll("sup");
  expect(Array.from(markers, (n) => n.textContent)).toEqual([
    "1",
    "1",
    "2",
    "1",
    "2",
  ]);
  const definition = markers[3].closest("a")!;
  definition.scrollIntoView = vi.fn();
  fireEvent.click(markers[0]);
  expect(definition.scrollIntoView).toHaveBeenCalled();
  expect(follow).toHaveBeenCalledTimes(1);
  expect(surface.querySelector("code")?.textContent).toBe("[[not a link]]");
  expect(change).not.toHaveBeenCalled();
  act(() => {
    surface.editor.commands.insertContentAt(1, "See ");
  });
  expect(change).toHaveBeenLastCalledWith("See " + initial);
});

test("inline images and HTML render without activating file markup or changing the source", async () => {
  const initial = [
    'Press <kbd>⌘</kbd> and ![Wave](data:image/png;base64,AAAA "High tide") here.',
    '<details open><summary>More</summary><p align="center" onclick="alert(1)"><mark>Tomorrow</mark> <img src="https://example.org/tide.png" alt="Tide" onerror="alert(2)" srcset="https://example.org/leak"></p><script>bad()</script><iframe src="https://example.org"></iframe><a href="javascript:bad()">Unsafe</a></details>',
    "<details>\n<summary>Forecast</summary>\n\n**Rain**\n\n</details>",
    "![Photo][camera]",
    "[camera]: data:image/png;base64,AAAA",
    '`<img src="x">`',
    '```html\n<img src="y">\n```',
  ].join("\n\n");
  const change = vi.fn();
  render(
    <DocumentEditor name="Project.md" value={initial} onChange={change} />,
  );
  expect((await screen.findByText("⌘")).tagName).toBe("KBD");
  expect(screen.getByAltText("Wave").getAttribute("title")).toBe("High tide");
  expect(screen.getByText("Tomorrow").closest("details")?.open).toBe(true);
  const surface = screen.getByLabelText("Document text") as HTMLElement & {
    editor: import("@beepky/ui/rich-editor").RichEditorInstance;
  };
  expect(
    surface.querySelector(
      'script,iframe,[onclick],[onerror],[srcset],a[href],img[src^="https"]',
    ),
  ).toBeNull();
  expect(screen.getByText('<img src="x">').tagName).toBe("CODE");
  expect(surface.querySelector("code.language-html")?.textContent).toBe(
    '<img src="y">',
  );
  expect(screen.getByAltText("Photo").getAttribute("src")).toBe(
    "data:image/png;base64,AAAA",
  );
  expect(screen.getByText("Rain").closest("details")).toBe(
    screen.getByText("Forecast").closest("details"),
  );
  expect(screen.getByText("Rain").tagName).toBe("STRONG");
  fireEvent.click(
    screen.getByRole("button", { name: "Load image from example.org" }),
  );
  expect(screen.getByAltText("Tide").getAttribute("src")).toBe(
    "https://example.org/tide.png",
  );
  expect(change).not.toHaveBeenCalled();
  act(() => {
    surface.editor.commands.insertContentAt(1, "Now ");
  });
  expect(change).toHaveBeenLastCalledWith("Now " + initial);
});

const lecture =
  '<iframe width="560" height="315" style="width: 100%; max-width: 560px; height: auto; aspect-ratio: 16 / 9; border: 0;" src="https://www.youtube-nocookie.com/embed/Unzc731iCUY" title="How to Speak — Patrick Winston" loading="lazy" allow="encrypted-media; picture-in-picture" allowfullscreen></iframe>';

test("YouTube embeds load lazily without a click and leave the Markdown intact", async () => {
  const change = vi.fn();
  const source = [
    "Notes",
    lecture,
    lecture.replace("youtube-nocookie.com", "youtube-nocookie.com.example.org"),
    lecture.replace("/embed/", "/redirect/"),
    `\`\`\`html\n${lecture}\n\`\`\``,
  ].join("\n\n");
  const follow = vi.fn();
  render(
    <DocumentEditor
      name="Class.md"
      value={source}
      onChange={change}
      onLink={follow}
    />,
  );
  const frame = await screen.findByTitle<HTMLIFrameElement>(
    "How to Speak — Patrick Winston",
  );
  expect(frame.getAttribute("loading")).toBe("lazy");
  expect(screen.queryByText("Load video from YouTube")).toBeNull();
  expect(document.querySelectorAll("iframe")).toHaveLength(1);
  fireEvent.click(screen.getByRole("link", { name: /Watch on YouTube/ }));
  expect(follow).toHaveBeenCalledWith(
    "https://www.youtube.com/watch?v=Unzc731iCUY",
  );
  expect(frame.src).toBe("https://www.youtube-nocookie.com/embed/Unzc731iCUY");
  expect(frame.style.aspectRatio).toBe("560 / 315");
  expect(frame.allowFullscreen).toBe(true);
  expect(frame.getAttribute("allow")).toBe(
    "encrypted-media; picture-in-picture",
  );
  expect(change).not.toHaveBeenCalled();
  const { editor } = screen.getByLabelText("Document text") as HTMLElement & {
    editor: import("@beepky/ui/rich-editor").RichEditorInstance;
  };
  act(() => {
    editor.commands.insertContentAt(1, "My ");
  });
  expect(change).toHaveBeenLastCalledWith("My " + source);
});

test("Remove embed targets one player or local video and supports undo", async () => {
  const change = vi.fn();
  const video = "![Lecture](./videos/lecture.mp4)";
  const value = `Before\n\n${lecture}\n\n${video}\n\nAfter`;
  render(<DocumentEditor name="Media.md" value={value} onChange={change} />);
  const surface = screen.getByLabelText("Document text") as HTMLElement & {
    editor: import("@beepky/ui/rich-editor").RichEditorInstance;
  };
  surface.editor.view.setProps({ handleScrollToSelection: () => true });
  const buttons = () =>
    within(surface).getAllByRole("button", { name: "Remove embed" });
  await waitFor(() => expect(buttons()).toHaveLength(2));
  fireEvent.click(buttons()[0]);
  expect(change).toHaveBeenLastCalledWith(`Before\n\n${video}\n\nAfter`);
  expect(surface.querySelector("iframe")).toBeNull();
  fireEvent.click(screen.getByText("Show code"));
  fireEvent.click(buttons()[0]);
  expect(change).toHaveBeenLastCalledWith("Before\n\nAfter");
  act(() => {
    surface.editor.commands.undo();
  });
  expect(change).toHaveBeenLastCalledWith(`Before\n\n${video}\n\nAfter`);
  act(() => {
    surface.editor.commands.undo();
  });
  expect(change).toHaveBeenLastCalledWith(value);
});

test.each([
  [lecture, ""],
  ["![Lecture](video.mp4)", ""],
  ["A![Lecture](video.mp4)B", "AB"],
])("removing media preserves surrounding text: %s", async (value, expected) => {
  const change = vi.fn();
  render(<DocumentEditor name="Media.md" value={value} onChange={change} />);
  fireEvent.click(await screen.findByRole("button", { name: "Remove embed" }));
  expect(change).toHaveBeenLastCalledWith(expected);
});

test("Show code edits only the chosen embed and keeps unsupported frames inert", async () => {
  const change = vi.fn();
  const value = `# Class\n\n${lecture}\n\nAfter`;
  render(<DocumentEditor name="Class.md" value={value} onChange={change} />);
  fireEvent.click(await screen.findByRole("button", { name: "Show code" }));
  const code = screen.getByLabelText<HTMLTextAreaElement>("Embed code");
  expect(code.value).toBe(lecture);
  expect(document.activeElement).toBe(code);
  expect(document.querySelector("iframe")).toBeNull();
  expect(change).not.toHaveBeenCalled();
  const edited = lecture.replace("Unzc731iCUY", "Unzc731iCUY?start=60");
  const pos = lecture.indexOf('" title=');
  code.setSelectionRange(pos, pos);
  await userEvent.keyboard("?start=60");
  expect(code.value).toBe(edited);
  expect(document.activeElement).toBe(code);
  expect(change).toHaveBeenLastCalledWith(value.replace(lecture, edited));
  fireEvent.click(screen.getByText("Show preview"));
  const frame = await screen.findByTitle<HTMLIFrameElement>(
    "How to Speak — Patrick Winston",
  );
  expect(frame.src).toBe(
    "https://www.youtube-nocookie.com/embed/Unzc731iCUY?start=60",
  );
  fireEvent.click(screen.getByText("Show code"));
  const field = screen.getByLabelText<HTMLTextAreaElement>("Embed code");
  expect(field.value).toBe(edited);
  fireEvent.change(field, {
    target: { value: '<iframe src="https://other.invalid/"></iframe>' },
  });
  expect(
    screen
      .getByRole("button", { name: "Show preview" })
      .hasAttribute("disabled"),
  ).toBe(true);
  expect(document.querySelector("iframe")).toBeNull();
  fireEvent.click(screen.getByText("Revert"));
  expect(change).toHaveBeenLastCalledWith(value.replace(lecture, edited));
  expect(screen.getByTitle("How to Speak — Patrick Winston")).toBeTruthy();
});

test("embed code switches providers and edits local video Markdown in place", async () => {
  const change = vi.fn();
  const url = "https://vimeo.com/123456";
  const video = "![Lecture](./videos/lecture.mp4)";
  render(
    <DocumentEditor
      name="Media.md"
      value={`${url}\n\n${video}`}
      onChange={change}
    />,
  );
  await waitFor(() => expect(screen.getAllByText("Show code")).toHaveLength(2));
  fireEvent.click(screen.getAllByText("Show code")[0]);
  const field = screen.getByLabelText<HTMLTextAreaElement>("Embed code");
  expect(field.value).toBe(url);
  const next = "https://www.loom.com/share/demo";
  fireEvent.change(field, { target: { value: next } });
  fireEvent.keyDown(field, { key: "Enter", ctrlKey: true });
  expect(screen.getByText("Load video from Loom")).toBeTruthy();
  fireEvent.click(screen.getAllByText("Show code")[1]);
  const local = screen.getByLabelText<HTMLTextAreaElement>("Embed code");
  expect(local.value).toBe(video);
  const file = "![Second](./videos/second.mp4)";
  fireEvent.change(local, { target: { value: file } });
  fireEvent.click(screen.getByText("Show preview"));
  expect(screen.getByText("Second")).toBeTruthy();
  expect(change).toHaveBeenLastCalledWith(`${next}\n\n${file}`);
});

test("pasting a YouTube iframe rebuilds a restricted player, not the supplied HTML", async () => {
  vi.stubGlobal("location", new URL("tauri://localhost/"));
  const change = vi.fn();
  render(<DocumentEditor name="Notes.md" value="" onChange={change} />);
  const source =
    '<iframe src="https://www.youtube.com/embed/Unzc731iCUY?start=12&autoplay=1" srcdoc="bad" onload="bad()" allow="camera" style="position:fixed"></iframe>';
  fireEvent.paste(screen.getByLabelText("Document text"), {
    clipboardData: {
      getData: (type: string) => (type === "text/plain" ? source : ""),
    },
  });
  const frame = await screen.findByTitle<HTMLIFrameElement>("YouTube video");
  expect(frame.src).toBe("https://beepky.app/youtube/#Unzc731iCUY?start=12");
  expect(frame.matches("[srcdoc],[onload],[allow*=camera]")).toBe(false);
  expect(frame.style.position).toBe("");
  expect(change).toHaveBeenLastCalledWith(source);
});

test("only YouTube loads automatically for supported media links and iframe snippets", async () => {
  const cases = [
    [
      "https://youtu.be/Unzc731iCUY?t=20",
      "https://www.youtube-nocookie.com/embed/Unzc731iCUY?start=20",
    ],
    ["https://vimeo.com/123456", "https://player.vimeo.com/video/123456?dnt=1"],
    ["https://www.loom.com/share/demo", "https://www.loom.com/embed/demo"],
    [
      "https://www.figma.com/design/abc/Design?node-id=1-2",
      "https://embed.figma.com/design/abc/Design?embed-host=share&node-id=1-2",
    ],
    [
      "https://open.spotify.com/episode/demo?si=123",
      "https://open.spotify.com/embed/episode/demo",
    ],
    [
      "https://soundcloud.com/user/demo",
      "https://w.soundcloud.com/player/?url=https%3A%2F%2Fsoundcloud.com%2Fuser%2Fdemo&auto_play=false",
    ],
    [
      "https://www.google.com/maps/place/New+York",
      "https://www.google.com/maps?q=New%20York&output=embed",
    ],
    ["https://codepen.io/user/pen/abc", "https://codepen.io/user/embed/abc"],
    ["https://codesandbox.io/s/demo", "https://codesandbox.io/embed/demo"],
  ];
  const content = [
    ...cases.flatMap(([url, player], i) => [
      i === 1 ? `Before\n${url}\nAfter` : url,
      `<iframe src="${player}" allow="camera"></iframe>`,
    ]),
    "See https://vimeo.com/123456 for more.",
    "[Demo](https://www.loom.com/share/demo)",
    "`https://www.loom.com/share/demo`",
    "https://codepen.io.example.org/user/pen/abc",
    "https://user@vimeo.com/123456",
    '<iframe src="https://www.figma.com/embed?url=https://example.com/design/abc"></iframe>',
    '<iframe src="https://w.soundcloud.com/player/?url=https://example.com/user/demo"></iframe>',
  ].join("\n\n");
  const change = vi.fn();
  render(<DocumentEditor name="Media.md" value={content} onChange={change} />);
  const surface = screen.getByLabelText("Document text");
  await waitFor(() =>
    expect(surface.querySelectorAll(".file-video")).toHaveLength(cases.length * 2),
  );
  const buttons = within(surface).getAllByRole("button", { name: /^Load / });
  expect(Array.from(surface.querySelectorAll("iframe"), (frame) => frame.src))
    .toEqual([cases[0][1], cases[0][1]]);
  for (const button of buttons) fireEvent.click(button);
  const frames = Array.from(surface.querySelectorAll("iframe"));
  expect(frames.map((frame) => frame.src)).toEqual(
    cases.flatMap(([, src]) => [src, src]),
  );
  expect(
    frames.every(
      (frame) =>
        frame.hasAttribute("sandbox") &&
        !frame.getAttribute("allow")?.includes("camera"),
    ),
  ).toBe(true);
  expect(change).not.toHaveBeenCalled();
});

test("pasting a standalone media URL keeps the original text, including after reload", async () => {
  const change = vi.fn();
  const url = "https://vimeo.com/123456?share=copy";
  const view = render(
    <DocumentEditor name="Media.md" value="" onChange={change} />,
  );
  fireEvent.paste(screen.getByLabelText("Document text"), {
    clipboardData: {
      getData: (type: string) => (type === "text/plain" ? url : ""),
    },
  });
  await screen.findByText("Load video from Vimeo");
  expect(change).toHaveBeenLastCalledWith(url);
  view.rerender(
    <DocumentEditor name="Media.md" value={url} onChange={change} />,
  );
  fireEvent.click(screen.getByText("Source"));
  expect(screen.getByDisplayValue(url)).toBeTruthy();
  fireEvent.click(screen.getByText("Editor"));
  await screen.findByText("Load video from Vimeo");
  const surface = screen.getByLabelText("Document text") as HTMLElement & {
    editor: import("@beepky/ui/rich-editor").RichEditorInstance;
  };
  act(() => {
    surface.editor.commands.setContent("<p>See </p>");
  });
  fireEvent.paste(surface, {
    clipboardData: {
      getData: (type: string) => (type === "text/plain" ? url : ""),
    },
  });
  expect(surface.textContent).toContain(url);
  expect(screen.queryByText("Load video from Vimeo")).toBeNull();
});

test("focusing a document ending in HTML keeps the first click selection valid", async () => {
  const change = vi.fn();
  render(
    <DocumentEditor
      name="Project.md"
      value={"# Title\n\n<details><summary>More</summary>Text</details>"}
      onChange={change}
    />,
  );
  const surface = screen.getByLabelText("Document text") as HTMLElement & {
    editor: import("@beepky/ui/rich-editor").RichEditorInstance;
  };
  const doc = surface.editor.state.doc;
  fireEvent.focus(surface);
  expect(surface.editor.state.doc).toBe(doc);
  fireEvent.click(await screen.findByText("More"));
  expect(screen.getByText("More").closest("details")?.open).toBe(true);
  expect(change).not.toHaveBeenCalled();
});

test("typing or pasting image syntax keeps surrounding rich text editable", async () => {
  const change = vi.fn();
  const initial = "Before ![Sea](sea.png";
  render(
    <DocumentEditor name="Project.md" value={initial} onChange={change} />,
  );
  const { editor } = screen.getByLabelText("Document text") as HTMLElement & {
    editor: import("@beepky/ui/rich-editor").RichEditorInstance;
  };
  act(() => {
    const pos = editor.state.doc.firstChild!.nodeSize - 1;
    editor.commands.setTextSelection(pos);
    editor.view.someProp("handleTextInput", (run) =>
      run(editor.view, pos, pos, ")", () => editor.state.tr.insertText(")")),
    );
  });
  await screen.findByText(/Sea · Add this document/);
  expect(change).toHaveBeenLastCalledWith(initial + ")");
  vi.stubGlobal("ClipboardEvent", Event);
  act(() => {
    editor.view.pasteText(" and ![Hill](hill.png)");
  });
  await screen.findByText(/Hill · Add this document/);
  expect(change).toHaveBeenLastCalledWith(initial + ") and ![Hill](hill.png)");
});

test("images resolve only against an added location and release blob URLs on mode change", async () => {
  const revoke = vi.fn();
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = vi.fn(() => "blob:preview");
      static revokeObjectURL = revoke;
    },
  );
  const content =
    '![Local](../assets/blue%20sky.png)\n\n<img src="../../outside.jpg">\n\n![[map.svg]]';
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_files")
      return [{ root: { id: "loose", path: "/project/docs" }, path: "one.md" }];
    if (cmd === "open_folder") return { id: "folder", path: "/project" };
    if (cmd === "read_image") return new ArrayBuffer(8);
    if (cmd === "folder_files")
      return (args as { read: boolean }).read
        ? { content, version: "1" }
        : { entries: [] };
    throw Error(cmd);
  });
  render(<App />);
  await screen.findByText(/Local · Add this document/);
  expect(invoke).not.toHaveBeenCalledWith("read_image", expect.anything());
  addLocation();
  expect((await screen.findByAltText("Local")).getAttribute("src")).toBe(
    "blob:preview",
  );
  expect(screen.getByAltText("map.svg")).toBeTruthy();
  const frame = () => screen.getByLabelText("Polaroid frame for Local");
  fireEvent.click(frame());
  expect(frame().getAttribute("aria-pressed")).toBe("true");
  expect(
    screen
      .getByLabelText("Polaroid frame for map.svg")
      .getAttribute("aria-pressed"),
  ).toBe("false");
  expect(screen.queryByText("Unsaved")).toBeNull();
  const reads = vi
    .mocked(invoke)
    .mock.calls.filter(([cmd]) => cmd === "read_image");
  expect(reads).toHaveLength(2);
  expect(reads).toContainEqual([
    "read_image",
    { id: "folder", path: "assets/blue sky.png" },
  ]);
  expect(reads).toContainEqual([
    "read_image",
    { id: "folder", path: "docs/map.svg" },
  ]);
  fireEvent.click(screen.getByText("Source"));
  expect(revoke).toHaveBeenCalledTimes(2);
  expect(
    (screen.getByLabelText("Markdown source") as HTMLTextAreaElement).value,
  ).toBe(content);
  fireEvent.click(screen.getByText("Editor"));
  await screen.findByAltText("Local");
  expect(frame().getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(frame());
  expect(frame().getAttribute("aria-pressed")).toBe("false");
});

test("local videos load on demand within a folder grant and release their blob on exit", async () => {
  const revoke = vi.fn();
  const create = vi.fn(() => "blob:video");
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = create;
      static revokeObjectURL = revoke;
    },
  );
  const content =
    "![Lecture](./videos/lecture.mp4)\n\n![Outside](../outside.mp4)";
  const root = { id: "folder", path: "/project" };
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_files") return [{ root, path: "Class.md" }];
    if (cmd === "open_folder") return root;
    if (cmd === "read_image") return new ArrayBuffer(16);
    if (cmd === "folder_files")
      return (args as { read: boolean }).read
        ? { content, version: "1" }
        : { entries: [] };
    throw Error(cmd);
  });
  render(<App />);
  await screen.findAllByText(
    /Add this document’s folder as a location to see local videos/,
  );
  addLocation();
  await waitFor(() =>
    expect(screen.getAllByText("Load local video")).toHaveLength(2),
  );
  const buttons = screen.getAllByText("Load local video");
  expect(invoke).not.toHaveBeenCalledWith("read_image", expect.anything());
  fireEvent.click(buttons[1]);
  await screen.findByText(/outside the current location/);
  expect(invoke).not.toHaveBeenCalledWith("read_image", expect.anything());
  fireEvent.click(buttons[0]);
  const video = await screen.findByLabelText<HTMLVideoElement>("Lecture");
  expect(invoke).toHaveBeenCalledWith("read_image", {
    id: "folder",
    path: "videos/lecture.mp4",
  });
  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({ type: "video/mp4" }),
  );
  expect(video.controls && video.playsInline).toBe(true);
  fireEvent.click(screen.getByText("Source"));
  expect(revoke).toHaveBeenCalledWith("blob:video");
  expect(
    screen.getByLabelText<HTMLTextAreaElement>("Markdown source").value,
  ).toBe(content);
});

test("typing a colon after a footnote never replaces preceding prose", async () => {
  const change = vi.fn();
  render(
    <DocumentEditor
      name="References.md"
      value={"Some long text [^first]\n\n[^first]"}
      onChange={change}
    />,
  );
  const surface = screen.getByLabelText("Document text") as HTMLElement & {
    editor: import("@beepky/ui/rich-editor").RichEditorInstance;
  };
  await waitFor(() =>
    expect(surface.querySelector("sup")?.textContent).toBe("1"),
  );
  const { editor } = surface;
  function colon(pos: number) {
    const { view } = editor;
    editor.commands.setTextSelection(pos);
    const handled = view.someProp("handleTextInput", (run) =>
      run(view, pos, pos, ":", () => view.state.tr.insertText(":")),
    );
    if (!handled) editor.commands.insertContent(":");
  }
  act(() => colon(editor.state.doc.firstChild!.nodeSize - 1));
  expect(change).toHaveBeenLastCalledWith(
    "Some long text [^first]:\n\n[^first]",
  );
  act(() => colon(editor.state.doc.content.size - 1));
  expect(change).toHaveBeenLastCalledWith(
    "Some long text [^first]:\n\n[^first]:",
  );
  expect(
    surface.querySelector('a[title="Back to reference: first"]'),
  ).toBeTruthy();
});

test("script excerpts highlight, edit and paste as literal fenced code without running markup", async () => {
  const initial = [
    "# Samples",
    '```js title="example.js"\nconst title = "<img src=x>";\n```',
    "```unknown\nraw\n```",
  ].join("\n\n");
  const change = vi.fn();
  render(
    <DocumentEditor name="Project.md" value={initial} onChange={change} />,
  );
  const surface = screen.getByLabelText("Document text") as HTMLElement & {
    editor: import("@beepky/ui/rich-editor").RichEditorInstance;
  };
  expect(
    (await screen.findByText("const")).classList.contains("hljs-keyword"),
  ).toBe(true);
  expect(surface.querySelector("code.language-js")?.textContent).toBe(
    'const title = "<img src=x>";',
  );
  expect(surface.querySelector("img[src]")).toBeNull();
  expect(surface.querySelector("code.language-unknown")?.textContent).toBe(
    "raw",
  );
  expect(change).not.toHaveBeenCalled();
  const { editor } = surface;
  act(() => {
    editor.commands.insertContentAt(
      editor.state.doc.firstChild!.nodeSize + 1,
      "// Note\n",
    );
  });
  const edited = initial.replace("const", "// Note\nconst");
  expect(change).toHaveBeenLastCalledWith(edited);
  const snippet =
    '~~~python title="hello.py"\ndef hello():\n    print("Hello")\n\n~~~';
  act(() => {
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    fireEvent.paste(surface, {
      clipboardData: {
        getData: (type: string) => (type === "text/plain" ? snippet : ""),
        files: [],
        types: ["text/plain"],
      },
    });
  });
  await waitFor(() =>
    expect(
      surface.querySelector("code.language-python .hljs-keyword")?.textContent,
    ).toBe("def"),
  );
  expect(change).toHaveBeenLastCalledWith(edited + "\n\n" + snippet);
  act(() => {
    editor.commands.insertContentAt(
      editor.state.doc.firstChild!.nodeSize + 1,
      "```\n",
    );
  });
  expect(change).toHaveBeenLastCalledWith(
    edited
      .replace("```js", "````js")
      .replace("// Note", "```\n// Note")
      .replace("```\n\n```unknown", "````\n\n```unknown") +
      "\n\n" +
      snippet,
  );
});

// Run the same editing scenarios through the actual shells and their file grants.
const shells = ["desktop", "iPhone", "iPad"] as const;
function openDocument(
  platform: (typeof shells)[number],
  path: string,
  content: string,
) {
  const desktop = platform === "desktop";
  const root = { id: "folder", path: "/project" };
  vi.stubGlobal(
    "innerWidth",
    desktop ? 1110 : platform === "iPhone" ? 390 : 834,
  );
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (desktop) {
      if (cmd === "incoming_files") return [{ root, path }];
      if (cmd === "folder_files") return { content, version: "v1" };
      if (cmd === "save_folder_file") return { version: "v2" };
    } else {
      if (cmd === "mobile_location")
        return (args as { request: { action: string } }).request.action ===
          "save"
          ? { version: "v2" }
          : { entries: [] };
      if (cmd === "incoming_documents")
        return {
          files: [{ name: path, content, id: "file:1", version: "v1" }],
          errors: [],
        };
    }
    throw Error(cmd);
  });
  render(desktop ? <App /> : <MobileEditor />);
  return async (edited: string) => {
    const dirty = () =>
      desktop
        ? screen.queryByText("Unsaved")
        : screen.queryByLabelText("Unsaved changes");
    expect(dirty()).toBeTruthy();
    expect(localStorage.workspace).not.toContain(JSON.stringify(edited));
    await act(async () =>
      fireEvent.click(
        desktop ? screen.getByText("Save") : screen.getByLabelText("Save"),
      ),
    );
    await waitFor(() => expect(dirty()).toBeNull());
    if (desktop) {
      expect(invoke).toHaveBeenCalledWith("save_folder_file", {
        id: root.id,
        path,
        version: "v1",
        content: edited,
      });
      expect(screen.getByText("Saved")).toBeTruthy();
    } else {
      expect(invoke).toHaveBeenCalledWith("mobile_location", {
        request: {
          action: "save",
          id: "file:1",
          path: [path],
          version: "v1",
          content: edited,
        },
      });
      expect(invoke).toHaveBeenCalledWith("mobile_location", {
        request: { action: "locations", openFiles: [] },
      });
      expect(invoke).toHaveBeenCalledWith("incoming_documents");
      expect(invoke).toHaveBeenCalledTimes(3);
    }
  };
}

test.each(shells)("%s: web links open outside the note", async (platform) => {
  const url = "https://www.youtube.com/watch?v=abc123&t=42#chapter";
  openDocument(
    platform,
    "Video.md",
    `[Watch](${url})\n\n${url}\n\n[Other](ftp://example.org/a)`,
  );
  const watch = await screen.findByRole("link", { name: "Watch" });
  for (const link of [watch, screen.getByRole("link", { name: url })]) {
    vi.mocked(invoke).mockResolvedValueOnce(undefined);
    await act(async () => {
      expect(fireEvent.click(link)).toBe(false);
    });
    expect(invoke).toHaveBeenLastCalledWith("plugin:opener|open_url", { url });
  }
  await act(async () => fireEvent.click(screen.getByText("Other")));
  expect(
    vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "plugin:opener|open_url"),
  ).toHaveLength(2);
  expect(screen.getByText("Watch")).toBe(watch);
});

test("browser notes open web links in an isolated tab", async () => {
  const open = vi.fn();
  vi.stubGlobal("open", open);
  vi.mocked(isTauri).mockReturnValueOnce(false);
  const url = "https://youtu.be/abc?t=20";
  await resolveLink(url, undefined);
  expect(open).toHaveBeenCalledWith(url, "_blank", "noopener,noreferrer");
  await expect(resolveLink("file:///private.md", undefined)).rejects.toThrow();
  expect(open).toHaveBeenCalledTimes(1);
  expect(invoke).not.toHaveBeenCalled();
});

test.each(shells)(
  "%s: PDF export keeps unsaved edits and leaves remote images opt-in",
  async (platform) => {
    const print = vi.fn();
    vi.stubGlobal("print", print);
    openDocument(
      platform,
      "Trip.md",
      "# Trip\n\n![Map](https://example.org/map.png)",
    );
    const heading = await screen.findByText("Trip", { selector: "h1" });
    const surface = heading.closest(".tiptap") as HTMLElement & {
      editor: import("@beepky/ui/rich-editor").RichEditorInstance;
    };
    act(() => {
      surface.editor.commands.insertContentAt(1, "My ");
    });
    await act(async () => fireEvent.click(screen.getByText("Export to PDF…")));
    if (platform === "desktop") {
      expect(print).toHaveBeenCalledOnce();
      expect(screen.getByText("Unsaved")).toBeTruthy();
    } else {
      expect(invoke).toHaveBeenCalledWith("mobile_location", {
        request: { action: "pdf", path: ["Trip.md"] },
      });
      expect(screen.getByLabelText("Unsaved changes")).toBeTruthy();
    }
    expect(surface.querySelector('img[src^="https"]')).toBeNull();
    expect(surface.querySelector("h1")?.textContent).toBe("My Trip");
  },
);

test.each(shells)(
  "%s: MDX opens as source and saves prose without changing JSX, imports or line endings",
  async (platform) => {
    const content = [
      "---",
      "title: A walk",
      "---",
      "import Map from './Map'",
      "",
      "# Hello",
      "<Map points={[1, 2]} />",
      "{post.date}",
      "",
    ].join("\r\n");
    const save = openDocument(platform, "post.MDX", content);
    const field = await screen.findByLabelText("MDX source");
    expect(screen.queryByText("Connect assistant…")).toBeNull();
    expect(screen.queryByText("Insert table")).toBeNull();
    const source = content.replaceAll("\r\n", "\n");
    expect((field as HTMLTextAreaElement).value).toBe(source);
    expect(screen.queryByTitle("Return to editor")).toBeNull();
    fireEvent.change(field, {
      target: { value: source.replace("Hello", "Welcome") },
    });
    await save(content.replace("Hello", "Welcome"));
  },
);

test.each(shells)("%s: Canvas edits preserve extension fields, links and layout", async (platform) => {
  const card = { id: "a", type: "text", text: "Start", x: -120, y: 42, width: 200, height: 100, extra: true };
  const file = { id: "b", type: "file", file: "Notes/Trip.md", subpath: "#Day", x: 200, y: 42, width: 200, height: 100 };
  const board = { nodes: [card, file], edges: [{ id: "e", fromNode: "a", toNode: "b", label: "Next", toEnd: "none" }], version: 1 };
  const serialize = () => "\uFEFF" + JSON.stringify(board, null, 2).replaceAll("\n", "\r\n") + "\r\n";
  const save = openDocument(platform, "Trip.CANVAS", serialize());
  const stage = within(await screen.findByLabelText("Canvas"));
  expect(stage.getByText("Next")).toBeTruthy();
  expect(screen.queryByText("Metadata…")).toBeNull();
  fireEvent.click(screen.getByText("Page icon…"));
  fireEvent.click(screen.getByLabelText("purple"));
  fireEvent.click(screen.getByLabelText("book"));
  Object.assign(board, { beepkyIcon: "book:purple" });
  expect(readPageIcon(serialize(), "Trip.CANVAS")).toBe("book:purple");
  fireEvent.click(stage.getByText("Start"));
  fireEvent.click(screen.getByLabelText("Edit", { selector: ".canvas-editor button" }));
  fireEvent.change(screen.getByLabelText("Card text"), { target: { value: "**Go**" } });
  fireEvent.click(screen.getByLabelText("Green", { selector: ".canvas-input button" }));
  fireEvent.click(screen.getByText("Done", { selector: ".canvas-editor button" }));
  Object.assign(card, { text: "**Go**", color: "4" });
  await save(serialize());
  fireEvent.click(stage.getByText("Go", { selector: "strong" }));
  fireEvent.click(screen.getByLabelText("Delete", { selector: ".canvas-editor button" }));
  expect(stage.queryByText("Next")).toBeNull();
  fireEvent.click(screen.getByLabelText("Undo", { selector: ".canvas-editor button" }));
  expect(stage.getByText("Next")).toBeTruthy();
});

test("Canvas file links stay inside the location and resolve from its root", async () => {
  const root = { id: "vault", path: "/Notes" };
  const board = { root, path: "Boards/Trip.canvas" };
  await expect(resolveLink("Plans/Day%201.md#Food", undefined, board)).resolves.toEqual({
    anchor: "Food", target: { root, path: "Plans/Day 1.md" },
  });
  await expect(resolveLink("../private.md", undefined, board)).rejects.toThrow();
  const note = { root, path: "Boards/index.md" };
  await expect(resolveLink("Trip.canvas", "[[Trip.canvas]]", note)).resolves.toMatchObject({ target: board });
});

test("invalid Canvas stays editable as complete source until repaired", async () => {
  const value = '{"nodes":[{"id":"partial"}]}';
  openDocument("desktop", "Board.canvas", value);
  const field = await screen.findByLabelText("Canvas source");
  expect(screen.queryByText("Page icon…")).toBeNull();
  expect(readPageIcon('{"beepkyIcon":"https://example.org/a.png"}', "Board.canvas")).toBeUndefined();
  expect(screen.getByDisplayValue(value)).toBe(field);
  fireEvent.click(screen.getByTitle("Return to editor"));
  expect(screen.queryByLabelText("Canvas")).toBeNull();
  fireEvent.change(field, { target: { value: "{}" } });
  fireEvent.click(screen.getByTitle("Return to editor"));
  fireEvent.click(screen.getByLabelText("More tools"));
  fireEvent.click(screen.getByLabelText("Add text card"));
  expect(screen.getByLabelText("Card text")).toBeTruthy();
});

test.each(shells)(
  "%s: CSV edits preserve literal text, quoting, BOM and newlines",
  async (platform) => {
    const content =
      '\ufeff"Name",Notes,ID\r\n"A, B","line one\r\n""two""",001\r\n<script>,=SUM(A1),**bold**\r\n';
    const save = openDocument(platform, "shoot.CSV", content);
    const grid = (await screen.findByLabelText("CSV table")) as HTMLElement & {
      editor: import("@beepky/ui/rich-editor").RichEditorInstance;
    };
    expect(grid.querySelector("script,strong,a")).toBeNull();
    expect(grid.querySelectorAll("td")[1]?.textContent).toBe('line one\n"two"');
    expect(grid.querySelector("td")?.textContent).toBe("A, B");
    expect(screen.queryByText("Metadata…")).toBeNull();
    if (platform === "desktop") expect(screen.getByText("Saved")).toBeTruthy();
    act(() => {
      grid.editor.commands.insertContentAt(4, 'Last, "first" ');
    });
    await save(content.replace('"Name"', '"Last, ""first"" Name"'));
    fireEvent.click(screen.getByText("Source"));
    expect(
      (screen.getByLabelText("CSV source") as HTMLTextAreaElement).value,
    ).toContain('"A, B","line one\n""two""",001');
    fireEvent.click(screen.getByText("Editor"));
    expect(
      (await screen.findByLabelText("CSV table")).querySelector("th")
        ?.textContent,
    ).toBe('Last, "first" Name');
  },
);

test("CSV grids never replace malformed, ragged or oversized source with partial data", async () => {
  const change = vi.fn();
  for (const value of [
    'A,B\n"open,quote',
    "A,B\nshort",
    "x,".repeat(10000) + "tail",
  ]) {
    const view = render(
      <DocumentEditor name="Report.csv" value={value} onChange={change} />,
    );
    expect(
      (screen.getByLabelText("CSV source") as HTMLTextAreaElement).value,
    ).toBe(value);
    fireEvent.click(screen.getByText("Editor"));
    expect(screen.queryByLabelText("CSV table")).toBeNull();
    view.unmount();
  }
  expect(change).not.toHaveBeenCalled();
});

test("new CSV and Markdown tables share row, column and header controls", async () => {
  vi.mocked(invoke).mockResolvedValue([]);
  render(<App />);
  fireEvent.click(await screen.findByText("Insert table"));
  const table = await screen.findByRole("table");
  expect(table.querySelectorAll("tr")).toHaveLength(3);
  fireEvent.focus(screen.getByLabelText("Document text"));
  const width = () => table.parentElement?.dataset.tableWide;
  expect(width()).toBeUndefined();
  fireEvent.click(await screen.findByTitle("Focus table"));
  expect(table.closest("[data-table-focus]")).toBeTruthy();
  fireEvent.click(await screen.findByTitle("Add row below"));
  fireEvent.click(screen.getByTitle("Add column right"));
  fireEvent.keyDown(document, { key: "Escape" });
  expect(table.closest("[data-table-focus]")).toBeNull();
  expect(table.querySelectorAll("tr")).toHaveLength(4);
  expect(table.querySelectorAll("th")).toHaveLength(4);
  expect(width()).toBe("auto");
  fireEvent.click(screen.getByTitle("Wide table"));
  expect(width()).toBeUndefined();
  fireEvent.click(screen.getByTitle("Toggle header row"));
  expect(width()).toBeUndefined();
  fireEvent.click(screen.getByTitle("Wide table"));
  expect(width()).toBe("auto");
  expect(table.querySelectorAll("th")).toHaveLength(0);
  fireEvent.click(screen.getByTitle("Delete column"));
  fireEvent.click(screen.getByTitle("Delete row"));
  fireEvent.click(screen.getByText("Source"));
  expect(
    (screen.getByLabelText("Markdown source") as HTMLTextAreaElement).value,
  ).toContain("| --- | --- | --- |");
  fireEvent.click(screen.getByText("Editor"));
  await screen.findByRole("table");
  fireEvent.focus(screen.getByLabelText("Document text"));
  fireEvent.click(await screen.findByTitle("Delete table"));
  await waitFor(() => expect(screen.queryByRole("table")).toBeNull());
  fireEvent.click(screen.getByText("New CSV"));
  const csv = await screen.findByLabelText("CSV table");
  fireEvent.focus(csv);
  fireEvent.click(await screen.findByTitle("Focus table"));
  fireEvent.click(await screen.findByTitle("Add column right"));
  fireEvent.click(await screen.findByTitle("Exit table focus"));
  fireEvent.click(screen.getByTitle("Add row below"));
  expect(csv.querySelectorAll("tr")).toHaveLength(4);
  expect(screen.queryByTitle("Delete table")).toBeNull();
  fireEvent.click(screen.getByText("Source"));
  expect(
    (screen.getByLabelText("CSV source") as HTMLTextAreaElement).value,
  ).toBe(",,,\n,,,\n,,,\n,,,\n");
});

test("Mermaid previews keep the editable fence and fall back to code on errors", async () => {
  const initial = [
    "# Flow",
    '~~~~mermaid title="plan"\nflowchart LR\n  A --> B\n  click B href "https://example.invalid"\n~~~~',
    "```mermaid\nnot a diagram\n```",
  ].join("\n\n");
  const change = vi.fn();
  render(<DocumentEditor name="Flow.md" value={initial} onChange={change} />);
  const preview = await screen.findByRole(
    "button",
    { name: "Expand Mermaid diagram" },
    { timeout: 3000 },
  );
  expect(preview.querySelector("svg:not(.lucide)")).toBeTruthy();
  expect(preview.querySelector("a, image, foreignObject, script")).toBeNull();
  const error = await screen.findByText(/Couldn’t render diagram/);
  expect(error.parentElement?.querySelector("pre")?.hidden).toBe(false);
  fireEvent.click(screen.getByTitle("Wide diagram"));
  expect(preview.closest("[data-diagram-wide]")).toBeTruthy();
  fireEvent.click(screen.getByText("Show code"));
  expect(preview.closest("[data-diagram-wide]")).toBeNull();
  const code = screen.getByText(/flowchart LR/);
  expect(code.closest("pre")?.hidden).toBe(false);
  fireEvent.click(screen.getByText("Show diagram"));
  expect(code.closest("pre")?.hidden).toBe(true);
  expect(screen.getByTitle("Wide diagram").getAttribute("aria-pressed")).toBe(
    "true",
  );
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Show code"));
  const { editor } = screen.getByLabelText("Document text") as HTMLElement & {
    editor: import("@beepky/ui/rich-editor").RichEditorInstance;
  };
  act(() => {
    editor.commands.insertContentAt(
      editor.state.doc.firstChild!.nodeSize + 1,
      "%% note\n",
    );
  });
  const edited = initial.replace("flowchart", "%% note\nflowchart");
  expect(change).toHaveBeenLastCalledWith(edited);
  const pasted = "~~~mermaid\nflowchart LR\n  Arrival --> Departure\n~~~";
  act(() => {
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    fireEvent.paste(editor.view.dom, {
      clipboardData: {
        getData: (type: string) => (type === "text/plain" ? pasted : ""),
      },
    });
  });
  expect(editor.state.selection.$from.parent.type.name).toBe("paragraph");
  expect(change).toHaveBeenLastCalledWith(edited + "\n\n" + pasted);
  await screen.findByText("Departure");
});

test("a mixed Markdown list still has editable tasks beside ordinary bullets", async () => {
  const initial = "- Ordinary\n- [ ] Todo\n- Last\n\n<!-- keep -->";
  const change = vi.fn();
  render(<DocumentEditor name="Tasks.md" value={initial} onChange={change} />);
  fireEvent.click(await screen.findByRole("checkbox"));
  expect(change).toHaveBeenLastCalledWith(initial.replace("[ ]", "[x]"));
});

test("rich editing keeps the raw header, line endings and nested tasks; switching modes does not write", async () => {
  const initial =
    "---\r\ntitle: One\r\n---\r\n\r\n# One\r\n\r\n- [ ] Parent\r\n  - [x] Child\r\n";
  const change = vi.fn();
  const view = render(
    <DocumentEditor
      session="a"
      name="a.md"
      value={initial}
      onChange={change}
    />,
  );
  await waitFor(() =>
    expect(
      screen.getByLabelText("Document text").getAttribute("contenteditable"),
    ).toBe("true"),
  );
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(screen.getAllByRole("checkbox")[0]);
  expect(change).toHaveBeenCalledWith(initial.replace("[ ]", "[x]"));
  const count = change.mock.calls.length;
  fireEvent.click(screen.getByText("Source"));
  fireEvent.click(screen.getByText("Editor"));
  await screen.findByText("Source");
  expect(change).toHaveBeenCalledTimes(count);
  view.rerender(
    <DocumentEditor session="b" name="b.md" value="# Two" onChange={change} />,
  );
  await screen.findByText("Two");
  expect(screen.queryByText("One")).toBeNull();
});

test("writing styles and private stickies follow their own scopes, never the saved file body", async () => {
  const root = { id: "notes", path: "/notes" };
  localStorage.setItem(
    "workspace",
    JSON.stringify({
      locations: [root],
      typeface: "Geist Serif",
      paper: "Ruled",
    }),
  );
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "incoming_files" || cmd === "git_repositories") return [];
    if (cmd === "open_file") return [{ root, path: "First.md" }];
    if (cmd === "save_destination") return { root, path: "First.md" };
    if (cmd === "save_folder_file") return { version: "v" };
    if (cmd === "folder_files")
      return { entries: [], content: "Public", version: "v" };
  });
  render(<App />);
  expect(screen.getByRole("main").dataset.typeface).toBe("Source Serif 4");
  expect(screen.getByRole("main").dataset.paper).toBeUndefined();
  fireEvent.click(screen.getByLabelText("Settings"));
  fireEvent.click(screen.getByRole("button", { name: "Writing space" }));
  choose("Writing style", "Handwritten");
  expect(screen.getByRole("main").dataset.typeface).toBe("Shantell Sans");
  expect(screen.queryByLabelText("Paper")).toBeNull();
  fireEvent.click(screen.getByLabelText("Close settings"));
  fireEvent.click(screen.getByLabelText("Add sticky"));
  expect(screen.queryByLabelText("Note view")).toBeNull();
  expect(document.activeElement).toBe(screen.getByLabelText("Sticky text"));
  fireEvent.change(screen.getByLabelText("Sticky text"), {
    target: { value: "Private" },
  });
  expect(screen.queryByText("Unsaved")).toBeNull();
  const popOut = screen.getByLabelText("Open sticky in small window");
  expect(popOut.closest("[popover]")).toBeNull();
  fireEvent.click(popOut);
  expect(invoke).toHaveBeenCalledWith("open_note", {
    id: popOut.closest(".note-item")!.id,
  });
  fireEvent.click(screen.getByText("Source"));
  fireEvent.change(screen.getByLabelText("Markdown source"), {
    target: { value: "Public" },
  });
  await act(async () => fireEvent.click(screen.getByText("Save")));
  expect(invoke).toHaveBeenCalledWith("save_folder_file", {
    id: "notes",
    path: "First.md",
    content: "Public",
    version: null,
  });
  expect(screen.getByDisplayValue("Private")).toBeTruthy();
  fireEvent.click(screen.getByText("Workspace stickies"));
  fireEvent.click(screen.getByLabelText("Add workspace sticky"));
  fireEvent.change(screen.getByLabelText("Sticky text"), {
    target: { value: "Project" },
  });
  await act(async () => fireEvent.click(screen.getByLabelText("New document")));
  expect(screen.queryByLabelText("Filename")).toBeNull();
  expect(invoke).not.toHaveBeenCalledWith(
    "save_folder_file",
    expect.objectContaining({ path: "Untitled.md" }),
  );
  await act(async () => menu({ payload: "save" }));
  expect(invoke).toHaveBeenCalledWith("save_folder_file", {
    id: root.id,
    path: "Untitled.md",
    content: "",
    version: null,
  });
  expect(screen.getByDisplayValue("Project")).toBeTruthy();
  fireEvent.click(screen.getByText("Document stickies"));
  expect(screen.queryByDisplayValue("Private")).toBeNull();
  await act(async () => menu({ payload: "open" }));
  expect(screen.getByDisplayValue("Private")).toBeTruthy();
  expect(localStorage.getItem("workspace")).not.toContain("Private");
});

test("files inherit their location’s writing style unless they have an override", async () => {
  const root = { id: "/Notes", path: "/Notes" };
  localStorage.setItem(
    "workspace",
    JSON.stringify({ locations: [root], sidebar: true, blueprint: true }),
  );
  let path = "First.md";
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "incoming_files") return [{ root, path }];
    if (cmd === "git_repositories") return [];
    if (cmd === "folder_files")
      return { entries: [], content: "# Page", version: "1" };
  });
  const first = render(<App />);
  await screen.findByRole("heading", { name: "Page" });
  expect(document.querySelector("[data-blueprint]")).toBeNull();
  expect(screen.queryByLabelText("Blueprint canvas theme")).toBeNull();
  fireEvent.click(screen.getByLabelText("Location settings for Notes"));
  expect(screen.getByText("Using app defaults")).toBeTruthy();
  choose("Accent color", "Blue");
  choose("Writing style", "Editorial");
  fireEvent.click(screen.getByLabelText("Close location settings"));
  const accent = () => screen.getByRole("main").dataset.accent;
  expect(accent()).toBe("Blue");
  const style = () => screen.getByRole("main").dataset.typeface;
  expect(style()).toBe("Source Serif 4");
  fireEvent.click(screen.getByLabelText("Settings"));
  fireEvent.click(screen.getByRole("button", { name: "Writing space" }));
  choose("Edit for", "This document");
  expect(screen.getByText("Using location settings")).toBeTruthy();
  expect(JSON.parse(localStorage.workspace).pageStyles).toEqual({});
  expect(screen.queryByLabelText("Space theme")).toBeNull();
  choose("Spacing", "Comfortable");
  expect(style()).toBe("Source Serif 4");
  choose("Edit for", "This location");
  choose("Accent color", "Green");
  expect(accent()).toBe("Green");
  expect(screen.getByRole("main").dataset.spacing).toBe("Comfortable");
  choose("Edit for", "This document");
  fireEvent.click(screen.getByText("Use location settings"));
  expect(screen.getByRole("main").dataset.spacing).toBe("Spacious");
  choose("Accent color", "Coral");
  choose("Writing style", "Technical");
  expect(style()).toBe("Geist Mono");
  expect(screen.getByRole("main").dataset.spacing).toBe("Compact");
  expect(accent()).toBe("Coral");
  first.unmount();
  path = "sub/Second.md";
  const second = render(<App />);
  await screen.findByRole("heading", { name: "Page" });
  expect(screen.getByRole("main").dataset.spacing).toBe("Spacious");
  expect(style()).toBe("Source Serif 4");
  fireEvent.click(screen.getByLabelText("Settings"));
  fireEvent.click(screen.getByRole("button", { name: "Writing space" }));
  choose("Edit for", "App defaults");
  choose("Spacing", "Compact");
  expect(screen.getByRole("main").dataset.spacing).toBe("Spacious");
  choose("Edit for", "This location");
  fireEvent.click(screen.getByText("Use app defaults"));
  expect(screen.getByRole("main").dataset.spacing).toBe("Compact");
  expect(style()).toBe("Geist Sans");
  expect(accent()).toBe("Auto");
  second.unmount();
  path = "First.md";
  render(<App />);
  await screen.findByRole("heading", { name: "Page" });
  expect(style()).toBe("Geist Mono");
  expect(screen.getByRole("main").dataset.spacing).toBe("Compact");
  expect(accent()).toBe("Coral");
});

test("Canvas writing settings edit the same scope that supplies the text tool’s font", async () => {
  const root = { id: "/Notes", path: "/Notes" };
  localStorage.workspace = JSON.stringify({
    locations: [root], sidebar: true, blueprint: true, typeface: "Shantell Sans",
    locationStyles: { "/Notes": { typeface: "Geist Sans" } },
  });
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "incoming_files") return [{ root, path: "test.canvas" }];
    if (cmd === "git_repositories") return [];
    if (cmd === "folder_files") return { entries: [], content: '{"nodes":[]}', version: "1" };
  });
  render(<App />);
  const board = await screen.findByLabelText("Canvas");
  const font = () => board.closest<HTMLElement>("[data-typeface]")?.dataset.typeface;
  expect(font()).toBe("Geist Sans");
  fireEvent.click(screen.getByLabelText("Settings"));
  fireEvent.click(screen.getByRole("button", { name: "Writing space" }));
  expect(screen.getByText("This location")).toBeTruthy();
  choose("Typeface", "Shantell Sans");
  expect(font()).toBe("Shantell Sans");
  choose("Edit for", "This document");
  choose("Typeface", "Geist Mono");
  expect(font()).toBe("Geist Mono");
  fireEvent.click(screen.getByText("Use location settings"));
  expect(font()).toBe("Shantell Sans");
});

test("a location pin follows only that folder and returns to its original page", async () => {
  const root = { id: "one", path: "/one" };
  const other = { id: "two", path: "/two" };
  localStorage.setItem(
    "workspace",
    JSON.stringify({ locations: [root, other] }),
  );
  let file = { root, path: "Home.md" };
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "incoming_files") return [file];
    if (cmd === "git_repositories") return [];
    if (cmd === "open_file") return [file];
    if (cmd === "folder_files")
      return { content: `# ${file.path}`, version: "1", entries: [] };
  });
  render(<App />);
  await screen.findByRole("heading", { name: "Home.md" });
  const open = async (target: typeof file) => {
    file = target;
    await act(async () => menu({ payload: "open" }));
  };
  fireEvent.click(screen.getByLabelText("Add sticky"));
  fireEvent.change(screen.getByLabelText("Sticky text"), {
    target: { value: "Reminder" },
  });
  fireEvent.click(screen.getByText("Pin to location"));
  await open({ root, path: "sub/Next.md" });
  expect(screen.getByDisplayValue("Reminder")).toBeTruthy();
  await open({ root: other, path: "sub/Next.md" });
  expect(screen.queryByDisplayValue("Reminder")).toBeNull();
  await open({ root, path: "sub/Next.md" });
  fireEvent.click(screen.getByText("Unpin from location"));
  expect(screen.queryByDisplayValue("Reminder")).toBeNull();
  await open({ root, path: "Home.md" });
  expect(screen.getByDisplayValue("Reminder")).toBeTruthy();
  expect(screen.queryByText("Unsaved")).toBeNull();
});

test("sticky grips move independently and remember positions without editing the draft", async () => {
  render(<App />);
  fireEvent.click(screen.getByLabelText("Add sticky"));
  fireEvent.click(screen.getByLabelText("Add sticky"));
  const [first, second] = screen.getAllByLabelText("Move sticky");
  const card = first.closest<HTMLElement>(".note-item")!;
  const sheet = card.closest(".md-prose")!;
  Object.defineProperties(sheet, {
    clientWidth: { value: 1000 },
    clientHeight: { value: 750 },
  });
  const other = second.closest<HTMLElement>(".note-item")!.style.cssText;
  first.setPointerCapture = vi.fn();
  fireEvent.pointerDown(first, {
    pointerId: 5,
    button: 0,
    clientX: 10,
    clientY: 55,
  });
  fireEvent.pointerMove(first, { pointerId: 5, clientX: 310, clientY: 155 });
  fireEvent.lostPointerCapture(first, { pointerId: 5 });
  expect(card.style.marginLeft).toBe("300px");
  expect(card.style.marginTop).toBe("148px");
  expect(second.closest<HTMLElement>(".note-item")!.style.cssText).toBe(other);
  fireEvent.change(screen.getAllByLabelText("Sticky text")[0], { target: { value: "Margin idea" } });
  fireEvent.click(screen.getByText("Hide stickies"));
  const peek = screen.getByLabelText("Peek at stickies");
  fireEvent.mouseEnter(peek);
  expect(within(screen.getByLabelText("Margin preview")).getByText("Margin idea")).toBeTruthy();
  expect(sheet.querySelector(".note-margin")).toBeNull();
  fireEvent.mouseLeave(peek);
  expect(screen.queryByLabelText("Margin preview")).toBeNull();
  fireEvent.keyDown(window, { code: "Period", metaKey: true, shiftKey: true });
  expect(screen.getByLabelText("Margin preview")).toBeTruthy();
  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.queryByLabelText("Margin preview")).toBeNull();
  fireEvent.click(screen.getByText("Show stickies"));
  const restored = screen.getAllByLabelText("Move sticky")[0];
  const paper = restored.closest<HTMLElement>(".note-item")!;
  expect(paper.style.marginLeft).toBe("300px");
  fireEvent.keyDown(restored, { key: "ArrowRight" });
  expect(paper.style.marginLeft).toBe("312px");
  sheet.scrollTop = 100;
  fireEvent.click(within(paper).getByLabelText("Pin sticky"));
  expect(paper.style.top).toBe("48px");
  expect(screen.getAllByLabelText("Pin sticky")).toHaveLength(1);
  sheet.scrollTop = 1100;
  fireEvent.click(within(paper).getByLabelText("Unpin sticky"));
  expect(paper.style.marginTop).toBe("1148px");
  expect(paper.style.top).toBe("auto");
  expect(screen.queryByText("Unsaved")).toBeNull();
});

test("desktop context menus reuse sticky commands and leave private text fields alone", async () => {
  render(<App />);
  const actions = within(screen.getByLabelText("File actions menu"));
  expect(actions.getByLabelText("Add sticky")).toBeTruthy();
  expect(actions.queryByText(/^(Notes|Note board)…$/)).toBeNull();
  vi.mocked(invoke).mockResolvedValue(undefined);
  expect(fireEvent.contextMenu(screen.getByLabelText("Document text"))).toBe(
    false,
  );
  expect(invoke).toHaveBeenCalledWith("document_context_menu", {
    editing: true,
  });
  expect(fireEvent.contextMenu(screen.getByText("Untitled"))).toBe(false);
  expect(invoke).toHaveBeenCalledWith("document_context_menu", {
    editing: false,
  });
  await act(async () => menu({ payload: "sticky" }));
  expect(fireEvent.contextMenu(screen.getByLabelText("Sticky text"))).toBe(true);
  expect(screen.getByLabelText("Sticky text")).toBeTruthy();
  expect(screen.queryByLabelText("Note view")).toBeNull();
  expect(screen.queryByRole("complementary", { name: "Notes" })).toBeNull();
});

test("margin notes track text edits, and extraction replaces the selection only after a new file is saved", async () => {
  const root = { id: "desk", path: "/desk" };
  localStorage.setItem("workspace", JSON.stringify({ locations: [root] }));
  let conflict = true;
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_files" || cmd === "git_repositories") return [];
    if (cmd === "open_file") return [{ root, path: "Draft.md" }];
    if (cmd === "folder_files")
      return (args as { read: boolean }).read
        ? { content: "One two", version: "v1" }
        : { entries: [] };
    if (cmd === "save_destination") return { root, path: "Other.md" };
    if (cmd === "save_folder_file" && conflict)
      throw Error("New file already exists");
  });
  render(<App />);
  await act(async () => menu({ payload: "open" }));
  const surface = screen.getByLabelText("Document text") as HTMLElement & {
    editor: import("@beepky/ui/rich-editor").RichEditorInstance;
  };
  const editor = surface.editor;
  editor.view.setProps({ handleScrollToSelection: () => true });
  act(() => {
    editor.commands.setTextSelection({ from: 5, to: 8 });
  });
  vi.spyOn(editor.view, "coordsAtPos").mockReturnValue(
    new DOMRect(10, 50, 1, 16),
  );
  act(() => editor.view.focus());
  fireEvent.click(await screen.findByLabelText("Add margin note"));
  fireEvent.change(screen.getByLabelText("Sticky text"), {
    target: { value: "Check this" },
  });
  act(() => {
    editor.commands.insertContentAt(1, "Zero ");
  });
  fireEvent.click(screen.getByText("“two”"));
  expect(editor.state.selection.from).toBe(10);
  await act(async () => fireEvent.click(screen.getByText("Extract and link…")));
  expect(editor.state.doc.textContent).toBe("Zero One two");
  conflict = false;
  await act(async () => fireEvent.click(screen.getByText("Extract and link…")));
  expect(invoke).toHaveBeenCalledWith("save_folder_file", {
    id: "desk",
    path: "Other.md",
    content: "two",
    version: null,
  });
  fireEvent.click(screen.getByText("Source"));
  expect(
    (screen.getByLabelText("Markdown source") as HTMLTextAreaElement).value,
  ).toBe("Zero One [[Other.md]]");
});

test("private stickies offer web links without changing the saved text", () => {
  const id = crypto.randomUUID();
  const url = "https://youtu.be/abc?t=30";
  const text = `Watch (${url}).`;
  localStorage.setItem(
    `beepky.note.${id}`,
    JSON.stringify({ id, scope: "Inbox", text, more: ["https://example.org/next"] }),
  );
  render(<FloatingNote label={`sticky-${id}`} />);
  fireEvent.click(screen.getByLabelText("Note links"));
  fireEvent.click(screen.getByText(`Open ${url}`));
  expect(invoke).toHaveBeenCalledWith("plugin:opener|open_url", { url });
  expect(screen.getByText("Open https://example.org/next")).toBeTruthy();
  expect(screen.getByDisplayValue(text)).toBeTruthy();
});

test("new floating notes focus immediately and only save on edit", () => {
  const id = crypto.randomUUID();
  const label = `sticky-${id}`;
  const key = `beepky.note.${id}`;
  history.replaceState(null, "", "?new");
  try {
    const view = render(<FloatingNote label={label} />);
    const field = screen.getByLabelText("Sticky text");
    expect(document.activeElement).toBe(field);
    const header = screen.getByLabelText("Always on top").closest("header");
    expect(header?.hasAttribute("data-tauri-drag-region")).toBe(true);
    const cycle = screen.getByLabelText("Cycle note font");
    expect(header?.contains(cycle)).toBe(true);
    expect(screen.queryByLabelText("Note options")).toBeNull();
    const paper = field.closest<HTMLElement>("[data-typeface]")!;
    for (const font of [
      "Source Serif 4",
      "Shantell Sans",
      "Geist Mono",
      "Geist Sans",
    ]) {
      fireEvent.click(cycle);
      expect(paper.dataset.typeface).toBe(font);
    }
    expect(localStorage.getItem(key)).toBeNull();
    fireEvent.change(field, { target: { value: "One" } });
    fireEvent.change(field, { target: { value: "One\nTwo" } });
    fireEvent.click(cycle);
    expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({
      id,
      scope: "Inbox",
      typeface: "Source Serif 4",
      text: "One\nTwo",
    });
    view.unmount();
  } finally {
    history.replaceState(null, "", location.pathname);
  }
  render(<FloatingNote label={label} />);
  expect(screen.getByLabelText<HTMLTextAreaElement>("Sticky text").value).toBe(
    "One\nTwo",
  );
});

test("open in main editor copies all sticky pages without replacing the active draft", async () => {
  const id = crypto.randomUUID();
  const note = { id, text: "# Idea", more: ["Details: one", "Last page"] };
  const key = `beepky.note.${id}`;
  localStorage.setItem(key, JSON.stringify(note));
  const sticky = render(<FloatingNote label={`sticky-${id}`} />);
  fireEvent.click(screen.getByLabelText("Open in main editor"));
  const text = "# Idea\n\nDetails: one\n\nLast page";
  expect(invoke).toHaveBeenCalledWith("open_note_in_editor", { text });
  sticky.unmount();

  render(<App />);
  fireEvent.click(screen.getByText("Source"));
  fireEvent.change(screen.getByLabelText("Markdown source"), {
    target: { value: "Existing draft" },
  });
  await act(async () => menu({ payload: `note:${text}` }));
  expect(await screen.findByRole("heading", { name: "Idea" })).toBeTruthy();
  fireEvent.click(screen.getByText("Source"));
  const source = screen.getByLabelText<HTMLTextAreaElement>("Markdown source");
  expect(source.value).toBe(text);
  fireEvent.change(source, { target: { value: "Edited copy" } });
  await act(async () => menu({ payload: "previous-document" }));
  expect(await screen.findByDisplayValue("Existing draft")).toBeTruthy();
  expect(localStorage.getItem(key)).toBe(JSON.stringify(note));
  expect(invoke).not.toHaveBeenCalledWith("save_folder_file", expect.anything());
});

test("floating notes follow the app palette and update when paper color changes", () => {
  const app = render(<App />);
  fireEvent.click(screen.getByLabelText("Settings"));
  fireEvent.click(screen.getByRole("button", { name: "Dark" }));
  choose("Dark palette", "Nord");
  fireEvent.click(screen.getByRole("button", { name: "Stickies & daily files" }));
  const themed = localStorage.getItem("workspace")!;
  choose("Floating note color", "Yellow");
  app.unmount();

  const id = crypto.randomUUID();
  localStorage.setItem(`beepky.note.${id}`, JSON.stringify({ id, text: "Hi" }));
  render(<FloatingNote label={`sticky-${id}`} />);
  const note = screen.getByRole("main");
  expect(note.hasAttribute("data-yellow")).toBe(true);
  localStorage.setItem("workspace", themed);
  fireEvent(window, new StorageEvent("storage", { key: "workspace" }));
  expect(note.hasAttribute("data-yellow")).toBe(false);
  expect(document.documentElement.classList.contains("theme-nord")).toBe(true);
  expect(screen.getByDisplayValue("Hi")).toBeTruthy();
});

test("the floating note shortcut is independently opt-in outside Beepky", () => {
  render(<App />);
  fireEvent.click(screen.getByLabelText("Settings"));
  fireEvent.click(screen.getByRole("button", { name: "Stickies & daily files" }));
  const toggle = screen.getByLabelText(/New floating note from any app/);
  expect(invoke).not.toHaveBeenCalledWith("note_shortcut", expect.anything());
  for (const enabled of [true, false]) {
    fireEvent.click(toggle);
    expect(invoke).toHaveBeenCalledWith("note_shortcut", {
      enabled,
      floating: true,
    });
  }
});

test("quick capture creates independent inbox items and floating edits stay private", async () => {
  const capture = render(<FloatingNote label="capture" />);
  for (const value of ["First idea", "Second idea"]) {
    const field = screen.getByLabelText("Quick capture");
    fireEvent.change(field, { target: { value } });
    fireEvent.keyDown(field, { key: "Enter" });
  }
  capture.unmount();
  render(<App />);
  fireEvent.click(screen.getByLabelText("Settings"));
  fireEvent.click(screen.getByRole("button", { name: "Stickies & daily files" }));
  choose("Open saved sticky", "Inbox · First idea");
  const args = vi
    .mocked(invoke)
    .mock.calls.find(([cmd]) => cmd === "open_note")![1] as { id: string };
  const sticky = render(<FloatingNote label={`sticky-${args.id}`} />);
  fireEvent.change(within(sticky.container).getByLabelText("Sticky text"), {
    target: { value: "New idea" },
  });
  const desktop = within(sticky.container);
  fireEvent.click(desktop.getByLabelText("Continue on new sticky"));
  fireEvent.change(desktop.getByLabelText("Sticky text"), {
    target: { value: "Next thought" },
  });
  fireEvent.click(desktop.getByLabelText("Previous sticky"));
  expect(desktop.getByDisplayValue("New idea")).toBeTruthy();
  sticky.unmount();
  const saved = render(<FloatingNote label={`sticky-${args.id}`} />);
  expect(within(saved.container).getByDisplayValue("New idea")).toBeTruthy();
  fireEvent.click(within(saved.container).getByLabelText("Next sticky"));
  expect(
    within(saved.container).getByDisplayValue("Next thought"),
  ).toBeTruthy();
  choose("Open saved sticky", "Inbox · Second idea");
  expect(
    vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "open_note"),
  ).toHaveLength(2);
  expect(invoke).not.toHaveBeenCalledWith(
    "save_folder_file",
    expect.anything(),
  );
});

test("daily launch creates a new file without overwrite and can be turned off in settings", async () => {
  const root = { id: "journal", path: "/journal" };
  localStorage.setItem(
    "workspace",
    JSON.stringify({
      locations: [root],
      dailyLocation: root.id,
      openDocuments: [{ root, path: "Old.md" }],
      activeDocument: "/journal/Old.md",
    }),
  );
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_files" || cmd === "git_repositories") return [];
    if (cmd === "folder_files")
      return (args as { read: boolean }).read
        ? { content: "Old page", version: "old" }
        : { entries: [] };
    if (cmd === "save_folder_file") return { version: "new" };
  });
  render(<App />);
  await screen.findByRole("heading", { name: /^\d{4}-\d\d-\d\d$/ });
  fireEvent.click(screen.getByLabelText("Show locations"));
  expect(recentDocuments().getByTitle("/journal/Old.md")).toBeTruthy();
  expect(invoke).toHaveBeenCalledWith(
    "save_folder_file",
    expect.objectContaining({ id: root.id, version: null }),
  );
  fireEvent.click(screen.getByLabelText("Settings"));
  fireEvent.click(screen.getByRole("button", { name: "Stickies & daily files" }));
  choose("Daily file at launch", "Off");
  expect(JSON.parse(localStorage.workspace).dailyLocation).toBe("");
  expect(
    vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "save_folder_file"),
  ).toHaveLength(1);
});

async function floatingEditor(paper: ReturnType<typeof within>) {
  const field = (await paper.findByLabelText(
    "Document text",
  )) as HTMLElement & {
    editor: import("@beepky/ui/rich-editor").RichEditorInstance;
  };
  await waitFor(() => expect(document.activeElement).toBe(field));
  return field;
}

test("a floating document follows its own live draft across edits, tab switches and close", async () => {
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "incoming_files") return [];
  });
  const app = render(<App />);
  const main = within(app.container);
  fireEvent.click(main.getByText("Source"));
  const draft = main.getByLabelText<HTMLTextAreaElement>("Markdown source");
  fireEvent.change(draft, { target: { value: "# Unsaved" } });
  act(() => menu({ payload: "sidebar" }));
  const open = main.getByRole("button", { name: "Open in small window" });
  expect(open.nextElementSibling).toBe(main.getByLabelText("File actions"));
  await act(async () => fireEvent.click(open));
  const { id } = vi
    .mocked(invoke)
    .mock.calls.find(([cmd]) => cmd === "open_document_note")![1] as {
    id: string;
  };
  act(() => menu({ payload: "small-window" }));
  expect(invoke).toHaveBeenLastCalledWith("open_document_note", { id });
  const sticky = render(<FloatingNote label={`sticky-document-${id}`} />);
  const paper = within(sticky.container);
  const field = await floatingEditor(paper);
  const heading = (title: string) =>
    act(() => {
      const { editor } = field;
      editor.commands.insertContentAt(
        { from: 1, to: editor.state.doc.firstChild!.nodeSize - 1 },
        title,
      );
    });
  expect(paper.getByRole("heading", { name: "Unsaved" })).toBeTruthy();
  expect(field.getAttribute("contenteditable")).toBe("true");
  expect(main.getByTitle("Hide locations (⌘E)")).toBeTruthy();
  expect(main.getByLabelText("Markdown source")).toBe(draft);
  fireEvent.change(draft, { target: { value: "# In editor" } });
  await paper.findByRole("heading", { name: "In editor" });
  heading("Quick");
  heading("Quick edit");
  await waitFor(() => expect(draft.value).toBe("# Quick edit"));
  const synced = () =>
    waitFor(() =>
      expect(paper.getByRole("article").getAttribute("aria-busy")).toBe(
        "false",
      ),
    );
  await synced();
  fireEvent.change(draft, { target: { value: "# Main version" } });
  heading("Sticky version");
  await paper.findByRole("alert");
  expect(field.textContent).toBe("Sticky version");
  expect(draft.value).toBe("# Main version");
  fireEvent.click(paper.getByText("Reload from editor"));
  expect(field.textContent).toBe("Main version");
  fireEvent.click(main.getByText("Editor"));
  const surface = main.getByLabelText("Document text");
  heading("Live heading");
  await main.findByRole("heading", { name: "Live heading" });
  expect(main.getByLabelText("Document text")).toBe(surface);
  await act(async () => menu({ payload: "new" }));
  fireEvent.click(main.getByText("Source"));
  const other = main.getByLabelText<HTMLTextAreaElement>("Markdown source");
  fireEvent.change(other, { target: { value: "Other draft" } });
  heading("Background");
  await synced();
  expect(other.value).toBe("Other draft");
  fireEvent.click(paper.getByLabelText("Open in main editor"));
  expect(invoke).toHaveBeenCalledWith("open_note_in_editor", { text: null });
  await act(async () => menu({ payload: `draft:${id}` }));
  await main.findByRole("heading", { name: "Background" });
  expect(
    Object.keys(localStorage).some((key) => key.startsWith("beepky.note.")),
  ).toBe(false);
  expect(localStorage.workspace).not.toContain("Background");
  expect(invoke).not.toHaveBeenCalledWith(
    "save_folder_file",
    expect.anything(),
  );
  vi.mocked(confirm).mockResolvedValue(true);
  await act(async () => menu({ payload: "close-tab" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("note_window"));
  expect(main.getByDisplayValue("Other draft")).toBeTruthy();
});

test("floating Markdown edits preserve frontmatter, formatting and the original file grant", async () => {
  const content =
    "---\r\ntitle: 'Plan' # keep\r\n---\r\n\r\n# Original\r\n\r\n- **Check** [this](./page.md) [video](https://youtu.be/abc)\r\n";
  const save = openDocument("desktop", "plan.md", content);
  await screen.findByRole("heading", { name: "Original" });
  const surface = screen.getByLabelText("Document text") as HTMLElement & {
    editor: import("@beepky/ui/rich-editor").RichEditorInstance;
  };
  vi.mocked(invoke).mockResolvedValueOnce(undefined);
  fireEvent.click(screen.getByLabelText("Open in small window"));
  const { id } = vi.mocked(invoke).mock.calls.at(-1)![1] as { id: string };
  const sticky = render(<FloatingNote label={`sticky-document-${id}`} />);
  const paper = within(sticky.container);
  const field = await floatingEditor(paper);
  expect(field.textContent).not.toContain("Plan");
  expect(field.querySelector("li strong")?.textContent).toBe("Check");
  expect(field.querySelector("a")?.textContent).toBe("this");
  vi.mocked(invoke).mockResolvedValueOnce(undefined);
  fireEvent.click(paper.getByText("video"));
  expect(invoke).toHaveBeenCalledWith("plugin:opener|open_url", {
    url: "https://youtu.be/abc",
  });
  act(() => {
    field.editor.commands.insertContentAt({ from: 1, to: 9 }, "Title");
  });
  await waitFor(() =>
    expect(surface.querySelector("h1")?.textContent).toBe("Title"),
  );
  act(() => {
    surface.editor.commands.insertContentAt(1, "New ");
  });
  const next = content.replace("Original", "New Title");
  await paper.findByRole("heading", { name: "New Title" });
  expect(paper.getByLabelText("Document text")).toBe(field);
  await save(next);
  sticky.unmount();
});

test.each(["page.mdx", "data.csv"])(
  "%s stays in source mode in a floating window",
  async (path) => {
    const content = path.endsWith(".mdx")
      ? "# Hello\n\n<Custom />"
      : "name,count\nApple,1";
    const save = openDocument("desktop", path, content);
    await screen.findByLabelText(
      path.endsWith(".mdx") ? "MDX source" : "CSV table",
    );
    vi.mocked(invoke).mockResolvedValueOnce(undefined);
    fireEvent.click(screen.getByLabelText("Open in small window"));
    const { id } = vi.mocked(invoke).mock.calls.at(-1)![1] as { id: string };
    const sticky = render(<FloatingNote label={`sticky-document-${id}`} />);
    const field = await within(
      sticky.container,
    ).findByLabelText<HTMLTextAreaElement>("Document text");
    expect(field.value).toBe(content);
    fireEvent.change(field, { target: { value: content + "\n" } });
    await screen.findByText("Unsaved");
    await save(content + "\n");
    sticky.unmount();
  },
);

test("location icons persist independently, reject invalid uploads and reset without opening a folder", async () => {
  const roots = [
    { id: "a", path: "/first" },
    { id: "b", path: "/second" },
  ];
  localStorage.setItem(
    "workspace",
    JSON.stringify({ locations: roots, sidebar: true }),
  );
  vi.mocked(invoke).mockImplementation(async (cmd) =>
    cmd === "incoming_files" || cmd === "git_repositories"
      ? []
      : { entries: [] },
  );
  const view = render(<App />);
  const icon = () => screen.getByLabelText(/^(Expand|Collapse) first$/);
  fireEvent.click(screen.getByLabelText("Location settings for first"));
  fireEvent.change(screen.getByLabelText("Choose logo"), {
    target: { files: [new File(["x"], "icon.svg", { type: "image/svg+xml" })] },
  });
  expect((await screen.findByRole("alert")).textContent).toContain("PNG");
  fireEvent.change(screen.getByLabelText("Emoji"), {
    target: { value: "👩🏽‍💻 more" },
  });
  fireEvent.click(screen.getByText("Set emoji"));
  expect(icon().textContent).toBe("👩🏽‍💻");
  expect(screen.getByLabelText("Collapse second").textContent).toBe("");
  view.unmount();
  render(<App />);
  expect(icon().textContent).toBe("👩🏽‍💻");
  fireEvent.click(screen.getByTitle("/first"));
  fireEvent.click(await screen.findByLabelText("Change location icon"));
  fireEvent.click(screen.getByLabelText("purple"));
  fireEvent.click(screen.getByLabelText("book"));
  expect(JSON.parse(localStorage.workspace).locations[0].icon).toBe("book:purple");
  expect(icon().querySelector(".md-page-icon svg")).toBeTruthy();
  expect(screen.getByLabelText("Change location icon").querySelector(".md-page-icon svg")).toBeTruthy();
  fireEvent.click(screen.getByLabelText("Location settings for first"));
  expect(screen.getByLabelText("book").getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(screen.getByText("Reset icon"));
  expect(JSON.parse(localStorage.getItem("workspace")!).locations).toEqual(
    roots,
  );
});

test("page icons preserve frontmatter and round-trip through the desktop save path", async () => {
  const content =
    "\ufeff---\r\ntitle: Old # retain\r\nicon: external\r\ntags: [places, film]\r\n...\r\n\r\n# Original\r\n";
  const withIcon = setPageIcon(content, "book:purple");
  expect(readPageIcon(withIcon)).toBe("book:purple");
  expect(setPageIcon(withIcon)).toBe(content);
  expect(setPageIcon(setPageIcon("# Test", "💡"))).toBe("# Test");
  expect(() => setPageIcon("---\ntags: [\n---\n# Test", "💡")).toThrow();
  expect(
    readPageIcon('---\nbeepky-icon: "https://example.com/image.png"\n---'),
  ).toBeUndefined();
  const save = openDocument("desktop", "page.md", content);
  await screen.findByRole("heading", { name: "Original" });
  fireEvent.click(screen.getByText("Page icon…"));
  fireEvent.click(screen.getByLabelText("purple"));
  fireEvent.click(screen.getByLabelText("book"));
  fireEvent.click(screen.getByLabelText("Change page icon"));
  fireEvent.change(screen.getByLabelText("Emoji"), { target: { value: "👩‍🚀" } });
  fireEvent.click(screen.getByText("Set emoji"));
  expect(screen.getByLabelText("Change page icon").textContent).toBe("👩‍🚀");
  const surface = screen.getByLabelText("Document text") as HTMLElement & {
    editor: import("@beepky/ui/rich-editor").RichEditorInstance;
  };
  act(() => {
    surface.editor.commands.insertContentAt(1, "New ");
  });
  await save(
    content
      .replace("title:", 'beepky-icon: "👩‍🚀"\r\ntitle:')
      .replace("Original", "New Original"),
  );
});

test.each(shells)(
  "%s: file actions respect platform capabilities; metadata edits preserve YAML and body bytes",
  async (platform) => {
    const content =
      "\ufeff---\r\ntitle: Old # retain\r\ntags: [places, film]\r\nnote: |\r\n  keep spaces\r\n...\r\n\r\n# Original\r\n";
    const save = openDocument(platform, "page.md", content);
    await screen.findByRole("heading", { name: "Original" });
    expect(screen.queryByTitle("Save (⌘S)")).toBeNull();
    const menu = within(screen.getByLabelText("File actions menu"));
    for (const action of ["Source", "Insert table", "Pin document"])
      expect(menu.getByText(action)).toBeTruthy();
    const desktop = platform === "desktop";
    expect(!!menu.queryByText("New CSV")).toBe(desktop);
    expect(!!screen.queryByLabelText("Open in small window")).toBe(desktop);
    expect(menu.queryByText("Open in small window")).toBeNull();
    expect(menu.getByText("Save as…")).toBeTruthy();
    for (const action of ["Install MCP…", "Reload from disk…"])
      expect(!!menu.queryByText(action), action).toBe(desktop);
    for (const action of ["Connect assistant…", "Share a copy…", "Close page"])
      expect(!!menu.queryByText(action), action).toBe(!desktop);
    expect(
      screen.queryByText(/Review and push|Commit and push|Version history/),
    ).toBeNull();
    fireEvent.click(menu.getByLabelText("Settings"));
    fireEvent.click(screen.getByRole("button", { name: "Page layout" }));
    expect(screen.getByRole("combobox", { name: "Page width" })).toBeTruthy();
    expect(!!screen.queryByRole("button", { name: "Finder" })).toBe(desktop);
    expect(!!screen.queryByRole("button", { name: "Updates" })).toBe(desktop);
    expect(getVersion).toHaveBeenCalledTimes(desktop ? 1 : 0);
    fireEvent.click(screen.getByLabelText("Close settings"));
    fireEvent.click(menu.getByText("Metadata…"));
    fireEvent.change(screen.getByLabelText("title"), {
      target: { value: "Night ferry" },
    });
    fireEvent.click(screen.getByText("Apply"));
    const surface = screen.getByLabelText("Document text") as HTMLElement & {
      editor: import("@beepky/ui/rich-editor").RichEditorInstance;
    };
    act(() => {
      surface.editor.commands.insertContentAt(1, "New ");
    });
    await save(
      content.replace("Old", "Night ferry").replace("Original", "New Original"),
    );
    fireEvent.click(screen.getByText("Source"));
    expect(!!screen.getByText("Editor").closest("[popover]")).toBe(!desktop);
    fireEvent.click(screen.getByText("Metadata…"));
    fireEvent.click(screen.getByText("Edit YAML"));
    fireEvent.change(screen.getByLabelText("YAML frontmatter"), {
      target: { value: "title: [" },
    });
    fireEvent.click(screen.getByText("Apply"));
    expect(screen.getByRole("alert")).toBeTruthy();
    const metadata = screen.getByRole("dialog", { name: "Metadata" });
    fireEvent.click(within(metadata).getByText("Cancel"));
    expect(screen.queryByTitle("Save (⌘S)")).toBeNull();
    expect(screen.queryByLabelText("Unsaved changes")).toBeNull();
  },
);

test("metadata island creates, renames and removes properties without reverting body edits", async () => {
  const save = openDocument("desktop", "draft.md", "\ufeff# Original\r\n");
  await screen.findByRole("heading", { name: "Original" });
  fireEvent.click(screen.getByText("Source"));
  const source = screen.getByLabelText(
    "Markdown source",
  ) as HTMLTextAreaElement;
  const toggle = () => screen.queryByRole("button", { name: "Metadata" });
  expect(toggle()).toBeNull();
  fireEvent.click(screen.getByText("Metadata…"));
  const panel = within(screen.getByRole("dialog", { name: "Metadata" }));
  function input(label: string, value: string) {
    fireEvent.change(panel.getByLabelText(label), { target: { value } });
  }
  fireEvent.click(panel.getByText("Add property"));
  fireEvent.click(panel.getByText("Apply"));
  expect(panel.getByRole("alert").textContent).toContain("name");
  input("Property name 1", "title");
  input("title", "Trip");
  fireEvent.click(panel.getByText("Add property"));
  input("Property name 2", "title");
  fireEvent.click(panel.getByText("Apply"));
  expect(panel.getByRole("alert").textContent).toContain("already exists");
  input("Property name 2", "tags");
  input("tags", "[Paris, Lyon]");
  fireEvent.change(source, { target: { value: "\ufeff# Edited\n" } });
  fireEvent.click(panel.getByText("Apply"));
  expect(source.value).toBe(
    "\ufeff---\ntitle: Trip\ntags: [Paris, Lyon]\n---\n\n# Edited\n",
  );
  expect(toggle()).toBeTruthy();
  input("Property name 1", "description");
  fireEvent.click(panel.getByLabelText("Remove tags"));
  fireEvent.click(panel.getByText("Edit YAML"));
  expect(
    (panel.getByLabelText("YAML frontmatter") as HTMLTextAreaElement).value,
  ).toBe("description: Trip");
  fireEvent.click(panel.getByText("Fields"));
  fireEvent.click(panel.getByText("Apply"));
  await save("\ufeff---\r\ndescription: Trip\r\n---\r\n\r\n# Edited\r\n");
  fireEvent.click(panel.getByLabelText("Remove description"));
  fireEvent.click(panel.getByText("Apply"));
  expect(source.value).toBe("\ufeff# Edited\n");
  expect(toggle()).toBeNull();
});

test("metadata fields show decoded strings and preserve YAML quoting on edit", async () => {
  const content =
    `---\r\ntitle: 'Team''s plan' # keep\r\ndescription: "One\\nTwo"\r\n` +
    `status: 'yes'\r\ncode: "\\u0041"\r\n---\r\n\r\n# Original\r\n`;
  const save = openDocument("desktop", "draft.md", content);
  await screen.findByRole("heading", { name: "Original" });
  fireEvent.click(screen.getByLabelText("Metadata"));
  const panel = within(screen.getByRole("dialog", { name: "Metadata" }));
  const field = (name: string) => panel.getByLabelText<HTMLTextAreaElement>(name);
  expect(field("title").value).toBe("Team's plan");
  expect(field("description").value).toBe("One\nTwo");
  expect(field("code").value).toBe("A");
  fireEvent.change(field("title"), { target: { value: "It's ready: #1" } });
  fireEvent.change(field("description"), { target: { value: "A\nB" } });
  fireEvent.change(field("status"), { target: { value: "false" } });
  fireEvent.click(panel.getByText("Edit YAML"));
  expect(field("YAML frontmatter").value).toContain("status: 'false'");
  fireEvent.click(panel.getByText("Fields"));
  expect(field("title").value).toBe("It's ready: #1");
  fireEvent.click(panel.getByText("Apply"));
  await save(
    content
      .replace("Team''s plan", "It''s ready: #1")
      .replace("One\\nTwo", "A\\nB")
      .replace("'yes'", "'false'"),
  );
});

test("metadata edits preserve surrounding YAML and reject stale property changes", async () => {
  const content =
    "---\r\n# retain\r\n\"title\": 'Trip' # original\r\ntags:\r\n  - one\r\n  - two\r\n# next\r\nstatus: # blank\r\nnote: |\r\n  keep spaces\r\n...\r\n\r\n# Draft\r\n";
  const save = openDocument("desktop", "page.mdx", content);
  const source = (await screen.findByLabelText(
    "MDX source",
  )) as HTMLTextAreaElement;
  fireEvent.click(screen.getByText("Metadata…"));
  const panel = within(screen.getByRole("dialog", { name: "Metadata" }));
  fireEvent.click(panel.getByLabelText("Remove tags"));
  fireEvent.change(panel.getByLabelText("status"), {
    target: { value: "draft" },
  });
  fireEvent.click(panel.getByText("Apply"));
  await save(
    content
      .replace("tags:\r\n  - one\r\n  - two\r\n", "")
      .replace("status: #", "status: draft #"),
  );
  fireEvent.change(panel.getByLabelText("title"), {
    target: { value: "Notes" },
  });
  fireEvent.change(source, {
    target: { value: source.value.replace("Trip", "Plans") },
  });
  fireEvent.click(panel.getByText("Apply"));
  expect(panel.getByRole("alert").textContent).toContain("changed in Source");
  expect(source.value).toContain("'Plans'");
});

async function openOverview(path: string) {
  const tree = within(screen.getByLabelText("Locations"));
  const root = await tree.findByTitle(path);
  await act(async () => fireEvent.click(root));
  return within(screen.getByLabelText("Location overview"));
}

async function openTrust(path: string) {
  const home = await openOverview(path);
  fireEvent.click(await home.findByText("Trust Git…"));
}

async function openGitTools(name: string) {
  await waitFor(() =>
    expect(screen.queryByText("Trust repository")).toBeNull(),
  );
  fireEvent.click(screen.getByLabelText(`Location settings for ${name}`));
  fireEvent.click(
    await within(screen.getByRole("dialog", { name })).findByText("Git tools…"),
  );
}

test("desktop backdrop clicks dismiss dialogs but respect padding and cancellation", async () => {
  const root = { id: "film", path: "/Film" };
  localStorage.setItem(
    "workspace",
    JSON.stringify({ locations: [root], sidebar: true }),
  );
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "incoming_files") return [];
    if (cmd === "git_repositories") return [[root.id, false]];
    if (cmd === "folder_files") return { entries: [] };
  });
  render(<App />);
  fireEvent.click(await screen.findByLabelText("Location settings for Film"));
  const settings = screen.getByRole("dialog", { name: "Film" });
  settings.getBoundingClientRect = () => new DOMRect(100, 100, 400, 300);
  fireEvent.click(settings, { clientX: 102, clientY: 102 });
  expect(screen.getByRole("dialog")).toBe(settings);
  settings.addEventListener("cancel", (event) => event.preventDefault(), {
    once: true,
  });
  fireEvent.click(settings, { clientX: 50, clientY: 150 });
  expect(screen.getByRole("dialog")).toBe(settings);
  fireEvent.click(settings, { clientX: 50, clientY: 150 });
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("Git history is opt-in, compares versions, filters the tree and restores only a draft", async () => {
  const root = { id: "film", path: "/Film" },
    path = "Scene.md";
  const before = "# Initial\r\n",
    after = "# Revised\r\n";
  const commit = {
    hash: "1".repeat(40),
    time: "1732323211",
    author: "Jo Park",
    subject: "Revise the opening",
    paths: [path],
    total: 1,
  };
  const project = {
    branch: "main",
    head: commit.hash,
    tip: commit.hash,
    origin: true,
    upstream: "origin/main",
    busy: false,
    supported: true,
    dirty: true,
    merge: "",
    ahead: 0,
    behind: 0,
    incomingFiles: [],
    incoming: [],
    outgoing: [],
    activity: [
      commit,
      {
        ...commit,
        author: "Sam",
        hash: "2".repeat(40),
        subject: "Add other page",
        paths: ["archive/Other.md"],
      },
    ],
    changes: [{ path, code: ".M", document: true, conflict: false }],
  };
  const tree = teamTree(
    {
      id: root.id,
      project: { ...project, incoming: [commit] },
      profiles: {},
      only: true,
    },
    path,
  );
  expect(tree.counts.get("")).toBe(1);
  localStorage.setItem(
    "workspace",
    JSON.stringify({ locations: [root], sidebar: true }),
  );
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    const { action, read } =
      (args as {
        action?: { kind: string; request?: { kind: string } };
        read?: boolean;
      }) ?? {};
    if (cmd === "incoming_files") return [{ root, path }];
    if (cmd === "folder_files")
      return read
        ? { content: "# Today\r\n", version: "v1" }
        : {
            entries: [
              { path, directory: false },
              { path: "Other.md", directory: false },
            ],
          };
    if (cmd === "git_repositories" || cmd === "set_git_trust")
      return gitTrust(cmd, args, root.id);
    if (cmd === "share_draft") return;
    if (cmd === "save_destination") return null;
    if (cmd === "file_git")
      return { canCommit: true, status: " M", previous: after };
    if (cmd === "save_folder_file") return { version: "v2" };
    if (cmd === "project_git") {
      if (action?.kind === "overview") return project;
      if (action?.kind === "history") return [commit];
      if (action?.kind === "snapshot") return { before, after };
      const user = { id: 583231, login: "octocat" };
      if (action?.request?.kind === "profiles") return { [commit.hash]: user };
      if (action?.request?.kind === "list")
        return {
          repo: "team/film",
          base: "main",
          pulls: [
            {
              number: 1,
              title: "Draft",
              user,
              head: { ref: "draft" },
              base: { ref: "main" },
            },
          ],
        };
    }
    throw Error(cmd);
  });
  render(<App />);
  await screen.findByRole("heading", { name: "Today" });
  expect(screen.queryByRole("dialog")).toBeNull();
  await openTrust(root.path);
  await screen.findByText("Do you trust this repository?");
  expect(invoke).not.toHaveBeenCalledWith("project_git", expect.anything());
  fireEvent.click(screen.getByText("Trust repository"));
  const home = within(screen.getByLabelText("Location overview"));
  const actions = within(home.getByRole("group", { name: "Location actions" }));
  await actions.findByText("Publish changes…");
  expect(actions.getByText("main")).toBeTruthy();
  const changes = within(home.getByRole("region", { name: "Changes" }));
  expect(changes.queryByText("Publish changes…")).toBeNull();
  expect(changes.queryByText(commit.hash.slice(0, 7))).toBeNull();
  fireEvent.click(await changes.findByText(commit.subject));
  fireEvent.click(home.getByText(path, { selector: ".md-version-path" }));
  const detail = within(await screen.findByRole("dialog", { name: "Activity" }));
  await detail.findByText("Open as new draft");
  fireEvent.click(detail.getByLabelText("Close version history"));
  fireEvent.click(within(home.getByLabelText("Continue working")).getByText("Scene"));
  await screen.findByRole("heading", { name: "Today" });
  fireEvent.click(screen.getByLabelText("Expand Film"));
  await openGitTools("Film");
  const panel = within(
    await screen.findByRole("complementary", { name: "Changes" }),
  );
  await panel.findByText("Commit locally only");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(panel.getByText("Authors").closest("details")?.open).toBe(false);
  expect(screen.getByLabelText("Version comparison").textContent).toContain(
    "Today",
  );
  fireEvent.click(panel.getByText("More tools"));
  fireEvent.click(panel.getByText("Version history"));
  const dialog = within(
    await screen.findByRole("dialog", { name: "Version history" }),
  );
  fireEvent.click(await dialog.findByText("Revise the opening"));
  await dialog.findByText("Restore as draft");
  const diff = dialog.getByLabelText("Version comparison");
  expect(diff.querySelector("del")?.textContent).toBe("Initial");
  expect(diff.querySelector("ins")?.textContent).toBe("Revised");
  fireEvent.click(dialog.getByText("Preview"));
  await dialog.findByRole("heading", { name: "Revised" });
  fireEvent.click(dialog.getByText("Compare with draft"));
  expect(dialog.getByLabelText("Version comparison").textContent).toContain(
    "Today",
  );
  fireEvent.click(dialog.getByText("Restore as draft"));
  await screen.findByText("Unsaved");
  expect(invoke).not.toHaveBeenCalledWith(
    "save_folder_file",
    expect.anything(),
  );
  const sidebar = within(screen.getByLabelText("Locations"));
  expect(await sidebar.findByAltText("octocat")).toBeTruthy();
  fireEvent.click(sidebar.getByLabelText("Changed files only"));
  expect(sidebar.queryByText("Other.md")).toBeNull();
  fireEvent.click(screen.getByText("Save"));
  await screen.findByText("Saved locally");
  expect(invoke).toHaveBeenCalledWith("save_folder_file", {
    id: "film",
    path,
    content: after,
    version: "v1",
  });
  await openGitTools("Film");
  fireEvent.click(await screen.findByText("More tools"));
  fireEvent.click(screen.getByRole("button", { name: "Activity" }));
  await screen.findByText("Revise the opening");
  const filter = screen.getByRole("searchbox", { name: "Filter activity" });
  fireEvent.change(filter, { target: { value: "no match" } });
  expect(screen.getByText("No matching commits")).toBeTruthy();
  fireEvent.change(filter, { target: { value: "ARCHIVE/" } });
  expect(screen.queryByText("Revise the opening")).toBeNull();
  fireEvent.keyDown(filter, { key: "Enter" });
  const row = screen.getByText("Add other page").closest("button")!;
  expect(row.getAttribute("aria-expanded")).toBe("true");
  fireEvent.keyDown(row, { key: "ArrowDown" });
  expect(document.activeElement).toBe(screen.getByText("archive/Other.md"));
  fireEvent.change(filter, { target: { value: "" } });
  fireEvent.click(screen.getByText("More tools"));
  fireEvent.click(
    within(document.getElementById("md-activity-tools")!).getByText("GitHub"),
  );
  expect(invoke).not.toHaveBeenCalledWith(
    "project_git",
    expect.objectContaining({
      action: { kind: "github", request: { kind: "list" } },
    }),
  );
  fireEvent.click(screen.getByText("Load pull requests"));
  await screen.findByText("team/film");
  const photo = await sidebar.findByAltText("octocat");
  expect(photo.getAttribute("src")).toBe(
    "https://avatars.githubusercontent.com/u/583231?s=48",
  );
  expect(screen.getAllByAltText("octocat")).toHaveLength(2);
  expect(invoke).toHaveBeenCalledWith("project_git", {
    id: root.id,
    action: {
      kind: "github",
      request: { kind: "profiles", head: project.tip },
    },
  });
  fireEvent.error(photo);
  expect(sidebar.getByText("JP")).toBeTruthy();
  fireEvent.click(screen.getByText("More tools"));
  fireEvent.click(screen.getByRole("button", { name: "Activity" }));
  expect(screen.getByAltText("octocat")).toBeTruthy();
  fireEvent.click(screen.getByText("More tools"));
  fireEvent.click(screen.getByText("Hide GitHub photos"));
  expect(screen.queryByAltText("octocat")).toBeNull();
  fireEvent.click(screen.getByText("Show GitHub photos"));
  await sidebar.findByAltText("octocat");
  fireEvent.click(screen.getByText("Add other page"));
  fireEvent.click(screen.getByText("archive/Other.md"));
  fireEvent.click(await screen.findByText("Open as new draft"));
  await screen.findByText("Unsaved");
  await act(async () => menu({ payload: "save" }));
  expect(invoke).toHaveBeenCalledWith("save_destination", {
    name: "Revised.md",
    location: root.id,
    beside: "archive/Other.md",
  });
});

test("page navigation skips photos for a solo author and automatically shows them when another author joins", async () => {
  const root = { id: "/Blog", path: "/Blog" };
  const pages = ["Article.md", "Other.md", "Third.md", "Fourth.md"];
  const tip = "a".repeat(40);
  let shared = false;
  let lookups = 0;
  localStorage.setItem(
    "workspace",
    JSON.stringify({ locations: [root], sidebar: false, docs: true }),
  );
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_files") return [{ root, path: pages[0] }];
    if (cmd === "git_repositories" || cmd === "set_git_trust")
      return gitTrust(cmd, args, root.id);
    if (cmd === "share_draft") return;
    if (cmd === "folder_files")
      return (args as { read: boolean }).read
        ? { content: "# Article", version: "v1" }
        : { entries: pages.map((path) => ({ path, directory: false })) };
    if (cmd === "project_git") {
      const { action } = args as {
        action: { kind: string; request?: { kind: string } };
      };
      if (action.kind === "overview")
        return {
          origin: true,
          branch: "main",
          tip,
          head: tip,
          supported: true,
          changes: [{ path: pages[0], code: ".M", document: true }],
          incoming: shared
            ? [{ hash: "b".repeat(40), author: "Sam", paths: [pages[1]] }]
            : [],
          outgoing: [
            { hash: "c".repeat(40), author: "jo park", paths: [pages[2]] },
          ],
          activity: [
            { hash: tip, author: "Jo Park", paths: [pages[0]] },
            { hash: "c".repeat(40), author: "jo park", paths: [pages[2]] },
            { hash: "d".repeat(40), author: "updates[bot]", paths: [] },
          ],
        };
      if (action.request?.kind === "profiles") {
        lookups++;
        return { [tip]: { login: "jo", id: 123 } };
      }
    }
    throw Error(cmd);
  });
  trusted.add(root.id);
  render(<App />);
  const label = "Show GitHub author photos";
  expect(screen.queryByLabelText(label)).toBeNull();
  const pagesNav = within(await screen.findByLabelText("Documentation"));
  await screen.findByTitle("See what will be shared before publishing");
  expect(pagesNav.queryByText("JP")).toBeNull();
  expect(pagesNav.getByTitle("Not yet published")).toBeTruthy();
  expect(lookups).toBe(0);
  shared = true;
  fireEvent.focus(window);
  expect((await pagesNav.findByAltText("jo")).closest("button")?.title).toBe(
    "/Blog/Article.md",
  );
  expect(pagesNav.getByText("S")).toBeTruthy();
  fireEvent.click(screen.getByLabelText("Show locations"));
  fireEvent.click(await screen.findByLabelText("Location settings for Blog"));
  expect(screen.queryByLabelText(label)).toBeNull();
  expect(lookups).toBe(1);
});

test("location Git trust survives reopening a document until explicitly revoked", async () => {
  const root = { id: "film", path: "/Projects/Film" };
  let reopen = false;
  localStorage.setItem(
    "workspace",
    JSON.stringify({
      locations: [root, { id: "plain", path: "/Other" }],
      sidebar: true,
    }),
  );
  const project = {
    branch: "main",
    head: "local",
    origin: false,
    changes: [],
    incoming: [],
    outgoing: [],
    activity: [],
    incomingFiles: [],
  };
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_files")
      return reopen ? [{ root, path: "scene.md" }] : [];
    if (cmd === "share_draft") return;
    if (cmd === "folder_files")
      return (args as { read: boolean }).read
        ? { content: "# Scene", version: "1" }
        : { entries: [] };
    if (cmd === "git_repositories" || cmd === "set_git_trust")
      return gitTrust(cmd, args, root.id);
    if (cmd === "project_git") {
      const { action } = args as { action: { kind: string } };
      if (action.kind === "overview") return { ...project };
    }
    throw Error(cmd);
  });
  const first = render(<App />);
  const folder = await screen.findByTitle(root.path);
  fireEvent.mouseOver(folder);
  expect((await screen.findByRole("tooltip")).textContent).toContain(root.path);
  expect(invoke).not.toHaveBeenCalledWith("project_git", expect.anything());
  expect(screen.queryByLabelText(/Git for Other|Activity for Film/)).toBeNull();
  expect(screen.queryByText("Trust Git…")).toBeNull();
  await openTrust(root.path);
  const prompt = within(
    screen.getByRole("dialog", { name: "Do you trust this repository?" }),
  );
  expect(prompt.getByRole("paragraph").textContent).toContain(root.path);
  expect(
    prompt.getByRole("checkbox", { name: "Keep documents up to date" }),
  ).toBeTruthy();
  fireEvent.click(screen.getByText("Not now"));
  expect(invoke).not.toHaveBeenCalledWith("project_git", expect.anything());
  fireEvent.click(screen.getByText("Trust Git…"));
  fireEvent.click(screen.getByText("Trust repository"));
  await screen.findByTitle(/No origin remote/);
  expect(screen.queryByText("New since last view")).toBeNull();
  expect(screen.queryByText("Publish changes…")).toBeNull();
  expect(screen.queryByLabelText(/Git for Film/)).toBeNull();
  // The status renders before the effect records this visit for the next launch.
  await waitFor(() =>
    expect(
      JSON.parse(localStorage.workspace).locationViews[root.id]?.head,
    ).toBe(project.head),
  );
  first.unmount();
  vi.mocked(invoke).mockClear();
  reopen = true;
  project.head = "next";
  const restored = render(<App />);
  await screen.findByRole("heading", { name: "Scene" });
  const overview = await openOverview(root.path);
  await overview.findByText("New since last view");
  fireEvent.click(overview.getByLabelText("Back to document"));
  await screen.findByRole("heading", { name: "Scene" });
  await openOverview(root.path);
  expect(screen.queryByText("New since last view")).toBeNull();
  expect(invoke).not.toHaveBeenCalledWith("project_git", {
    id: root.id,
    action: { kind: "fetch" },
  });
  expect(screen.queryByText("Trust repository")).toBeNull();
  expect(invoke).not.toHaveBeenCalledWith("set_git_trust", expect.anything());
  vi.mocked(invoke).mockClear();
  fireEvent.click(screen.getByLabelText("Location settings for Film"));
  fireEvent.click(screen.getByText("Stop trusting this repository"));
  await screen.findByText("Trust Git…");
  restored.unmount();
  render(<App />);
  await screen.findByRole("heading", { name: "Scene" });
  expect(screen.queryByText("Trust repository")).toBeNull();
  await openTrust(root.path);
  await screen.findByText("Trust repository");
  expect(invoke).not.toHaveBeenCalledWith("project_git", expect.anything());
});

test("Git guides a draft through save, file commit and confirmed branch push", async () => {
  const root = { id: "/Notes", path: "/Notes" };
  const path = "chapter.md";
  const commit = {
    hash: "new",
    paths: [path],
    subject: "Update chapter.md",
    author: "Writer",
    time: "1",
    total: 1,
  };
  let saved = false,
    rejected = false,
    committed = false,
    failedPush = false,
    pushed = false;
  localStorage.setItem(
    "workspace",
    JSON.stringify({ locations: [root], sidebar: true }),
  );
  vi.mocked(confirm).mockResolvedValue(true);
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_files") return [{ root, path }];
    if (cmd === "git_repositories" || cmd === "set_git_trust")
      return gitTrust(cmd, args, root.id);
    if (cmd === "share_draft") return;
    if (cmd === "folder_files")
      return (args as { read: boolean }).read
        ? { content: "Before", version: "v1" }
        : { entries: [] };
    if (cmd === "save_folder_file") {
      saved = true;
      return { version: "v2" };
    }
    if (cmd === "file_git") {
      return {
        canCommit: saved && !committed,
        status: saved && !committed ? " M" : "",
        previous: "Before",
      };
    }
    if (cmd === "project_git") {
      const { kind } = (args as { action: { kind: string } }).action;
      if (kind === "history") return [];
      if (kind === "commit") {
        if (!rejected) {
          rejected = true;
          throw Error("Hook rejected commit");
        }
        committed = true;
        return "new";
      }
      if (kind === "shareFiles")
        return committed ? [path, "release.yml", "Notes.md"] : ["release.yml"];
      if (kind === "publish") {
        if (!failedPush) {
          failedPush = true;
          throw Error("Offline");
        }
        pushed = true;
        return "Pushed";
      }
      const dirty = saved && !committed;
      const outgoing = pushed
        ? []
        : [
            ...(committed ? [commit] : []),
            {
              ...commit,
              hash: "old",
              paths: ["release.yml"],
              subject: "Earlier work",
            },
          ];
      return {
        branch: "main",
        head: committed ? "new" : "old",
        tip: pushed ? "new" : "remote",
        supported: true,
        origin: true,
        dirty,
        busy: false,
        merge: "",
        changes: dirty
          ? [
              { path, document: true, code: ".M" },
              { path: "Notes.md", document: true, code: "??" },
            ]
          : [],
        incoming: [],
        incomingFiles: [],
        activity: [],
        outgoing,
        ahead: outgoing.length,
        behind: 0,
      };
    }
    throw Error(cmd);
  });
  render(<App />);
  await screen.findByText("Before");
  fireEvent.click(screen.getByText("Source"));
  fireEvent.change(await screen.findByLabelText("Markdown source"), {
    target: { value: "After" },
  });
  await openTrust(root.path);
  fireEvent.click(screen.getByText("Trust repository"));
  await screen.findByText("Publish changes…");
  fireEvent.click(screen.getByLabelText("Back to document"));
  await screen.findByDisplayValue("After");
  await openGitTools("Notes");
  fireEvent.click(await screen.findByText("Save file"));
  await screen.findByText("Commit & push changes");
  expect(invoke).toHaveBeenCalledWith("save_folder_file", {
    id: root.id,
    path,
    content: "After",
    version: "v1",
  });
  expect(committed).toBe(false);
  fireEvent.keyDown(window, { key: "Escape" });
  await openGitTools("Notes");
  await screen.findByText("1 earlier commit included");
  await screen.findByText("release.yml");
  expect(
    (screen.getByLabelText("Include Notes.md") as HTMLInputElement).checked,
  ).toBe(false);
  fireEvent.click(screen.getByText("Commit & push changes"));
  await screen.findByText(/Your files were saved.*Hook rejected commit/);
  expect(
    (screen.getByLabelText("Commit message") as HTMLInputElement).value,
  ).toBe(commit.subject);
  fireEvent.click(screen.getByLabelText("Include Notes.md"));
  await screen.findByText("Saved files · 2 selected");
  vi.mocked(confirm).mockResolvedValueOnce(false);
  fireEvent.click(screen.getByText("Commit & push changes"));
  await screen.findByText(/Committed locally/);
  expect(invoke).toHaveBeenCalledWith("project_git", {
    id: root.id,
    action: expect.objectContaining({
      kind: "commit",
      files: [
        { path, version: "v2" },
        { path: "Notes.md", version: "v1" },
      ],
      message: "Update 2 documents",
    }),
  });
  expect(confirm).toHaveBeenCalledWith(
    expect.stringMatching(/2 commits.*origin\/main[\s\S]*release.yml/),
    expect.objectContaining({ okLabel: "Push" }),
  );
  expect(failedPush).toBe(false);
  await screen.findByTitle("See what will be shared before publishing");
  await screen.findByText("release.yml");
  fireEvent.click(screen.getByText("Push changes"));
  await screen.findByText(/Push not confirmed.*Offline/);
  expect(pushed).toBe(false);
  fireEvent.click(screen.getByText("Push changes"));
  await screen.findByText("All changes shared");
  await screen.findByText("Published");
  expect(screen.queryByLabelText(/Git for Notes/)).toBeNull();
  expect(screen.queryByLabelText("Git changes")).toBeNull();
  expect(confirm).toHaveBeenCalledTimes(3);
  expect(screen.queryByText("View outgoing commits")).toBeNull();
});

test("Publish summarizes an unsaved document, checks for updates and waits for one confirmation before saving and sharing", async () => {
  const root = { id: "/Travel", path: "/Travel" };
  const path = "Oslo.md";
  const actions: string[] = [];
  let saved = false,
    committed = false,
    published = false;
  localStorage.setItem(
    "workspace",
    JSON.stringify({ locations: [root], sidebar: true }),
  );
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_files") return [{ root, path }];
    if (cmd === "git_repositories" || cmd === "set_git_trust")
      return gitTrust(cmd, args, root.id);
    if (cmd === "share_draft") return;
    if (cmd === "folder_files")
      return (args as { read: boolean }).read
        ? { content: "# Oslo\n\nMeet at **five**.", version: "v1" }
        : { entries: [] };
    if (cmd === "file_git")
      return { status: "", previous: null, canCommit: false };
    if (cmd === "save_folder_file") {
      saved = true;
      actions.push("save");
      return { version: "v2" };
    }
    if (cmd === "project_git") {
      const { kind } = (args as { action: { kind: string } }).action;
      actions.push(kind);
      if (kind === "fetch") return;
      if (kind === "shareFiles")
        return committed ? [path, "cover.png"] : ["cover.png"];
      if (kind === "commit") {
        committed = true;
        return "new";
      }
      if (kind === "publish") {
        published = true;
        return;
      }
      if (kind === "overview")
        return {
          branch: "main",
          supported: true,
          origin: true,
          head: committed ? "new" : "old",
          tip: published ? "new" : "remote",
          ahead: published ? 0 : committed ? 2 : 1,
          behind: 0,
          changes: [],
          dirty: false,
          activity: [],
          incoming: [],
          incomingFiles: [],
          outgoing: [],
        };
    }
    throw Error(cmd);
  });
  trusted.add(root.id);
  render(<App />);
  await waitFor(() => expect(actions).toEqual(["overview"]));
  const toolbar = within(
    document.querySelector(".md-page header") as HTMLElement,
  );
  expect(toolbar.queryByText("Publish")).toBeNull();
  expect(actions).toEqual(["overview"]);
  fireEvent.click(screen.getByText("Source"));
  const input = await screen.findByLabelText("Markdown source");
  fireEvent.change(input, {
    target: { value: "# Oslo\n\nMeet at **seven**." },
  });
  expect(toolbar.queryByText("Publish")).toBeNull();
  expect(
    toolbar.getByLabelText("Unsaved changes").previousElementSibling?.textContent,
  ).toBe(path);
  const overview = await openOverview(root.path);
  const show = async () => {
    fireEvent.click(await overview.findByText("Publish changes…"));
    const dialog = within(
      await screen.findByRole("dialog", { name: "Publish Oslo.md?" }),
    );
    expect(dialog.getByText("Changes “five” to “seven”")).toBeTruthy();
    expect(dialog.getByText("cover.png")).toBeTruthy();
    expect(dialog.queryByText(/Commit message|More tools/)).toBeNull();
    const diff = dialog.getByLabelText("Change preview");
    expect(diff.querySelector("del")?.textContent).toBe("five");
    expect(diff.querySelector("ins")?.textContent).toBe("seven");
    expect(actions).toContain("fetch");
    expect(saved || committed || published).toBe(false);
    return dialog;
  };
  fireEvent.click((await show()).getByText("Cancel"));
  expect((input as HTMLTextAreaElement).value).toContain("seven");
  fireEvent.click((await show()).getByText("Publish"));
  await screen.findByText("Published to Travel · main");
  await overview.findByTitle(/Checked just now/);
  fireEvent.click(overview.getByLabelText("Back to document"));
  await screen.findByText("Published");
  expect(screen.queryByText("Publish")).toBeNull();
  expect(actions.slice(actions.indexOf("save"))).toEqual([
    "save",
    "commit",
    "overview",
    "shareFiles",
    "publish",
    "overview",
  ]);
  expect(invoke).toHaveBeenCalledWith("project_git", {
    id: root.id,
    action: expect.objectContaining({
      kind: "commit",
      files: [{ path, version: "v2" }],
    }),
  });
  expect(confirm).not.toHaveBeenCalled();
});

test.each(["saved", "unsaved", "unchanged", "excluded", "all", "AM", "MM"])(
  "Publish lists all changed documents with the %s document open and shares only the selection",
  async (state) => {
    const root = { id: "/Travel", path: "/Travel" };
    const path = "cities/Oslo.md";
    const readme = "README.md";
    const other = "cities/Bergen.md";
    const selected: string[] = [];
    const staged = state === "AM" || state === "MM";
    let saved = false,
      published = false;
    localStorage.setItem(
      "workspace",
      JSON.stringify({ locations: [root], sidebar: true }),
    );
    vi.mocked(invoke).mockImplementation(async (cmd, args) => {
      if (cmd === "incoming_files") return [{ root, path }];
      if (cmd === "git_repositories" || cmd === "set_git_trust")
        return gitTrust(cmd, args, root.id);
      if (cmd === "share_draft") return;
      if (cmd === "folder_files") {
        const file = args as { read: boolean; path: string };
        return file.read
          ? {
              content:
                file.path === path
                  ? "five"
                  : file.path === readme
                    ? "north"
                    : "east",
              version: file.path,
            }
          : { entries: [] };
      }
      if (cmd === "save_folder_file") {
        saved = true;
        return { version: "saved" };
      }
      if (cmd === "file_git") {
        const name = (args as { path: string }).path;
        if (name === path && state === "excluded" && saved)
          return { status: "!!", previous: null, canCommit: false };
        if ((name === path && !saved) || selected.includes(name))
          return { status: "", previous: null, canCommit: false };
        if (staged && name === path)
          return {
            status: state,
            previous: state === "AM" ? "" : "five",
            stagedText: state === "AM" ? "five" : undefined,
            indexVersion: "earlier",
            canCommit: true,
          };
        return {
          status: " M",
          previous: name === path ? "five" : "south",
          canCommit: true,
        };
      }
      if (cmd === "project_git") {
        const { kind, files } = (
          args as { action: { kind: string; files: { path: string }[] } }
        ).action;
        if (kind === "fetch") return;
        if (kind === "commit") {
          selected.push(...files.map((file) => file.path));
          return "new";
        }
        if (kind === "shareFiles") return selected;
        if (kind === "publish") {
          published = true;
          return;
        }
        if (kind === "overview")
          return {
            branch: "main",
            supported: true,
            origin: true,
            head: selected.length ? "new" : "old",
            tip: published ? "new" : "old",
            ahead: selected.length && !published ? 1 : 0,
            behind: 0,
            changes: (state === "excluded"
              ? [readme]
              : [readme, other, ...(saved ? [path] : [])]
            )
              .filter((name) => !selected.includes(name))
              .map((name) => ({
                path: name,
                code:
                  name === path && staged
                    ? state
                    : name === other
                      ? "??"
                      : ".M",
                document: true,
              })),
            dirty: true,
            activity: [],
            incoming: [],
            incomingFiles: [],
            outgoing: [],
          };
      }
      throw Error(cmd);
    });
    trusted.add(root.id);
    render(<App />);
    await screen.findByText("five");
    expect(screen.queryByLabelText(/Git for Travel/)).toBeNull();
    fireEvent.click(screen.getByText("Source"));
    const input = await screen.findByLabelText("Markdown source");
    if (state !== "unchanged")
      fireEvent.change(input, { target: { value: "seven" } });
    if (staged || state === "saved" || state === "excluded") {
      await act(async () => menu({ payload: "save" }));
      expect(saved).toBe(true);
    }
    const toolbar = within(
      document.querySelector(".md-page header") as HTMLElement,
    );
    if (state === "unchanged" || state === "excluded") {
      expect(toolbar.queryByText("Publish")).toBeNull();
      const overview = await openOverview(root.path);
      fireEvent.click(await overview.findByText("Publish changes…"));
    } else {
      if (saved) {
        expect(toolbar.queryByLabelText("Unsaved changes")).toBeNull();
        const publish = await toolbar.findByText("Publish");
        expect(publish.parentElement?.firstElementChild).toBe(publish);
        fireEvent.click(publish);
      } else {
        expect(toolbar.getByLabelText("Unsaved changes")).toBeTruthy();
        expect(toolbar.queryByText("Publish")).toBeNull();
        const overview = await openOverview(root.path);
        fireEvent.click(await overview.findByText("Publish changes…"));
      }
    }
    if (state === "excluded") {
      const dialog = within(
        await screen.findByRole("dialog", { name: "Publish saved changes?" }),
      );
      expect(dialog.getByText(/Oslo.md was saved/)).toBeTruthy();
      expect(toolbar.queryByText("Published")).toBeNull();
      expect(
        (dialog.getByLabelText(`Include ${readme}`) as HTMLInputElement)
          .checked,
      ).toBe(false);
      expect((dialog.getByText("Publish") as HTMLButtonElement).disabled).toBe(
        true,
      );
      return;
    }
    const dialog = within(
      await screen.findByRole("dialog", { name: "Publish documents?" }),
    );
    const publish = dialog.getByText("Publish") as HTMLButtonElement;
    if (state !== "unchanged") {
      await dialog.findByText("Changes “five” to “seven”");
      expect(dialog.getAllByRole("checkbox")[0]).toBe(
        dialog.getByLabelText(`Include ${path}`),
      );
      expect(dialog.getByText("1 of 3 selected")).toBeTruthy();
      if (staged)
        expect(
          dialog.getByText(
            /Publishes the (whole new document|entire latest version)/,
          ),
        ).toBeTruthy();
    } else {
      const diff = (await dialog.findByText("north", { selector: "ins" })).parentElement!;
      expect(diff.querySelector("del")?.textContent).toBe("south");
      expect(dialog.getByText("0 of 2 selected")).toBeTruthy();
      expect(publish.disabled).toBe(true);
    }
    fireEvent.click(dialog.getByText("Select all"));
    await dialog.findByText("Changes “south” to “north”");
    expect(dialog.getByText("Changes “south” to “east”")).toBeTruthy();
    expect(dialog.getAllByLabelText("Change preview")).toHaveLength(
      state === "unchanged" ? 2 : 3,
    );
    fireEvent.click(dialog.getByText("Clear selection"));
    await dialog.findByText("north", { selector: "ins" });
    expect(dialog.queryByText("Changes “south” to “north”")).toBeNull();
    expect(publish.disabled).toBe(true);
    fireEvent.click(dialog.getByText("Select all"));
    await dialog.findByText("Clear selection");
    if (state !== "all")
      fireEvent.click(dialog.getByLabelText(`Include ${readme}`));
    if (state === "unsaved")
      fireEvent.click(dialog.getByLabelText(`Include ${path}`));
    fireEvent.click(publish);
    await screen.findByText("Published to Travel · main");
    expect(invoke).toHaveBeenCalledWith("project_git", {
      id: root.id,
      action: expect.objectContaining({
        kind: "commit",
        files: [
          ...(saved
            ? [{ path, version: "saved", ...(staged && { staged: "earlier" }) }]
            : []),
          ...(state === "all" ? [{ path: readme, version: readme }] : []),
          { path: other, version: other },
        ],
      }),
    });
    if (state === "all") expect(saved).toBe(true);
    if (state === "unsaved") {
      expect(invoke).not.toHaveBeenCalledWith(
        "save_folder_file",
        expect.anything(),
      );
      expect((input as HTMLTextAreaElement).value).toBe("seven");
    }
  },
);

test("opted-in updates refresh the open document but leave new drafts alone", async () => {
  const root = { id: "/Travel", path: "/Travel" };
  const path = "Oslo.md";
  localStorage.setItem(
    "workspace",
    JSON.stringify({ locations: [root], sidebar: true }),
  );
  let updates = 0,
    checks = 0;
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_files") return [{ root, path }];
    if (cmd === "git_repositories" || cmd === "set_git_trust")
      return gitTrust(cmd, args, root.id);
    if (cmd === "share_draft") return;
    if (cmd === "folder_files")
      return (args as { read: boolean }).read
        ? { content: `# Version ${updates}`, version: `${updates}` }
        : { entries: [] };
    if (cmd === "file_git")
      return { status: "", previous: null, canCommit: false };
    if (cmd === "project_git") {
      const { kind } = (args as { action: { kind: string } }).action;
      if (kind === "fetch") {
        checks++;
        return;
      }
      if (kind === "fastForward") {
        updates++;
        return;
      }
      if (kind === "overview")
        return {
          branch: "main",
          supported: true,
          origin: true,
          head: `${updates}`,
          tip: `${checks}`,
          ahead: 0,
          behind: checks - updates,
          changes: [
            { path: ".lutin-trash/file.md", code: "??", document: false },
          ],
          dirty: true,
          activity: [],
          incoming: [],
          incomingFiles: [],
          outgoing: [],
        };
    }
    throw Error(cmd);
  });
  render(<App />);
  await screen.findByRole("heading", { name: "Version 0" });
  await openTrust(root.path);
  fireEvent.click(await screen.findByLabelText("Keep documents up to date"));
  expect(checks).toBe(0);
  fireEvent.click(screen.getByText("Trust repository"));
  await screen.findByText("View all");
  fireEvent.click(screen.getByLabelText("Back to document"));
  await screen.findByRole("heading", { name: "Version 1" });
  await screen.findByText("Published");
  fireEvent.click(screen.getByText("Source"));
  const input = await screen.findByLabelText("Markdown source");
  fireEvent.change(input, { target: { value: "My draft" } });
  fireEvent.focus(window);
  await waitFor(() => expect(checks).toBe(2));
  expect(screen.queryByText("Published")).toBeNull();
  expect(checks).toBe(2);
  expect(updates).toBe(1);
  expect((input as HTMLTextAreaElement).value).toBe("My draft");
});

test("a corrected resolution must be reviewed and staged again before finishing", async () => {
  const root = { id: "/Stories", path: "/Stories" };
  const path = "draft.md";
  localStorage.setItem(
    "workspace",
    JSON.stringify({ locations: [root], sidebar: true }),
  );
  let unstaged = true;
  vi.mocked(confirm).mockResolvedValue(true);
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_files") return [{ root, path }];
    if (cmd === "folder_files")
      return (args as { read: boolean }).read
        ? { content: "Correction", version: "v2" }
        : { entries: [] };
    if (cmd === "git_repositories" || cmd === "set_git_trust")
      return gitTrust(cmd, args, root.id);
    if (cmd === "share_draft") return;
    if (cmd === "file_git")
      return {
        canCommit: false,
        status: unstaged ? "MM" : "M ",
        previous: "Old resolution",
        staged: unstaged ? "stage1" : undefined,
      };
    if (cmd === "project_git") {
      const { kind } = (args as { action: { kind: string } }).action;
      if (kind === "history") return [];
      if (kind === "resolve") {
        unstaged = false;
        return "Updated resolution";
      }
      if (kind === "overview")
        return {
          branch: "main",
          head: "mine",
          tip: "theirs",
          origin: true,
          supported: true,
          dirty: true,
          busy: true,
          tree: unstaged ? "first" : "updated",
          merge: "theirs",
          changes: [
            { path, document: true, code: unstaged ? "MM" : "M.", unstaged },
          ],
          incoming: [],
          outgoing: [],
          activity: [],
          incomingFiles: [],
          ahead: 1,
          behind: 1,
        };
    }
    throw Error(cmd);
  });
  render(<App />);
  fireEvent.click(await screen.findByText("Version history…"));
  fireEvent.click(await screen.findByText("Trust repository"));
  await screen.findByText("Saved changes since staging");
  fireEvent.click(screen.getByText("Sync"));
  fireEvent.change(screen.getByLabelText("Merge note"), {
    target: { value: "Combined" },
  });
  expect((screen.getByText("Finish merge") as HTMLButtonElement).disabled).toBe(
    true,
  );
  fireEvent.click(screen.getByText(/Saved after staging · draft.md/));
  fireEvent.click(screen.getByText("Use latest save in merge"));
  await screen.findByText("Updated resolution");
  expect(invoke).toHaveBeenCalledWith("project_git", {
    id: root.id,
    action: expect.objectContaining({
      kind: "resolve",
      path,
      version: "v2",
      staged: "stage1",
    }),
  });
  expect(
    ((await screen.findByLabelText("Merge note")) as HTMLInputElement).value,
  ).toBe("Combined");
  expect((screen.getByText("Finish merge") as HTMLButtonElement).disabled).toBe(
    false,
  );
});

test("opening Git from a folder selects the sole editable document, not hidden trash", async () => {
  const root = { id: "/readme", path: "/readme" };
  const path = "README.md";
  const trash = Array.from({ length: 59 }, (_, i) => ({
    path: `src/content/drafts/.lutin-trash/${i}-draft.md`,
    code: "??",
    document: false,
  }));
  localStorage.setItem(
    "workspace",
    JSON.stringify({ locations: [root], sidebar: true }),
  );
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_files") return [];
    if (cmd === "git_repositories" || cmd === "set_git_trust")
      return gitTrust(cmd, args, root.id);
    if (cmd === "folder_files")
      return (args as { read?: boolean }).read
        ? { version: "v2", content: "New" }
        : { entries: [] };
    if (cmd === "file_git")
      return { status: " M", previous: "Old", canCommit: true };
    if (
      cmd === "project_git" &&
      (args as { action: { kind: string } }).action.kind === "fetch"
    )
      return;
    if (
      cmd === "project_git" &&
      (args as { action: { kind: string } }).action.kind === "overview"
    )
      return {
        branch: "main",
        head: "old",
        tip: "old",
        origin: true,
        supported: true,
        dirty: true,
        changes: [...trash, { path, document: true, code: ".M" }],
        incoming: [],
        outgoing: [],
        activity: [],
        incomingFiles: [],
        ahead: 0,
        behind: 0,
      };
    throw Error(cmd);
  });
  render(<App />);
  await openTrust(root.path);
  fireEvent.click(screen.getByText("Trust repository"));
  fireEvent.click(await screen.findByText("Publish changes…"));
  const summary = within(
    await screen.findByRole("dialog", { name: "Publish README.md?" }),
  );
  expect(summary.getByText("Changes “Old” to “New”")).toBeTruthy();
  expect(summary.queryByText(/trash/)).toBeNull();
  expect(screen.queryByLabelText("Version comparison")).toBeNull();
  fireEvent.click(summary.getByText("Cancel"));
  await openGitTools("readme");
  await screen.findByText("Commit & push changes");
  const panel = within(screen.getByRole("complementary", { name: "Changes" }));
  expect(panel.getAllByRole("checkbox")).toHaveLength(1);
  expect(
    (panel.getByLabelText("Include README.md") as HTMLInputElement).checked,
  ).toBe(true);
  expect(screen.getByText("Publish changes…")).toBeTruthy();
  const other = panel.getByText("59 other changes stay local");
  expect(other.closest("details")?.open).toBe(false);
  fireEvent.click(other);
  expect(panel.getByText(trash[0].path)).toBeTruthy();
  expect(invoke).toHaveBeenCalledWith(
    "file_git",
    expect.objectContaining({ path }),
  );
  expect(
    vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "file_git"),
  ).toHaveLength(2);
});

test("first publication requires a remote check and a complete inventory, and flags local assets", async () => {
  const root = { id: "/Book", path: "/Book" };
  localStorage.setItem(
    "workspace",
    JSON.stringify({ locations: [root], sidebar: true }),
  );
  let published = false;
  let tooLarge = true;
  vi.mocked(confirm).mockResolvedValue(true);
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_files") return [];
    if (cmd === "folder_files") return { entries: [] };
    if (cmd === "git_repositories" || cmd === "set_git_trust")
      return gitTrust(cmd, args, root.id);
    if (cmd === "project_git") {
      const { kind } = (args as { action: { kind: string } }).action;
      if (kind === "fetch") return "Checked origin";
      if (kind === "shareFiles") {
        if (tooLarge) throw Error("Output too large");
        return ["old-notes.txt", "chapter.md"];
      }
      if (kind === "publish") {
        published = true;
        return "Published";
      }
      if (kind === "overview")
        return {
          branch: "draft",
          head: "new",
          tip: published ? "new" : "",
          origin: true,
          supported: true,
          dirty: true,
          busy: false,
          merge: "",
          changes: [{ path: "map.png", code: "??", document: false }],
          incoming: [],
          outgoing: [],
          activity: [],
          incomingFiles: [],
          ahead: 0,
          behind: 0,
        };
    }
    throw Error(cmd);
  });
  render(<App />);
  await openTrust(root.path);
  fireEvent.click(screen.getByText("Trust repository"));
  await openGitTools("Book");
  const check = await screen.findByRole("button", {
    name: "Check for updates",
  });
  expect(screen.queryByText("Publish branch")).toBeNull();
  fireEvent.click(check);
  await screen.findByText(/Can’t verify the files/);
  expect(
    (screen.getByText("Publish branch") as HTMLButtonElement).disabled,
  ).toBe(true);
  tooLarge = false;
  fireEvent.click(screen.getByLabelText("Refresh local changes"));
  await screen.findByText("old-notes.txt");
  expect(screen.getByText(/Files in the entire branch history/)).toBeTruthy();
  expect(screen.getByText("1 other change stays local")).toBeTruthy();
  expect(screen.getByText("map.png").closest("details")?.open).toBe(true);
  expect(screen.queryByLabelText("Include map.png")).toBeNull();
  fireEvent.click(screen.getByText("Publish branch"));
  await screen.findByText("Commits shared · Local edits remain");
  expect(screen.queryByText("All changes shared")).toBeNull();
  expect(confirm).toHaveBeenCalledWith(
    expect.stringContaining("1 uncommitted change stays"),
    expect.objectContaining({ okLabel: "Publish branch" }),
  );
});

test("location sync is opt-in, scoped to the repository and refreshes the open file after pulling", async () => {
  const root = { id: "film", path: "/Film" };
  const other = { id: "other", path: "/Other" };
  const path = "Scene.md";
  localStorage.setItem(
    "workspace",
    JSON.stringify({ locations: [root, other], sidebar: true }),
  );
  let fetched = false,
    pulled = false,
    pushed = false;
  vi.mocked(confirm).mockResolvedValue(true);
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    const { id, action, read } = (args ?? {}) as {
      id: string;
      action: { kind: string };
      read: boolean;
    };
    if (cmd === "incoming_files") return [{ root, path }];
    if (cmd === "folder_files")
      return read
        ? {
            content: pulled ? "# Latest" : "# Draft",
            version: pulled ? "2" : "1",
          }
        : { entries: [{ path, directory: false }] };
    if (cmd === "git_repositories" || cmd === "set_git_trust")
      return gitTrust(cmd, args, root.id, other.id);
    if (cmd === "share_draft") return;
    if (cmd === "file_git")
      return { canCommit: false, status: "", previous: null };
    if (cmd === "project_git") {
      if (action.kind === "history") return [];
      if (action.kind === "shareFiles") return ["Other.md"];
      if (action.kind === "fetch") fetched = true;
      if (action.kind === "fastForward") pulled = true;
      if (action.kind === "publish") pushed = true;
      if (action.kind !== "overview") return "Done";
      const behind = id === root.id && fetched && !pulled;
      return {
        branch: "main",
        head: id === root.id && pulled ? "remote" : "local",
        tip: (id === other.id ? pushed : !fetched) ? "local" : "remote",
        origin: true,
        supported: true,
        merge: "",
        busy: false,
        dirty: false,
        changes: [],
        activity: [],
        incoming: [],
        outgoing: [],
        ahead: id === other.id && !pushed ? 1 : 0,
        behind: behind ? 2 : 0,
        incomingFiles: behind ? [path] : [],
      };
    }
    throw Error(cmd);
  });
  trusted.add(root.id);
  render(<App />);
  await screen.findByRole("heading", { name: "Draft" });
  const sidebar = within(screen.getByLabelText("Locations"));
  expect(sidebar.queryByLabelText(/Git for /)).toBeNull();
  expect(fetched).toBe(false);
  fireEvent.click(await sidebar.findByLabelText("Changed files only"));
  expect(sidebar.getByText("No changed files")).toBeTruthy();
  fireEvent.click(sidebar.getByText("Clear filter"));
  expect(sidebar.queryByText("No changed files")).toBeNull();
  const first = await openOverview(root.path);
  expect(first.queryByText("New since last view")).toBeNull();
  fireEvent.click(first.getByLabelText("Back to document"));
  await screen.findByRole("heading", { name: "Draft" });
  const film = await openOverview(root.path);
  fireEvent.click(await film.findByText("Sync"));
  await screen.findByText("A newer version is available");
  expect(film.getByText("New since last view")).toBeTruthy();
  expect(pulled).toBe(false);
  fireEvent.click(screen.getByText("Cancel"));
  await openTrust(other.path);
  fireEvent.click(await screen.findByText("Trust repository"));
  fireEvent.click(await screen.findByText("Publish changes…"));
  await screen.findByText("Other.md");
  fireEvent.click(within(screen.getByRole("dialog")).getByText("Publish"));
  await screen.findByTitle(/Checked just now/);
  expect(invoke).toHaveBeenCalledWith("project_git", {
    id: other.id,
    action: expect.objectContaining({ kind: "publish" }),
  });
  const toolbar = within(
    document.querySelector(".md-page header") as HTMLElement,
  );
  expect(toolbar.queryByText("Pull changes…")).toBeNull();
  const back = await openOverview(root.path);
  fireEvent.click(await back.findByText("Pull changes…"));
  const dialog = await screen.findByRole("dialog", {
    name: "A newer version is available",
  });
  fireEvent.click(within(dialog).getByText("Get latest"));
  await screen.findByText("Documents updated");
  fireEvent.click(screen.getByLabelText("Back to document"));
  await screen.findByRole("heading", { name: "Latest" });
  expect(invoke).toHaveBeenCalledWith("project_git", {
    id: root.id,
    action: {
      kind: "fastForward",
      expected: { branch: "main", head: "local", tip: "remote", merge: "" },
    },
  });
  expect(confirm).not.toHaveBeenCalled();
});

test("authorship never guesses repeated lines, review suggestions follow right-side line numbers, and conflict choices preserve surrounding bytes", () => {
  expect(selectedLines("one\r\ntwo\r\nthree", "two\nthree")).toEqual({
    start: 2,
    end: 3,
  });
  expect(selectedLines("one and one", "one")).toBeUndefined();
  expect(
    patchLines("@@ -1,2 +4,2 @@\n-a\n+b\n c\n@@ -12 +25 @@\n+z").map(
      (row) => row.line,
    ),
  ).toEqual([0, 0, 4, 5, 0, 25]);
  const apply = vi.fn();
  render(
    <ConflictReview
      text={
        "A\r\n<<<<<<< HEAD\r\n$&\r\n||||||| base\r\nbase\r\n=======\r\ntheirs\r\n>>>>>>> other\r\nB\r\n"
      }
      apply={apply}
    />,
  );
  fireEvent.click(screen.getByText("Keep both"));
  fireEvent.click(screen.getByText("Use as draft"));
  expect(apply).toHaveBeenCalledWith("A\r\n$&\r\ntheirs\r\nB\r\n");
});

test("Ask agent arranges only the chosen open app and restores without changing the draft", async () => {
  const codex = { pid: 24, name: "Codex", bundleId: null, icon: null };
  const other = {
    pid: 39,
    name: "Terminal",
    bundleId: "com.apple.Terminal",
    icon: "data:image/png;base64,abc",
  };
  let allowed = false;
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "incoming_files") return [];
    if (cmd === "agent_apps") return [other, codex];
    if (cmd === "arrange_agent" && !allowed) throw "Enable Accessibility";
    if (cmd === "arrange_agent" || cmd === "restore_windows") return;
    throw Error(cmd);
  });
  render(<App />);
  fireEvent.click(screen.getByText("Source"));
  const source = screen.getByLabelText("Markdown source");
  fireEvent.change(source, { target: { value: "private draft" } });
  expect(invoke).not.toHaveBeenCalledWith("agent_apps");
  fireEvent.click(screen.getByRole("button", { name: "Ask agent" }));
  const dialog = within(screen.getByRole("dialog", { name: "Ask agent" }));
  const apps = within(await dialog.findByRole("radiogroup"));
  expect(
    apps.getByRole("radio", { name: "Codex", checked: true }),
  ).toBeTruthy();
  const preview = dialog.getByRole("img", {
    name: /Beepky on the left, Codex on the right/,
  });
  const tile = apps.getByText("Terminal").closest("label");
  expect(tile?.querySelector("img")?.src).toBe(other.icon);
  fireEvent.click(apps.getByText("Terminal"));
  const right = within(preview).getByText("Terminal").parentElement;
  expect(right?.querySelector("img")?.src).toBe(other.icon);
  expect(invoke).not.toHaveBeenCalledWith("arrange_agent", expect.anything());
  fireEvent.click(dialog.getByLabelText("Remember choice"));
  fireEvent.click(dialog.getByText("Arrange windows"));
  expect((await dialog.findByRole("alert")).textContent).toContain(
    "Accessibility",
  );
  expect(invoke).toHaveBeenLastCalledWith("arrange_agent", {
    pid: other.pid,
    name: other.name,
  });
  expect(JSON.parse(localStorage.workspace).rememberedAgent).toBeNull();
  allowed = true;
  fireEvent.click(dialog.getByText("Arrange windows"));
  fireEvent.click(await screen.findByLabelText("Restore windows"));
  await screen.findByRole("button", { name: "Ask agent" });
  expect(invoke).toHaveBeenCalledWith("restore_windows");
  expect(screen.getByDisplayValue("private draft")).toBe(source);
  expect(invoke).not.toHaveBeenCalledWith("share_draft", expect.anything());
  expect(JSON.parse(localStorage.workspace).rememberedAgent).toEqual({
    name: other.name,
    bundleId: other.bundleId,
  });
});

test("Ask agent uses the remembered app, falls back to the picker and can forget it", async () => {
  const rememberedAgent = { name: "Terminal", bundleId: "com.apple.Terminal" };
  localStorage.setItem("workspace", JSON.stringify({ rememberedAgent }));
  let available = true;
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "incoming_files") return [];
    if (cmd === "arrange_agent" && !available) throw "Open Terminal";
    if (cmd === "arrange_agent" || cmd === "restore_windows") return;
    if (cmd === "agent_apps") {
      const apps = [{ name: "Codex", bundleId: "com.openai.codex", pid: 1 }];
      if (available) apps.push({ ...rememberedAgent, pid: 2 });
      return apps;
    }
    throw Error(cmd);
  });
  render(<App />);
  fireEvent.click(screen.getByRole("button", { name: "Ask agent" }));
  fireEvent.click(await screen.findByLabelText("Restore windows"));
  expect(invoke).toHaveBeenCalledWith("arrange_agent", rememberedAgent);
  expect(invoke).not.toHaveBeenCalledWith("agent_apps");

  available = false;
  fireEvent.click(await screen.findByRole("button", { name: "Ask agent" }));
  await screen.findByRole("radio", { name: "Codex" });
  expect(screen.getByRole("alert").textContent).toBe("Open Terminal");
  expect(invoke).toHaveBeenLastCalledWith("agent_apps");
  fireEvent.click(screen.getByText("Cancel"));

  available = true;
  expect(screen.queryByLabelText("Choose another agent")).toBeNull();
  fireEvent.click(screen.getByLabelText("Settings"));
  const settings = within(screen.getByRole("dialog", { name: "Settings" }));
  fireEvent.click(settings.getByRole("button", { name: "Ask agent" }));
  fireEvent.click(settings.getByText("Change chat app…"));
  await screen.findByRole("radio", { name: "Terminal", checked: true });
  fireEvent.click(screen.getByRole("radio", { name: "Codex" }));
  fireEvent.click(screen.getByText("Save choice"));
  expect(JSON.parse(localStorage.workspace).rememberedAgent).toEqual({
    name: "Codex",
    bundleId: "com.openai.codex",
  });
  fireEvent.click(screen.getByText("Change chat app…"));
  await screen.findByRole("radio", { name: "Codex", checked: true });
  fireEvent.click(screen.getByRole("button", { name: "Ask every time" }));
  expect(JSON.parse(localStorage.workspace).rememberedAgent).toBeNull();
  expect(
    vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "arrange_agent"),
  ).toHaveLength(2);
});

test("MCP setup installs one connection for all folders, keeping Untitled private", async () => {
  let sessions = ["Pi", "Other client"];
  const roots = [
    { id: "/one/Notes", path: "/one/Notes" },
    { id: "/two/Notes", path: "/two/Notes" },
  ];
  localStorage.setItem(
    "workspace",
    JSON.stringify({ locations: roots, sidebar: true }),
  );
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_files") return [];
    if (cmd === "folder_files") return { entries: [] };
    if (cmd === "connected_mcp_apps") return sessions;
    if (cmd === "mcp_config")
      return {
        command: "/My Editor",
        sockets: { "/one/Notes": "first", "/two/Notes": "second" },
        args: ["--mcp"],
        pi: "/ignored",
      };
    if (cmd === "install_mcp") {
      const client = (args as { client: string }).client;
      if (client === "Custom") return null;
      if (client === "Codex") throw Error("Check config.toml");
      return client === "Pi";
    }
    throw Error(cmd);
  });
  render(<App />);
  const menu = within(screen.getByLabelText("File actions menu"));
  fireEvent.click(screen.getByLabelText("MCP hotspot"));
  const setup = within(screen.getByRole("dialog", { name: "MCP hotspot" }));
  const connected = within(setup.getByRole("region", { name: "Connected apps" }));
  const available = within(setup.getByRole("region", { name: "Available apps" }));
  await connected.findByText("Other client");
  expect(connected.getByRole("button", { name: "Pi" })).toBeTruthy();
  expect(available.queryByText("Pi")).toBeNull();
  expect(available.getByRole("button", { name: "Codex" })).toBeTruthy();
  expect(setup.queryByText(/^Install in /)).toBeNull();
  expect(setup.getByText(/all connected folders/)).toBeTruthy();
  expect(setup.queryByText("Location")).toBeNull();
  expect(setup.queryByRole("checkbox")).toBeNull();
  fireEvent.click(setup.getByText("Codex"));
  expect(setup.getByRole("checkbox", { checked: true })).toBeTruthy();
  expect(invoke).not.toHaveBeenCalledWith("install_mcp", expect.anything());
  fireEvent.click(setup.getByText("Install in Codex"));
  expect((await setup.findByRole("alert")).textContent).toContain(
    "config.toml",
  );
  fireEvent.click(setup.getByText("Claude Code"));
  expect(setup.queryByRole("alert")).toBeNull();
  fireEvent.click(setup.getByLabelText("Install Beepky agent skill"));
  fireEvent.click(setup.getByText("Install in Claude Code"));
  await setup.findByRole("status");
  expect(invoke).toHaveBeenCalledWith("install_mcp", {
    client: "Claude Code",
    skill: false,
  });
  fireEvent.click(setup.getByText("Pi"));
  fireEvent.click(setup.getByLabelText("Install Beepky agent skill"));
  fireEvent.click(setup.getByText("Install in Pi"));
  expect((await setup.findByRole("status")).textContent).toContain(
    "Run /reload",
  );
  expect(invoke).toHaveBeenCalledWith("install_mcp", {
    client: "Pi",
    skill: true,
  });
  fireEvent.click(setup.getByText("Manual setup and live streaming"));
  const streaming =
    await setup.findByLabelText<HTMLTextAreaElement>("Pi streaming command");
  choose("Live preview folder", "/two/Notes");
  expect(streaming.value).toContain("--editor-location 'second'");
  fireEvent.click(setup.getByText("Custom"));
  expect(setup.queryByRole("checkbox")).toBeNull();
  const configuration =
    await setup.findByLabelText<HTMLTextAreaElement>("MCP configuration");
  expect(JSON.parse(configuration.value)).toEqual({
    mcpServers: {
      beepky: {
        command: "/My Editor",
        args: ["--mcp"],
      },
    },
  });
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  choose("Configuration format", "Command");
  fireEvent.click(setup.getByText("Copy Command"));
  await setup.findByText("Copied");
  expect(writeText).toHaveBeenCalledWith("/My Editor");
  choose("Configuration format", "Arguments");
  expect(JSON.parse(configuration.value)).toEqual(["--mcp"]);
  choose("Configuration format", "TOML");
  expect(configuration.value).toContain("[mcp_servers.beepky]");
  fireEvent.click(setup.getByText("Install in config file…"));
  await setup.findByText("Install in config file…");
  expect(setup.queryByRole("status")).toBeNull();
  expect(invoke).toHaveBeenCalledWith("install_mcp", {
    client: "Custom",
    skill: false,
  });
  fireEvent.click(setup.getByLabelText("Close MCP setup"));
  sessions = [];
  fireEvent.click(menu.getByText("Install MCP…"));
  await screen.findByText("No apps connected");
  expect(within(screen.getByLabelText("Available apps")).getByText("Pi")).toBeTruthy();
  fireEvent.click(screen.getByLabelText("Close MCP setup"));
  fireEvent.click(screen.getAllByLabelText("Location settings for Notes")[0]);
  fireEvent.click(within(screen.getByRole("dialog")).getByText("Install MCP…"));
  fireEvent.click(screen.getByText("Claude Desktop"));
  fireEvent.click(screen.getByText("Install in Claude Desktop"));
  await screen.findByText("Already installed. Quit and reopen Claude Desktop.");
  expect(invoke).toHaveBeenCalledWith("install_mcp", {
    client: "Claude Desktop",
    skill: false,
  });
  expect(invoke).not.toHaveBeenCalledWith("share_draft", expect.anything());
});

test("MCP streams in the open document without overwriting the draft or saving", async () => {
  const root = { id: "film", path: "/Film" };
  const path = "scene.md";
  localStorage.setItem("workspace", JSON.stringify({ locations: [{ ...root, autosave: true }] }));
  let receive!: (request: import("./SharedDraft").DraftRequest) => void;
  let reply!: {
    revision: string;
    content: string;
    error?: string;
    pendingReview?: boolean;
  };
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_files") return [{ root, path }];
    if (cmd === "folder_files")
      return (args as { read: boolean }).read
        ? { content: "# Ferry\r\n\r\nGo Go", version: "disk-1" }
        : { entries: [] };
    if (cmd === "share_draft") {
      receive = (args as { channel: { onmessage: typeof receive } }).channel
        .onmessage;
      return;
    }
    if (cmd === "draft_reply") {
      reply = (args as { data: typeof reply }).data;
      return;
    }
    if (cmd === "stop_sharing") return;
    if (cmd === "save_folder_file") return { version: "disk-2" };
    throw Error(cmd);
  });
  render(<App />);
  await screen.findByRole("heading", { name: "Ferry" });
  await waitFor(() => expect(receive).toBeTypeOf("function"));
  const call = (name: string, args = {}, preview?: string) => {
    act(() => receive({ token: "request", name, args, preview }));
    return reply;
  };
  expect(screen.queryByText("Share draft with MCP…")).toBeNull();
  expect(invoke).toHaveBeenCalledWith(
    "share_draft",
    expect.objectContaining({ id: root.id, path }),
  );
  const stale = call("current_document");
  fireEvent.click(screen.getByText("Source"));
  const field = screen.getByLabelText("Markdown source") as HTMLTextAreaElement;
  fireEvent.change(field, { target: { value: "# Ferry\n\nGo Go!" } });
  expect(
    call("write_document", { revision: stale.revision, content: "lost" }).error,
  ).toContain("Draft changed");
  const initial = call("current_document");
  expect(
    call("create_document", {
      revision: initial.revision,
      name: "other.md",
      content: "new",
    }).error,
  ).toContain("Save the open file");
  call(
    "write_document",
    { revision: initial.revision, content: "partial" },
    "stopped",
  );
  expect(screen.queryByText("Accept")).toBeNull();
  expect(field.readOnly).toBe(true);
  await waitFor(() =>
    expect(field.closest(".md-body")?.querySelector("ins")?.textContent).toBe(
      "partial",
    ),
  );
  fireEvent.click(screen.getByText("Stop preview"));
  expect(screen.getByLabelText("Markdown source")).toBe(field);
  expect(field.readOnly).toBe(false);
  expect(field.value).toBe("# Ferry\n\nGo Go!");
  expect(
    call("write_document", {
      revision: initial.revision,
      content: "late final",
    }).error,
  ).toContain("Draft changed");
  fireEvent.click(screen.getByTitle("Return to editor"));
  const rendered = screen.getByLabelText("Document text") as HTMLElement & {
    editor: import("@beepky/ui/rich-editor").RichEditorInstance;
  };
  const panel = rendered.closest<HTMLElement>(".md-prose")!;
  panel.scrollTop = 73;
  const { editor } = rendered;
  act(() => {
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    editor.commands.insertContent("?");
  });
  const draft = editor.state;
  const { revision, content } = call("current_document");
  expect(content).toBe("# Ferry\r\n\r\nGo Go!?");
  expect(
    call("edit_document", { revision, old_text: "Go", new_text: "Wait" }).error,
  ).toContain("exactly once");
  expect(
    call("append_document", { revision, content: "a".repeat(512 * 1024) })
      .error,
  ).toContain("512 KiB");
  const edit = call("edit_document", {
    revision,
    old_text: "Go Go!?",
    new_text: "Wait",
  });
  expect(screen.getByLabelText("Document text")).toBe(rendered);
  expect(document.querySelectorAll(".md-body")).toHaveLength(1);
  expect(rendered.querySelector(".md-proposed")?.textContent).toBe("Wait");
  expect(rendered.getAttribute("contenteditable")).toBe("false");
  expect(rendered.querySelector("h1")?.textContent).toBe("Ferry");
  const controls = screen.getByRole("complementary", { name: "Assistant edits" });
  expect(controls.matches(".md-workspace > .md-island")).toBe(true);
  expect(within(controls).getByText("1 edit to review")).toBeTruthy();
  expect(within(controls).getByText("Accept")).toBeTruthy();
  expect(rendered.querySelector("del")?.textContent).toBe("Go Go!?");
  expect(editor.getText()).toBe("Ferry\n\nWait");
  const scroll = vi.mocked(HTMLElement.prototype.scrollIntoView);
  expect(scroll.mock.instances).toContain(
    rendered.querySelector(".md-change-end"),
  );
  fireEvent.click(within(controls).getByText("Changes"));
  expect(
    screen.getByLabelText("Assistant proposal").querySelector("pre del")
      ?.textContent,
  ).toBe("Go Go!?");
  fireEvent.click(screen.getByText("Preview"));
  expect(
    call("append_document", { revision, content: "stale" }).error,
  ).toContain("Draft changed");
  const partial = (text: string) =>
    call("append_document", { revision: edit.revision, content: text }, "pi");
  partial(" f");
  expect(within(controls).getByText("Assistant is writing…")).toBeTruthy();
  expect(within(controls).getByText("Stop preview")).toBeTruthy();
  expect(rendered.closest('[data-proposal="streaming"]')).toBeTruthy();
  act(() => {
    editor.commands.insertContent("blocked");
  });
  await waitFor(() => expect(editor.getText()).toBe("Ferry\n\nWait f"));
  partial(" for **🌊**");
  call("cancel_preview", {}, "unrelated");
  await waitFor(() =>
    expect(rendered.querySelector("strong")?.textContent).toBe("🌊"),
  );
  expect(rendered.querySelector(".md-change-end")).toBeTruthy();
  expect(screen.queryByText("Accept")).toBeNull();
  expect(call("current_document")).toMatchObject({
    revision: edit.revision,
    content: "# Ferry\r\n\r\nWait",
  });
  call("cancel_preview", {}, "pi");
  expect(editor.getText()).toBe("Ferry\n\nWait");
  expect(rendered.closest('[data-proposal="streaming"]')).toBeNull();
  expect(screen.getByText("1 edit to review")).toBeTruthy();
  partial(" fo");
  const chunk = call("append_document", {
    revision: edit.revision,
    content: " for",
  });
  expect(partial(" late").error).toContain("Draft changed");
  expect(screen.getByText("2 edits to review")).toBeTruthy();
  call("append_document", { revision: chunk.revision, content: " **me**." });
  expect(call("current_document")).toMatchObject({
    pendingReview: true,
    content: "# Ferry\r\n\r\nWait for **me**.",
  });
  expect(rendered.querySelector("strong")?.textContent).toBe("me");
  await act(async () => menu({ payload: "save" }));
  expect(invoke).not.toHaveBeenCalledWith(
    "save_folder_file",
    expect.anything(),
  );
  fireEvent.click(within(controls).getByText("Discard"));
  expect(controls.isConnected).toBe(false);
  expect(rendered.querySelector("del")).toBeNull();
  expect(screen.getByLabelText("Document text")).toBe(rendered);
  expect(rendered.getAttribute("contenteditable")).toBe("true");
  expect(editor.state.doc).toBe(draft.doc);
  expect(editor.state.selection.eq(draft.selection)).toBe(true);
  expect(panel.scrollTop).toBe(73);
  expect(invoke).not.toHaveBeenCalledWith("stop_sharing", expect.anything());
  expect(call("current_document").content).toBe(content);
  act(() => {
    editor.commands.undo();
  });
  const current = call("current_document");
  expect(current.pendingReview).toBe(false);
  expect(current.content).toBe("# Ferry\r\n\r\nGo Go!");
  call("write_document", {
    revision: current.revision,
    content: "# Final\r\n",
  });
  fireEvent.click(screen.getByText("Accept"));
  await screen.findByRole("heading", { name: "Final" });
  expect(call("current_document")).toMatchObject({
    content: "# Final\r\n",
    pendingReview: false,
  });
  vi.useFakeTimers();
  try {
    fireEvent.click(screen.getByText("Source"));
    const source = screen.getByLabelText("Markdown source");
    fireEvent.change(source, { target: { value: "# Edited after acceptance\n" } });
    await act(async () => { vi.advanceTimersByTime(1000); });
    fireEvent.change(source, { target: { value: "# Final\n" } });
  } finally {
    vi.useRealTimers();
  }
  expect(invoke).not.toHaveBeenCalledWith(
    "save_folder_file",
    expect.anything(),
  );
  fireEvent.click(screen.getByText("Save"));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("save_folder_file", {
      id: root.id,
      path,
      version: "disk-1",
      content: "# Final\r\n",
    }),
  );
  expect(localStorage.getItem("workspace")).not.toContain("Final");
});

test("MCP reveals two whole symbols per step across snapshots and cancels queued frames", () => {
  const props = { name: "Trip.md", value: "Start old end", onChange: vi.fn() };
  const { rerender } = render(<DocumentEditor {...props} />);
  const surface = screen.getByLabelText("Document text");
  const frames = new Map<number, FrameRequestCallback>();
  let id = 0;
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    frames.set(++id, cb);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  function tick(time: number) {
    const pending = [...frames.values()];
    frames.clear();
    act(() => pending.forEach((frame) => frame(time)));
    return surface.querySelector("strong")?.textContent;
  }
  function stream(text: string) {
    const review = {
      proposal: `Start **${text}** end`,
      changes: 0,
      discard: vi.fn(),
    };
    rerender(<DocumentEditor {...props} review={review} />);
  }
  stream("a👩🏽‍💻bcd");
  expect(tick(0)).toBe("a👩🏽‍💻");
  const firstPair = surface.querySelector("[data-reveal]");
  expect(firstPair?.textContent).toBe("a👩🏽‍💻");
  expect(surface.textContent).toMatch(/ end$/);
  stream("a👩🏽‍💻bcdefgh");
  expect(tick(8)).toBe("a👩🏽‍💻");
  expect(tick(17)).toBe("a👩🏽‍💻bc");
  expect(tick(34)).toBe("a👩🏽‍💻bcde");
  expect(surface.querySelector("[data-reveal]")).toBe(firstPair);
  expect(
    Array.from(surface.querySelectorAll("[data-reveal]"), (el) => el.textContent),
  ).toEqual(["a👩🏽‍💻", "bc", "de"]);
  rerender(<DocumentEditor {...props} />);
  expect(tick(51)).toBeUndefined();
  expect(surface.textContent).toBe(props.value);

  const review = {
    proposal: "# Trip\n\n- First\n- Second\n\nLast paragraph",
    changes: 0,
    discard: vi.fn(),
  };
  rerender(<DocumentEditor {...props} review={review} />);
  for (let time = 68; time < 600; time += 17) tick(time);
  const { editor } = surface as HTMLElement & {
    editor: import("@beepky/ui/rich-editor").RichEditorInstance;
  };
  expect(editor.state.doc.firstChild?.textContent).toBe("Trip");
  expect(surface.querySelectorAll("li")).toHaveLength(2);
  expect(editor.state.doc.lastChild?.textContent).toBe("Last paragraph");
  expect(surface.querySelectorAll("[data-reveal]").length).toBeLessThanOrEqual(10);
  rerender(<DocumentEditor {...props} review={{ ...review, accept: vi.fn() }} />);
  expect(surface.querySelector("[data-reveal]")).toBeNull();
  expect(props.onChange).not.toHaveBeenCalled();
});

test("MCP finishes the strike before revealing the latest replacement", async () => {
  const props = { name: "Ideas.md", value: "We want less bugs.", onChange: vi.fn() };
  const { rerender } = render(<DocumentEditor {...props} />);
  const surface = screen.getByLabelText("Document text");
  let finish!: () => void;
  const strike = {
    animationName: "md-strike",
    finished: new Promise<void>((resolve) => (finish = resolve)),
    effect: {
      get target() { return surface.querySelector("del span"); },
      updateTiming: vi.fn(),
      getComputedTiming: () => ({ endTime: 160 }),
    },
  };
  Object.defineProperty(surface, "getAnimations", { value: () => [strike] });
  function stream(proposal: string) {
    const review = { proposal, changes: 0, discard: vi.fn() };
    rerender(<DocumentEditor {...props} review={review} />);
  }
  stream("We want few bugs.");
  await waitFor(() => expect(strike.effect.updateTiming).toHaveBeenCalled());
  expect(surface.querySelector("del")?.textContent).toBe("less");
  stream("We want fewer bugs.");
  await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
  expect(surface.querySelector(".md-proposed")).toBeNull();
  finish();
  await waitFor(() => expect(surface.textContent).toBe("We want lessfewer bugs."));
  expect(strike.effect.updateTiming).toHaveBeenCalledTimes(1);
});

test("MCP keeps a removed paragraph out of the next sentence with the same opening", () => {
  const removed = `The ${"long paragraph ".repeat(16)}ends here.`;
  const kept = "The feature I wish I hadn’t built.";
  const props = {
    name: "Trip.md",
    value: `# Ideas\n\n${removed}\n\n${kept}`,
    onChange: vi.fn(),
  };
  const { rerender } = render(<DocumentEditor {...props} />);
  const surface = screen.getByLabelText("Document text");
  const review = {
    proposal: `# Ideas\n\n${kept}`,
    changes: 1,
    discard: vi.fn(),
    accept: vi.fn(),
  };
  rerender(<DocumentEditor {...props} review={review} />);
  const deletion = surface.querySelector(":scope > del.md-removed-block");
  expect(deletion?.textContent).toBe(removed);
  expect(deletion?.nextElementSibling?.textContent).toBe(kept);
  expect(surface.querySelector("p")?.textContent).toBe(kept);
  rerender(
    <DocumentEditor
      {...props}
      review={{ ...review, proposal: `${review.proposal}\n\nThe next paragraph.` }}
    />,
  );
  expect(surface.querySelector("del")).toBe(deletion);
  expect(deletion?.querySelector("span")?.textContent).toBe(removed);
  expect(surface.querySelector("p")?.textContent).toBe(kept);
  expect(surface.querySelector(".md-proposed")?.textContent).toBe(
    "The next paragraph.",
  );
});

test("MCP pairs rewritten bullets without interleaving their words or absorbing small edits", () => {
  const old = [
    "The compliment I mistook for demand. Was there a demo or conversation that sounded like a win?",
    "Tell that scene, then explain what you now count as evidence.",
  ];
  const next = [
    "The conversation I kept putting off. Think of a hard conversation with a cofounder, teammate, or customer.",
    "What building a startup changed about my ambition. Compare what you wanted when you started with what you wanted by the end.",
  ];
  const list = (items: string[], day: string) =>
    `- ${items.map((item) => item.replace(/^(.*?)\./, "**$1.**")).join("\n- ")}\n- We met on ${day}.`;
  const value = list(old, "Monday");
  const props = { name: "Ideas.md", value, onChange: vi.fn() };
  const { rerender } = render(<DocumentEditor {...props} />);
  const surface = screen.getByLabelText("Document text");
  const review = {
    proposal: list(next, "Friday"),
    changes: 1,
    discard: vi.fn(),
    accept: vi.fn(),
  };
  rerender(<DocumentEditor {...props} review={review} />);
  const bullets = surface.querySelectorAll("li");
  expect(bullets).toHaveLength(3);
  for (const [i, text] of old.entries()) {
    const bullet = bullets[i];
    expect(bullet.querySelector("del.md-removed-block")?.textContent).toBe(text);
    expect(bullet.querySelector("p")?.textContent).toBe(next[i]);
    expect(bullet.querySelector("strong")).toBeTruthy();
  }
  expect(bullets[2].querySelector("p del")?.textContent).toBe("Monday");
  expect(
    Array.from(
      bullets[2].querySelectorAll(".md-proposed"),
      (el) => el.textContent,
    ).join(""),
  ).toBe("Friday");
  fireEvent.click(screen.getByText("Changes"));
  const diff = document.querySelector(".md-draft-diff")!;
  expect(diff.querySelectorAll("del")).toHaveLength(3);
  expect(diff.querySelectorAll("ins")).toHaveLength(3);
  for (const [omit, expected] of [["ins", value], ["del", review.proposal]]) {
    const copy = diff.cloneNode(true) as HTMLElement;
    copy.querySelectorAll(omit).forEach((el) => el.remove());
    expect(copy.textContent).toBe(expected);
  }
  expect(props.onChange).not.toHaveBeenCalled();
});

test("MCP shows deletions at their original positions without changing the draft", () => {
  const value = "We left very early.\n\nWe took the slow train.";
  const onChange = vi.fn();
  const props = { name: "Trip.md", value, onChange };
  const { rerender } = render(<DocumentEditor {...props} />);
  const surface = screen.getByLabelText("Document text");
  const review = {
    proposal: "We left early.\n\nWe took the train.",
    changes: 2,
    discard: vi.fn(),
    accept: vi.fn(),
  };
  rerender(<DocumentEditor {...props} review={review} />);
  expect(
    Array.from(surface.querySelectorAll("del"), (el) => el.textContent),
  ).toEqual(["very ", "slow "]);
  expect(surface.querySelector(".md-proposed")).toBeNull();
  rerender(<DocumentEditor {...props} />);
  expect(surface.querySelector("del")).toBeNull();
  expect(surface.querySelector("p")?.textContent).toBe("We left very early.");
  expect(onChange).not.toHaveBeenCalled();
});

test("MCP proposes a sibling in the open file’s subfolder without replacing it", async () => {
  const root = { id: "notes", path: "/Notes" };
  const path = "trips/oslo/guide.md";
  localStorage.setItem("workspace", JSON.stringify({ locations: [root] }));
  let receive!: (request: import("./SharedDraft").DraftRequest) => void;
  let reply!: { revision: string; error?: string };
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_files") return [{ root, path }];
    if (cmd === "git_repositories") return [];
    if (cmd === "folder_files")
      return (args as { read: boolean }).read
        ? { content: "# Guide", version: "1" }
        : { entries: [] };
    if (cmd === "share_draft")
      receive = (args as { channel: { onmessage: typeof receive } }).channel
        .onmessage;
    if (cmd === "draft_reply") reply = (args as { data: typeof reply }).data;
    if (cmd === "save_destination") return null;
  });
  render(<App />);
  await waitFor(() => expect(receive).toBeTypeOf("function"));
  const call = (name: string, args = {}) => {
    act(() => receive({ token: "request", name, args }));
    return reply;
  };
  const { revision } = call("current_document");
  const content = "Day,Cost\nMonday,15";
  for (const name of ["../escape.md", "guide.md", "other.txt", "C:\\bad.csv"])
    expect(
      call("create_document", { revision, name, content }).error,
    ).toBeTruthy();
  const name = "budget.csv";
  call("create_document", { revision, name, content });
  expect(call("current_document")).toMatchObject({
    path: "trips/oslo/budget.csv",
    name,
    format: "csv",
    content,
  });
  expect(screen.getByText(/New file: budget.csv/)).toBeTruthy();
  expect(screen.getByRole("cell", { name: "Monday" })).toBeTruthy();
  fireEvent.click(screen.getByText("Discard"));
  const original = call("current_document");
  expect(original).toMatchObject({ path, content: "# Guide" });
  call("create_document", { revision: original.revision, name, content });
  fireEvent.click(screen.getByText("Accept"));
  await screen.findByRole("region", { name });
  expect(invoke).not.toHaveBeenCalledWith(
    "save_destination",
    expect.anything(),
  );
  await act(async () => menu({ payload: "save" }));
  expect(invoke).toHaveBeenCalledWith("save_destination", {
    name,
    location: root.id,
    beside: path,
  });
  expect(invoke).not.toHaveBeenCalledWith(
    "save_folder_file",
    expect.anything(),
  );
  expect(screen.getByText("Unsaved")).toBeTruthy();
});

test("MCP follows open files without overlapping sockets or exposing unrelated drafts", async () => {
  const root = { id: "notes", path: "/Notes" };
  localStorage.setItem("workspace", JSON.stringify({ locations: [root] }));
  let next = { root, path: "first.md" };
  type Receive = (request: import("./SharedDraft").DraftRequest) => void;
  const channels: Receive[] = [];
  let stopped!: () => void;
  const closing = new Promise<void>((resolve) => {
    stopped = resolve;
  });
  let reply!: { revision: string; path: string; error?: string };
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_files") return [next];
    if (cmd === "git_repositories") return [];
    if (cmd === "folder_files")
      return (args as { read: boolean }).read
        ? { content: "Item,Count\nTea,2", version: "1" }
        : { entries: [] };
    if (cmd === "share_draft") {
      channels.push(
        (args as { channel: { onmessage: Receive } }).channel.onmessage,
      );
      return;
    }
    if (cmd === "stop_sharing") return closing;
    if (cmd === "draft_reply") reply = (args as { data: typeof reply }).data;
  });
  render(<App />);
  await waitFor(() => expect(channels).toHaveLength(1));
  const read = { token: "r", name: "current_document", args: {} };
  act(() => channels[0](read));
  const first = reply;
  next = { root, path: "items.csv" };
  await act(async () => menu({ payload: "incoming" }));
  await screen.findByLabelText("CSV table");
  act(() => channels[0](read));
  expect(reply).toBe(first);
  expect(channels).toHaveLength(1);
  await act(async () => stopped());
  expect(channels).toHaveLength(2);
  act(() => channels[1](read));
  expect(reply.path).toBe("items.csv");
  const write = (revision: string) =>
    act(() =>
      channels[1]({
        token: "w",
        name: "write_document",
        args: { revision, content: 'Item,Count\n"Tea, iced",3' },
      }),
    );
  const table = screen.getByLabelText("CSV table");
  const current = reply;
  write(first.revision);
  expect(reply.error).toContain("Draft changed");
  write(current.revision);
  expect(screen.getByLabelText("CSV table")).toBe(table);
  expect(table.getAttribute("contenteditable")).toBe("false");
  expect(within(table).getByRole("cell", { name: "Tea, iced" })).toBeTruthy();
  fireEvent.click(screen.getByText("Discard"));
  expect(within(table).getByRole("cell", { name: "Tea" })).toBeTruthy();
  fireEvent.click(screen.getByText("Pause MCP for this draft"));
  await screen.findByText("Resume MCP for this draft");
  fireEvent.click(screen.getByText("Resume MCP for this draft"));
  await waitFor(() => expect(channels).toHaveLength(3));
  next = { root: { id: "loose", path: "/Notes-private" }, path: "secret.md" };
  await act(async () => menu({ payload: "incoming" }));
  await screen.findByTitle("/Notes-private/secret.md");
  expect(channels).toHaveLength(3);
  expect(screen.queryByText("Pause MCP for this draft")).toBeNull();
});

test("app updates respect the local stream and never restart over an unsaved draft", async () => {
  vi.mocked(getVersion).mockResolvedValue("1.0.0");
  vi.mocked(invoke).mockImplementation(async (cmd) =>
    cmd === "incoming_files" ? [] : true,
  );
  localStorage.setItem("workspace", JSON.stringify({ updates: "Manual" }));
  const release = {
    version: "1.1.0",
    download: vi.fn(),
    install: vi.fn(),
    close: vi.fn().mockResolvedValue(undefined),
  };
  render(<App />);
  await screen.findByAltText("Beepky");
  fireEvent.click(screen.getByText("Source"));
  fireEvent.change(screen.getByLabelText("Markdown source"), {
    target: { value: "draft" },
  });
  expect(check).not.toHaveBeenCalled();
  act(() => menu({ payload: "check-updates" }));
  await screen.findByText("Beepky is up to date.");
  expect(check).toHaveBeenCalledWith(
    expect.objectContaining({
      headers: { "X-Beepky-Update-Stream": "stable" },
    }),
  );
  choose("Release stream", "Production preview");
  vi.mocked(check).mockResolvedValueOnce(release as unknown as Update);
  choose("App updates", "Download automatically");
  await screen.findByText("Beepky 1.1.0 is ready to install.");
  expect(check).toHaveBeenLastCalledWith(
    expect.objectContaining({
      headers: { "X-Beepky-Update-Stream": "production-preview" },
    }),
  );
  expect(release.download).toHaveBeenCalledOnce();
  const install = screen.getByText("Install and restart");
  expect(install.hasAttribute("disabled")).toBe(true);
  fireEvent.click(install);
  expect(release.install).not.toHaveBeenCalled();
  choose("Release stream", "Stable");
  await screen.findByText("Beepky is up to date.");
  expect(release.close).toHaveBeenCalledOnce();
  expect(screen.queryByText("Install and restart")).toBeNull();
  expect(JSON.parse(localStorage.getItem("workspace")!)).toMatchObject({
    updates: "Download automatically",
    stream: "Stable",
  });
});

test("Preview checks its own stream, downloads on request and restarts only after install", async () => {
  const release = {
    version: "1.1.0-preview",
    download: vi.fn(),
    install: vi.fn(),
    close: vi.fn().mockResolvedValue(undefined),
  };
  vi.mocked(check).mockResolvedValue(release as unknown as Update);
  vi.mocked(invoke).mockImplementation(async (cmd) =>
    cmd === "incoming_files" ? [] : true,
  );
  localStorage.workspace = JSON.stringify({ sidebar: true });
  render(<App />);
  const sidebar = within(screen.getByLabelText("Locations"));
  expect(sidebar.queryByRole("button", { name: /update/i })).toBeNull();
  await sidebar.findByLabelText("Update available");
  fireEvent.click(screen.getByLabelText("Hide locations"));
  fireEvent.click(screen.getByLabelText("Update available"));
  expect(check).toHaveBeenCalledWith(
    expect.objectContaining({
      headers: { "X-Beepky-Update-Stream": "preview" },
    }),
  );
  expect(screen.queryByLabelText("Release stream")).toBeNull();
  expect(release.download).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Download update"));
  const install = await screen.findByText("Install and restart");
  expect(release.install).not.toHaveBeenCalled();
  fireEvent.click(install);
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("quit", { restart: true }),
  );
  expect(release.install).toHaveBeenCalledOnce();
});

test("Settings searches across sections and restores only device preferences", async () => {
  const pageStyles = { "/notes/Trip.md": { spacing: "Compact" } };
  const pins = [{ root: { id: "notes", path: "/notes" }, path: "Trip.md" }];
  localStorage.workspace = JSON.stringify({
    pageStyles,
    pins,
    size: "Large",
    floatingColor: "Yellow",
  });
  render(<App />);
  act(() => menu({ payload: "settings" }));
  const settings = within(screen.getByRole("dialog", { name: "Settings" }));
  expect(settings.queryByRole("button", { name: "Editor" })).toBeNull();
  expect(settings.queryByRole("button", { name: "System" })).toBeNull();
  expect(settings.queryByLabelText("Text size")).toBeNull();
  const layout = settings.getByRole("button", { name: "Page layout" });
  fireEvent.click(layout);
  expect(settings.queryByLabelText("Light palette")).toBeNull();
  fireEvent.keyDown(layout, { key: "/" });
  const search = settings.getByRole("searchbox");
  expect(document.activeElement).toBe(search);
  fireEvent.change(search, { target: { value: "Floating note color" } });
  expect(settings.getByLabelText("Floating note color").textContent).toBe(
    "Yellow",
  );
  fireEvent.change(search, { target: { value: "xyzzy" } });
  expect(settings.getByText("No matching settings.")).toBeTruthy();
  fireEvent.keyDown(search, { key: "Escape" });
  expect(settings.getByLabelText("Text size").textContent).toBe("Large");
  const restore = settings.getByRole("button", {
    name: "Restore device defaults",
  });
  vi.mocked(confirm).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  await act(async () => fireEvent.click(restore));
  expect(JSON.parse(localStorage.workspace).size).toBe("Large");
  await act(async () => fireEvent.click(restore));
  expect(JSON.parse(localStorage.workspace)).toMatchObject({
    pageStyles,
    pins,
    size: "Standard",
    floatingColor: "App theme",
  });
});

test("Finder checks both defaults and changes only the requested file type", async () => {
  const requests: unknown[] = [];
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === "incoming_files") return [];
    if (command === "file_default") {
      if (!args || !("set" in args) || !args.set) return false;
      requests.push(args);
      if (requests.length === 1) throw Error("Change cancelled");
      return true;
    }
    throw Error(command);
  });
  render(<App />);
  act(() => menu({ payload: "settings" }));
  fireEvent.click(screen.getByRole("button", { name: "Finder" }));
  const canvas = screen.getByRole("button", { name: /Set as default for Canvas/ });
  const markdown = screen.getByRole("button", { name: /Set as default for Markdown/ });
  await waitFor(() => expect(canvas.hasAttribute("disabled")).toBe(false));
  expect(invoke).toHaveBeenCalledWith("file_default", { extension: "md", set: false });
  expect(invoke).toHaveBeenCalledWith("file_default", { extension: "canvas", set: false });
  expect(requests).toHaveLength(0);
  fireEvent.click(canvas);
  await screen.findByText(/Change cancelled/);
  fireEvent.click(canvas);
  await screen.findByRole("button", { name: /Default app for Canvas/ });
  expect(canvas.hasAttribute("disabled")).toBe(true);
  expect(markdown.hasAttribute("disabled")).toBe(false);
  expect(screen.queryByText(/Change cancelled/)).toBeNull();
  expect(requests).toEqual([
    { extension: "canvas", set: true },
    { extension: "canvas", set: true },
  ]);
});

test("first launch opens an editable welcome note without creating a file", async () => {
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === "incoming_files") return [];
    if (command === "save_destination") return null;
    throw Error(command);
  });
  localStorage.clear();
  const view = render(<App />);
  await screen.findByRole("heading", { name: "Welcome to Beepky" });
  expect(screen.queryByText("Unsaved")).toBeNull();
  expect(localStorage.workspace).not.toContain("Welcome to Beepky");
  const note = screen.getByLabelText("Document text");
  await within(note).findByRole("button", { name: "Expand Mermaid diagram" });
  expect(note.querySelector(".katex")).toBeTruthy();
  expect(note.querySelector(".hljs-keyword")?.textContent).toBe("const");
  fireEvent.click(within(note).getAllByRole("checkbox")[0]);
  await screen.findByText("Unsaved");
  fireEvent.click(screen.getByText("Source"));
  const source = screen.getByLabelText<HTMLTextAreaElement>("Markdown source");
  expect(source.value).toContain("- [x] Pick a coffee");
  expect(source.value).toContain("```mermaid");
  await act(async () => menu({ payload: "save" }));
  expect(invoke).toHaveBeenCalledWith(
    "save_destination",
    expect.objectContaining({ name: "Welcome to Beepky.md" }),
  );
  expect(invoke).not.toHaveBeenCalledWith(
    "save_folder_file",
    expect.anything(),
  );
  await act(async () => menu({ payload: "new" }));
  expect(confirm).not.toHaveBeenCalled();
  expect(screen.getByRole("region", { name: "Untitled" })).toBeTruthy();
  fireEvent.click(screen.getByLabelText("Show locations"));
  expect(recentDocuments().getByText("Welcome to Beepky.md")).toBeTruthy();
  expect(screen.queryByLabelText("Close Welcome to Beepky.md")).toBeNull();
  expect(screen.queryByText("Unsaved")).toBeNull();
  view.unmount();
  render(<App />);
  await screen.findByText("Recovered Welcome to Beepky.md");
  fireEvent.click(screen.getByText("Source"));
  expect(screen.getByLabelText<HTMLTextAreaElement>("Markdown source").value).toContain("- [x] Pick a coffee");
});

test("desktop capture shortcuts reuse search, floating stickies and the previous draft", async () => {
  vi.mocked(invoke).mockImplementation(async (cmd) => cmd === "incoming_files" ? [] : undefined);
  const send = async (payload: string) => act(async () => menu({ payload }));
  render(<App />);
  await send("source");
  fireEvent.change(screen.getByLabelText("Markdown source"), { target: { value: "Trip plans" } });
  await send("new");
  const shortcuts = within(await screen.findByLabelText("Capture shortcuts"));
  fireEvent.click(shortcuts.getByText("Sticky"));
  expect(invoke).toHaveBeenCalledWith("open_note", { id: null, fresh: true });
  fireEvent.click(shortcuts.getByText("Search"));
  expect(screen.getByRole("searchbox", { name: "Find files" })).toBeTruthy();
  expect(screen.getByRole("option", { name: "Trip plans.md" })).toBeTruthy();
  fireEvent.keyDown(screen.getByRole("searchbox"), { key: "Escape" });
  fireEvent.click(shortcuts.getByLabelText("Resume Trip plans.md"));
  await screen.findByDisplayValue("Trip plans");
  await send("new");
  fireEvent.click(screen.getByText("Checklist"));
  await screen.findByRole("checkbox");
  expect(screen.queryByLabelText("Capture shortcuts")).toBeNull();
});

test("Sticky board keeps the active draft reachable from the sidebar and search", async () => {
  localStorage.workspace = JSON.stringify({ sidebar: true });
  render(<App />);
  const send = async (payload: string) => act(async () => menu({ payload }));
  await send("source");
  const field = screen.getByLabelText("Markdown source");
  fireEvent.change(field, { target: { value: "Board draft" } });
  await send("sticky-board");
  const board = () => screen.queryByRole("region", { name: "Sticky board" });
  expect(board()).toBeTruthy();
  expect(screen.queryByRole("textbox", { name: "Markdown source" })).toBeNull();
  await act(async () => fireEvent.click(recentDocuments().getByTitle("Switch to Board draft.md")));
  expect(board()).toBeNull();
  expect(screen.getByDisplayValue("Board draft")).toBe(field);
  await send("sticky-board");
  await send("files");
  await act(async () => fireEvent.click(screen.getByRole("option", { name: "Board draft.md" })));
  expect(board()).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByDisplayValue("Board draft")).toBe(field);
  expect(confirm).not.toHaveBeenCalled();
});

test("sticky board menus target one note and include all its pages", async () => {
  const root = { id: "local", path: "/Notes" };
  for (const note of [
    { id: "one", text: "First", more: ["Next page"] },
    { id: "two", text: "Second" },
  ]) localStorage.setItem(`beepky.note.${note.id}`, JSON.stringify({ ...note, scope: "Inbox" }));
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "incoming_files" || cmd === "git_repositories") return [];
    if (cmd === "save_destination") return { root, path: "Copy.md" };
  });
  render(<App />);
  const send = async (payload: string) => act(async () => menu({ payload }));
  await send("sticky-board");
  const board = within(screen.getByRole("region", { name: "Sticky board" }));
  const first = board.getByText(/Next page/);
  expect(fireEvent.contextMenu(first)).toBe(false);
  expect(invoke).toHaveBeenCalledWith("sticky_context_menu", { hasText: true });
  expect(invoke).not.toHaveBeenCalledWith("open_note", expect.anything());
  await send("board:copy");
  const text = "First\n\nNext page";
  expect(invoke).toHaveBeenCalledWith("copy_sidebar_text", { text });
  fireEvent.keyDown(first.closest("button")!, { key: "F10", shiftKey: true });
  await send("board:save");
  expect(invoke).toHaveBeenCalledWith("save_folder_file", {
    id: root.id, path: "Copy.md", content: text, version: null,
  });
  vi.mocked(confirm).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  for (const accepted of [false, true]) {
    fireEvent.contextMenu(board.getByText("Second"));
    await send("board:delete");
    expect(board.queryByText("Second") === null).toBe(accepted);
  }
  fireEvent.contextMenu(first);
  await send("board:draft");
  await send("source");
  expect(screen.getByLabelText<HTMLTextAreaElement>("Markdown source").value).toBe(text);
  expect(localStorage.getItem("beepky.note.one")).toBeTruthy();
});

test("desktop sticky board shows source attribution and filters private notes", async () => {
  const root = { id: "local", path: "/Notes" };
  localStorage.workspace = JSON.stringify({ locations: [root] });
  for (const note of [
    { id: "one", scope: "Document", target: "/Notes/A.md", text: "First", quote: "Selected words" },
    { id: "two", scope: "Workspace", target: "/Notes", text: "Second" },
    { id: "three", scope: "Inbox", text: "Third", more: ["Continued here"] },
  ]) localStorage.setItem(`beepky.note.${note.id}`, JSON.stringify(note));
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_files") return [{ root, path: "A.md" }];
    if (cmd === "folder_files") return (args as { read: boolean }).read
      ? { content: "Original", version: "1" } : { entries: [] };
    if (cmd === "git_repositories") return [];
  });
  render(<App />);
  await screen.findByText("Original");
  fireEvent.click(screen.getByText("Sticky board", { selector: "button" }));
  const board = within(screen.getByRole("region", { name: "Sticky board" }));
  const path = within(board.getByRole("group", { name: "Sticky board path" }));
  expect(path.getByText("A.md")).toBeTruthy();
  expect(path.getByText("Sticky board").getAttribute("aria-current")).toBe("page");
  expect(board.queryByRole("searchbox")).toBeNull();
  fireEvent.click(board.getByText("Document"));
  expect(board.getByTitle("/Notes/A.md").textContent).toBe("A.md");
  expect(board.getByText("First")).toBeTruthy();
  expect(board.queryByText("Second")).toBeNull();
  fireEvent.click(board.getByText("Location"));
  expect(board.getByText("Second")).toBeTruthy();
  expect(board.queryByText(/Third/)).toBeNull();
  fireEvent.click(board.getByText("All"));
  expect(board.getByTitle("/Notes").textContent).toBe("Notes");
  expect(board.getByText("Inbox")).toBeTruthy();
  await act(async () => fireEvent.click(board.getByText(/Continued here/)));
  expect(invoke).toHaveBeenCalledWith("open_note", { id: "three" });
  expect(board.getByText("First")).toBeTruthy();
  expect(screen.queryByRole("dialog")).toBeNull();
  act(() => menu({ payload: "close-tab" }));
  expect(screen.queryByRole("region", { name: "Sticky board" })).toBeNull();
  expect(screen.getByText("Original")).toBeTruthy();
  expect(screen.queryByText("Unsaved")).toBeNull();
});

test("desktop recovery keeps the last good copy on storage failure and never overwrites a file", async () => {
  const root = { id: "loose", path: "/Notes" };
  let first = true;
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "incoming_files") return first ? [{ root, path: "A.md" }] : [];
    if (cmd === "folder_files") return { content: first ? "Original" : "External", version: "1" };
    if (cmd === "save_destination") return { root, path: "Copy.md" };
    if (cmd === "save_folder_file") return { version: "2" };
  });
  const send = async (payload: string) => act(async () => menu({ payload }));
  const view = render(<App />);
  await screen.findByText("Original");
  await send("source");
  const area = screen.getByLabelText("Markdown source");
  fireEvent.change(area, { target: { value: "My draft" } });
  const write = vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => { throw Error("Full"); });
  try {
    fireEvent.change(area, { target: { value: "More typing" } });
    expect(screen.getByRole("alert").textContent).toMatch(/recovery is incomplete/i);
  } finally {
    write.mockRestore();
  }
  view.unmount();
  first = false;
  render(<App />);
  await screen.findByText("My draft");
  await waitFor(() => expect(screen.getByRole("main").getAttribute("aria-busy")).toBe("false"));
  expect(screen.getByText("Recovered A.md")).toBeTruthy();
  expect(invoke).not.toHaveBeenCalledWith("save_folder_file", expect.anything());
  await send("save");
  expect(invoke).toHaveBeenCalledWith("save_folder_file", {
    id: root.id, path: "Copy.md", version: null, content: "My draft",
  });
  expect(JSON.stringify(localStorage)).not.toContain("My draft");
  await send("next-document");
  await screen.findByText("External");
});

test("later launches focus a blank editor; first save creates a loose file without adding its parent", async () => {
  const root = { id: "file", path: "/personal" };
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === "incoming_files") return [];
    if (command === "save_destination") return { root, path: "New.md" };
    if (command === "save_folder_file") return { version: "saved" };
    throw Error(command);
  });
  render(<App />);
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByLabelText("Document text")),
  );
  expect(screen.queryByRole("navigation")).toBeNull();
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(screen.getByAltText("Beepky").getAttribute("src")).toContain(
    "preview/icon",
  );
  fireEvent.click(screen.getByText("Source"));
  fireEvent.change(screen.getByLabelText("Markdown source"), {
    target: { value: "private text" },
  });
  expect(screen.queryByAltText("Beepky")).toBeNull();
  fireEvent.click(screen.getByLabelText("Settings"));
  const settings = within(screen.getByRole("dialog", { name: "Settings" }));
  fireEvent.click(settings.getByRole("button", { name: "Updates" }));
  expect(settings.getByText("Beepky 1.0.0-preview")).toBeTruthy();
  fireEvent.click(settings.getByRole("button", { name: "App theme" }));
  fireEvent.click(screen.getByRole("button", { name: "Dark" }));
  fireEvent.click(settings.getByRole("button", { name: "Page layout" }));
  choose("Page width", "Wide");
  fireEvent.click(screen.getByLabelText("Close settings"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  act(() => menu({ payload: "save" }));
  await screen.findByText("Saved");
  expect(invoke).toHaveBeenCalledWith(
    "save_destination",
    expect.objectContaining({ name: "private text.md" }),
  );
  expect(invoke).toHaveBeenCalledWith("save_folder_file", {
    id: "file",
    path: "New.md",
    content: "private text",
    version: null,
  });
  const prefs = localStorage.getItem("workspace")!;
  expect(JSON.parse(prefs)).toMatchObject({
    locations: [],
    scheme: "Dark",
    width: "Wide",
  });
  expect(prefs).not.toContain("private text");
});

test.each([
  "/Users/me/Library/Mobile Documents/com~apple~CloudDocs",
  "/Users/me/Library/CloudStorage/GoogleDrive-me@example.com/My Drive",
])("Save as and Add location preserve drafts when %s syncs", async (drive) => {
  const root = { id: "cloud-file", path: `${drive}/Notes` };
  let synced = false;
  const original = { root: { id: "local", path: "/docs" }, path: "a.md" };
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === "incoming_files") return [original];
    if (command === "save_destination") return { root, path: "a.md" };
    if (command === "save_folder_file") return { version: "saved" };
    if (command === "open_folder") return { ...root, id: "cloud-folder" };
    if (command === "share_draft" || command === "stop_sharing") return;
    if (command === "folder_files") {
      const { id, read } = args as { id: string; read: boolean };
      if (!read)
        return {
          entries: synced ? [{ path: "new.md", directory: false }] : [],
          truncated: false,
        };
      return id === "local"
        ? { content: "# Original", version: "local" }
        : { content: "# Remote", version: "remote" };
    }
    throw Error(command);
  });
  render(<App />);
  await screen.findByText("Original");
  fireEvent.click(screen.getByText("Save as…"));
  await screen.findByTitle(`${root.path}/a.md`);
  expect(invoke).toHaveBeenCalledWith("save_destination", {
    name: "a.md",
    location: original.root.id,
    beside: original.path,
  });
  expect(invoke).toHaveBeenCalledWith("save_folder_file", {
    id: root.id,
    path: "a.md",
    content: "# Original",
    version: null,
  });
  expect(JSON.parse(localStorage.getItem("workspace")!).locations).toEqual([]);
  addLocation();
  await screen.findByLabelText("Location settings for Notes");
  expect(screen.queryByLabelText("Add iCloud Drive folder")).toBeNull();
  expect(invoke).toHaveBeenCalledWith("open_folder");
  fireEvent.click(screen.getByText("Source"));
  const source = screen.getByLabelText(
    "Markdown source",
  ) as HTMLTextAreaElement;
  fireEvent.change(source, { target: { value: "my draft" } });
  await act(async () => menu({ payload: "save" }));
  expect(invoke).toHaveBeenCalledWith("save_folder_file", {
    id: root.id,
    path: "a.md",
    content: "my draft",
    version: "saved",
  });
  fireEvent.change(source, { target: { value: "unsaved" } });
  synced = true;
  fireEvent.focus(window);
  await screen.findByText("new.md");
  await screen.findByText(/This file changed on disk/);
  expect(source.value).toBe("unsaved");
  vi.mocked(confirm).mockResolvedValueOnce(true);
  fireEvent.click(
    within(screen.getByRole("alert")).getByText("Reload from disk…"),
  );
  await screen.findByText("Remote");
});

test("Beepky in iCloud is an optional, persistent default alongside other locations", async () => {
  const path = "/Users/me/Library/Mobile Documents/com~apple~CloudDocs/Beepky";
  const root = { id: path, path };
  const other = { id: "/Local", path: "/Local" };
  localStorage.setItem(
    "workspace",
    JSON.stringify({ locations: [other], sidebar: true }),
  );
  let approved = false;
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "cloud_drives") return [path.slice(0, path.lastIndexOf("/"))];
    if (cmd === "cloud_location") return approved ? root : null;
    if (cmd === "folder_files") return { entries: [] };
    if (cmd === "incoming_files" || cmd === "git_repositories") return [];
  });
  const view = render(<App />);
  const connect = async () => {
    fireEvent.click(screen.getByLabelText("Add location"));
    const drive = await screen.findByText("iCloud Drive");
    await act(async () => fireEvent.click(drive));
  };
  await connect();
  expect(JSON.parse(localStorage.getItem("workspace")!).locations).toEqual([
    other,
  ]);
  approved = true;
  await connect();
  const settings = "Location settings for Beepky · iCloud Drive";
  await screen.findByLabelText(settings);
  view.unmount();
  render(<App />);
  await act(async () => menu({ payload: "save" }));
  expect(invoke).toHaveBeenCalledWith(
    "save_destination",
    expect.objectContaining({ location: path }),
  );
  await act(async () => menu({ payload: "new" }));
  expect(within(screen.getByLabelText("Document path")).getByTitle(path)).toBeTruthy();
  fireEvent.click(screen.getByLabelText(settings));
  vi.mocked(confirm).mockResolvedValueOnce(true);
  await act(async () =>
    fireEvent.click(screen.getByText("Disconnect location…")),
  );
  expect(screen.getByLabelText("Add location")).toBeTruthy();
  expect(JSON.parse(localStorage.getItem("workspace")!)).toMatchObject({
    locations: [other],
    cloudLocation: "",
  });
});

test("create in another location and switch cloud defaults without moving files", async () => {
  const library = "/Users/me/Library";
  const drive = `${library}/Mobile Documents/com~apple~CloudDocs`;
  const google = `${library}/CloudStorage/GoogleDrive-work/My Drive`;
  const cloud = { id: `${drive}/Beepky`, path: `${drive}/Beepky` };
  const work = { id: `${google}/Beepky`, path: `${google}/Beepky` };
  const local = { id: "/Local", path: "/Local" };
  localStorage.setItem(
    "workspace",
    JSON.stringify({
      locations: [local, cloud],
      icloudLocation: cloud.id,
      sidebar: true,
    }),
  );
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_files")
      return [{ root: local, path: "Notes/Here.md" }];
    if (cmd === "cloud_drives") return [drive, google];
    if (cmd === "cloud_location") return work;
    if (cmd === "save_folder_file") return { version: "created" };
    if (cmd === "git_repositories") return [];
    if (cmd === "folder_files")
      return (args as { read: boolean }).read
        ? { content: "# Here", version: "one" }
        : { entries: [] };
  });
  render(<App />);
  await screen.findByText("Here");
  fireEvent.click(screen.getByText("Source"));
  fireEvent.change(screen.getByLabelText("Markdown source"), {
    target: { value: "Unsaved here" },
  });
  await act(async () =>
    fireEvent.click(screen.getByLabelText("New document in Beepky · iCloud Drive")),
  );
  expect(within(screen.getByLabelText("Document path")).getByTitle(cloud.path)).toBeTruthy();
  await act(async () => menu({ payload: "close-tab" }));
  expect(screen.getByDisplayValue("Unsaved here")).toBeTruthy();
  await act(async () => menu({ payload: "new-csv" }));
  fireEvent.change(screen.getByLabelText("Filename"), {
    target: { value: "Costs" },
  });
  choose("Destination", "Beepky · iCloud Drive");
  expect(screen.getByText(cloud.path)).toBeTruthy();
  await act(async () => fireEvent.click(screen.getByText("Create")));
  expect(invoke).toHaveBeenCalledWith("save_folder_file", {
    id: cloud.id,
    path: "Costs.csv",
    content: ",,\n,,\n,,\n",
    version: null,
  });
  await act(async () => menu({ payload: "add-location" }));
  const chooser = within(screen.getByRole("dialog", { name: "Add location" }));
  expect(chooser.getByRole("option", { name: "iCloud Drive Default" })).toBeTruthy();
  const googleButton = chooser.getByRole("option", { name: "Google Drive work" });
  expect(googleButton.querySelector(".md-drive-logo")).toBeTruthy();
  const input = chooser.getByRole("combobox");
  fireEvent.keyDown(input, { key: "ArrowDown" });
  expect(chooser.getByRole("option", { selected: true })).toBe(googleButton);
  fireEvent.change(input, { target: { value: "WORK" } });
  expect(chooser.getAllByRole("option")).toEqual([googleButton]);
  await act(async () => fireEvent.keyDown(input, { key: "Enter", metaKey: true }));
  expect(invoke).toHaveBeenCalledWith("cloud_location", { drive: google });
  expect(JSON.parse(localStorage.workspace)).toMatchObject({
    cloudLocation: work.id,
    locations: [work, local, cloud],
  });
  expect(invoke).not.toHaveBeenCalledWith(
    "move_folder_file",
    expect.anything(),
  );
  expect(
    screen.getByLabelText("New document in Beepky · Google Drive · work"),
  ).toBeTruthy();
});

test("New creates siblings in the connected location even for a Finder-opened file", async () => {
  const root = { id: "notes", path: "/Notes" };
  const loose = { id: "finder", path: "/Notes/Trips/Italy" };
  localStorage.setItem(
    "workspace",
    JSON.stringify({
      locations: [{ id: "other", path: "/Unrelated" }, root],
    }),
  );
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_files") return [{ root: loose, path: "Guide.md" }];
    if (cmd === "git_repositories") return [];
    if (cmd === "folder_files")
      return (args as { read: boolean }).read
        ? { content: "# Guide", version: "1" }
        : { entries: [{ path: "Trips/Italy/Guide 2.md", directory: false }] };
    if (cmd === "save_folder_file") return { version: "created" };
  });
  render(<App />);
  await screen.findByText("Guide");
  const send = async (payload: string) => act(async () => menu({ payload }));
  const type = (value: string) =>
    fireEvent.change(screen.getByLabelText("Markdown source"), { target: { value } });
  await send("new");
  expect(screen.queryByRole("dialog")).toBeNull();
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByLabelText("Document text")),
  );
  expect(screen.getByTitle(loose.path)).toBeTruthy();
  await send("source");
  type("../outside.md");
  expect(screen.getByTitle("outside.md")).toBeTruthy();
  const content = "\n## Day: one?\n\nSome text";
  type(content);
  expect(screen.getByTitle("Day one.md")).toBeTruthy();
  expect(invoke).not.toHaveBeenCalledWith("save_folder_file", expect.anything());
  await send("save");
  const path = "Trips/Italy/Day one.md";
  expect(invoke).toHaveBeenCalledWith("save_folder_file", {
    id: root.id,
    path,
    content,
    version: null,
  });
  expect(screen.getByTitle(`${root.path}/${path}`)).toBeTruthy();
  type("Plan");
  await send("new");
  await send("source");
  type("# Guide");
  await send("save");
  expect(invoke).toHaveBeenCalledWith("save_folder_file", {
    id: root.id,
    path: "Trips/Italy/Guide 3.md",
    content: "# Guide",
    version: null,
  });
  expect(confirm).not.toHaveBeenCalled();
  await send("sidebar");
  fireEvent.click(recentDocuments().getByTitle(`${root.path}/${path}`));
  await screen.findByDisplayValue("Plan");
  await send("save");
  expect(invoke).toHaveBeenCalledWith("save_folder_file", {
    id: root.id,
    path,
    content: "Plan",
    version: "created",
  });
  await send("new-csv");
  fireEvent.change(screen.getByLabelText("Filename"), { target: { value: "Costs" } });
  await act(async () => fireEvent.click(screen.getByText("Create")));
  expect(invoke).toHaveBeenCalledWith("save_folder_file", {
    id: root.id,
    path: "Trips/Italy/Costs.csv",
    content: ",,\n,,\n,,\n",
    version: null,
  });
  expect(invoke).not.toHaveBeenCalledWith(
    "save_destination",
    expect.anything(),
  );
  fireEvent.click(within(screen.getByLabelText("Locations")).getByTitle(root.path));
  const history = within(await screen.findByRole("region", { name: "Changes" }));
  expect(history.getByText(path)).toBeTruthy();
  expect(history.getByText("Trips/Italy/Costs.csv")).toBeTruthy();
  expect(history.queryByText("Trips/Italy/Guide.md")).toBeNull();
  const resume = within(screen.getByLabelText("Continue working"));
  expect(resume.getByText("Guide")).toBeTruthy();
  expect(resume.getByText("Costs.csv")).toBeTruthy();
});

test("New documents remember a loose file’s folder through cancelled saves", async () => {
  localStorage.setItem(
    "workspace",
    JSON.stringify({ locations: [{ id: "other", path: "/Notes/Trip" }] }),
  );
  const root = { id: "loose", path: "/Notes/Trips" };
  const path = "Guide.md";
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "incoming_files") return [{ root, path }];
    if (cmd === "folder_files") return { content: "# Guide", version: "1" };
    if (cmd === "save_destination") return null;
    throw Error(cmd);
  });
  render(<App />);
  await screen.findByText("Guide");
  for (const [payload, name] of [
    ["new", "Untitled.md"],
    ["new-csv", "Untitled.csv"],
    ["new-canvas", "Untitled.canvas"],
  ]) {
    await act(async () => menu({ payload }));
    await act(async () => menu({ payload: "save" }));
    expect(invoke).toHaveBeenCalledWith("save_destination", {
      name,
      location: root.id,
      beside: path,
    });
  }
  fireEvent.click(screen.getByLabelText("More tools"));
  fireEvent.click(screen.getByLabelText("Add text card"));
  fireEvent.change(screen.getByLabelText("Card text"), { target: { value: "# Trip / Plan\nNext" } });
  await act(async () => menu({ payload: "save" }));
  expect(invoke).toHaveBeenLastCalledWith("save_destination", { name: "Trip Plan.canvas", location: root.id, beside: path });
  expect(invoke).not.toHaveBeenCalledWith("share_draft", expect.anything());
});

test("Finder opens only the requested document on first launch and Save As requires approval for an existing target", async () => {
  localStorage.clear();
  const original = { root: { id: "loose", path: "/docs" }, path: "a.md" };
  const copy = {
    root: { id: "copy", path: "/other" },
    path: "a.md",
    version: "other-version",
  };
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === "incoming_files") return [original];
    if (command === "folder_files" && (args as { read: boolean }).read)
      return { content: "# Original", version: "first" };
    if (command === "save_destination") return copy;
    if (command === "save_folder_file") return { version: "second" };
    throw Error(command);
  });
  render(<App />);
  await screen.findByText("Original");
  expect(screen.queryByRole("navigation")).toBeNull();
  vi.mocked(confirm).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  await act(async () => menu({ payload: "save-as" }));
  expect(invoke).not.toHaveBeenCalledWith(
    "save_folder_file",
    expect.anything(),
  );
  expect(screen.getByTitle("/docs/a.md")).toBeTruthy();
  await act(async () => menu({ payload: "save-as" }));
  expect(invoke).toHaveBeenCalledWith("save_folder_file", {
    id: "copy",
    path: "a.md",
    content: "# Original",
    version: "other-version",
  });
  expect(screen.getByTitle("/other/a.md")).toBeTruthy();
});

function recentDocuments() {
  return within(
    within(screen.getByLabelText("Locations")).getByRole("group", {
      name: "Recent",
    }),
  );
}

test("Recent switches documents without duplicate tabs and protects inactive edits across switches", async () => {
  const root = { id: "loose", path: "/Notes" };
  let missing = false;
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_files") return [];
    if (cmd === "open_file")
      return ["A.md", "B.md", "C.md", "B.md"].map((path) => ({ root, path }));
    if (cmd === "folder_files") {
      const { path } = args as { path: string };
      if (missing && path === "C.md") throw Error("Missing");
      return { content: `# Reading ${path}`, version: "v1" };
    }
  });
  const send = async (payload: string) => act(async () => menu({ payload }));
  const view = render(<App />);
  await send("open");
  await screen.findByText("Reading A.md");
  expect(screen.queryByLabelText("Open documents")).toBeNull();
  await send("previous-document");
  await screen.findByText("Reading C.md");
  await send("next-document");
  await screen.findByText("Reading A.md");
  await send("sidebar");
  expect(screen.queryByText("Open documents")).toBeNull();
  expect(recentDocuments().getAllByText("B.md")).toHaveLength(1);
  await send("source");
  const source = screen.getByLabelText("Markdown source");
  fireEvent.change(source, { target: { value: "Private edit" } });
  source.scrollTop = 188;
  fireEvent.scroll(source);
  fireEvent.click(recentDocuments().getByText("B.md"));
  await screen.findByText("Reading B.md");
  expect(
    recentDocuments()
      .getByTitle("/Notes/A.md")
      .getAttribute("aria-description"),
  ).toBe("Unsaved changes");
  expect(screen.queryByLabelText("Close A.md")).toBeNull();
  expect(confirm).not.toHaveBeenCalled();
  await send("quit");
  expect(confirm).toHaveBeenCalledWith(
    expect.stringContaining("A.md"),
    expect.anything(),
  );
  expect(invoke).not.toHaveBeenCalledWith("quit");
  fireEvent.click(recentDocuments().getByText("A.md"));
  expect((await screen.findByDisplayValue("Private edit")).scrollTop).toBe(188);
  await send("close-tab");
  expect(confirm).toHaveBeenCalledTimes(2);
  await send("open");
  await screen.findByDisplayValue("Private edit");
  fireEvent.click(recentDocuments().getByText("B.md"));
  await screen.findByText("Reading B.md");
  view.unmount();
  expect(localStorage.workspace).not.toMatch(/Private edit|Reading A/);
  missing = true;
  const restored = render(<App />);
  await screen.findByText("Reading B.md");
  expect(
    JSON.parse(localStorage.workspace).openDocuments.map(
      (file: { path: string }) => file.path,
    ),
  ).toEqual(["A.md", "B.md"]);
  await send("close-tab");
  await screen.findByText("Reading A.md");
  expect(screen.queryByLabelText("Open documents")).toBeNull();
  await send("close-tab");
  await screen.findByText("Private edit");
  expect(screen.getByText("Recovered A.md")).toBeTruthy();
  vi.mocked(confirm).mockResolvedValueOnce(true);
  await send("close-tab");
  expect(JSON.stringify(localStorage)).not.toContain("Private edit");
  restored.unmount();
  await act(async () => {
    render(<App />);
  });
  expect(screen.getByText("Untitled")).toBeTruthy();
  expect(JSON.parse(localStorage.workspace).openDocuments).toEqual([]);
});

test("Recent shows three entries or ten expanded, including temporary drafts", async () => {
  const root = { id: "loose", path: "/Notes" };
  const files = Array.from({ length: 12 }, (_, i) => ({
    root,
    path: `${i}.md`,
  }));
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_files") return files;
    if (cmd === "folder_files")
      return {
        content: `# Reading ${(args as { path: string }).path}`,
        version: "1",
      };
  });
  render(<App />);
  await screen.findByText("Reading 0.md");
  const send = async (payload: string) => act(async () => menu({ payload }));
  await send("sidebar");
  const recentFiles = () => recentDocuments().getAllByTitle(/^\/Notes\//).map((el) => el.title);
  expect(recentFiles()).toEqual([1, 2, 3].map((n) => `/Notes/${n}.md`));
  fireEvent.click(recentDocuments().getByText("Show 10"));
  expect(recentFiles()).toHaveLength(10);
  expect(recentDocuments().queryByTitle("/Notes/11.md")).toBeNull();
  fireEvent.click(recentDocuments().getByText("Show less"));
  expect(recentFiles()).toHaveLength(3);
  fireEvent.click(recentDocuments().getByText("Show 10"));
  fireEvent.click(recentDocuments().getByTitle("/Notes/10.md"));
  await screen.findByText("Reading 10.md");
  await send("new");
  await send("source");
  fireEvent.change(screen.getByLabelText("Markdown source"), {
    target: { value: "not for history" },
  });
  await send("new");
  fireEvent.click(recentDocuments().getByTitle("/Notes/0.md"));
  await screen.findByText("Reading 0.md");
  expect(recentFiles()).toHaveLength(8);
  expect(recentDocuments().getByText("Draft 2")).toBeTruthy();
  fireEvent.click(recentDocuments().getByText("Draft 1"));
  await screen.findByDisplayValue("not for history");
  expect(JSON.parse(localStorage.workspace).recent).toHaveLength(10);
  expect(localStorage.workspace).not.toMatch(/draft:|not for history/);
});

test("desktop menus follow the current editor, selection and recent file grants", async () => {
  const root = { id: "loose", path: "/Notes" };
  localStorage.setItem(
    "workspace",
    JSON.stringify({ recent: [{ root, path: "A.md" }] }),
  );
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "incoming_files") return [];
    if (cmd === "folder_files") return { content: "Hello", version: "1" };
    throw Error(cmd);
  });
  render(<App />);
  const send = async (payload: string) => act(async () => menu({ payload }));
  expect(updateMenu).toHaveBeenCalledWith({ recent: ["/Notes/A.md"] });
  await send("recent:0");
  await screen.findByText("Hello");
  expect(invoke).toHaveBeenCalledWith("folder_files", {
    id: root.id,
    path: "A.md",
    read: true,
  });
  const { editor } = screen.getByLabelText("Document text") as HTMLElement & {
    editor: import("@beepky/ui/rich-editor").RichEditorInstance;
  };
  act(() => {
    editor.commands.setTextSelection({ from: 1, to: 6 });
  });
  await send("pin");
  expect(updateMenu).toHaveBeenCalledWith({
    items: expect.objectContaining({ pin: "Unpin Document" }),
  });
  await send("bold");
  expect(editor.isActive("bold")).toBe(true);
  await send("source");
  expect(screen.getByDisplayValue("**Hello**")).toBeTruthy();
  expect(updateMenu).toHaveBeenCalledWith({
    items: expect.objectContaining({ bold: null }),
  });
  await send("reload");
  expect(confirm).toHaveBeenCalledOnce();
  expect(screen.getByDisplayValue("**Hello**")).toBeTruthy();
  vi.mocked(confirm).mockResolvedValueOnce(true);
  await send("new-csv");
  await send("metadata");
  expect(screen.queryByRole("dialog", { name: "Metadata" })).toBeNull();
  await send("source");
  expect(screen.getByLabelText("CSV source")).toBeTruthy();
});

test("Find searches the live draft across marks, wraps in both directions and keeps Source offsets", async () => {
  vi.mocked(invoke).mockResolvedValue([]);
  render(<App />);
  fireEvent.click(screen.getByText("Source"));
  const draft =
    "# Heading\n\n**Hello** world.\n\nHello WORLD.\n\n[a.b](./a.md)";
  fireEvent.change(screen.getByLabelText("Markdown source"), {
    target: { value: draft },
  });
  fireEvent.click(screen.getByText("Editor"));
  fireEvent.keyDown(screen.getByLabelText("Document text"), {
    metaKey: true,
    key: "f",
  });
  const input = screen.getByRole("textbox", { name: "Find in document" });
  expect(document.activeElement).toBe(input);
  expect(input.closest("header")?.querySelector("strong")?.textContent).toBe(
    "Heading.md",
  );
  expect(screen.getByRole("status").textContent).toBe("");
  expect(screen.getByRole("button", { name: "File actions" })).toBeTruthy();
  fireEvent.change(input, { target: { value: "hello world" } });
  const active = () =>
    Array.from(document.querySelectorAll(".editor-search-match-active"))
      .map((node) => node.textContent)
      .join("");
  expect(active()).toBe("Hello world");
  expect(screen.getByRole("status").textContent).toBe("1/2");
  act(() => menu({ payload: "find-next" }));
  expect(active()).toBe("Hello WORLD");
  act(() => menu({ payload: "find-previous" }));
  expect(active()).toBe("Hello world");
  fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
  expect(active()).toBe("Hello WORLD");
  expect(document.activeElement).toBe(input);
  fireEvent.keyDown(input, { key: "Enter" });
  expect(active()).toBe("Hello world");
  fireEvent.change(input, { target: { value: "[a.b]" } });
  expect(screen.getByRole("status").textContent).toBe("0/0");
  fireEvent.keyDown(input, { key: "Escape" });
  fireEvent.click(screen.getByText("Source"));
  const field = screen.getByLabelText("Markdown source") as HTMLTextAreaElement;
  expect(field.value).toBe(draft);
  act(() => menu({ payload: "find" }));
  const sourceFind = screen.getByRole("textbox", { name: "Find in document" });
  fireEvent.change(sourceFind, { target: { value: "[a.b]" } });
  expect(screen.getByRole("status").textContent).toBe("1/1");
  fireEvent.change(sourceFind, { target: { value: "WORLD" } });
  fireEvent.click(screen.getByLabelText("Next match"));
  expect(field.selectionStart).toBe(draft.lastIndexOf("WORLD"));
  expect(field.selectionEnd).toBe(field.selectionStart + 5);
  fireEvent.keyDown(sourceFind, { key: "Escape" });
  expect(document.activeElement).toBe(field);
  expect(screen.queryByRole("status")).toBeNull();
  expect(field.value).toBe(draft);
  expect(invoke).not.toHaveBeenCalledWith(
    "save_folder_file",
    expect.anything(),
  );
});

test("search scopes, text snippets, result shortcuts and file paths use separate lookups", async () => {
  const logo = "data:image/png;base64,abc";
  const locations = [
    { id: "a", path: "/Alpha", icon: "🌲" },
    { id: "b", path: "/Beta", icon: logo },
  ];
  localStorage.setItem("workspace", JSON.stringify({ locations }));
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_files") return [];
    const { id, read, query, path } = args as {
      id: string;
      read: boolean;
      query: string;
      path: string;
    };
    if (cmd === "find_files")
      return { entries: [{ path: `guide/${id}.md`, directory: false }] };
    if (cmd !== "folder_files") throw Error(cmd);
    if (read) return { content: `# ${path}\n\nA red fox hides.`, version: "1" };
    return {
      entries: query
        ? [
            {
              path: `${id}.md`,
              directory: false,
              snippet: `A red fox in ${id}`,
            },
          ]
        : [],
    };
  });
  render(<App />);
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByLabelText("Document text")),
  );
  fireEvent.keyDown(window, { key: "F", metaKey: true, shiftKey: true });
  const search = screen.getByRole("searchbox", { name: "Search locations" });
  expect(document.activeElement).toBe(search);
  expect(screen.queryByLabelText("Locations")).toBeNull();
  fireEvent.change(search, { target: { value: "red fox" } });
  expect((await screen.findByTitle("/Alpha/a.md")).textContent).toContain(
    "A red fox in a",
  );
  expect(
    (await screen.findByTitle("/Beta/b.md")).querySelector("mark")?.textContent,
  ).toBe("red fox");
  expect(
    within(screen.getByRole("listbox", { name: "Search results" }))
      .getAllByRole("group").map((item) => item.getAttribute("aria-label")),
  ).toEqual(["/Alpha", "/Beta"]);
  fireEvent.keyDown(search, { key: "ArrowDown" });
  expect(document.activeElement).toBe(search);
  expect(screen.getByTitle("/Beta/b.md").getAttribute("aria-selected")).toBe(
    "true",
  );
  const scope = screen.getByLabelText("Search scope");
  expect(scope.textContent).toBe("All locations");
  expect(
    screen.getByRole("group", { name: "/Beta" }).querySelector("img")?.src,
  ).toBe(logo);
  fireEvent.click(scope);
  const options = within(document.getElementById("md-scope-options")!);
  expect(options.getByTitle("/Alpha").textContent).toBe("🌲Alpha");
  const beta = options.getByTitle("/Beta");
  expect(beta.textContent).toBe("Beta");
  expect(beta.querySelector("img")?.src).toBe(logo);
  fireEvent.click(beta);
  expect(scope.textContent).toBe("Beta");
  expect(scope.querySelector("img")?.src).toBe(logo);
  expect(document.activeElement).toBe(search);
  expect(screen.queryByTitle("/Alpha/a.md")).toBeNull();
  await screen.findByTitle("/Beta/b.md");
  await userEvent.setup().keyboard("{Enter}");
  await waitFor(() =>
    expect(
      document.querySelector(".editor-search-match-active")?.textContent,
    ).toBe("red fox"),
  );
  expect(screen.getByRole("textbox", { name: "Find in document" })).toBe(
    document.activeElement,
  );
  const trail = screen.getByLabelText("Document path");
  expect(trail.closest("header")?.querySelector(".md-find")).toBeTruthy();
  expect(trail.textContent).toContain("b.md");
  expect(within(trail).getByTitle("/Beta").querySelector("img")?.src).toBe(
    logo,
  );
  act(() => menu({ payload: "search" }));
  expect(screen.getByLabelText("Search scope").textContent).toBe("Beta");
  fireEvent.keyDown(window, { key: "p", metaKey: true });
  expect(screen.getByLabelText("Search scope").textContent).toBe(
    "All locations",
  );
  const file = screen.getByRole("searchbox", { name: "Find files" });
  expect(document.activeElement).toBe(file);
  const suggestions = within(
    screen.getByRole("listbox", { name: "Search results" }),
  );
  expect(suggestions.getByText("Recent")).toBeTruthy();
  expect(suggestions.getByRole("option", { selected: true }).title).toBe(
    "/Beta/b.md",
  );
  expect(invoke).not.toHaveBeenCalledWith("find_files", expect.anything());
  fireEvent.click(screen.getByLabelText("Search scope"));
  const fileScopes = within(document.getElementById("md-scope-options")!);
  fireEvent.click(fileScopes.getByTitle("/Alpha"));
  expect(suggestions.queryByRole("option")).toBeNull();
  fireEvent.click(screen.getByLabelText("Search scope"));
  fireEvent.click(fileScopes.getByText("All locations"));
  fireEvent.change(file, { target: { value: "guide/b" } });
  await screen.findByTitle("/Beta/guide/b.md");
  expect(invoke).toHaveBeenCalledWith("find_files", {
    id: "b",
    query: "guide/b",
    titles: false,
  });
  expect(invoke).not.toHaveBeenCalledWith(
    "folder_files",
    expect.objectContaining({ query: "guide/b" }),
  );
  fireEvent.keyDown(file, { key: "Enter" });
  await screen.findByRole("heading", { name: "guide/b.md" });
  expect(
    screen.queryByRole("textbox", { name: "Find in document" }),
  ).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByLabelText("Locations")).toBeNull();
});

test("Documentation view covers recent and pinned files, even without a folder grant", async () => {
  const recent = { root: { id: "loose", path: "/Notes" }, path: "README.md" };
  const pinned = { root: { id: "pin", path: "/Manual" }, path: "01-start.md" };
  localStorage.setItem(
    "workspace",
    JSON.stringify({
      sidebar: true,
      recent: [recent, { ...recent, path: "02-missing-page.md" }],
      pins: [pinned],
    }),
  );
  let heading = "First steps";
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_files") return [];
    if (cmd === "file_title") {
      const { id, path } = args as { id: string; path: string };
      if (id === "pin") return heading;
      if (path === "README.md") return "My project notes";
      throw Error("Missing file");
    }
    if (cmd === "folder_files" && (args as { read: boolean }).read)
      return { content: `# ${heading}`, version: "1" };
    if (cmd === "save_folder_file") {
      heading = "New title";
      return { version: "2" };
    }
    throw Error(cmd);
  });
  const view = render(<App />);
  expect(screen.getByText("README.md")).toBeTruthy();
  expect(invoke).not.toHaveBeenCalledWith("file_title", expect.anything());
  fireEvent.click(screen.getByLabelText("Documentation view"));
  await screen.findByText("My project notes");
  await screen.findByText("First steps");
  expect(screen.getByText("missing page")).toBeTruthy();
  expect(screen.queryByText("README.md")).toBeNull();
  expect(invoke).not.toHaveBeenCalledWith("folder_files", expect.anything());
  view.unmount();
  render(<App />);
  const tree = within(screen.getByLabelText("Locations"));
  expect(
    (await tree.findByText("My project notes")).closest("button")?.title,
  ).toBe("/Notes/README.md");
  fireEvent.click(await tree.findByText("First steps"));
  await screen.findByRole("heading", { name: "First steps" });
  fireEvent.click(screen.getByText("Source"));
  fireEvent.change(screen.getByLabelText("Markdown source"), {
    target: { value: "# New title" },
  });
  await act(async () => menu({ payload: "save" }));
  await tree.findByText("New title");
  expect(localStorage.getItem("workspace")).not.toContain("New title");
  fireEvent.click(tree.getByLabelText("Documentation view"));
  expect(tree.getByText("README.md")).toBeTruthy();
  expect(tree.getByText("01-start.md")).toBeTruthy();
});

test("Documentation view shows titles alongside matching paths in both popup searches", async () => {
  const root = { id: "project", path: "/project" };
  localStorage.setItem(
    "workspace",
    JSON.stringify({ locations: [root], sidebar: true, docs: true }),
  );
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_files" || cmd === "git_repositories") return [];
    const { query, titles } = args as { query: string; titles: boolean };
    return {
      entries: query
        ? [
            {
              path: "guide/README.md",
              directory: false,
              title: titles ? "Installation guide" : undefined,
              snippet: cmd === "folder_files" ? "Search this text" : undefined,
            },
          ]
        : [],
    };
  });
  render(<App />);
  const search = screen.getByRole("button", { name: "Search locations" });
  expect(search.nextElementSibling).toBe(screen.getByLabelText("New document"));
  fireEvent.click(search);
  fireEvent.change(screen.getByRole("searchbox"), {
    target: { value: "text" },
  });
  await screen.findByText("Installation guide");
  expect(screen.getByText("guide/README.md")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Find files" }));
  fireEvent.change(screen.getByRole("searchbox"), {
    target: { value: "readme" },
  });
  await screen.findByText("Installation guide");
  expect(
    screen.getByTitle("/project/guide/README.md").querySelector("mark")
      ?.textContent,
  ).toBe("README");
  fireEvent.keyDown(screen.getByRole("searchbox"), { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByText("Installation guide")).toBeNull();
});

test("desktop locations migrate to paths without widening loose file access", async () => {
  const old = { id: "eb5f4eaa-6e63-4899-a747-4e8c29b79fbb", path: "/Notes" };
  const root = { ...old, id: old.path };
  const pinned = { root: old, path: "Intro.md" };
  const loose = { root: { ...old, id: "loose" }, path: "Other.md" };
  localStorage.setItem(
    "workspace",
    JSON.stringify({
      sidebar: true,
      locations: [{ ...old, icon: "📓" }],
      pins: [pinned],
      recent: [{ ...pinned, scrollTop: 10 }, loose],
      books: [{ id: old.id, path: "book", page: "intro.md" }],
      expanded: { [`${old.id}/folder/book`]: false, Recent: true },
    }),
  );
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_files") return [];
    if (cmd === "restore_locations") return;
    if (cmd === "folder_files" && (args as { id: string }).id === root.path)
      return { entries: [{ path: "Restored.md", directory: false }] };
    throw Error(cmd);
  });
  const view = render(<App />);
  await screen.findByTitle("/Notes/Restored.md");
  expect(invoke).toHaveBeenCalledWith("restore_locations", {
    paths: [old.path],
  });
  expect(screen.queryByLabelText("Reconnect Notes")).toBeNull();
  expect(JSON.parse(localStorage.workspace)).toMatchObject({
    locations: [{ ...root, icon: "📓" }],
    pins: [{ ...pinned, root }],
    recent: [{ ...pinned, root, scrollTop: 10 }, loose],
    books: [{ id: root.id, path: "book", page: "intro.md" }],
  });
  expect(JSON.parse(localStorage.workspace).expanded).toEqual({
    "%2FNotes/folder/book": false,
    Recent: true,
  });
  view.unmount();
  vi.mocked(invoke).mockClear();
  render(<App />);
  await screen.findByTitle("/Notes/Restored.md");
  expect(invoke).not.toHaveBeenCalledWith(
    "restore_locations",
    expect.anything(),
  );
});

test("locations coexist, search independently and survive restart without replacing the draft", async () => {
  let count = 0;
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_files") return [];
    if (cmd === "location_folders") return ["project1", "project2"];
    if (cmd === "file_title") return `File ${(args as { id: string }).id}`;
    if (cmd === "open_folder")
      return { id: String(++count), path: `/project${count}` };
    if (cmd === "folder_files") {
      const { read, id, query } = args as {
        read: boolean;
        id: string;
        query: string;
      };
      if (read) return { content: `# File ${id}`, version: "1" };
      return {
        entries: [
          { path: query ? `match${id}.md` : "README.md", directory: false },
        ],
        truncated: id === "1",
      };
    }
    if (cmd === "disconnect_folder") return;
    throw Error(cmd);
  });
  const view = render(<App />);
  fireEvent.click(screen.getByText("Source"));
  const draft = screen.getByLabelText("Markdown source") as HTMLTextAreaElement;
  fireEvent.change(draft, { target: { value: "keep me" } });
  addLocation();
  await screen.findByText("project1");
  fireEvent.click(screen.getByLabelText("Add location"));
  const folder = screen.getByRole("combobox");
  fireEvent.change(folder, { target: { value: "~/project2" } });
  await screen.findByRole("option", { name: "project2" });
  fireEvent.keyDown(folder, { key: "Enter" });
  expect((folder as HTMLInputElement).value).toBe("~/project2/");
  fireEvent.keyDown(folder, { key: "Enter", metaKey: true });
  expect(invoke).toHaveBeenCalledWith("open_folder", { directory: "~/project2/" });
  await screen.findByTitle("/project2");
  expect(draft.value).toBe("keep me");
  expect(confirm).not.toHaveBeenCalled();
  act(() => menu({ payload: "search" }));
  fireEvent.change(screen.getByRole("searchbox"), {
    target: { value: "word" },
  });
  const popup = within(screen.getByRole("dialog"));
  await popup.findByTitle("/project1/match1.md");
  const match = await popup.findByTitle("/project2/match2.md");
  expect(popup.getByText("Partial results")).toBeTruthy();
  await act(async () => fireEvent.click(match));
  expect(confirm).not.toHaveBeenCalled();
  fireEvent.click(recentDocuments().getByTitle("Switch to keep me.md"));
  await screen.findByDisplayValue("keep me");
  expect(localStorage.workspace).not.toContain("keep me");
  view.unmount();
  render(<App />);
  await screen.findByText("keep me");
  fireEvent.click(await recentDocuments().findByTitle("/project2/match2.md"));
  await screen.findByText("File 2");
  fireEvent.click(await screen.findByTitle("/project1/README.md"));
  await screen.findByText("File 1");
  fireEvent.click(await screen.findByTitle("/project2"));
  const resume = within(await screen.findByLabelText("Continue working"));
  expect(resume.getAllByRole("button")).toHaveLength(1);
  const button = await resume.findByRole("button", { name: "File 2" });
  expect(button.title).toBe("/project2/match2.md");
  fireEvent.click(button);
  await screen.findByText("File 2");
  vi.mocked(confirm).mockResolvedValueOnce(true);
  expect(screen.queryByLabelText("Disconnect project1")).toBeNull();
  fireEvent.click(
    await screen.findByLabelText("Location settings for project1"),
  );
  fireEvent.click(screen.getByLabelText("Disconnect project1"));
  await waitFor(() => expect(screen.queryByText("project1")).toBeNull());
  expect(screen.queryByLabelText("Location settings for project1")).toBeNull();
  expect(screen.getByText("File 2")).toBeTruthy();
});

test("documentation titles, scoped links and breadcrumbs reveal nested files without replacing a draft", async () => {
  const root = { id: "project", path: "/project" };
  const path = "guides/01-install.md";
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "open_folder") return root;
    if (cmd === "incoming_files") return [];
    if (cmd !== "folder_files") throw Error(cmd);
    const request = args as { path: string; read: boolean };
    if (request.read)
      return {
        version: "v1",
        content:
          request.path === "README.md"
            ? "[Install](guides/01-install.md#step-2)"
            : "# Get set\n\n#### Step 2\n\n[Outside](../../other.md)",
      };
    return {
      entries: request.path
        ? [{ path, title: "Installation" }]
        : [
            { path: "guides", directory: true },
            { path: "README.md", title: "Start here" },
          ],
    };
  });
  render(<App />);
  addLocation();
  await screen.findByText("guides");
  fireEvent.click(screen.getByLabelText("Documentation view"));
  fireEvent.click(await screen.findByText("Start here"));
  await screen.findByText("Saved");
  fireEvent.click(screen.getByRole("link", { name: "Install" }));
  await waitFor(() =>
    expect(screen.getByRole("main").getAttribute("aria-busy")).toBe("false"),
  );
  expect(invoke).toHaveBeenCalledWith("folder_files", {
    id: root.id,
    path,
    read: true,
  });
  const heading = await screen.findByRole("heading", { name: "Step 2" });
  await waitFor(() =>
    expect(heading.scrollIntoView).toHaveBeenCalledWith({ block: "start" }),
  );
  expect(
    (await screen.findByText("Installation"))
      .closest("button")
      ?.getAttribute("aria-current"),
  ).toBe("page");
  fireEvent.click(screen.getByRole("link", { name: "Outside" }));
  expect((await screen.findByRole("alert")).textContent).toContain("outside");
  expect(invoke).not.toHaveBeenCalledWith(
    "folder_files",
    expect.objectContaining({ path: "other.md" }),
  );
  fireEvent.click(screen.getByText("Source"));
  const area = screen.getByLabelText("Markdown source") as HTMLTextAreaElement;
  fireEvent.change(area, { target: { value: "unsaved" } });
  act(() => menu({ payload: "search" }));
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "foo" } });
  fireEvent.keyDown(screen.getByRole("searchbox"), { key: "Escape" });
  const trail = within(screen.getByLabelText("Document path"));
  fireEvent.click(trail.getByText("guides"));
  const tree = within(screen.getByLabelText("Locations"));
  await waitFor(() =>
    expect(document.activeElement).toBe(
      tree.getByText("guides").closest("button"),
    ),
  );
  expect(screen.queryByRole("searchbox")).toBeNull();
  fireEvent.click(screen.getByLabelText("Hide locations"));
  fireEvent.click(trail.getByText("project"));
  expect(screen.getByLabelText("Locations")).toBeTruthy();
  act(() => menu({ payload: "search" }));
  const search = screen.getByRole("searchbox") as HTMLInputElement;
  await userEvent.setup().type(search, "page");
  expect(search.value).toBe("page");
  expect(document.activeElement).toBe(search);
  expect(area.value).toBe("unsaved");
  expect(confirm).not.toHaveBeenCalled();
});

test("Command hints match visible rows, skip collapsed children and respect dirty drafts", async () => {
  const root = { id: "project", path: "/project" };
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_files") return [];
    if (cmd === "open_folder") return root;
    if (cmd !== "folder_files") throw Error(cmd);
    const { path, read } = args as { path: string; read: boolean };
    if (read) return { content: `# Reading ${path}`, version: "1" };
    return {
      entries: ["one.md", "two.md"].map((path) => ({ path, directory: false })),
    };
  });
  render(<App />);
  const key = (key: string, extra = {}) =>
    fireEvent.keyDown(window, { key, metaKey: true, ...extra });
  key("e");
  fireEvent.click(screen.getByText("Add location…"));
  fireEvent.click(screen.getByText("Open in Finder…"));
  const tree = within(screen.getByLabelText("Locations"));
  const first = await tree.findByText("one.md");
  const folder = tree.getByTitle("/project");
  const rect = () => new DOMRect(0, 0, 180, 32);
  folder.closest(".md-sidebar-scroll")!.getBoundingClientRect = rect;
  folder.getBoundingClientRect = rect;
  first.closest("button")!.getBoundingClientRect = rect;
  key("Meta");
  await waitFor(() =>
    expect(folder.getAttribute("aria-keyshortcuts")).toBe("Meta+1"),
  );
  expect(first.closest("button")?.getAttribute("aria-keyshortcuts")).toBe(
    "Meta+2",
  );
  expect(screen.getByText("⌘2")).toBeTruthy();
  expect(screen.getByLabelText("Hide locations").dataset.keyHint).toBe("⌘E");
  fireEvent.keyUp(window, { key: "Meta" });
  expect(folder.hasAttribute("aria-keyshortcuts")).toBe(false);
  key("1");
  expect(folder.getAttribute("aria-current")).toBe("location");
  expect(folder.getAttribute("aria-expanded")).toBe("false");
  key("2");
  expect(invoke).not.toHaveBeenCalledWith(
    "folder_files",
    expect.objectContaining({ read: true }),
  );
  key("1");
  expect(folder.getAttribute("aria-expanded")).toBe("true");
  await act(async () => fireEvent.click(screen.getByLabelText("Back to document")));
  const file = (await tree.findByText("one.md")).closest("button")!;
  file.getBoundingClientRect = rect;
  fireEvent.click(screen.getByText("Source"));
  const draft = screen.getByLabelText("Markdown source") as HTMLTextAreaElement;
  fireEvent.change(draft, { target: { value: "unsaved" } });
  vi.mocked(confirm).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  key("2", { shiftKey: true });
  expect(confirm).not.toHaveBeenCalled();
  await act(async () => key("2"));
  expect(draft.value).toBe("unsaved");
  key("Meta");
  await screen.findByText("⌘2");
  key("2");
  await screen.findByText("Reading one.md");
  await screen.findByText("⌘1");
  fireEvent.blur(window);
  expect(screen.queryByText("⌘1")).toBeNull();
  key("e");
  expect(screen.queryByLabelText("Locations")).toBeNull();
});

test("desktop drops keep all locations visible and in order when switching documents", async () => {
  const one = { id: "one", path: "/one" };
  const two = { id: "two", path: "/two" };
  const loose = { root: { id: "loose", path: "/one" }, path: "a.md" };
  let batch: unknown[] = [];
  localStorage.setItem("workspace", JSON.stringify({ sidebar: true }));
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_files") return batch.splice(0);
    if (cmd === "git_repositories") return [];
    if (cmd === "folder_files") {
      const { id, read, path } = args as {
        id: string;
        read: boolean;
        path: string;
      };
      return read
        ? { content: `# Reading ${path}`, version: "1" }
        : { entries: [{ path: id === one.id ? "a.md" : "b.md" }] };
    }
  });
  await act(async () => {
    render(<App />);
  });
  const tree = within(screen.getByLabelText("Locations"));
  expect(tree.getByText("Open file…")).toBeTruthy();
  batch = [{ location: one }, { location: two }, loose];
  await act(async () => menu({ payload: "incoming" }));
  await screen.findByText("Reading a.md");
  expect(tree.queryByText("Open file…")).toBeNull();
  expect(tree.getByLabelText("Collapse one")).toBeTruthy();
  const roots = tree.getAllByLabelText(/^Location settings for /);
  expect(roots).toHaveLength(2);
  fireEvent.click(await tree.findByTitle("/two/b.md"));
  await screen.findByText("Reading b.md");
  expect(tree.getAllByLabelText(/^Location settings for /)).toEqual(roots);
  expect(tree.getByLabelText("Collapse one")).toBeTruthy();
  expect(tree.getByLabelText("Collapse two")).toBeTruthy();
  fireEvent.click(screen.getByText("Source"));
  fireEvent.change(screen.getByLabelText("Markdown source"), {
    target: { value: "Keep my edits" },
  });
  batch = [loose];
  await act(async () => menu({ payload: "incoming" }));
  expect(confirm).not.toHaveBeenCalled();
  await screen.findByText("Reading a.md");
  fireEvent.click(recentDocuments().getByTitle("/two/b.md"));
  await screen.findByDisplayValue("Keep my edits");
});

test("sidebar location drops reorder whole trees without moving files or opening the overview", async () => {
  const one = { id: "one", path: "/one", icon: "🌲" };
  const two = { id: "two", path: "/two" };
  const three = { id: "three", path: "/three" };
  localStorage.setItem(
    "workspace",
    JSON.stringify({ sidebar: true, locations: [one, two, three] }),
  );
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "incoming_files" || cmd === "git_repositories") return [];
    if (cmd === "folder_files") return { entries: [{ path: "a.md" }] };
  });
  render(<App />);
  const tree = screen.getByLabelText("Locations");
  const source = within(tree).getByTitle("/one");
  const child = await within(tree).findByTitle("/two/a.md");
  const hit = vi.fn(() => child);
  document.elementFromPoint = hit;
  tree.setPointerCapture = vi.fn();
  const down = { pointerId: 1, clientX: 30, clientY: 40, button: 0 };
  const over = { ...down, clientY: 140 };
  const saved = () => JSON.parse(localStorage.workspace).locations;
  fireEvent.pointerDown(source, down);
  fireEvent.pointerMove(tree, over);
  expect(child.closest('[data-insert="after"]')).toBeTruthy();
  expect(tree.querySelector("[data-drop]")).toBeNull();
  fireEvent.keyDown(window, { key: "Escape" });
  fireEvent.pointerUp(tree, over);
  expect(tree.querySelector("[data-insert]")).toBeNull();
  expect(saved()).toEqual([one, two, three]);

  fireEvent.pointerDown(source, down);
  fireEvent.pointerMove(tree, over);
  await act(async () => fireEvent.pointerUp(tree, over));
  expect(saved()).toEqual([two, one, three]);
  expect(within(tree).getAllByLabelText(/^Location settings for /)[1].ariaLabel)
    .toBe("Location settings for one");
  expect(within(tree).getByTitle("/two/a.md")).toBe(child);
  expect(screen.queryByLabelText("Location overview")).toBeNull();
  expect(invoke).not.toHaveBeenCalledWith("move_folder_file", expect.anything());
  expect(invoke).not.toHaveBeenCalledWith("save_folder_file", expect.anything());

  await act(async () => fireEvent.keyDown(source, { altKey: true, key: "ArrowUp" }));
  expect(saved()).toEqual([one, two, three]);
});

test("dragging a folder reorders siblings or moves its entire open subtree", async () => {
  const root = { id: "one", path: "/one" };
  const file = { root, path: "guide/Intro.md" };
  const other = { id: "two", path: "/two" };
  localStorage.setItem("workspace", JSON.stringify({
    docs: true, sidebar: true, locations: [root, other], pins: [file],
    sidebarOrder: { "one/guide": ["Intro.md", "more"] },
    pageStyles: { "/one/guide/Intro.md": { size: "Large" } },
  }));
  let guide = "guide";
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_files") return [file];
    if (cmd === "git_repositories") return [];
    if (cmd === "move_folder_file") guide = "archive/guide";
    if (cmd !== "folder_files") return;
    const { id, path, read } = args as { id: string; path: string; read: boolean };
    if (read) return { content: "# Intro", version: "1" };
    const entries = ["archive", guide, `${guide}/more`, `${guide}/Intro.md`]
      .filter((name) => id === root.id && name.split("/").slice(0, -1).join("/") === path)
      .map((path) => ({ path, directory: !path.endsWith(".md") }));
    return { entries };
  });
  render(<App />);
  await screen.findByText("Intro", { selector: "h1" });
  const tree = screen.getByLabelText("Locations");
  const row = (path: string) => within(tree).getByTitle(path);
  const source = row("/one/guide");
  const archive = row("/one/archive");
  tree.setPointerCapture = vi.fn();
  async function drag(from: HTMLElement, to: HTMLElement, y = 116, shiftKey = false) {
    document.elementFromPoint = () => to;
    const down = { pointerId: 1, clientX: 20, clientY: 40, button: 0, shiftKey };
    fireEvent.pointerDown(from, down);
    fireEvent.pointerMove(tree, { ...down, clientY: y });
    await act(async () => fireEvent.pointerUp(tree, { ...down, clientY: y }));
  }
  archive.parentElement!.getBoundingClientRect = () => new DOMRect(0, 100, 200, 32);
  await drag(source, archive, 102);
  expect(JSON.parse(localStorage.workspace).sidebarOrder["one/"]).toEqual(["guide", "archive"]);
  fireEvent.keyDown(source, { altKey: true, key: "ArrowDown" });
  expect(JSON.parse(localStorage.workspace).sidebarOrder["one/"]).toEqual(["archive", "guide"]);
  await drag(source, row("/one/guide/more"));
  await drag(source, row("/two"));
  expect(invoke).not.toHaveBeenCalledWith("move_folder_file", expect.anything());
  await drag(source, archive);
  expect(invoke).toHaveBeenCalledWith("move_folder_file", {
    id: "one", path: "guide", folder: "archive", directory: true,
  });
  const path = "archive/guide/Intro.md";
  expect(JSON.parse(localStorage.workspace)).toMatchObject({
    pins: [{ path }], openDocuments: [{ path }],
    sidebarOrder: { "one/archive/guide": ["Intro.md", "more"] },
    pageStyles: { [`/one/${path}`]: { size: "Large" } },
  });
  await drag(within(tree).getAllByTitle(`/one/${path}`)[0], row("/two"), 116, true);
  expect(invoke).toHaveBeenCalledWith("move_folder_file", {
    id: "one", path, folder: "", destinationId: "two",
  });
  expect(JSON.parse(localStorage.workspace).activeDocument).toBe("/two/Intro.md");
});

test("sidebar menus act on the clicked file, including its draft, without replacing the active document", async () => {
  const root = { id: "one", path: "/one" };
  const current = { root, path: "a.md" };
  let other = "b.md";
  localStorage.workspace = JSON.stringify({
    sidebar: true, locations: [root], sidebarOrder: { "one/": [other, current.path] },
  });
  const print = vi.fn(() => document.title);
  vi.stubGlobal("print", print);
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_files") return [current];
    if (cmd === "git_repositories") return [];
    const request = args as { path: string; read: boolean; newName: string };
    if (cmd === "folder_files") return request.read
      ? { content: `# ${request.path}`, version: "v1" }
      : { entries: [{ path: current.path }, ...(other ? [{ path: other }] : [])] };
    if (cmd === "move_folder_file") other = request.newName;
    if (cmd === "delete_folder_file") other = "";
    if (cmd === "save_folder_file") return { version: "copy" };
  });
  render(<App />);
  await screen.findByRole("heading", { name: current.path });
  const tree = within(screen.getByLabelText("Locations"));
  async function action(path: string, name: string) {
    expect(fireEvent.contextMenu(tree.getAllByTitle(`/one/${path}`)[0])).toBe(false);
    await act(async () => menu({ payload: `sidebar:${name}` }));
  }
  await action(other, "copy");
  expect(invoke).toHaveBeenCalledWith("sidebar_context_menu", { kind: "file", pinned: false });
  expect(invoke).toHaveBeenCalledWith("copy_sidebar_text", { text: "# b.md" });
  await action(other, "pin");
  await action(other, "path");
  expect(invoke).toHaveBeenCalledWith("sidebar_context_menu", { kind: "file", pinned: true });
  expect(invoke).toHaveBeenCalledWith("copy_sidebar_text", { text: "/one/b.md" });
  expect(screen.getByRole("heading", { name: current.path })).toBeTruthy();
  await action(other, "pdf");
  await waitFor(() => expect(print).toHaveReturnedWith("b"));
  fireEvent.click(screen.getByText("Source"));
  fireEvent.change(screen.getByLabelText("Markdown source"), { target: { value: "Unsaved draft" } });
  await action(other, "rename");
  const input = screen.getByLabelText("Filename");
  fireEvent.change(input, { target: { value: "../bad.md" } });
  fireEvent.click(screen.getByText("Rename"));
  expect(invoke).not.toHaveBeenCalledWith("move_folder_file", expect.anything());
  fireEvent.change(input, { target: { value: "new" } });
  await act(async () => fireEvent.click(screen.getByText("Rename")));
  expect(invoke).toHaveBeenCalledWith("move_folder_file", {
    id: root.id, path: "b.md", folder: "", newName: "new.md",
  });
  expect(screen.getByDisplayValue("Unsaved draft")).toBeTruthy();
  expect(JSON.parse(localStorage.workspace).sidebarOrder["one/"]).toEqual(["new.md", "a.md"]);
  await action(other, "duplicate");
  await act(async () => fireEvent.click(screen.getByText("Duplicate")));
  expect(invoke).toHaveBeenCalledWith("save_folder_file", {
    id: root.id, path: "new copy.md", content: "Unsaved draft", version: null,
  });
  vi.mocked(confirm).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  await action(other, "delete");
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining("Unsaved changes"), expect.anything());
  expect(invoke).not.toHaveBeenCalledWith("delete_folder_file", expect.anything());
  await action(other, "delete");
  expect(invoke).toHaveBeenCalledWith("delete_folder_file", { id: root.id, path: "new.md", version: "v1" });
  expect(tree.queryByTitle("/one/new.md")).toBeNull();
  expect(JSON.parse(localStorage.workspace).pins).toEqual([]);
  expect(screen.getByRole("region", { name: "new copy.md" })).toBeTruthy();
});

test("folder, location and loose-file menus use the clicked row’s grant", async () => {
  const root = { id: "one", path: "/one" };
  const loose = { root: { id: "picked", path: "/outside" }, path: "loose.md" };
  localStorage.workspace = JSON.stringify({ sidebar: true, locations: [root], recent: [loose] });
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "incoming_files" || cmd === "git_repositories") return [];
    if (cmd === "folder_files") return { entries: [{ path: "docs", directory: true }] };
  });
  render(<App />);
  const tree = within(screen.getByLabelText("Locations"));
  const folder = await tree.findByTitle("/one/docs");
  fireEvent.contextMenu(tree.getByTitle("/outside/loose.md"));
  expect(invoke).toHaveBeenCalledWith("sidebar_context_menu", { kind: "loose", pinned: false });
  await act(async () => menu({ payload: "sidebar:finder" }));
  expect(invoke).toHaveBeenCalledWith("show_in_finder", { id: "picked", path: "loose.md" });
  fireEvent.contextMenu(tree.getByTitle("/one"));
  expect(invoke).toHaveBeenCalledWith("sidebar_context_menu", { kind: "location", pinned: false });
  await act(async () => menu({ payload: "sidebar:settings" }));
  fireEvent.click(screen.getByLabelText("Close location settings"));
  fireEvent.contextMenu(folder);
  expect(invoke).toHaveBeenCalledWith("sidebar_context_menu", { kind: "folder", pinned: false });
  await act(async () => menu({ payload: "sidebar:new-csv" }));
  expect(within(screen.getByRole("dialog")).getByText("/one/docs")).toBeTruthy();
});

test("a sidebar move keeps the dirty draft, pin and next save on the new path", async () => {
  const root = { id: "one", path: "/one" };
  const file = { root, path: "a.md" };
  const folder = "docs/guide";
  localStorage.setItem("beepky.frames./one/a.md", "[42]");
  localStorage.setItem(
    "workspace",
    JSON.stringify({
      sidebar: true,
      locations: [root, { id: "two", path: "/two" }],
      pins: [{ ...file, root: { id: "finder", path: root.path } }],
    }),
  );
  let path = file.path;
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_files") return [file];
    if (cmd === "git_repositories") return [];
    if (cmd === "folder_files") {
      const request = args as { path: string; read: boolean };
      if (request.read) return { content: "# Original", version: "1" };
      return {
        entries: [
          ...(!request.path
            ? [{ path: "docs", compactPath: folder, directory: true }]
            : []),
          ...((path === file.path ? !request.path : request.path === folder)
            ? [{ path }]
            : []),
        ],
      };
    }
    if (cmd === "move_folder_file") path = `${folder}/a.md`;
    if (cmd === "save_folder_file") return { version: "2" };
  });
  render(<App />);
  await screen.findByText("Original");
  fireEvent.click(screen.getByText("Source"));
  fireEvent.change(screen.getByLabelText("Markdown source"), {
    target: { value: "Unsaved" },
  });
  const tree = screen.getByLabelText("Locations");
  const source = within(tree)
    .getByText("Pinned")
    .closest("details")!
    .querySelector<HTMLElement>('[title="/one/a.md"]')!;
  const destination = within(tree).getByTitle("/one/docs/guide");
  const row = destination.parentElement!;
  const hit = vi.fn(() => within(tree).getByTitle("/two"));
  document.elementFromPoint = hit;
  tree.setPointerCapture = vi.fn();
  const down = { pointerId: 1, clientX: 20, clientY: 40, button: 0 };
  const over = { ...down, clientY: 90 };
  fireEvent.pointerDown(source, down);
  fireEvent.pointerMove(tree, over);
  expect(hit().parentElement!.dataset.drop).toBe("Copy saved file");
  await act(async () => fireEvent.pointerUp(tree, over));
  expect(invoke).toHaveBeenCalledWith("save_folder_file", {
    id: "two",
    path: "a.md",
    content: "# Original",
    version: null,
  });
  expect(screen.getByDisplayValue("Unsaved")).toBeTruthy();
  expect(invoke).not.toHaveBeenCalledWith(
    "move_folder_file",
    expect.anything(),
  );
  hit.mockReturnValue(destination);
  fireEvent.pointerDown(source, down);
  fireEvent.pointerMove(tree, over);
  expect(row.dataset.drop).toBe("Move here");
  fireEvent.keyDown(window, { key: "Escape" });
  fireEvent.pointerUp(tree, over);
  expect(row.dataset.drop).toBeUndefined();
  expect(invoke).not.toHaveBeenCalledWith(
    "move_folder_file",
    expect.anything(),
  );
  fireEvent.pointerDown(source, down);
  fireEvent.pointerMove(tree, over);
  await act(async () => fireEvent.pointerUp(tree, over));
  expect(invoke).toHaveBeenCalledWith("move_folder_file", {
    id: root.id,
    path: "a.md",
    folder,
  });
  const moved = within(tree).getAllByTitle("/one/docs/guide/a.md");
  expect(moved).toHaveLength(2);
  for (const row of moved) {
    expect(row.getAttribute("aria-current")).toBe("page");
    expect(row.getAttribute("aria-description")).toBe("Unsaved changes");
  }
  expect(localStorage.getItem("beepky.frames./one/a.md")).toBeNull();
  expect(localStorage.getItem(`beepky.frames./one/${path}`)).toBe("[42]");
  expect(JSON.parse(localStorage.getItem("workspace")!).recent[0].path).toBe(
    path,
  );
  expect(screen.getByDisplayValue("Unsaved")).toBeTruthy();
  await act(async () => menu({ payload: "save" }));
  expect(tree.querySelector('[aria-description="Unsaved changes"]')).toBeNull();
  expect(invoke).toHaveBeenCalledWith("save_folder_file", {
    id: root.id,
    path,
    content: "Unsaved",
    version: "1",
  });
});

test("native drops copy into the exact hovered location, not the editor or another root", async () => {
  const one = { id: "one", path: "/one" };
  const two = { id: "two", path: "/two" };
  const position = { x: 65, y: 120 };
  const loose = { root: { id: "os", path: "/os" }, path: "from.md" };
  let batch: unknown[] = [];
  localStorage.setItem(
    "workspace",
    JSON.stringify({ sidebar: true, locations: [one, two] }),
  );
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_files") return batch.splice(0);
    if (cmd === "git_repositories") return [];
    if (cmd === "folder_files")
      return (args as { read: boolean }).read
        ? { content: "# Dropped", version: "1" }
        : { entries: [] };
  });
  await act(async () => {
    render(<App />);
  });
  const destination = screen.getByTitle("/two");
  const hit = vi.fn(() => destination);
  document.elementFromPoint = hit;
  const payload = { position, paths: ["/os/from.md"] };
  dragEvents.get("tauri://drag-enter")!({ payload });
  expect(destination.parentElement!.dataset.drop).toBe("Copy here");
  dragEvents.get("tauri://drag-drop")!({ payload });
  hit.mockReturnValue(screen.getByTitle("/one"));
  dragEvents.get("tauri://drag-drop")!({
    payload: { position, paths: ["/os/image.png", "/os/b.md"] },
  });
  batch = [
    { ...loose, position },
    { error: "Not a document", position },
    { ...loose, path: "b.md", position },
  ];
  await act(async () => menu({ payload: "incoming" }));
  expect(invoke).toHaveBeenCalledWith("save_folder_file", {
    id: two.id,
    path: "from.md",
    content: "# Dropped",
    version: null,
  });
  expect(invoke).toHaveBeenCalledWith("save_folder_file", {
    id: one.id,
    path: "b.md",
    content: "# Dropped",
    version: null,
  });
  expect(screen.queryByText("Dropped")).toBeNull();
  expect(destination.parentElement!.dataset.drop).toBeUndefined();
  batch = [loose];
  await act(async () => menu({ payload: "incoming" }));
  await screen.findByText("Dropped");
});

test("sidebar disclosures survive navigation, hiding, parent collapse and restart", async () => {
  const root = { id: "one", path: "/one" };
  const other = { id: "two", path: "/two" };
  localStorage.setItem(
    "workspace",
    JSON.stringify({
      sidebar: true,
      locations: [root, other],
      pins: [{ root, path: "guides/b.md" }],
      recent: [{ root: other, path: "old.md" }],
    }),
  );
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_files") return [];
    if (cmd !== "folder_files") throw Error(cmd);
    const { path, read } = args as { path: string; read: boolean };
    if (read) return { content: `# Reading ${path}`, version: "1" };
    return {
      entries: path
        ? [{ path: "guides/a.md" }, { path: "guides/b.md" }]
        : [{ path: "guides", directory: true }],
    };
  });
  const view = render(<App />);
  const tree = () => within(screen.getByLabelText("Locations"));
  await tree().findByTitle("/two/guides");
  expect(tree().getAllByText(/^(Pinned|Recent|Locations)$/).map((el) => el.textContent))
    .toEqual(["Pinned", "Recent", "Locations"]);
  expect(tree().queryByText("Show all")).toBeNull();
  fireEvent.click(tree().getByLabelText("Collapse two"));
  const guides = await tree().findByTitle("/one/guides");
  const row = within(guides.parentElement!);
  const disclosure = row.getByLabelText("Expand guides");
  const closed = disclosure.querySelector(".md-folder-icon")!.innerHTML;
  fireEvent.click(guides);
  const page = await tree().findByTitle("/one/guides/a.md");
  expect(row.getByLabelText("Collapse guides")).toBe(disclosure);
  expect(disclosure.querySelector(".md-folder-icon")!.innerHTML).not.toBe(closed);
  expect(guides.querySelector("svg")).toBeNull();
  expect(page.querySelector("svg")).toBeTruthy();
  fireEvent.click(page);
  await screen.findByText("Reading guides/a.md");
  fireEvent.click(tree().getByLabelText("Expand two"));
  fireEvent.click(await tree().findByTitle("/two/guides"));
  const send = async (payload: string) => act(async () => menu({ payload }));
  await send("new-csv");
  expect(screen.getByRole("dialog").textContent).toContain("/two/guides");
  fireEvent.click(screen.getByText("Cancel"));
  fireEvent.click(tree().getByLabelText("Collapse two"));
  await act(async () => fireEvent.click(tree().getByTitle("/one/guides/a.md")));
  await send("new");
  expect(within(screen.getByLabelText("Document path")).getByTitle("/one/guides")).toBeTruthy();
  await send("close-tab");
  fireEvent.click(tree().getByTitle("/one/guides"));
  fireEvent.click(tree().getByTitle("/one/guides/b.md"));
  await screen.findByText("Reading guides/b.md");
  expect(tree().getByTitle("/one/guides").getAttribute("aria-expanded")).toBe(
    "false",
  );
  fireEvent.click(
    within(screen.getByLabelText("Document path")).getByText("guides"),
  );
  fireEvent.click(tree().getByLabelText("Collapse one"));
  fireEvent.click(tree().getByText("Recent"));
  fireEvent.click(tree().getByText("Pinned"));
  expect(tree().queryByText("Open documents")).toBeNull();
  fireEvent.click(screen.getByLabelText("Hide locations"));
  fireEvent.click(screen.getByLabelText("Show locations"));
  const space = tree().getByLabelText("Expand one");
  const closedSpace = space.querySelector(".md-space-icon")!.innerHTML;
  fireEvent.click(space);
  expect(space.querySelector(".md-space-icon")!.innerHTML).not.toBe(closedSpace);
  await tree().findByTitle("/one/guides/a.md");
  view.unmount();
  render(<App />);
  await screen.findByText("Reading guides/b.md");
  await tree().findByRole("button", {
    name: "a.md",
    description: "/one/guides/a.md",
  });
  expect(tree().getByLabelText("Expand two")).toBeTruthy();
  for (const group of ["Pinned", "Recent"])
    expect(tree().getByText(group).closest("details")!.open).toBe(false);
});

test("shrinking to one pane keeps the draft visible and preserves the wide sidebar", async () => {
  localStorage.setItem("workspace", JSON.stringify({ sidebar: true }));
  vi.mocked(invoke).mockResolvedValue([]);
  const resize = (width: number) => {
    vi.stubGlobal("innerWidth", width);
    fireEvent(window, new Event("resize"));
  };
  render(<App />);
  fireEvent.click(screen.getByText("Source"));
  const editor = screen.getByLabelText("Markdown source");
  fireEvent.change(editor, { target: { value: "Unsaved draft" } });
  expect(screen.getByLabelText("Locations")).toBeTruthy();
  resize(759);
  expect(screen.queryByLabelText("Locations")).toBeNull();
  expect(screen.getByDisplayValue("Unsaved draft")).toBe(editor);
  fireEvent.click(screen.getByLabelText("Show locations"));
  expect(screen.getByLabelText("Locations")).toBeTruthy();
  resize(760);
  expect(screen.getByLabelText("Locations")).toBeTruthy();
  fireEvent.click(screen.getByLabelText("Hide locations"));
  resize(1100);
  expect(screen.getByLabelText("Locations")).toBeTruthy();
  resize(900);
  expect(screen.queryByLabelText("Locations")).toBeNull();
  resize(480);
  expect(screen.queryByLabelText("Locations")).toBeNull();
  resize(1024);
  fireEvent.click(screen.getByLabelText("Hide locations"));
  resize(480);
  fireEvent.click(screen.getByLabelText("Show locations"));
  resize(1024);
  expect(screen.queryByLabelText("Locations")).toBeNull();
  expect(screen.getByDisplayValue("Unsaved draft")).toBe(editor);
});

test("the sidebar remembers its width and filters empty folders by default", async () => {
  const root = { id: "project", path: "/project" };
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_files") return [];
    if (cmd === "open_folder") return root;
    if (cmd !== "folder_files") throw Error(cmd);
    const { hideEmpty } = args as { hideEmpty: boolean };
    return {
      entries: (hideEmpty ? ["docs"] : ["docs", "assets"]).map((path) => ({
        path,
        directory: true,
      })),
    };
  });
  const view = render(<App />);
  addLocation();
  await screen.findByText("docs");
  expect(screen.queryByText("assets")).toBeNull();
  const filter = screen.getByLabelText("Hide empty folders");
  expect(filter.getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(filter);
  await screen.findByText("assets");
  const divider = screen.getByRole("separator", { name: "Resize sidebar" });
  fireEvent.keyDown(divider, { key: "ArrowRight" });
  expect(divider.getAttribute("aria-valuenow")).toBe("298");
  view.unmount();
  render(<App />);
  await screen.findByText("assets");
  const restored = screen.getByLabelText("Resize sidebar");
  expect(restored.getAttribute("aria-valuenow")).toBe("298");
  fireEvent.doubleClick(restored);
  expect(restored.getAttribute("aria-valuenow")).toBe("288");
  fireEvent.click(
    screen.getByTitle("Hide folders without Markdown, MDX, CSV or Canvas files"),
  );
  await waitFor(() => expect(screen.queryByText("assets")).toBeNull());
});

test("compact folders open real paths and reveal skipped breadcrumbs in the sidebar", async () => {
  const root = { id: "project", path: "/project" };
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_files") return [];
    if (cmd === "open_folder") return root;
    if (cmd !== "folder_files") throw Error(cmd);
    const { path, read, hideEmpty } = args as {
      path: string;
      read: boolean;
      hideEmpty: boolean;
    };
    if (read) return { content: "# Post", version: "1" };
    if (!path)
      return {
        entries: [
          {
            path: "src",
            directory: true,
            compactPath: hideEmpty ? "src/content" : undefined,
          },
          { path: "other", directory: true, compactPath: "other/docs" },
          { path: "docs", directory: true },
        ],
      };
    if (path === "src")
      return { entries: [{ path: "src/content", directory: true }] };
    if (path === "src/content")
      return {
        entries: ["blog", "draft"].map((name) => ({
          path: `src/content/${name}`,
          directory: true,
        })),
      };
    return {
      entries: [
        {
          path: `${path}/post.md`,
          directory: false,
          title: "The entire title of the post",
        },
      ],
    };
  });
  render(<App />);
  addLocation();
  const tree = within(screen.getByLabelText("Locations"));
  const content = await tree.findByTitle("/project/src/content");
  expect(tree.queryByText("src")).toBeNull();
  expect(tree.getByText("other")).toBeTruthy();
  fireEvent.click(content);
  fireEvent.click(await tree.findByText("blog"));
  await tree.findByText("draft");
  fireEvent.click(screen.getByLabelText("Documentation view"));
  fireEvent.click(await tree.findByText("The entire title of the post"));
  await screen.findByText("Post");
  fireEvent.click(content);
  fireEvent.click(
    within(screen.getByLabelText("Document path")).getByText("src"),
  );
  expect(document.activeElement).toBe(content);
  expect(content.getAttribute("aria-expanded")).toBe("true");
  fireEvent.click(screen.getByTitle("Show all folders"));
  await tree.findByText("src");
  expect(screen.getByText("Post")).toBeTruthy();
});

test("a new location offers styles and Git without opening its only README", async () => {
  const root = { id: "notes", path: "/Notes" };
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "open_folder") return root;
    if (cmd === "git_repositories") return [[root.id, false]];
    if (cmd === "file_title") return "Introduction";
    if (cmd === "folder_files")
      return (args as { read: boolean }).read
        ? { content: "# Introduction", version: "1" }
        : { entries: [{ path: "ReadMe.mdx", directory: false }] };
    return [];
  });
  render(<App />);
  addLocation();
  const tree = within(screen.getByLabelText("Locations"));
  const readme = await tree.findByTitle("/Notes/ReadMe.mdx");
  expect(tree.getByLabelText("Collapse Notes")).toBeTruthy();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByText("Trust Git…")).toBeTruthy();
  choose("Writing style", "Editorial");
  expect(JSON.parse(localStorage.workspace).locationStyles[root.path]).toMatchObject({
    typeface: "Source Serif 4",
  });
  await act(async () => menu({ payload: "save" }));
  expect(invoke).not.toHaveBeenCalledWith("save_destination", expect.anything());
  expect(invoke).not.toHaveBeenCalledWith("folder_files", expect.objectContaining({ read: true }));
  fireEvent.click(readme);
  await screen.findByDisplayValue("# Introduction");
  expect(readme.getAttribute("aria-current")).toBe("page");
  fireEvent.click(tree.getByTitle(root.path));
  const home = within(await screen.findByLabelText("Location overview"));
  expect(home.queryByText("Writing space")).toBeNull();
  await home.findByText("Introduction");
  expect(home.queryByText("ReadMe.mdx")).toBeNull();
  expect(invoke).not.toHaveBeenCalledWith("project_git", expect.anything());
});

test("folder names open only their own README, while disclosure, search and drafts stay independent", async () => {
  const root = { id: "project", path: "/project" };
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "open_folder") return root;
    if (cmd === "incoming_files") return [];
    if (cmd !== "folder_files") throw Error(cmd);
    const { path, read, query } = args as {
      path: string;
      read: boolean;
      query: string;
    };
    if (read) return { content: `# Reading ${path}`, version: "1" };
    if (query)
      return {
        entries: [{ path: "manual/ReadMe.markdown", directory: false }],
      };
    if (!path)
      return {
        entries: [
          { path: "manual", directory: true },
          { path: "README.md", directory: false },
        ],
      };
    if (path === "manual")
      return {
        entries: [
          { path: "manual/ReadMe.markdown", directory: false },
          { path: "manual/notes", directory: true },
        ],
      };
    return { entries: [{ path: "manual/notes/README.md", directory: false }] };
  });
  render(<App />);
  addLocation();
  const tree = within(screen.getByLabelText("Locations"));
  const folder = await tree.findByTitle("/project/manual");
  expect(tree.getByText("README.md")).toBeTruthy();
  fireEvent.click(folder);
  await screen.findByText("Reading manual/ReadMe.markdown");
  expect(folder.getAttribute("aria-current")).toBe("page");
  expect(tree.queryByText("ReadMe.markdown")).toBeNull();
  fireEvent.click(tree.getByLabelText("Expand notes"));
  await waitFor(() =>
    expect(tree.queryByLabelText("Collapse notes")).toBeNull(),
  );
  expect(invoke).not.toHaveBeenCalledWith(
    "folder_files",
    expect.objectContaining({ path: "manual/notes/README.md", read: true }),
  );
  fireEvent.click(tree.getByTitle("/project/manual/notes"));
  await screen.findByText("Reading manual/notes/README.md");
  fireEvent.click(screen.getByText("Source"));
  const area = screen.getByLabelText("Markdown source") as HTMLTextAreaElement;
  fireEvent.change(area, { target: { value: "keep this" } });
  fireEvent.click(tree.getByLabelText("Collapse manual"));
  fireEvent.click(tree.getByLabelText("Expand manual"));
  expect(confirm).not.toHaveBeenCalled();
  await act(async () => fireEvent.click(folder));
  expect(confirm).not.toHaveBeenCalled();
  expect(
    tree.getByTitle("/project/manual/notes").getAttribute("aria-description"),
  ).toBe("Unsaved changes");
  fireEvent.click(
    recentDocuments().getByTitle("/project/manual/notes/README.md"),
  );
  await screen.findByDisplayValue("keep this");
  act(() => menu({ payload: "search" }));
  fireEvent.change(screen.getByRole("searchbox"), {
    target: { value: "readme" },
  });
  await screen.findByText("manual/ReadMe.markdown");
});

test("four Markdown siblings select the book and show titled navigation beside the document", async () => {
  vi.stubGlobal("innerWidth", 1800);
  const root = { id: "project", path: "/project" };
  const pages = ["10.md", "03.md", "01.md", "02.markdown"];
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "open_folder") return root;
    if (cmd === "incoming_files") return [];
    if (cmd !== "folder_files") throw Error(cmd);
    const { path, read, titles } = args as {
      path: string;
      read: boolean;
      titles: boolean;
    };
    if (read) return { content: `# Reading ${path}`, version: "1" };
    if (path === "chapters/examples")
      return {
        entries: [
          { path: "chapters/examples/01-quick-start.md", directory: false },
        ],
      };
    return {
      entries: path
        ? [
            ...pages.map((name, i) => ({
              path: `chapters/${name}`,
              directory: false,
              date: [
                "2025-04-04T20:00:00-05:00",
                "2025-04-05",
                "invalid",
                undefined,
              ][i],
              modified: i + 1,
              title: titles
                ? ["Appendix", "Review", "Introduction", "Setup"][i]
                : undefined,
            })),
            { path: "chapters/examples", directory: true },
          ]
        : [
            { path: "chapters", directory: true },
            ...pages.slice(0, 3).map((path) => ({ path, directory: false })),
          ],
    };
  });
  render(<App />);
  addLocation();
  fireEvent.click(await screen.findByTitle("/project/01.md"));
  await screen.findByText("Reading 01.md");
  expect(screen.queryByLabelText("Documentation")).toBeNull();
  const tree = within(screen.getByLabelText("Locations"));
  const folder = tree.getByTitle("/project/chapters");
  fireEvent.click(folder);
  fireEvent.click(await tree.findByTitle("/project/chapters/01.md"));
  const navigation = () => within(screen.getByLabelText("Documentation"));
  await screen.findByText("Introduction");
  expect(tree.queryByLabelText("Documentation")).toBeNull();
  expect(folder.getAttribute("aria-current")).toBe("location");
  expect(
    tree.getByLabelText("Expand chapters").getAttribute("aria-expanded"),
  ).toBe("false");
  const closedBook = tree.getByLabelText("Expand chapters").querySelector(".md-book-icon")!.innerHTML;
  expect(tree.getByLabelText("Collapse project").getAttribute("aria-expanded")).toBe(
    "true",
  );
  function pageNames() {
    return navigation()
      .getAllByRole("button")
      .filter((button) => button.hasAttribute("data-nav-item"))
      .map((button) => button.textContent);
  }
  expect(pageNames()).toEqual(["Introduction", "Setup", "Review", "Appendix", "examples"]);
  expect(
    navigation().getByRole("button", { current: "page" }).textContent,
  ).toBe("Introduction");
  const appendix = navigation().getByText("Appendix");
  function sort(value: string) {
    fireEvent.change(navigation().getByLabelText("Sort book pages"), {
      target: { value },
    });
    return pageNames();
  }
  expect(sort("title")).toEqual([
    "Appendix",
    "examples",
    "Introduction",
    "Review",
    "Setup",
  ]);
  expect(sort("oldest")).toEqual([
    "Review",
    "Appendix",
    "Introduction",
    "Setup",
    "examples",
  ]);
  expect(sort("newest")).toEqual([
    "Appendix",
    "Review",
    "Setup",
    "Introduction",
    "examples",
  ]);
  const iconReads = () =>
    vi
      .mocked(invoke)
      .mock.calls.filter(
        ([cmd, args]) =>
          cmd === "file_icon_header" &&
          (args as { path: string }).path === "chapters/10.md",
      ).length;
  const before = iconReads();
  fireEvent.click(navigation().getByText("Setup"));
  await screen.findByText("Reading chapters/02.markdown");
  expect(
    (navigation().getByLabelText("Sort book pages") as HTMLSelectElement).value,
  ).toBe("newest");
  expect(navigation().getByText("Appendix")).toBe(appendix);
  expect(iconReads()).toBe(before);
  fireEvent.click(screen.getByText("Source"));
  const draft = screen.getByLabelText("Markdown source") as HTMLTextAreaElement;
  fireEvent.change(draft, { target: { value: "# Chapter\n\n## Section" } });
  const outline = () =>
    screen.queryByRole("navigation", { name: "Table of contents" });
  const zen = { key: "Escape", shiftKey: true };
  expect(outline()).toBeTruthy();
  fireEvent.keyDown(draft, zen);
  expect(screen.queryByLabelText("Documentation")).toBeNull();
  expect(outline()).toBeNull();
  expect(screen.getByLabelText("Locations")).toBeTruthy();
  fireEvent.keyDown(draft, { ...zen, repeat: true });
  fireEvent.keyDown(draft, { key: "Escape" });
  expect(outline()).toBeNull();
  fireEvent.keyDown(draft, zen);
  expect(navigation().getByText("Appendix")).toBe(appendix);
  expect(outline()).toBeTruthy();
  fireEvent.click(screen.getByLabelText("Hide outline"));
  fireEvent.keyDown(draft, zen);
  expect(screen.queryByLabelText("Expand page outline")).toBeNull();
  fireEvent.click(screen.getByText("Exit zen mode"));
  expect(screen.getByLabelText("Expand page outline")).toBeTruthy();
  fireEvent.change(draft, { target: { value: "unsaved" } });
  await act(async () =>
    fireEvent.click(navigation().getByText("Introduction")),
  );
  expect(confirm).not.toHaveBeenCalled();
  expect(
    navigation().getByRole("button", { current: "page" }).textContent,
  ).toBe("Introduction");
  fireEvent.click(navigation().getByText("Setup"));
  await screen.findByText("unsaved");
  fireEvent.click(navigation().getByText("Appendix"));
  await screen.findByText("Reading chapters/10.md");
  fireEvent.click(tree.getByLabelText("Expand chapters"));
  const openBook = tree.getByLabelText("Collapse chapters");
  expect(openBook.getAttribute("aria-expanded")).toBe("true");
  expect(openBook.querySelector(".md-book-icon")!.innerHTML).not.toBe(closedBook);
  act(() => menu({ payload: "sidebar" }));
  fireEvent.click(navigation().getByText("examples"));
  fireEvent.click(await navigation().findByText("quick start"));
  await screen.findByText("Reading chapters/examples/01-quick-start.md");
  expect(
    (await navigation().findByRole("button", { current: "page" })).textContent,
  ).toBe("quick start");
  fireEvent.click(navigation().getByText("Review"));
  await screen.findByText("Reading chapters/03.md");
  await navigation().findByText("quick start");
  expect(screen.queryByLabelText("Locations")).toBeNull();
  act(() => menu({ payload: "sidebar" }));
  await within(screen.getByLabelText("Locations")).findByLabelText(
    "Collapse chapters",
  );
  expect(
    JSON.stringify(JSON.parse(localStorage.getItem("workspace")!).recent),
  ).not.toContain("entries");
});

test("a book's README links and subsection names keep its navigation until a link leaves the book", async () => {
  const root = { id: "project", path: "/project" };
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_files") return [];
    if (cmd === "open_folder") return root;
    if (cmd !== "folder_files") throw Error(cmd);
    const { path, read } = args as { path: string; read: boolean };
    if (read)
      return {
        content:
          path === "docs/README.md"
            ? "[Start](guide/intro.md)"
            : path === "docs/guide/README.md"
              ? "[Leave](../../docs-extra/other.md)"
              : `# Reading ${path}`,
        version: "1",
      };
    if (!path)
      return {
        entries: [
          { path: "docs", directory: true },
          { path: "docs-extra", directory: true },
        ],
      };
    const names =
      path === "docs"
        ? ["README.md", "usage.md", "api.md", "faq.md", "guide"]
        : path === "docs/guide"
          ? ["README.md", "intro.md"]
          : ["other.md"];
    return {
      entries: names.map((name) => ({
        path: `${path}/${name}`,
        directory: name === "guide",
      })),
    };
  });
  render(<App />);
  addLocation();
  fireEvent.click(await screen.findByTitle("/project/docs"));
  const docs = () => within(screen.getByLabelText("Documentation"));
  const current = () => docs().findByRole("button", { current: "page" });
  await screen.findByLabelText("Documentation");
  expect((await current()).textContent).toBe("docs");
  fireEvent.click(screen.getByRole("link", { name: "Start" }));
  await screen.findByText("Reading docs/guide/intro.md");
  expect((await current()).textContent).toBe("intro");
  fireEvent.click(docs().getByText("guide"));
  const leave = await screen.findByRole("link", { name: "Leave" });
  expect((await current()).textContent).toBe("guide");
  expect(docs().queryByText("README")).toBeNull();
  fireEvent.click(leave);
  await screen.findByText("Reading docs-extra/other.md");
  expect(screen.queryByLabelText("Documentation")).toBeNull();
});

test("books survive navigation and restart, resume a subsection and fall back when a page moves", async () => {
  const root = { id: "project", path: "/project" };
  let pages = ["03.md", "index.md", "02.md", "04.md"];
  let appendix = true;
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_files") return [];
    if (cmd === "open_folder") return root;
    if (cmd === "disconnect_folder") return;
    if (cmd === "save_folder_file") return { version: "created" };
    if (cmd !== "folder_files") throw Error(cmd);
    const { path, read } = args as { path: string; read: boolean };
    if (read) return { content: `# Reading ${path}`, version: "1" };
    if (!path)
      return {
        entries: [
          { path: "manual", directory: true },
          { path: "other.md", directory: false },
        ],
      };
    if (path === "manual/appendix")
      return {
        entries: appendix
          ? [{ path: "manual/appendix/index.md", directory: false }]
          : [],
      };
    return {
      entries: [
        ...pages.map((page) => ({ path: `manual/${page}`, directory: false })),
        { path: "manual/appendix", directory: true },
      ],
    };
  });
  const view = render(<App />);
  addLocation();
  fireEvent.click(await screen.findByTitle("/project/manual"));
  fireEvent.click(await screen.findByTitle("/project/manual/02.md"));
  const docs = within(await screen.findByLabelText("Documentation"));
  fireEvent.click(docs.getByText("appendix"));
  fireEvent.click(await docs.findByTitle("/project/manual/appendix/index.md"));
  await screen.findByText("Reading manual/appendix/index.md");
  fireEvent.click(screen.getByLabelText("Show locations"));
  const tree = within(screen.getByLabelText("Locations"));
  fireEvent.click(await tree.findByTitle("/project/other.md"));
  await screen.findByText("Reading other.md");
  expect(
    tree.getByLabelText("Expand manual").querySelector(".md-book-icon"),
  ).toBeTruthy();
  view.unmount();
  pages = ["02.md", "index.md"];
  render(<App />);
  await screen.findByText("Reading other.md");
  const manual = await screen.findByTitle("/project/manual");
  expect(manual.parentElement!.querySelector(".md-book-icon")).toBeTruthy();
  fireEvent.click(screen.getByText("Source"));
  const draft = screen.getByLabelText("Markdown source") as HTMLTextAreaElement;
  fireEvent.change(draft, { target: { value: "still writing" } });
  await act(async () => fireEvent.click(manual));
  expect(confirm).not.toHaveBeenCalled();
  await screen.findByText("Reading manual/appendix/index.md");
  expect(screen.getByLabelText("Documentation")).toBeTruthy();
  await act(async () => menu({ payload: "new" }));
  await act(async () => menu({ payload: "save" }));
  await screen.findByTitle("/project/manual/appendix/Untitled.md");
  appendix = false;
  fireEvent.click(
    within(screen.getByLabelText("Locations")).getByTitle("/project/manual"),
  );
  await screen.findByText("Reading manual/index.md");
  expect(
    within(screen.getByLabelText("Documentation")).getByRole("button", {
      current: "page",
    }).textContent,
  ).toBe("index");
  expect(JSON.parse(localStorage.getItem("workspace")!).books).toEqual([
    { id: "project", path: "manual", page: "manual/index.md" },
  ]);
  fireEvent.click(screen.getByLabelText("Show locations"));
  fireEvent.click(screen.getByLabelText("Location settings for project"));
  vi.mocked(confirm).mockResolvedValueOnce(true);
  fireEvent.click(screen.getByLabelText("Disconnect project"));
  await waitFor(() =>
    expect(JSON.parse(localStorage.getItem("workspace")!).books).toEqual([]),
  );
  expect(JSON.parse(localStorage.getItem("workspace")!).expanded).toEqual({});
});

test("search uses the full parent folder for book order, not the matching subset", async () => {
  const root = { id: "project", path: "/project" };
  localStorage.setItem(
    "workspace",
    JSON.stringify({ locations: [root], sidebar: true, docs: true }),
  );
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_files") return [];
    if (cmd !== "folder_files") throw Error(cmd);
    const { query, read, path } = args as {
      query: string;
      read: boolean;
      path: string;
    };
    if (read) return { content: `# Reading ${path}`, version: "1" };
    return {
      entries: (query
        ? ["01.md"]
        : ["03.md", "02.md", "01.md", "README.md"]
      ).map((path) => ({ path, directory: false })),
    };
  });
  render(<App />);
  act(() => menu({ payload: "search" }));
  fireEvent.change(screen.getByRole("searchbox"), {
    target: { value: "match" },
  });
  fireEvent.click(
    await within(screen.getByRole("dialog")).findByTitle("/project/01.md"),
  );
  const docs = within(await screen.findByLabelText("Documentation"));
  expect(docs.getAllByRole("button")[0].textContent).toBe("project");
  expect(docs.queryByText("README")).toBeNull();
  expect(docs.getByRole("button", { current: "page" }).textContent).toBe("01");
  expect(screen.queryByLabelText("Locations")).toBeNull();
  act(() => menu({ payload: "sidebar" }));
  expect(screen.queryByLabelText("Documentation")).toBeNull();
  expect(
    screen
      .getByLabelText("Expand project")
      .querySelector(".md-book-icon"),
  ).toBeTruthy();
  expect(
    within(screen.getByLabelText("Locations"))
      .getByTitle("/project")
      .getAttribute("aria-current"),
  ).toBeNull();
  const tree = within(screen.getByLabelText("Locations"));
  fireEvent.click(tree.getByTitle("/project"));
  await screen.findByLabelText("Location overview");
  fireEvent.click(await tree.findByTitle("/project/README.md"));
  await screen.findByText("Reading README.md");
  const pages = within(await screen.findByLabelText("Documentation"));
  expect(pages.getByRole("button", { current: "page" }).textContent).toBe(
    "project",
  );
  fireEvent.click(pages.getByText("02"));
  await screen.findByText("Reading 02.md");
  act(() => menu({ payload: "sidebar" }));
  vi.stubGlobal("innerWidth", 1800);
  fireEvent(window, new Event("resize"));
  expect(screen.getByLabelText("Locations")).toBeTruthy();
  fireEvent.click(
    within(screen.getByLabelText("Documentation")).getByText("project"),
  );
  await screen.findByText("Reading README.md");
  vi.stubGlobal("innerWidth", 1110);
  fireEvent(window, new Event("resize"));
  expect(screen.queryByLabelText("Locations")).toBeNull();
  expect(screen.getByLabelText("Documentation")).toBeTruthy();
});

test("outline appears automatically for multiple headings and the menu toggles it", async () => {
  vi.mocked(invoke).mockResolvedValue([]);
  render(<App />);
  await screen.findByLabelText("Document text");
  const button = () => screen.queryByLabelText("Hide outline");
  expect(button()).toBeNull();
  fireEvent.click(screen.getByText("Source"));
  const area = screen.getByLabelText("Markdown source");
  fireEvent.change(area, {
    target: { value: "# Title\n\n```\n## Example\n```" },
  });
  expect(button()).toBeNull();
  fireEvent.change(area, { target: { value: "# Title\n\n## Section" } });
  const contents = () =>
    screen.queryByRole("navigation", { name: "Table of contents" });
  expect(contents()).toBeTruthy();
  act(() => menu({ payload: "outline" }));
  expect(contents()).toBeNull();
  fireEvent.click(screen.getByLabelText("Show outline"));
  expect(contents()).toBeTruthy();
  fireEvent.change(area, { target: { value: "# Title" } });
  expect(button()).toBeNull();
  fireEvent.click(screen.getByText("Editor"));
  await screen.findByText("Title");
  expect(button()).toBeNull();
});

test("outline follows rich and source headings, excluding metadata and code", async () => {
  const value =
    "---\r\ntitle: ignore\r\n---\r\n# First\r\n\r\n```md\r\n# Ignore\r\n```\r\n\r\n#### Details\r\n";
  const change = vi.fn();
  render(<DocumentEditor name="file.md" value={value} onChange={change} />);
  const contents = () => within(screen.getByLabelText("Table of contents"));
  await screen.findByRole("navigation", { name: "Table of contents" });
  expect(contents().getAllByRole("button")).toHaveLength(2);
  fireEvent.click(contents().getByText("Details"));
  expect(HTMLElement.prototype.scrollIntoView).toHaveBeenCalledWith({
    block: "start",
    behavior: "smooth",
  });
  fireEvent.click(screen.getByText("Source"));
  fireEvent.click(contents().getByText("Details"));
  const area = screen.getByLabelText("Markdown source") as HTMLTextAreaElement;
  expect(area.selectionStart).toBe(area.value.indexOf("#### Details"));
  expect(change).not.toHaveBeenCalled();
});

test("location changes refresh the tree and clean file, but protect edits made during a read", async () => {
  const root = { id: "local", path: "/docs" };
  let notify!: (id: string) => void;
  let disk = { content: "# Original", version: "1" };
  let finish: ((data: typeof disk) => void) | undefined;
  let files = ["draft.md"];
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "watch_locations") {
      const { ids, channel } = args as {
        ids: string[];
        channel: { onmessage: typeof notify };
      };
      expect(ids).toEqual([root.id]);
      notify = channel.onmessage;
      return [42, ids];
    }
    if (cmd === "incoming_files" || cmd === "git_repositories") return [];
    if (cmd === "open_folder") return root;
    if (cmd === "folder_files") {
      if (!(args as { read: boolean }).read)
        return { entries: files.map((path) => ({ path, directory: false })) };
      if (!files.includes("draft.md")) throw Error("Missing file");
      if (disk.version === "3")
        return new Promise<typeof disk>((resolve) => {
          finish = resolve;
        });
      return disk;
    }
  });
  render(<App />);
  addLocation();
  fireEvent.click(await screen.findByText("draft.md"));
  await screen.findByText("Original");
  const selected = within(screen.getByLabelText("Locations")).getByTitle(
    "/docs/draft.md",
  );
  selected.scrollIntoView = vi.fn();
  await act(async () => notify(root.id));
  expect(selected.scrollIntoView).not.toHaveBeenCalled();
  files = ["new.csv"];
  act(() => notify(root.id));
  await screen.findByText(/Missing file/);
  expect(screen.getByText("Original")).toBeTruthy();
  disk = { content: "# From agent", version: "2" };
  files.push("draft.md");
  act(() => notify(root.id));
  await screen.findByText("From agent");
  expect(screen.queryByRole("alert")).toBeNull();
  await screen.findByText("new.csv");
  fireEvent.click(screen.getByText("Source"));
  const source = screen.getByLabelText("Markdown source");
  files = ["draft.md", "renamed.csv"];
  await act(async () => notify(root.id));
  await screen.findByText("renamed.csv");
  expect(screen.queryByText("new.csv")).toBeNull();
  expect(screen.getByLabelText("Markdown source")).toBe(source);
  disk = { content: "# Another edit", version: "3" };
  act(() => notify(root.id));
  await waitFor(() => expect(finish).toBeDefined());
  fireEvent.change(source, { target: { value: "My draft" } });
  await act(async () => finish!(disk));
  await screen.findByText(/This file changed on disk/);
  expect(screen.getByDisplayValue("My draft")).toBe(source);
});

test("typing during save stays dirty and the next save uses the new version", async () => {
  const user = userEvent.setup();
  const path = "draft.md";
  let finish!: (result: { version: string }) => void;
  vi.mocked(invoke)
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([]) // cloud_drives
    .mockResolvedValueOnce([]) // location_folders
    .mockResolvedValueOnce({ id: "local", path: "/docs" })
    .mockResolvedValueOnce({ entries: [{ path, directory: false }] })
    .mockResolvedValueOnce([42, ["local"]]) // watch_locations
    .mockResolvedValueOnce([]) // git_repositories
    .mockResolvedValueOnce(null) // file_icon_header
    .mockResolvedValueOnce({
      path,
      content: "<!-- notes -->\r\nA",
      version: "v1",
    })
    .mockResolvedValueOnce(undefined) // share_draft
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce({ version: "v3" });
  render(<App />);
  await screen.findByLabelText("Document text");
  addLocation();
  await user.click(await screen.findByText(path));
  await user.click(screen.getByText("Source"));
  const area = await screen.findByLabelText("Markdown source");
  await user.type(area, "B");
  act(() => menu({ payload: "save" }));
  await user.paste("C");
  await act(async () => finish({ version: "v2" }));
  await user.click(screen.getByText("Save"));
  expect(invoke).toHaveBeenLastCalledWith("save_folder_file", {
    id: "local",
    path,
    content: "<!-- notes -->\r\nABC",
    version: "v2",
  });
  expect(screen.getByText("Saved")).toBeTruthy();
});

test("desktop autosave is opt-in per location, serializes writes and stops on a conflict", async () => {
  const root = { id: "notes", path: "/Notes" };
  const other = { id: "other", path: "/Other" };
  localStorage.workspace = JSON.stringify({ locations: [root, other], sidebar: true });
  const writes: unknown[] = [];
  let finish!: (value: { version: string }) => void;
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "incoming_files") return [{ root, path: "A.md" }, { root: other, path: "B.md" }];
    if (cmd === "git_repositories") return [];
    if (cmd === "folder_files") return (args as { read: boolean }).read
      ? { content: "Original", version: "one" } : { entries: [] };
    if (cmd === "save_folder_file") {
      writes.push(args);
      if (writes.length === 1) return new Promise((resolve) => { finish = resolve; });
      if (writes.length === 2) throw Error("Changed on disk");
      return { version: "three" };
    }
  });
  render(<App />);
  await screen.findByText("Original");
  fireEvent.click(screen.getByLabelText("Location settings for Notes"));
  const toggle = screen.getByLabelText<HTMLInputElement>("Autosave edits in this location");
  expect(toggle.checked).toBe(false);
  fireEvent.click(toggle);
  expect(toggle.checked).toBe(true);
  fireEvent.click(screen.getByLabelText("Close location settings"));
  const send = async (payload: string) => act(async () => menu({ payload }));
  const type = (value: string) => fireEvent.change(screen.getByLabelText("Markdown source"), { target: { value } });
  const pause = async (ms: number) => act(async () => { vi.advanceTimersByTime(ms); });
  await send("source");
  vi.useFakeTimers();
  try {
    type("First");
    await pause(500);
    type("Second");
    await pause(749);
    expect(writes).toEqual([]);
    await pause(1);
    type("Third");
    await pause(900);
    expect(writes).toEqual([{ id: "notes", path: "A.md", content: "Second", version: "one" }]);
    await act(async () => finish({ version: "two" }));
    await pause(1);
    expect(writes[1]).toEqual({ id: "notes", path: "A.md", content: "Third", version: "two" });
    expect(screen.getByRole("alert").textContent).toContain("Changed on disk");
    type("Fourth");
    await pause(2000);
    expect(writes).toHaveLength(2);
    await send("save");
    expect(writes[2]).toMatchObject({ content: "Fourth", version: "two" });
    type("Before switching");
    await send("next-document");
    await send("source");
    type("Manual only");
    await pause(1000);
    expect(writes).toHaveLength(4);
    expect(writes[3]).toMatchObject({ path: "A.md", content: "Before switching", version: "three" });
    expect(screen.getByDisplayValue("Manual only")).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
});

test("Save a copy exports the draft without retargeting the original or replacing existing files", async () => {
  const root = { id: "file", path: "/notes" };
  const file = { root, path: "Plan.md" };
  let destination = { ...file, version: "original" } as typeof file & { version?: string };
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "incoming_files") return [file];
    if (cmd === "folder_files") return { content: "Original", version: "original" };
    if (cmd === "save_destination") return destination;
    if (cmd === "save_folder_file") return { version: "saved" };
  });
  render(<App />);
  await screen.findByText("Original");
  fireEvent.click(screen.getByText("Source"));
  fireEvent.change(screen.getByLabelText("Markdown source"), { target: { value: "Edited" } });
  await act(async () => menu({ payload: "save-copy" }));
  expect(screen.getByRole("alert").textContent).toContain("new filename");
  expect(invoke).not.toHaveBeenCalledWith("save_folder_file", expect.anything());
  destination = { root, path: "Plan copy.md" };
  await act(async () => fireEvent.click(screen.getByText("Save a copy…")));
  expect(invoke).toHaveBeenCalledWith("save_folder_file", {
    id: root.id, path: destination.path, content: "Edited", version: null,
  });
  expect(screen.getByLabelText("Unsaved changes")).toBeTruthy();
  await act(async () => menu({ payload: "save" }));
  expect(invoke).toHaveBeenCalledWith("save_folder_file", {
    id: root.id, path: file.path, content: "Edited", version: "original",
  });
});

test("menu save uses the read version, retains a rejected draft, and reload requires consent", async () => {
  const disk = { path: "README.md", content: "# First", version: "v1" };
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === "incoming_files") return [];
    if (command === "open_folder") return { id: "root", path: "/project" };
    if (command === "folder_files")
      return (args as { read: boolean }).read
        ? { ...disk }
        : { entries: [{ path: disk.path, directory: false }] };
    throw new Error("File changed");
  });
  render(<App />);
  addLocation();
  fireEvent.click(await screen.findByTitle("/project/README.md"));
  await screen.findByText("First");
  await waitFor(() =>
    expect(screen.getByText("Source").closest("button")?.disabled).toBe(false),
  );
  fireEvent.click(screen.getByText("Source"));
  const draft = screen.getByLabelText("Markdown source") as HTMLTextAreaElement;
  fireEvent.change(draft, { target: { value: "# Mine" } });
  disk.content = "# External";
  act(() => menu({ payload: "save" }));
  await screen.findByRole("alert");
  expect(invoke).toHaveBeenCalledWith("save_folder_file", {
    id: "root",
    path: disk.path,
    content: "# Mine",
    version: "v1",
  });
  expect(draft.value).toBe("# Mine");
  vi.mocked(confirm).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  await act(async () => menu({ payload: "quit" }));
  expect(invoke).not.toHaveBeenCalledWith("quit");
  expect(draft.value).toBe("# Mine");
  fireEvent.click(
    within(screen.getByLabelText("Locations")).getByTitle("/project/README.md"),
  );
  expect(draft.value).toBe("# Mine");
  await waitFor(() =>
    expect(screen.getByRole("main").getAttribute("aria-busy")).toBe("false"),
  );
  fireEvent.click(screen.getByText("Reload from disk…"));
  await screen.findByText("External");
});
