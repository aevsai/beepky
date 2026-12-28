import { invoke } from "@tauri-apps/api/core";
import {
  orderedEntries,
  type LibrarySource,
  type Listing,
  type PagePreview,
  type Target,
} from "./Workspace";
import { hasMultipleAuthors, type Commit } from "./Versions";
import { readPageIcon } from "./Metadata";

export type MobileRoot = {
  id: string;
  name: string;
  branch?: string;
  account?: string;
};
export const label = (root: MobileRoot) =>
  root.branch ? `${root.name} · ${root.branch}` : root.name;
// Two providers may use the same folder name.
export const pageKey = ({ root, path }: Target) => `${root.id}/${path}`;
export const location = async <T>(request: object) =>
  invoke<T>("mobile_location", { request });

type Entry = { name: string; directory: boolean; modified?: number };

// One cache per Library refresh. Only metadata and page labels, never drafts.
export function mobileLibrary(roots: MobileRoot[]): LibrarySource & {
  browse: LibrarySource["list"];
  cachedList: (
    ...args: Parameters<LibrarySource["list"]>
  ) => Listing | undefined;
  activity: (id: string) => Promise<Commit[]>;
  sharedAuthors: (id: string) => Promise<boolean>;
  foldersChanged: () => Promise<boolean>;
} {
  const branches = new Map<string, Promise<Commit[]>>();
  const authors = new Map<string, Promise<Commit | undefined>>();
  function activity(id: string) {
    const cached = branches.get(id);
    if (cached) return cached;
    if (!roots.some((root) => root.id === id && root.branch))
      return Promise.resolve([]);
    const result = location<{ history: Commit[] }>({
      action: "history",
      id,
      path: [],
    }).then(({ history }) => history);
    branches.set(id, result);
    return result;
  }
  function sharedAuthors(id: string) {
    return activity(id)
      .then((activity) => hasMultipleAuthors({ activity, incoming: [] }))
      .catch(() => false);
  }
  const watched = new Map<
    string,
    {
      id: string;
      path: string[];
      names: string;
      view?: { docs: boolean; hideEmpty: boolean; listing: Listing };
    }
  >();
  // Keep the last sorted view with its local folder, under the same eviction and refresh rules.
  function cachedList(
    id: string,
    path: string,
    docs: boolean,
    hideEmpty: boolean,
  ) {
    const view = watched.get(`${id}/${path}`)?.view;
    if (view?.docs === docs && view.hideEmpty === hideEmpty)
      return view.listing;
  }
  const names = (entries: Entry[]) =>
    JSON.stringify(
      entries.map((entry) => (entry.directory ? "/" : "") + entry.name).sort(),
    );
  const folders = folderLibrary(roots, {
    async entries(id, path, images) {
      const result = await location<{ entries: Entry[] }>({
        action: images ? "images" : "list",
        id,
        path: path ? path.split("/") : [],
      });
      if (!images && !roots.find((root) => root.id === id)?.branch) {
        if (watched.size >= 100) watched.delete(watched.keys().next().value!);
        watched.set(`${id}/${path}`, {
          id,
          path: path ? path.split("/") : [],
          names: names(result.entries),
        });
      }
      return result.entries;
    },
    preview: (id, path) =>
      location({ action: "title", id, path: path.split("/") }),
    match: (id, path, query, titles) =>
      location({
        action: "match",
        id,
        path: path.split("/"),
        query,
        titles,
      }),
  });
  type Tree = { entries: Entry[]; version: string; truncated: boolean };
  const trees = new Map<string, Promise<Tree>>();
  const icons = new Map<string, Promise<string | undefined>>();
  return {
    ...folders,
    cachedList,
    async browse(id, path, docs, hideEmpty) {
      const cached = cachedList(id, path, docs, hideEmpty);
      if (cached && !cached.truncated) return cached;
      const result = await folders.list(id, path, docs, hideEmpty);
      const listing = { ...result, entries: orderedEntries(result, docs) };
      const folder = watched.get(`${id}/${path}`);
      if (folder) folder.view = { docs, hideEmpty, listing };
      return listing;
    },
    async foldersChanged() {
      // Rotate through cached folders without making a full provider scan every tick.
      for (const [key, folder] of Array.from(watched).slice(0, 4)) {
        if (document.hidden) break;
        watched.delete(key);
        watched.set(key, folder);
        try {
          const { entries } = await location<{ entries: Entry[] }>({
            action: "list",
            id: folder.id,
            path: folder.path,
          });
          if (names(entries) !== folder.names) return true;
        } catch {
          return true;
        }
      }
      return false;
    },
    async pageIcon(id, path) {
      const key = `${id}/${path}`;
      if (!icons.has(key))
        icons.set(
          key,
          location<{ content: string }>({
            action: "icon",
            id,
            path: path.split("/"),
          })
            .then(({ content }) => readPageIcon(content))
            .catch(() => undefined),
        );
      return icons.get(key);
    },
    async search(options) {
      const { id, query, files, titles, signal, wikiFrom } = options;
      if (
        wikiFrom !== undefined ||
        !roots.find((root) => root.id === id)?.branch
      )
        return folders.search(options);
      if (!trees.has(id))
        trees.set(
          id,
          location<Tree>({ action: "tree", id, path: [] }).catch((error) => {
            trees.delete(id);
            throw error;
          }),
        );
      const tree = await trees.get(id)!;
      signal?.throwIfAborted();
      const needle = query.trim().toLowerCase();
      const paths = tree.entries
        .map(({ name }) => name)
        .filter((path) => !files || path.toLowerCase().includes(needle));
      // Text stays on-device: only the connected revision and document paths go to GitHub.
      async function batch(start: number): Promise<Listing> {
        const end = Math.min(paths.length, start + (files ? 100 : 16));
        const result: Listing = { entries: [], truncated: tree.truncated };
        for (const path of paths.slice(start, end)) {
          signal?.throwIfAborted();
          if (files) result.entries.push({ path, directory: false });
          else {
            try {
              const match = await location<{
                snippet?: string;
                title?: string;
              }>({
                action: "match",
                id,
                path: path.split("/"),
                version: tree.version,
                query,
                titles,
              });
              if (match.snippet)
                result.entries.push({ path, directory: false, ...match });
            } catch (error) {
              if (String(error).includes("limit reached")) throw error;
              result.truncated = true;
            }
          }
        }
        if (end < paths.length) result.more = () => batch(end);
        return result;
      }
      return batch(0);
    },
    activity,
    sharedAuthors,
    async author(id, path) {
      if (!(await sharedAuthors(id))) return;
      const key = `${id}/${path}`;
      const cached = authors.get(key);
      if (cached) return cached;
      const result = location<{ history: Commit[] }>({
        action: "history",
        id,
        path: path.split("/"),
        latestOnly: true,
      })
        .then(({ history }) => history[0])
        .catch(() => undefined);
      authors.set(key, result);
      return result;
    },
    async image(id, path) {
      const { content } = await location<{ content: string }>({
        action: "image",
        id,
        path: path.split("/"),
      });
      const binary = atob(content);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
      return bytes.buffer;
    },
  };
}

