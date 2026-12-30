import { memo } from "react";
import rough from "roughjs";

const pen = rough.generator({ options: { roughness: 1.15, bowing: 1.4 } });

// Keep the same strokes when a card moves or the viewport changes.
function seed(id: string) {
  let value = 173;
  for (let i = 0; i < id.length; i++) value = Math.imul(value, 31) + id.charCodeAt(i);
  return value & 0x7fffffff || 1;
}

export const Frame = memo(function Frame({
  id,
  width,
  height,
  d,
  hatch,
  roughness = 1,
}: {
  id: string;
  width: number;
  height: number;
  d: string;
  hatch: boolean;
  roughness?: number;
}) {
  const shape = pen.path(d, {
    seed: seed(id),
    roughness: roughness * 1.15,
    fill: hatch && width + height < 20000 ? "currentColor" : undefined,
    // Keep the number of hatch lines bounded even for very large groups.
    hachureGap: Math.max(8, (width + height) / 160),
    disableMultiStrokeFill: true,
  });
  return (
    <svg className="canvas-ink" aria-hidden="true" viewBox={`0 0 ${width} ${height}`}>
      {shape.sets.map((set) => (
        <path key={set.type} d={pen.opsToPath(set, 2)} data-hatch={set.type === "fillSketch" || undefined} />
      ))}
    </svg>
  );
});

export const Line = memo(function Line({
  id,
  d,
  roughness = 1,
}: {
  id: string;
  d: string;
  roughness?: number;
}) {
  const [line] = pen.path(d, {
    seed: seed(id),
    roughness: roughness * 1.15,
    disableMultiStroke: true,
    preserveVertices: true,
  }).sets;
  return <path d={line ? pen.opsToPath(line, 2) : d} />;
});
