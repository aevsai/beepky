import { useEffect, useRef, useState } from "react";
import { Download, Share, X } from "lucide-react";
import { Copy } from "@beepky/ui/icons";
import { copyFile, download, shareLink } from "./browser-files";

export function ShareDialog({
  draft,
  close,
}: {
  draft: { name: string; text: string };
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [status, setStatus] = useState("");
  const file = copyFile(draft.name, draft.text);
  const link = shareLink(draft.name, draft.text);
  const manual = useRef<HTMLInputElement>(null);
  useEffect(() => {
    dialog.current!.showModal();
  }, []);
  return (
    <dialog className="web-share" ref={dialog} onClose={close} aria-labelledby="share-heading">
      <form method="dialog">
        <h2 id="share-heading">Share a copy</h2>
        <button aria-label="Close sharing">
          <X />
        </button>
      </form>
      <strong>{draft.name}</strong>
      <p>Includes the current text and metadata, not other files, private notes or future edits.</p>
      {navigator.canShare?.({ files: [file] }) && (
        <button
          onClick={async () => {
            try {
              await navigator.share({ files: [file] });
            } catch (error) {
              if (!(error instanceof DOMException && error.name === "AbortError"))
                setStatus("Couldn’t share. Download a copy instead.");
            }
          }}
        >
          <Share /> Share file…
        </button>
      )}
      <button onClick={() => download(file)}>
        <Download /> Download a copy
      </button>
      <hr />
      {link ? (
        <>
          <p>
            The link contains the full file. Anyone with it can read and forward it. It can’t be
            revoked. Don’t use it for sensitive information.
          </p>
          <button
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(link);
                setStatus("Link copied");
              } catch {
                if (!manual.current) return;
                manual.current.hidden = false;
                manual.current.select();
                setStatus("Copy the selected link.");
              }
            }}
          >
            <Copy /> Copy snapshot link
          </button>
          <input ref={manual} aria-label="Snapshot link" hidden readOnly value={link} />
        </>
      ) : (
        <p>Snapshot links are for small text files. Share the downloaded copy instead.</p>
      )}
      {status && <p role="status">{status}</p>}
    </dialog>
  );
}
