import { splitMarkdownFrontmatter, videoType } from "@beepky/ui/editor-markdown";
import { iconPrefixSize, readPageIcon } from "../../editor/src/Metadata";
import { canvasTitle, isCanvas } from "../../editor/src/canvas";
import { folderLibrary } from "../../editor/src/mobile-library";
import type { LibrarySource } from "../../editor/src/Workspace";

export const extensions = [".md", ".markdown", ".mdx", ".csv", ".canvas"];
export const documentName = (name: string) =>
  extensions.some((ext) => name.toLowerCase().endsWith(ext));
export const pickers = window as Window & {
  showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle>;
  showOpenFilePicker?: (options: { types: typeof types }) => Promise<FileSystemFileHandle[]>;
  showSaveFilePicker?: (options: {
    suggestedName: string;
    startIn?: FileSystemHandle;
    types: typeof types;
  }) => Promise<FileSystemFileHandle>;
};
export const types = [
  { description: "Markdown, MDX, CSV and Canvas", accept: { "text/plain": extensions } },
];
export type LocalFile = File | FileSystemFileHandle;
export type Directory = { name: string; list: () => Promise<(Directory | LocalFile)[]> };
const visible = (name: string) => !name.startsWith(".") && name !== "node_modules";

// Enumerate only expanded directories. Never read a document just to list it.
export function directory(handle: FileSystemDirectoryHandle): Directory {
  return {
    name: handle.name,
    async list() {
      const entries: (Directory | LocalFile)[] = [];
      for await (const item of handle.values()) {
        if (visible(item.name))
          entries.push(
            item.kind === "directory"
              ? directory(item as FileSystemDirectoryHandle)
              : (item as FileSystemFileHandle),
          );
      }
      return entries;
    },
  };
}

// webkitdirectory provides read-only snapshots, including relative paths.
export function importedDirectory(files: File[]): Directory {
  const root = files[0].webkitRelativePath?.split("/")[0] || "Selected files";
  const folders = new Map<string, (Directory | LocalFile)[]>();
  function folder(path: string): Directory {
    const entries: (Directory | LocalFile)[] = [];
    folders.set(path, entries);
    return { name: path.split("/").at(-1)!, list: async () => entries };
  }
  const result = folder(root);
  for (const file of files) {
    const parts = file.webkitRelativePath
      ? file.webkitRelativePath.split("/").slice(1)
      : [file.name];
    if (!parts.every(visible)) continue;
    let path = root;
    for (const part of parts.slice(0, -1)) {
      const next = `${path}/${part}`;
      if (!folders.has(next)) folders.get(path)!.push(folder(next));
      path = next;
    }
    folders.get(path)!.push(file);
  }
  return result;
}

async function findEntry(root: Directory, path: string): Promise<Directory | LocalFile> {
  if (!path) return root;
  let entry: Directory | LocalFile = root;
  for (const part of path.split("/")) {
    if (!("list" in entry)) throw Error("Not a folder");
    const child: Directory | LocalFile | undefined = (await entry.list()).find(
      (item) => item.name === part,
    );
    if (!child) throw Error(`File not found: ${path}`);
    entry = child;
  }
  return entry;
}

export async function lookup(root: Directory, path: string): Promise<LocalFile> {
  const entry = await findEntry(root, path);
  if ("list" in entry) throw Error("Choose a file, not a folder.");
  return entry;
}

export type BrowserRoot = Directory & { id: string; handle?: FileSystemDirectoryHandle };

