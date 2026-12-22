import { useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { diffLines, diffWordsWithSpace } from "diff";
import { ArrowDown, ArrowUp, RefreshCw } from "lucide-react";
import { RichEditor } from "@beepky/ui/rich-editor";
import { csvTable, isCsv } from "@beepky/ui/csv";
import { richSource, scripts } from "./DocumentEditor";
import "./versions.css";

export type Commit = {
  hash: string;
  author: string;
  time: string;
  subject: string;
  paths: string[];
  total: number;
};
export type Profile = { id: number; login: string };
export type Profiles = Record<string, Profile>;
export type Project = {
  branch: string;
  head: string;
  origin: boolean;
  upstream: string;
  tip: string;
  supported: boolean;
  merge: string;
  tree?: string;
  busy: boolean;
  dirty: boolean;
  changes: {
    path: string;
    code: string;
    document: boolean;
    conflict: boolean;
  }[];
  activity: Commit[];
  incomingFiles: string[];
  incoming: Commit[];
  outgoing: Commit[];
  ahead: number;
  behind: number;
};
export type Team = {
  id: string;
  project: Project;
  profiles: Profiles;
  photos?: boolean;
  photoError?: string;
  only: boolean;
};
export function git<T>(id: string, action: Record<string, unknown>) {
  return invoke<T>("project_git", { id, action });
}
export type SyncAction = "fetch" | "update" | "publish";

export function syncStatus(project: Project) {
  const { ahead, behind, branch, tip, head, busy, supported, origin } = project;
  if (busy)
    return project.merge ? "Merge in progress" : "Git operation in progress";
  if (!origin) return "No origin remote";
  if (!supported) return "No matching upstream";
  if (!head) return "No local commits";
  if (!tip) return `No fetched origin/${branch}`;
  return (
    [
      behind && `↓ ${behind} incoming`,
      ahead && `↑ ${ahead} outgoing`,
      project.dirty && "Uncommitted changes",
    ]
      .filter(Boolean)
      .join(" · ") || "Up to date"
  );
}

export function SyncControls({
  project: data,
  compact,
  locked,
  act,
}: {
  project: Project;
  compact?: boolean;
  locked: boolean;
  act: (action: SyncAction) => void;
}) {
  const unavailable = !data.supported || !data.head || data.busy;
  return (
    <div
      className="md-version-actions"
      role="group"
      aria-label={`Sync ${data.branch}`}
    >
      <button
        title="Check for updates"
        aria-label={compact ? "Check for updates" : undefined}
        disabled={!data.origin}
        onClick={() => act("fetch")}
      >
        <RefreshCw /> {!compact && "Check for updates"}
      </button>
      <button
        title={
          locked || data.dirty
            ? "Save drafts, end sharing and commit or move local changes before pulling"
            : `Pull from origin/${data.branch}`
        }
        aria-label={compact ? `Pull · ${data.behind} incoming` : undefined}
        data-pending={data.behind > 0}
        disabled={unavailable || !data.behind || locked || data.dirty}
        onClick={() => act("update")}
      >
        <ArrowDown /> {compact ? data.behind : "Pull"}
      </button>
      <button
        title={
          data.behind
            ? "Pull incoming changes before pushing"
            : `Push committed changes to origin/${data.branch}`
        }
        aria-label={
          compact
            ? `Push · ${data.tip ? `${data.ahead} outgoing` : "no matching branch fetched"}`
            : undefined
        }
        data-pending={
          data.ahead > 0 || (!data.tip && !!data.head && data.supported)
        }
        disabled={unavailable || !!data.behind || (!!data.tip && !data.ahead)}
        onClick={() => act("publish")}
      >
        <ArrowUp /> {compact ? (data.tip ? data.ahead : "–") : "Push"}
      </button>
    </div>
  );
}

export function date(time: string) {
  return new Date(Number(time) * 1000).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}
export function Avatar({
  author,
  profile,
}: {
  author: string;
  profile?: Profile;
}) {
  const [failed, setFailed] = useState<Profile>();
  const initials = author
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => Array.from(part)[0])
    .join("")
    .toUpperCase();
  return profile && Number.isSafeInteger(profile.id) && failed !== profile ? (
    <img
      key={profile.id}
      className="md-author"
      loading="lazy"
      onError={() => setFailed(profile)}
      src={`https://avatars.githubusercontent.com/u/${profile.id}?s=48`}
      referrerPolicy="no-referrer"
      crossOrigin="anonymous"
      alt={profile.login}
      title={`@${profile.login}`}
    />
  ) : (
    <b className="md-author" aria-hidden="true">
      {initials}
    </b>
  );
}

