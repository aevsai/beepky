import { RichEditor } from "@beepky/ui/rich-editor";
import { SelectionMenu } from "@beepky/ui/editor-selection-menu";

export default function Editor({
  value,
  update,
}: {
  value: string;
  update: (text: string) => void;
}) {
  return (
    <RichEditor
      ariaLabel="Edit the sample document"
      className="paper"
      preserveSource
      content={value}
      onChange={update}
      renderToolbar={(editor) => <SelectionMenu editor={editor} />}
    />
  );
}
