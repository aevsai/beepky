import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { diffLines, diffWordsWithSpace } from "diff";
import { ArrowDown, ArrowUp, TriangleAlert } from "lucide-react";
import { RichEditor } from "@beepky/ui/rich-editor";
import { isCsv } from "@beepky/ui/csv";
import { CsvPreview, isMdx, richSource, scripts } from "./DocumentEditor";
import "./versions.css";

export type Commit = {
  hash: string;
  author: string;
  profile?: Profile;
  time: string;
  subject: string;
  paths: string[];
  total: number;
};
export type Profile = { id: number; login: string };
export type Profiles = Record<string, Profile>;
export type GitStatus = {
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
    unstaged?: boolean;
  }[];
  ahead: number;
  behind: number;
};
export type Project = GitStatus & {
  activity: Commit[];
  incomingFiles: string[];
  incoming: Commit[];
  outgoing: Commit[];
};
export type Team = {
  id: string;
  project: Project;
  checked?: { branch: string; tip: string; at: number };
  keepUpdated?: boolean;
  checkFailed?: boolean;
  profiles: Profiles;
  photos?: boolean;
  photoTip?: string;
  photoError?: string;
  only: boolean;
};
// Use the history already loaded for this branch, including incoming changes.
export function hasMultipleAuthors(
  project: Pick<Project, "activity" | "incoming">,
) {
  const names = new Set<string>();
  for (const { author } of [...project.activity, ...project.incoming]) {
    const name = author.trim().toLowerCase();
    if (name && !name.endsWith("[bot]")) names.add(name);
    if (names.size > 1) return true;
  }
  return false;
}

export function toggleTeamPhotos(team?: Team) {
  return (
    team && {
      ...team,
      photos: !team.photos,
      profiles: {},
      photoTip: undefined,
      photoError: undefined,
    }
  );
}

export function git<T>(id: string, action: Record<string, unknown>) {
  return invoke<T>("project_git", { id, action });
}

export function GitIcon() {
  return (
    <svg viewBox="0 0 78 78" className="md-git-icon" aria-hidden="true">
      <path
        fill="#f03c2e"
        transform="translate(10 10) rotate(-45 29 29)"
        d="M5,58c-2.76142,0 -5,-2.23858 -5,-5v-48c0,-2.76142 2.23858,-5 5,-5h33v12.54404c-2.06553,0.94801 -3.5,3.03446 -3.5,5.45596c0,0.73514 0.13221,1.43941 0.37415,2.09031l-15.28384,15.28384c-0.6509,-0.24194 -1.35517,-0.37415 -2.09031,-0.37415c-3.31371,0 -6,2.68629 -6,6c0,3.31371 2.68629,6 6,6c3.31371,0 6,-2.68629 6,-6c0,-0.73514 -0.13221,-1.43941 -0.37415,-2.09031l14.87415,-14.87415l0,11.50851c-2.06553,0.94801 -3.5,3.03446 -3.5,5.45596c0,3.31371 2.68629,6 6,6c3.31371,0 6,-2.68629 6,-6c0,-2.42149 -1.43447,-4.50795 -3.5,-5.45596l0,-12.08808c2.06553,-0.94801 3.5,-3.03446 3.5,-5.45596c0,-2.42149 -1.43447,-4.50795 -3.5,-5.45596l0,-12.54404h10c2.76142,0 5,2.23858 5,5v48c0,2.76142 -2.23858,5 -5,5z"
      />
    </svg>
  );
}

export function revision({ branch, head, tip, merge }: GitStatus) {
  return { branch, head, tip, merge };
}

// A local refresh or hover must never make the remote look freshly checked.
export function useLastCheck(
  checked?: Team["checked"],
  data?: GitStatus,
  label = "Checked",
) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!checked) return;
    const timer = window.setInterval(() => tick((n) => n + 1), 60_000);
    return () => window.clearInterval(timer);
  }, [checked]);
  if (!checked || checked.branch !== data?.branch || checked.tip !== data.tip)
    return;
  const minutes = Math.floor((Date.now() - checked.at) / 60_000);
  if (minutes < 1) return `${label} just now`;
  if (minutes < 60) return `${label} ${minutes}m ago`;
  if (minutes < 1440) return `${label} ${Math.floor(minutes / 60)}h ago`;
  return `${label} ${Math.floor(minutes / 1440)}d ago`;
}

export function canCommitDocument(change: GitStatus["changes"][number]) {
  return (
    change.document &&
    !change.conflict &&
    ["??", ".A", "A.", ".M", "M.", "AM", "MM"].includes(change.code)
  );
}

export function canGetLatest(data: GitStatus) {
  return (
    data.supported &&
    !data.busy &&
    !data.ahead &&
    data.behind > 0 &&
    data.changes.every((c) => c.code === "??")
  );
}

export function gitNextStep(
  data: GitStatus,
  {
    checked,
    unsaved,
    publishInToolbar,
    checkFailed,
  }: {
    checked?: string;
    unsaved: boolean;
    publishInToolbar: boolean;
    checkFailed?: boolean;
  },
) {
  if (data.busy) return data.merge ? "Resolve changes" : "Git busy";
  if (!data.origin || !data.supported) return "Local only";
  if (data.behind)
    return !unsaved && canGetLatest(data) ? "Get latest" : "Updates available";
  if (checkFailed) return "Retry update";
  if (publishInToolbar) return "Review changes";
  if (
    unsaved ||
    data.changes.some(canCommitDocument) ||
    data.ahead ||
    (data.head && !data.tip)
  )
    return "Publish";
  return checked ?? "Check for updates";
}

export function syncStatus(project: GitStatus, includeLocal = true) {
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
      includeLocal && project.dirty && "Uncommitted changes",
    ]
      .filter(Boolean)
      .join(" · ") || "No pending commits locally"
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
  if (hasMultipleAuthors(project))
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
  const Indicator =
    status === "Conflicting changes"
      ? TriangleAlert
      : status === "Incoming version"
        ? ArrowDown
        : status === "Not yet published"
          ? ArrowUp
          : undefined;
  if (!last && !Indicator) return null;
  return (
    <small className="md-version-mark" title={title} aria-label={title}>
      {Indicator && <Indicator />}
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
  if (isCsv(path)) return <CsvPreview text={text} />;
  if (isMdx(path)) return <pre>{text}</pre>;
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
