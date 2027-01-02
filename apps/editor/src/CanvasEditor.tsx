import {
  type CSSProperties,
  type Ref,
  memo,
  useContext,
  useEffect,
  useEffectEvent,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { FileImageLoader, RichEditor, type RichEditorProps } from "@beepky/ui/rich-editor";
import { Whiteboard } from "@beepky/ui/icons";
import { File, Frame, Grid3X3, Link2, Maximize, Minus, PencilRuler, Plus, Redo2, Undo2 } from "lucide-react";
import {
  connection,
  drawing,
  fields,
  framePath,
  isCanvas,
  parseCanvas,
  reorder,
  route,
  serializeCanvas,
  snapCard,
  type Stroke,
  type Board,
  type Card,
  type Point,
  type Shape,
} from "./canvas";
import { CanvasTools, tools, type Tool } from "./CanvasTools";
import { CanvasProperties, color, dashes, Swatches } from "./CanvasProperties";
import "./canvas.css";

// Plain labels don't need an editor instance. Formatted cards use the document parser and node views.
const CardText = memo(function CardText({
  text,
  codeBlock,
}: {
  text: string;
  codeBlock: RichEditorProps["codeBlock"];
}) {
  if (!text || /^[\p{L}\p{M}\p{N} ,!?]+$/u.test(text)) return <span>{text}</span>;
  return (
    <RichEditor
      content={text.replace(/\r\n?/g, "\n")}
      preserveSource
      editable={false}
      placeholder=""
      codeBlock={codeBlock}
    />
  );
});

function fillable(n: Card) {
  return !n.beepkyPoints && n.beepkyShape !== "text" && n.beepkyShape !== "note";
}
function linePath(n: Card) {
  const points = n.beepkyPoints!;
  return route(n, points[0], points[points.length - 1]);
}
const filePath = (path: string) => path.split("/").map(encodeURIComponent).join("/");
function Attachment({ path, mode }: { path: string; mode?: string }) {
  const load = useContext(FileImageLoader);
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!load || !/\.(png|jpe?g|gif|webp|svg|avif)$/i.test(path)) return;
    let active = true,
      src: string | undefined;
    void load(filePath(path))
      .then((blob) => {
        if (active) setUrl((src = URL.createObjectURL(blob)));
      })
      .catch(() => {}); // The card still shows its file path if the attachment is unavailable.
    return () => {
      active = false;
      if (src) URL.revokeObjectURL(src);
    };
  }, [path, load]);
  return (
    url && (
      <span
        className="canvas-image"
        style={{
          backgroundImage: `url(${url})`,
          backgroundSize: mode === "repeat" ? "auto" : mode === "cover" ? "cover" : "contain",
          backgroundRepeat: mode === "repeat" ? "repeat" : "no-repeat",
        }}
      />
    )
  );
}

type View = { x: number; y: number; scale: number };
type Drag = {
  pointer: number;
  x: number;
  y: number;
  view: View;
  card?: Card;
  resize?: boolean;
  wasSelected?: boolean;
  bend?: Point;
  marquee?: { start: Point; base: Set<string> };
  drawing?: { id: string; shape: Shape; start: Point; samples: Point[]; from?: string };
  erasing?: Set<string>;
};
function hit(x: number, y: number) {
  return document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-canvas-id]")?.dataset.canvasId;
}
const initial = { x: 0, y: 0, scale: 1 };
const id = () => crypto.randomUUID().replaceAll("-", "").slice(0, 16);

