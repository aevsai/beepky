import { useEffect, useEffectEvent, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { confirm } from "@tauri-apps/plugin-dialog";
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  FileText,
  Folder,
  GitBranch,
  GitCommitHorizontal,
  RefreshCw,
  Search,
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
  revision,
  useLastCheck,
  selectedLines,
  syncStatus,
  hasMultipleAuthors,
  toggleTeamPhotos,
  type Team,
  type Commit,
  type Profiles,
  type Project,
} from "./Versions";
import { GitHub } from "./GitHub";
import { PaletteFooter } from "./SearchDialog";
import { navigatePalette, PaletteMenu } from "./PaletteMenu";
import { Changes } from "./Changes";

export type GitRequest = {
  root?: Location;
  path: string;
  folder?: boolean;
  sync?: boolean;
  quick?: boolean;
  trustOnly?: boolean;
  snapshot?: Pick<Version, "commit" | "path">;
  selection?: string;
};
type Current = Target & {
  version: string;
  content: string;
  draft: string;
  justSaved: boolean;
};
type Review = {
  canCommit: boolean;
  status: string;
  previous: string | null;
  staged?: string;
};
type Version = {
  commit: Commit;
  path: string;
  before?: string | null;
  after: string | null;
};
type Author = Commit & { text: string };
type Props = {
  request: GitRequest;
  trusted: boolean;
  setTrust: (id: string, trusted: boolean) => Promise<void>;
  team?: Team;
  setTeam: React.Dispatch<React.SetStateAction<Team | undefined>>;
  file?: Current;
  locked: boolean;
  save: () => Promise<string | undefined>;
  open: (path: string, reviewGit?: boolean) => void;
  restore: (text: string, copyPath?: string) => Promise<void>;
  updated: () => Promise<void>;
  close: () => void;
  shared: (message: string) => void;
  block: (value: boolean) => void;
};
type Pane = "Changes" | "Versions" | "Activity" | "Sync" | "GitHub" | "Authors";
function syncGuidance(data: Project, locked: boolean, checked?: string) {
  if (data.merge)
    return data.changes.some((change) => change.unstaged)
      ? "Some saved edits aren’t in the merge yet. Review the files marked “Saved after staging” before finishing."
      : data.tree
        ? "Review the staged files, then finish the merge to record them together."
        : "Resolve each conflict below. Save your choice, then mark the file as resolved.";
  if (data.busy) return "Finish the current Git operation before syncing.";
  if (!data.origin)
    return "Your commits stay on this device. Add an origin remote in Git to share them.";
  if (!data.supported)
    return "Switch to a branch tracking the same name on origin to sync.";
  if (!data.head) return "Commit a file to start this branch’s history.";
  if (data.behind)
    return locked || data.dirty
      ? "Save drafts and commit or move all local changes before pulling."
      : "Pull the incoming commits before pushing. This updates files on disk.";
  if (!data.tip)
    return checked
      ? `No matching branch was fetched. Publishing shares the entire history of ${data.branch} on origin.`
      : "Check for updates to see whether this branch already exists on origin.";
  if (data.ahead)
    return `Push ${data.ahead === 1 ? "your commit" : `all ${data.ahead} commits`} to origin/${data.branch}. Uncommitted changes stay on this device.`;
  if (data.dirty)
    return "Review and commit a changed file below before pushing.";
  return checked
    ? "No changes to share as of the last check."
    : "Your work is saved. Check for updates to see if anyone else has made changes.";
}

