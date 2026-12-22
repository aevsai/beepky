import { useEffect, useEffectEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { isCsv } from "@beepky/ui/csv";
import { History, Unplug, Plug } from "lucide-react";
import { draftFilename, propose, type DraftRequest } from "./SharedDraft";

const relay =
  import.meta.env.DEV && import.meta.env.VITE_LOCAL_MCP === "1"
    ? "http://127.0.0.1:18787"
    : "https://mcp.beepky.app";
const permissions = {
  read: "Read only",
  suggest: "Suggest edits",
  live: "Edit live",
};
type Permission = keyof typeof permissions;
type Connection = {
  socket: WebSocket;
  page: number;
  mode: Permission;
  code?: string;
  host?: string;
  approved?: boolean;
  expires: number;
};
type Proposal = { proposal: string; newName?: string; changes: number };
export type Note = { quote: string; comment: string };

function selectedText() {
  const body = document.querySelector(".md-mobile .md-body:not([hidden])");
  const field = body?.querySelector<HTMLTextAreaElement>(":scope > textarea");
  if (field) return field.value.slice(field.selectionStart, field.selectionEnd);
  const selection = window.getSelection();
  const editor = body?.querySelector(".tiptap");
  if (
    !selection ||
    !editor?.contains(selection.anchorNode) ||
    !editor.contains(selection.focusNode)
  )
    return "";
  return selection.toString();
}

export function useMobileShare(
  page: { id: number; name: string; draft: string; notes?: Note[] },
  busy: boolean,
  apply: (text: string, newName?: string) => void,
  annotate: (notes: Note[]) => void,
  report: (message: string) => void,
) {
  // Scope the socket to the page id, never a filename or whatever page is active later.
  const [session, setSession] = useState<Connection>();
  const [proposal, setProposal] = useState<Proposal>();
  const [mode, setMode] = useState<Permission>("read");
  const [find, setFind] = useState<{ query: string }>();
  const dialog = useRef<HTMLDialogElement>(null);
  const historyDialog = useRef<HTMLDialogElement>(null);
  const [history, setHistory] = useState<string[]>([]);
  const active = useRef<WebSocket | null>(null);
  const revision = useRef<string>("");
  const [generation, setGeneration] = useState(0);
  const notes = page.notes ?? [];
  function edited() {
    if (active.current)
      revision.current = crypto.getRandomValues(new Uint32Array(4)).join("-");
  }
  function stop() {
    const socket = active.current;
    active.current = null;
    socket?.close();
    setSession(undefined);
    revision.current = "";
  }
  function switched() {
    stop();
    setHistory([]);
    setFind(undefined);
    setProposal(undefined);
  }
  function commit(text: string, newName?: string) {
    edited();
    setFind(undefined);
    setProposal(undefined);
    setGeneration((n) => n + 1);
    apply(text, newName);
  }
  function call({ name, args, token }: DraftRequest) {
    if (
      !session?.approved ||
      session.page !== page.id ||
      Date.now() >= session.expires ||
      document.hidden
    )
      throw Error("Document unavailable.");
    if (
      busy ||
      document.querySelector("dialog[open]") ||
      ("showPopover" in HTMLElement.prototype &&
        document.querySelector(":popover-open"))
    )
      throw Error("Editor busy. Read current_document again when ready.");
    const content = proposal?.proposal ?? page.draft;
    const filename = proposal?.newName ?? page.name;
    if (name === "current_document" || name === "get_selection") {
      if (new TextEncoder().encode(content).length > 512 * 1024)
        throw Error("Draft exceeds 512 KiB.");
      return {
        revision: revision.current,
        name: filename,
        ...(name === "get_selection"
          ? { selection: proposal ? "" : selectedText() }
          : {
              format: isCsv(filename) ? "csv" : "markdown",
              content,
              pendingReview: !!proposal,
            }),
      };
    }
    if (session.mode === "read") throw Error("Read-only session.");
    if (args.revision !== revision.current)
      throw Error("Draft changed. Read current_document again.");
    if (name === "add_comment") {
      const { quote, comment } = args;
      if (
        proposal ||
        notes.length >= 50 ||
        typeof quote !== "string" ||
        !quote.trim() ||
        quote.length > 500 ||
        typeof comment !== "string" ||
        !comment.trim() ||
        comment.length > 2000
      )
        throw Error(
          "Provide a quote and comment on the current draft. Finish review or dismiss old notes first.",
        );
      if (
        !content.includes(quote) ||
        content.indexOf(quote) !== content.lastIndexOf(quote)
      )
        throw Error("Quote must match exactly once.");
      flushSync(() => annotate([...notes, { quote, comment }]));
      return { revision: revision.current, commented: true, saved: false };
    }
    let newName = proposal?.newName;
    if (name === "create_document") {
      if (proposal) throw Error("Finish the existing review first.");
      newName = draftFilename(args.name, page.name);
    }
    const next = propose({ name, args, token }, content);
    const pendingReview = session.mode === "suggest" || !!newName;
    // A follow-up tool call can arrive as soon as the reply leaves this webview.
    flushSync(() => {
      if (pendingReview) {
        edited();
        setProposal({
          proposal: next,
          newName,
          changes: (proposal?.changes ?? 0) + 1,
        });
      } else commit(next);
    });
    return { revision: revision.current, pendingReview, saved: false };
  }
  const receive = useEffectEvent((socket: WebSocket, event: MessageEvent) => {
    if (
      active.current !== socket ||
      !session ||
      session.page !== page.id ||
      socket.readyState !== WebSocket.OPEN
    )
      return;
    let message;
    try {
      message = JSON.parse(event.data);
    } catch {
      stop();
      return;
    }
    if (
      !session.code &&
      !session.host &&
      typeof message?.pair === "string" &&
      /^[a-f0-9]{24}$/.test(message.pair)
    ) {
      flushSync(() =>
        setSession({
          ...session,
          code: message.pair,
          expires: Date.now() + 300000,
        }),
      );
    } else if (
      session.code &&
      typeof message?.request === "string" &&
      /^[a-z0-9.:[\]-]{1,260}$/i.test(message.request) &&
      Date.now() < session.expires
    ) {
      flushSync(() =>
        setSession({ ...session, code: undefined, host: message.request }),
      );
    } else if (typeof message?.token === "string") {
      let data;
      try {
        data = call(message);
        const entry = `${new Date().toLocaleTimeString()} · ${session.host} · ${message.name}`;
        setHistory((items) => [entry, ...items.slice(0, 49)]);
      } catch (error) {
        data = { error: String(error) };
      }
      if (active.current === socket)
        socket.send(JSON.stringify({ token: message.token, data }));
    }
  });
  useEffect(() => {
    if (!session) return;
    const { socket, expires } = session;
    const ended = () => {
      if (active.current !== socket) return;
      stop();
      dialog.current?.close();
      report(
        session.approved
          ? "Assistant disconnected."
          : "Could not pair. Check the relay or request a new code.",
      );
    };
    const timer = window.setTimeout(ended, Math.max(0, expires - Date.now()));
    const visibility = () => {
      // Pairing can involve switching to a browser. No draft calls run while hidden.
      if (document.hidden && session.approved) stop();
    };
    socket.onmessage = (event) => receive(socket, event);
    socket.onclose = ended;
    document.addEventListener("visibilitychange", visibility);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [session]);
  useEffect(
    () => () => {
      active.current?.close();
      active.current = null;
    },
    [],
  );

  function approve() {
    if (
      !session?.host ||
      session.approved ||
      document.hidden ||
      !dialog.current?.open ||
      session.page !== page.id ||
      active.current !== session.socket ||
      session.socket.readyState !== WebSocket.OPEN ||
      Date.now() >= session.expires
    )
      return;
    session.socket.send("approve");
    setSession({ ...session, approved: true, expires: Date.now() + 3600000 });
    dialog.current.close();
  }
  function connect() {
    if (active.current) return;
    try {
      const socket = new WebSocket(
        `${relay.replace(/^http/, "ws")}/device?mode=${mode}`,
      );
      active.current = socket;
      edited();
      setSession({ socket, page: page.id, mode, expires: Date.now() + 15000 });
    } catch {
      stop();
      dialog.current?.close();
      report("Unable to open the assistant connection.");
    }
  }
  return {
    generation,
    edited,
    switched,
    find,
    review: proposal && {
      ...proposal,
      discard: () => {
        edited();
        setProposal(undefined);
      },
      accept: () => commit(proposal.proposal, proposal.newName),
    },
    action: (
      <>
        {!!history.length && (
          <button onClick={() => historyDialog.current?.showModal()}>
            <History /> Assistant activity…
          </button>
        )}
        {session ? (
          <button onClick={stop}>
            <Unplug /> Disconnect assistant
          </button>
        ) : (
          <button
            onClick={() => {
              report("");
              setMode("read");
              dialog.current?.showModal();
            }}
          >
            <Plug /> Connect assistant…
          </button>
        )}
      </>
    ),
    notice: (
      <>
        <dialog
          className="md-pair"
          ref={historyDialog}
          aria-label="Assistant activity"
        >
          <h2>Assistant activity</h2>
          <p>
            Last 50 successful calls on this page. Cleared when you switch
            pages.
          </p>
          <ol>
            {history.map((item, index) => (
              <li key={index}>{item}</li>
            ))}
          </ol>
          <button onClick={() => historyDialog.current?.close()}>Done</button>
        </dialog>
        <dialog
          className="md-pair"
          ref={dialog}
          aria-label="Connect assistant"
          onCancel={stop}
        >
          <h2>Connect assistant</h2>
          <p>
            Share only <strong>{page.name}</strong>, including unsaved edits and
            selected text. The relay at {new URL(relay).host} can read this
            content, and your assistant may retain it.
          </p>
          {session?.host ? (
            <div role="status">
              <p>
                Assistant callback: <strong dir="ltr">{session.host}</strong>
              </p>
              <p>
                <strong>{permissions[session.mode]}</strong> for up to one hour.{" "}
                {session.mode === "live" &&
                  "Edits apply immediately without review. "}
                Only approve if you started this connection and recognize the
                address.
              </p>
            </div>
          ) : session ? (
            <>
              <p>
                Use this MCP URL in your assistant. Enter the one-time code only
                on the Beepky authorization page within five minutes.
              </p>
              <input
                aria-label="MCP URL"
                readOnly
                value={`${relay}/mcp`}
                onFocus={(e) => e.target.select()}
              />
              <input
                aria-label="Pairing code"
                readOnly
                value={session.code ?? "Connecting…"}
                onFocus={(e) => e.target.select()}
              />
            </>
          ) : (
            <>
              <label>
                Permission{" "}
                <select
                  value={mode}
                  onChange={(event) =>
                    setMode(event.target.value as Permission)
                  }
                >
                  {Object.entries(permissions).map(([key, title]) => (
                    <option key={key} value={key}>
                      {title}
                    </option>
                  ))}
                </select>
              </label>
              <p>
                {mode === "live"
                  ? "The assistant can replace this draft without review. "
                  : mode === "suggest"
                    ? "Review proposed edits before applying them. "
                    : ""}
                Files are never saved automatically. Sharing ends after one
                hour, when you switch pages or when Beepky leaves the
                foreground.
              </p>
            </>
          )}
          <footer>
            <button
              onClick={() => {
                stop();
                dialog.current?.close();
              }}
            >
              {session?.host ? "Deny" : "Cancel"}
            </button>
            {session?.host && !session.approved && (
              <button onClick={approve}>Approve sharing</button>
            )}
            {!session && <button onClick={connect}>Get pairing code</button>}
          </footer>
        </dialog>
        {session?.approved && (
          <div className="md-sharing md-remote">
            <span role="status">
              {permissions[session.mode]} · {session.host}
            </span>
            <button onClick={stop}>Disconnect</button>
          </div>
        )}
        {!!notes.length && !proposal && (
          <details className="md-comments">
            <summary>Assistant comments ({notes.length})</summary>
            {notes.map(({ quote, comment }, i) => (
              <div key={i}>
                <button
                  title="Find quoted text"
                  onClick={() => setFind({ query: quote })}
                >
                  {quote}
                </button>
                <p>{comment}</p>
                <button
                  onClick={() => annotate(notes.filter((_, j) => i !== j))}
                >
                  Dismiss
                </button>
              </div>
            ))}
          </details>
        )}
      </>
    ),
  };
}
