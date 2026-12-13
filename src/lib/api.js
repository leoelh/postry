// Talking to the Google Apps Script web app.
// Bodies go as text/plain JSON: a "simple" request, so the browser skips the
// CORS preflight that Apps Script cannot answer.
//
// Contract (implemented by apps-script/Code.gs in step 6):
//   GET  ?action=catalog                      -> { ok, settings, products }
//   POST { action:'order', token, ... }       -> { ok, id, total, uploadKey }
//   POST { action:'upload', id, key, name, data(base64) } -> { ok }
//   POST { action:'admin', op, idToken, ... }  -> /admin only (src/scripts/admin.js)
import { CONFIG } from '../config.js';

/** The web app URL. In `astro dev` only, a test URL can be set in localStorage("postry-api-dev"). */
export function apiUrl() {
  if (CONFIG.APPS_SCRIPT_URL) return CONFIG.APPS_SCRIPT_URL;
  if (import.meta.env.DEV) {
    try { return localStorage.getItem('postry-api-dev') || ''; } catch {}
  }
  return '';
}

export class ApiError extends Error {
  constructor(message, { retryable = true, code = '' } = {}) {
    super(message);
    this.retryable = retryable;
    this.code = code;
  }
}

/** POST JSON with a timeout; retries network failures (not server refusals). */
export async function post(body, { timeout = 60000, retries = 2 } = {}) {
  const url = apiUrl();
  if (!url) throw new ApiError('no-endpoint', { retryable: false, code: 'no-endpoint' });
  let last;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(body),
        redirect: 'follow',
        signal: ctrl.signal,
      });
      const data = await res.json().catch(() => null);
      if (!data) throw new ApiError('bad-response');
      if (data.ok === false) {
        const refused = new ApiError(data.error || 'refused', { retryable: false, code: data.error || 'refused' });
        if (data.message) refused.detail = String(data.message); // e.g. what the courier refused
        throw refused;
      }
      return data;
    } catch (err) {
      last = err instanceof ApiError ? err : new ApiError(err?.name === 'AbortError' ? 'timeout' : 'network');
      if (!last.retryable) throw last;
      if (attempt < retries) await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
    } finally {
      clearTimeout(timer);
    }
  }
  throw last;
}

/** Blob -> base64 (without the data: prefix). */
export const toBase64 = (blob) =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
