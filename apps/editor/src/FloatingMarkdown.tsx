import { useMemo } from "react";
import { RichEditor } from "@beepky/ui/rich-editor";
import { richSource, scripts } from "./DocumentEditor";

export default function FloatingMarkdown({
  source,
  revision,
  readOnly,
  onChange,
}: {
  source: string;
  revision: number;
  readOnly: boolean;
  onChange: (text: string) => void;
}) {
  const rich = useMemo(() => richSource(source), [source]);
  return (
    <RichEditor
      ariaLabel="Document text"
      autoFocus="start"
      immediatelyRender={false}
      editable={!readOnly}
      content={rich.content}
      sourceRevision={revision}
      preserveSource
      codeBlock={scripts}
      onChange={(body) => onChange(rich.encode(body))}
    />
  );
}
