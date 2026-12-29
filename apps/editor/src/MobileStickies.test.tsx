import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { RichEditor, type RichEditorInstance } from "@beepky/ui/rich-editor";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MobileMargins, MobileStickies } from "./MobileStickies";
import { newNote, storeNote } from "./Sticky";

beforeEach(() => {
  localStorage.clear();
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const target = "local/Trip.md";
const label = (name: string) => screen.getByLabelText(name);

test("Home searches text, quotes and sources, edits on tap and creates private unscoped stickies", () => {
  const open = vi.fn();
  storeNote({
    ...newNote("Document", target, "Take the ferry"),
    quote: "Saturday",
  });
  render(
    <MobileStickies
      target={target}
      all
      close={vi.fn()}
      source={() => ({ name: "Lisbon", open })}
    />,
  );
  expect(screen.queryByLabelText("Sticky text")).toBeNull();
  fireEvent.click(label("New sticky"));
  fireEvent.click(label("Done"));
  expect(localStorage.length).toBe(1);
  fireEvent.click(label("New sticky"));
  fireEvent.change(label("Sticky text"), { target: { value: "Buy lemons" } });
  fireEvent.click(label("Done"));
  expect(
    Object.values(localStorage)
      .map((s) => JSON.parse(s))
      .find((note) => note.text === "Buy lemons"),
  ).toMatchObject({ scope: "Inbox", typeface: "Shantell Sans" });
  fireEvent.click(label("Search stickies"));
  for (const value of ["LISBON", "Saturday", "ferry"]) {
    fireEvent.change(label("Search stickies"), { target: { value } });
    expect(screen.queryByText("Buy lemons")).toBeNull();
    expect(screen.getByText("Take the ferry")).toBeTruthy();
  }
  fireEvent.click(screen.getByText("Take the ferry"));
  expect(document.activeElement).toBe(label("Sticky text"));
  expect(screen.getByText("Saturday")).toBeTruthy();
  fireEvent.click(label("Cycle note font"));
  fireEvent.click(screen.getByText("Lisbon"));
  expect(open).toHaveBeenCalledOnce();
});

test("contextual creation keeps the quote and document, and reopening by ID preserves linked text", () => {
  const close = vi.fn(),
    insert = vi.fn();
  const view = render(
    <MobileStickies
      target={target}
      location="local"
      add
      quote="Sunday"
      close={close}
    />,
  );
  fireEvent.change(label("Sticky text"), { target: { value: "Bakery" } });
  fireEvent.click(screen.getByText("Pin to location"));
  fireEvent.click(label("Continue on new sticky"));
  fireEvent.change(screen.getAllByLabelText("Sticky text")[1], {
    target: { value: "Opens at 8" },
  });
  fireEvent.click(label("Done"));
  expect(close).toHaveBeenCalledOnce();
  const note = JSON.parse(Object.values(localStorage)[0]);
  expect(note).toMatchObject({
    target,
    quote: "Sunday",
    pinnedLocation: "local",
    text: "Bakery",
    more: ["Opens at 8"],
  });
  view.unmount();
  render(
    <MobileStickies
      target={target}
      noteId={note.id}
      close={close}
      insert={insert}
    />,
  );
  fireEvent.click(screen.getByText("Insert into document"));
  expect(insert).toHaveBeenCalledWith("Bakery\n\nOpens at 8");
});

test("a margin follows a quote across inline marks using the live editor and scroll coordinates", async () => {
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(184);
  render(
    <main className="md-mobile">
      <div className="md-body">
        <div className="md-prose">
          <RichEditor
            content="Take the **ferry** today."
            ariaLabel="Document text"
          />
        </div>
      </div>
      <MobileMargins target={target} open={vi.fn()} />
    </main>,
  );
  const surface = (await screen.findByLabelText(
    "Document text",
  )) as HTMLElement & { editor: RichEditorInstance };
  const page = surface.closest(".md-prose")!;
  page.scrollTop = 100;
  const point = vi
    .spyOn(surface.editor.view, "coordsAtPos")
    .mockReturnValue({ top: 220, bottom: 240, left: 30, right: 30 });
  act(() => {
    storeNote({ ...newNote("Document", target, "Sunset"), quote: "the ferry" });
  });
  expect(point).toHaveBeenCalledWith(6);
  expect(screen.getByText("Sunset").style.top).toBe("228px");
  expect(surface.editor.state.doc.textContent).toBe("Take the ferry today.");
});

test("margin pull locks out vertical and editing gestures, follows both ways and always recenters", () => {
  const note = newNote("Document", target, "First");
  storeNote({ ...note, position: { y: 60 } });
  storeNote({ ...newNote("Document", target, "Second"), position: { y: 360 } });
  storeNote(newNote("Document", "other", "Unrelated"));
  const open = vi.fn();
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(184);
  render(
    <main className="md-mobile">
      <div className="md-body">
        <div className="md-prose">
          <div className="rich-editor">
            <div
              className="rich-editor-surface"
              contentEditable
              suppressContentEditableWarning
              tabIndex={0}
              aria-label="Document text"
            >
              <p>Paragraph</p>
              <input type="checkbox" />
            </div>
          </div>
        </div>
      </div>
      <MobileMargins target={target} open={open} />
    </main>,
  );
  const text = label("Document text"),
    sheet = text.parentElement!;
  const left = screen.getByText("First");
  expect(left.dataset.side).toBe("left");
  expect(screen.getByText("Second").dataset.side).toBe("right");
  expect(text.textContent).toBe("Paragraph");
  expect(screen.queryByText("Unrelated")).toBeNull();
  const down = (el = text) =>
    fireEvent.pointerDown(el, {
      pointerId: 1,
      isPrimary: true,
      button: 0,
      clientX: 100,
      clientY: 100,
    });
  const move = (clientX: number, clientY = 100) =>
    fireEvent.pointerMove(text, { pointerId: 1, clientX, clientY });
  down();
  move(120, 106);
  move(130, 119);
  move(228, 136);
  expect(sheet.style.translate).toBe("");
  down();
  move(78);
  expect(sheet.style.translate).toBe("");
  move(77);
  expect(sheet.style.translate).toBe("-1px");
  fireEvent.pointerCancel(text, { pointerId: 1 });
  expect(sheet.style.translate).toBe("");
  down();
  move(261, 114);
  expect(sheet.style.translate).toBe("139px");
  fireEvent.pointerUp(text, { pointerId: 1 });
  expect(sheet.style.translate).toBe("");
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  let tick: FrameRequestCallback;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    tick = callback;
    return 1;
  });
  down();
  move(261);
  fireEvent.pointerUp(text, { pointerId: 1 });
  const time = performance.now();
  tick!(time + 85);
  expect(parseFloat(sheet.style.translate)).toBeLessThan(139);
  tick!(time + 510);
  expect(sheet.style.translate).toBe("");
  down(screen.getByRole("checkbox"));
  move(175);
  expect(sheet.style.translate).toBe("");
  text.focus();
  down();
  move(195);
  expect(sheet.style.translate).toBe("");
  fireEvent.click(left);
  expect(open).toHaveBeenCalledWith(note.id);
});
