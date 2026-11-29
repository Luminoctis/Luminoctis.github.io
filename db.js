// IndexedDB: files {name, text, mtime} (names as on Drive: "Sheet.md", "boards.json") and meta (sync state).
let dbp;
const db = () => dbp ??= new Promise((res, rej) => {
  const r = indexedDB.open("luminoctis-notes", 1);
  r.onupgradeneeded = () => { r.result.createObjectStore("files", { keyPath: "name" }); r.result.createObjectStore("meta"); };
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});
const tx = async (store, mode, fn) => {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode), r = fn(t.objectStore(store));
    t.oncomplete = () => res(r?.result);
    t.onerror = t.onabort = () => rej(t.error);
  });
};
export const allFiles = () => tx("files", "readonly", s => s.getAll());
export const putFile = (name, text, mtime = Date.now()) => tx("files", "readwrite", s => s.put({ name, text, mtime }));
export const delFile = name => tx("files", "readwrite", s => s.delete(name));
export const getMeta = k => tx("meta", "readonly", s => s.get(k));
export const setMeta = (k, v) => tx("meta", "readwrite", s => s.put(v, k));

// adapter for syncNotes({ local })
export const localAdapter = {
  list: async () => (await allFiles()).map(({ name, mtime }) => ({ name, mtime })),
  read: async name => (await tx("files", "readonly", s => s.get(name)))?.text ?? null,
  write: (name, text) => putFile(name, text),
  remove: delFile,
};
