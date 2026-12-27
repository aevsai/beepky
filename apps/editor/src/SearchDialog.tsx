import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Check, ChevronDown, Folders, Search, X } from "lucide-react";
import { LocationIcon } from "@beepky/ui/location-icon";
import { findMatches } from "@beepky/ui/editor-search";
import {
  basename,
  desktopLibrary,
  documentLabel,
  fullPath,
  rootName,
  SavedPageTitle,
  type LibrarySource,
  type Location,
  type Listing,
  type OpenTarget,
} from "./Workspace";

export type SearchMode = "files" | "search" | { wiki: string; anchor?: string };
type Root = Location & { icon?: string };
type Results = {
  query: string;
  files: boolean;
  scope: string;
  groups: { root: Root; listing?: Listing; error?: string }[];
};

function matchedText(text: string, query: string) {
  const match = findMatches(text, query)[0];
  if (!match) return text;
  return (
    <>
      {text.slice(0, match.from)}
      <mark>{text.slice(match.from, match.to)}</mark>
      {text.slice(match.to)}
    </>
  );
}

export function SearchDialog({
  locations,
  current,
  home,
  preview,
  mode,
  source = desktopLibrary,
  wikiFrom,
  docs,
  setSearch,
  open,
  add,
}: {
  locations: Root[];
  current?: string;
  home?: ReactNode;
  preview?: ReactNode;
  mode: SearchMode;
  source?: LibrarySource;
  wikiFrom?: string;
  docs: boolean;
  setSearch: (mode?: SearchMode) => void;
  open: (target: OpenTarget) => void;
  add: () => void;
}) {
  const files = mode !== "search";
  const wiki = typeof mode === "object" ? mode.wiki : undefined;
  const close = () => setSearch(undefined);
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLDivElement>(null);
  const [text, setText] = useState(wiki ?? "");
  const initialScope = files && !wiki ? "" : (current ?? "");
  const [scope, setScope] = useState(initialScope);
  const [results, setResults] = useState<Results>();
  const [loadingMore, setLoadingMore] = useState(false);
  async function more(listing: Listing) {
    if (!listing.more || loadingMore) return;
    setLoadingMore(true);
    let page = listing;
    let error: string | undefined;
    try {
      const next = await listing.more();
      page = {
        ...next,
        entries: [...listing.entries, ...next.entries],
        truncated: listing.truncated || next.truncated,
      };
    } catch (cause) {
      error = String(cause);
    }
    setLoadingMore(false);
    // Don't append results to a different search after the query changes.
    setResults(
      (old) =>
        old && {
          ...old,
          groups: old.groups.map((group) =>
            group.listing === listing
              ? { ...group, listing: page, error }
              : group,
          ),
        },
    );
  }
  const [index, setIndex] = useState(0);
  const query = text.trim();
  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);
  useEffect(() => {
    setScope(initialScope);
    if (home) return;
    input.current?.focus();
    input.current?.select();
  }, [files, initialScope, !!home]);
  useEffect(() => {
    if (!query) {
      setResults(undefined);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      const roots = locations
        .filter((root) => !scope || root.id === scope)
        .sort((a, b) => Number(b.id === current) - Number(a.id === current));
      // Publish a complete set in location order so slow folders never push
      // the keyboard selection or already displayed results down the list.
      const groups = await Promise.all(
        roots.map(async (root) => {
          try {
            const listing = await source.search({
              id: root.id,
              query,
              files,
              titles: docs,
              signal: controller.signal,
              wikiFrom:
                query === wiki && scope === current ? wikiFrom : undefined,
            });
            listing.entries.sort((a, b) =>
              a.path.localeCompare(b.path, undefined, { numeric: true }),
            );
            return { root, listing };
          } catch (error) {
            return {
              root,
              error: error instanceof Error ? error.message : String(error),
            };
          }
        }),
      );
      if (!controller.signal.aborted) {
        setIndex(0);
        setResults({ query, files, scope, groups });
        list.current?.scrollTo?.(0, 0);
      }
    }, 180);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [locations, source, scope, current, files, docs, query, wiki, wikiFrom]);
  const displayed =
    results?.files === files && results.scope === scope && query
      ? results
      : undefined;
  const groups = displayed?.groups ?? [];
  const needle = displayed?.query ?? "";
  const pending = !!query && needle !== query;
  const count = groups.reduce(
    (n, group) => n + (group.listing?.entries.length ?? 0),
    0,
  );
  function chooseScope(id: string) {
    picker.current?.hidePopover?.();
    setScope(id);
    input.current?.focus();
  }
  const selected = locations.find((root) => root.id === scope);
  function locationLabel(root?: Root) {
    if (!root)
      return (
        <>
          <Folders />
          All locations
        </>
      );
    const name = rootName(root) || root.path;
    const duplicate = locations.some(
      (other) => other.id !== root.id && rootName(other) === name,
    );
    return (
      <>
        <LocationIcon icon={root.icon} />
        <span className="md-search-name">
          {name}
          {duplicate && (
            <small>
              {" "}
              · {root.path === name ? locations.indexOf(root) + 1 : root.path}
            </small>
          )}
        </span>
      </>
    );
  }
  let row = 0;
  return (
    <dialog
      ref={dialog}
      className="md-search-dialog"
      data-go={home ? "" : undefined}
      aria-label={home ? "Go to" : "Search workspace"}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") {
          if (event.currentTarget.querySelector(":popover-open")) return;
          event.preventDefault();
          close();
          return;
        }
        if (event.target !== input.current || !count || pending) return;
        if (event.key === "Enter") {
          event.preventDefault();
          list.current
            ?.querySelector<HTMLButtonElement>('[aria-selected="true"]')
            ?.click();
        }
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          const next =
            (index + (event.key === "ArrowDown" ? 1 : -1) + count) % count;
          setIndex(next);
          document
            .getElementById(`md-result-${next}`)
            ?.scrollIntoView?.({ block: "nearest" });
        }
      }}
    >
      {preview}
      <div className="md-search-panel">
        <div className="md-search-input">
          <Search />
          <input
            ref={input}
            type="search"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            aria-label={files ? "Find files" : "Search locations"}
            placeholder={
              home
                ? selected
                  ? `Search ${selected.path}`
                  : "Search all locations"
                : files
                  ? "Find files by name or path"
                  : "Search text"
            }
            maxLength={512}
            value={text}
            onChange={(event) => setText(event.target.value)}
            aria-controls="md-search-results"
            aria-activedescendant={
              count && !pending ? `md-result-${index}` : undefined
            }
          />
          {home ? (
            <button
              aria-label="Close navigation"
              aria-keyshortcuts="Meta+E Meta+L"
              onClick={close}
            >
              Done
            </button>
          ) : (
            <button
              aria-label="Close search"
              title="Close (Esc)"
              onClick={close}
            >
              <X />
            </button>
          )}
        </div>
        {home && !query && <div className="md-go-list">{home}</div>}
        <div className="md-search-options" hidden={!!home && !query}>
          <button
            aria-label="Find files"
            title="Find files (⌘P)"
            aria-pressed={files}
            onClick={() => setSearch("files")}
          >
            Files
          </button>
          <button
            aria-label="Search locations"
            title="Search text (⇧⌘F)"
            aria-pressed={!files}
            onClick={() => setSearch("search")}
          >
            Text
          </button>
          <button
            className="md-search-scope"
            aria-label="Search scope"
            aria-describedby="md-scope-label"
            title={selected?.path ?? "All locations"}
            popoverTarget="md-scope-options"
            disabled={!locations.length}
          >
            <span id="md-scope-label">{locationLabel(selected)}</span>
            <ChevronDown />
          </button>
          <div
            ref={picker}
            id="md-scope-options"
            popover="auto"
            onBeforeToggle={(event) => {
              if (event.newState !== "open") return;
              const menu = event.currentTarget;
              const rect = menu.previousElementSibling!.getBoundingClientRect();
              menu.style.top = `${rect.bottom + 4}px`;
              menu.style.right = `${window.innerWidth - rect.right}px`;
            }}
            onToggle={(event) => {
              if (event.newState === "open")
                event.currentTarget
                  .querySelector<HTMLButtonElement>('[aria-pressed="true"]')
                  ?.focus();
            }}
            onKeyDown={(event) => {
              if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
              event.preventDefault();
              const options = Array.from(
                event.currentTarget.querySelectorAll("button"),
              );
              const index = options.indexOf(event.target as HTMLButtonElement);
              options
                .at(
                  (index + (event.key === "ArrowDown" ? 1 : -1)) %
                    options.length,
                )
                ?.focus();
            }}
          >
            {[undefined, ...locations].map((root) => {
              const id = root?.id ?? "";
              return (
                <button
                  key={id}
                  title={root?.path}
                  aria-pressed={scope === id}
                  onClick={() => chooseScope(id)}
                >
                  {locationLabel(root)}
                  {scope === id && <Check />}
                </button>
              );
            })}
          </div>
        </div>
        <div
          className="md-search-results"
          hidden={!!home && !query}
          ref={list}
          id="md-search-results"
          role="listbox"
          aria-label="Search results"
          aria-busy={pending}
        >
          {!locations.length ? (
            <button onClick={add}>Add location…</button>
          ) : !query ? (
            <p>
              {files
                ? "Type a filename or path"
                : "Type to search Markdown, MDX and CSV files"}
            </p>
          ) : !groups.length && pending ? (
            <p>Searching…</p>
          ) : null}
          {groups.map(({ root, listing, error }) => {
            if (
              listing &&
              !listing.entries.length &&
              !listing.truncated &&
              !listing.more
            )
              return null;
            return (
              <section key={root.id} role="group" aria-label={root.path}>
                <h3 title={root.path}>
                  {locationLabel(root)}
                  <span>{listing?.entries.length}</span>
                </h3>
                {error && (
                  <p title={error}>
                    {source === desktopLibrary ? "Location unavailable" : error}
                  </p>
                )}
                {listing?.entries.map(({ path, title, snippet }) => {
                  const i = row++;
                  const target = {
                    root: { id: root.id, path: root.path, branch: root.branch },
                    path,
                  };
                  const label = docs
                    ? documentLabel(path, title)
                    : basename(path);
                  return (
                    <button
                      key={path}
                      id={`md-result-${i}`}
                      role="option"
                      tabIndex={-1}
                      aria-selected={index === i}
                      disabled={pending}
                      title={fullPath(target)}
                      onClick={() =>
                        open({ ...target, find: snippet ? query : undefined })
                      }
                    >
                      <span>
                        {docs &&
                        files &&
                        source.lazyTitles &&
                        !title &&
                        !/\.csv$/i.test(path) ? (
                          <SavedPageTitle
                            file={target}
                            revision={0}
                            source={source}
                          />
                        ) : files ? (
                          matchedText(label, needle)
                        ) : (
                          label
                        )}
                      </span>
                      <small>
                        {label !== path &&
                          (files ? matchedText(path, needle) : path)}
                      </small>
                      {!files && (
                        <span>{snippet && matchedText(snippet, needle)}</span>
                      )}
                    </button>
                  );
                })}
                {listing?.truncated && <p>Partial results</p>}
                {listing?.more && (
                  <button
                    disabled={pending || loadingMore}
                    onClick={() => void more(listing)}
                  >
                    {files ? "More files" : "Search next files"}
                  </button>
                )}
              </section>
            );
          })}
          {!!locations.length && query && !pending && !count && (
            <p>
              {groups.some(
                ({ error, listing }) =>
                  error || listing?.truncated || listing?.more,
              )
                ? "Search incomplete"
                : "No matches"}{" "}
              {scope && (
                <button onClick={() => chooseScope("")}>
                  Search all locations
                </button>
              )}
            </p>
          )}
        </div>
        <footer>
          {wiki ? "Choose a linked page" : "↑ ↓ Navigate"}
          <span>Enter Open</span>
          <span>Esc Close</span>
        </footer>
      </div>
    </dialog>
  );
}
