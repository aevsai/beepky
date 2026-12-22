import { useEffect, useState } from "react";
import {
  Check,
  CodeXml,
  Download,
  FileText,
  PanelLeft,
  PenLine,
} from "lucide-react";

type EditorComponent = typeof import("./Editor").default;
const files = [
  {
    name: "Field notes.md",
    text: `# A weekend by the lake

We found a little cabin at the end of the trail. Just enough room for two, a kettle, and **a shelf full of books**.

## Before we leave

- [x] Download the trail map
- [ ] Pack coffee and a spare pair of socks
- [ ] Find a good spot to watch the sunset`,
  },
  {
    name: "Reading list.md",
    text: `# On the bookshelf

Someone left a note inside the cover of the first book.

> Take one with you. Leave one you love.

## For the train home

1. A Field Guide to Getting Lost
2. The Living Mountain
3. The Summer Book`,
  },
  {
    name: "Trail guide.md",
    text: `# The long way around

Follow the **blue markers** past the boathouse. At the fork, take the quieter path through the pines.

| Stop | Distance |
| --- | --- |
| Boathouse | 1 km |
| Lookout | 3 km |
| Cabin | 5 km |`,
  },
];

export default function Demo() {
  const [Editor, setEditor] = useState<EditorComponent>();
  useEffect(() => {
    // The shared Markdown parser needs a browser DOM, not Astro's prerenderer.
    import("./Editor").then(({ default: editor }) => setEditor(() => editor));
  }, []);
  const [notes, setNotes] = useState(files);
  const [active, setActive] = useState(0);
  const [source, setSource] = useState(false);
  const [sidebar, setSidebar] = useState(false);
  const note = notes[active];
  function update(text: string) {
    setNotes((current) =>
      current.map((item, index) =>
        index === active ? { ...item, text } : item,
      ),
    );
  }
  function download() {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob([note.text], { type: "text/markdown;charset=utf-8" }),
    );
    link.download = note.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  const mode = source ? "Show rich text" : "Show Markdown source";
  return (
    <div
      className="window"
      onKeyDown={(e) => {
        if (e.key === "Escape") setSidebar(false);
      }}
    >
      <div className="bar">
        <button
          title="Browse sample files"
          aria-label="Browse sample files"
          aria-expanded={sidebar}
          onClick={() => setSidebar(!sidebar)}
        >
          <PanelLeft />
        </button>
        <span className="file-name">{note.name}</span>
        <button
          aria-label={mode}
          title={mode}
          onClick={() => setSource(!source)}
        >
          {source ? <PenLine /> : <CodeXml />}
        </button>
        <button
          aria-label="Download Markdown file"
          title="Download Markdown file"
          onClick={download}
        >
          <Download />
        </button>
      </div>
      <div className="workspace">
        {sidebar && (
          <div className="files" role="group" aria-label="Sample files">
            {notes.map(({ name }, i) => (
              <button
                key={name}
                aria-pressed={i === active}
                onClick={() => {
                  setActive(i);
                  setSidebar(false);
                }}
              >
                <FileText />
                {name}
                {i === active && <Check />}
              </button>
            ))}
          </div>
        )}
        <div
          key={active}
          className="page"
          onClickCapture={(e) => {
            if ((e.target as Element).closest("a")) e.preventDefault();
            setSidebar(false);
          }}
        >
          {source ? (
            <textarea
              className="source"
              aria-label="Markdown source"
              value={note.text}
              onChange={(event) => update(event.target.value)}
            />
          ) : Editor ? (
            <Editor value={note.text} update={update} />
          ) : (
            <div className="paper" aria-busy="true">
              <h2>{note.text.split("\n")[0].replace(/^# /, "")}</h2>
              <p>{note.text.split("\n")[2]?.replaceAll("**", "")}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
