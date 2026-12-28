import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { findMatches, highlightMatches } from "@beepky/ui/editor-search";
import type { RichEditorInstance } from "@beepky/ui/rich-editor";
import { useMenuCommands } from "./desktop-menu";

export function FindBar({
  request,
  compact,
  editor,
  field,
  value,
  close,
}: {
  request: { query?: string };
  compact: boolean;
  editor: RichEditorInstance | null;
  field: HTMLTextAreaElement | null;
  value: string;
  close: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState(request.query ?? "");
  const [index, setIndex] = useState(0);
  const text = field ? value.replace(/\r\n?/g, "\n") : value;
  const matches = useMemo(
    () => findMatches(field ? text : editor, query),
    [field, text, editor, query],
  );
  const count = matches.length;
  const position = count ? ((index % count) + count) % count : 0;
  const active = matches[position];
  const previous = () => setIndex(position - 1);
  const next = () => setIndex(position + 1);
  useMenuCommands({
    "find-next": !!count && next,
    "find-previous": !!count && previous,
  });
  useEffect(() => {
    if (request.query !== undefined) {
      setQuery(request.query);
      setIndex(0);
    }
    input.current?.focus({ preventScroll: true });
    input.current?.select();
  }, [request]);
  useEffect(() => {
    input.current?.focus({ preventScroll: true });
  }, [field, editor]);
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    highlightMatches(editor, matches, position);
  }, [editor, matches, position]);
  useEffect(
    () => () => {
      if (editor && !editor.isDestroyed) highlightMatches(editor, [], 0);
    },
    [editor],
  );
  // Textareas don't paint an unfocused selection. Mirror only the active mark,
  // using the same wrapping and gutters as the real, editable source.
  useEffect(() => {
    const layer = overlay.current;
    const mark = layer?.querySelector("mark");
    if (!field || !layer || !active || !mark) return;
    if (document.activeElement !== field) {
      field.setSelectionRange(active.from, active.to);
      if (field.parentElement?.hasAttribute("data-margin-source"))
        mark.scrollIntoView({ block: "center" });
      else field.scrollTop = mark.offsetTop - field.clientHeight / 2;
    }
    const sync = () => {
      layer.scrollTop = field.scrollTop;
    };
    sync();
    field.addEventListener("scroll", sync);
    return () => field.removeEventListener("scroll", sync);
  }, [active, field]);
  function dismiss() {
    close();
    if (field) field.focus({ preventScroll: true });
    else if (editor && !editor.isDestroyed) {
      if (active) editor.commands.setTextSelection(active);
      editor.view.focus();
    }
  }
  return (
    <>
      <div
        className="md-find"
        role="search"
        aria-label="Document"
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape") dismiss();
          if (event.key === "Enter" && event.target === input.current) {
            event.preventDefault();
            setIndex(position + (event.shiftKey ? -1 : 1));
          }
        }}
      >
        <input
          ref={input}
          aria-label="Find in document"
          placeholder={compact ? "Find" : "Find in document"}
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          enterKeyHint="next"
          maxLength={1024}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setIndex(0);
          }}
        />
        <span role="status">
          {query && `${count ? position + 1 : 0}/${count}`}
        </span>
        <button
          aria-label="Previous match"
          title="Previous match (⇧Enter)"
          disabled={!count}
          onClick={previous}
        >
          <ChevronUp />
        </button>
        <button
          aria-label="Next match"
          title="Next match (Enter)"
          disabled={!count}
          onClick={next}
        >
          <ChevronDown />
        </button>
        <button aria-label="Close find" title="Close (Esc)" onClick={dismiss}>
          <X />
        </button>
      </div>
      {field?.parentElement &&
        active &&
        createPortal(
          <div aria-hidden="true" ref={overlay} className="md-source-match">
            {text.slice(0, active.from)}
            <mark>{text.slice(active.from, active.to)}</mark>
            {text.slice(active.to)}
            {text.endsWith("\n") && "\u200b"}
          </div>,
          field.parentElement,
        )}
    </>
  );
}
