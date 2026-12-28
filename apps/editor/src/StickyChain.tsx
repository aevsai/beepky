import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import type { Note } from "./Sticky";

type Sheet = { part: number; start: number; end: number };
const graphemes = new Intl.Segmenter();

// Automatic folds are a view of the original text. Only intentional breaks are saved.
function paginate(parts: string[], field: HTMLTextAreaElement) {
  const sheets: Sheet[] = [];
  const probe = field.cloneNode() as HTMLTextAreaElement;
  probe.removeAttribute("autofocus");
  // Absolute sizing would otherwise include the floating sheet's padding.
  probe.style.cssText = `position:absolute;inset:0;visibility:hidden;pointer-events:none;width:${field.clientWidth}px;height:${field.clientHeight}px`;
  field.after(probe);
  try {
    const fits = (text: string) => {
      probe.value = text;
      return probe.scrollHeight <= probe.clientHeight + 1;
    };
    parts.forEach((text, part) => {
      const segments = graphemes.segment(text);
      let start = 0;
      do {
        // Bound each layout probe so a long paste isn't remeasured in full per sheet.
        let end = probe.clientHeight
          ? Math.min(text.length, start + 1024)
          : text.length;
        if (probe.clientHeight && !fits(text.slice(start, end))) {
          let low = start,
            high = end;
          while (low + 1 < high) {
            const mid = Math.floor((low + high) / 2);
            if (fits(text.slice(start, mid))) low = mid;
            else high = mid;
          }
          end = Math.max(start + 1, low);
          // Carry a partial word over, but leave a complete last word in place.
          if (/\S/.test(text.charAt(end))) {
            const word = text.slice(start, end).search(/\S+$/);
            if (word > 0 && end - start - word < 24) end = start + word;
          }
        }
        const boundary = segments.containing(end);
        if (boundary && boundary.index < end)
          end =
            boundary.index > start
              ? boundary.index
              : start + boundary.segment.length;
        sheets.push({ part, start, end });
        start = end;
      } while (start < text.length);
    });
  } finally {
    probe.remove();
  }
  return sheets;
}

export function StickyChain({
  note,
  autoFocus,
  compact,
  update,
  children,
}: {
  note: Note;
  autoFocus: boolean;
  compact: boolean;
  update: (change: Partial<Note>) => boolean;
  children: ReactNode;
}) {
  const parts = [note.text, ...(note.more ?? [])];
  const [sheets, setSheets] = useState<Sheet[]>(() =>
    parts.map((text, part) => ({ part, start: 0, end: text.length })),
  );
  const [current, turn] = useState(0);
  const page = Math.min(current, sheets.length - 1);
  const root = useRef<HTMLDivElement>(null);
  const caret = useRef<{ part: number; offset: number } | null>(null);
  useLayoutEffect(() => {
    function measure() {
      const field = root.current!.querySelector("textarea")!;
      const next = paginate([note.text, ...(note.more ?? [])], field);
      setSheets(next);
      const target = caret.current;
      const index = target
        ? next.findIndex(
            (s) => s.part === target.part && s.end >= target.offset,
          )
        : -1;
      if (index >= 0) turn(index);
    }
    measure();
    if (compact) window.addEventListener("resize", measure);
    document.fonts?.addEventListener("loadingdone", measure);
    return () => {
      window.removeEventListener("resize", measure);
      document.fonts?.removeEventListener("loadingdone", measure);
    };
  }, [note.text, note.more, note.typeface, compact]);
  useLayoutEffect(() => {
    const target = caret.current;
    const sheet = sheets[page];
    if (
      !target ||
      !sheet ||
      target.part !== sheet.part ||
      target.offset < sheet.start ||
      target.offset > sheet.end
    )
      return;
    caret.current = null;
    const field =
      root.current!.querySelectorAll("textarea")[compact ? 0 : page];
    if (document.activeElement !== field) {
      field.focus({ preventScroll: true });
      field.parentElement!.scrollIntoView?.({ block: "nearest" });
    }
    field.setSelectionRange(
      target.offset - sheet.start,
      target.offset - sheet.start,
    );
    field.scrollTop = 0;
  }, [sheets, page, compact]);
  function write(next: string[], part: number, offset: number) {
    caret.current = { part, offset };
    if (
      !update({
        text: next[0],
        more: next.length > 1 ? next.slice(1) : undefined,
      })
    )
      caret.current = null;
  }
  function visit(index: number, atEnd = false) {
    const { part, start, end } = sheets[index];
    if (!compact) {
      const field = root.current!.querySelectorAll("textarea")[index];
      field.focus();
      const offset = atEnd ? field.value.length : 0;
      field.setSelectionRange(offset, offset);
      return;
    }
    caret.current = { part, offset: atEnd ? end : start };
    turn(index);
  }
  return (
    <div ref={root} className="sticky-chain" data-typeface={note.typeface}>
      {sheets.map(({ part, start, end }, i) => {
        if (compact && i !== page) return null;
        const last = i === sheets.length - 1;
        return (
          <article
            className="sticky-sheet"
            aria-label={`Sticky ${i + 1} of ${sheets.length}`}
            onFocusCapture={() => turn(i)}
            key={compact ? 0 : i}
          >
            <textarea
              aria-label="Sticky text"
              autoFocus={autoFocus && i === 0}
              placeholder={i ? "Continue here…" : "Write a note…"}
              value={
                parts[part]?.slice(
                  start,
                  sheets[i + 1]?.part === part ? end : undefined,
                ) ?? ""
              }
              onChange={(event) => {
                const field = event.currentTarget;
                parts[part] =
                  parts[part].slice(0, start) +
                  field.value +
                  parts[part].slice(end);
                write(parts, part, start + field.selectionStart);
              }}
              onKeyDown={(event) => {
                if (
                  event.key !== "Backspace" ||
                  event.currentTarget.selectionEnd ||
                  !i ||
                  event.nativeEvent.isComposing
                )
                  return;
                event.preventDefault();
                if (start === 0) {
                  const offset = parts[part - 1].length;
                  parts[part - 1] += parts[part];
                  parts.splice(part, 1);
                  write(parts, part - 1, offset);
                } else {
                  visit(i - 1, true);
                }
              }}
            />
            {(compact || i === 0) && children}
            {compact && sheets.length > 1 && (
              <div className="chain-controls">
                <button
                  aria-label="Previous sticky"
                  disabled={!i}
                  onClick={() => visit(i - 1, true)}
                >
                  <ChevronLeft />
                </button>
                {i + 1}/{sheets.length}
                <button
                  aria-label="Next sticky"
                  disabled={last}
                  onClick={() => visit(i + 1)}
                >
                  <ChevronRight />
                </button>
              </div>
            )}
            {last && (
              <button
                className="note-continue"
                aria-label="Continue on new sticky"
                title="Continue on new sticky"
                onClick={() => write([...parts, ""], parts.length, 0)}
              >
                <Plus />
              </button>
            )}
          </article>
        );
      })}
    </div>
  );
}
