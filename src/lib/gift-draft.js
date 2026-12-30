// The gift being made, saved in the browser so a refresh doesn't lose it
// ("postry-gift:<template>": the project only; the photos wait in IndexedDB,
// src/lib/uploads.js). Every access is in try/catch: private windows refuse it.
const KEY = 'postry-gift:';

export function readDraft(id) {
  try { return JSON.parse(localStorage.getItem(KEY + id) || 'null'); } catch { return null; }
}
/** false when the browser would not keep it. */
export function saveDraft(id, project) {
  try { localStorage.setItem(KEY + id, JSON.stringify({ ...project, at: Date.now() })); return true; } catch { return false; }
}
export function clearDraft(id) {
  try { localStorage.removeItem(KEY + id); } catch {}
}

/** The photos every draft still uses (cleanup keeps them). Drafts older than 30 days are dropped. */
export function draftFileIds(now = Date.now()) {
  const ids = [];
  try {
    for (const k of Object.keys(localStorage)) {
      if (!k.startsWith(KEY)) continue;
      const p = readDraft(k.slice(KEY.length));
      if (!p || !(now - (p.at || 0) < 30 * 864e5)) { localStorage.removeItem(k); continue; }
      [...Object.values(p.photos ?? {}), ...(Array.isArray(p.tray) ? p.tray : [])].forEach((x) => x?.id && ids.push(x.id));
    }
  } catch {}
  return ids;
}
