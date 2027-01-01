import { useId, useRef } from "react";
import {
  ImagePlus,
  Link2,
  ListChecks,
  Paperclip,
  Redo2,
  Table2,
  Undo2,
} from "lucide-react";
import { FormattingButtons } from "@beepky/ui/editor-selection-menu";
import { imageAttrs, type RichEditorInstance } from "@beepky/ui/rich-editor";

// A self-contained Markdown image works in unsaved drafts and single-file grants.
// Downsample camera photos and strip location metadata before saving the copy.
async function photo(file: File, markdown: string) {
  // Match the iOS file limit and leave room for the Markdown wrapper and typing.
  const available =
    512 * 1024 - new TextEncoder().encode(markdown).length - 4096;
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1440 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    let data = canvas.toDataURL("image/jpeg", 0.8);
    if (data.length > available) data = canvas.toDataURL("image/jpeg", 0.55);
    if (!data.startsWith("data:image/jpeg;base64,") || data.length > available)
      throw new Error(
        "This photo won’t fit in the 512 KB note. Choose a smaller photo.",
      );
    return imageAttrs(`![Photo](${data})`);
  } finally {
    bitmap.close();
  }
}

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
  const picker = useRef<HTMLInputElement>(null);
  const { selection } = editor.state;
  const task = editor.isActive("taskList");
  const literal =
    selection.$from.parent.type.spec.code ||
    editor.isActive("inlineMath") ||
    editor.isActive("blockMath");
  async function attach(file: File) {
    const { doc, selection } = editor.state;
    try {
      const attrs = await photo(file, markdown);
      if (editor.isDestroyed) return;
      if (
        !attrs ||
        editor.state.doc !== doc ||
        !editor.isEditable ||
        !editor.commands.insertContentAt(selection.to, {
          type: "fileEmbed",
          attrs,
        })
      )
        throw new Error("Couldn't insert the photo. Try again.");
    } catch (error) {
      if (!editor.isDestroyed)
        window.alert(
          error instanceof Error ? error.message : "Couldn’t read this photo.",
        );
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
      <input
        ref={picker}
        hidden
        type="file"
        accept="image/*"
        aria-label="Choose photo"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void attach(file);
        }}
      />
      <div
        id={id}
        popover="auto"
        ref={menu}
        className="md-attach"
        aria-label="Attachments"
        onBeforeToggle={(event) => {
          if (event.newState !== "open") return;
          const dock = event.currentTarget.parentElement
            ?.querySelector(".md-note-tools")?.getBoundingClientRect();
          event.currentTarget.style.left = dock?.width ? `${dock.left}px` : "";
        }}
      >
        <button
          onClick={() => {
            menu.current?.hidePopover();
            picker.current?.click();
          }}
        >
          <ImagePlus /> Choose photo…
        </button>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const address = String(
              new FormData(event.currentTarget).get("url"),
            );
            if (!/^https?:\/\//i.test(address) || !URL.canParse(address))
              return;
            const href = new URL(address).href;
            const chain = editor.chain().focus();
            if (selection.empty)
              chain.insertContent({
                type: "text",
                text: href,
                marks: [{ type: "link", attrs: { href } }],
              });
            else chain.setLink({ href });
            chain.run();
            event.currentTarget.reset();
            menu.current?.hidePopover();
          }}
        >
          <input
            type="url"
            name="url"
            aria-label="Web address"
            placeholder="https://…"
            required
            pattern="https?://.+"
          />
          <button>
            <Link2 /> Add link
          </button>
        </form>
      </div>
    </>
  );
}
