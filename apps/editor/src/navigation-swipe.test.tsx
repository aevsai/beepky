import { fireEvent, render } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { useNavigationSwipe } from "./navigation-swipe";

const finger = { identifier: 1, clientX: 100, clientY: 100 };
const start = (node: HTMLElement) =>
  fireEvent.touchStart(node, { touches: [finger] });
const end = (node: HTMLElement, clientY: number, clientX = 100) =>
  fireEvent.touchEnd(node, {
    touches: [],
    changedTouches: [{ ...finger, clientX, clientY }],
  });

test("only a matching swipe consumes touchend, including over a nested button", () => {
  const open = vi.fn();
  const close = vi.fn();
  const tap = vi.fn();
  function Controls() {
    const up = useNavigationSwipe("up", open);
    const down = useNavigationSwipe("down", close);
    return (
      <>
        <nav {...up}>
          <button onClick={tap}>Path</button>
        </nav>
        <button {...down} onClick={tap}>
          Preview
        </button>
      </>
    );
  }
  const view = render(<Controls />);
  const path = view.getByText("Path");
  const preview = view.getByText("Preview");
  for (const node of [path, preview]) {
    start(node);
    expect(end(node, 103)).toBe(true);
    fireEvent.click(node);
  }
  expect(tap).toHaveBeenCalledTimes(2);
  start(path);
  expect(end(path, 160)).toBe(true);
  start(path);
  expect(end(path, 40, 155)).toBe(true);
  start(path);
  fireEvent.touchMove(path, { touches: [{ ...finger, clientX: 150 }] });
  end(path, 40);
  start(path);
  fireEvent.touchMove(path, {
    touches: [finger, { ...finger, identifier: 2 }],
  });
  end(path, 40);
  start(path);
  fireEvent.touchCancel(path);
  end(path, 40);
  expect(open).not.toHaveBeenCalled();

  start(path);
  expect(end(path, 40, 109)).toBe(false);
  start(preview);
  expect(end(preview, 160)).toBe(false);
  expect(open).toHaveBeenCalledTimes(1);
  expect(close).toHaveBeenCalledTimes(1);
  view.unmount();
});
