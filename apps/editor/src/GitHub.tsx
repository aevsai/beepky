import { useState } from "react";
import { confirm } from "@tauri-apps/plugin-dialog";
import { ArrowLeft, GitPullRequest } from "lucide-react";
import { Avatar, git, type Profile, type Project } from "./Versions";

type Pull = {
  number: number;
  title: string;
  body: string | null;
  user: Profile | null;
  head: { sha: string; ref: string };
  base: { ref: string };
  changed_files: number;
};
type Comment = {
  id: number;
  user: Profile | null;
  body: string;
  state?: string;
  path?: string;
  line?: number;
};
type FileChange = { filename: string; patch?: string };
type List = { repo: string; base: string; pulls: Pull[] };
type Detail = {
  repo: string;
  pr: Pull;
  comments: Comment[];
  reviews: Comment[];
  inline: Comment[];
  files: FileChange[];
};
type Suggestion = { path: string; line: number; text: string };

// A GitHub suggestion is anchored to the new side of one reviewed patch line.
export function patchLines(patch: string) {
  let right = 0;
  return patch.split("\n").map((text) => {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
    if (hunk) right = Number(hunk[1]);
    const line = right && /^[ +]/.test(text) ? right++ : 0;
    return { text, line };
  });
}
function Person({ user, photos }: { user: Profile | null; photos?: boolean }) {
  return user ? (
    <>
      <Avatar author={user.login} profile={photos ? user : undefined} /> @
      {user.login}
    </>
  ) : (
    <>Unknown author</>
  );
}

