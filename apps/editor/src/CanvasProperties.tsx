import { useRef, useState, type ReactNode } from "react";
import {
  ArrowDown,
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpToLine,
  ArrowUpRight,
  Ban,
  Check,
  Copy,
  Link2,
  Pencil,
  SlidersHorizontal,
  Spline,
  Square,
  Trash2,
  Waypoints,
  X,
} from "lucide-react";
import type { Stroke } from "./canvas";

const colors = ["#de5656", "#e48335", "#c5a424", "#41a36a", "#329ab5", "#9970dc"];
export function color(value?: string) {
  if (typeof value !== "string") return;
  if (/^#[\da-f]{6}$/i.test(value)) return value;
  if (/^[1-6]$/.test(value)) return colors[Number(value) - 1];
}

type Change = (patch: Stroke, combine?: boolean) => void;
export function Swatches({ value, change }: { value?: string; change: Change }) {
  return (
    <>
      <button
        title="Default"
        aria-label="Default"
        aria-pressed={!value}
        onClick={() => change({ color: undefined })}
      />
      {colors.map((hex, i) => {
        const name = ["Red", "Orange", "Yellow", "Green", "Cyan", "Purple"][i];
        return (
          <button
            key={hex}
            style={{ color: hex }}
            title={name}
            aria-label={name}
            aria-pressed={color(value) === hex}
            onClick={() => change({ color: String(i + 1) })}
          />
        );
      })}
    </>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label}>
      <span>{label}</span>
      <div>{children}</div>
    </div>
  );
}
function IconButton({
  label,
  pressed,
  action,
  children,
}: {
  label: string;
  pressed?: boolean;
  action: () => void;
  children: ReactNode;
}) {
  return (
    <button title={label} aria-label={label} aria-pressed={pressed} onClick={action}>
      {children}
    </button>
  );
}
function Sample({ d, width = 1.6, dash }: { d: string; width?: number; dash?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={d} strokeWidth={width} strokeDasharray={dash} />
    </svg>
  );
}

