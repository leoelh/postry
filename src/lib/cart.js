// The cart lives in localStorage ("postry-cart") so it survives reloads and
// is shared across tabs. Every change fires a "cart:change" event on document.
//
// Item shapes:
//   catalog: { key:'c:<id>:<size>[:m]', type:'catalog', id, size:'a4'|'a3', qty, name:{fr,en,ar}, image, mat? }
//            mat: true = printed with a white margin inside the frame (default: fits the frame)
//   design:  { key:'d:<uploadId>',  type:'design', fileId, size, qty, fit, orient, mat?, image, fileName, mime? }
//            one line per photo; mime only for a HEIC file kept as it is
//   template:{ key:'t:<id>', type:'template', id, name, size, qty, theme, orient:'portrait', image,
//              project, files:[{ slot, fileId, name, mime }], previewId }   (photo gifts, src/lib/gift.js)
//   iris:    { key:'i:<uploadId>',  type:'iris', eyes, qty:1, ... }            (step 4)
// name/image are snapshots taken when the item is added, so a line still
// renders if the product later disappears from the sheet.

const KEY = 'postry-cart';
export const MAX_QTY = 20;

const valid = (i) => i && typeof i.key === 'string' && ['catalog', 'design', 'template', 'iris'].includes(i.type);
const clampQty = (q) => Math.min(MAX_QTY, Math.max(1, Math.floor(Number(q) || 1)));

export function read() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(v) ? v.filter(valid) : [];
  } catch {
    return [];
  }
}

function write(items, detail = {}) {
  try { localStorage.setItem(KEY, JSON.stringify(items)); } catch {}
  document.dispatchEvent(new CustomEvent('cart:change', { detail: { items, ...detail } }));
}

/** Drop catalog posters that are no longer in the shop (inactive or deleted in the sheet), and photo templates switched off. */
export function keepCatalog(ids, offTemplates = new Set()) {
  const items = read();
  const kept = items.filter((i) => (i.type === 'catalog' ? ids.has(String(i.id)) : i.type !== 'template' || !offTemplates.has(i.id)));
  if (kept.length !== items.length) write(kept, { pruned: items.length - kept.length });
}

export const count = (items = read()) => items.reduce((n, i) => n + clampQty(i.qty), 0);
export const catalogKey = (id, size, mat = false) => `c:${id}:${size}${mat ? ':m' : ''}`;

/** Puts one item in the list; a line with the same key gains quantity. Returns its key. */
function put(items, item) {
  const key = item.key || (item.type === 'catalog' ? catalogKey(item.id, item.size, item.mat) : `x:${Date.now()}`);
  const existing = items.find((i) => i.key === key);
  if (existing) existing.qty = clampQty((existing.qty || 1) + (item.qty || 1));
  else items.push({ ...item, key, qty: clampQty(item.qty) });
  return key;
}

/** Add an item; a catalog poster already in the cart in the same size gains quantity. */
export function add(item) {
  const items = read();
  const key = put(items, item);
  write(items, { added: key });
  return key;
}

/** Add several at once (one change, so the cart is drawn once). False when the browser had no room to keep them. */
export function addAll(list) {
  const items = read();
  const keys = list.map((item) => put(items, item));
  write(items, { added: keys[keys.length - 1] });
  const kept = new Set(read().map((i) => i.key));
  return keys.every((k) => kept.has(k));
}

/** Replace a line in place (a photo gift edited again); added when it is gone. Same key, same place. */
export function replace(item) {
  const items = read();
  const i = items.findIndex((x) => x.key === item.key);
  if (i < 0) return add(item);
  items[i] = { ...item, qty: clampQty(items[i].qty) };
  write(items, { added: item.key });
  return item.key;
}

export function setQty(key, qty) {
  const items = read();
  if (qty <= 0) return remove(key);
  const it = items.find((i) => i.key === key);
  if (!it) return;
  it.qty = clampQty(qty);
  write(items);
}

/** Change a poster's size. Returns the line's (possibly new) key. */
export function setSize(key, size) {
  const items = read();
  const it = items.find((i) => i.key === key);
  if (!it || it.type === 'iris' || it.size === size) return key;
  if (it.type !== 'catalog') {
    it.size = size;
    write(items);
    return key;
  }
  const newKey = catalogKey(it.id, size, it.mat);
  const twin = items.find((i) => i.key === newKey);
  if (twin) {
    twin.qty = clampQty(twin.qty + it.qty);
    items.splice(items.indexOf(it), 1);
  } else {
    it.size = size;
    it.key = newKey;
  }
  write(items);
  return newKey;
}

export function remove(key) {
  write(read().filter((i) => i.key !== key), { removed: key });
}

export function clear() {
  write([]);
}

/** Puts the cart back as it was ("Undo", just after adding). */
export function restore(items) {
  write(items, { restored: true });
}

// Keep tabs in sync (in the browser; the tests import this file in Node).
if (typeof addEventListener === 'function') {
  addEventListener('storage', (e) => {
    if (e.key === KEY) document.dispatchEvent(new CustomEvent('cart:change', { detail: { items: read() } }));
  });
}
