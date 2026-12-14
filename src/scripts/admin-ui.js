// Small DOM helpers shared by the owner pages of /admin.

/**
 * Puts new markup in a page section. Live updates redraw the page often, so:
 * nothing happens when the markup is the same, and the field being typed in
 * keeps its focus and caret (found again by its data-f attribute).
 */
export function swap(box, html) {
  if (box._html === html) return;
  const a = document.activeElement;
  const key = a && box.contains(a) ? a.getAttribute('data-f') : null;
  const sel = key && 'selectionStart' in a ? [a.selectionStart, a.selectionEnd] : null;
  const scrolls = [...box.querySelectorAll('[data-keep-scroll]')].map((el) => [el.getAttribute('data-keep-scroll'), el.scrollLeft, el.scrollTop]);
  box.innerHTML = html;
  box._html = html;
  scrolls.forEach(([k, x, y]) => { const el = box.querySelector(`[data-keep-scroll="${k}"]`); if (el) { el.scrollLeft = x; el.scrollTop = y; } });
  if (!key) return;
  const el = box.querySelector(`[data-f="${CSS.escape(key)}"]`);
  if (!el) return;
  el.focus({ preventScroll: true });
  try { if (sel) el.setSelectionRange(sel[0], sel[1]); } catch {}
}

/** Forget the last markup, so the next swap redraws for sure. */
export const reset = (box) => { box._html = ''; };

export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