export function browserLibrary(roots: BrowserRoot[]): LibrarySource {
  function root(id: string) {
    const item = roots.find((folder) => folder.id === id);
    if (!item) throw Error("This location is disconnected.");
    return item;
  }
  async function prefix(id: string, path: string) {
    const file = await snapshot(await lookup(root(id), path));
    return { text: await file.slice(0, iconPrefixSize).text(), modified: file.lastModified };
  }
  return {
    async pageIcon(id, path) {
      return readPageIcon((await prefix(id, path)).text);
    },
    ...folderLibrary(roots, {
      async entries(id, path, images) {
        const folder = await findEntry(root(id), path);
        if (!("list" in folder)) throw Error("Expected a folder.");
        return (await folder.list())
          .filter(
            (item) =>
              "list" in item ||
              (images ? /\.(?:png|jpe?g|webp)$/i.test(item.name) : documentName(item.name)),
          )
          .map((item) => ({ name: item.name, directory: "list" in item }));
      },
      async preview(id, path) {
        if (isCanvas(path)) {
          const file = await snapshot(await lookup(root(id), path));
          const text = await read(file);
          return { title: canvasTitle(text) || null, icon: readPageIcon(text, path), modified: file.lastModified };
        }
        const { text, modified } = await prefix(id, path);
        const { body } = splitMarkdownFrontmatter(text);
        const header = text.slice(0, text.length - body.length);
        const date = header
          .match(
            /^(?:pubDate|publishedAt|published|date|timestamp):[ \t]*['"]?(\d[^'"#\r\n]*)/m,
          )?.[1]
          ?.trim();
        const label = header.match(/^title:[ \t]*(.+)$/m)?.[1]?.trim();
        const title =
          label?.match(/^(['"])(.*)\1(?:\s+#.*)?$/)?.[2] ||
          label?.replace(/\s+#.*$/, "") ||
          body.match(/^#\s+(.+)$/m)?.[1]?.trim() ||
          null;
        return { title, date, modified };
      },
      async match(id, path, query, titles) {
        const text = await read(await lookup(root(id), path));
        const at = text.toLowerCase().indexOf(query.toLowerCase());
        if (at < 0) return {};
        return {
          snippet: text.slice(Math.max(0, at - 50), at + query.length + 80),
          title: titles && isCanvas(path) ? canvasTitle(text) : undefined,
        };
      },
    }),
    expandRoots: true,
    async image(id, path) {
      if (id === "beepky") {
        if (
          path !== "beepky.png" &&
          path !== "Features/writing-styles.webp" &&
          !/^Use cases\/screens\/[\w-]+\.webp$/.test(path)
        )
          throw Error("Unknown guide image");
        const response = await fetch(`/${path.slice(path.indexOf("/") + 1)}`);
        if (!response.ok) throw Error("Guide image unavailable");
        return response.arrayBuffer();
      }
      // Keep video file-backed so seeking doesn't copy the entire file into JS.
      if (videoType(path)) return snapshot(await lookup(root(id), path));
      if (!/\.(?:png|jpe?g|gif|webp|avif|svg)$/i.test(path)) throw Error("Unsupported image type");
      const image = await snapshot(await lookup(root(id), path));
      if (image.size > 10 * 1024 * 1024) throw Error("Image exceeds 10 MB.");
      return image.arrayBuffer();
    },
  };
}

export const snapshot = (file: LocalFile) => (file instanceof File ? file : file.getFile());
export async function read(file: LocalFile) {
  const data = await snapshot(file);
  if (!documentName(data.name)) throw Error("Choose a Markdown, MDX, CSV or Canvas file.");
  if (data.size > 10 * 1024 * 1024) throw Error("Choose a file under 10 MB.");
  // Retain a leading BOM and reject invalid UTF-8 rather than overwriting it with replacement characters.
  const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
    await data.arrayBuffer(),
  );
  if (text.includes("\0")) throw Error("Expected a UTF-8 text file.");
  return text;
}

export async function write(handle: FileSystemFileHandle, text: string, previous?: string) {
  const stream = await handle.createWritable();
  try {
    if (previous !== undefined && (await read(handle)) !== previous) {
      throw Error("This file changed on disk. Download a copy of your edits before reopening it.");
    }
    await stream.write(text);
    await stream.close();
  } catch (error) {
    await stream.abort().catch(() => {});
    throw error;
  }
}

export function copyFile(name: string, text: string) {
  return new File([text], name, { type: /\.csv$/i.test(name) ? "text/csv" : "text/plain" });
}

export function download(file: File) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

// A self-contained snapshot, not an upload or a capability to read from disk.
const maxFragment = 32_768;
function validName(name: unknown): name is string {
  return (
    typeof name === "string" &&
    name.length <= 255 &&
    !/[\\/\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(name) &&
    documentName(name)
  );
}
export function shareLink(name: string, text: string) {
  if (!validName(name) || text.length > maxFragment) return;
  const bytes = new TextEncoder().encode(JSON.stringify([name, text]));
  if (bytes.length > (maxFragment * 3) / 4) return;
  const data = btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_");
  return `${location.origin}/#file=${data}`;
}

export function sharedCopy(hash: string) {
  if (!hash.startsWith("#file=")) return;
  try {
    const data = hash.slice(6);
    if (data.length > maxFragment) return null;
    const raw = atob(data.replaceAll("-", "+").replaceAll("_", "/"));
    const value = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(
        Uint8Array.from(raw, (c) => c.charCodeAt(0)),
      ),
    );
    if (!Array.isArray(value) || value.length !== 2) return null;
    const [name, text] = value;
    if (!validName(name) || typeof text !== "string") return null;
    return { name, text };
  } catch {
    return null;
  }
}
