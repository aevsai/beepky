import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";
import { Channel, invoke } from "@tauri-apps/api/core";
import { isCanvas } from "./canvas";
import { isCsv } from "@beepky/ui/csv";
import { SelectField } from "@beepky/ui/select";
import {
  basename,
  canShareDraft,
  type Location,
  type Target,
} from "./Workspace";

export type DraftRequest = {
  token: string;
  preview?: string;
  name: string;
  args: Record<string, unknown>;
};
type Share = {
  key: string;
  id: string;
  path?: string;
  revision: string;
  proposal?: string;
  newName?: string;
  preview?: { id: string; text: string };
  changes: number;
};

export function draftFilename(filename: unknown, name: string) {
  if (
    typeof filename !== "string" ||
    filename.startsWith(".") ||
    !/\.(md|markdown|csv)$/i.test(filename) ||
    /[/\\:\p{Cc}\p{Cf}]/u.test(filename) ||
    filename.toLowerCase() === name.toLowerCase()
  )
    throw Error(
      "Provide a different .md, .markdown or .csv filename without folders.",
    );
  return filename;
}

export function propose({ name, args }: DraftRequest, content: string) {
  let next: string;
  if (name === "edit_document") {
    const { old_text: old, new_text: replacement } = args;
    if (typeof old !== "string" || !old || typeof replacement !== "string")
      throw Error("Provide old_text and new_text.");
    const start = content.indexOf(old);
    if (start < 0 || start !== content.lastIndexOf(old))
      throw Error("old_text must match exactly once.");
    next =
      content.slice(0, start) + replacement + content.slice(start + old.length);
  } else if (
    name === "append_document" ||
    name === "write_document" ||
    name === "create_document"
  ) {
    if (
      typeof args.content !== "string" ||
      (name === "append_document" && !args.content)
    )
      throw Error("Provide content.");
    next = name === "append_document" ? content + args.content : args.content;
  } else throw Error("Unknown draft operation.");
  if (next.includes("\0") || new TextEncoder().encode(next).length > 512 * 1024)
    throw Error(
      "The draft must be UTF-8 text up to 512 KiB without NUL characters.",
    );
  return next;
}

