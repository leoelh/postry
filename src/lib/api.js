// Talking to the Google Apps Script web app.
// Bodies go as text/plain JSON: a "simple" request, so the browser skips the
// CORS preflight that Apps Script cannot answer.
//
// Contract (implemented by apps-script/Code.gs in step 6):
//   GET  ?action=catalog                      -> { ok, settings, products }
//   GET  ?action=ready&ids=a,b                -> { ok } (before an order: see warm())
//   POST { action:'order', token, after:true, ... } -> { ok, id, total, uploadKey, after }
//   POST { action:'after', id }               -> { ok } (the alerts of an order: see tell())
//   POST { action:'upload', id, key, name, data(base64) } -> { ok }
//   POST { action:'files', id, key }          -> { ok } (all the photos are in: their links go in the order's row)
//   POST { action:'step', lp, v, lang, steps } -> { ok } (visits of the photo gift ad pages: src/lib/steps.js)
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
        // 'busy': other writes were in the way for too long. Nothing was saved, so it is sent again.
        const refused = new ApiError(data.error || 'refused', { retryable: data.error === 'busy', code: data.error || 'refused' });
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

/** Sends something nobody waits for: it leaves even when the page changes right after. */
export function tell(body) {
  const url = apiUrl();
  if (!url) return;
  const text = JSON.stringify(body);
  try { if (navigator.sendBeacon?.(url, text)) return; } catch {}
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: text, keepalive: true }).catch(() => {});
}

let warmed = 0;
/**
 * While the form is filled in: opens the connection and has the cart's posters
 * read, so the order itself is answered sooner. Nothing about the customer is sent.
 */
export function warm(ids = []) {
  const url = apiUrl();
  if (!url || Date.now() - warmed < 60000) return;
  warmed = Date.now();
  fetch(`${url}?action=ready&ids=${ids.map(encodeURIComponent).join(',')}`).catch(() => {});
}

/** Blob -> base64 (without the data: prefix). */
export const toBase64 = (blob) =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
