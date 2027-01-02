export const isCanvas = (name: string) => /\.canvas$/i.test(name);
export const blankCanvas = {
  name: "Untitled.canvas",
  content: '{\n  "nodes": [],\n  "edges": []\n}\n',
};

export const fields = { text: "text", file: "file", link: "url", group: "label" } as const;
export type Shape = "rectangle" | "diamond" | "ellipse" | "arrow" | "line" | "draw" | "text" | "note";
export type Point = [number, number];
export type Stroke = {
  color?: string;
  beepkyFill?: boolean;
  beepkyStrokeWidth?: 1 | 2 | 4;
  beepkyStrokeStyle?: "solid" | "dashed" | "dotted";
  beepkyRoughness?: 0 | 1 | 2;
  beepkyOpacity?: number;
  beepkyRoute?: "straight" | "curved" | "elbow";
  beepkyBend?: Point;
  beepkyLink?: string;
  fromEnd?: "none" | "arrow";
  toEnd?: "none" | "arrow";
};
export type Card = Stroke & {
  id: string;
  type: keyof typeof fields;
  x: number;
  y: number;
  width: number;
  height: number;
  text?: string;
  file?: string;
  subpath?: string;
  url?: string;
  label?: string;
  background?: string;
  backgroundStyle?: string;
  // Other JSON Canvas readers still get standard text nodes and their bounds.
  beepkyShape?: Shape;
  beepkyAutoSize?: boolean;
  beepkyPoints?: Point[];
};
type Side = "top" | "right" | "bottom" | "left";
export type Edge = Stroke & {
  id: string;
  fromNode: string;
  toNode: string;
  fromSide?: Side;
  toSide?: Side;
  // Number of cards behind this connection. Unspecified connections are on top.
  beepkyLayer?: number;
  label?: string;
};
export type Board = { nodes: Card[]; edges: Edge[]; beepkyIcon?: string };

