// Uploaded print files wait in IndexedDB (too big for localStorage) until
// checkout sends them to Apps Script. The cart only keeps a small preview.
import { draftFileIds } from './gift-draft.js';

const DB = 'postry';
const STORE = 'files';
let dbp = null;

function db() {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbp;
}

async function tx(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const out = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(out?.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export const putFile = (id, blob) => tx('readwrite', (s) => s.put(blob, id));
export const getFile = (id) => tx('readonly', (s) => s.get(id));
export const deleteFile = (id) => tx('readwrite', (s) => s.delete(id)).catch(() => {});
export const listIds = () => tx('readonly', (s) => s.getAllKeys());

/** Drop stored files that no cart line (fileId, files[], previewId), saved gift draft or `keep` id refers to. */
export async function cleanup(items, keep = []) {
  try {
    const used = new Set([...items.flatMap((i) => [i.fileId, i.previewId, ...(i.files ?? []).map((f) => f.fileId)]).filter(Boolean), ...draftFileIds(), ...keep]);
    const ids = await listIds();
    await Promise.all(ids.filter((id) => !used.has(id)).map(deleteFile));
  } catch {}
}

/** Short random id for an upload. */
export const newId = () =>
  (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`).slice(0, 13);
