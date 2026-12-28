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

type Changes = {
  changes: { filename: string; status: string; patch?: string }[];
  truncated: boolean;
};
type Blame = {
  content: string;
  ranges: {
    startingLine: number;
    endingLine: number;
    commit: { oid: string; author?: { name: string }; messageHeadline: string };
  }[];
};

export function BranchActivity({
  id,
  commits,
  run,
  summary = false,
}: {
  id: string;
  commits: Commit[];
  run: ReturnType<typeof useGitOperation>["run"];
  summary?: boolean;
}) {
  const [all, setAll] = useState(!summary);
  const [patch, setPatch] = useState<Changes & { hash: string }>();
  return (
    <div className="md-activity">
      {(all ? commits : commits.slice(0, 5)).map((commit) => (
        <div key={commit.hash}>
          <button
            className="md-version-row"
            aria-expanded={patch?.hash === commit.hash}
            onClick={() => {
              if (patch?.hash === commit.hash) return setPatch(undefined);
              void run(async () =>
                setPatch({
                  ...(await location<Changes>({
                    action: "changes",
                    id,
                    path: [],
                    version: commit.hash,
                  })),
                  hash: commit.hash,
                }),
              );
            }}
          >
            <span>
              <strong>{commit.subject || "Untitled version"}</strong>
              <small>
                {commit.author} ·{" "}
                {new Date(Number(commit.time) * 1000).toLocaleDateString()}
              </small>
            </span>
            <code>{commit.hash.slice(0, 7)}</code>
          </button>
          {patch?.hash === commit.hash && (
            <>
              {patch.changes.map((item) => (
                <details key={item.filename}>
                  <summary>
                    {item.filename} · {item.status}
                  </summary>
                  <pre className="md-draft-diff">
                    {item.patch ?? "Patch unavailable"}
                  </pre>
                </details>
              ))}
              {patch.truncated && <p>Showing the first 100 files.</p>}
            </>
          )}
        </div>
      ))}
      {!all && commits.length > 5 && (
        <button onClick={() => setAll(true)}>View all</button>
      )}
      {!commits.length && <p>No commits found.</p>}
    </div>
  );
}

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
  const [tab, setTab] = useState("Versions");
  const pulls = tab === "Pull requests";
  const [activity, setActivity] = useState<Commit[]>();
  const [blame, setBlame] = useState<Blame>();
  const lines = blame?.content.split(/\r?\n/);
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
  function load(view = tab) {
    void run(async () => {
      if (view === "Activity") {
        setActivity(undefined);
        setActivity(
          (
            await location<{ history: Commit[] }>({
              action: "history",
              id,
              path: [],
            })
          ).history,
        );
        return;
      }
      if (view === "Authors") {
        setBlame(await location<Blame>({ action: "blame", id, path }));
        return;
      }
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
              onClick={() => load()}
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
        {[
          "Versions",
          "Activity",
          ...(account ? ["Authors"] : []),
          "Pull requests",
        ].map((view) => (
          <button
            key={view}
            disabled={busy}
            aria-pressed={tab === view}
            onClick={() => {
              setTab(view);
              setStatus("");
              setError("");
              if (view === "Activity" || view === "Authors") load(view);
              dialog.current?.querySelector("fieldset")?.scrollTo?.(0, 0);
            }}
          >
            {view}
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
              merge: (pull, base, version) =>
                location({
                  action: "merge",
                  id,
                  path: [],
                  pull,
                  base,
                  version,
                }),
            }}
            photos={photos}
            togglePhotos={() => setPhotos(!photos)}
            run={run}
            notify={setStatus}
          />
        </div>
        {tab === "Activity" && (
          <>
            <h3>Latest branch commits</h3>
            {activity && (
              <BranchActivity id={id} commits={activity} run={run} />
            )}
          </>
        )}
        {tab === "Authors" && blame && (
          <>
            <h3>Line authors · latest published version</h3>
            {blame.ranges.map(({ startingLine, endingLine, commit }) => (
              <details key={startingLine}>
                <summary>
                  {startingLine}–{endingLine} ·{" "}
                  {commit.author?.name || "Unknown"} · {commit.oid.slice(0, 7)}
                </summary>
                <p>{commit.messageHeadline}</p>
                <pre className="md-draft-diff">
                  {lines?.slice(startingLine - 1, endingLine).join("\n")}
                </pre>
              </details>
            ))}
          </>
        )}
        {tab === "Versions" &&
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
