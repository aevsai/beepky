import { SelectField } from "@beepky/ui/select";
import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { Image as Photo } from "lucide-react";
import type { RichEditorInstance } from "@beepky/ui/rich-editor";
import { glyph, pageColors } from "./page-icons";
import "./writing.css";

export const defaultWriting = {
  typeface: "Inter",
  paper: "Plain",
  spacing: "Comfortable",
  accent: "Auto",
};
export type Writing = typeof defaultWriting;

const accents = new Map(
  Object.entries(pageColors).map(([name, color]) => [
    name[0].toUpperCase() + name.slice(1),
    color,
  ]),
);

export function writingAttributes(style: Writing, pageIcon?: string) {
  const { typeface, paper, spacing, accent } = style;
  const color =
    accent === "Auto" ? "var(--icon-accent, #efa51a)" : accents.get(accent);
  return {
    "data-typeface": typeface,
    "data-paper": paper,
    "data-spacing": spacing,
    "data-accent": color ? accent : undefined,
    style: {
      "--icon-accent": pageIcon ? glyph(pageIcon)?.color : undefined,
      "--link-accent": color,
    } as CSSProperties,
  };
}

const presets: Record<string, string[]> = {
  Default: ["Inter", "Plain", "Comfortable"],
  Manuscript: ["Times New Roman", "Warm", "Spacious"],
  Handwritten: ["Shantell Sans", "Warm", "Comfortable"],
  Typewriter: ["Courier Prime", "Warm", "Spacious"],
  Notebook: ["Patrick Hand", "Ruled", "Comfortable"],
  Editorial: ["Newsreader", "Plain", "Spacious"],
  Sticky: ["Shantell Sans", "Yellow", "Compact"],
  Technical: ["IBM Plex Mono", "Grid", "Compact"],
  Journal: ["Lora", "Warm", "Comfortable"],
  "Field notes": ["Kalam", "Dotted", "Comfortable"],
};
export const papers = [
  "Plain",
  "Warm",
  "Ruled",
  "Grid",
  "Dotted",
  "Yellow",
  "Mint",
  "Rose",
  "Blue",
];
export const typefaces = [
  ...new Set(Object.values(presets).map(([font]) => font)),
];
export function WritingOptions({
  value,
  change,
}: {
  value: Writing;
  change: (style: Writing) => void;
}) {
  const { typeface, paper, spacing } = value;
  const preset = Object.keys(presets).find(
    (key) => presets[key].join() === [typeface, paper, spacing].join(),
  );
  function field(
    label: string,
    selected: string,
    choices: string[],
    onChange: (choice: string) => void,
  ) {
    return (
      <SelectField
        label={label}
        value={selected}
        options={Object.fromEntries(choices.map((c) => [c, c]))}
        onChange={onChange}
      />
    );
  }
  return (
    <>
      <div
        className="md-note-paper writing-sample"
        {...writingAttributes(value)}
      >
        A quiet morning at <u>the station</u>.
        <br />
        The first train arrives at seven.
      </div>
      {field(
        "Writing style",
        preset ?? "Custom",
        [...(preset ? [] : ["Custom"]), ...Object.keys(presets)],
        (key) => {
          if (presets[key]) {
            const [typeface, paper, spacing] = presets[key];
            change({ ...value, typeface, paper, spacing });
          }
        },
      )}
      {field("Typeface", typeface, typefaces, (typeface) =>
        change({ ...value, typeface }),
      )}
      {field("Paper", paper, papers, (paper) => change({ ...value, paper }))}
      {field(
        "Spacing",
        spacing,
        ["Compact", "Comfortable", "Spacious"],
        (spacing) => change({ ...value, spacing }),
      )}
      {field(
        "Accent color",
        value.accent,
        ["Auto", "None", ...accents.keys()],
        (accent) => change({ ...value, accent }),
      )}
    </>
  );
}

export function movePhotoFrames(before: string, after: string) {
  try {
    const frames = localStorage.getItem(`beepky.frames.${before}`);
    if (frames === null) return;
    localStorage.setItem(`beepky.frames.${after}`, frames);
    localStorage.removeItem(`beepky.frames.${before}`);
  } catch {
    window.alert("Could not move photo frames. Check local storage.");
  }
}

// DocumentEditor is keyed by document, not by revision. A first save gives
// the existing in-memory frames a persistent key without resetting the editor.
export function usePhotoFrames(path?: string) {
  const key =
    path && !path.startsWith("draft:") ? `beepky.frames.${path}` : undefined;
  const [frames, setFrames] = useState<number[]>(() => {
    if (!key) return [];
    try {
      const stored = JSON.parse(localStorage.getItem(key) ?? "[]");
      return Array.isArray(stored) ? stored.filter(Number.isInteger) : [];
    } catch {
      return [];
    }
  });
  useEffect(() => {
    if (!key) return;
    try {
      if (frames.length) localStorage.setItem(key, JSON.stringify(frames));
      else localStorage.removeItem(key);
    } catch {
      window.alert("Could not save photo frames. Check local storage.");
    }
  }, [key, frames]);
  const tools = useCallback(
    (src: string, alt: string) => {
      // Keep data URIs and private image URLs out of preferences.
      let id = 2166136261;
      for (let i = 0; i < src.length; i++)
        id = Math.imul(id ^ src.charCodeAt(i), 16777619);
      const framed = frames.includes(id);
      return (
        <button
          type="button"
          className="photo-frame"
          aria-label={alt ? `Polaroid frame for ${alt}` : "Polaroid frame"}
          aria-pressed={framed}
          title={framed ? "Remove Polaroid frame" : "Add Polaroid frame"}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            setFrames(
              framed ? frames.filter((frame) => frame !== id) : [...frames, id],
            );
          }}
        >
          <Photo />
        </button>
      );
    },
    [frames],
  );
  return path ? tools : undefined;
}

export function useWritingFocus(
  editor: RichEditorInstance | null,
  mode: string,
) {
  useEffect(() => {
    if (!editor || editor.isDestroyed || !mode) return;
    const surface = editor.view.dom;
    const panel = surface.closest<HTMLElement>(".md-prose")!;
    // Keep focus styling outside ProseMirror’s editable DOM and undo history.
    const style = document.createElement("style");
    document.head.append(style);
    let index = 0;
    function center() {
      if (!editor || editor.isDestroyed) return;
      const pos = editor.state.selection.$head;
      const block = pos.index(0) + 1;
      if (block !== index) {
        index = block;
        const root = ".md-body[data-writing-focus] .rich-editor-surface";
        style.textContent = `${root} > :nth-child(-n+${block - 1}) { opacity: ${mode === "Hide previous" ? 0 : 0.42}; } ${root} > :nth-child(n+${block + 1}) { opacity: .42; }`;
      }
      if (
        !editor.isFocused ||
        !editor.state.selection.empty ||
        !panel.clientHeight
      )
        return;
      const { top, bottom } = editor.view.coordsAtPos(pos.pos);
      panel.scrollTop +=
        (top + bottom - panel.clientHeight) / 2 -
        panel.getBoundingClientRect().top;
    }
    let frame = requestAnimationFrame(center);
    function schedule() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(center);
    }
    editor.on("transaction", schedule);
    editor.on("focus", schedule);
    return () => {
      cancelAnimationFrame(frame);
      style.remove();
      editor.off("transaction", schedule);
      editor.off("focus", schedule);
    };
  }, [editor, mode]);
}