export function serializeCanvas(value: string, board: Board) {
  const indent = value.match(/\n([ \t]+)"/)?.[1];
  const json = JSON.stringify(board, null, indent);
  const newline = value.includes("\r\n") ? "\r\n" : "\n";
  return (value.startsWith("\uFEFF") ? "\uFEFF" : "") +
    json.replaceAll("\n", newline) + (value.endsWith("\n") ? newline : "");
}

function validStroke(s: Stroke) {
  return (
    (s.beepkyFill === undefined || typeof s.beepkyFill === "boolean") &&
    (s.beepkyStrokeWidth === undefined || [1, 2, 4].includes(s.beepkyStrokeWidth)) &&
    (s.beepkyStrokeStyle === undefined || ["solid", "dashed", "dotted"].includes(s.beepkyStrokeStyle)) &&
    (s.beepkyRoughness === undefined || [0, 1, 2].includes(s.beepkyRoughness)) &&
    (s.beepkyOpacity === undefined ||
      (Number.isFinite(s.beepkyOpacity) && s.beepkyOpacity >= 0 && s.beepkyOpacity <= 100)) &&
    (s.beepkyRoute === undefined || ["straight", "curved", "elbow"].includes(s.beepkyRoute)) &&
    (s.beepkyBend === undefined ||
      (Array.isArray(s.beepkyBend) &&
        s.beepkyBend.length === 2 &&
        s.beepkyBend.every(Number.isSafeInteger))) &&
    (s.beepkyLink === undefined || typeof s.beepkyLink === "string")
  );
}

// Keep the original objects, including extension fields, for round-tripping.
export function parseCanvas(value: string, existing?: ReadonlyMap<string, Card>): Board | undefined {
  try {
    const board = JSON.parse(value.replace(/^\uFEFF/, ""));
    if (!board || typeof board !== "object" || Array.isArray(board)) return;
    const { nodes = [], edges = [] } = board;
    if (!Array.isArray(nodes) || !Array.isArray(edges)) return;
    const ids = new Set<string>();
    for (const n of nodes) {
      if (
        !n ||
        !validStroke(n) ||
        typeof n.id !== "string" ||
        ids.has(n.id) ||
        typeof n.type !== "string" ||
        !Object.hasOwn(fields, n.type) ||
        ![n.x, n.y, n.width, n.height].every(Number.isSafeInteger) ||
        n.width <= 0 ||
        n.height <= 0 ||
        (n.type !== "group" && typeof n[fields[n.type as Card["type"]]] !== "string") ||
        [n.label, n.subpath, n.background, n.beepkyShape].some(
          (v) => v !== undefined && typeof v !== "string",
        ) ||
        (n.beepkyPoints !== undefined &&
          (!Array.isArray(n.beepkyPoints) ||
            n.beepkyPoints.length < 2 ||
            !n.beepkyPoints.every(
              (p: unknown) => Array.isArray(p) && p.length === 2 && p.every(Number.isSafeInteger),
            )))
      )
        return;
      ids.add(n.id);
    }
    // A clipboard fragment can connect to unselected cards on the destination board.
    const hasNode = (id: string) => ids.has(id) || existing?.has(id);
    const edgeIds = new Set<string>();
    for (const edge of edges) {
      if (
        !edge ||
        !validStroke(edge) ||
        (edge.beepkyLayer !== undefined && !Number.isSafeInteger(edge.beepkyLayer)) ||
        typeof edge.id !== "string" ||
        edgeIds.has(edge.id) ||
        !hasNode(edge.fromNode) ||
        !hasNode(edge.toNode) ||
        (edge.label !== undefined && typeof edge.label !== "string")
      )
        return;
      edgeIds.add(edge.id);
    }
    return { ...board, nodes, edges };
  } catch {
    return;
  }
}

export function canvasTitle(value: string) {
  // Drawings and stickies also use JSON Canvas text nodes.
  const first = parseCanvas(value)?.nodes.find(
    (n) => n.type === "text" && (!n.beepkyShape || n.beepkyShape === "text") && n.text?.trim(),
  );
  const line = first?.text?.trim().split(/[\r\n]/, 1)[0] ?? "";
  return line.trim().replace(/^#{1,6}(?:\s+|$)/, "").replace(/\s+#+$/, "").trim().match(/^.{0,160}/u)![0];
}

export function reorder(board: Board, selected: Set<string>, direction: "back" | "down" | "up" | "front") {
  const items = [
    ...board.nodes.map((node, i) => ({ key: `n:${node.id}`, node, z: 2 * i + 1 })),
    ...board.edges.map((edge) => ({
      key: `e:${edge.id}`,
      edge,
      z: 2 * (edge.beepkyLayer ?? board.nodes.length),
    })),
  ].sort((a, b) => a.z - b.z);
  const reverse = direction === "up" || direction === "front";
  if (reverse) items.reverse();
  if (direction === "front" || direction === "back") {
    items.sort((a, b) => Number(selected.has(b.key)) - Number(selected.has(a.key)));
  } else {
    for (let i = 1; i < items.length; i++) {
      if (selected.has(items[i].key) && !selected.has(items[i - 1].key))
        [items[i - 1], items[i]] = [items[i], items[i - 1]];
    }
  }
  if (reverse) items.reverse();
  const nodes: Card[] = [],
    edges: Edge[] = [];
  for (const item of items) {
    if ("node" in item) nodes.push(item.node);
    else
      edges.push({
        ...item.edge,
        beepkyLayer: nodes.length === board.nodes.length ? undefined : nodes.length,
      });
  }
  return { nodes, edges };
}

export function framePath({ width, height, beepkyShape }: Card) {
  const x = width / 2,
    y = height / 2;
  if (beepkyShape === "diamond") return `M${x} 0 L${width} ${y} ${x} ${height} 0 ${y} Z`;
  if (beepkyShape === "ellipse") return `M0 ${y} a${x} ${y} 0 1 0 ${width} 0 a${x} ${y} 0 1 0 ${-width} 0`;
  const r = Math.min(12, x, y),
    w = width - 2 * r,
    h = height - 2 * r;
  return `M${r},0 h${w} q${r},0 ${r},${r} v${h} q0,${r} ${-r},${r}
    h${-w} q${-r},0 ${-r},${-r} v${-h} q0,${-r} ${r},${-r} Z`;
}

export function drawing(
  id: string,
  shape: Shape,
  start: Point,
  end: Point,
  samples: Point[],
  shift: boolean,
): Card {
  let [dx, dy] = [end[0] - start[0], end[1] - start[1]];
  const line = shape === "arrow" || shape === "line";
  const card: Card = {
    id,
    type: "text",
    text: "",
    beepkyShape: shape,
    x: start[0],
    y: start[1],
    width: 1,
    height: 1,
  };
  if (Math.hypot(dx, dy) < 3 && !samples.length) {
    if (line) dx = 160;
    else if (shape !== "draw") {
      if (shape === "text") return { ...card, width: 24, height: 32, beepkyAutoSize: true };
      const [width, height] = shape === "note" ? [180, 180] : [180, 120];
      return {
        ...card,
        width,
        height,
        x: card.x - width / 2,
        y: card.y - height / 2,
        beepkyAutoSize: shape === "rectangle" || undefined,
      };
    }
  } else if (shift && shape !== "draw") {
    if (line) {
      const angle = (Math.round(Math.atan2(dy, dx) / (Math.PI / 12)) * Math.PI) / 12;
      const length = Math.hypot(dx, dy);
      dx = Math.round(length * Math.cos(angle));
      dy = Math.round(length * Math.sin(angle));
    } else {
      const side = Math.max(Math.abs(dx), Math.abs(dy));
      dx = (Math.sign(dx) || 1) * side;
      dy = (Math.sign(dy) || 1) * side;
    }
  }
  const points: Point[] = [start, ...samples, [start[0] + dx, start[1] + dy]];
  let right = card.x,
    bottom = card.y;
  for (const [x, y] of points) {
    card.x = Math.min(card.x, x);
    card.y = Math.min(card.y, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  const stroke = line || shape === "draw";
  card.width = Math.max(stroke ? 1 : 24, right - card.x);
  card.height = Math.max(stroke ? 1 : 24, bottom - card.y);
  if (stroke) card.beepkyPoints = points.map(([x, y]) => [x - card.x, y - card.y]);
  return card;
}

// Use board geometry, not the topmost DOM element: an edge can cover a card's border.
export function snapCard(nodes: Card[], [x, y]: Point, tolerance: number) {
  let nearest: Card | undefined;
  let group: Card | undefined;
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i];
    if (n.beepkyPoints) continue;
    const dx = Math.max(n.x - x, x - n.x - n.width, 0);
    const dy = Math.max(n.y - y, y - n.y - n.height, 0);
    const distance = Math.hypot(dx, dy);
    if (distance > tolerance || (nearest && distance === tolerance)) continue;
    if (n.type === "group") {
      group ??= n;
      continue;
    }
    nearest = n;
    if (distance === 0) break;
    tolerance = distance;
  }
  return (nearest ?? group)?.id;
}

export function route(stroke: Stroke, [x1, y1]: Point, [x2, y2]: Point, vertical = false) {
  const curved = stroke.beepkyRoute === "curved";
  const [dx, dy] = stroke.beepkyBend ?? (curved ? [(y2 - y1) / 6, (x1 - x2) / 6] : [0, 0]);
  const mx = (x1 + x2) / 2,
    my = (y1 + y2) / 2;
  const x = mx + dx,
    y = my + dy;
  const start = `M${x1},${y1} `;
  if (stroke.beepkyRoute === "elbow")
    return vertical
      ? { path: `${start}V${y} H${x2} V${y2}`, x: mx, y }
      : { path: `${start}H${x} V${y2} H${x2}`, x, y: my };
  const middle = curved ? `Q${x + dx},${y + dy} ` : stroke.beepkyBend ? `L${x},${y} L` : "L";
  return { path: `${start}${middle}${x2},${y2}`, x, y };
}

export function connection(
  edge: Pick<Edge, "fromSide" | "toSide" | "beepkyRoute" | "beepkyBend">,
  from: Card,
  to: Card,
) {
  function port(node: Card, other: Card, side?: Side) {
    const x = node.x + node.width / 2,
      y = node.y + node.height / 2;
    const dx = other.x + other.width / 2 - x,
      dy = other.y + other.height / 2 - y;
    const direction =
      side ?? (Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? "right" : "left") : dy >= 0 ? "bottom" : "top");
    const horizontal = direction === "left" ? -1 : direction === "right" ? 1 : 0;
    const vertical = direction === "top" ? -1 : direction === "bottom" ? 1 : 0;
    const px = x + (horizontal * node.width) / 2,
      py = y + (vertical * node.height) / 2;
    const bend = Math.max(32, Math.min(160, Math.hypot(dx, dy) / 3));
    return { x: px, y: py, cx: px + horizontal * bend, cy: py + vertical * bend };
  }
  const a = port(from, to, edge.fromSide),
    b = port(to, from, edge.toSide);
  if (edge.beepkyBend || (edge.beepkyRoute && edge.beepkyRoute !== "curved"))
    return route({ beepkyRoute: "curved", ...edge }, [a.x, a.y], [b.x, b.y], a.x === a.cx);
  return {
    path: `M${a.x},${a.y} C${a.cx},${a.cy} ${b.cx},${b.cy} ${b.x},${b.y}`,
    x: (a.x + 3 * a.cx + 3 * b.cx + b.x) / 8,
    y: (a.y + 3 * a.cy + 3 * b.cy + b.y) / 8,
  };
}