export default function CanvasEditor({
  commitRef,
  theme,
  codeBlock,
  board,
  value,
  onChange,
  onLink,
}: {
  commitRef: Ref<(next: string) => void>;
  theme?: { blueprint: boolean; toggle: () => void; sketch: boolean; toggleSketch: () => void };
  codeBlock: RichEditorProps["codeBlock"];
  board: Board;
  value: string;
  onChange: (text: string) => void;
  onLink?: (href: string, wiki?: string) => void;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const palette = useRef<HTMLDivElement>(null);
  const measure = useRef<HTMLSpanElement>(null);
  const marker = useId();
  const [ink, setInk] = useState<typeof import("@beepky/ui/canvas-ink")>();
  const [defaults, setDefaults] = useState<Partial<Record<Shape, Stroke>>>({});
  const [bendId, setBendId] = useState<string>();
  const [bendPreview, setBendPreview] = useState<Point>();
  const needsInk =
    theme?.sketch ||
    board.nodes.some((n) => n.beepkyRoughness) ||
    board.edges.some((e) => e.beepkyRoughness) ||
    Object.values(defaults).some((s) => s.beepkyRoughness);
  useEffect(() => {
    if (needsInk && !ink) void import("@beepky/ui/canvas-ink").then(setInk).catch(console.warn);
  }, [needsInk, ink]);
  // RoughJS samples curves and fills in pixel space. Use plain SVG for extreme coordinates.
  const sketch =
    ink && board.nodes.every((n) => Math.max(Math.abs(n.x), Math.abs(n.y), n.width, n.height) <= 1_000_000)
      ? ink
      : undefined;
  function sketchFor(s: Stroke) {
    return (s.beepkyRoughness ?? theme?.sketch) ? sketch : undefined;
  }
  const [view, setView] = useState(initial);
  const drag = useRef<Drag | null>(null);
  const fingers = useRef(new Map<number, Point>());
  const pinching = useRef(false);
  const [preview, setPreview] = useState<Card>();
  const [tool, setTool] = useState<Tool>("selection");
  const [locked, lock] = useState(false);
  const [space, holdSpace] = useState(false);
  const [erasing, setErasing] = useState(new Set<string>());
  const active = space ? "hand" : tool;
  const drawingTool = active === "hand" || active === "selection" || active === "eraser" ? undefined : active;
  const preset = drawingTool ? defaults[drawingTool] : undefined;
  const [selection, setSelection] = useState(new Set<string>());
  const [marquee, setMarquee] = useState<CSSProperties>();
  function select(key?: string, toggle = false) {
    const next = new Set(toggle ? selection : undefined);
    if (key && !next.delete(key)) next.add(key);
    setSelection(next);
    setBendId(undefined);
  }
  function moveSelected(dx: number, dy: number) {
    return board.nodes.map((n) => (selection.has(`n:${n.id}`) ? { ...n, x: n.x + dx, y: n.y + dy } : n));
  }
  const linking = active === "arrow" || active === "line";
  const [snap, setSnap] = useState<string>();
  const [editing, edit] = useState<false | "start" | "changed">(false);
  const history = useRef({ past: [] as string[], future: [] as string[] });
  const { past, future } = history.current;
  const moving = drag.current?.card;
  const nodes =
    moving && preview && !drag.current?.resize
      ? moveSelected(preview.x - moving.x, preview.y - moving.y)
      : board.nodes;
  const cards = new Map(nodes.map((n) => [n.id, n]));
  if (preview) cards.set(preview.id, preview);
  const single = selection.size === 1 ? selection.values().next().value : undefined;
  const node = single?.startsWith("n:") ? cards.get(single.slice(2)) : undefined;
  const edge = single?.startsWith("e:") ? board.edges.find((e) => e.id === single.slice(2)) : undefined;
  const item = node ?? edge;
  const style = item ?? preset ?? {};
  const shape = node?.beepkyShape ?? drawingTool;
  const line = !!edge || shape === "line" || shape === "arrow";
  const fills = new Set<boolean>();
  if (selection.size) {
    for (const n of board.nodes) {
      if (selection.has(`n:${n.id}`) && fillable(n)) fills.add(n.beepkyFill !== false);
    }
  } else if (shape === "rectangle" || shape === "diamond" || shape === "ellipse") {
    fills.add(style.beepkyFill !== false);
  }
  const bending = !!single && bendId === single;
  const adjusted = bendPreview ? { ...style, beepkyBend: bendPreview } : style;
  const bend = !bending
    ? undefined
    : edge
      ? connection({ ...edge, ...adjusted }, cards.get(edge.fromNode)!, cards.get(edge.toNode)!)
      : node?.beepkyPoints
        ? linePath({ ...node, ...adjusted })
        : undefined;
  const fromId = linking ? (drag.current?.drawing?.from ?? node?.id) : undefined;
  const source = fromId === undefined ? undefined : cards.get(fromId);
  const target = linking && snap !== undefined ? cards.get(snap) : undefined;
  const field = node ? fields[node.type] : "label";
  const label = node ? node[fields[node.type]] : edge?.label;
  const href =
    item?.beepkyLink && /^https?:\/\//i.test(item.beepkyLink)
      ? item.beepkyLink
      : node?.type === "file" && /\.(md|markdown|mdx|csv|canvas)$/i.test(node.file!)
        ? filePath(node.file!) + (node.subpath ? `#${encodeURIComponent(node.subpath.slice(1))}` : "")
        : node?.type === "link" && /^https?:\/\//i.test(node.url!)
          ? node.url
          : undefined;

  function centerY() {
    const { clientHeight, offsetTop } = stage.current!;
    return (clientHeight - offsetTop) / 2;
  }
  function fit(selectionOnly = false) {
    const { clientWidth: w, clientHeight, offsetTop } = stage.current!;
    const h = clientHeight + offsetTop;
    let left = Infinity,
      top = Infinity,
      right = -Infinity,
      bottom = -Infinity;
    const selected = selectionOnly ? board.nodes.filter((n) => selection.has(`n:${n.id}`)) : [];
    for (const n of selected.length ? selected : board.nodes) {
      left = Math.min(left, n.x);
      top = Math.min(top, n.y);
      right = Math.max(right, n.x + n.width);
      bottom = Math.max(bottom, n.y + n.height);
    }
    if (!cards.size || !w || !h) return setView({ x: w / 2, y: centerY(), scale: 1 });
    const scale = Math.min(
      selected.length ? 4 : 1,
      Math.max(1, w - 80) / (right - left),
      Math.max(1, h - 176) / (bottom - top),
    );
    setView({ x: (w - (right + left) * scale) / 2, y: centerY() - ((bottom + top) * scale) / 2, scale });
  }
  function zoom(factor: number, x = stage.current!.clientWidth / 2, y = centerY(), toX = x, toY = y) {
    setView((v) => {
      const scale = Math.min(4, Math.max(Math.min(v.scale, 0.05), v.scale * factor));
      return { x: toX - ((x - v.x) * scale) / v.scale, y: toY - ((y - v.y) * scale) / v.scale, scale };
    });
  }
  useLayoutEffect(() => {
    fit();
    const el = stage.current!;
    function wheel(event: WheelEvent) {
      if ((event.target as Element).closest("textarea")) return;
      event.preventDefault();
      if (drag.current) return;
      if (event.ctrlKey || event.metaKey) {
        const rect = el.getBoundingClientRect();
        zoom(Math.exp(-event.deltaY * 0.005), event.clientX - rect.left, event.clientY - rect.top);
      } else {
        setView((v) => ({
          ...v,
          x: v.x - (event.shiftKey ? event.deltaY : event.deltaX),
          y: v.y - (event.shiftKey ? 0 : event.deltaY),
        }));
      }
    }
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);

  const wasEditing = useRef(false);
  const editedCard = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (wasEditing.current && !editing && document.activeElement === document.body)
      stage.current?.focus({ preventScroll: true });
    wasEditing.current = !!editing;
    if (editing) {
      editedCard.current = editing === "changed" ? (measure.current?.closest(".canvas-card") ?? null) : null;
      return;
    }
    const card = editedCard.current;
    editedCard.current = null;
    // A heading or list can be larger than its Markdown source. Fit once on commit,
    // never on open, zoom or writing-style changes.
    const rich = card?.querySelector<HTMLElement>(".rich-editor-surface");
    if (!card?.isConnected || !rich) return;
    const n = cards.get(card.dataset.canvasId!.slice(2));
    if (!n) return;
    const caption = rich.closest<HTMLElement>(".canvas-caption")!;
    // Measure independently of the old card width, then wrap to the saved bounds on display.
    caption.style.width = "max-content";
    // Padding is uniform. The top offset also includes vertical centering in rectangles.
    const frame = 2 * caption.offsetLeft + card.offsetWidth - card.clientWidth;
    const width = Math.max(24, rich.offsetWidth + frame + 2);
    const height = rich.scrollHeight + frame + 1;
    caption.style.width = "";
    if (n.width !== width || n.height !== height)
      save({ nodes: board.nodes.map((item) => (item === n ? { ...n, width, height } : item)) }, true);
  }, [editing]);

  function clear() {
    select();
    edit(false);
    setSnap(undefined);
  }
  function restore(from: string[], to: string[]) {
    const previous = from.pop();
    if (previous === undefined) return;
    clear();
    to.push(value);
    onChange(previous);
  }
  function save(changes: Partial<Board>, combine = false) {
    commit(serializeCanvas(value, { ...board, ...changes }), combine);
  }
  // File actions (page icon) share the board's undo stack.
  useImperativeHandle(commitRef, () => commit);
  function commit(next: string, combine = false) {
    if (!combine) {
      past.push(value);
      // Bound snapshots for large local boards as well as many small edits.
      let size = past.reduce((total, snapshot) => total + snapshot.length, 0);
      while (past.length > 1 && (past.length > 50 || size > 8_000_000)) size -= past.shift()!.length;
    }
    future.length = 0;
    onChange(next);
  }
  function update(patch: Stroke & Partial<Pick<Card, "text" | "file" | "url" | "label">>, combine = false) {
    if (!selection.size && drawingTool) {
      setDefaults({ ...defaults, [drawingTool]: { ...preset, ...patch } });
      return;
    }
    if (patch.text !== undefined && measure.current) {
      // Measure with the card's writing style, independent of the canvas zoom.
      const box = measure.current;
      box.textContent = patch.text + "\u200b";
      Object.assign(patch, { width: Math.max(24, box.offsetWidth + 2), height: box.offsetHeight + 1 });
    }
    const fill = "beepkyFill" in patch;
    save(
      {
        nodes: board.nodes.map((n) =>
          selection.has(`n:${n.id}`) && (!fill || fillable(n)) ? { ...n, ...patch } : n,
        ),
        edges: fill
          ? board.edges
          : board.edges.map((e) => (selection.has(`e:${e.id}`) ? { ...e, ...patch } : e)),
      },
      combine || editing === "changed",
    );
    if (editing) edit("changed");
  }
  function add(type: Card["type"], x = stage.current!.clientWidth / 2, y = centerY()) {
    setTool("selection");
    const group = type === "group";
    const width = group ? 500 : type === "text" ? 90 : 260,
      height = group ? 320 : type === "text" ? 64 : 150;
    const card = {
      id: id(),
      type,
      width,
      height,
      [fields[type]]: "",
      beepkyAutoSize: type === "text" || undefined,
      x: Math.round((x - view.x) / view.scale - width / 2),
      y: Math.round((y - view.y) / view.scale - height / 2),
    };
    while (board.nodes.some((n) => n.x === card.x && n.y === card.y)) {
      card.x += 32;
      card.y += 32;
    }
    save({ nodes: group ? [card, ...board.nodes] : [...board.nodes, card] });
    select(`n:${card.id}`);
    edit("start");
  }
  function remove(ids = selection) {
    if (!ids.size) return;
    save({
      nodes: board.nodes.filter((n) => !ids.has(`n:${n.id}`)),
      edges: board.edges.filter(
        (e) => !ids.has(`e:${e.id}`) && !ids.has(`n:${e.fromNode}`) && !ids.has(`n:${e.toNode}`),
      ),
    });
    clear();
  }
  function selectedItems(): Board {
    return {
      nodes: board.nodes.filter((n) => selection.has(`n:${n.id}`)),
      edges: board.edges.filter(
        (e) =>
          selection.has(`e:${e.id}`) || (selection.has(`n:${e.fromNode}`) && selection.has(`n:${e.toNode}`)),
      ),
    };
  }
  function duplicate(items = selectedItems()) {
    const ids = new Map<string, string>();
    const first = items.nodes[0];
    let dx = 16,
      dy = 16;
    if (first) {
      const { clientWidth, clientHeight } = stage.current!;
      const x = view.x + first.x * view.scale,
        y = view.y + first.y * view.scale;
      if (
        x + first.width * view.scale < 0 || x > clientWidth ||
        y + first.height * view.scale < 0 || y > clientHeight
      ) {
        dx = Math.round((clientWidth / 2 - x) / view.scale - first.width / 2);
        dy = Math.round((centerY() - y) / view.scale - first.height / 2);
      }
      const occupied = new Set(board.nodes.map((n) => `${n.x},${n.y}`));
      while (occupied.has(`${first.x + dx},${first.y + dy}`)) {
        dx += 16;
        dy += 16;
      }
    }
    const copies = items.nodes.map((n) => {
      const copy = { ...n, id: id(), x: n.x + dx, y: n.y + dy };
      ids.set(n.id, copy.id);
      return copy;
    });
    if (copies.some((n) => !Number.isSafeInteger(n.x) || !Number.isSafeInteger(n.y))) return;
    const edges = items.edges.map((e) => ({
      ...e,
      id: id(),
      fromNode: ids.get(e.fromNode) ?? e.fromNode,
      toNode: ids.get(e.toNode) ?? e.toNode,
      ...(ids.size || e.beepkyBend ? {} : { beepkyBend: [16, 16] as Point }),
    }));
    save({ nodes: [...board.nodes, ...copies], edges: [...board.edges, ...edges] });
    activate("selection");
    setSelection(new Set([...copies.map((n) => `n:${n.id}`), ...edges.map((e) => `e:${e.id}`)]));
  }
  function link(fromNode: string, toNode: string) {
    const edge = {
      id: id(),
      fromNode,
      toNode,
      toEnd: active === "line" ? "none" : "arrow",
      ...preset,
    } as const;
    save({ edges: [...board.edges, edge] });
    clear();
    if (!locked) {
      setTool("selection");
      select(`e:${edge.id}`);
    }
  }
  function activate(next: Tool) {
    clear();
    setTool(next);
    stage.current?.focus({ preventScroll: true });
  }
  function point(event: React.PointerEvent): Point {
    const rect = stage.current!.getBoundingClientRect();
    return [
      Math.round((event.clientX - rect.left - view.x) / view.scale),
      Math.round((event.clientY - rect.top - view.y) / view.scale),
    ];
  }
  function snapAt(point: Point) {
    return snapCard(board.nodes, point, 14 / view.scale);
  }
  function eraseAt(event: React.PointerEvent, ids: Set<string>) {
    const target = hit(event.clientX, event.clientY);
    if (!target || ids.has(target)) return;
    ids.add(target);
    setErasing(new Set(ids));
  }
  function begin(event: React.PointerEvent<HTMLDivElement>) {
    const target = event.target as Element;
    if (target.closest("textarea") || event.button > 1) return;
    const touches = fingers.current;
    if (!touches.size) pinching.current = false;
    if (event.pointerType === "touch") {
      touches.set(event.pointerId, [event.clientX, event.clientY]);
      if (touches.size > 1) {
        pinching.current = true;
        cancelDrag();
        event.currentTarget.setPointerCapture(event.pointerId);
        return;
      }
    }
    if (drag.current) return;
    if (active === "selection" && event.button === 0 && target.closest("a, button, video, audio")) return;
    const mode = event.button === 1 ? "hand" : active;
    const key = target.closest<HTMLElement>("[data-canvas-id]")?.dataset.canvasId;
    const card = key?.startsWith("n:") ? cards.get(key.slice(2)) : undefined;
    if (mode === "selection" && key && !card) return;
    if (mode === "text" && card?.type === "text" && !card.beepkyPoints) {
      event.preventDefault();
      if (!locked) setTool("selection");
      select(`n:${card.id}`);
      edit("start");
      return;
    }
    const d: Drag = { pointer: event.pointerId, x: event.clientX, y: event.clientY, view };
    drag.current = d;
    if (mode === "selection" && target.matches(".canvas-bend") && bend) {
      const straight = edge
        ? connection(
            { ...edge, beepkyRoute: "straight", beepkyBend: undefined },
            cards.get(edge.fromNode)!,
            cards.get(edge.toNode)!,
          )
        : linePath({ ...node!, beepkyRoute: "straight", beepkyBend: undefined });
      d.bend = [bend.x - straight.x, bend.y - straight.y];
    } else if (mode === "selection" && card) {
      d.card = card;
      d.resize = target.matches(".canvas-resize");
      d.wasSelected = selection.has(`n:${card.id}`);
      if (!d.wasSelected) select(key, event.shiftKey);
    } else if (mode === "selection") {
      edit(false);
      d.marquee = { start: point(event), base: event.shiftKey ? selection : new Set() };
      setSelection(d.marquee.base);
    } else if (mode !== "hand") {
      clear();
      if (mode === "eraser") {
        d.erasing = new Set();
        eraseAt(event, d.erasing);
      } else {
        const start = point(event);
        const from = linking ? (source?.id ?? snapAt(start)) : undefined;
        d.drawing = { id: id(), shape: mode, start, samples: [], from };
        setSnap(from);
      }
    }
    if (event.button === 1) event.preventDefault();
    const el = d.card ? target.closest<HTMLElement>(".canvas-card")! : event.currentTarget;
    el.focus({ preventScroll: true });
    el.setPointerCapture(event.pointerId);
  }
  function move(event: React.PointerEvent) {
    const touches = fingers.current;
    const previous = touches.get(event.pointerId);
    if (previous) {
      const { clientX: x, clientY: y } = event;
      const next: Point = [x, y];
      touches.set(event.pointerId, next);
      if (pinching.current) {
        if (touches.size !== 2) return;
        const [a, b] = touches.values();
        const [u, v] = a === next ? b : a;
        const [px, py] = previous;
        const distance = Math.hypot(px - u, py - v);
        if (distance < 1) return;
        const { left, top } = stage.current!.getBoundingClientRect();
        // Keep the board point under the moving midpoint, including two-finger pans.
        zoom(
          Math.hypot(x - u, y - v) / distance,
          (px + u) / 2 - left, (py + v) / 2 - top,
          (x + u) / 2 - left, (y + v) / 2 - top,
        );
        return;
      }
    }
    const d = drag.current;
    if (linking && !d) setSnap(snapAt(point(event)));
    if (!d || d.pointer !== event.pointerId) return;
    if (d.erasing) return eraseAt(event, d.erasing);
    if (d.drawing) {
      const { id, shape, start, samples } = d.drawing;
      const end = point(event);
      if (d.drawing.from !== undefined) {
        const to = snapAt(end);
        setSnap(to);
        if (to !== undefined) return setPreview(undefined);
      }
      const last = samples.at(-1) ?? start;
      if (shape === "draw" && Math.hypot(end[0] - last[0], end[1] - last[1]) * view.scale >= 2)
        samples.push(end);
      setPreview({ ...drawing(id, shape, start, end, samples, event.shiftKey), ...defaults[shape] });
      return;
    }
    const dx = event.clientX - d.x,
      dy = event.clientY - d.y;
    if (d.bend)
      return setBendPreview([
        Math.round(d.bend[0] + dx / view.scale),
        Math.round(d.bend[1] + dy / view.scale),
      ]);
    if ((d.card || d.marquee) && Math.hypot(dx, dy) < 4 && !preview && !marquee) return;
    if (d.marquee) {
      const [x, y] = d.marquee.start;
      const [x2, y2] = point(event);
      const left = Math.min(x, x2),
        top = Math.min(y, y2);
      const width = Math.abs(x2 - x),
        height = Math.abs(y2 - y);
      setMarquee({ left, top, width, height });
      const ids = new Set(d.marquee.base);
      for (const n of board.nodes) {
        if (n.x >= left && n.y >= top && n.x + n.width <= left + width && n.y + n.height <= top + height)
          ids.add(`n:${n.id}`);
      }
      setSelection(ids);
      return;
    }
    const n = d.card;
    if (!n) return setView({ ...d.view, x: d.view.x + dx, y: d.view.y + dy });
    const x = Math.round(dx / view.scale),
      y = Math.round(dy / view.scale);
    if (!d.resize) return setPreview({ ...n, x: n.x + x, y: n.y + y });
    const width = Math.max(24, n.width + x),
      height = Math.max(24, n.height + y);
    const beepkyPoints = n.beepkyPoints?.map(
      ([px, py]): Point => [Math.round((px * width) / n.width), Math.round((py * height) / n.height)],
    );
    setPreview({ ...n, width, height, beepkyPoints, beepkyAutoSize: undefined });
  }
  function cancelDrag() {
    drag.current = null;
    setBendPreview(undefined);
    setMarquee(undefined);
    setSnap(undefined);
    setPreview(undefined);
    setErasing(new Set());
  }
  function end(event: React.PointerEvent) {
    fingers.current.delete(event.pointerId);
    const d = drag.current;
    if (!d || d.pointer !== event.pointerId) return;
    cancelDrag();
    if (event.type !== "pointerup") return;
    if (d.bend && bendPreview) return update({ beepkyBend: bendPreview });
    if (d.erasing) return remove(d.erasing);
    if (d.drawing) {
      const { id, shape, start, samples, from } = d.drawing;
      const end = point(event);
      if (from !== undefined) {
        const to = snapAt(end);
        if (to === from) return select(`n:${from}`);
        if (to !== undefined) return link(from, to);
      }
      const repeat = locked || shape === "draw";
      if (!repeat) setTool("selection");
      const card = { ...drawing(id, shape, start, end, samples, event.shiftKey), ...defaults[shape] };
      save({ nodes: [...board.nodes, card] });
      if (!repeat || shape === "text" || shape === "note") select(`n:${id}`);
      if (shape === "text" || shape === "note") edit("start");
    } else if (preview && d.card && (event.clientX !== d.x || event.clientY !== d.y)) {
      save({ nodes: [...cards.values()] });
    } else if (d.card && d.wasSelected && !preview) {
      select(`n:${d.card.id}`, event.shiftKey);
    }
  }

  function ignore(event: Event) {
    const el = stage.current;
    return (
      !el ||
      editing ||
      event.defaultPrevented ||
      el.closest("[inert], [hidden]") ||
      document.querySelector("dialog[open]") ||
      ("showPopover" in HTMLElement.prototype && document.querySelector(":popover-open")) ||
      (event.target instanceof Element &&
        (event.target.closest("input, textarea, select, [contenteditable=true]") ||
          (event.target !== document.body && !el.closest(".canvas-editor")?.contains(event.target))))
    );
  }
  const clipboard = useEffectEvent((event: Event) => {
    if (drag.current || ignore(event) || (event.type.endsWith("copy") && !selection.size)) return;
    // WebKit checks whether Edit menu commands are enabled before dispatching copy/paste.
    if (event.type === "beforecopy" || event.type === "beforepaste") return event.preventDefault();
    const data = (event as ClipboardEvent).clipboardData;
    if (!data) return;
    if (event.type === "copy") {
      data.setData("text/plain", JSON.stringify(selectedItems()));
    } else {
      const items = parseCanvas(data.getData("text/plain"), cards);
      if (!items || (!items.nodes.length && !items.edges.length)) return;
      duplicate(items);
    }
    event.preventDefault();
  });
  const keyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.isComposing || event.altKey || ignore(event)) return;
    const el = stage.current;
    const key = event.key.toLowerCase();
    const mod = event.metaKey || event.ctrlKey;
    if (key === "escape") {
      cancelDrag();
      activate("selection");
    } else if (drag.current) return;
    else if (mod) {
      if (key === "z" || key === "y") {
        if (event.shiftKey || key === "y") restore(future, past);
        else restore(past, future);
      } else if (key === "a") {
        setTool("selection");
        setSelection(new Set(board.nodes.map((n) => `n:${n.id}`)));
      } else if (key === "0") zoom(1 / view.scale);
      else if (key === "=" || key === "+") zoom(1.25);
      else if (key === "-") zoom(0.8);
      else if (key === "d" && selection.size) duplicate();
      else if (selection.size && (key === "[" || key === "]"))
        save(
          reorder(
            board,
            selection,
            key === "[" ? (event.shiftKey ? "back" : "down") : event.shiftKey ? "front" : "up",
          ),
        );
      else return;
    } else if (event.shiftKey && ["Digit1", "Digit2"].includes(event.code)) fit(event.code === "Digit2");
    else if (key === " ") {
      if ((event.target as Element)?.closest?.("button")) return;
      holdSpace(true);
    } else if (key === "q") {
      if (!event.repeat) lock((v) => !v);
    } else if (key === "9") add("file");
    else if (key === "backspace" || key === "delete") remove();
    else if (key === "enter" && item && !node?.beepkyPoints && event.target === el) edit("start");
    else if (key.startsWith("arrow") && board.nodes.some((n) => selection.has(`n:${n.id}`))) {
      const step = event.shiftKey ? 10 : 1;
      const dx = key === "arrowleft" ? -step : key === "arrowright" ? step : 0;
      const dy = key === "arrowup" ? -step : key === "arrowdown" ? step : 0;
      save({ nodes: moveSelected(dx, dy) }, event.repeat);
    } else {
      const match = tools.find(([, , letter, , digit]) => key === letter.toLowerCase() || key === digit);
      if (!match) return;
      activate(match[0]);
    }
    event.preventDefault();
  });
  useEffect(() => {
    const up = (event: KeyboardEvent) => {
      if (event.key === " ") holdSpace(false);
    };
    const blur = () => {
      holdSpace(false);
      cancelDrag();
    };
    const clipboardEvents = ["beforecopy", "beforepaste", "copy", "paste"];
    for (const type of clipboardEvents) window.addEventListener(type, clipboard);
    window.addEventListener("keydown", keyDown);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      for (const type of clipboardEvents) window.removeEventListener(type, clipboard);
      window.removeEventListener("keydown", keyDown);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, []);
  const fieldLabel = {
    file: "File path from location root",
    url: "Web address",
    text: "Card text",
    label: "Label",
  }[field];
  const input = editing && item && (
    <textarea
      autoFocus
      className="canvas-inline"
      aria-label={fieldLabel}
      placeholder={node?.beepkyAutoSize === true ? undefined : fieldLabel}
      rows={1}
      value={label ?? ""}
      onChange={(event) => update({ [field]: event.target.value })}
      onBlur={(event) => {
        if (!palette.current?.contains(event.relatedTarget)) edit(false);
      }}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Tab" && !event.shiftKey) {
          event.preventDefault();
          palette.current?.querySelector("button")?.focus();
        }
        if (
          event.key === "Escape" ||
          (event.key === "Enter" && (field !== "text" || event.metaKey || event.ctrlKey))
        ) {
          event.preventDefault();
          edit(false);
        }
      }}
    />
  );
  const edgePosition =
    editing && edge && connection(edge, cards.get(edge.fromNode)!, cards.get(edge.toNode)!);
  return (
    <div
      className="canvas-editor"
      data-blueprint={theme?.blueprint || undefined}
      data-sketch={!!theme?.sketch || undefined}
      data-tool={active}
      onKeyDown={(event) => {
        if (editing && event.key === "Escape") edit(false);
      }}
    >
      <div>
        <div
          className="canvas-stage"
          ref={stage}
          role="region"
          aria-label="Canvas"
          tabIndex={0}
          style={
            {
              backgroundPosition: `${view.x}px ${view.y}px`,
              "--canvas-step": `${Math.max(8, 20 * view.scale)}px`,
            } as CSSProperties
          }
          onClickCapture={(event) => {
            if (pinching.current && event.detail) {
              event.preventDefault();
              event.stopPropagation();
              return;
            }
            const link = (event.target as Element).closest("a");
            if (!link) return;
            event.preventDefault();
            event.stopPropagation();
            const href = link.dataset.mdTarget ?? link.getAttribute("href");
            if (href && active === "selection") onLink?.(href, link.dataset.mdRef);
          }}
          onPointerDownCapture={begin}
          onAuxClick={(event) => {
            if (event.button === 1) event.preventDefault();
          }}
          onPointerMove={move}
          onPointerLeave={() => setSnap(undefined)}
          onPointerUp={end}
          onPointerCancel={end}
          onDoubleClick={(e) => {
            if (pinching.current || active !== "selection" || e.target !== e.currentTarget) return;
            const rect = e.currentTarget.getBoundingClientRect();
            add("text", e.clientX - rect.left, e.clientY - rect.top);
          }}
        >
          <div
            className="canvas-plane"
            style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}
          >
            {[...cards.values()].map((n, i) => {
              const group = n.type === "group";
              const image = group ? n.background : n.type === "file" ? n.file : undefined;
              const shape = n.beepkyShape;
              const points = n.beepkyPoints;
              const special = shape === "ellipse" || shape === "diamond";
              const sketch = sketchFor(n);
              const path = points
                ? shape === "line" || shape === "arrow"
                  ? (n === node && bend ? bend : linePath(n)).path
                  : `M${points.join(" L")}`
                : framePath(n);
              const dash = n.beepkyStrokeStyle ?? (group ? "dashed" : "solid");
              const inline = node === n && input;
              const content =
                inline ||
                (n.type === "text" ? (
                  <CardText text={n.text ?? ""} codeBlock={codeBlock} />
                ) : (
                  <span>
                    {n[fields[n.type]] || n.type}
                    {n.type === "file" && n.subpath}
                  </span>
                ));
              return (
                <div
                  key={n.id}
                  role={inline ? undefined : "button"}
                  tabIndex={inline ? undefined : 0}
                  aria-pressed={inline ? undefined : selection.has(`n:${n.id}`)}
                  aria-label={shape && !n.text ? shape : undefined}
                  className="canvas-card"
                  data-type={n.type}
                  data-sketch={!!sketch || undefined}
                  data-canvas-id={`n:${n.id}`}
                  data-shape={shape}
                  data-unfilled={n.beepkyFill === false || undefined}
                  data-auto={n.beepkyAutoSize || undefined}
                  data-snap={n === source || n === target || undefined}
                  data-erasing={erasing.has(`n:${n.id}`) || undefined}
                  data-preview={drag.current?.drawing?.id === n.id || undefined}
                  style={
                    {
                      left: n.x,
                      top: n.y,
                      width: n.width,
                      height: n.height,
                      zIndex: inline ? cards.size * 2 + 2 : 2 * i + 1,
                      opacity: erasing.has(`n:${n.id}`) ? undefined : (n.beepkyOpacity ?? 100) / 100,
                      "--card-color": color(n.color),
                      "--stroke-width": n.beepkyStrokeWidth,
                      borderWidth:
                        !sketch && !points && shape !== "text" && shape !== "note"
                          ? n.beepkyStrokeWidth
                          : undefined,
                      "--stroke-dash": dashes[dash] ?? "none",
                      borderStyle: points || shape === "text" || shape === "note" ? undefined : dash,
                    } as CSSProperties
                  }
                  onClick={(event) => {
                    if (!event.detail && active === "selection") select(`n:${n.id}`, event.shiftKey);
                  }}
                  onDoubleClick={() => {
                    if (!points && active === "selection") edit("start");
                  }}
                  onKeyDown={(e) => {
                    if ((e.target as Element).closest("a, button, video, audio")) {
                      if (e.key === "Enter" && (e.target as Element).matches("a[data-md-target]"))
                        (e.target as HTMLElement).click();
                      e.stopPropagation();
                      return;
                    }
                    if (e.key === "Enter") {
                      e.preventDefault();
                      if (source && source !== n) return link(source.id, n.id);
                      select(`n:${n.id}`);
                      if (!linking && !points) edit("start");
                    }
                  }}
                >
                  {image && (
                    <Attachment
                      key={image}
                      path={image}
                      mode={group ? (n.backgroundStyle ?? "cover") : undefined}
                    />
                  )}
                  {shape === "note" ? (
                    <div
                      className="sticky-sheet"
                      style={{ "--tilt": n.id.charCodeAt(0) % 2 ? "-1.5deg" : "1.5deg" } as CSSProperties}
                    >
                      <div className="canvas-caption">{content}</div>
                    </div>
                  ) : points ? (
                    <svg className="canvas-stroke" aria-hidden="true">
                      <path d={path} stroke="transparent" strokeWidth={14} />
                      <g
                        strokeDasharray={dashes[dash]}
                        markerStart={n.fromEnd === "arrow" ? `url(#${marker}-arrow)` : undefined}
                        markerEnd={
                          (n.toEnd ?? (shape === "arrow" ? "arrow" : "none")) === "arrow"
                            ? `url(#${marker}-arrow)`
                            : undefined
                        }
                      >
                        {sketch && (shape !== "draw" || n.beepkyRoughness) ? (
                          <sketch.Line id={n.id} d={path} roughness={n.beepkyRoughness} />
                        ) : (
                          <path d={path} />
                        )}
                      </g>
                    </svg>
                  ) : (
                    shape !== "text" && (
                      <>
                        {special && (
                          <svg className="canvas-shape" aria-hidden="true">
                            <path d={path} />
                          </svg>
                        )}
                        {sketch && (
                          <sketch.Frame
                            id={n.id}
                            width={n.width}
                            height={n.height}
                            d={path}
                            roughness={n.beepkyRoughness}
                            hatch={n.beepkyFill !== false && (!group || !!color(n.color))}
                          />
                        )}
                      </>
                    )
                  )}
                  {!points && shape !== "note" && (
                    <div className="canvas-caption">
                      {group && <Frame aria-hidden="true" />}
                      {n.type === "file" &&
                        (isCanvas(n.file!) ? <Whiteboard /> : <File aria-hidden="true" />)}
                      {n.type === "link" && <Link2 aria-hidden="true" />}
                      {content}
                    </div>
                  )}
                  {inline && n.beepkyAutoSize === true && (
                    <span ref={measure} className="canvas-measure" aria-hidden="true" />
                  )}
                  {node === n && !linking && <span className="canvas-resize" title="Drag to resize" />}
                </div>
              );
            })}
            <svg className="canvas-edges" width="1" height="1" style={{ zIndex: cards.size * 2 + 1 }}>
              <marker
                id={`${marker}-arrow`}
                markerWidth="8"
                markerHeight="8"
                refX="7"
                refY="4"
                orient="auto-start-reverse"
              >
                <path d="M1 1 L7 4 L1 7" fill="none" stroke="context-stroke" strokeWidth="1" />
              </marker>
              {source && target && source !== target && (
                <path
                  className="canvas-binding"
                  d={connection(preset ?? {}, source, target).path}
                  style={{ stroke: color(preset?.color), strokeWidth: preset?.beepkyStrokeWidth }}
                  strokeDasharray={dashes[preset?.beepkyStrokeStyle ?? "solid"]}
                  markerStart={preset?.fromEnd === "arrow" ? `url(#${marker}-arrow)` : undefined}
                  markerEnd={
                    (preset?.toEnd ?? (active === "arrow" ? "arrow" : "none")) === "arrow"
                      ? `url(#${marker}-arrow)`
                      : undefined
                  }
                />
              )}
            </svg>
            {board.edges.map((e, i) => {
              const sketch = sketchFor(e);
              const { path, x, y } =
                edge === e && bend ? bend : connection(e, cards.get(e.fromNode)!, cards.get(e.toNode)!);
              const selected = selection.has(`e:${e.id}`);
              const stroke = color(e.color) ?? (selected ? "var(--foreground)" : "var(--muted-foreground)");
              const arrow = `url(#${marker}-${i})`;
              function pick(toggle = false) {
                select(`e:${e.id}`, toggle);
                setTool("selection");
              }
              return (
                <svg
                  key={e.id}
                  className="canvas-edges"
                  width="1"
                  height="1"
                  style={{
                    zIndex: Math.min(cards.size, Math.max(0, e.beepkyLayer ?? cards.size)) * 2,
                    opacity: (e.beepkyOpacity ?? 100) / 100,
                  }}
                >
                  <g
                    role="button"
                    tabIndex={0}
                    data-canvas-id={`e:${e.id}`}
                    data-erasing={erasing.has(`e:${e.id}`) || undefined}
                    aria-label={e.label || "Connection"}
                    aria-pressed={selected}
                    onClick={(event) => pick(event.shiftKey)}
                    onDoubleClick={() => edit("start")}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        pick();
                        edit("start");
                      }
                    }}
                  >
                    <marker
                      id={`${marker}-${i}`}
                      markerWidth="7"
                      markerHeight="7"
                      refX="7"
                      refY="3.5"
                      orient="auto-start-reverse"
                    >
                      {sketch ? (
                        <path d="M1 1 L6.5 3.5 L1 6" fill="none" stroke={stroke} strokeWidth="1" />
                      ) : (
                        <path d="M0 0 L7 3.5 L0 7Z" fill={stroke} />
                      )}
                    </marker>
                    <path d={path} fill="none" stroke="transparent" strokeWidth="16" />
                    <g
                      fill="none"
                      stroke={stroke}
                      strokeWidth={e.beepkyStrokeWidth ?? 2}
                      strokeDasharray={dashes[e.beepkyStrokeStyle ?? "solid"]}
                      strokeLinecap="round"
                      markerStart={e.fromEnd === "arrow" ? arrow : undefined}
                      markerEnd={e.toEnd === "none" ? undefined : arrow}
                    >
                      {sketch ? (
                        <sketch.Line id={e.id} d={path} roughness={e.beepkyRoughness} />
                      ) : (
                        <path d={path} />
                      )}
                    </g>
                    {e.label && !(edge === e && editing) && (
                      <text x={x} y={y} textAnchor="middle" dominantBaseline="middle">
                        {e.label}
                      </text>
                    )}
                  </g>
                </svg>
              );
            })}
            {bend && (
              <span
                className="canvas-bend"
                title="Drag to bend line"
                style={{ left: (node?.x ?? 0) + bend.x, top: (node?.y ?? 0) + bend.y }}
              />
            )}
            {marquee && <div className="canvas-marquee" style={marquee} />}
            {edgePosition && (
              <div className="canvas-edge-input" style={{ left: edgePosition.x, top: edgePosition.y }}>
                {input}
              </div>
            )}
          </div>
          {!cards.size && active === "selection" && (
            <span className="canvas-hint">
              To move canvas, hold <kbd>Scroll wheel</kbd> or <kbd>Space</kbd> while dragging, or use the hand
              tool
            </span>
          )}
        </div>
        <CanvasTools tool={active} choose={activate} locked={locked} lock={() => lock(!locked)} add={add} />
        <div className="canvas-tools canvas-history">
          <button
            title="Undo"
            aria-label="Undo"
            disabled={!past.length}
            onClick={() => restore(past, future)}
          >
            <Undo2 />
          </button>
          <button
            title="Redo"
            aria-label="Redo"
            disabled={!future.length}
            onClick={() => restore(future, past)}
          >
            <Redo2 />
          </button>
          {theme && (
            <>
              <button
                title="Sketch style"
                aria-label="Sketch style"
                aria-pressed={theme.sketch}
                onClick={theme.toggleSketch}
              >
                <PencilRuler />
              </button>
              <button
                title="Blueprint canvas theme"
                aria-label="Blueprint canvas theme"
                aria-pressed={theme.blueprint}
                onClick={theme.toggle}
              >
                <Grid3X3 />
              </button>
            </>
          )}
        </div>
        {source && !drag.current && (
          <div className="canvas-tools canvas-selection">
            <button onClick={() => activate("selection")}>Select another card · Cancel</button>
          </div>
        )}
        <div className="canvas-tools canvas-zoom">
          <button title="Zoom out" aria-label="Zoom out" onClick={() => zoom(0.8)}>
            <Minus />
          </button>
          <button title="Actual size" onClick={() => zoom(1 / view.scale)}>
            {Math.round(view.scale * 100)}%
          </button>
          <button title="Zoom in" aria-label="Zoom in" onClick={() => zoom(1.25)}>
            <Plus />
          </button>
          <button title="Fit canvas" aria-label="Fit canvas" onClick={() => fit()}>
            <Maximize />
          </button>
        </div>
      </div>
      {!editing && !marquee && !source && (selection.size > 0 || drawingTool) && (
        <CanvasProperties
          key={single ?? drawingTool ?? "multiple"}
          style={{ ...style, beepkyRoute: style.beepkyRoute ?? (edge ? "curved" : "straight") }}
          change={update}
          selected={selection.size > 0}
          right={board.nodes.some((n) => selection.has(`n:${n.id}`) && view.x + n.x * view.scale < 230)}
          line={line}
          arrow={!!edge || shape === "arrow"}
          outline={shape !== "note" && shape !== "text"}
          fill={fills.size > 1 ? "mixed" : fills.values().next().value}
          sketch={!!theme?.sketch}
          layer={(direction) => save(reorder(board, selection, direction))}
          duplicate={() => duplicate()}
          remove={() => remove()}
          edit={item && !node?.beepkyPoints ? () => edit("start") : undefined}
          connect={node && !node.beepkyPoints ? () => setTool("arrow") : undefined}
          open={href && onLink ? () => onLink(href) : undefined}
          bending={bending}
          bend={
            edge || (node?.beepkyPoints && line) ? () => setBendId(bending ? undefined : single) : undefined
          }
        />
      )}
      {editing && item && (
        <div
          ref={palette}
          className="canvas-tools canvas-selection canvas-input"
          role="group"
          aria-label="Edit canvas item"
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) edit(false);
          }}
          onMouseDown={(event) => {
            if (editing) event.preventDefault();
          }}
        >
          <Swatches value={item.color} change={update} />
          <button className="canvas-done" onClick={() => edit(false)}>
            Done
          </button>
        </div>
      )}
    </div>
  );
}