export const dashes = { solid: undefined, dashed: "7 5", dotted: "1 5" };
export type Layer = "back" | "down" | "up" | "front";
export function CanvasProperties({
  style,
  change,
  right,
  selected,
  line,
  arrow,
  outline,
  fill,
  sketch,
  layer,
  duplicate,
  remove,
  edit,
  connect,
  open,
  bend,
  bending,
}: {
  style: Stroke;
  change: Change;
  right: boolean;
  selected: boolean;
  line: boolean;
  arrow: boolean;
  outline: boolean;
  fill?: boolean | "mixed";
  sketch: boolean;
  layer: (direction: Layer) => void;
  duplicate: () => void;
  remove: () => void;
  edit?: () => void;
  connect?: () => void;
  open?: () => void;
  bend?: () => void;
  bending: boolean;
}) {
  const [expanded, expand] = useState(() => selected && window.innerWidth >= 640);
  const [linking, link] = useState(false);
  const sliding = useRef(false);
  const roughness = style.beepkyRoughness ?? (sketch ? 1 : 0);
  return (
    <aside aria-label="Canvas properties" className="canvas-properties" data-right={right || undefined}>
      {!expanded ? (
        <>
          <IconButton label="Show properties" action={() => expand(true)}>
            <SlidersHorizontal />
          </IconButton>
          {selected && (
            <>
              <div className="canvas-input">
                <Swatches value={style.color} change={change} />
              </div>
              {edit && (
                <IconButton label="Edit" action={edit}>
                  <Pencil />
                </IconButton>
              )}
              <IconButton label="Delete" action={remove}>
                <Trash2 />
              </IconButton>
            </>
          )}
        </>
      ) : (
        <>
          <IconButton label="Hide properties" action={() => expand(false)}>
            <X />
          </IconButton>
          <Row label="Stroke">
            <Swatches value={style.color} change={change} />
            <input
              aria-label="Custom stroke color"
              type="color"
              value={color(style.color) ?? "#888888"}
              onChange={(event) => change({ color: event.target.value })}
            />
          </Row>
          {fill !== undefined && (
            <Row label="Fill">
              <IconButton label="No fill" pressed={fill === false} action={() => change({ beepkyFill: false })}>
                <Ban />
              </IconButton>
              <IconButton label="Filled" pressed={fill === true} action={() => change({ beepkyFill: undefined })}>
                <Square fill="currentColor" />
              </IconButton>
            </Row>
          )}
          {outline && (
            <>
              <Row label="Stroke width">
                {([1, 2, 4] as const).map((width, index) => (
                  <IconButton
                    key={width}
                    label={["Thin", "Medium", "Thick"][index]}
                    pressed={(style.beepkyStrokeWidth ?? 2) === width}
                    action={() => change({ beepkyStrokeWidth: width })}
                  >
                    <Sample d="M4 12H20" width={width} />
                  </IconButton>
                ))}
              </Row>
              <Row label="Stroke style">
                {(["solid", "dashed", "dotted"] as const).map((kind, i) => (
                  <IconButton
                    key={kind}
                    label={["Solid", "Dashed", "Dotted"][i]}
                    pressed={(style.beepkyStrokeStyle ?? "solid") === kind}
                    action={() => change({ beepkyStrokeStyle: kind })}
                  >
                    <Sample d="M3 12H21" dash={[undefined, "4 3", "1 3"][i]} />
                  </IconButton>
                ))}
              </Row>
              <Row label="Sloppiness">
                {([0, 1, 2] as const).map((level) => (
                  <IconButton
                    key={level}
                    label={["Architect", "Artist", "Cartoonist"][level]}
                    pressed={roughness === level}
                    action={() => change({ beepkyRoughness: level })}
                  >
                    <Sample
                      d={
                        [
                          "M3 16L14 9L13 14L21 11",
                          "M3 16Q17 5 14 10T21 11M5 16L13 10",
                          "M2 16Q18 3 13 12T21 11M4 16Q16 6 15 11T22 12M6 17L11 12",
                        ][level]
                      }
                    />
                  </IconButton>
                ))}
              </Row>
            </>
          )}
          {line && (
            <>
              <Row label="Arrow type">
                {(["straight", "curved", "elbow"] as const).map((kind, i) => (
                  <IconButton
                    key={kind}
                    label={["Straight", "Curved", "Elbow"][i]}
                    pressed={style.beepkyRoute === kind}
                    action={() => change({ beepkyRoute: kind, beepkyBend: undefined })}
                  >
                    <Sample
                      d={
                        [
                          "M4 20L19 5M10 5H19V14",
                          "M4 20Q4 6 20 6M16 2L20 6L16 10",
                          "M3 19H11V6H21M17 2L21 6L17 10",
                        ][i]
                      }
                    />
                  </IconButton>
                ))}
              </Row>
              <Row label="Arrowheads">
                {(["fromEnd", "toEnd"] as const).map((key) => {
                  const start = key === "fromEnd";
                  const enabled = style[key] === "arrow" || (!start && style[key] === undefined && arrow);
                  return (
                    <IconButton
                      key={key}
                      label={start ? "Start arrowhead" : "End arrowhead"}
                      pressed={enabled}
                      action={() => change({ [key]: enabled ? "none" : "arrow" })}
                    >
                      {enabled ? (
                        start ? (
                          <ArrowLeft />
                        ) : (
                          <ArrowRight />
                        )
                      ) : (
                        <Sample
                          d={start ? "M3 9L9 15M3 15L9 9M13 12H21" : "M3 12H11M15 9L21 15M15 15L21 9"}
                        />
                      )}
                    </IconButton>
                  );
                })}
              </Row>
            </>
          )}
          <Row label="Opacity">
            <input
              type="range"
              aria-label="Opacity"
              min={0}
              max={100}
              value={style.beepkyOpacity ?? 100}
              onPointerDown={() => {
                sliding.current = false;
              }}
              onPointerUp={() => {
                sliding.current = false;
              }}
              onKeyDown={() => {
                sliding.current = false;
              }}
              onChange={(event) => {
                change({ beepkyOpacity: event.target.valueAsNumber }, sliding.current);
                sliding.current = true;
              }}
            />
            <small>0</small>
            <small>{style.beepkyOpacity ?? 100}%</small>
            <small>100</small>
          </Row>
          {selected && (
            <>
              <Row label="Layers">
                <IconButton label="Send to back" action={() => layer("back")}>
                  <ArrowDownToLine />
                </IconButton>
                <IconButton label="Send backward" action={() => layer("down")}>
                  <ArrowDown />
                </IconButton>
                <IconButton label="Bring forward" action={() => layer("up")}>
                  <ArrowUp />
                </IconButton>
                <IconButton label="Bring to front" action={() => layer("front")}>
                  <ArrowUpToLine />
                </IconButton>
              </Row>
              <Row label="Actions">
                <IconButton label="Duplicate" action={duplicate}>
                  <Copy />
                </IconButton>
                <IconButton label="Delete" action={remove}>
                  <Trash2 />
                </IconButton>
                <IconButton
                  label="Add link to selection"
                  pressed={linking || !!style.beepkyLink}
                  action={() => link(!linking)}
                >
                  <Link2 />
                </IconButton>
                {bend && (
                  <IconButton label="Edit line" pressed={bending} action={bend}>
                    <Spline />
                  </IconButton>
                )}
                {edit && (
                  <IconButton label="Edit" action={edit}>
                    <Pencil />
                  </IconButton>
                )}
                {connect && (
                  <IconButton label="Connect" action={connect}>
                    <Waypoints />
                  </IconButton>
                )}
                {open && (
                  <IconButton label="Open" action={open}>
                    <ArrowUpRight />
                  </IconButton>
                )}
              </Row>
              {linking && (
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    change({
                      beepkyLink: String(new FormData(event.currentTarget).get("url")).trim() || undefined,
                    });
                    link(false);
                  }}
                >
                  <input
                    type="url"
                    name="url"
                    aria-label="Selection link"
                    placeholder="https://…"
                    pattern="https?://.+"
                    autoFocus
                    defaultValue={style.beepkyLink}
                  />
                  <button title="Apply link" aria-label="Apply link">
                    <Check />
                  </button>
                </form>
              )}
            </>
          )}
        </>
      )}
    </aside>
  );
}
