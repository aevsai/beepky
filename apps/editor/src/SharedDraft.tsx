import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";
import { Channel, invoke } from "@tauri-apps/api/core";
import { isCsv } from "@beepky/ui/csv";
import { posthog } from "./posthog";
import { basename, type Location } from "./Workspace";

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
  preview?: { id: string; text: string };
  changes: number;
};

function propose({ name, args }: DraftRequest, content: string) {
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
  } else if (name === "append_document" || name === "write_document") {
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
  pending: RefObject<boolean>,
  report: (error: string) => void,
) {
  const [live, setLive] = useState<Share>();
  const [choosing, setChoosing] = useState(false);
  const key = live?.key,
    id = live?.id,
    path = live?.path;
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
          path: live.path ?? null,
          name,
          format: isCsv(name) ? "csv" : "markdown",
          revision: live.revision,
          content: live.proposal ?? draft,
          pendingReview: live.proposal !== undefined,
        };
      } else {
        if (req.args.revision !== live.revision)
          throw Error(
            "Draft changed. Read current_document before editing again.",
          );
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
    if (!key || !id) return;
    let active = true;
    const channel = new Channel<DraftRequest>((req) => {
      if (active) request(key, req);
    });
    const start = invoke("share_draft", {
      key,
      id,
      path: path ?? null,
      channel,
    });
    void start.catch((e) => {
      if (active) {
        setLive(undefined);
        report(String(e));
      }
    });
    return () => {
      active = false;
      void start.then(
        () => invoke("stop_sharing", { key }).catch((e) => report(String(e))),
        () => {},
      );
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- request is an Effect Event, not a reason to reconnect per keystroke.
  }, [key, id, path, report]);
  function stop() {
    setLive(undefined);
    setChoosing(false);
  }
  return {
    live,
    choosing,
    stop,
    choose: () => setChoosing(true),
    share(id: string, path?: string) {
      setChoosing(false);
      posthog.capture("draft_shared", {
        has_path: path !== undefined,
      });
      setLive({
        id,
        path,
        key: crypto.randomUUID(),
        revision: crypto.randomUUID(),
        changes: 0,
      });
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
            <label>
              Location
              <select value={id} onChange={(e) => setId(e.target.value)}>
                {locations.map((root) => (
                  <option key={root.id} value={root.id}>
                    {root.path}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p title={locations[0].path}>
              Location: {basename(locations[0].path)}
            </p>
          )}
          <p>
            Connected assistants for this location can read this draft,
            including unsaved edits, and propose changes. They may send its
            contents to their providers.
          </p>
          <p>
            You review changes before accepting. Only you can save. Switching
            documents stops sharing.
          </p>
        </>
      ) : (
        <p>
          Add the document’s folder as a location first. For an untitled draft,
          add a location to choose its MCP connection.
        </p>
      )}
      <footer>
        <button onClick={close}>Cancel</button>
        {id && <button onClick={() => share(id)}>Share draft</button>}
      </footer>
    </dialog>
  );
}