// One pass per snapshot, never a Git process per row. Count distinct changed
// documents even when they have both local edits and incoming changes.
export function teamTree(team: Team, draft?: string) {
  const { project } = team;
  const authors = new Map<string, Commit>();
  const changed = new Map<string, string>();
  const counts = new Map<string, number>();
  for (const entry of [...project.incoming, ...project.activity])
    for (const path of entry.paths)
      if (!authors.has(path)) authors.set(path, entry);
  for (const entry of project.incoming)
    for (const path of entry.paths) changed.set(path, "Incoming version");
  for (const entry of project.outgoing)
    for (const path of entry.paths)
      if (!changed.has(path)) changed.set(path, "Not yet published");
  for (const change of project.changes)
    if (change.document)
      changed.set(
        change.path,
        change.conflict ? "Conflicting changes" : "Local changes",
      );
  if (draft) changed.set(draft, "Unsaved edits");
  for (let path of changed.keys()) {
    do {
      path = path.slice(0, Math.max(0, path.lastIndexOf("/")));
      counts.set(path, (counts.get(path) ?? 0) + 1);
    } while (path);
  }
  return { ...team, authors, changed, counts };
}
export type TeamTree = ReturnType<typeof teamTree>;
export function FileBadge({ tree, path }: { tree: TeamTree; path: string }) {
  const last = tree.authors.get(path);
  const status = tree.changed.get(path);
  const title = [
    status,
    last && `${last.author} · ${date(last.time)} · ${last.subject}`,
  ]
    .filter(Boolean)
    .join("\n");
  if (!title) return null;
  return (
    <small className="md-version-mark" title={title} aria-label={title}>
      {status && <i aria-hidden="true" />}
      {last && (
        <Avatar author={last.author} profile={tree.profiles[last.hash]} />
      )}
    </small>
  );
}

export function Comparison({
  before,
  after,
}: {
  before: string;
  after: string;
}) {
  const parts = useMemo(() => {
    const changes = diffLines(before, after, {
      timeout: 60,
      maxEditLength: 2000,
    });
    if (!changes)
      return [
        { removed: true, added: false, value: before },
        { removed: false, added: true, value: after },
      ];
    return changes.flatMap((part, index) => {
      if (part.added && changes[index - 1]?.removed) return [];
      const next = changes[index + 1];
      if (!part.removed || !next?.added) return [part];
      return (
        diffWordsWithSpace(part.value, next.value, {
          maxEditLength: 250,
          timeout: 10,
        }) ?? [part, next]
      );
    });
  }, [before, after]);
  if (before === after) return <p>No text changes.</p>;
  return (
    <pre className="md-draft-diff" aria-label="Version comparison" tabIndex={0}>
      {parts.map(({ added, removed, value }, i) =>
        added ? (
          <ins key={i}>{value}</ins>
        ) : removed ? (
          <del key={i}>{value}</del>
        ) : (
          value
        ),
      )}
    </pre>
  );
}
export function VersionPreview({ path, text }: { path: string; text: string }) {
  if (isCsv(path)) {
    const grid = csvTable(text);
    if (grid.error || grid.truncated) return <pre>{text}</pre>;
    return (
      <div className="md-version-grid">
        <table>
          <tbody>
            {grid.rows.map((row, i) => (
              <tr key={i}>
                {row.map((cell, j) => (
                  <td key={j}>{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  return (
    <div
      className="md-prose md-version-preview"
      onClickCapture={(e) => {
        if ((e.target as Element).closest("a")) e.preventDefault();
      }}
    >
      <RichEditor
        content={richSource(text).content}
        preserveSource
        codeBlock={scripts}
        editable={false}
        ariaLabel="Version preview"
        placeholder=""
      />
    </div>
  );
}

// Rich selections can omit Markdown punctuation. Never guess which occurrence
// a user meant: fall back to an explicit line picker for ambiguous selections.
export function selectedLines(body: string, selection: string) {
  const text = body.replaceAll("\r\n", "\n");
  const needle = selection.trim();
  if (!needle) return;
  const index = text.indexOf(needle);
  if (index < 0 || index !== text.lastIndexOf(needle)) return;
  const start = text.slice(0, index).split("\n").length;
  return { start, end: start + needle.split("\n").length - 1 };
}