export function useSharedDraft(
  draft: string,
  name: string,
  file: Target | undefined,
  dirty: boolean,
  pending: RefObject<boolean>,
  report: (error: string) => void,
) {
  const [untitled, setUntitled] = useState<string>();
  const [paused, setPaused] = useState(false);
  const [unavailable, setUnavailable] = useState("");
  useEffect(() => {
    if (!unavailable) return;
    const timer = window.setTimeout(() => setUnavailable(""), 8000);
    return () => window.clearTimeout(timer);
  }, [unavailable]);
  const [choosing, setChoosing] = useState(false);
  const path = file?.path;
  const id = canShareDraft && !isCanvas(name) && !paused ? (file?.root.id ?? untitled) : undefined;
  const [session, setLive] = useState<Share>();
  // Invalidate the previous channel immediately, before effect cleanup runs.
  const live =
    session?.id === id && session?.path === path ? session : undefined;
  const closed = useRef(Promise.resolve());
  const request = useEffectEvent((session: string, req: DraftRequest) => {
    let data;
    try {
      if (!live || live.key !== session)
        throw Error("This draft is no longer shared.");
      if (req.name === "cancel_preview") {
        if (live.preview && req.preview === live.preview.id)
          flushSync(() => setLive({ ...live, preview: undefined }));
        data = { cancelled: true };
      } else if (
        pending.current ||
        document.querySelector('dialog[open], [role="dialog"], :popover-open')
      )
        throw Error(
          "The editor is busy. Read current_document again when ready.",
        );
      else if (req.name === "current_document") {
        data = {
          path:
            live.newName && live.path
              ? live.path.slice(0, live.path.lastIndexOf("/") + 1) +
                live.newName
              : (live.path ?? null),
          name: live.newName ?? name,
          format: isCsv(live.newName ?? name) ? "csv" : "markdown",
          revision: live.revision,
          content: live.proposal ?? draft,
          pendingReview: live.proposal !== undefined,
        };
      } else {
        if (req.args.revision !== live.revision)
          throw Error(
            "Draft changed. Read current_document before editing again.",
          );
        let newName = live.newName;
        if (req.name === "create_document") {
          if (
            !live.path ||
            dirty ||
            live.proposal !== undefined ||
            live.preview ||
            req.preview !== undefined
          )
            throw Error(
              "Save the open file and finish reviewing edits before creating a sibling.",
            );
          newName = draftFilename(req.args.name, name);
        }
        // Each partial argument is a snapshot, not another append. Always
        // recompute against the last complete proposal (or the user's draft).
        const proposal = propose(req, live.proposal ?? draft);
        if (req.preview !== undefined) {
          const id = req.preview;
          if (
            typeof id !== "string" ||
            !id ||
            (live.preview && live.preview.id !== id)
          )
            throw Error("Another preview is active.");
          flushSync(() =>
            setLive({ ...live, preview: { id, text: proposal } }),
          );
          data = { preview: true };
        } else {
          const revision = crypto.randomUUID();
          // Publish the revision before acknowledging it, even for back-to-back clients.
          flushSync(() =>
            setLive({
              ...live,
              preview: undefined,
              proposal,
              newName,
              revision,
              changes: live.changes + 1,
            }),
          );
          data = { revision, pendingReview: true, saved: false };
        }
      }
    } catch (error) {
      data = { error: String(error) };
    }
    void invoke("draft_reply", { token: req.token, data }).catch((e) =>
      report(String(e)),
    );
  });
  const preview = live?.preview;
  useEffect(() => {
    if (!preview) return;
    // Recover if the harness exits without a shutdown event. Only expire its overlay.
    const timer = window.setTimeout(
      () =>
        setLive((current) =>
          current?.preview === preview
            ? { ...current, preview: undefined }
            : current,
        ),
      30_000,
    );
    return () => window.clearTimeout(timer);
  }, [preview]);
  useEffect(() => {
    if (!id) {
      setLive(undefined);
      return;
    }
    setUnavailable("");
    const key = crypto.randomUUID();
    setLive({ key, id, path, revision: crypto.randomUUID(), changes: 0 });
    let active = true;
    // Files in one location reuse a socket. Finish the previous stop before binding it.
    const start = closed.current.then(async () => {
      if (!active) return;
      const channel = new Channel<DraftRequest>((req) => {
        if (active) request(key, req);
      });
      try {
        await invoke("share_draft", { key, id, path: path ?? null, channel });
        return true;
      } catch (e) {
        if (active) {
          setPaused(true);
          setUnavailable(`MCP draft unavailable: ${String(e)}`);
        }
      }
    });
    return () => {
      active = false;
      closed.current = start
        .then((started) =>
          started ? invoke<void>("stop_sharing", { key }) : undefined,
        )
        .catch((e) => report(String(e)));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- request reads the latest draft without reconnecting per keystroke.
  }, [id, path, report]);
  function reset() {
    if (live)
      setLive({
        ...live,
        preview: undefined,
        proposal: undefined,
        newName: undefined,
        changes: 0,
        revision: crypto.randomUUID(),
      });
  }
  return {
    live,
    choosing,
    unavailable,
    dismiss: () => setUnavailable(""),
    reset,
    switched() {
      reset();
      setUnavailable("");
      setChoosing(false);
      setPaused(false);
      setUntitled(undefined);
    },
    toggle() {
      if (file) setPaused(!paused);
      else if (live) setUntitled(undefined);
      else setChoosing(true);
    },
    close: () => setChoosing(false),
    share(id: string) {
      setChoosing(false);
      setPaused(false);
      setUntitled(id);
    },
    edited() {
      if (live)
        setLive({ ...live, preview: undefined, revision: crypto.randomUUID() });
    },
  };
}

export function ShareDialog({
  locations,
  name,
  share,
  close,
}: {
  locations: Location[];
  name: string;
  share: (id: string) => void;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [id, setId] = useState(locations[0]?.id ?? "");
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="md-settings md-inspector"
      aria-label="Share draft with MCP"
      onClose={close}
    >
      <h2>Share {name} with MCP?</h2>
      {locations.length ? (
        <>
          {locations.length > 1 ? (
            <SelectField
              label="Location"
              value={id}
              onChange={setId}
              options={Object.fromEntries(
                locations.map(({ id, path }) => [id, path]),
              )}
            />
          ) : (
            <p title={locations[0].path}>
              Location: {basename(locations[0].path)}
            </p>
          )}
          <p>
            Assistants connected to Beepky or this location can read this draft,
            including unsaved edits, and propose changes. They may send its
            contents to their providers.
          </p>
          <p>
            Only you can accept and save changes. Opening another document ends
            access to this draft.
          </p>
        </>
      ) : (
        <p>Add a location before sharing this draft.</p>
      )}
      <footer>
        <button onClick={close}>Cancel</button>
        {id && <button onClick={() => share(id)}>Share draft</button>}
      </footer>
    </dialog>
  );
}
