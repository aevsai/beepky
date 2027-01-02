// Keep disposable GitHub metadata out of localStorage, which holds draft recovery.
let database: Promise<IDBDatabase | undefined> | undefined;
function open() {
  return database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("beepky.github", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("metadata");
    request.onerror = request.onblocked = () => reject();
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      db.onclose = () => { database = undefined; };
      resolve(db);
    };
  }).catch(() => undefined);
}

// Location IDs are unique per connection, even for the same repo on two branches.
// A superseded refresh or a late preview must not repopulate a disconnected repo.
const active = new Map<string, Promise<string>>();
export async function forgetGitHub(id: string) {
  active.delete(id);
  const db = await open();
  if (!db) return;
  const tx = db.transaction("metadata", "readwrite");
  tx.objectStore("metadata").delete(IDBKeyRange.bound([id], [id, []]));
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
}

export function githubCache(head: (id: string) => Promise<string>) {
  const revisions = new Map<string, Promise<string>>();
  return async function cached<T>(
    id: string, key: string, load: (version?: string) => Promise<T>,
  ): Promise<T> {
    const db = await open();
    if (!db) return load();
    let pending = revisions.get(id);
    if (!pending) {
      pending = head(id).then((version) => {
        if (active.get(id) === pending) {
          try {
            // Array keys sort after strings. Remove both ranges outside this revision.
            const store = db.transaction("metadata", "readwrite").objectStore("metadata");
            store.delete(IDBKeyRange.bound([id], [id, version]));
            store.delete(IDBKeyRange.bound([id, version, []], [id, []]));
          } catch { /* An unavailable cache never blocks browsing. */ }
        }
        return version;
      });
      revisions.set(id, pending);
      active.set(id, pending);
    }
    const version = await pending;
    const address = [id, version, key];
    const value = await new Promise<T | undefined>((resolve, reject) => {
      const request = db.transaction("metadata").objectStore("metadata").get(address);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    }).catch(() => undefined);
    if (value !== undefined) return value;
    const result = await load(version);
    if (active.get(id) === pending) {
      try {
        db.transaction("metadata", "readwrite").objectStore("metadata").put(result, address);
      } catch { /* Storage is optional; the network result is still valid. */ }
    }
    return result;
  };
}
