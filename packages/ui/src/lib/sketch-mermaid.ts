import rough from "roughjs";

// Draw over Pele's sanitized geometry, leaving its layout, fills and text intact.
export function sketchMermaid(svg: SVGSVGElement) {
  const pen = rough.svg(svg, {
    options: {
      roughness: 0.95,
      bowing: 1.4,
      hachureGap: 5,
      fillWeight: 1.4,
      disableMultiStrokeFill: true,
      fixedDecimalPlaceDigits: 2,
    },
  });
  // Stable across font loads, zoom and reopening the same diagram.
  let seed = 173;
  for (const shape of svg.querySelectorAll<SVGElement>(
    ".pele-node > :is(rect, circle, ellipse, polygon, path), .pele-slice",
  )) {
    const stroke = shape.classList.contains("pele-slice")
      ? "var(--_bg)"
      : shape.style.stroke || shape.getAttribute("stroke");
    if (!stroke || stroke === "none") continue;
    const fill = shape.style.fill || shape.getAttribute("fill");
    const options = {
      seed: ++seed,
      stroke,
      strokeWidth: parseFloat(
        shape.style.strokeWidth || shape.getAttribute("stroke-width") || "1.5",
      ),
      fill: fill && fill !== "none" ? stroke : undefined,
    };
    const n = (key: string) => Number(shape.getAttribute(key));
    let ink;
    if (shape.localName === "rect") {
      const r = Math.min(n("rx") || 8, n("width") / 2, n("height") / 2);
      const w = n("width") - 2 * r;
      const h = n("height") - 2 * r;
      ink = pen.path(
        `M${n("x") + r},${n("y")} h${w} q${r},0 ${r},${r}
         v${h} q0,${r} ${-r},${r}
         h${-w} q${-r},0 ${-r},${-r}
         v${-h} q0,${-r} ${r},${-r} Z`,
        options,
      );
    } else if (shape.localName === "circle" || shape.localName === "ellipse") {
      ink = pen.ellipse(
        n("cx"),
        n("cy"),
        2 * (n("r") || n("rx")),
        2 * (n("r") || n("ry")),
        options,
      );
    } else {
      const d = shape.getAttribute("d") || `M${shape.getAttribute("points")}Z`;
      ink = pen.path(d, options);
    }
    const outline = ink.lastElementChild;
    if (!outline) continue;
    if (ink.firstElementChild !== outline)
      ink.firstElementChild?.setAttribute("opacity", "0.19");
    const dash =
      shape.style.strokeDasharray || shape.getAttribute("stroke-dasharray");
    if (dash) outline.setAttribute("stroke-dasharray", dash);
    const transform = shape.getAttribute("transform");
    if (transform) ink.setAttribute("transform", transform);
    ink.setAttribute("class", "sketch-ink");
    shape.style.stroke = "none";
    shape.after(ink);
  }
  for (const path of svg.querySelectorAll<SVGPathElement>(
    ".pele-edge > path:not(.pele-marker), .pele-lifeline",
  )) {
    const d = path.getAttribute("d");
    if (!d) continue;
    const [line] = pen.generator.path(d, {
      seed: ++seed,
      disableMultiStroke: true,
      preserveVertices: true,
    }).sets;
    if (line) path.setAttribute("d", pen.generator.opsToPath(line, 2));
  }
}
