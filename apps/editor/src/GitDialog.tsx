import { useEffect, useEffectEvent, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { confirm } from "@tauri-apps/plugin-dialog";
import { posthog } from "./posthog";
import {
  ArrowLeft,
  ChevronRight,
  GitBranch,
  History,
  RefreshCw,
  UsersRound,
  X,
} from "lucide-react";
import { basename, type Location, type Target } from "./Workspace";
import {
  Avatar,
  Comparison,
  VersionPreview,
  date,
  git,
  selectedLines,
  type Team,
  type Commit,
  type Profiles,
  type Project,
} from "./Versions";
import { GitHub } from "./GitHub";

export type GitRequest = {
  root?: Location;
  path: string;
  folder?: boolean;
  selection?: string;
};
type Current = Target & { version: string; content: string; draft: string };
type Review = { canCommit: boolean; status: string; previous: string | null };
type Version = {
  commit: Commit;
  path: string;
  before: string | null;
  after: string | null;
};
type Author = Commit & { text: string };
type Props = {
  request: GitRequest;
  team?: Team;
  setTeam: React.Dispatch<React.SetStateAction<Team | undefined>>;
  file?: Current;
  locked: boolean;
  open: (path: string) => void;
  restore: (text: string, copyPath?: string) => Promise<void>;
  updated: () => Promise<void>;
  close: () => void;
};
type Pane = "Versions" | "Activity" | "Team" | "GitHub" | "Authors";
function revision({ branch, head, tip, merge }: Project) {
  return { branch, head, tip, merge };
}

export function Timeline({
  commits,
  profiles,
  path,
  select,
}: {
  commits: Commit[];
  profiles: Profiles;
  path?: string;
  select: (entry: Commit, path: string) => void;
}) {
  const [expanded, setExpanded] = useState("");
  if (!commits.length) return <p>No versions here yet.</p>;
  return (
    <div className="md-timeline">
      {commits.map((entry) => {
        const { hash, paths, author, subject, total } = entry;
        const active = hash === expanded;
        const profile = profiles[hash];
        return (
          <div key={hash}>
            <button
              className="md-version-row"
              disabled={!paths.length}
              aria-expanded={path ? undefined : active}
              onClick={() =>
                path ? select(entry, path) : setExpanded(active ? "" : hash)
              }
            >
              <Avatar author={author} profile={profile} />
              <span>
                <strong>{subject || "Untitled version"}</strong>
                <small>
                  {author}
                  {profile ? ` · @${profile.login}` : ""} · {date(entry.time)}
                  {!path &&
                    ` · ${paths.length} ${paths.length === 1 ? "document" : "documents"}${total > paths.length ? ` · ${total - paths.length} other files` : ""}`}
                </small>
              </span>
              <code title={hash}>{hash.slice(0, 7)}</code>
              {!!paths.length && <ChevronRight />}
            </button>
            {active &&
              paths.map((name) => (
                <button
                  className="md-version-path"
                  key={name}
                  onClick={() => select(entry, name)}
                >
                  {name}
                </button>
              ))}
          </div>
        );
      })}
      {commits.length === 80 && <p>Showing the latest 80 versions.</p>}
    </div>
  );
}

// Keep the surrounding bytes, including CRLF and any unaffected hunks.
export function ConflictReview({
  text,
  apply,
}: {
  text: string;
  apply: (value: string) => void;
}) {
  const [result, setResult] = useState(text);
  const match =
    /^<<<<<<< .*?\r?\n([\s\S]*?)(?:^\|{7} .*?\r?\n[\s\S]*?)?^=======\r?\n([\s\S]*?)^>>>>>>> [^\r\n]*(?:\r?\n|$)/m.exec(
      result,
    );
  if (!match)
    return (
      <>
        <p>Review the combined text, then save it in the editor.</p>
        <pre>{result}</pre>
        <button className="md-primary" onClick={() => apply(result)}>
          Use as draft
        </button>
      </>
    );
  const [whole, local = "", incoming = ""] = match;
  function choose(replacement: string) {
    setResult(result.replace(whole!, () => replacement));
  }
  return (
    <>
      <h3>Review conflicting changes</h3>
      <p>
        Choose wording for this section, or close to edit the file manually.
      </p>
      <h3>Working branch</h3>
      <pre>{local}</pre>
      <h3>Incoming</h3>
      <pre>{incoming}</pre>
      <div className="md-version-actions">
        <button onClick={() => choose(local)}>Keep local</button>
        <button onClick={() => choose(incoming)}>Use incoming</button>
        <button onClick={() => choose(local + incoming)}>Keep both</button>
      </div>
    </>
  );
}

export function GitDialog({
  request,
  team,
  setTeam,
  file,
  locked,
  open,
  restore,
  updated,
  close,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { root, path, folder, selection } = request;
  const id = root?.id ?? "";
  const current = !folder && file?.path === path ? file : undefined;
  const [pane, setPane] = useState<Pane>(
    selection !== undefined ? "Authors" : folder ? "Activity" : "Versions",
  );
  const [data, setData] = useState<Project>();
  const [review, setReview] = useState<Review>();
  const [history, setHistory] = useState<Commit[]>([]);
  const [version, setVersion] = useState<Version>();
  const [view, setView] = useState("Changes");
  const [message, setMessage] = useState("");
  const [branch, setBranch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [authors, setAuthors] = useState<Author[]>([]);
  const [lines, setLines] = useState(() =>
    selectedLines(file?.content ?? "", selection ?? ""),
  );
  const profiles = team?.profiles ?? {};
  const photoLabel = team?.photos ? "Hide GitHub photos" : "Show GitHub photos";
  function togglePhotos() {
    setTeam((current) =>
      current?.id === id
        ? {
            ...current,
            photos: !current.photos,
            profiles: {},
            photoError: undefined,
          }
        : current,
    );
  }
  const dirty = current && current.draft !== current.content;
  const conflict = data?.changes.some((c) => c.path === path && c.conflict);
  const expected = data && revision(data);
  const fileArgs = { id, path, version: current?.version };
  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await action();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };
  async function load(reload = false) {
    const project = await git<Project>(id, { kind: "overview" });
    setTeam((current) =>
      current?.id === id
        ? { ...current, project }
        : { id, project, profiles: {}, only: false },
    );
    setData(project);
    setReview(undefined);
    setVersion(undefined);
    setAuthors([]);
    setHistory([]);
    if (path && project.head)
      setHistory(await git<Commit[]>(id, { kind: "history", path }));
    if (current && !reload) {
      setReview(
        await invoke<Review>("file_git", {
          ...fileArgs,
          message: null,
          expected: revision(project),
        }),
      );
      if (pane === "Authors" && lines && !dirty && project.head)
        await blame(lines);
    }
  }
  async function blame(range: { start: number; end: number }) {
    setAuthors(
      await git<Author[]>(id, {
        kind: "authors",
        path,
        version: current?.version,
        ...range,
      }),
    );
  }
  const init = useEffectEvent(() => {
    if (team) void run(() => load());
  });
  useEffect(() => {
    dialog.current?.showModal();
    init();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Refresh a previously trusted location only on dialog mount.
  }, []);
  function select(commit: Commit, name: string) {
    void run(async () => {
      const snap = await git<Pick<Version, "before" | "after">>(id, {
        kind: "snapshot",
        commit: commit.hash,
        path: name,
      });
      setVersion({ ...snap, commit, path: name });
      setView("Changes");
      dialog.current?.querySelector("fieldset")?.scrollTo?.(0, 0);
    });
  }
  function changePane(next: Pane) {
    setError("");
    setStatus("");
    setVersion(undefined);
    setPane(next);
    dialog.current?.querySelector("fieldset")?.scrollTo?.(0, 0);
  }
  function mutate(
    kind: string,
    warning: string,
    extra: Record<string, string> = {},
  ) {
    void run(async () => {
      if (
        warning &&
        !(await confirm(warning, {
          title: "Team changes",
          kind: "warning",
          okLabel: "Continue",
          cancelLabel: "Cancel",
        }))
      )
        return;
      const worktree = kind === "update" || kind === "branch";
      try {
        setStatus(await git<string>(id, { kind, expected, ...extra }));
      } finally {
        if (worktree) await updated();
      }
      setBranch("");
      setMessage("");
      await load(worktree);
    });
  }
  const timeline = (commits: Commit[], name?: string) => (
    <Timeline
      commits={commits}
      path={name}
      profiles={profiles}
      select={select}
    />
  );
  const scope = path || basename(root?.path ?? "");
  const match = version && version.path === file?.path ? file : undefined;
  const panes: Pane[] = [
    ...(current ? (["Versions", "Authors"] as const) : []),
    "Activity",
    "Team",
    "GitHub",
  ];
  return (
    <dialog
      ref={dialog}
      className="md-settings md-inspector md-git"
      aria-label="Version history"
      onCancel={(e) => {
        if (busy) e.preventDefault();
        else if (version) {
          e.preventDefault();
          setVersion(undefined);
        }
      }}
      onClose={close}
    >
      <header>
        <h2>{folder ? "Project activity" : "Version history"}</h2>
        <div className="md-version-actions">
          {data && (
            <>
              <span title={root?.path}>
                <GitBranch /> {data.branch}
              </span>
              {data.origin && (
                <button
                  title={photoLabel}
                  aria-label={photoLabel}
                  aria-pressed={!!team?.photos}
                  disabled={busy}
                  onClick={togglePhotos}
                >
                  <UsersRound />
                </button>
              )}
              <button
                aria-label="Refresh versions"
                title="Refresh versions"
                disabled={busy}
                onClick={() => void run(() => load())}
              >
                <RefreshCw />
              </button>
            </>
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
      {!root ? (
        <p>
          Add the repository root as a location. Opening a single file does not
          grant Git access.
        </p>
      ) : (
        <>
          {!data && (
            <>
              <p>{root.path}</p>
              <p>
                Use Git only in a repository you trust. Git settings, filters
                and hooks can run programs. Local history and changes will
                appear in this location’s sidebar for this session. Nothing is
                sent to a remote until you ask.
              </p>
              <button
                className="md-primary"
                disabled={busy}
                onClick={() => void run(() => load())}
              >
                <History /> View local history
              </button>
            </>
          )}
          {data && (
            <div className="md-version-actions md-version-tabs">
              {panes.map((tab) => (
                <button
                  key={tab}
                  disabled={busy}
                  aria-pressed={tab === pane}
                  onClick={() => changePane(tab)}
                >
                  {tab}
                </button>
              ))}
            </div>
          )}
          {team?.photoError && (
            <p role="alert">GitHub photos unavailable: {team.photoError}</p>
          )}
          {busy && <p role="status">Working…</p>}
          {status && <p role="status">{status}</p>}
          {error && <p role="alert">{error}</p>}
          {data && (
            <fieldset disabled={busy}>
              {version ? (
                <>
                  <div className="md-version-actions">
                    <button onClick={() => setVersion(undefined)}>
                      <ArrowLeft /> Back
                    </button>
                    <strong>{version.path}</strong>
                  </div>
                  <h3>{version.commit.subject}</h3>
                  <p className="md-version-actions">
                    <Avatar
                      author={version.commit.author}
                      profile={profiles[version.commit.hash]}
                    />
                    {version.commit.author} · {date(version.commit.time)} ·{" "}
                    {version.commit.hash.slice(0, 7)}
                  </p>
                  <div className="md-version-actions">
                    {[
                      "Changes",
                      "Preview",
                      "Source",
                      ...(match ? ["Compare with draft"] : []),
                    ].map((label) => (
                      <button
                        key={label}
                        aria-pressed={view === label}
                        onClick={() => setView(label)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  {view === "Changes" ? (
                    <Comparison
                      before={version.before ?? ""}
                      after={version.after ?? ""}
                    />
                  ) : view === "Compare with draft" ? (
                    <Comparison
                      before={version.after ?? ""}
                      after={match?.draft ?? ""}
                    />
                  ) : version.after === null ? (
                    <p>Deleted in this version.</p>
                  ) : view === "Source" ? (
                    <pre>{version.after}</pre>
                  ) : (
                    <VersionPreview text={version.after} path={version.path} />
                  )}
                  <footer>
                    {!match && (version.after ?? version.before) != null && (
                      <button
                        onClick={() =>
                          void run(() =>
                            restore(
                              (version.after ?? version.before)!,
                              version.path,
                            ),
                          )
                        }
                      >
                        Open as new draft
                      </button>
                    )}
                    {match && version.after !== null ? (
                      <button
                        disabled={match.draft === version.after}
                        onClick={() => void run(() => restore(version.after!))}
                      >
                        Restore as draft
                      </button>
                    ) : (
                      !match &&
                      version.after !== null && (
                        <button onClick={() => open(version.path)}>
                          Open current file
                        </button>
                      )
                    )}
                  </footer>
                </>
              ) : pane === "Versions" && current ? (
                <>
                  <h3>{path}</h3>
                  {dirty && (
                    <details open>
                      <summary>Unsaved changes · current draft</summary>
                      <Comparison
                        before={current.content}
                        after={current.draft}
                      />
                    </details>
                  )}
                  {conflict &&
                    !dirty &&
                    data.merge &&
                    (current.content.includes("<<<<<<<") ? (
                      <ConflictReview
                        text={current.content}
                        apply={(value) => void run(() => restore(value))}
                      />
                    ) : (
                      <button
                        onClick={() =>
                          mutate(
                            "resolve",
                            `Stage the saved ${path} as resolved?`,
                            { path, version: current.version },
                          )
                        }
                      >
                        Mark as resolved
                      </button>
                    ))}
                  {review?.previous != null && !conflict && (
                    <details open>
                      <summary>
                        {review.status === "??"
                          ? "New document"
                          : "Saved changes since last version"}
                      </summary>
                      <Comparison
                        before={review.previous}
                        after={current.content}
                      />
                    </details>
                  )}
                  {review?.canCommit && !data.busy && !dirty && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void run(async () => {
                          await invoke("file_git", {
                            ...fileArgs,
                            expected,
                            message: message.trim(),
                          });
                          posthog.capture("version_saved");
                          setMessage("");
                          setStatus("Version saved locally.");
                          await load();
                        });
                      }}
                    >
                      <label>
                        Version note
                        <input
                          placeholder="What changed?"
                          required
                          maxLength={1024}
                          value={message}
                          onChange={(e) => setMessage(e.target.value)}
                        />
                      </label>
                      <div className="md-version-actions">
                        <button
                          className="md-primary"
                          disabled={!message.trim()}
                        >
                          Save version
                        </button>
                        <small>Only this file · local commit</small>
                      </div>
                    </form>
                  )}
                  {dirty ? (
                    <p>Save the draft with ⌘S before saving a version.</p>
                  ) : review?.status && !review.canCommit && !conflict ? (
                    <p>
                      Ignored or partially staged. Review this file in Git
                      before saving a version.
                    </p>
                  ) : null}
                  <h3>Previous versions</h3>
                  {timeline(history, path)}
                </>
              ) : pane === "Activity" ? (
                <>
                  <h3>{folder ? scope : basename(root.path)}</h3>
                  {timeline(folder && path ? history : data.activity)}
                </>
              ) : pane === "Authors" && current ? (
                <>
                  <h3>Who wrote this?</h3>
                  {dirty ? (
                    <p>
                      Save the draft first. Authorship is based on the saved
                      file.
                    </p>
                  ) : (
                    <>
                      <p>
                        {selection && !lines
                          ? "No unique source match. Choose the lines to inspect."
                          : "Select a paragraph in the editor or enter saved source line numbers."}
                      </p>
                      <form
                        className="md-version-actions"
                        onSubmit={(e) => {
                          e.preventDefault();
                          const values = new FormData(e.currentTarget);
                          const range = {
                            start: Number(values.get("start")),
                            end: Number(values.get("end")),
                          };
                          setLines(range);
                          void run(() => blame(range));
                        }}
                      >
                        <label>
                          From{" "}
                          <input
                            name="start"
                            type="number"
                            min="1"
                            required
                            defaultValue={lines?.start ?? 1}
                          />
                        </label>
                        <label>
                          To{" "}
                          <input
                            type="number"
                            name="end"
                            min="1"
                            required
                            defaultValue={lines?.end ?? 1}
                          />
                        </label>
                        <button>Show authors</button>
                      </form>
                      {authors.map((author, index) => (
                        <button
                          className="md-version-row"
                          key={index}
                          disabled={!author.hash}
                          onClick={() => select(author, path)}
                        >
                          <Avatar
                            author={author.author}
                            profile={profiles[author.hash]}
                          />
                          <span>
                            <strong>{author.text || "Blank line"}</strong>
                            <small>
                              {author.author}
                              {author.hash &&
                                ` · ${date(author.time)} · ${author.subject}`}
                            </small>
                          </span>
                        </button>
                      ))}
                    </>
                  )}
                </>
              ) : pane === "Team" ? (
                <>
                  <h3>
                    {basename(root.path)} · {data.branch}
                  </h3>
                  <p>
                    Updates and publishing apply to the entire branch, including
                    files outside the editor. Counts use the last fetched
                    origin/{data.branch}.
                  </p>
                  <div className="md-version-actions">
                    <button
                      disabled={!data.origin}
                      onClick={() => mutate("fetch", "")}
                    >
                      Check for updates
                    </button>
                    <button
                      disabled={
                        !data.supported ||
                        !data.head ||
                        !data.behind ||
                        data.busy ||
                        locked ||
                        data.dirty
                      }
                      onClick={() =>
                        mutate(
                          "update",
                          `Apply ${data.behind} incoming commits to ${data.branch} across this repository? ${data.ahead ? "A merge will be prepared for review." : "Files on disk will be updated."}`,
                        )
                      }
                    >
                      Get latest changes
                    </button>
                    <button
                      disabled={
                        !data.supported ||
                        !data.head ||
                        !!data.behind ||
                        data.busy ||
                        (!!data.tip && !data.ahead)
                      }
                      onClick={() =>
                        mutate(
                          "publish",
                          `Publish ${data.tip ? `${data.ahead} commits` : "this branch and its history"} to origin/${data.branch}? This sends all committed files, not just documents.`,
                        )
                      }
                    >
                      Publish changes
                    </button>
                  </div>
                  {!data.origin ? (
                    <p>
                      No origin remote. Add one in Git to share this branch.
                    </p>
                  ) : !data.supported ? (
                    <p>
                      Switch to a branch tracking the same name on origin to
                      publish or get changes.
                    </p>
                  ) : !data.tip ? (
                    <p>
                      No matching branch fetched. Check for updates before first
                      publication.
                    </p>
                  ) : null}
                  {(locked || data.dirty) && (
                    <p>
                      Save drafts, end sharing and commit or move local changes
                      before getting updates.
                    </p>
                  )}
                  {data.behind > 0 && (
                    <details open>
                      <summary>
                        {data.behind} incoming{" "}
                        {data.behind === 1 ? "commit" : "commits"}
                      </summary>
                      {timeline(data.incoming)}
                    </details>
                  )}
                  {data.ahead > 0 && (
                    <details open>
                      <summary>
                        {data.ahead} outgoing{" "}
                        {data.ahead === 1 ? "commit" : "commits"}
                      </summary>
                      {timeline(data.outgoing)}
                    </details>
                  )}
                  {data.merge && (
                    <p>
                      Merge in progress. Resolve each conflict, save it and mark
                      it resolved in Version history. Resolve non-document
                      conflicts or abort the merge in Git.
                    </p>
                  )}
                  {data.busy && !data.merge && (
                    <p>Finish the current Git operation outside the editor.</p>
                  )}
                  <h3>
                    {data.changes.length
                      ? `Working changes · ${data.changes.length}`
                      : "No local changes"}
                  </h3>
                  {data.changes.map((change) => (
                    <button
                      key={change.path}
                      className="md-version-path"
                      disabled={!change.document}
                      onClick={() =>
                        current?.path === change.path
                          ? changePane("Versions")
                          : open(change.path)
                      }
                    >
                      {change.conflict
                        ? "Conflict"
                        : change.code === "??"
                          ? "New"
                          : change.code.startsWith(".")
                            ? "Modified"
                            : change.code.endsWith(".")
                              ? "Staged"
                              : "Partially staged"}{" "}
                      · {change.path}
                    </button>
                  ))}
                  {data.tree && (
                    <>
                      <label>
                        Merge note
                        <input
                          maxLength={1024}
                          value={message}
                          onChange={(e) => setMessage(e.target.value)}
                        />
                      </label>
                      <button
                        disabled={locked || !message.trim()}
                        onClick={() =>
                          mutate(
                            "finish",
                            "Commit all staged files in this merge? This does not publish them.",
                            { message, tree: data.tree! },
                          )
                        }
                      >
                        Finish merge
                      </button>
                    </>
                  )}
                  {!!data.head && !data.busy && (
                    <details>
                      <summary>New working branch</summary>
                      <label>
                        Branch name
                        <input
                          maxLength={200}
                          value={branch}
                          onChange={(e) => setBranch(e.target.value)}
                        />
                      </label>
                      <button
                        disabled={!branch.trim() || locked}
                        onClick={() =>
                          mutate(
                            "branch",
                            `Create and switch to ${branch.trim()} from ${data.branch}? Local changes will follow you.`,
                            { name: branch.trim() },
                          )
                        }
                      >
                        Create branch
                      </button>
                    </details>
                  )}
                  <footer>
                    <button
                      onClick={() => {
                        setTeam(undefined);
                        close();
                      }}
                    >
                      Hide Git activity
                    </button>
                  </footer>
                </>
              ) : pane === "GitHub" ? (
                <GitHub
                  id={id}
                  project={data}
                  photos={team?.photos}
                  togglePhotos={togglePhotos}
                  run={run}
                  notify={setStatus}
                />
              ) : null}
            </fieldset>
          )}
        </>
      )}
    </dialog>
  );
}