export function Timeline({
  activity,
  commits,
  profiles,
  path,
  select,
}: {
  activity?: boolean | "summary";
  commits: Commit[];
  profiles?: Profiles;
  path?: string;
  select: (entry: Commit, path: string) => void;
}) {
  const [expanded, setExpanded] = useState("");
  const summary = activity === "summary";
  const entries = summary
    ? commits.filter((commit) => commit.paths.length).slice(0, 5)
    : commits;
  if (!entries.length)
    return <p>{summary ? "No document changes yet." : "No versions here yet."}</p>;
  return (
    <div className="md-timeline">
      {entries.map((entry) => {
        const { hash, paths, author, subject, total } = entry;
        const active = hash === expanded;
        const profile = profiles?.[hash];
        const revision = <code title={hash}>{hash.slice(0, 7)}</code>;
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
              {profiles ? (
                <Avatar author={author} profile={profile} />
              ) : (
                activity && <GitCommitHorizontal />
              )}
              <span>
                {activity ? (
                  <span className="md-result-label">
                    <strong title={subject}>
                      {subject || "Untitled version"}
                    </strong>
                    {!summary && revision}
                  </span>
                ) : (
                  <strong>{subject || "Untitled version"}</strong>
                )}
                <small>
                  {author}
                  {profile && !summary ? ` · @${profile.login}` : ""} · {date(entry.time)}
                  {!summary && !path &&
                    ` · ${paths.length} ${paths.length === 1 ? "document" : "documents"}${total > paths.length ? ` · ${total - paths.length} other files` : ""}`}
                </small>
              </span>
              {!activity && revision}
              {!!paths.length && <ChevronRight />}
            </button>
            {active &&
              paths.map((name) => (
                <button
                  className="md-version-path"
                  key={name}
                  onClick={() => select(entry, name)}
                >
                  {activity && <FileText />} {name}
                </button>
              ))}
          </div>
        );
      })}
      {entries.length === 80 && <p>Showing the latest 80 versions.</p>}
    </div>
  );
}