// Browser and mobile folders share bounded search, wiki resolution and lazy titles.
export function folderLibrary(
  roots: MobileRoot[],
  files: {
    entries: (id: string, path: string, images?: boolean) => Promise<Entry[]>;
    preview: (id: string, path: string) => Promise<PagePreview>;
    match: (
      id: string,
      path: string,
      query: string,
      titles?: boolean,
    ) => Promise<{ snippet?: string; title?: string }>;
  },
): Omit<LibrarySource, "image"> {
  const { match: matchText } = files;
  const folders = new Map<string, Promise<Entry[]>>();
  const previews = new Map<string, Promise<PagePreview>>();
  function preview(id: string, path: string) {
    const key = `${id}/${path}`;
    const pending = previews.get(key);
    if (pending) return pending;
    const result = files.preview(id, path).catch((cause) => {
      previews.delete(key);
      throw cause;
    });
    previews.set(key, result);
    return result;
  }
  function directory(id: string, path: string) {
    const key = `${id}/${path}`;
    const pending = folders.get(key);
    if (pending) return pending;
    const result = files.entries(id, path).catch((cause) => {
      folders.delete(key);
      throw cause;
    });
    if (folders.size >= 100) folders.delete(folders.keys().next().value!);
    folders.set(key, result);
    return result;
  }
  return {
    async search({ id, query, files, titles, wikiFrom, signal }) {
      const remote = roots.find((root) => root.id === id)?.branch;
      const needle = query.trim().toLowerCase();
      const listing: Listing = { entries: [], truncated: false };
      if (!needle) return listing;
      const extension = /\.(?:md|markdown|mdx)$/i;
      const sibling = extension.test(query) ? query : `${query}.md`;
      const parents = wikiFrom?.split("/").slice(0, -1) ?? [];
      const home = parents.join("/");
      const seen = new Set<string>();
      let foldersLeft = remote ? 8 : 64;
      let documentsLeft = files ? 10000 : 64;
      // A sibling wins; otherwise search the nearest subtree before widening to its parent.
      do {
        const start = parents.join("/");
        const queue = [start];
        for (const folder of queue) {
          if (seen.has(folder)) continue;
          seen.add(folder);
          signal?.throwIfAborted();
          if (!foldersLeft--) return { ...listing, truncated: true };
          let children: Entry[];
          try {
            children = await directory(id, folder);
          } catch (error) {
            if (!folder) throw error;
            listing.truncated = true;
            continue;
          }
          const prefix = folder ? `${folder}/` : "";
          if (
            wikiFrom &&
            folder === home &&
            children.some((entry) => !entry.directory && entry.name === sibling)
          ) {
            return {
              entries: [{ path: prefix + sibling, directory: false }],
              truncated: false,
            };
          }
          for (const entry of children) {
            signal?.throwIfAborted();
            const path = prefix + entry.name;
            if (entry.directory) {
              if (queue.length < 1000) queue.push(path);
              else listing.truncated = true;
              continue;
            }
            if (!documentsLeft--) return { ...listing, truncated: true };
            if (files) {
              const name = entry.name.toLowerCase();
              const matches = wikiFrom
                ? extension.test(name) &&
                  (extension.test(needle)
                    ? name
                    : name.replace(extension, "")) === needle
                : path.toLowerCase().includes(needle);
              if (matches) listing.entries.push({ path, directory: false });
            } else {
              try {
                const match = await matchText(id, path, query, titles);
                if (match.snippet)
                  listing.entries.push({
                    path,
                    directory: false,
                    snippet: match.snippet,
                    title: match.title,
                  });
              } catch {
                listing.truncated = true;
              }
            }
            if (listing.entries.length >= 100)
              return { ...listing, truncated: true };
          }
        }
        if (listing.entries.length || listing.truncated) break;
      } while (parents.pop() !== undefined);
      return listing;
    },
    key: pageKey,
    expandRoots: false,
    lazyTitles: true,
    preview,
    async title(id, path) {
      return (await preview(id, path)).title;
    },
    async images(id, path) {
      const children = await files.entries(id, path, true);
      return {
        entries: children.slice(0, 1000).map(({ name, directory }) => ({
          path: path ? `${path}/${name}` : name,
          directory,
        })),
        truncated: children.length > 1000,
      };
    },
    async list(id, path, _titles, hideEmpty) {
      const children = await directory(id, path);
      const listing: Listing = {
        entries: [],
        truncated: children.length > 1000,
      };
      // Probing is opt-in. Never treat a slow, unavailable or unexplored branch as empty.
      let remaining = roots.find((root) => root.id === id)?.branch ? 8 : 64;
      async function probe(folder: string): Promise<string | undefined> {
        if (remaining-- <= 0) {
          listing.truncated = true;
          return folder;
        }
        try {
          const entries = await directory(id, folder);
          if (entries.some((entry) => !entry.directory)) return folder;
          let only: string | undefined;
          for (const entry of entries) {
            const child = await probe(`${folder}/${entry.name}`);
            if (!child) continue;
            if (only || listing.truncated) return folder;
            only = child;
          }
          return only;
        } catch {
          listing.truncated = true;
          return folder;
        }
      }
      for (const entry of children.slice(0, 1000)) {
        const child = path ? `${path}/${entry.name}` : entry.name;
        const visible =
          hideEmpty && entry.directory ? await probe(child) : child;
        if (visible)
          listing.entries.push({
            path: child,
            directory: entry.directory,
            modified: entry.modified,
            compactPath: visible === child ? undefined : visible,
          });
      }
      return listing;
    },
  };
}
