import {
  lazy,
  Suspense,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type UIEvent,
} from "react";
import { flushSync } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { openNoteLink } from "./web-link";

// Only the two views of this tab know the channel name. No file paths or draft
// contents go into window URLs, workspace preferences or the private inbox.
export const documentPrefix = "sticky-document-";
type Edit = { before: string; text: string };
type Snapshot = {
  text: string;
  markdown: boolean;
  locked: boolean;
  conflict?: boolean;
};

// Quick Capture and private stickies don't need the Markdown editor bundle.
const FloatingMarkdown = lazy(() => import("./FloatingMarkdown"));

export function DocumentLink({
  id,
  draft,
  markdown,
  revision,
  locked,
  edit,
}: {
  id: string;
  draft: string;
  markdown: boolean;
  revision?: number;
  locked: boolean;
  edit: (text: string) => boolean;
}) {
  const channel = useRef<BroadcastChannel>(null);
  const text = draft.replace(/\r\n?/g, "\n");
  const head = useRef(text);
  const receive = useEffectEvent((change: Edit | null) => {
    if (!change) {
      channel.current?.postMessage({ text, markdown, locked });
      return;
    }
    // Queued keystrokes may arrive before React commits the previous edit.
    if (
      !locked &&
      change.before === head.current &&
      typeof change.text === "string" &&
      flushSync(() => edit(change.text))
    ) {
      head.current = change.text;
      return;
    }
    channel.current?.postMessage({
      text: head.current,
      markdown,
      locked,
      conflict: true,
    });
  });
  useLayoutEffect(() => {
    const link = new BroadcastChannel(documentPrefix + id);
    channel.current = link;
    link.onmessage = ({ data }) => receive(data);
    return () => {
      link.postMessage(null);
      link.close();
    };
  }, [id]);
  // Acknowledge even a batch of edits that ends back at the original text.
  useLayoutEffect(() => {
    head.current = text;
    channel.current?.postMessage({ text, markdown, locked });
  }, [text, markdown, locked, revision]);
  return null;
}

function scrollFade({ currentTarget }: UIEvent<HTMLElement>) {
  currentTarget.toggleAttribute("data-scrolled", currentTarget.scrollTop > 0);
}

export function DocumentPaper({
  label,
  font,
  children,
}: {
  label: string;
  font: string;
  children: ReactNode;
}) {
  const channel = useRef<BroadcastChannel>(null);
  const pending = useRef<string>(undefined);
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [closed, setClosed] = useState(false);
  const [buffer, setBuffer] = useState({ text: "", source: "", revision: 0 });
  const { text } = buffer;
  function load(next: string) {
    setBuffer((current) =>
      current.text === next
        ? current
        : {
            text: next,
            source: next,
            revision: current.revision + 1,
          },
    );
  }
  function edit(next: string) {
    // One keystroke can produce multiple TipTap transactions before a render.
    const before = pending.current ?? text;
    if (next === before) return;
    pending.current = next;
    if (snapshot?.markdown)
      setBuffer((current) => ({ ...current, text: next }));
    else load(next);
    channel.current?.postMessage({ before, text: next });
  }
  useLayoutEffect(() => {
    const link = new BroadcastChannel(label);
    channel.current = link;
    link.onmessage = ({ data }: MessageEvent<Snapshot | null>) => {
      if (!data) {
        setClosed(true);
        if (pending.current === undefined) void invoke("note_window");
        return;
      }
      if (pending.current === data.text) pending.current = undefined;
      // Ignore echoes of earlier keystrokes while newer input is in flight.
      if (pending.current === undefined) load(data.text);
      setSnapshot((previous) =>
        previous?.conflict ? { ...data, conflict: true } : data,
      );
    };
    link.postMessage(null);
    return () => link.close();
  }, [label]);
  const readOnly = closed || !!snapshot?.locked || !!snapshot?.conflict;
  return (
    <article
      className="md-note-paper document-paper md-page"
      data-typeface={font}
      aria-busy={!closed && !snapshot?.conflict && snapshot?.text !== text}
    >
      <header data-tauri-drag-region>{children}</header>
      {closed ? (
        <div role="alert">
          Document closed. Copy any unsynced text before closing.
        </div>
      ) : !snapshot ? (
        <div role="status">Connecting to the editor…</div>
      ) : snapshot.conflict ? (
        <div role="alert">
          Edits not synced. Copy your changes before reloading.
          <button
            onClick={() => {
              pending.current = undefined;
              load(snapshot.text);
              setSnapshot({ ...snapshot, conflict: false });
            }}
          >
            Reload from editor
          </button>
        </div>
      ) : (
        snapshot.locked && (
          <div role="status">Editing paused in the main editor.</div>
        )
      )}
      {snapshot &&
        (snapshot.markdown ? (
          <div
            className="md-prose editor-document-scroll"
            onScroll={scrollFade}
            onClick={(event) => {
              const link = (event.target as Element).closest("a");
              if (!link || event.defaultPrevented) return;
              event.preventDefault();
              openNoteLink(link.getAttribute("href") ?? "");
            }}
          >
            <Suspense fallback={null}>
              <FloatingMarkdown
                source={buffer.source}
                revision={buffer.revision}
                readOnly={readOnly}
                onChange={edit}
              />
            </Suspense>
          </div>
        ) : (
          <textarea
            aria-label="Document text"
            autoFocus
            placeholder="Start writing…"
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="off"
            readOnly={readOnly}
            onScroll={scrollFade}
            value={text}
            onChange={(event) => edit(event.currentTarget.value)}
          />
        ))}
    </article>
  );
}