export function VersionDetail({
  version,
  profile,
  showAvatar = true,
  draft,
  back,
  restore,
  open,
}: {
  version: Version;
  profile?: Profiles[string];
  showAvatar?: boolean;
  draft?: string;
  back: () => void;
  restore: (text: string, copyPath?: string) => void;
  open?: (path: string) => void;
}) {
  const { commit, before, after, path } = version;
  const [view, setView] = useState(
    before === undefined ? "Compare with draft" : "Changes",
  );
  return (
    <>
      <div className="md-version-actions">
        <button onClick={back}>
          <ArrowLeft /> Back
        </button>
        <strong>{path}</strong>
      </div>
      <h3>{commit.subject}</h3>
      <p className="md-version-actions">
        {showAvatar && <Avatar author={commit.author} profile={profile} />}
        {commit.author} · {date(commit.time)} · {commit.hash.slice(0, 7)}
      </p>
      <div className="md-version-actions">
        {[
          ...(before !== undefined ? ["Changes"] : []),
          "Preview",
          "Source",
          ...(draft !== undefined ? ["Compare with draft"] : []),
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
        <Comparison before={before ?? ""} after={after ?? ""} />
      ) : view === "Compare with draft" ? (
        <Comparison before={after ?? ""} after={draft ?? ""} />
      ) : after === null ? (
        <p>Deleted in this version.</p>
      ) : view === "Source" ? (
        <pre>{after}</pre>
      ) : (
        <VersionPreview text={after} path={path} />
      )}
      <footer>
        {draft === undefined && (after ?? before) != null && (
          <button onClick={() => restore((after ?? before)!, path)}>
            Open as new draft
          </button>
        )}
        {draft !== undefined && after !== null ? (
          <button disabled={draft === after} onClick={() => restore(after)}>
            Restore as draft
          </button>
        ) : (
          draft === undefined &&
          after !== null &&
          open && <button onClick={() => open(path)}>Open current file</button>
        )}
      </footer>
    </>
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

export function useGitOperation() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  async function run(action: () => Promise<unknown>) {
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
  }
  return { busy, error, status, run, setError, setStatus };
}

export function GitDialog({
  request,
  trusted,
  setTrust,
  team,
  setTeam,
  file,
  locked,
  save,
  open,
  restore,
  updated,
  close,
  shared,
  block,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { root, path, folder, selection } = request;
  const [quick, setQuick] = useState(!!request.quick);
  const [keepUpdated, setKeepUpdated] = useState(false);
  const id = root?.id ?? "";
  const current = !folder && file?.path === path ? file : undefined;
  const [pane, setPane] = useState<Pane>(
    request.sync
      ? "Changes"
      : selection !== undefined
        ? "Authors"
        : folder
          ? "Activity"
          : "Versions",
  );
  const [data, setData] = useState<Project>();
  const [snapshot, setSnapshot] = useState(0);
  const [review, setReview] = useState<Review>();
  const [history, setHistory] = useState<Commit[]>([]);
  const [filter, setFilter] = useState("");
  const [version, setVersion] = useState<Version>();
  const [message, setMessage] = useState("");
  const [branch, setBranch] = useState("");
  const { busy, error, status, run, setError, setStatus } = useGitOperation();
  const [authors, setAuthors] = useState<Author[]>([]);
  const [lines, setLines] = useState(() =>
    selectedLines(file?.content ?? "", selection ?? ""),
  );
  const sharedAuthors = !!team && hasMultipleAuthors(team.project);
  const profiles = sharedAuthors ? team.profiles : undefined;
  const photoLabel = team?.photos ? "Hide GitHub photos" : "Show GitHub photos";
  function togglePhotos() {
    setTeam(toggleTeamPhotos);
  }
  const dirty = current && current.draft !== current.content;
  const change = data?.changes.find((c) => c.path === path);
  const resolution = data?.merge && (change?.conflict || change?.unstaged);
  const checked = useLastCheck(team?.checked, data);
  const expected = data && revision(data);
  async function load(
    reload = false,
    savedVersion?: string,
    remote?: "fetch" | Project,
  ) {
    if (quick && !data && team?.project.supported) {
      await git(id, { kind: "fetch" });
      remote = "fetch";
    }
    const project = await git<Project>(id, { kind: "overview" });
    const verified =
      remote === "fetch"
        ? (data ?? team?.project)?.branch === project.branch
        : remote?.branch === project.branch && remote?.head === project.tip;
    if (quick && remote === "fetch" && !verified)
      throw Error(
        "The folder changed while checking for updates. Please try again.",
      );
    const stamp = verified
      ? { branch: project.branch, tip: project.tip, at: Date.now() }
      : undefined;
    if (pane === "Changes" && project.busy)
      setPane(
        current &&
          project.merge &&
          (dirty ||
            project.changes.some(
              (c) => c.path === path && (c.conflict || c.unstaged),
            ))
          ? "Versions"
          : "Sync",
      );
    if (pane === "Sync" && data?.busy && !project.busy) setPane("Changes");
    setTeam((current) =>
      current?.id === id
        ? {
            ...current,
            project,
            checked: stamp ?? current.checked,
            checkFailed: stamp ? false : current.checkFailed,
          }
        : {
            id,
            project,
            profiles: {},
            only: false,
            keepUpdated,
            photos: true,
          },
    );
    if (request.trustOnly && !project.busy) {
      close();
      return project;
    }
    setData(project);
    // Refresh rereads previews even when the status codes didn't change.
    // A fetch alone needn't discard a writer's selection or commit message.
    if (
      remote !== "fetch" ||
      project.head !== data?.head ||
      project.branch !== data?.branch
    )
      setSnapshot((n) => n + 1);
    if (remote && remote !== "fetch") {
      if (
        !verified ||
        project.head !== remote.head ||
        project.busy ||
        project.ahead ||
        project.behind
      )
        throw Error(
          "Push finished, but the branch could not be verified. Check for updates before retrying.",
        );
      shared(
        quick
          ? `Published to ${basename(root!.path)} · ${project.branch}`
          : project.dirty || locked
            ? "Commits shared · Local edits remain"
            : "All changes shared",
      );
    }
    setReview(undefined);
    setVersion(undefined);
    setAuthors([]);
    setHistory([]);
    if (pane === "Changes" && !project.busy) return project;
    if (current && !reload) {
      const result = await invoke<Review>("file_git", {
        id,
        path,
        version: savedVersion ?? current.version,
        expected: revision(project),
      });
      setReview(result);
      if (pane === "Authors" && lines && !dirty && project.head)
        await blame(lines);
    }
    if (path && project.head)
      setHistory(await git<Commit[]>(id, { kind: "history", path }));
    return project;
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
  function pull() {
    if (!data || !root || locked || data.dirty) return;
    mutate(
      "update",
      `Pull ${data.behind} ${data.behind === 1 ? "commit" : "commits"} into ${basename(root.path)} on ${data.branch}? ${data.ahead ? "A merge will be prepared for review." : "Files on disk will be updated."}`,
    );
  }
  const started = useRef(false);
  const init = useEffectEvent(() => {
    if (!trusted || started.current) return;
    started.current = true;
    void run(async () => {
      await load();
      if (request.snapshot) await snapshotVersion(request.snapshot);
    });
  });
  const panel = pane === "Changes" && !!data && !data.busy;
  const loading = !quick && !data && trusted && !error && pane === "Changes";
  useEffect(() => {
    if ((!panel || quick) && !loading && !dialog.current?.open)
      dialog.current?.showModal();
    block(busy || !panel || quick);
    return () => block(false);
  }, [block, busy, panel, loading, quick]);
  useEffect(() => {
    init();
  }, []);
  async function snapshotVersion({
    commit,
    path,
  }: Pick<Version, "commit" | "path">) {
    const snap = await git<Pick<Version, "before" | "after">>(id, {
      kind: "snapshot",
      commit: commit.hash,
      path,
    });
    setVersion({ ...snap, commit, path });
    dialog.current?.querySelector("fieldset")?.scrollTo?.(0, 0);
  }
  function select(commit: Commit, path: string) {
    void run(() => snapshotVersion({ commit, path }));
  }
  function changePane(next: Pane) {
    setError("");
    setStatus("");
    setVersion(undefined);
    setPane(next);
    if (panel && path && data?.head)
      void run(async () => {
        setHistory(await git<Commit[]>(id, { kind: "history", path }));
      });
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
          title: "Git sync",
          kind: "warning",
          okLabel: kind === "update" ? "Pull" : "Continue",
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
      if (kind === "resolve") setPane("Sync");
      setBranch("");
      if (kind !== "fetch" && kind !== "resolve") setMessage("");
      await load(worktree, undefined, kind === "fetch" ? kind : undefined);
      dialog.current?.querySelector("fieldset")?.scrollTo?.(0, 0);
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
  const tools: Pane[] = current
    ? ["Activity", "Authors", "GitHub"]
    : ["Activity", "GitHub"];
  const stopTrust = (
    <button disabled={busy} onClick={() => void run(() => setTrust(id, false))}>
      Stop trusting this repository
    </button>
  );
  if (loading) return null;
  const changes = panel && root && data && (
    <Changes
      quick={quick}
      advanced={() => setQuick(false)}
      getLatest={() =>
        void run(async () => {
          await git(id, { kind: "fastForward", expected });
          await updated();
          const next = await load(true);
          if (
            next.head !== data.tip ||
            next.branch !== data.branch ||
            next.behind ||
            next.busy
          )
            throw Error(
              "The shared folder changed again. Check for updates before continuing.",
            );
          shared("Documents updated");
        })
      }
      key={snapshot}
      root={root}
      data={data}
      current={current}
      checked={checked}
      locked={locked}
      busy={busy}
      error={error}
      status={status}
      run={run}
      reload={(v) => load(false, v)}
      save={save}
      fetch={() => mutate("fetch", "")}
      pull={pull}
      pushed={async (project) => {
        await load(false, undefined, project);
      }}
      notify={setStatus}
      close={close}
      tools={
        <details className="md-panel-tools">
          <summary>More tools</summary>
          {current && (
            <button disabled={busy} onClick={() => changePane("Versions")}>
              Version history
            </button>
          )}
          {tools.map((tab) => (
            <button key={tab} disabled={busy} onClick={() => changePane(tab)}>
              {tab}
            </button>
          ))}
          <button disabled={busy} onClick={() => changePane("Sync")}>
            Branch details
          </button>
          {data.origin && sharedAuthors && (
            <button disabled={busy} onClick={togglePhotos}>
              {photoLabel}
            </button>
          )}
          {stopTrust}
        </details>
      }
    />
  );
  if (quick && (panel || !data))
    return (
      <dialog
        ref={dialog}
        className="md-settings md-inspector md-publish"
        aria-labelledby="publish-title"
        onCancel={(event) => {
          if (busy) event.preventDefault();
        }}
        onClose={close}
      >
        {changes || (
          <>
            <h2 id="publish-title">
              {error ? "Couldn’t check for updates" : "Checking for updates…"}
            </h2>
            {error && (
              <>
                <p role="alert">{error}</p>
                <footer>
                  <button onClick={close}>Cancel</button>
                  <button onClick={() => void run(() => load())}>
                    Try again
                  </button>
                </footer>
              </>
            )}
          </>
        )}
      </dialog>
    );
  if (changes) return changes;
  if (
    pane === "Activity" &&
    root &&
    !version &&
    (data || (trusted && !error))
  ) {
    const commits = folder && path ? history : (data?.activity ?? []);
    const query = filter.trim().toLowerCase();
    const matches = !query
      ? commits
      : commits.filter(({ hash, author, subject, paths }) =>
          [subject, author, profiles?.[hash]?.login, hash, ...paths].some(
            (value) => value?.toLowerCase().includes(query),
          ),
        );
    return (
      <dialog
        ref={dialog}
        className="md-search-dialog md-activity"
        aria-label="Activity"
        onClose={close}
        onCancel={(event) => {
          if (busy) event.preventDefault();
        }}
        onKeyDown={(event) =>
          navigatePalette(event, "input, .md-timeline button:enabled")
        }
      >
        <div className="md-search-panel">
          <div className="md-search-input">
            <Search />
            <input
              autoFocus
              type="search"
              aria-label="Filter activity"
              placeholder="Filter activity…"
              spellCheck={false}
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
            />
          </div>
          <div className="md-search-options">
            {data && (
              <>
                <button
                  className="md-search-scope"
                  disabled={busy}
                  title={`Branch details · ${data.branch}`}
                  aria-label={data.busy ? "Sync" : "Branch details"}
                  onClick={() => changePane("Sync")}
                >
                  <GitBranch />
                  <span className="md-search-name">{data.branch}</span>
                </button>
                <button
                  aria-label="Refresh local changes"
                  title="Refresh local changes"
                  disabled={busy}
                  onClick={() => void run(() => load())}
                >
                  <RefreshCw />
                </button>
                <button popoverTarget="md-activity-tools" disabled={busy}>
                  More tools <ChevronDown />
                </button>
                <PaletteMenu id="md-activity-tools">
                  {!data.busy && (
                    <button onClick={() => changePane("Changes")}>
                      Changes
                    </button>
                  )}
                  {current && (
                    <button onClick={() => changePane("Versions")}>
                      This file
                    </button>
                  )}
                  {tools
                    .filter((tab) => tab !== "Activity")
                    .map((tab) => (
                      <button key={tab} onClick={() => changePane(tab)}>
                        {tab}
                      </button>
                    ))}
                  {data.origin && sharedAuthors && (
                    <button
                      aria-pressed={!!team?.photos}
                      onClick={togglePhotos}
                    >
                      <UsersRound /> {photoLabel}
                    </button>
                  )}
                </PaletteMenu>
              </>
            )}
          </div>
          <fieldset
            className="md-search-results"
            disabled={busy}
            aria-busy={busy}
          >
            <h3>
              <Folder />
              <span
                className="md-search-name"
                title={folder && path ? `${root.path}/${path}` : root.path}
              >
                {folder ? scope : basename(root.path)}
              </span>
              <small>
                {matches.length} {matches.length === 1 ? "commit" : "commits"}
              </small>
            </h3>
            {error && <p role="alert">{error}</p>}
            {busy && <p role="status">Working…</p>}
            {busy && !matches.length ? null : query && !matches.length ? (
              <p>No matching commits</p>
            ) : (
              <Timeline
                activity
                commits={matches}
                profiles={profiles}
                select={select}
              />
            )}
          </fieldset>
          <PaletteFooter
            action={
              !busy && matches.some((entry) => entry.paths.length)
                ? "Open"
                : undefined
            }
            label="Close version history"
            close={busy ? undefined : close}
          />
        </div>
      </dialog>
    );
  }
  const title =
    !trusted && !data && root
      ? "Do you trust this repository?"
      : pane === "Sync"
        ? basename(root?.path ?? "")
        : pane === "Versions"
          ? "Version history"
          : pane;
  return (
    <dialog
      ref={dialog}
      className="md-settings md-inspector md-git"
      aria-label={title}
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
        <h2>{title}</h2>
        <div className="md-version-actions">
          {data && (
            <>
              <span title={root?.path}>
                <GitBranch /> {data.branch}
              </span>
              <button
                aria-label="Refresh local changes"
                title="Refresh local changes"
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
          {!trusted && !data && (
            <div className="md-git-trust">
              <p>
                Git can run programs on your computer. If you trust{" "}
                <strong>{root.path}</strong>, Beepky will remember this folder
                on this device.
              </p>
              <label>
                <input
                  type="checkbox"
                  checked={keepUpdated}
                  disabled={busy}
                  onChange={(event) => setKeepUpdated(event.target.checked)}
                />{" "}
                Keep documents up to date
              </label>
              <div className="md-version-actions">
                <button disabled={busy} onClick={close}>
                  Not now
                </button>
                <button
                  className="md-primary"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await setTrust(id, true);
                      await load();
                    })
                  }
                >
                  Trust repository
                </button>
              </div>
            </div>
          )}
          {trusted && !data && !busy && (
            <div className="md-version-actions">
              <button onClick={() => void run(() => load())}>Retry</button>
              {stopTrust}
            </div>
          )}
          {data && (
            <div className="md-version-actions md-version-tabs">
              {!data.busy && (
                <button disabled={busy} onClick={() => changePane("Changes")}>
                  Changes
                </button>
              )}
              {current && (
                <button
                  disabled={busy}
                  aria-pressed={pane === "Versions"}
                  onClick={() => changePane("Versions")}
                >
                  This file
                </button>
              )}
              <button
                disabled={busy}
                aria-pressed={pane === "Sync"}
                onClick={() => changePane("Sync")}
              >
                {data.busy ? "Sync" : "Branch details"}
              </button>
              <details className="md-git-tools">
                <summary>More tools</summary>
                <div className="md-version-actions">
                  {tools.map((tab) => (
                    <button
                      key={tab}
                      disabled={busy}
                      aria-pressed={tab === pane}
                      onClick={(event) => {
                        const details = event.currentTarget.closest("details");
                        if (details) {
                          details.open = false;
                          details.querySelector("summary")?.focus();
                        }
                        changePane(tab);
                      }}
                    >
                      {tab}
                    </button>
                  ))}
                  {data.origin && sharedAuthors && (
                    <button
                      disabled={busy}
                      aria-pressed={!!team?.photos}
                      onClick={togglePhotos}
                    >
                      <UsersRound /> {photoLabel}
                    </button>
                  )}
                </div>
              </details>
            </div>
          )}
          {pane === "GitHub" && sharedAuthors && team?.photoError && (
            <p role="alert">GitHub photos unavailable: {team.photoError}</p>
          )}
          {busy && <p role="status">Working…</p>}
          {status && <p role="status">{status}</p>}
          {error && <p role="alert">{error}</p>}
          {data && (
            <fieldset disabled={busy}>
              {version ? (
                <VersionDetail
                  version={version}
                  draft={match?.draft}
                  showAvatar={sharedAuthors}
                  profile={profiles?.[version.commit.hash]}
                  back={() => setVersion(undefined)}
                  restore={(text, path) => void run(() => restore(text, path))}
                  open={open}
                />
              ) : pane === "Versions" && current ? (
                <>
                  <h3>{path}</h3>
                  {dirty ? (
                    <div className="md-git-step">
                      <p>
                        Save your changes to disk before committing this file.
                      </p>
                      <button
                        className="md-primary"
                        onClick={() =>
                          void run(async () => {
                            const version = await save();
                            if (version) await load(false, version);
                          })
                        }
                      >
                        Save file
                      </button>
                    </div>
                  ) : !data.busy ? null : !resolution && data.merge ? (
                    <div className="md-git-step">
                      <p>
                        Review the combined files before you finish the merge.
                      </p>
                      <button
                        className="md-primary"
                        onClick={() => changePane("Sync")}
                      >
                        Review merge
                      </button>
                    </div>
                  ) : !resolution ? (
                    <p>Finish the current Git operation before committing.</p>
                  ) : null}
                  {dirty && (
                    <details open>
                      <summary>Unsaved changes · current draft</summary>
                      <Comparison
                        before={current.content}
                        after={current.draft}
                      />
                    </details>
                  )}
                  {resolution &&
                    !dirty &&
                    (current.content.includes("<<<<<<<") ? (
                      <ConflictReview
                        text={current.content}
                        apply={(value) => void run(() => restore(value))}
                      />
                    ) : (
                      <button
                        className="md-primary"
                        disabled={!!change?.unstaged && !review?.staged}
                        onClick={() =>
                          mutate(
                            "resolve",
                            change?.unstaged
                              ? `Replace the staged copy of ${path} with the latest saved file for this merge?`
                              : `Stage the saved ${path} as resolved?`,
                            {
                              path,
                              version: current.version,
                              ...(review?.staged && { staged: review.staged }),
                            },
                          )
                        }
                      >
                        {change?.unstaged
                          ? "Use latest save in merge"
                          : "Mark as resolved"}
                      </button>
                    ))}
                  {review?.previous != null && !change?.conflict && (
                    <details open>
                      <summary>
                        {review.staged
                          ? "Saved changes since staging"
                          : review.status === "??"
                            ? "New document"
                            : "Saved changes since last version"}
                      </summary>
                      <Comparison
                        before={review.previous}
                        after={current.content}
                      />
                    </details>
                  )}
                  <details open>
                    <summary>Previous versions</summary>
                    {timeline(history, path)}
                  </details>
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
                          {profiles && (
                            <Avatar
                              author={author.author}
                              profile={profiles[author.hash]}
                            />
                          )}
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
              ) : pane === "Sync" ? (
                <>
                  <h3>{syncStatus(data)}</h3>
                  {data.origin && (
                    <p className="md-remote-check">
                      {checked ?? "Remote not checked this session"}
                    </p>
                  )}
                  <div className="md-git-step">
                    <p>{syncGuidance(data, locked, checked)}</p>
                    {!data.busy && (
                      <button onClick={() => changePane("Changes")}>
                        View changes
                      </button>
                    )}
                  </div>
                  {data.changes.length > 0 && (
                    <>
                      <h3>Review changes · {data.changes.length}</h3>
                      {data.changes.map((change) => {
                        const deleted =
                          change.code.includes("D") && !change.conflict;
                        const available = change.document && !deleted;
                        return (
                          <button
                            key={change.path}
                            className="md-version-path"
                            disabled={!available}
                            onClick={() =>
                              current?.path === change.path
                                ? changePane("Versions")
                                : open(change.path, true)
                            }
                          >
                            {change.conflict
                              ? "Conflict"
                              : change.unstaged
                                ? "Saved after staging"
                                : deleted
                                  ? "Deleted"
                                  : change.code === "??" || change.code === ".A"
                                    ? "New"
                                    : change.code.startsWith(".")
                                      ? "Modified"
                                      : change.code.endsWith(".")
                                        ? "Staged"
                                        : "Partially staged"}{" "}
                            · {change.path}
                            {available && <ChevronRight />}
                          </button>
                        );
                      })}
                      {data.changes.some(
                        (change) =>
                          !change.document || change.code.includes("D"),
                      ) && (
                        <small>
                          Use your Git client for deleted files and files Beepky
                          can’t edit.
                        </small>
                      )}
                    </>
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
                  {data.origin &&
                    data.supported &&
                    !data.tip &&
                    !!data.head &&
                    !data.busy && (
                      <details>
                        <summary>Branch history · first publication</summary>
                        {timeline(data.activity)}
                      </details>
                    )}
                  {data.busy && !data.merge && (
                    <p>Finish the current Git operation outside the editor.</p>
                  )}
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
                        className="md-primary"
                        disabled={
                          locked ||
                          !message.trim() ||
                          data.changes.some((change) => change.unstaged)
                        }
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
                  <footer>{stopTrust}</footer>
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
