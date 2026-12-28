import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { confirm } from "@tauri-apps/plugin-dialog";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  GitBranch,
  RefreshCw,
  X,
} from "lucide-react";
import { basename, whenVisible, type Location } from "./Workspace";
import { publicationDiff, publicationSummary } from "./Publish";
import {
  canCommitDocument,
  canGetLatest,
  Comparison,
  git,
  revision,
  type Project,
} from "./Versions";

type Saved = { path: string; version: string; content: string };
type Preview = Saved & { previous: string | null; canCommit: boolean };
type Selection = Pick<Saved, "path" | "version"> & {
  staged?: string;
  summary?: ReactNode;
};

function guidance(
  data: Project,
  dirty: boolean,
  locked: boolean,
  selected: number,
  checked?: string,
) {
  if (dirty) return "Save your draft before choosing files to share.";
  if (!data.origin)
    return "Local only. Add an origin remote in Git to share this branch.";
  if (!data.supported)
    return "Switch to a matching origin branch in Git to share changes.";
  if (data.behind)
    return `${data.behind} incoming. ${data.dirty || locked ? "Commit or move local changes before pulling." : "Pull before pushing."}`;
  if (!data.tip)
    return checked
      ? "First publication shares this branch’s entire history."
      : "Check for updates before publishing this branch for the first time.";
  if (selected)
    return "Saved on this device. Commit to record a version, then push to share it.";
  if (data.changes.some(canCommitDocument))
    return "Choose saved files to include in a commit.";
  if (data.dirty && !data.ahead)
    return "Use your Git client to commit these files.";
  return data.ahead
    ? "Committed here, not pushed yet."
    : "No changes to share.";
}

type Props = {
  quick: boolean;
  advanced: () => void;
  getLatest: () => void;
  root: Location;
  data: Project;
  current?: Saved & { draft: string; justSaved: boolean };
  checked?: string;
  locked: boolean;
  busy: boolean;
  error: string;
  status: string;
  run: (task: () => Promise<void>) => Promise<void>;
  reload: (savedVersion?: string) => Promise<Project>;
  save: () => Promise<string | undefined>;
  fetch: () => void;
  pull: () => void;
  pushed: (project: Project) => Promise<void>;
  notify: (message: string) => void;
  close: () => void;
  tools: ReactNode;
};

function inventoryFor(id: string, project: Project) {
  return git<string[]>(id, { kind: "shareFiles", expected: revision(project) });
}

// Preview only visible rows. Selection rechecks the exact version before including it.
function UncheckedPreview({ load }: { load: () => Promise<ReactNode> }) {
  const row = useRef<HTMLDivElement>(null);
  const [diff, setDiff] = useState<ReactNode>();
  const read = useEffectEvent(load);
  useEffect(() => {
    let active = true;
    const observer = whenVisible(row.current, () => {
      void read().then(
        (result) => {
          if (active) setDiff(result);
        },
        () => {
          if (active) setDiff(<p>Preview unavailable. Select to retry.</p>);
        },
      );
    });
    return () => {
      active = false;
      observer?.disconnect();
    };
  }, []);
  return <div ref={row}>{diff ?? <p>Loading preview…</p>}</div>;
}

