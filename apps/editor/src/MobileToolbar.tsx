import { useId, useRef } from "react";
import {
  Camera,
  File,
  Images,
  ListChecks,
  Paperclip,
  Redo2,
  ScanLine,
  ScanText,
  Table2,
  Undo2,
} from "lucide-react";
import { FormattingButtons } from "@beepky/ui/editor-selection-menu";
import { imageAttrs, type RichEditorInstance } from "@beepky/ui/rich-editor";
import { location } from "./mobile-library";

const attachments = [
  ["file", "Attach File", File],
  ["library", "Choose Photo or Video", Images],
  ["camera", "Take Photo or Video", Camera],
  ["documents", "Scan Documents", ScanLine],
  ["text", "Scan Text", ScanText],
] as const;

type Attachment = {
  photo?: string;
  text?: string;
  name?: string;
  file?: string;
};

export function MobileToolbar({
  editor,
  markdown,
  table,
  children,
}: {
  editor: RichEditorInstance;
  markdown: string;
  table: () => void;
  children: React.ReactNode;
}) {
  const id = useId();
  const menu = useRef<HTMLDivElement>(null);
  const { selection } = editor.state;
  const task = editor.isActive("taskList");
  const literal =
    selection.$from.parent.type.spec.code ||
    editor.isActive("inlineMath") ||
    editor.isActive("blockMath");
  async function attach(kind: (typeof attachments)[number][0]) {
    menu.current?.hidePopover();
    const { doc, selection } = editor.state;
    try {
      const remaining = 512 * 1024 - new TextEncoder().encode(markdown).length;
      if (remaining < 512)
        throw Error("This note is too close to the 512 KB limit.");
      const { photo, text, file, name } = await location<Attachment>({
        action: "attach",
        kind,
        remaining,
      });
      if (editor.isDestroyed || (!photo && !text && !file)) return;
      if (!editor.isEditable || editor.state.doc !== doc)
        throw Error("The note changed. Please attach again.");
      let content;
      if (photo) {
        const attrs = imageAttrs(`![Photo](data:image/jpeg;base64,${photo})`);
        if (!attrs) throw Error("Couldn’t insert the photo.");
        content = { type: "fileEmbed", attrs };
      } else if (text) {
        // OCR output is plain text, never HTML.
        content = text
          .split("\n")
          .flatMap((line, i) => [
            ...(i ? [{ type: "hardBreak" }] : []),
            ...(line ? [{ type: "text", text: line }] : []),
          ]);
      } else if (file && name) {
        content = {
          type: "text",
          text: name,
          marks: [
            { type: "link", attrs: { href: `beepky-attachments/${file}` } },
          ],
        };
      }
      if (!content || !editor.commands.insertContentAt(selection.to, content))
        throw Error("Couldn’t insert this attachment here.");
    } catch (error) {
      window.alert(error instanceof Error ? error.message : String(error));
    }
  }
  return (
    <>
      <div
        className="md-note-tools md-bubble"
        role="toolbar"
        aria-label="Note tools"
        data-selected={!selection.empty || undefined}
        onMouseDown={(event) => event.preventDefault()}
      >
        <button
          data-glass="checklist"
          aria-label={task ? "Remove checklist" : "Start checklist"}
          aria-pressed={task}
          disabled={!!literal}
          onClick={() => editor.chain().focus().toggleTaskList().run()}
        >
          <ListChecks />
        </button>
        <button
          data-glass="paperclip"
          aria-label="Attach"
          popoverTarget={id}
          disabled={!!literal}
        >
          <Paperclip />
        </button>
        <button
          aria-label="Add table"
          disabled={!!literal || editor.isActive("table")}
          onClick={table}
        >
          <Table2 />
        </button>
        <FormattingButtons editor={editor} />
        {!selection.empty && children}
        <button
          aria-label="Undo"
          disabled={!editor.can().undo()}
          onClick={() => editor.chain().focus().undo().run()}
        >
          <Undo2 />
        </button>
        <button
          aria-label="Redo"
          disabled={!editor.can().redo()}
          onClick={() => editor.chain().focus().redo().run()}
        >
          <Redo2 />
        </button>
      </div>
      <div
        id={id}
        popover="auto"
        ref={menu}
        className="md-attach"
        aria-label="Attachments"
        onBeforeToggle={(event) => {
          if (event.newState !== "open") return;
          const dock = event.currentTarget.parentElement
            ?.querySelector(".md-note-tools")
            ?.getBoundingClientRect();
          event.currentTarget.style.left = dock?.width ? `${dock.left}px` : "";
        }}
      >
        {attachments.map(([kind, label, Icon]) => (
          <button key={kind} onClick={() => attach(kind)}>
            <Icon /> {label}
          </button>
        ))}
      </div>
    </>
  );
}
