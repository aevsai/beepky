import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { RefreshCw, X } from "lucide-react";
import { Timeline, useGitOperation, VersionDetail } from "./GitDialog";
import { GitHub } from "./GitHub";
import {
  Comparison,
  hasMultipleAuthors,
  type Commit,
  type Profiles,
} from "./Versions";
import { location, type MobileRoot } from "./mobile-library";

export function MobileGit({
  root,
  sharedAuthors,
  path,
  draft,
  saved,
  restore,
  close,
}: {
  root: MobileRoot;
  sharedAuthors: (id: string) => Promise<boolean>;
  path: string[];
  draft: string;
  saved: string;
  restore: (text: string) => void;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const started = useRef(false);
  const [pulls, setPulls] = useState(false);
  const [photos, setPhotos] = useState(true);
  const [shared, setShared] = useState(false);
  const [history, setHistory] = useState<Commit[]>();
  const [version, setVersion] = useState<{ commit: Commit; after: string }>();
  const { busy, error, status, run, setStatus, setError } = useGitOperation();
  const { id, account, branch } = root;
  const file = path.join("/");
  useEffect(() => {
    let active = true;
    void sharedAuthors(id).then((value) => {
      if (active) setShared(value);
    });
    return () => {
      active = false;
    };
  }, [id, sharedAuthors]);
  const showAuthors =
    shared ||
    (!!history && hasMultipleAuthors({ activity: history, incoming: [] }));
  const profiles: Profiles = {};
  if (showAuthors && photos)
    for (const entry of history ?? [])
      if (entry.profile) profiles[entry.hash] = entry.profile;
  function load() {
    void run(async () => {
      const result = await location<{ history: Commit[] }>({
        action: "history",
        id,
        path,
      });
      setHistory(result.history);
      setVersion(undefined);
    });
  }
  useLayoutEffect(() => {
    dialog.current?.showModal();
    if (started.current) return;
    started.current = true;
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- One request per explicit history open.
  }, []);
  function select(commit: Commit) {
    void run(async () => {
      const { content } = await location<{ content: string }>({
        action: "snapshot",
        id,
        path,
        version: commit.hash,
      });
      setVersion({ commit, after: content });
      dialog.current?.querySelector("fieldset")?.scrollTo?.(0, 0);
    });
  }
  return (
    <dialog
      ref={dialog}
      className="md-settings md-inspector md-git"
      aria-label="Version history"
      onCancel={(event) => {
        if (busy) event.preventDefault();
        else close();
      }}
    >
      <header>
        <h2>Version history</h2>
        <div className="md-version-actions">
          {!pulls && (
            <button
              aria-label="Refresh versions"
              disabled={busy}
              onClick={load}
            >
              <RefreshCw />
            </button>
          )}
          <button
            aria-label="Close version history"
            disabled={busy}
            onClick={close}
          >
            <X />
          </button>
        </div>
      </header>
      <small>
        {root.name} · {branch}
      </small>
      <div className="md-version-actions md-version-tabs">
        {["Versions", "Pull requests"].map((tab, i) => (
          <button
            key={tab}
            disabled={busy}
            aria-pressed={pulls === !!i}
            onClick={() => {
              setPulls(!!i);
              setStatus("");
              setError("");
              dialog.current?.querySelector("fieldset")?.scrollTo?.(0, 0);
            }}
          >
            {tab}
          </button>
        ))}
      </div>
      {busy && <p role="status">Working…</p>}
      {status && <p role="status">{status}</p>}
      {error && <p role="alert">{error}</p>}
      <fieldset disabled={busy}>
        <div hidden={!pulls}>
          <GitHub
            id={id}
            project={{
              branch: branch!,
              account,
              request: (request) => invoke("mobile_github", { id, request }),
            }}
            photos={photos}
            togglePhotos={() => setPhotos(!photos)}
            run={run}
            notify={setStatus}
          />
        </div>
        {!pulls &&
          (version ? (
            <>
              <p>
                Restoring changes only the draft.
                {saved !== draft &&
                  " Your current edits will stay open as a separate copy."}
              </p>
              <VersionDetail
                version={{ ...version, path: file }}
                showAvatar={showAuthors}
                profile={profiles[version.commit.hash]}
                draft={draft}
                back={() => setVersion(undefined)}
                restore={restore}
              />
            </>
          ) : (
            <>
              <h3>{file}</h3>
              {saved !== draft && (
                <details>
                  <summary>Unsaved changes · current draft</summary>
                  <Comparison before={saved} after={draft} />
                </details>
              )}
              {history && (
                <Timeline
                  commits={history}
                  path={file}
                  profiles={showAuthors ? profiles : undefined}
                  select={select}
                />
              )}
            </>
          ))}
      </fieldset>
    </dialog>
  );
}