export function Changes({
  quick,
  advanced,
  getLatest,
  root,
  data,
  current,
  checked,
  locked,
  busy,
  error,
  status,
  run,
  reload,
  save,
  fetch,
  pull,
  pushed,
  notify,
  close,
  tools,
}: Props) {
  const { id } = root;
  const escape = useEffectEvent((event: KeyboardEvent) => {
    if (
      event.key === "Escape" &&
      !event.defaultPrevented &&
      !busy &&
      !document.querySelector("dialog[open]")
    )
      close();
  });
  useEffect(() => {
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, []);
  const dirty = current && current.draft !== current.content;
  const [preview, setPreview] = useState<Preview>();
  const [files, setFiles] = useState<Selection[]>([]);
  const [note, setNote] = useState<string>();
  const [report, setReport] = useState<{
    project: Project;
    names?: string[];
    error?: string;
  }>();
  const inventory = report?.project === data ? report.names : undefined;
  const inventoryError = report?.project === data ? report.error : undefined;
  const [readError, setReadError] = useState("");
  const main = useRef<HTMLDivElement>(null);
  const ready =
    data.origin && data.supported && !data.behind && (!!data.tip || !!checked);
  const pending = !!ready && !!data.head && (data.ahead > 0 || !data.tip);
  const destination = `origin/${data.branch}`;
  const selection = new Map(files.map((file) => [file.path, file]));
  const selected = (path: string) => selection.has(path);
  const documents = data.changes.filter(canCommitDocument);
  const active =
    current && (dirty || documents.some((doc) => doc.path === current.path));
  const paths = documents
    .map((doc) => doc.path)
    .filter((path) => path !== current?.path);
  if (active) paths.unshift(current.path);
  const autoSelect = quick && data.supported && !data.behind &&
    (active || (!pending && !current && paths.length === 1))
    ? paths[0]
    : undefined;
  const [reading, setReading] = useState(!!autoSelect);
  const others = data.changes.filter((c) => !canCommitDocument(c));
  const remaining = documents.filter((c) => !selected(c.path)).length;
  const message =
    note ??
    (files.length === 1
      ? `${data.changes.find((c) => c.path === files[0].path)?.code === "??" ? "Add" : "Update"} ${basename(files[0].path)}`
      : `Update ${files.length} documents`);
  const blocked = busy || reading;
  const needsCheck =
    data.supported && !data.tip && !checked && !!(files.length || data.head);
  const canSend = ready && !!(files.length || pending);
  const canCommit = !!files.length && !!message.trim();
  const count = data.ahead + (files.length ? 1 : 0);
  const scope = !data.tip
    ? "entire branch history"
    : `${count} ${count === 1 ? "commit" : "commits"}`;

  useEffect(() => {
    if (!pending || busy || report?.project === data) return;
    let active = true;
    void inventoryFor(id, data).then(
      (names) => {
        if (active) setReport({ project: data, names });
      },
      (cause) => {
        if (active) setReport({ project: data, error: String(cause) });
      },
    );
    return () => {
      active = false;
    };
  }, [data, id, pending, busy, report]);

  async function review(path: string) {
    const saved =
      path === current?.path
        ? current
        : await invoke<Saved>("folder_files", { id, path, read: true });
    const result = await invoke<
      Pick<Preview, "canCommit" | "previous"> & {
        status: string;
        indexVersion?: string;
        stagedText?: string;
      }
    >("file_git", { id, path, version: saved.version, expected: revision(data) });
    const draft = quick && dirty && current.path === path;
    if (quick && !result.canCommit && !(draft && result.status === ""))
      throw Error(
        result.status === "!!"
          ? "Git ignores this document. It won’t be published."
          : "This document can’t be published on its own. Check the folder in Git tools.",
      );
    const before = result.previous ?? saved.content;
    const after = draft ? current.draft : saved.content;
    return { saved, result, draft, before, after };
  }

  async function inspect(requested: string[], include = false) {
    setReadError("");
    setReading(true);
    let path = "";
    try {
      // Read one document at a time. Bulk selection only retains a short
      // summary and the exact saved version for each document.
      const next = new Map(selection);
      for (path of requested) {
        const { saved, result, draft, before, after } = await review(path);
        if (!quick) setPreview({ ...saved, path, ...result });
        if (include && (result.canCommit || draft)) {
          const replaces =
            result.indexVersion && (draft || result.status.endsWith("M"));
          const added = result.status.startsWith("A");
          next.set(path, {
            path,
            version: saved.version,
            staged: result.indexVersion,
            summary: quick && (
              <>
                {replaces && (
                  <p>
                    {added
                      ? "Publishes the whole new document. Changes since the earlier local copy:"
                      : "Publishes the entire latest version instead of the edits previously selected for this file."}
                  </p>
                )}
                {publicationSummary({
                  path,
                  before:
                    result.stagedText ??
                    (added && draft ? saved.content : before),
                  after,
                })}
                {publicationDiff(before, after)}
              </>
            ),
          });
        } else if (!result.canCommit) next.delete(path);
      }
      setFiles([...next.values()]);
    } catch (cause) {
      setFiles((all) => all.filter((f) => f.path !== path));
      setReadError(`${path}: ${cause}`);
    } finally {
      setReading(false);
    }
  }
  const started = useRef(false);
  const start = useEffectEvent(() => {
    if (started.current || (dirty && !quick)) return;
    started.current = true;
    if (quick) {
      if (autoSelect) void inspect([autoSelect], true);
      return;
    }
    const first = active ? current.path : !pending && paths[0];
    if (first)
      void inspect(
        [first],
        !!active || (documents.length === 1 && !data.ahead),
      );
  });
  useEffect(() => {
    start();
  }, []);

  async function record(send: boolean) {
    let project = data;
    let outgoing = inventory;
    if (files.length) {
      let committed: string;
      const selectedFiles = files.map(({ path, version, staged }) => ({
        path,
        version,
        ...(staged && { staged }),
      }));
      const draft =
        quick &&
        dirty &&
        selectedFiles.find((file) => file.path === current.path);
      if (draft) {
        const version = await save();
        if (!version) return;
        draft.version = version;
      }
      try {
        committed = await git<string>(id, {
          kind: "commit",
          expected: revision(data),
          files: selectedFiles,
          message: message.trim(),
        });
      } catch (cause) {
        throw Error(
          quick
            ? `The selected documents couldn’t be published. ${cause}`
            : `Git couldn’t confirm the commit. Your files were saved. Refresh or retry. ${cause}`,
        );
      }
      notify("Committed locally. Nothing has been pushed yet.");
      setFiles([]);
      setNote(undefined);
      project = await reload();
      if (!send) return;
      if (
        project.branch !== data.branch ||
        project.tip !== data.tip ||
        !project.supported ||
        project.busy ||
        project.behind ||
        project.head !== committed ||
        (project.tip && project.ahead !== count)
      )
        throw Error(
          "The branch changed. Review the outgoing commits before pushing.",
        );
      outgoing = await inventoryFor(id, project);
      const reviewed = new Set([
        ...(inventory ?? []),
        ...files.map((f) => f.path),
      ]);
      if (outgoing.some((name) => !reviewed.has(name)))
        throw Error(
          "The commit includes other files. Review the updated list before pushing.",
        );
    }
    if (!send || !outgoing) return;
    const left = project.changes.length;
    const names =
      outgoing.slice(0, 8).join("\n") +
      (outgoing.length > 8 ? `\n… and ${outgoing.length - 8} more` : "");
    if (
      !quick &&
      !(await confirm(
        `Push ${scope} from ${basename(root.path)} to ${destination}?\n\n${names}${left ? `\n\n${left} uncommitted ${left === 1 ? "change stays" : "changes stay"} on this device.` : ""}`,
        {
          title: "Share changes",
          kind: "warning",
          okLabel: data.tip ? "Push" : "Publish branch",
          cancelLabel: "Keep local",
        },
      ))
    )
      return;
    notify("");
    try {
      await git(id, { kind: "publish", expected: revision(project) });
    } catch (cause) {
      throw Error(
        quick
          ? `Your work is safe on this device. Choose Publish again to check what’s left to share. ${cause}`
          : `Push not confirmed. Your commits are saved locally. Check for updates before retrying. ${cause}`,
      );
    }
    await pushed(project);
  }

  const text = dirty ? current.draft : preview?.content;
  const before = dirty ? current.content : preview?.previous;
  const filename = dirty ? current.path : preview?.path;
  const index = useRef(0);
  function jump(direction: number) {
    const box = main.current?.querySelector("pre");
    if (!box) return;
    const edits = [...box.querySelectorAll("ins,del")].filter(
      (n) => n.previousSibling?.nodeName !== "DEL",
    );
    if (!edits.length) return;
    index.current = (index.current + direction + edits.length) % edits.length;
    // Center the first changed line, not the midpoint of a long insertion.
    box.scrollTop +=
      edits[index.current].getBoundingClientRect().top -
      box.getBoundingClientRect().top -
      box.clientHeight / 2 +
      10;
  }
  useLayoutEffect(() => {
    index.current = 0;
    const reveal = () => jump(0);
    reveal();
    window.addEventListener("resize", reveal);
    return () => window.removeEventListener("resize", reveal);
  }, [filename, before, text]);
  if (quick) {
    const title = (text: string) => <h2 id="publish-title">{text}</h2>;
    const cancel = <button onClick={close}>Cancel</button>;
    const done = (
      <footer>
        <button onClick={close}>Done</button>
      </footer>
    );
    const issue = error || inventoryError;
    if (
      busy ||
      (reading && paths.length === 1) ||
      (pending && !inventory && !issue)
    )
      return (
        <div role="status">
          {title(busy ? "Working…" : "Checking what will be published…")}
        </div>
      );
    if (issue)
      return (
        <>
          {title("Publication not confirmed")}
          <p role="alert">{issue}</p>
          {done}
        </>
      );
    if (!data.supported)
      return (
        <>
          {title("Saved on this device")}
          <p>This folder isn’t connected to a shared destination.</p>
          <footer>
            {cancel}
            <button onClick={advanced}>Git tools</button>
          </footer>
        </>
      );
    if (data.behind) {
      const safe = !locked && canGetLatest(data);
      return (
        <>
          {title("A newer version is available")}
          <p>
            {safe
              ? `Update ${basename(root.path)} before publishing. Your files will match the latest shared version.`
              : "Your work and the shared copy have both changed. Nothing was overwritten or published."}
          </p>
          <footer>
            {cancel}
            {safe ? (
              <button onClick={getLatest}>Get latest</button>
            ) : (
              <button onClick={advanced}>Resolve changes</button>
            )}
          </footer>
        </>
      );
    }
    if (!canSend && !ready)
      return (
        <>
          {title("Couldn’t verify the destination")}
          <p>Close this window and try again. Nothing was published.</p>
          {done}
        </>
      );
    const unavailable = others.filter(
      (c) => c.document && !(dirty && c.path === current.path),
    );
    const unavailableList = unavailable.length > 0 && (
      <>
        <ul>
          {unavailable.map(({ path, code, conflict }) => (
            <li key={path}>
              <bdi>{path}</bdi> —{" "}
              {conflict
                ? "Resolve the conflicting edits before publishing."
                : code.includes("D")
                  ? "Deleted. Publish doesn’t remove shared documents."
                  : "The file type changed. Publish only shares regular documents."}
            </li>
          ))}
        </ul>
      </>
    );
    if (!canSend && !paths.length)
      return (
        <>
          {title(
            others.length ? "No documents to publish" : "You’re up to date",
          )}
          <div className="md-publish-list">
            {unavailableList || (
              <p>
                {others.length
                  ? "Other files in this folder are only on this device."
                  : `No new changes in ${basename(root.path)}.`}
              </p>
            )}
          </div>
          {done}
        </>
      );
    const choose =
      paths.length > 1 || pending || (!!current && !active) || !!readError;
    const all = paths.length === files.length;
    const local = others.filter(
      (c) =>
        !c.document && !c.path.split("/").some((name) => name.startsWith(".")),
    );
    return (
      <>
        {title(
          paths.length > 1
            ? "Publish documents?"
            : files.length
              ? `Publish ${basename(files[0].path)}?`
              : "Publish saved changes?",
        )}
        <p>
          Share with everyone who has access to{" "}
          <strong>{basename(root.path)}</strong> on{" "}
          <strong>{data.branch}</strong>.
          {pending &&
            paths.length > 0 &&
            " Earlier recorded changes are included even if you uncheck newer edits."}
        </p>
        {paths.length > 1 && (
          <div className="md-publish-selection">
            <span aria-live="polite">
              {reading
                ? "Checking documents…"
                : `${files.length} of ${paths.length} selected`}
            </span>
            <button
              disabled={reading}
              onClick={() => {
                if (all) setFiles([]);
                else
                  void inspect(
                    paths.filter((path) => !selected(path)),
                    true,
                  );
              }}
            >
              {all ? "Clear selection" : "Select all"}
            </button>
          </div>
        )}
        <div className="md-publish-list" aria-busy={reading}>
          {current?.justSaved &&
            !active &&
            !data.changes.some((c) => c.path === current.path) &&
            !inventory?.includes(current.path) && (
              <p>
                {current.path} was saved, but there are no new changes to
                publish for it. It may already be shared or excluded from this
                folder’s updates.
              </p>
            )}
          {paths.map((path) => (
            <div key={path} className="md-publish-document">
              {choose ? (
                <label>
                  <input
                    type="checkbox"
                    aria-label={`Include ${path}`}
                    disabled={reading}
                    checked={selected(path)}
                    onChange={(event) => {
                      if (event.currentTarget.checked)
                        void inspect([path], true);
                      else
                        setFiles((all) => all.filter((f) => f.path !== path));
                    }}
                  />
                  <bdi>{path}</bdi>
                  {path === current?.path && (
                    <span>{dirty ? "Unsaved" : "Current"}</span>
                  )}
                </label>
              ) : (
                path.includes("/") && <strong>{path}</strong>
              )}
              {selection.get(path)?.summary ?? (reading && path === autoSelect ? null : (
                <UncheckedPreview
                  load={async () => {
                    const { before, after } = await review(path);
                    return publicationDiff(before, after);
                  }}
                />
              ))}
            </div>
          ))}
          {readError && <p role="alert">{readError}</p>}
          {!data.tip && (
            <p>This creates a new shared branch with its entire history.</p>
          )}
          {pending && (
            <>
              <p>
                {data.tip
                  ? `${data.ahead} ${data.ahead === 1 ? "earlier update is" : "earlier updates are"} always included, even versions of deleted files:`
                  : "Files in the shared history:"}
              </p>
              <ul>
                {inventory?.map((path) => (
                  <li key={path}>
                    <bdi>{path}</bdi>
                  </li>
                ))}
              </ul>
            </>
          )}
          {unavailableList}
          {!!local.length && (
            <p>
              Edits staying on this device:{" "}
              {local
                .slice(0, 3)
                .map((c) => c.path)
                .join(", ")}
              {local.length > 3 ? ` and ${local.length - 3} more` : ""}.
            </p>
          )}
        </div>
        <footer>
          {cancel}
          <button
            disabled={!canSend || reading}
            onClick={() => void run(() => record(true))}
          >
            Publish
          </button>
        </footer>
      </>
    );
  }
  return (
    <section
      className="md-changes"
      aria-label="Git changes"
      aria-busy={blocked}
    >
      <div className="md-review-document" ref={main}>
        <div className="md-review-heading" data-tauri-drag-region>
          <button onClick={close} disabled={busy} title="Back to writing (Esc)">
            Back to writing
          </button>
          <strong title={filename}>{filename ?? basename(root.path)}</strong>
          {before != null && (
            <>
              <button
                aria-label="Previous change"
                title="Previous change"
                onClick={() => jump(-1)}
              >
                <ChevronUp />
              </button>
              <button
                aria-label="Next change"
                title="Next change"
                onClick={() => jump(1)}
              >
                <ChevronDown />
              </button>
            </>
          )}
        </div>
        {text !== undefined && before != null ? (
          <>
            <div className="md-diff-key">
              {dirty ? "Unsaved edits" : "Changes since the last commit"}
              <span>− Removed</span>
              <span>+ Added</span>
            </div>
            <Comparison before={before} after={text} />
            {!dirty && !preview?.canCommit && (
              <p>This document has no saved edits Git can publish.</p>
            )}
          </>
        ) : (
          <div className="md-share-summary">
            <h2>
              {data.behind
                ? "Incoming changes"
                : pending
                  ? "Outgoing commits"
                  : data.dirty
                    ? "Local changes"
                    : "No local edits"}
            </h2>
            {data.behind ? (
              <p>
                Pull updates files on this device. Review incoming commits in
                More tools.
              </p>
            ) : pending ? (
              <p>Review what will be sent to {destination}.</p>
            ) : data.dirty ? (
              <p>
                {documents.length
                  ? "Select a document to compare it with its last commit."
                  : "No saved documents to compare. Other local changes are listed in the Changes panel."}
              </p>
            ) : (
              <p>
                {data.origin
                  ? (checked ??
                    "Check for updates to see if the remote has changed.")
                  : "This folder has no remote."}
              </p>
            )}
            {!!data.behind &&
              data.incoming.map((c) => (
                <p key={c.hash}>
                  {c.subject} · {c.author}
                </p>
              ))}
            {pending &&
              (data.tip ? data.outgoing : data.activity).map((c) => (
                <p key={c.hash}>
                  {c.subject} · {c.author}
                </p>
              ))}
          </div>
        )}
      </div>
      <aside className="md-changes-panel" aria-label="Changes">
        <div className="md-changes-header" data-tauri-drag-region>
          <h2>Changes</h2>
          <button
            disabled={blocked}
            title="Refresh local changes"
            aria-label="Refresh local changes"
            onClick={() =>
              void run(async () => {
                await reload();
              })
            }
          >
            <RefreshCw />
          </button>
          <button
            disabled={busy}
            aria-label="Close changes"
            title="Close changes (Esc)"
            onClick={close}
          >
            <X />
          </button>
        </div>
        <div className="md-changes-scroll">
          <strong className="md-share-target" title={root.path}>
            <GitBranch /> {basename(root.path)} →{" "}
            {data.supported ? destination : data.branch}
          </strong>
          <p>{guidance(data, !!dirty, locked, files.length, checked)}</p>
          {!!documents.length && (
            <fieldset disabled={blocked || dirty} className="md-change-files">
              <legend>Saved files · {files.length} selected</legend>
              {documents.map((c) => (
                <div key={c.path} data-active={preview?.path === c.path}>
                  <input
                    type="checkbox"
                    aria-label={`Include ${c.path}`}
                    checked={selected(c.path)}
                    disabled={preview?.path === c.path && !preview.canCommit}
                    onChange={(e) => {
                      if (e.currentTarget.checked) void inspect([c.path], true);
                      else
                        setFiles((all) => all.filter((f) => f.path !== c.path));
                    }}
                  />
                  <button
                    title={c.path}
                    onClick={() => void inspect([c.path], selected(c.path))}
                  >
                    {c.path}
                  </button>
                </div>
              ))}
            </fieldset>
          )}
          {documents.some(
            (c) => selected(c.path) && ["AM", "MM"].includes(c.code),
          ) && (
            <p>
              Committing uses the entire saved document in place of its earlier
              staged copy.
            </p>
          )}
          {remaining > 0 && (
            <p>
              {remaining} unchecked{" "}
              {remaining === 1 ? "change stays" : "changes stay"} local.
            </p>
          )}
          {others.length > 0 && (
            <details className="md-other-files" open={others.length <= 3}>
              <summary>
                {others.length} other{" "}
                {others.length === 1 ? "change stays" : "changes stay"} local
              </summary>
              <ul>
                {others.map(({ path }) => (
                  <li key={path}>
                    <bdi>{path}</bdi>
                  </li>
                ))}
              </ul>
              <p>Use your Git client for images, hidden files and deletions.</p>
            </details>
          )}
          {pending && (
            <details open className="md-share-files">
              <summary>
                {data.tip
                  ? `${data.ahead} ${files.length ? "earlier" : "outgoing"} ${data.ahead === 1 ? "commit" : "commits"} included`
                  : "Files in the entire branch history"}
              </summary>
              {inventoryError ? (
                <p role="alert">
                  Can’t verify the files to share. Refresh local changes or
                  review this branch in Git. {inventoryError}
                </p>
              ) : inventory ? (
                <>
                  <small>Includes earlier versions and deleted files.</small>
                  <ul>
                    {inventory.map((name) => (
                      <li key={name}>
                        <bdi>{name}</bdi>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <p role="status">Checking files to share…</p>
              )}
            </details>
          )}
          {data.origin && !dirty && (
            <div className="md-check-remote">
              <span>{checked ?? "Remote not checked this session"}</span>
              {!needsCheck && (
                <button disabled={blocked} onClick={fetch}>
                  <RefreshCw /> Check for updates
                </button>
              )}
            </div>
          )}
          {tools}
        </div>
        <div className="md-changes-footer">
          {(readError || error) && <p role="alert">{readError || error}</p>}
          {busy ? (
            <p role="status">Working…</p>
          ) : (
            status && (
              <p role="status">
                <Check />
                {status}
              </p>
            )
          )}
          {!!files.length && !dirty && (
            <label>
              Commit message
              <input
                maxLength={1024}
                disabled={blocked}
                value={message}
                onChange={(e) => setNote(e.currentTarget.value)}
              />
            </label>
          )}
          {canSend && !dirty && (
            <small>
              {files.length
                ? `Record ${files.length} ${files.length === 1 ? "file" : "files"}, then confirm before sharing`
                : "Confirm before sharing"}{" "}
              · {scope}
            </small>
          )}
          {dirty ? (
            <button
              className="md-primary"
              disabled={blocked}
              onClick={() =>
                void run(async () => {
                  const v = await save();
                  if (v) await reload(v);
                })
              }
            >
              Save file
            </button>
          ) : needsCheck ? (
            <button className="md-primary" disabled={blocked} onClick={fetch}>
              Check for updates
            </button>
          ) : canSend ? (
            <button
              className="md-primary"
              disabled={
                blocked ||
                (pending && !inventory) ||
                (!!files.length && !canCommit)
              }
              onClick={() => void run(() => record(true))}
            >
              <ArrowUp />
              {files.length
                ? data.tip
                  ? "Commit & push changes"
                  : "Commit & publish branch"
                : data.tip
                  ? "Push changes"
                  : "Publish branch"}
            </button>
          ) : !!data.behind && !data.dirty ? (
            <button
              className="md-primary"
              disabled={blocked || locked}
              onClick={pull}
            >
              <ArrowDown />
              Pull updates
            </button>
          ) : null}
          {!!files.length && !dirty && (
            <button
              className={!canSend && !needsCheck ? "md-primary" : undefined}
              disabled={blocked || !canCommit}
              onClick={() => void run(() => record(false))}
            >
              Commit locally only
            </button>
          )}
        </div>
      </aside>
    </section>
  );
}