export function GitHub({
  id,
  project,
  photos,
  togglePhotos,
  run,
  notify,
}: {
  id: string;
  project: Project;
  photos?: boolean;
  togglePhotos: () => void;
  run: (action: () => Promise<void>) => Promise<void>;
  notify: (message: string) => void;
}) {
  const [list, setList] = useState<List>();
  const [detail, setDetail] = useState<Detail>();
  const [base, setBase] = useState("");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [event, setEvent] = useState("comment");
  const [suggest, setSuggest] = useState<Suggestion>();
  const api = <T,>(kind: string, fields = {}) =>
    git<T>(id, { kind: "github", request: { kind, ...fields } });
  async function load() {
    const items = await api<List>("list");
    if (photos === undefined) togglePhotos();
    setList(items);
    setBase(items.base);
    setDetail(undefined);
    setSuggest(undefined);
    setBody("");
  }
  async function read(number: number) {
    const next = await api<Detail>("read", { number });
    if (next.repo !== list?.repo)
      throw Error("Origin changed. Reconnect to GitHub.");
    setDetail(next);
    setSuggest(undefined);
    setBody("");
    setEvent("comment");
  }
  const { head, branch, tip } = project;
  const pr = detail?.pr;
  function post(kind: string, fields: Record<string, unknown>, action: string) {
    if (!list) return;
    void run(async () => {
      if (
        !(await confirm(
          `${action} on ${list.repo}${pr ? ` #${pr.number}` : ""}? This will be visible on GitHub.`,
          { title: "GitHub", okLabel: action, cancelLabel: "Cancel" },
        ))
      )
        return;
      const result = await api<{ number?: number }>(kind, {
        repo: list.repo,
        ...fields,
      });
      notify(
        result.number
          ? `Created pull request #${result.number}.`
          : "Posted to GitHub.",
      );
      setBody("");
      setTitle("");
      setSuggest(undefined);
      setEvent("comment");
      if (pr) await read(pr.number);
      else await load();
    });
  }
  if (!list)
    return (
      <>
        <h3>GitHub pull requests</h3>
        <p>
          Connect to the GitHub.com repository configured as origin using your
          signed-in GitHub CLI (gh). This loads pull requests and author photos
          unless you’ve hidden them. No access token is stored by the editor.
        </p>
        <button
          className="md-primary"
          disabled={!project.origin}
          onClick={() => void run(load)}
        >
          Load pull requests
        </button>
        {project.origin ? (
          <button onClick={togglePhotos}>
            {photos ? "Hide author photos" : "Load photos only"}
          </button>
        ) : (
          <p>No origin configured.</p>
        )}
      </>
    );
  if (!detail || !pr)
    return (
      <>
        <h3>{list.repo}</h3>
        <div className="md-version-actions">
          <button onClick={() => void run(load)}>Refresh pull requests</button>
          <button onClick={togglePhotos}>
            {photos ? "Hide author photos" : "Show author photos"}
          </button>
        </div>
        {!list.pulls.length && <p>No open pull requests.</p>}
        {list.pulls.map((item) => (
          <button
            className="md-version-row"
            key={item.number}
            onClick={() => void run(() => read(item.number))}
          >
            {item.user ? (
              <Avatar
                author={item.user.login}
                profile={photos ? item.user : undefined}
              />
            ) : (
              <GitPullRequest />
            )}
            <span>
              <strong>
                #{item.number} · {item.title}
              </strong>
              <small>
                {item.user ? `@${item.user.login}` : "Unknown author"} ·{" "}
                {item.head.ref} → {item.base.ref}
              </small>
            </span>
          </button>
        ))}
        {list.pulls.length === 30 && (
          <p>Showing the first 30 open pull requests.</p>
        )}
        <details>
          <summary>New pull request</summary>
          {!head || tip !== head ? (
            <p>Publish this working branch and check for updates first.</p>
          ) : (
            <>
              <p>From {branch}</p>
              <label>
                Into branch
                <input value={base} onChange={(e) => setBase(e.target.value)} />
              </label>
              <label>
                Title
                <input
                  maxLength={240}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </label>
              <textarea
                rows={4}
                aria-label="Pull request description"
                placeholder="Describe your changes"
                maxLength={30000}
                value={body}
                onChange={(e) => setBody(e.target.value)}
              />
              <button
                disabled={
                  !base.trim() || base.trim() === branch || !title.trim()
                }
                onClick={() =>
                  post(
                    "create",
                    { title, body, head: branch, base: base.trim() },
                    "Create pull request",
                  )
                }
              >
                Create pull request
              </button>
            </>
          )}
        </details>
      </>
    );
  const partial =
    pr.changed_files > detail.files.length ||
    detail.files.some((file) => !file.patch);
  const number = pr.number;
  const revision = pr.head.sha;
  return (
    <>
      <div className="md-version-actions">
        <button
          onClick={() => {
            setDetail(undefined);
            setBody("");
            setSuggest(undefined);
          }}
        >
          <ArrowLeft /> {list.repo}
        </button>
        <button onClick={() => void run(() => read(number))}>
          Refresh review
        </button>
      </div>
      <h3>
        #{number} · {pr.title}
      </h3>
      <div className="md-version-actions">
        <Person user={pr.user} photos={photos} /> {pr.head.ref} → {pr.base.ref}
      </div>
      {pr.body && <p className="md-review-body">{pr.body}</p>}
      <h3>Reviews and comments</h3>
      {[...detail.comments, ...detail.reviews, ...detail.inline].map(
        (item, i) => (
          <div className="md-review-comment" key={`${i}:${item.id}`}>
            <div className="md-version-actions">
              <Person user={item.user} photos={photos} />{" "}
              {item.state?.replaceAll("_", " ").toLowerCase()}{" "}
              {item.path && `${item.path}:${item.line ?? "previous version"}`}
            </div>
            <p className="md-review-body">{item.body}</p>
          </div>
        ),
      )}
      {[detail.comments, detail.reviews, detail.inline].some(
        (group) => group.length === 50,
      ) && <p>Showing up to 50 items of each kind.</p>}
      <h3>Changed files · {pr.changed_files}</h3>
      <p>
        Choose a line on the new side to suggest a replacement. Patches are
        excerpts, not complete files.
      </p>
      {partial && (
        <p>
          Some patches are unavailable. Review the full changes on GitHub before
          approving.
        </p>
      )}
      {detail.files.map((file) => (
        <details key={file.filename}>
          <summary>{file.filename}</summary>
          {file.patch ? (
            <pre className="md-draft-diff md-github-patch">
              {patchLines(file.patch).map(({ text, line }, i) => {
                const active =
                  suggest?.path === file.filename && suggest.line === line;
                return line ? (
                  <span key={i}>
                    <button
                      title={`Suggest a change on line ${line}`}
                      aria-pressed={active}
                      onClick={() =>
                        setSuggest({
                          path: file.filename,
                          line,
                          text: text.slice(1),
                        })
                      }
                    >
                      {line} {text}
                    </button>
                    {active && suggest && (
                      <span>
                        <textarea
                          rows={3}
                          aria-label="Suggested replacement"
                          maxLength={30000}
                          value={suggest.text}
                          onChange={(e) =>
                            setSuggest({ ...suggest, text: e.target.value })
                          }
                        />
                        <button onClick={() => setSuggest(undefined)}>
                          Cancel
                        </button>
                        <button
                          onClick={() =>
                            post(
                              "suggest",
                              {
                                number,
                                head: revision,
                                path: file.filename,
                                line,
                                body: suggest.text,
                              },
                              "Post suggestion",
                            )
                          }
                        >
                          Post suggestion
                        </button>
                      </span>
                    )}
                  </span>
                ) : (
                  <span key={i}>
                    {text.startsWith("-") ? <del>{text}</del> : text}
                    {"\n"}
                  </span>
                );
              })}
            </pre>
          ) : (
            <p>No text patch available.</p>
          )}
        </details>
      ))}
      <label>
        Response
        <select value={event} onChange={(e) => setEvent(e.target.value)}>
          <option value="comment">Comment</option>
          <option value="COMMENT">Review</option>
          <option value="APPROVE" disabled={partial}>
            Approve
          </option>
          <option value="REQUEST_CHANGES">Request changes</option>
        </select>
      </label>
      <textarea
        rows={4}
        aria-label="Response to pull request"
        maxLength={30000}
        value={body}
        onChange={(e) => setBody(e.target.value)}
      />
      <footer>
        <button
          disabled={event !== "APPROVE" && !body.trim()}
          onClick={() =>
            event === "comment"
              ? post("comment", { number, body }, "Post comment")
              : post(
                  "review",
                  { number, head: revision, event, body },
                  event === "APPROVE"
                    ? "Approve pull request"
                    : event === "REQUEST_CHANGES"
                      ? "Request changes"
                      : "Post review",
                )
          }
        >
          Send to GitHub
        </button>
      </footer>
    </>
  );
}
