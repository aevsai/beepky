import { useState } from "react";
import {
  ArrowRight,
  Circle,
  Diamond,
  EllipsisVertical,
  Eraser,
  File,
  Frame,
  Hand,
  Link2,
  Lock,
  LockOpen,
  Minus,
  MousePointer2,
  Pencil,
  Square,
  StickyNote,
  Type,
} from "lucide-react";
import type { Card, Shape } from "./canvas";

export type Tool = Shape | "selection" | "hand" | "eraser";
export const tools = [
  ["hand", "Hand", "H", Hand],
  ["selection", "Selection", "V", MousePointer2, "1"],
  ["rectangle", "Rectangle", "R", Square, "2"],
  ["diamond", "Diamond", "D", Diamond, "3"],
  ["ellipse", "Ellipse", "O", Circle, "4"],
  ["arrow", "Arrow", "A", ArrowRight, "5"],
  ["line", "Line", "L", Minus, "6"],
  ["draw", "Draw", "P", Pencil, "7"],
  ["text", "Text", "T", Type, "8"],
  ["note", "Sticky note", "N", StickyNote],
  ["eraser", "Eraser", "E", Eraser, "0"],
] as const;

export function CanvasTools({
  tool,
  choose,
  locked,
  lock,
  add,
}: {
  tool: Tool;
  choose: (tool: Tool) => void;
  locked: boolean;
  lock: () => void;
  add: (type: Card["type"]) => void;
}) {
  const [more, showMore] = useState(false);
  return (
    <div
      className="canvas-palette"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) showMore(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") showMore(false);
      }}
    >
      <div role="group" aria-label="Canvas tools" className="canvas-tools">
        <button
          title="Keep tool active (Q)"
          aria-label="Keep tool active"
          aria-keyshortcuts="Q"
          aria-pressed={locked}
          onClick={lock}
        >
          {locked ? <Lock /> : <LockOpen />}
        </button>
        <i />
        {tools.map(([name, label, key, Icon, digit]) => (
          <button
            key={name}
            title={`${label} (${key}${digit ? ` or ${digit}` : ""})`}
            aria-label={label}
            aria-keyshortcuts={digit ? `${key} ${digit}` : key}
            aria-pressed={tool === name}
            onClick={() => choose(name)}
          >
            <Icon fill={name === "selection" ? "currentColor" : "none"} />
            {name !== "hand" && <kbd aria-hidden="true">{key}</kbd>}
          </button>
        ))}
        <i />
        <button
          title="More tools"
          aria-label="More tools"
          aria-expanded={more}
          onClick={() => showMore(!more)}
        >
          <EllipsisVertical />
        </button>
      </div>
      {more && (
        <div className="canvas-tools canvas-more" onMouseDown={(e) => e.preventDefault()}>
          {(
            [
              ["text", "Add text card", Type],
              ["file", "Add file", File],
              ["link", "Add link", Link2],
              ["group", "Add group", Frame],
            ] as const
          ).map(([type, label, Icon]) => (
            <button
              key={type}
              aria-label={label}
              onClick={() => {
                showMore(false);
                add(type);
              }}
            >
              <Icon />
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
