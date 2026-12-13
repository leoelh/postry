/**
 * Postry: web app behind the site (bound to the Postry Google Sheet).
 *
 *   GET  ?action=catalog  -> { ok, settings, products }        (cached 60 s)
 *   POST {action:'order', token, lang, customer, items, files, clientTotal, source}
 *                         -> { ok, id, total, uploadKey? }
 *   POST {action:'upload', id, key, name, data(base64)}  -> { ok }
 *   POST {action:'admin', op, idToken, ...}  -> the /admin area (see ADMIN below).
 *        Every op needs a valid Google ID token from an Active member of the Team tab.
 *        New orders and admin changes are pushed to open admin pages through
 *        Pusher Channels when it is set up (see "live updates" below).
 *
 * Requests arrive as text/plain JSON (no CORS preflight). Errors come back as
 * { ok:false, error:'<code>' }.
 *
 * The total is always recomputed here from the Settings tab: the site's
 * total (clientTotal) is only compared, never trusted.
 *
 * Setup: see apps-script/DEPLOY.md. Run setup() once from the editor.
 */

const ORDERS = 'Orders';
const PRODUCTS = 'Products';
const SETTINGS = 'Settings';
const ROOT_FOLDER = 'Postry orders';
const TZ = 'Africa/Casablanca';
// In pipeline order. Changing this list: run setupAdmin() again (it updates the Status dropdown).
const STATUSES = ['New', 'No answer', 'Awaiting advance', 'Confirmed', 'Printing', 'Shipped', 'Delivered', 'Returned', 'Cancelled'];
const DEFAULT_COURIER = 'Ameex';

const MAX_QTY = 20;        // per cart line (same as the site)
const MAX_LINES = 40;
const MAX_EYES = 6;        // Iris Family: up to 6 people
const MAX_UPLOAD_B64 = 28 * 1024 * 1024; // ~20 MB image
const TOKEN_TTL = 6 * 3600; // seconds (CacheService maximum)

// ---------------------------------------------------------------- routing

function doGet(e) {
  const action = (e && e.parameter && e.parameter.action) || '';
  try {
    if (action === 'catalog') return json_(catalog_());
    return json_({ ok: true, service: 'postry' });
  } catch (err) {
    console.error(err);
    return json_({ ok: false, error: 'server' });
  }
}

function doPost(e) {
  let body;
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ ok: false, error: 'bad-json' });
  }
  try {
    if (body.action === 'order') return json_(order_(body));
    if (body.action === 'upload') return json_(upload_(body));
    if (body.action === 'admin') return json_(admin_(body));
    return json_({ ok: false, error: 'unknown-action' });
  } catch (err) {
    console.error(err && err.stack ? err.stack : err);
    return json_({ ok: false, error: err && err.code ? err.code : 'server' });
  }
}

const json_ = (obj) => ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);

function fail_(code) {
  const err = new Error(code);
  err.code = code;
  throw err;
}

// ---------------------------------------------------------------- sheet data

/** Settings tab -> { key: value }. Numbers stay as the sheet gives them. */
function readSettings_() {
  const rows = SpreadsheetApp.getActive().getSheetByName(SETTINGS).getDataRange().getValues();
  const out = {};
  rows.slice(1).forEach((r) => {
    const k = String(r[0] || '').trim();
    if (!k) return;
    const v = r[1];
    out[k] = typeof v === 'string' ? v.trim() : v;
  });
  return out;
}

/** Products tab, found by header name so columns can be moved. */
function readProducts_() {
  const rows = SpreadsheetApp.getActive().getSheetByName(PRODUCTS).getDataRange().getValues();
  const head = rows[0].map((h) => String(h).trim().toLowerCase());
  const col = (start) => head.findIndex((h) => h.indexOf(start) === 0);
  const c = {
    active: col('active'), id: col('id'), en: col('name en'), fr: col('name fr'), ar: col('name ar'),
    category: col('category'), image: col('image'), position: col('position'), featured: col('featured'),
    orientation: col('orientation'),
  };
  const get = (r, k) => (c[k] >= 0 ? r[c[k]] : '');
  return rows.slice(1)
    .filter((r) => String(get(r, 'id')).trim())
    .map((r) => {
      const en = String(get(r, 'en')).trim();
      const fr = String(get(r, 'fr')).trim() || en;
      const ar = String(get(r, 'ar')).trim() || fr;
      return {
        active: yes(get(r, 'active')),
        id: String(get(r, 'id')).trim(),
        name: { en: en || fr, fr, ar },
        category: String(get(r, 'category')).trim(),
        imageLink: String(get(r, 'image')).trim(),
        position: Number(get(r, 'position')) || 999,
        featured: yes(get(r, 'featured')),
        orient: toOrient_(get(r, 'orientation')), // Vertical (default) or Horizontal
      };
    });
}

function catalog_() {
  const cache = CacheService.getScriptCache();
  const hit = catalogFromCache_(cache);
  if (hit) return hit;
  const settings = readSettings_();
  const all = readProducts_()
    .filter((p) => p.active)
    .sort((a, b) => a.position - b.position)
    .map((p) => ({ id: p.id, name: p.name, category: p.category, image: imageUrl_(p.imageLink), position: p.position, featured: p.featured, orientation: p.orient === 'landscape' ? 'Horizontal' : 'Vertical', file: driveId_(p.imageLink) || p.imageLink }));
  // The same Drive file on two rows (whatever the link looks like) is shown
  // once: the row with a category (the one filled in by hand), else the first
  // by position.
  const best = {};
  all.forEach((p) => {
    if (!p.file) return;
    const cur = best[p.file];
    if (!cur || (!cur.category && p.category)) best[p.file] = p;
  });
  const products = all.filter((p) => !p.file || best[p.file] === p).map((p) => {
    const out = Object.assign({}, p);
    delete out.file; // internal only
    return out;
  });
  const out = { ok: true, settings: publicSettings_(settings), products };
  catalogToCache_(cache, out, 60);
  return out;
}

// ---------------------------------------------------------------- catalog cache
// A cache value holds at most 100 KB, which the catalog passes at about 330
// posters (~300 bytes each). So it is saved in pieces: 'catalog' holds a stamp
// and the number of pieces, 'catalog:<stamp>:<n>' the pieces. Removing
// 'catalog' (the import and setup functions do) drops the whole entry. The
// cache only saves time: if it fails, the posters are still sent.

const CATALOG_KEY = 'catalog';
const CACHE_PIECE = 30000; // characters: at most 90 KB in UTF-8 (3 bytes a character, worst case)

function catalogFromCache_(cache) {
  try {
    const head = JSON.parse(cache.get(CATALOG_KEY) || 'null');
    if (!head || !head.stamp || !(head.n > 0)) return null; // empty, or the old one-key format
    const keys = [];
    for (let i = 0; i < head.n; i++) keys.push(CATALOG_KEY + ':' + head.stamp + ':' + i);
    const got = cache.getAll(keys);
    const parts = keys.map((k) => got[k]);
    if (parts.some((p) => typeof p !== 'string')) return null; // a piece was evicted
    return JSON.parse(parts.join(''));
  } catch (err) {
    console.warn('Catalog cache unreadable: ' + err);
    return null;
  }
}

function catalogToCache_(cache, out, seconds) {
  try {
    const text = JSON.stringify(out);
    const pieces = [];
    for (let i = 0; i < text.length;) {
      let end = Math.min(text.length, i + CACHE_PIECE);
      const code = text.charCodeAt(end - 1);
      if (end < text.length && code >= 0xd800 && code <= 0xdbff) end -= 1; // never split an emoji in two
      pieces.push(text.slice(i, end));
      i = end;
    }
    const stamp = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const values = {};
    pieces.forEach((p, i) => (values[CATALOG_KEY + ':' + stamp + ':' + i] = p));
    // Pieces first, then the key that points to them: a reader never finds a
    // pointer without its pieces. Pieces live a little longer than the pointer.
    cache.putAll(values, seconds + 30);
    cache.put(CATALOG_KEY, JSON.stringify({ stamp, n: pieces.length }), seconds);
  } catch (err) {
    console.warn('Catalog not cached (' + err + '): sent without the cache.');
  }
}

/** Only what the site needs (never anything added later for internal use). */
function publicSettings_(s) {
  const keys = [
    'a4_price_1', 'a4_price_2', 'a4_price_3plus', 'a3_price_1', 'a3_price_2', 'a3_price_3plus',
    'delivery_fee', 'free_delivery_from', 'discount_from', 'discount_percent', 'whatsapp', 'instagram',
    'max_uploads', 'store_open', 'iris_price_1', 'iris_price_2', 'iris_price_3', 'iris_price_4plus',
    'iris_extra_eye', 'iris_free_delivery', 'advance_amount', 'a4_frame_cm', 'a3_frame_cm',
  ];
  const out = {};
  keys.forEach((k) => {
    if (s[k] === undefined || s[k] === '') return;
    out[k] = k === 'whatsapp' ? String(s[k]).replace(/\D/g, '') : s[k];
  });
  return out;
}

// ---------------------------------------------------------------- frames
// Same rules as src/lib/frames.js: Settings a4_frame_cm / a3_frame_cm hold the
// outside size of each frame, short side first; a horizontal frame swaps them.

const FRAME_CM = { a4: '23 × 30', a3: '30 × 40' };

/** 'Horizontal', 'paysage', 'landscape', 'أفقي' -> 'landscape'; anything else (or empty) -> 'portrait'. */
function toOrient_(v) {
  return /^\s*(h|land|pay|أفق)/i.test(String(v === undefined || v === null ? '' : v)) ? 'landscape' : 'portrait';
}

/** "23 × 30" (vertical A4) or "30 × 23" (horizontal A4). */
function frameCm_(size, orient, s) {
  const key = size === 'a3' ? 'a3' : 'a4';
  const raw = String((s && s[key + '_frame_cm']) || '').trim() || FRAME_CM[key];
  const nums = raw.match(/\d+(?:[.,]\d+)?/g) || [];
  if (nums.length < 2) return raw;
  const n = (x) => Number(x.replace(',', '.'));
  const pair = n(nums[0]) <= n(nums[1]) ? [nums[0], nums[1]] : [nums[1], nums[0]];
  return orient === 'landscape' ? pair[1] + ' × ' + pair[0] : pair[0] + ' × ' + pair[1];
}

const ORIENT_WORD = { portrait: 'vertical', landscape: 'horizontal' };

/** Drive share link -> direct image URL; the file is made viewable by link once. */
function imageUrl_(link) {
  if (!link) return '';
  const id = driveId_(link);
  if (!id) return /^https:\/\//.test(link) ? link : '';
  if (!sharedIds_().has(id)) {
    try {
      DriveApp.getFileById(id).setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
      markShared_(id);
    } catch (err) {
      console.warn('Could not share image ' + id + ': ' + err);
    }
  }
  return 'https://lh3.googleusercontent.com/d/' + id + '=w1600';
}

// Images already shared by link: a few "sharedImages:N" script properties of
// space-separated ids (a property holds 9 KB), not one property per image.
// Past 50 properties the editor's Script Properties page turns read-only.
const SHARED_PREFIX = 'sharedImages:';
const SHARED_CHUNK = 8000;
let SHARED_IDS = null; // per execution

function sharedIds_() {
  if (SHARED_IDS) return SHARED_IDS;
  const all = PropertiesService.getScriptProperties().getProperties();
  const set = new Set();
  Object.keys(all).forEach((k) => {
    if (k.indexOf(SHARED_PREFIX) === 0) String(all[k]).split(' ').forEach((id) => id && set.add(id));
    else if (k.indexOf('shared:') === 0) set.add(k.slice(7)); // older one-per-image keys (tidyProperties_ packs them)
  });
  SHARED_IDS = set;
  return set;
}

function sharedKeys_(all) {
  return Object.keys(all).filter((k) => k.indexOf(SHARED_PREFIX) === 0)
    .sort((a, b) => Number(a.slice(SHARED_PREFIX.length)) - Number(b.slice(SHARED_PREFIX.length)));
}

function markShared_(id) {
  const set = sharedIds_();
  if (set.has(id)) return;
  set.add(id);
  const props = PropertiesService.getScriptProperties();
  const keys = sharedKeys_(props.getProperties());
  const last = keys.length ? keys[keys.length - 1] : '';
  const value = last ? String(props.getProperty(last) || '') : '';
  if (last && value.length + id.length + 1 <= SHARED_CHUNK) props.setProperty(last, value ? value + ' ' + id : id);
  else props.setProperty(SHARED_PREFIX + keys.length, id);
}

/** Packs the older "shared:<id>" properties into a few sharedImages:N ones. Returns how many it removed. */
function tidyProperties_() {
  const props = PropertiesService.getScriptProperties();
  const all = props.getProperties();
  const old = Object.keys(all).filter((k) => k.indexOf('shared:') === 0);
  if (!old.length) return 0;
  SHARED_IDS = null;
  const ids = Array.from(sharedIds_());
  const chunks = [];
  let cur = '';
  ids.forEach((id) => {
    if (cur && cur.length + id.length + 1 > SHARED_CHUNK) { chunks.push(cur); cur = ''; }
    cur = cur ? cur + ' ' + id : id;
  });
  if (cur) chunks.push(cur);
  const write = {};
  chunks.forEach((c, i) => (write[SHARED_PREFIX + i] = c));
  props.setProperties(write); // new ones first, then the old keys go
  sharedKeys_(all).forEach((k) => { if (!(k in write)) props.deleteProperty(k); });
  old.forEach((k) => props.deleteProperty(k));
  return old.length;
}

// ---------------------------------------------------------------- order

function order_(body) {
  const settings = readSettings_();
  if (settings.store_open !== undefined && settings.store_open !== '' && !yes(settings.store_open)) fail_('closed');

  const token = String(body.token || '').replace(/[^\w-]/g, '').slice(0, 64);
  const cache = CacheService.getScriptCache();
  if (token) {
    const seen = cache.get('tok:' + token);
    if (seen) return JSON.parse(seen); // double submit or retry: same answer, no second row
  }

  const customer = cleanCustomer_(body.customer || {});
  const items = cleanItems_(body.items, settings);
  const priced = priceCart(items, settings);
  const lang = ['fr', 'en', 'ar'].indexOf(body.lang) >= 0 ? body.lang : 'fr';
  const needsFiles = items.some((i) => i.type === 'design' || i.type === 'iris');

  let res;
  let alert = null;
  let live = null;
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    if (token) {
      const seen = cache.get('tok:' + token);
      if (seen) return JSON.parse(seen);
    }
    const sheet = SpreadsheetApp.getActive().getSheetByName(ORDERS);
    const id = newOrderId_(sheet);

    let folderUrl = '';
    if (needsFiles) {
      const folder = orderFolder_(id, customer.name);
      folder.createFile(Utilities.newBlob(JSON.stringify({ id, customer, items, lang }, null, 2), 'application/json', '00-order-details.json'));
      folderUrl = folder.getUrl();
      cache.put('folder:' + id, folder.getId(), TOKEN_TTL);
    }

    const notes = [
      customer.note,
      'Language: ' + { fr: 'French', en: 'English', ar: 'Arabic' }[lang],
      Number(body.clientTotal) !== priced.total && body.clientTotal !== undefined
        ? 'Check: the site showed ' + Number(body.clientTotal) + ' MAD' : '',
    ].filter(Boolean).join('\n');

    const createdAt = new Date();
    const row = [
      id,
      createdAt,
      safe_(customer.name),
      customer.phone,
      safe_(customer.city),
      safe_(customer.address),
      itemsText_(priced, settings),
      priced.posterCount + priced.irisCount,
      priced.total,
      'New',
      safe_(notes),
      folderUrl,
      safe_(sourceText_(body.source)),
    ];
    // Admin columns (after Source), once setupAdmin() has added them.
    const cols = orderCols_(sheet);
    const extra = [['lang', lang], ['courier', DEFAULT_COURIER], ['itemsData', JSON.stringify(itemsData_(priced, settings))], ['advPaid', false]];
    if (cols.flags >= 0) {
      const dups = findDuplicates_(
        { id, time: Date.now(), row: Infinity, phone: dupPhone_(customer.phone), name: normName_(customer.name), city: normName_(customer.city), ignore: [], merged: false },
        dupEntries_(sheet.getDataRange().getValues().slice(1), cols));
      if (dups.length) extra.push(['flags', flagsText_({ possible: dups, notDup: [], merged: '' })]);
    }
    const base = row.length; // the 13 original columns; admin ones come after
    extra.forEach(([k, v]) => {
      if (cols[k] < base) return;
      while (row.length < cols[k]) row.push('');
      row[cols[k]] = v;
    });
    const r = sheet.getLastRow() + 1;
    sheet.getRange(r, 4).setNumberFormat('@'); // phone stays text: 06… keeps its 0
    sheet.getRange(r, 1, 1, row.length).setValues([row]);
    if (cols.advPaid >= 0) sheet.getRange(r, cols.advPaid + 1).setDataValidation(SpreadsheetApp.newDataValidation().requireCheckbox().build());
    SpreadsheetApp.flush();

    res = { ok: true, id, total: priced.total };
    if (needsFiles) res.uploadKey = uploadKey_(id);
    if (token) cache.put('tok:' + token, JSON.stringify(res), TOKEN_TTL);
    alert = { id, customer, total: priced.total, items: itemsText_(priced, settings), folderUrl, lang, source: sourceText_(body.source), photos: needsFiles };
    live = { id, createdAt: createdAt.toISOString() }; // nothing else: no name, phone, address or total
  } finally {
    lock.releaseLock();
  }
  // After the lock and the row: neither can hold up or break the order.
  if (live) pusherPublish_('order.created', live);
  notify_(alert);
  return res;
}

function cleanCustomer_(c) {
  const phone = normalizePhone_(c.phone);
  const out = {
    name: text_(c.name, 80),
    phone,
    city: text_(c.city, 60),
    address: text_(c.address, 300),
    note: text_(c.note, 500),
  };
  if (out.name.length < 2 || !phone || !out.city || out.address.length < 3) fail_('invalid');
  return out;
}

/** Keep only what the price depends on and what the workshop needs, within limits. */
function cleanItems_(raw, settings) {
  if (!Array.isArray(raw) || raw.length === 0) fail_('empty');
  if (raw.length > MAX_LINES) fail_('invalid');
  const qty = (q) => Math.min(MAX_QTY, Math.max(1, Math.floor(Number(q) || 1)));
  const size = (s) => (s === 'a3' ? 'a3' : 'a4');
  const products = {};
  readProducts_().forEach((p) => (products[p.id] = p));

  const items = raw.map((it) => {
    if (!it || typeof it !== 'object') fail_('invalid');
    if (it.type === 'catalog') {
      const p = products[String(it.id)];
      if (!p || !p.active) fail_('unavailable'); // deleted or switched off in the sheet
      return { type: 'catalog', id: p.id, name: p.name.en || p.name.fr, size: size(it.size), qty: qty(it.qty), image: p.imageLink, orient: p.orient || 'portrait', mat: it.mat === true };
    }
    if (it.type === 'design') {
      return {
        type: 'design', size: size(it.size), qty: qty(it.qty),
        fit: it.fit === 'contain' ? 'contain' : 'cover',
        orient: it.orient === 'landscape' ? 'landscape' : 'portrait',
        mat: it.mat === true,
        fileName: text_(it.fileName, 80),
        width: Number(it.width) || 0, height: Number(it.height) || 0,
      };
    }
    if (it.type === 'iris') {
      const eyes = Math.min(MAX_EYES, Math.max(1, Math.floor(Number(it.eyes) || 1)));
      return {
        type: 'iris', qty: qty(it.qty), eyes,
        format: ['solo', 'duo', 'family'].indexOf(it.format) >= 0 ? it.format : eyes === 1 ? 'solo' : eyes === 2 ? 'duo' : 'family',
        bg: it.bg === 'white' ? 'white' : 'black',
        layout: it.layout === 'side' ? 'side' : 'merge',
        names: text_(it.names, 40),
        date: text_(it.date, 20),
        eyesDetail: (Array.isArray(it.eyesDetail) ? it.eyesDetail : []).slice(0, MAX_EYES).map((f) => ({
          label: text_(f && f.label, 40),
          width: Number(f && f.width) || 0,
          height: Number(f && f.height) || 0,
          crop: f && f.crop ? { x: Number(f.crop.x) || 0, y: Number(f.crop.y) || 0, z: Number(f.crop.z) || 1 } : null,
        })),
      };
    }
    return fail_('invalid');
  });

  const designs = items.filter((i) => i.type === 'design').length;
  const maxUploads = Number(settings.max_uploads) || 6;
  if (designs > maxUploads) fail_('too-many-designs');
  return items;
}

const IRIS_NAMES = { solo: 'Iris Solo', duo: 'Iris Duo', family: 'Iris Family' };

/**
 * "Majorelle · A3 · 30 × 40 cm · vertical", "Custom design · A4 · 30 × 23 cm · horizontal", "Iris Duo · 2 eyes · …".
 * A poster the customer wants with a white margin inside the frame ends with " · white margin".
 */
function lineLabel_(l, s) {
  const frame = () => l.size.toUpperCase() + ' · ' + frameCm_(l.size, l.orient, s) + ' cm · ' + (ORIENT_WORD[l.orient] || 'vertical') + (l.mat ? ' · white margin' : '');
  if (l.type === 'catalog') return l.name + ' · ' + frame();
  if (l.type === 'design') return 'Custom design · ' + frame() + (l.fit === 'contain' ? ' · whole image' : '');
  const text = [l.names, l.date].filter(Boolean).join(' · ');
  return IRIS_NAMES[l.format] + ' · ' + l.eyes + (l.eyes > 1 ? ' eyes' : ' eye') + ' · ' + l.bg + ' background' +
    (l.eyes > 1 ? ' · ' + (l.layout === 'merge' ? 'merged' : 'side by side') : '') + (text ? ' · "' + text + '"' : '');
}

/** One readable line per cart line, then discount and delivery. */
function itemsText_(p, s) {
  return linesText_(p.lines.map((l) => ({ qty: l.qty, label: lineLabel_(l, s), total: l.total })), p);
}

function linesText_(lines, p) {
  const out = lines.map((l) => l.qty + ' × ' + l.label + ' = ' + l.total + ' MAD');
  if (p.discount) out.push('Discount: -' + p.discount + ' MAD');
  out.push('Delivery: ' + (p.delivery ? p.delivery + ' MAD' : 'free'));
  return out.join('\n');
}

/**
 * "Items data" column: one entry per cart line, for the print queue and
 * downloads. pos = the line's number in its order (uploads are saved in the
 * order's Drive folder as "NN-…"); image = the product's Drive link.
 */
function itemsData_(priced, s) {
  return priced.lines.map((l, i) => {
    const d = {
      pos: i + 1, type: l.type,
      name: l.type === 'catalog' ? l.name : l.type === 'design' ? 'Custom design' : IRIS_NAMES[l.format],
      size: l.type === 'iris' ? 'A5' : l.size.toUpperCase(),
      qty: l.qty, unit: l.unit, total: l.total, label: lineLabel_(l, s),
    };
    // Posters: how the print hangs and the frame's outside size, for the print queue.
    if (l.type !== 'iris') { d.orient = ORIENT_WORD[l.orient] || 'vertical'; d.cm = frameCm_(l.size, l.orient, s); if (l.mat) d.mat = true; }
    if (l.type === 'catalog') { d.id = l.id; if (l.image) d.image = l.image; }
    if (l.type === 'iris') { d.eyes = l.eyes; d.format = l.format; }
    return d;
  });
}

function sourceText_(s) {
  if (!s || typeof s !== 'object') return 'direct';
  const label = text_(s.label, 120) || 'direct';
  const extra = ['utm_content', 'utm_term'].filter((k) => s[k]).map((k) => k.replace('utm_', '') + ': ' + text_(s[k], 80));
  if (s.landing) extra.push('landing: ' + text_(s.landing, 80));
  return [label].concat(extra).join(' | ');
}

// ---------------------------------------------------------------- new-order alerts
// Email to the sheet owner (or the NOTIFY_EMAIL script property) and, once
// TELEGRAM_TOKEN is set in Project Settings ▸ Script properties, a Telegram
// message. An alert that fails is logged and never blocks the order.

const LANG_NAMES = { fr: 'French', en: 'English', ar: 'Arabic' };

function notify_(o) {
  if (!o) return;
  const props = PropertiesService.getScriptProperties();
  const sheetUrl = SpreadsheetApp.getActive().getUrl();
  const wa = 'https://wa.me/212' + o.customer.phone.slice(1);
  const lines = [
    o.customer.name + ' · ' + o.customer.phone,
    o.customer.city + ' · ' + o.customer.address,
    '',
    o.items,
    '',
    o.customer.note ? 'Note: ' + o.customer.note : '',
    'Language: ' + LANG_NAMES[o.lang] + ' · Source: ' + o.source,
  ].filter((l, i, a) => l !== '' || a[i - 1] !== '');

  try {
    const to = props.getProperty('NOTIFY_EMAIL') || Session.getEffectiveUser().getEmail();
    if (to) {
      const esc = escHtml_;
      const html =
        '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1d1b18">' +
        '<p style="font-size:20px;margin:0 0 4px"><b>' + esc(o.id) + '</b> · <b style="color:#163d33">' + o.total + ' MAD</b></p>' +
        '<p style="margin:0 0 16px;color:#6a645b">Cash on delivery</p>' +
        '<p style="margin:0 0 16px">' + lines.map(esc).join('<br>') + '</p>' +
        '<p style="margin:0">' +
        link_(wa, 'WhatsApp the customer') + ' &nbsp; ' +
        (o.folderUrl ? link_(o.folderUrl, 'Photos (Drive)') + ' &nbsp; ' : '') +
        link_(sheetUrl, 'Open the sheet') + '</p>' +
        (o.photos ? '<p style="color:#6a645b;font-size:13px">Photos may take a minute to finish uploading.</p>' : '') +
        '</div>';
      MailApp.sendEmail({
        to,
        subject: 'New order ' + o.id + ' · ' + o.total + ' MAD · ' + o.customer.name,
        body: [o.id + ' · ' + o.total + ' MAD'].concat(lines, ['', 'WhatsApp: ' + wa, o.folderUrl ? 'Photos: ' + o.folderUrl : '', 'Sheet: ' + sheetUrl]).join('\n'),
        htmlBody: html,
        name: 'Postry orders',
      });
    }
  } catch (err) {
    console.error('Email alert failed: ' + err);
  }

  try {
    const token = props.getProperty('TELEGRAM_TOKEN');
    const chat = token && telegramChat_(token);
    if (chat) {
      const esc = escHtml_;
      const text =
        '🛍 <b>' + esc(o.id) + '</b> · <b>' + o.total + ' MAD</b>\n' +
        lines.map(esc).join('\n') + '\n\n' +
        '<a href="' + esc(wa) + '">WhatsApp the customer</a>' +
        (o.folderUrl ? ' · <a href="' + esc(o.folderUrl) + '">Photos</a>' : '') +
        ' · <a href="' + esc(sheetUrl) + '">Sheet</a>';
      telegram_(token, 'sendMessage', { chat_id: chat, text: text.slice(0, 4000), parse_mode: 'HTML', disable_web_page_preview: true });
    }
  } catch (err) {
    console.error('Telegram alert failed: ' + err);
  }
}

const escHtml_ = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const link_ = (href, label) =>
  '<a href="' + escHtml_(href) + '" style="display:inline-block;padding:8px 14px;border-radius:999px;background:#163d33;color:#fff;text-decoration:none;font-weight:bold;margin:4px 0">' + label + '</a>';

function telegram_(token, method, payload) {
  const res = UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/' + method, {
    method: 'post', contentType: 'application/json', payload: JSON.stringify(payload || {}), muteHttpExceptions: true,
  });
  const data = JSON.parse(res.getContentText() || '{}');
  if (!data.ok) throw new Error(method + ': ' + (data.description || res.getResponseCode()));
  return data.result;
}

/** The chat to write to: saved, or found from the last message sent to the bot. */
function telegramChat_(token) {
  const props = PropertiesService.getScriptProperties();
  const saved = props.getProperty('TELEGRAM_CHAT_ID');
  if (saved) return saved;
  const updates = telegram_(token, 'getUpdates', {});
  const msg = updates.map((u) => u.message || u.my_chat_member).filter(Boolean).pop();
  if (!msg || !msg.chat) return '';
  props.setProperty('TELEGRAM_CHAT_ID', String(msg.chat.id));
  return String(msg.chat.id);
}

// ---------------------------------------------------------------- products from a Drive folder
// Drop a photo in Drive "Postry products/<Category>/" named with the French
// title (e.g. "Nuit au Sahara.jpg"). Every 10 minutes importProducts() adds the
// row: id, names (FR + automatic EN/AR translation), category, image link,
// next position, Active unticked (owner's choice, 2026-12-08: each poster is
// approved by ticking Active). Photos already in the Products tab (matched by
// Drive file id, whatever the link) are skipped, so renaming or moving the
// file later changes nothing.

const PRODUCTS_FOLDER = 'Postry products';
const CATEGORIES = ['Humour', 'Motivation', 'Ville'];

function productsFolder_() {
  const props = PropertiesService.getScriptProperties();
  const saved = props.getProperty('productsFolderId');
  if (saved) {
    try { return DriveApp.getFolderById(saved); } catch (err) { /* deleted: make a new one */ }
  }
  const found = DriveApp.getFoldersByName(PRODUCTS_FOLDER);
  const folder = found.hasNext() ? found.next() : DriveApp.createFolder(PRODUCTS_FOLDER);
  props.setProperty('productsFolderId', folder.getId());
  return folder;
}

/** Run by the 10-minute trigger (or by hand). Returns the names it added. */
function importProducts() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return [];
  try {
    const sheet = SpreadsheetApp.getActive().getSheetByName(PRODUCTS);
    const rows = sheet.getDataRange().getValues();
    const head = rows[0].map((h) => String(h).trim().toLowerCase());
    const col = (start) => head.findIndex((h) => h.indexOf(start) === 0);
    const c = { id: col('id'), image: col('image'), position: col('position') };
    // Files already in the sheet, by Drive file id (any link style).
    const known = new Set(rows.slice(1).map((r) => driveId_(r[c.image])).filter(Boolean));
    const ids = new Set(rows.slice(1).map((r) => String(r[c.id]).trim()));
    let position = rows.slice(1).reduce((m, r) => Math.max(m, Number(r[c.position]) || 0), 0);

    const root = productsFolder_();
    const sources = [{ folder: root, category: '' }];
    const subs = root.getFolders();
    while (subs.hasNext()) {
      const f = subs.next();
      sources.push({ folder: f, category: f.getName().trim() });
    }

    const added = [];
    sources.forEach((src) => {
      const files = src.folder.getFiles();
      while (files.hasNext()) {
        const file = files.next();
        if (!/^image\//.test(file.getMimeType())) continue;
        if (known.has(file.getId())) continue;

        const fr = titleFromFile_(file.getName());
        if (!fr) continue;
        const id = uniqueId_(slugify_(fr), ids);
        ids.add(id);
        known.add(file.getId());
        const en = translate_(fr, 'en');
        const ar = translate_(fr, 'ar');
        try {
          file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
          markShared_(file.getId());
        } catch (err) {
          console.warn('Could not share ' + file.getName() + ': ' + err);
        }
        position += 1;
        const row = head.map((h) => {
          if (h.indexOf('active') === 0) return false; // unticked: the owner approves each poster first
          if (h.indexOf('id') === 0) return id;
          if (h.indexOf('name en') === 0) return safe_(en);
          if (h.indexOf('name fr') === 0) return safe_(fr);
          if (h.indexOf('name ar') === 0) return safe_(ar);
          if (h.indexOf('category') === 0) return safe_(src.category);
          if (h.indexOf('image') === 0) return file.getUrl();
          if (h.indexOf('position') === 0) return position;
          return '';
        });
        sheet.appendRow(row);
        added.push(fr + (src.category ? ' (' + src.category + ')' : ''));
      }
    });

    if (added.length) {
      CacheService.getScriptCache().remove('catalog');
      notifyProducts_(added);
    }
    return added;
  } finally {
    lock.releaseLock();
  }
}

/** "nuit_au-sahara (1).JPG" -> "Nuit au sahara" */
function titleFromFile_(name) {
  const t = String(name)
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/\s*\(\d+\)\s*$/, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : '';
}

function slugify_(s) {
  return String(s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'poster';
}

function uniqueId_(base, ids) {
  if (!ids.has(base)) return base;
  let n = 2;
  while (ids.has(base + '-' + n)) n++;
  return base + '-' + n;
}

function translate_(text, to) {
  try {
    return LanguageApp.translate(text, 'fr', to) || text;
  } catch (err) {
    console.warn('Translation failed: ' + err);
    return text;
  }
}

function notifyProducts_(added) {
  const msg = 'New poster' + (added.length > 1 ? 's' : '') + ' waiting for your approval:\n' + added.map((a) => '• ' + a).join('\n');
  try {
    const token = PropertiesService.getScriptProperties().getProperty('TELEGRAM_TOKEN');
    const chat = token && telegramChat_(token);
    if (chat) telegram_(token, 'sendMessage', { chat_id: chat, text: msg + '\n\nCheck the names and category in the Products tab, then tick Active to put each one on the site.' });
  } catch (err) {
    console.error('Telegram product alert failed: ' + err);
  }
}

// ---------------------------------------------------------------- ids, folders, keys

const ID_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L

function newOrderId_(sheet) {
  const day = Utilities.formatDate(new Date(), TZ, 'yyMMdd');
  for (let tries = 0; tries < 10; tries++) {
    let tail = '';
    for (let i = 0; i < 4; i++) tail += ID_CHARS.charAt(Math.floor(Math.random() * ID_CHARS.length));
    const id = 'PST-' + day + '-' + tail;
    const taken = sheet.getRange('A:A').createTextFinder(id).matchEntireCell(true).findNext();
    if (!taken) return id;
  }
  fail_('server');
}

function rootFolder_() {
  const props = PropertiesService.getScriptProperties();
  const saved = props.getProperty('rootFolderId');
  if (saved) {
    try { return DriveApp.getFolderById(saved); } catch (err) { /* deleted: make a new one */ }
  }
  const found = DriveApp.getFoldersByName(ROOT_FOLDER);
  const folder = found.hasNext() ? found.next() : DriveApp.createFolder(ROOT_FOLDER);
  props.setProperty('rootFolderId', folder.getId());
  return folder;
}

function orderFolder_(id, name) {
  const clean = String(name).replace(/[\\/:*?"<>|#%]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  return rootFolder_().createFolder(id + ' - ' + clean);
}

/** Upload key = HMAC(order id): nothing to store, and it can't be guessed. */
function uploadKey_(id) {
  const props = PropertiesService.getScriptProperties();
  let secret = props.getProperty('uploadSecret');
  if (!secret) {
    secret = Utilities.getUuid() + Utilities.getUuid();
    props.setProperty('uploadSecret', secret);
  }
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(id, secret)).replace(/=+$/, '').slice(0, 32);
}

// ---------------------------------------------------------------- upload

function upload_(body) {
  const id = String(body.id || '');
  if (!/^PST-\d{6}-[A-Z0-9]{4}$/.test(id)) fail_('bad-key');
  if (String(body.key || '') !== uploadKey_(id)) fail_('bad-key');
  const data = String(body.data || '');
  if (!data) fail_('empty');
  if (data.length > MAX_UPLOAD_B64) fail_('too-large');

  const name = String(body.name || 'image.jpg')
    .replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^[-.]+/, '').slice(0, 90) || 'image.jpg';
  const folder = folderFor_(id);
  if (folder.getFilesByName(name).hasNext()) return { ok: true, duplicate: true }; // a retry

  const mime = /^image\/(jpeg|png|webp)$/.test(body.mime) ? body.mime : 'image/jpeg';
  folder.createFile(Utilities.newBlob(Utilities.base64Decode(data), mime, name));
  return { ok: true };
}

function folderFor_(id) {
  const cache = CacheService.getScriptCache();
  const cached = cache.get('folder:' + id);
  if (cached) {
    try { return DriveApp.getFolderById(cached); } catch (err) { /* fall through */ }
  }
  const it = rootFolder_().searchFolders('title contains "' + id + '"');
  if (!it.hasNext()) fail_('no-order');
  const folder = it.next();
  cache.put('folder:' + id, folder.getId(), TOKEN_TTL);
  return folder;
}

// ---------------------------------------------------------------- text helpers

/** Trim, one line, capped. */
function text_(v, max) {
  return String(v === undefined || v === null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max);
}

/** A cell starting with = + - @ would run as a formula: prefix it with '. */
function safe_(v) {
  const s = String(v === undefined || v === null ? '' : v);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

/** Same rule as the site: "+212 6 12…" / "06…" (Arabic digits too) -> "0612345678". */
function normalizePhone_(raw) {
  const s = String(raw === undefined || raw === null ? '' : raw)
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
    .replace(/[\s.\-()/]/g, '');
  if (!/^(\+?212|0)[5-7]\d{8}$/.test(s)) return '';
  return '0' + s.replace(/^(\+?212|0)/, '');
}

// ---------------------------------------------------------------- ADMIN (/admin)
// Request: { action:'admin', op, idToken, ... }. Before any op runs:
//   1. the Google ID token is checked with Google (signature and expiry), and
//      must be issued for our OAuth client (GOOGLE_CLIENT_ID below, or the
//      script property of that name if set) to a verified email;
//   2. that email must be an Active row of the Team tab (read on every call,
//      so unticking Active cuts access at once), with role owner or staff.
// Staff get each order's own total (they confirm cash on delivery) but never
// costs, profit, sums or the Team tab: those are left out here, not hidden
// by the page. The public actions above never read Orders or Team.
//
//   op 'orders'                                  -> { user, orders, messages, advance[, costsSet, sheetUrl] }
//   op 'update' { id, status?, tracking?, courier?, adminNotes?, test?, advancePaid:false? } -> { order }
//   op 'updateStatuses' { changes:[{orderId, status}] } -> { results:[{orderId, ok, order|error}] }
//   op 'whatsappSent' { id }                     -> { order }
//   op 'advanceReceived' { id, amount? }         -> { order }   (and moves it to Confirmed)
//   op 'notDuplicate' { id, of }                 -> { orders }
//   op 'merge' { id, into }  (owner)             -> { orders }
//   op 'itemFiles' { id, index }                 -> { files:[{name, size, id}] }
//   op 'fileChunk' { id, index, file, offset }   -> { name, size, data(base64), next }
//   op 'buildZip' { ids, size? }                 -> { parts:[{zipId, name, size}], missing }
//   op 'zipChunk' { zipId, offset }              -> { name, size, data(base64), next }
//   op 'team'   (owner)                          -> { team, sheetUrl }
// Files only ever come from an order's own items (its Drive folder, or the
// product image) or from the "Postry print zips" folder: no Drive id sent by
// the page is trusted.

// The OAuth client ID of the admin's Google sign-in (Google Cloud project
// "Postry Admin"). Public by design, same as ADMIN_GOOGLE_CLIENT_ID in src/config.js.
const GOOGLE_CLIENT_ID = '177631437212-7lqqorgr78iphrdbgr3b5j3slkls42o5.apps.googleusercontent.com';

const TEAM = 'Team';
const ROLES = ['owner', 'staff'];
// Added after Source, in this order, by setupAdmin(). Never move or rename them.
const ADMIN_HEADERS = [
  'Language', 'Status updated at', 'Updated by', 'Courier', 'Tracking', 'Admin notes', 'Test', 'Status log',
  'Flags', 'Items data', 'Advance paid', 'Advance amount', 'Advance date', 'WhatsApp sent',
];
// Settings rows setupAdmin() adds when missing: [key, value, what it does].
const SETTINGS_ADD = [
  ['cost_a4', '', 'Owner only: your cost to make one A4 poster (MAD)'],
  ['cost_a3', '', 'Owner only: your cost to make one A3 poster (MAD)'],
  ['cost_iris', '', 'Owner only: your cost to make one Iris print (MAD)'],
  ['cost_shipping', '', 'Owner only: what the courier charges you per parcel (MAD)'],
  ['advance_amount', 80, 'Advance the customer sends after the WhatsApp confirmation (MAD). 0 = no advance'],
  ['advance_payment_info', '', 'Where to send the advance (bank, RIB, CashPlus…): goes into the WhatsApp confirmation message'],
  ['a4_frame_cm', '23 × 30', 'Outside size of the A4 frame in cm, short side first (a horizontal frame swaps them)'],
  ['a3_frame_cm', '30 × 40', 'Outside size of the A3 frame in cm, short side first (a horizontal frame swaps them)'],
];
const DEFAULT_ADVANCE = 80;

// WhatsApp templates (Messages tab: Status | Template). New = the confirmation.
// Placeholders: {first name} {name} {order ID} {items} {fee} {total} {advance}
// {remaining} {payment info} {address} {city} {tracking}.
const MESSAGES = 'Messages';
const DEFAULT_MESSAGES = [
  ['New', [
    'Salam {first name} 👋',
    'Merci bzaf 3la la commande dyalk m3a Postry ✨',
    '',
    '🧾 Commande: {order ID}',
    '🖼️ Les posters:',
    '{items}',
    '🚚 Livraison: {fee}',
    '💰 Total: {total} DH',
    "💳 Avance: {advance} DH bach nbdaw f l'impression",
    '💵 Le reste: {remaining} DH, à payer à la livraison',
    '📍 Adresse: {address}, {city}',
    '',
    "Bach nconfirmiw la commande, 3afak sifet l'avance dyal {advance} DH 3la:",
    '{payment info}',
    "W sifet lina capture d'écran dyal l virement hna 🙏",
    '',
    'Wach les infos kamlin s7a7? Merci! 🖨️',
  ].join('\n')],
  ['Shipped', 'Salam {first name}, la commande dyalk {order ID} khrjat m3a Ameex 🚚 Ghadi twslek f 24-72h. Tracking: {tracking}. Le reste à payer: {remaining} DH.'],
  ['Delivered', 'Merci {first name} 3la la confiance dyalk f Postry 🙏 Ila 3jbatek, sift lina tswira dyal l poster 3la l7it, w tabe3na f Instagram: @postry_art ✨'],
];

// Orders columns, found by header ("Total (MAD)" matches "total"). The first
// 13 fall back to their original place (A..M) if a header was renamed.
const ORDER_COLS = {
  id: ['order id', 0], date: ['date', 1], name: ['customer', 2], phone: ['phone', 3], city: ['city', 4],
  address: ['address', 5], items: ['items', 6], qty: ['qty', 7], total: ['total', 8], status: ['status', 9],
  notes: ['notes', 10], files: ['design files', 11], source: ['source', 12],
  lang: ['language', -1], statusAt: ['status updated at', -1], statusBy: ['updated by', -1],
  courier: ['courier', -1], tracking: ['tracking', -1], adminNotes: ['admin notes', -1],
  test: ['test', -1], log: ['status log', -1],
  flags: ['flags', -1], itemsData: ['items data', -1], advPaid: ['advance paid', -1],
  advAmount: ['advance amount', -1], advDate: ['advance date', -1], waSent: ['whatsapp sent', -1],
};

const headerKey_ = (h) => String(h).trim().toLowerCase().replace(/\s*\(.*\)\s*$/, '').replace(/\s+/g, ' ');

function orderCols_(sheet) {
  const last = sheet.getLastColumn();
  const head = last ? sheet.getRange(1, 1, 1, last).getValues()[0].map(headerKey_) : [];
  const out = {};
  Object.keys(ORDER_COLS).forEach((k) => {
    const i = head.indexOf(ORDER_COLS[k][0]);
    out[k] = i >= 0 ? i : ORDER_COLS[k][1];
  });
  return out;
}

function admin_(body) {
  const user = authUser_(body.idToken);
  const op = String(body.op || '');
  if (op === 'orders') return adminOrders_(user);
  if (op === 'pusherAuth') return adminPusherAuth_(user, body);
  // Writes: once saved (outside the lock), the other open admin pages are told (live updates).
  if (op === 'update') return liveUpdated_(user, body, adminUpdate_(user, body));
  if (op === 'updateStatuses') return liveUpdated_(user, body, adminUpdateStatuses_(user, body));
  if (op === 'whatsappSent') return liveUpdated_(user, body, adminWhatsappSent_(user, body));
  if (op === 'advanceReceived') return liveUpdated_(user, body, Array.isArray(body.ids) ? adminAdvanceMany_(user, body) : adminAdvanceReceived_(user, body));
  // Archive (owner only): rows move to the Archive tab; restore puts them back; purge deletes them for good.
  if (op === 'archive') return adminArchive_(user, body);
  if (op === 'archived') return adminArchived_(user);
  if (op === 'restore') return adminRestore_(user, body);
  if (op === 'purge') return adminPurge_(user, body);
  if (op === 'notDuplicate') return liveUpdated_(user, body, adminNotDuplicate_(user, body));
  if (op === 'merge') return liveUpdated_(user, body, adminMerge_(user, body));
  if (op === 'itemFiles') return adminItemFiles_(user, body);
  if (op === 'fileChunk') return adminFileChunk_(user, body);
  if (op === 'buildZip') return adminBuildZip_(user, body);
  if (op === 'zipChunk') return adminZipChunk_(user, body);
  if (op === 'publishCatalog') return adminPublishCatalog_(user);
  if (op === 'team') {
    ownerOnly_(user);
    return { ok: true, team: readTeam_(), sheetUrl: SpreadsheetApp.getActive().getUrl() };
  }
  return fail_('unknown-op');
}

function ownerOnly_(user) {
  if (user.role !== 'owner') fail_('owner-only');
}

// ---------------------------------------------------------------- publish the catalog
// The shop's pages are built with the posters and prices in them, so they show
// at once. GitHub rebuilds them every 30 minutes; the owner's "Publish catalog"
// button asks for it now. The GitHub token lives in Script Properties
// (GITHUB_TOKEN): it is never sent to the page, put in an error or logged.

const GITHUB_REPO = 'leoelh/postry';
const PUBLISH_EVENT = 'publish-catalog'; // the same name as in .github/workflows/deploy.yml
const PUBLISH_PAUSE = 60; // seconds between two requests

function adminPublishCatalog_(user) {
  ownerOnly_(user);
  const token = String(PropertiesService.getScriptProperties().getProperty('GITHUB_TOKEN') || '').trim();
  if (!token) fail_('publish-not-set');
  const cache = CacheService.getScriptCache();
  if (cache.get('publishCatalog')) fail_('publish-recent');
  cache.remove(CATALOG_KEY); // the build must read the sheet, not a copy made a minute ago
  let code = 0;
  try {
    code = UrlFetchApp.fetch('https://api.github.com/repos/' + GITHUB_REPO + '/dispatches', {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true, followRedirects: false,
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      payload: JSON.stringify({ event_type: PUBLISH_EVENT }),
    }).getResponseCode();
  } catch (err) {
    console.warn('Publish catalog: GitHub could not be reached.');
  }
  if (code !== 204) {
    console.warn('Publish catalog: GitHub answered HTTP ' + code);
    fail_(code === 401 || code === 403 || code === 404 ? 'publish-token' : 'publish-failed');
  }
  try { cache.put('publishCatalog', '1', PUBLISH_PAUSE); } catch (err) { /* only a pause between clicks */ }
  return { ok: true };
}

/** The signed-in team member, or an error: 'auth' (bad/expired token), 'forbidden' (not on the team). */
function authUser_(idToken) {
  const email = verifyIdToken_(idToken);
  const member = readTeam_().filter((m) => m.email === email)[0];
  if (!member || !member.active || ROLES.indexOf(member.role) < 0) fail_('forbidden');
  const user = { email, name: member.name || email.split('@')[0], role: member.role };
  // Not sent to the page (not enumerable): the Name cell itself, for "Updated by …".
  Object.defineProperty(user, 'teamName', { value: member.name, enumerable: false });
  return user;
}

/**
 * Checks a Google ID token with Google's tokeninfo endpoint (it verifies the
 * signature and expiry) and returns the email. The answer is cached under the
 * token's SHA-256 until the token expires (an hour at most), so each new
 * token costs one call to Google.
 */
function verifyIdToken_(token) {
  const clientId = String(PropertiesService.getScriptProperties().getProperty('GOOGLE_CLIENT_ID') || GOOGLE_CLIENT_ID).trim();
  if (!clientId) fail_('not-configured');
  const t = String(token || '');
  if (t.length > 4096 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(t)) fail_('auth');

  const now = Date.now() / 1000;
  const cache = CacheService.getScriptCache();
  const key = 'idt:' + hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, t));
  const hit = cache.get(key);
  if (hit) {
    const c = JSON.parse(hit);
    if (c.aud === clientId && c.exp > now) return c.email;
  }

  const res = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(t), { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) fail_('auth');
  const c = JSON.parse(res.getContentText() || '{}');
  const exp = Number(c.exp) || 0;
  const valid =
    c.aud === clientId &&
    (c.iss === 'accounts.google.com' || c.iss === 'https://accounts.google.com') &&
    (c.email_verified === true || c.email_verified === 'true') &&
    exp > now && !!c.email;
  if (!valid) fail_('auth');

  const email = String(c.email).trim().toLowerCase();
  const ttl = Math.floor(Math.min(exp - now, 3600));
  if (ttl > 30) cache.put(key, JSON.stringify({ email, exp, aud: clientId }), ttl);
  return email;
}

const hex_ = (bytes) => bytes.map((b) => ((b + 256) % 256).toString(16).padStart(2, '0')).join('');

/** Team tab: Email | Name | Role | Active (found by header). */
function readTeam_() {
  const sheet = SpreadsheetApp.getActive().getSheetByName(TEAM);
  if (!sheet) fail_('not-configured');
  const rows = sheet.getDataRange().getValues();
  const head = rows[0].map(headerKey_);
  const c = { email: head.indexOf('email'), name: head.indexOf('name'), role: head.indexOf('role'), active: head.indexOf('active') };
  if (c.email < 0 || c.role < 0 || c.active < 0) fail_('not-configured');
  return rows.slice(1)
    .map((r) => ({
      email: String(r[c.email]).trim().toLowerCase(),
      name: c.name >= 0 ? String(r[c.name]).trim() : '',
      role: String(r[c.role]).trim().toLowerCase(),
      active: yes(r[c.active]),
    }))
    .filter((m) => m.email);
}

function ordersSheet_() {
  return SpreadsheetApp.getActive().getSheetByName(ORDERS);
}

function adminOrders_(user) {
  const sheet = ordersSheet_();
  const cols = orderCols_(sheet);
  const owner = user.role === 'owner';
  const costs = owner ? unitCosts_() : null;
  const ctx = { products: productsIndex_() };
  const orders = sheet.getDataRange().getValues().slice(1)
    .map((r, i) => Object.assign(orderFromRow_(r, cols, costs, ctx), { row: i }))
    .filter((o) => o.id);
  orders.sort((a, b) => (b.time - a.time) || (b.row - a.row)); // newest first
  orders.forEach((o) => { delete o.time; delete o.row; });
  const s = readSettings_();
  const out = {
    ok: true, user, orders, statuses: STATUSES,
    messages: readMessages_(),
    // The advance and where to send it: staff need both to write the confirmation.
    advance: { amount: advanceAmount_(s), info: String(s.advance_payment_info || '') },
  };
  if (owner) {
    out.costsSet = costs.set;
    out.sheetUrl = SpreadsheetApp.getActive().getUrl();
  }
  return out;
}

/**
 * One sheet row -> the order the page sees. costs is null for staff: no
 * cost/profit fields at all. ctx.products (productsIndex_) adds pictures to
 * the lines of older orders that have no "Items data".
 */
function orderFromRow_(r, cols, costs, ctx) {
  const get = (k) => (cols[k] >= 0 && cols[k] < r.length ? r[cols[k]] : '');
  const str = (k) => String(get(k) === null ? '' : get(k)).trim();
  const date = asDate_(get('date'));
  const statusAt = asDate_(get('statusAt'));
  const total = Number(get('total')) || 0;
  const items = str('items');
  const o = {
    id: str('id'),
    date: date ? date.toISOString() : '',
    time: date ? date.getTime() : 0,
    name: str('name'),
    phone: phoneOf_(get('phone')),
    city: str('city'),
    address: str('address'),
    items,
    qty: Number(get('qty')) || 0,
    total,
    status: str('status') || 'New',
    notes: str('notes'),
    files: /^https:\/\//.test(str('files')) ? str('files') : '',
    source: str('source'),
    lang: langOf_(str('lang'), str('notes')),
    statusAt: statusAt ? statusAt.toISOString() : '',
    statusBy: str('statusBy'),
    courier: cols.courier >= 0 ? str('courier') || DEFAULT_COURIER : DEFAULT_COURIER,
    tracking: str('tracking'),
    adminNotes: str('adminNotes'),
    test: yes(get('test')),
    log: str('log'),
    advancePaid: yes(get('advPaid')),
    advanceAmount: Number(get('advAmount')) || 0,
    advanceDate: isoOf_(get('advDate')),
    waSent: isoOf_(get('waSent')),
  };
  const products = ctx && ctx.products;
  o.lines = itemsOf_(r, cols, products).map((d) => {
    const p = d.type === 'catalog' && products ? products[String(d.id || d.name || '').toLowerCase()] || products[String(d.name || '').toLowerCase()] : null;
    const image = d.image || (p && p.imageLink) || '';
    return {
      pos: d.pos, type: d.type, name: d.name, size: d.size, qty: d.qty, total: d.total, label: d.label,
      orient: d.orient || '', cm: d.cm || '', mat: d.mat === true,
      thumb: d.type === 'catalog' && image ? imageUrl_(image).replace(/=w\d+$/, '=w400') : '',
      // The print file in Drive (Open file / Download in the order panel).
      image: d.type === 'catalog' ? image : '',
      from: d.from || '',
    };
  });
  // Flags: duplicates found when the order arrived (Flags column), minus the
  // pairs marked "Not a duplicate", plus "test" in the name or address.
  const fl = parseFlags_(get('flags'));
  o.flags = [];
  if (/\btest/i.test(o.address) || /\btest/i.test(o.name)) o.flags.push({ type: 'test-like' });
  const dups = fl.possible.filter((x) => fl.notDup.indexOf(x) < 0);
  if (dups.length && !fl.merged) o.flags.push({ type: 'duplicate', refs: dups });
  o.mergedInto = fl.merged;
  if (costs && costs.set) {
    o.cost = itemsCost_(items, costs) + costs.shipping;
    o.profit = total - o.cost;
  }
  return o;
}

function asDate_(v) {
  if (v instanceof Date && !isNaN(v)) return v;
  if (v && typeof v === 'object' && typeof v.getTime === 'function' && !isNaN(v.getTime())) return v; // other realms
  if (!v) return null;
  const d = new Date(v);
  return isNaN(d) ? null : d;
}

function phoneOf_(v) {
  const s = String(v === null || v === undefined ? '' : v).trim();
  if (/^[5-7]\d{8}$/.test(s)) return '0' + s; // a number cell lost its 0
  return normalizePhone_(s) || s;
}

/** Language column; older orders have "Language: Arabic" in Notes; French otherwise. */
function langOf_(v, notes) {
  const l = String(v).trim().toLowerCase();
  if (['fr', 'en', 'ar'].indexOf(l) >= 0) return l;
  const m = String(notes).match(/Language: (French|English|Arabic)/);
  return m ? { French: 'fr', English: 'en', Arabic: 'ar' }[m[1]] : 'fr';
}

/** Owner-only unit costs from Settings (never in publicSettings_). */
function unitCosts_() {
  const s = readSettings_();
  const c = { a4: num(s.cost_a4), a3: num(s.cost_a3), iris: num(s.cost_iris), shipping: num(s.cost_shipping) };
  c.set = c.a4 > 0 || c.a3 > 0 || c.iris > 0 || c.shipping > 0;
  return c;
}

/** Estimated making cost from the Items text ("2 × Custom design · A3 · … = 318 MAD"). */
function itemsCost_(text, c) {
  let cost = 0;
  String(text).split('\n').forEach((line) => {
    const m = line.match(/^(\d+)\s*×\s*(.+?)\s*=\s*\d+(\.\d+)?\s*MAD\s*$/);
    if (!m) return;
    const q = Number(m[1]);
    if (/^Iris (Solo|Duo|Family)\b/.test(m[2])) cost += q * c.iris;
    else if (/ · A3\b/.test(m[2])) cost += q * c.a3;
    else cost += q * c.a4;
  });
  return cost;
}

const isoOf_ = (v) => { const d = asDate_(v); return d ? d.toISOString() : ''; };

function adminUpdate_(user, body) {
  const id = String(body.id || '').trim();
  if (!/^[\w-]{3,40}$/.test(id)) fail_('invalid');
  const ch = {};
  if (body.status !== undefined) {
    if (STATUSES.indexOf(body.status) < 0) fail_('invalid');
    ch.status = body.status;
  }
  if (body.tracking !== undefined) ch.tracking = safe_(text_(body.tracking, 80));
  if (body.courier !== undefined) ch.courier = safe_(text_(body.courier, 40)) || DEFAULT_COURIER;
  if (body.adminNotes !== undefined) ch.adminNotes = safe_(multiline_(body.adminNotes, 2000));
  if (body.test !== undefined) {
    ownerOnly_(user);
    ch.test = body.test === true ? true : '';
  }
  if (body.advancePaid === false) { ch.advPaid = false; ch.advAmount = ''; ch.advDate = ''; } // undo a wrong "Advance received"
  if (!Object.keys(ch).length) fail_('invalid');

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = ordersSheet_();
    const cols = orderCols_(sheet);
    const needed = Object.keys(ch).concat(ch.status !== undefined ? ['statusAt', 'statusBy', 'log'] : []);
    if (needed.some((k) => cols[k] < 0)) fail_('not-set-up'); // run setupAdmin()

    // Found by id every time: rows may have been sorted or moved in the sheet.
    const last = sheet.getLastRow();
    if (last < 2) fail_('not-found');
    const ids = sheet.getRange(2, cols.id + 1, last - 1, 1).getValues().map((r) => String(r[0]).trim());
    const at = ids.indexOf(id);
    if (at < 0) fail_('not-found');
    const row = at + 2;
    const width = sheet.getLastColumn();
    const before = sheet.getRange(row, 1, 1, width).getValues()[0];
    const set = (k, v) => sheet.getRange(row, cols[k] + 1).setValue(v);

    const was = String(before[cols.status] || '').trim();
    if (ch.status !== undefined && ch.status !== was) {
      const now = new Date();
      set('status', ch.status);
      set('statusAt', now);
      set('statusBy', user.email);
      const line = Utilities.formatDate(now, TZ, 'yyyy-MM-dd HH:mm') + ' · ' + (was || '-') + ' → ' + ch.status + ' · ' + user.email;
      const log = String(before[cols.log] || '').trim();
      set('log', log ? log + '\n' + line : line);
    }
    ['tracking', 'courier', 'adminNotes', 'test', 'advPaid', 'advAmount', 'advDate'].forEach((k) => {
      if (k in ch) set(k, ch[k]);
    });
    SpreadsheetApp.flush();

    const after = sheet.getRange(row, 1, 1, width).getValues()[0];
    return { ok: true, order: shape_(after, cols, user) };
  } finally {
    lock.releaseLock();
  }
}

/** Trim and cap, keeping line breaks (at most one blank line). */
function multiline_(v, max) {
  return String(v === undefined || v === null ? '' : v)
    .replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
}

// ---------------------------------------------------------------- admin helpers

function cleanId_(v) {
  const id = String(v === undefined || v === null ? '' : v).trim();
  if (!/^[\w-]{3,40}$/.test(id)) fail_('invalid');
  return id;
}

function needCols_(cols, keys) {
  if (keys.some((k) => cols[k] < 0)) fail_('not-set-up'); // run setupAdmin()
}

/** Order ID -> sheet row number (found by id every time, never remembered). */
function rowsById_(sheet, cols) {
  const last = sheet.getLastRow();
  const out = {};
  if (last < 2) return out;
  sheet.getRange(2, cols.id + 1, last - 1, 1).getValues().forEach((r, i) => {
    const v = String(r[0]).trim();
    if (v && !(v in out)) out[v] = i + 2;
  });
  return out;
}

/** The order as the page sees it, for this person. */
function shape_(r, cols, user, ctx) {
  const o = orderFromRow_(r, cols, user.role === 'owner' ? unitCosts_() : null, ctx || { products: productsIndex_() });
  delete o.time;
  return o;
}

/** Sets the status in a row's values, with who, when and a Status log line. Returns true if it changed. */
function stampStatus_(r, cols, next, email, now) {
  const was = String(r[cols.status] || '').trim();
  if (was === next) return false;
  r[cols.status] = next;
  r[cols.statusAt] = now;
  r[cols.statusBy] = email;
  const line = Utilities.formatDate(now, TZ, 'yyyy-MM-dd HH:mm') + ' · ' + (was || '-') + ' → ' + next + ' · ' + email;
  const log = String(r[cols.log] || '').trim();
  r[cols.log] = log ? log + '\n' + line : line;
  return true;
}

/** Runs fn({sheet, cols, rows}) under the script lock. */
function withOrders_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = ordersSheet_();
    const cols = orderCols_(sheet);
    return fn({ sheet, cols, rows: rowsById_(sheet, cols) });
  } finally {
    lock.releaseLock();
  }
}

/** One order's row values, and a way to write some of its cells back. */
function orderRow_(t, id) {
  const row = t.rows[id];
  if (!row) fail_('not-found');
  const width = t.sheet.getLastColumn();
  const r = t.sheet.getRange(row, 1, 1, width).getValues()[0];
  return {
    r,
    save: (keys) => keys.forEach((k) => t.sheet.getRange(row, t.cols[k] + 1).setValue(r[t.cols[k]])),
  };
}

const STATUS_KEYS = ['status', 'statusAt', 'statusBy', 'log'];

/**
 * Many status changes in one call (the page queues them). Rows are found by
 * Order ID; the four status columns of the rows between the first and the
 * last one changed are written back in one go each.
 */
function adminUpdateStatuses_(user, body) {
  const list = Array.isArray(body.changes) ? body.changes : [];
  if (!list.length || list.length > 500) fail_('invalid');
  const next = {};
  list.forEach((c) => {
    const id = cleanId_(c && c.orderId);
    if (STATUSES.indexOf(c.status) < 0) fail_('invalid');
    next[id] = c.status; // the last change of an order wins
  });
  return withOrders_((t) => {
    needCols_(t.cols, STATUS_KEYS);
    const ids = Object.keys(next);
    const found = ids.filter((id) => t.rows[id]);
    const results = ids.filter((id) => !t.rows[id]).map((id) => ({ orderId: id, ok: false, error: 'not-found' }));
    if (!found.length) return { ok: true, results };
    const rowNums = found.map((id) => t.rows[id]);
    const top = Math.min.apply(null, rowNums);
    const height = Math.max.apply(null, rowNums) - top + 1;
    const block = t.sheet.getRange(top, 1, height, t.sheet.getLastColumn()).getValues();
    const now = new Date();
    const changed = found.filter((id) => stampStatus_(block[t.rows[id] - top], t.cols, next[id], user.email, now));
    try {
      STATUS_KEYS.forEach((k) => t.sheet.getRange(top, t.cols[k] + 1, height, 1).setValues(block.map((r) => [r[t.cols[k]]])));
    } catch (err) {
      // A row in between holds a value the Status dropdown refuses (typed by hand):
      // write only the rows that changed, one by one.
      console.warn('updateStatuses: block write refused, writing row by row: ' + err);
      changed.forEach((id) => STATUS_KEYS.forEach((k) => t.sheet.getRange(t.rows[id], t.cols[k] + 1).setValue(block[t.rows[id] - top][t.cols[k]])));
    }
    SpreadsheetApp.flush();
    const ctx = { products: productsIndex_() };
    found.forEach((id) => results.push({ orderId: id, ok: true, order: shape_(block[t.rows[id] - top], t.cols, user, ctx) }));
    return { ok: true, results };
  });
}

/** The confirmation went out on WhatsApp: remember when. */
function adminWhatsappSent_(user, body) {
  const id = cleanId_(body.id);
  return withOrders_((t) => {
    needCols_(t.cols, ['waSent']);
    const o = orderRow_(t, id);
    o.r[t.cols.waSent] = new Date();
    o.save(['waSent']);
    return { ok: true, order: shape_(o.r, t.cols, user) };
  });
}

function advanceAmount_(s) {
  return s.advance_amount === undefined || s.advance_amount === '' ? DEFAULT_ADVANCE : Math.max(0, num(s.advance_amount));
}

/** The advance arrived: tick it, with amount and date, and move the order on to Confirmed. */
function adminAdvanceReceived_(user, body) {
  const id = cleanId_(body.id);
  const given = Number(body.amount);
  const amount = given > 0 && given < 100000 ? Math.round(given) : advanceAmount_(readSettings_());
  return withOrders_((t) => {
    needCols_(t.cols, ['advPaid', 'advAmount', 'advDate'].concat(STATUS_KEYS));
    const o = orderRow_(t, id);
    const now = new Date();
    o.r[t.cols.advPaid] = true;
    o.r[t.cols.advAmount] = amount;
    o.r[t.cols.advDate] = now;
    const keys = ['advPaid', 'advAmount', 'advDate'];
    if (['New', 'No answer', 'Awaiting advance', ''].indexOf(String(o.r[t.cols.status]).trim()) >= 0) {
      stampStatus_(o.r, t.cols, 'Confirmed', user.email, now);
      keys.push.apply(keys, STATUS_KEYS);
    }
    o.save(keys);
    return { ok: true, order: shape_(o.r, t.cols, user) };
  });
}

/** Ids from body.ids: trimmed, checked, once each, 1 to 500 of them. */
function idList_(v) {
  const list = Array.isArray(v) ? v : [];
  if (!list.length || list.length > 500) fail_('invalid');
  const out = [];
  list.forEach((x) => { const id = cleanId_(x); if (out.indexOf(id) < 0) out.push(id); });
  return out;
}

const EARLY_STATUSES = ['New', 'No answer', 'Awaiting advance', ''];
const ADVANCE_KEYS = ['advPaid', 'advAmount', 'advDate'];

/**
 * Op advanceReceived { ids }: the advance arrived for several orders at once.
 * Orders already ticked are left as they are (skipped: true). The columns of
 * the rows between the first and the last order are written in one go each.
 */
function adminAdvanceMany_(user, body) {
  const ids = idList_(body.ids);
  const amount = advanceAmount_(readSettings_());
  return withOrders_((t) => {
    needCols_(t.cols, ADVANCE_KEYS.concat(STATUS_KEYS));
    const found = ids.filter((id) => t.rows[id]);
    const results = ids.filter((id) => !t.rows[id]).map((id) => ({ orderId: id, ok: false, error: 'not-found' }));
    if (!found.length) return { ok: true, results };
    const rowNums = found.map((id) => t.rows[id]);
    const top = Math.min.apply(null, rowNums);
    const height = Math.max.apply(null, rowNums) - top + 1;
    const block = t.sheet.getRange(top, 1, height, t.sheet.getLastColumn()).getValues();
    const now = new Date();
    const changed = [];
    const skipped = {};
    found.forEach((id) => {
      const r = block[t.rows[id] - top];
      if (yes(r[t.cols.advPaid])) { skipped[id] = true; return; }
      r[t.cols.advPaid] = true;
      r[t.cols.advAmount] = amount;
      r[t.cols.advDate] = now;
      if (EARLY_STATUSES.indexOf(String(r[t.cols.status]).trim()) >= 0) stampStatus_(r, t.cols, 'Confirmed', user.email, now);
      changed.push(id);
    });
    const keys = ADVANCE_KEYS.concat(STATUS_KEYS);
    if (changed.length) {
      try {
        keys.forEach((k) => t.sheet.getRange(top, t.cols[k] + 1, height, 1).setValues(block.map((r) => [r[t.cols[k]]])));
      } catch (err) {
        // A row in between holds a value a dropdown refuses (typed by hand): only the changed rows, one by one.
        console.warn('advanceReceived: block write refused, writing row by row: ' + err);
        changed.forEach((id) => keys.forEach((k) => t.sheet.getRange(t.rows[id], t.cols[k] + 1).setValue(block[t.rows[id] - top][t.cols[k]])));
      }
      SpreadsheetApp.flush();
    }
    const ctx = { products: productsIndex_() };
    found.forEach((id) => results.push(Object.assign(
      { orderId: id, ok: true, order: shape_(block[t.rows[id] - top], t.cols, user, ctx) },
      skipped[id] ? { skipped: true } : {})));
    return { ok: true, results };
  });
}

// ---------------------------------------------------------------- archive
// The owner can archive orders: their rows move from Orders to the Archive tab
// (same columns, matched by header, plus "Archived at" and "Archived by").
// From the admin's Archive page they can be put back, or deleted for good.
// Design files in Drive are never touched.

const ARCHIVE = 'Archive';
const ARCHIVE_EXTRA = ['Archived at', 'Archived by'];
const TEXT_HEADERS = ['phone', 'tracking']; // written as text: 06… and tracking numbers keep their zeros

/** Header texts of a sheet (an empty header becomes "Column N", so every column has a name). */
function headOf_(sheet) {
  const w = sheet.getLastColumn();
  return w ? sheet.getRange(1, 1, 1, w).getValues()[0].map((h, i) => String(h).trim() || 'Column ' + (i + 1)) : [];
}

/** The Archive tab, made (or given the missing columns) when `head` is passed. */
function archiveSheet_(head) {
  const ss = SpreadsheetApp.getActive();
  let sheet = ss.getSheetByName(ARCHIVE);
  if (!sheet) {
    if (!head) return null;
    sheet = ss.insertSheet(ARCHIVE);
  }
  let have = headOf_(sheet);
  if (head) {
    const missing = head.concat(ARCHIVE_EXTRA).filter((h, i, all) => have.indexOf(h) < 0 && all.indexOf(h) === i);
    if (missing.length) {
      const need = have.length + missing.length;
      if (need > sheet.getMaxColumns()) sheet.insertColumnsAfter(sheet.getMaxColumns(), need - sheet.getMaxColumns());
      sheet.getRange(1, have.length + 1, 1, missing.length).setValues([missing]).setFontWeight('bold');
      sheet.setFrozenRows(1);
      have = have.concat(missing);
    }
  }
  return { sheet, head: have };
}

/** One row moved between two layouts: each value goes to the column with the same header. */
function remapRow_(r, from, to, extra) {
  const out = to.map(() => '');
  from.forEach((h, i) => { const j = to.indexOf(h); if (j >= 0) out[j] = r[i] === undefined ? '' : r[i]; });
  Object.keys(extra || {}).forEach((h) => { const j = to.indexOf(h); if (j >= 0) out[j] = extra[h]; });
  return out;
}

/** Writes rows after the last one, phone and tracking as text. */
function appendRows_(sheet, head, rows) {
  if (!rows.length) return;
  const first = sheet.getLastRow() + 1;
  const need = first + rows.length - 1;
  if (need > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), need - sheet.getMaxRows());
  head.forEach((h, i) => {
    if (TEXT_HEADERS.indexOf(headerKey_(h)) >= 0) sheet.getRange(first, i + 1, rows.length, 1).setNumberFormat('@');
  });
  sheet.getRange(first, 1, rows.length, head.length).setValues(rows);
}

/** Deletes rows (numbers), bottom first, neighbours in one go. */
function deleteRowNums_(sheet, nums) {
  const list = nums.slice().sort((a, b) => b - a).filter((n, i, all) => all.indexOf(n) === i);
  for (let i = 0; i < list.length;) {
    let start = list[i];
    let count = 1;
    while (i + count < list.length && list[i + count] === start - 1) { start -= 1; count += 1; }
    sheet.deleteRows(start, count);
    i += count;
  }
}

/** Row numbers (from 2) of the rows whose first-found ID column value is in ids. */
function rowsWithIds_(values, idCol, ids) {
  const want = {};
  ids.forEach((id) => { want[id] = true; });
  const out = [];
  values.forEach((r, i) => { if (i > 0 && want[String(r[idCol]).trim()]) out.push(i + 1); });
  return out;
}

/** Tells the other open admin pages to reload: these orders left (or came back to) the list. */
function liveMoved_(user, body, ids, status) {
  try {
    const by = firstName_(user);
    for (let i = 0; i < ids.length; i += 200) pusherPublish_('order.updated', { ids: ids.slice(i, i + 200), status, by }, body.socketId);
  } catch (err) {
    console.warn('order.updated not sent: ' + err);
  }
}

/** Op archive { ids } (owner): the orders' rows move to the Archive tab. */
function adminArchive_(user, body) {
  ownerOnly_(user);
  const ids = idList_(body.ids);
  const res = withOrders_((t) => {
    const values = t.sheet.getDataRange().getValues();
    const head = values[0].map((h, i) => String(h).trim() || 'Column ' + (i + 1));
    const nums = rowsWithIds_(values, t.cols.id, ids);
    const archived = [];
    nums.forEach((n) => { const id = String(values[n - 1][t.cols.id]).trim(); if (archived.indexOf(id) < 0) archived.push(id); });
    if (!nums.length) return { ok: true, archived, missing: ids };
    const a = archiveSheet_(head);
    const extra = { 'Archived at': new Date(), 'Archived by': user.email };
    // Copy first, then delete: a failure in between leaves the order in both tabs, never in none.
    appendRows_(a.sheet, a.head, nums.map((n) => remapRow_(values[n - 1], head, a.head, extra)));
    SpreadsheetApp.flush();
    deleteRowNums_(t.sheet, nums);
    SpreadsheetApp.flush();
    return { ok: true, archived, missing: ids.filter((id) => archived.indexOf(id) < 0) };
  });
  if (res.archived.length) liveMoved_(user, body, res.archived, 'Archived');
  return res;
}

/** Op archived (owner): the archived orders, newest archive first. */
function adminArchived_(user) {
  ownerOnly_(user);
  const a = archiveSheet_();
  if (!a || a.sheet.getLastRow() < 2) return { ok: true, orders: [] };
  const values = a.sheet.getDataRange().getValues();
  const cols = orderCols_(a.sheet);
  const at = a.head.indexOf('Archived at');
  const by = a.head.indexOf('Archived by');
  const ctx = { products: productsIndex_() };
  const costs = unitCosts_();
  const orders = values.slice(1)
    .map((r) => {
      const o = orderFromRow_(r, cols, costs, ctx);
      const when = at >= 0 ? r[at] : '';
      o.archivedAt = when instanceof Date ? when.toISOString() : String(when || '');
      o.archivedBy = by >= 0 ? String(r[by] || '') : '';
      delete o.time;
      return o;
    })
    .filter((o) => o.id);
  orders.sort((x, y) => String(y.archivedAt).localeCompare(String(x.archivedAt)));
  return { ok: true, orders: orders.slice(0, 2000), total: orders.length };
}

/** Op restore { ids } (owner): archived orders go back to Orders, as they were. */
function adminRestore_(user, body) {
  ownerOnly_(user);
  const ids = idList_(body.ids);
  const res = withOrders_((t) => {
    const a = archiveSheet_();
    if (!a) return { ok: true, restored: [], missing: ids, exists: [] };
    const values = a.sheet.getDataRange().getValues();
    const cols = orderCols_(a.sheet);
    // An order with the same ID already in Orders stays archived (never two of one order).
    const exists = ids.filter((id) => t.rows[id]);
    const nums = rowsWithIds_(values, cols.id, ids.filter((id) => !t.rows[id]));
    const restored = [];
    const statuses = {};
    nums.forEach((n) => {
      const id = String(values[n - 1][cols.id]).trim();
      if (restored.indexOf(id) < 0) restored.push(id);
      statuses[id] = String(values[n - 1][cols.status] || '').trim();
    });
    if (nums.length) {
      const head = headOf_(t.sheet);
      appendRows_(t.sheet, head, nums.map((n) => remapRow_(values[n - 1], a.head, head)));
      SpreadsheetApp.flush();
      deleteRowNums_(a.sheet, nums);
      SpreadsheetApp.flush();
    }
    return { ok: true, restored, exists, missing: ids.filter((id) => restored.indexOf(id) < 0 && exists.indexOf(id) < 0), statuses };
  });
  // Their status: the other pages reload and the orders reappear.
  const byStatus = {};
  res.restored.forEach((id) => { const s = STATUSES.indexOf(res.statuses[id]) >= 0 ? res.statuses[id] : 'New'; (byStatus[s] = byStatus[s] || []).push(id); });
  Object.keys(byStatus).forEach((s) => liveMoved_(user, body, byStatus[s], s));
  delete res.statuses;
  return res;
}

/** Op purge { ids } (owner): archived orders deleted for good (only from the Archive tab). */
function adminPurge_(user, body) {
  ownerOnly_(user);
  const ids = idList_(body.ids);
  return withOrders_(() => {
    const a = archiveSheet_();
    if (!a) return { ok: true, deleted: [], missing: ids };
    const values = a.sheet.getDataRange().getValues();
    const cols = orderCols_(a.sheet);
    const nums = rowsWithIds_(values, cols.id, ids);
    const deleted = [];
    nums.forEach((n) => { const id = String(values[n - 1][cols.id]).trim(); if (deleted.indexOf(id) < 0) deleted.push(id); });
    deleteRowNums_(a.sheet, nums);
    SpreadsheetApp.flush();
    return { ok: true, deleted, missing: ids.filter((id) => deleted.indexOf(id) < 0) };
  });
}

// ---------------------------------------------------------------- duplicates
// A new order is a possible duplicate of an earlier one with the same phone
// within 7 days, or the same name (case and accents ignored) and city within
// 24 hours. Written in the Flags column; "Not a duplicate of …" there stops a
// pair from being flagged again; "Merged into …" marks a merged order.

const DAY_MS = 24 * 3600 * 1000;

function dupPhone_(v) {
  let s = String(v === undefined || v === null ? '' : v).replace(/[\s.\-()/]/g, '');
  s = s.replace(/^(\+|00)212/, '0').replace(/^212(?=[5-7]\d{8}$)/, '0');
  if (/^[5-7]\d{8}$/.test(s)) s = '0' + s;
  return s;
}

function normName_(v) {
  return String(v === undefined || v === null ? '' : v).normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/\s+/g, ' ').trim();
}

function parseFlags_(text) {
  const out = { possible: [], notDup: [], merged: '' };
  const ids = (s) => s.split(',').map((x) => x.trim()).filter(Boolean);
  String(text === undefined || text === null ? '' : text).split(';').forEach((seg) => {
    const s = seg.trim();
    let m;
    if ((m = s.match(/^Possible duplicate of (.+)$/i))) out.possible = out.possible.concat(ids(m[1]));
    else if ((m = s.match(/^Not a duplicate of (.+)$/i))) out.notDup = out.notDup.concat(ids(m[1]));
    else if ((m = s.match(/^Merged into (.+)$/i))) out.merged = m[1].trim();
  });
  return out;
}

function flagsText_(f) {
  const uniq = (a) => a.filter((x, i) => a.indexOf(x) === i);
  const parts = [];
  if (f.possible.length) parts.push('Possible duplicate of ' + uniq(f.possible).join(', '));
  if (f.notDup.length) parts.push('Not a duplicate of ' + uniq(f.notDup).join(', '));
  if (f.merged) parts.push('Merged into ' + f.merged);
  return parts.join('; ');
}

/** Rows -> what the duplicate check compares (null for rows without an id). */
function dupEntries_(rows, cols) {
  return rows.map((r, i) => {
    const id = String(r[cols.id] || '').trim();
    if (!id) return null;
    const d = asDate_(r[cols.date]);
    const fl = cols.flags >= 0 ? parseFlags_(r[cols.flags]) : { notDup: [], merged: '' };
    return {
      id, row: i, time: d ? d.getTime() : 0,
      phone: dupPhone_(r[cols.phone]), name: normName_(r[cols.name]), city: normName_(r[cols.city]),
      ignore: fl.notDup, merged: !!fl.merged,
    };
  });
}

/** The earlier orders this one may duplicate. */
function findDuplicates_(o, others) {
  return others.filter((x) => x && x.id !== o.id && !x.merged &&
    o.ignore.indexOf(x.id) < 0 && x.ignore.indexOf(o.id) < 0 &&
    (x.time < o.time || (x.time === o.time && x.row < o.row)) && (
      (o.phone && x.phone === o.phone && o.time - x.time <= 7 * DAY_MS) ||
      (o.name && x.name === o.name && x.city === o.city && o.time - x.time <= DAY_MS)
    )).map((x) => x.id);
}

/** Checks every order (run by setupAdmin). Keeps "Not a duplicate" and "Merged into" notes. */
function scanDuplicates_() {
  const sheet = ordersSheet_();
  const cols = orderCols_(sheet);
  if (cols.flags < 0) return 0;
  const n = sheet.getLastRow() - 1;
  if (n < 1) return 0;
  const rows = sheet.getRange(2, 1, n, sheet.getLastColumn()).getValues();
  const entries = dupEntries_(rows, cols);
  let found = 0;
  const out = rows.map((r, i) => {
    const e = entries[i];
    if (!e || e.merged) return [r[cols.flags]];
    const fl = parseFlags_(r[cols.flags]);
    fl.possible = findDuplicates_(e, entries);
    if (fl.possible.length) found++;
    return [flagsText_(fl)];
  });
  sheet.getRange(2, cols.flags + 1, n, 1).setValues(out);
  return found;
}

/** "Not a duplicate": clears the flag on both orders and never flags the pair again. */
function adminNotDuplicate_(user, body) {
  const id = cleanId_(body.id);
  const of = cleanId_(body.of);
  return withOrders_((t) => {
    needCols_(t.cols, ['flags']);
    const a = orderRow_(t, id);
    const b = orderRow_(t, of);
    [[a, of], [b, id]].forEach(([o, other]) => {
      const fl = parseFlags_(o.r[t.cols.flags]);
      fl.possible = fl.possible.filter((x) => x !== other);
      fl.notDup.push(other);
      o.r[t.cols.flags] = flagsText_(fl);
      o.save(['flags']);
    });
    const ctx = { products: productsIndex_() };
    return { ok: true, orders: [shape_(a.r, t.cols, user, ctx), shape_(b.r, t.cols, user, ctx)] };
  });
}

/**
 * Owner: merge a duplicate into the first order. Its lines join the first
 * order's, prices are recomputed with the Settings rules (tiers, discount,
 * delivery), and the duplicate is Cancelled with "Merged into …".
 */
function adminMerge_(user, body) {
  ownerOnly_(user);
  const id = cleanId_(body.id);
  const into = cleanId_(body.into);
  if (id === into) fail_('invalid');
  const settings = readSettings_();
  const products = productsIndex_();
  return withOrders_((t) => {
    needCols_(t.cols, ['flags', 'itemsData', 'adminNotes'].concat(STATUS_KEYS));
    const a = orderRow_(t, into);
    const b = orderRow_(t, id);
    if (parseFlags_(b.r[t.cols.flags]).merged) fail_('invalid'); // already merged
    const lines = itemsOf_(a.r, t.cols, products)
      .concat(itemsOf_(b.r, t.cols, products).map((d) => Object.assign({}, d, { from: d.from || id })));
    if (!lines.length) fail_('invalid');
    const priced = priceCart(lines.map((d) => ({ type: d.type, size: String(d.size || 'A4').toLowerCase(), qty: d.qty, eyes: d.eyes || 1 })), settings);
    lines.forEach((d, i) => { d.unit = priced.lines[i].unit; d.total = priced.lines[i].total; });
    const now = new Date();
    const stamp = Utilities.formatDate(now, TZ, 'yyyy-MM-dd HH:mm') + ' · ' + user.email;
    const note = (r, text) => { const n = String(r[t.cols.adminNotes] || '').trim(); return safe_(n ? n + '\n' + text : text); };

    a.r[t.cols.items] = linesText_(lines, priced);
    a.r[t.cols.qty] = priced.posterCount + priced.irisCount;
    a.r[t.cols.total] = priced.total;
    a.r[t.cols.itemsData] = JSON.stringify(lines);
    a.r[t.cols.adminNotes] = note(a.r, 'Merged ' + id + ' into this order (' + stamp + ')');
    a.save(['items', 'qty', 'total', 'itemsData', 'adminNotes']);

    stampStatus_(b.r, t.cols, 'Cancelled', user.email, now);
    const fl = parseFlags_(b.r[t.cols.flags]);
    fl.possible = [];
    fl.merged = into;
    b.r[t.cols.flags] = flagsText_(fl);
    b.r[t.cols.adminNotes] = note(b.r, 'Merged into ' + into + ' (' + stamp + ')');
    b.save(STATUS_KEYS.concat(['flags', 'adminNotes']));
    SpreadsheetApp.flush();
    const ctx = { products };
    return { ok: true, orders: [shape_(a.r, t.cols, user, ctx), shape_(b.r, t.cols, user, ctx)] };
  });
}

// ---------------------------------------------------------------- items and files

/** Products by lower-case id and names (FR, EN, AR). */
function productsIndex_() {
  const out = {};
  readProducts_().forEach((p) => {
    [p.id, p.name.fr, p.name.en, p.name.ar].forEach((k) => {
      const key = String(k || '').trim().toLowerCase();
      if (key && !out[key]) out[key] = p;
    });
  });
  return out;
}

/** An order's lines: from "Items data", or (older orders) read from the Items text and matched to Products by name. */
function itemsOf_(r, cols, products) {
  const raw = cols.itemsData >= 0 && cols.itemsData < r.length ? String(r[cols.itemsData] || '').trim() : '';
  if (raw) {
    try {
      const list = JSON.parse(raw);
      if (Array.isArray(list)) return list;
    } catch (err) { /* fall back to the text */ }
  }
  return parseItemsText_(r[cols.items], products);
}

function parseItemsText_(text, products) {
  const out = [];
  String(text === undefined || text === null ? '' : text).split('\n').forEach((line) => {
    const m = line.trim().match(/^(\d+)\s*×\s*(.+?)\s*=\s*(\d+(?:\.\d+)?)\s*MAD$/);
    if (!m) return;
    const qty = Number(m[1]);
    const label = m[2];
    const total = Number(m[3]);
    const parts = label.split(' · ');
    const d = { pos: out.length + 1, qty, total, unit: qty ? total / qty : total, label };
    const iris = parts[0].match(/^Iris (Solo|Duo|Family)$/);
    if (iris) {
      const e = label.match(/(\d+) eyes?\b/);
      Object.assign(d, { type: 'iris', name: parts[0], size: 'A5', eyes: e ? Number(e[1]) : 1, format: iris[1].toLowerCase() });
    } else {
      const size = parts.indexOf('A3') >= 0 ? 'A3' : 'A4';
      if (parts[0] === 'Custom design') Object.assign(d, { type: 'design', name: 'Custom design', size });
      else {
        Object.assign(d, { type: 'catalog', name: parts[0], size });
        const p = products && products[parts[0].trim().toLowerCase()];
        if (p) { d.id = p.id; if (p.imageLink) d.image = p.imageLink; }
      }
    }
    out.push(d);
  });
  return out;
}

/**
 * The Drive file id in any link to it: …/file/d/<id>/view, …/view?usp=drivesdk,
 * open?id=<id>, uc?id=<id>, lh3.googleusercontent.com/d/<id>=w1600. '' if none.
 * Used for product pictures (import, catalog, image links) and admin downloads.
 */
function driveId_(link) {
  const m = String(link || '').match(/\/d\/([\w-]{20,})/) || String(link || '').match(/[?&]id=([\w-]{20,})/);
  return m ? m[1] : '';
}

/** "Wanted Nami" -> "Wanted-Nami" (file-name safe). */
function fileSlug_(s) {
  return String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '').slice(0, 50) || 'poster';
}

const extOf_ = (name) => { const m = String(name).match(/\.(jpe?g|png|webp|pdf|tiff?)$/i); return m ? '.' + m[1].toLowerCase() : '.jpg'; };

/**
 * The files of one order line, named PST-261207-V8V3_A4_Wanted-Nami.jpg
 * (…_white-margin.jpg when the customer chose a white margin inside the frame):
 * the product's picture for a catalog poster; the customer's uploads (saved
 * as "NN-…" in the order's Drive folder) for a custom design or an Iris.
 */
function lineFiles_(orderId, d) {
  const base = orderId + '_' + (d.size || 'A4') + '_' + fileSlug_(d.name) + (d.mat ? '_white-margin' : '');
  if (d.type === 'catalog') {
    const id = driveId_(d.image);
    if (!id) return [];
    try {
      const f = DriveApp.getFileById(id);
      return [{ file: f, name: base + extOf_(f.getName()) }];
    } catch (err) {
      return [];
    }
  }
  let folder;
  try { folder = folderFor_(d.from || orderId); } catch (err) { return []; }
  const prefix = String(d.pos).padStart(2, '0') + '-';
  const found = [];
  const it = folder.getFiles();
  while (it.hasNext()) {
    const f = it.next();
    if (f.getName().indexOf(prefix) === 0) found.push(f);
  }
  found.sort((x, y) => (x.getName() < y.getName() ? -1 : 1));
  return found.map((f, k) => ({
    file: f,
    name: base + (d.type === 'iris' ? '_eye' + (k + 1) : found.length > 1 ? '_' + (k + 1) : '') + extOf_(f.getName()),
  }));
}

/** The files of line `index` of an order, checked against the sheet. */
function orderLineFiles_(id, index) {
  const sheet = ordersSheet_();
  const cols = orderCols_(sheet);
  const row = rowsById_(sheet, cols)[id];
  if (!row) fail_('not-found');
  const r = sheet.getRange(row, 1, 1, sheet.getLastColumn()).getValues()[0];
  const d = itemsOf_(r, cols, productsIndex_())[Math.floor(Number(index))];
  if (!d) fail_('not-found');
  return lineFiles_(id, d);
}

function adminItemFiles_(user, body) {
  const files = orderLineFiles_(cleanId_(body.id), body.index);
  // id: the Drive file, for Open file / Download in the order panel (the uploads have no link in the sheet).
  return { ok: true, files: files.map((f) => ({ name: f.name, size: f.file.getSize(), id: f.file.getId() })) };
}

const CHUNK = 5 * 1024 * 1024; // bytes per answer (about 7 MB once in base64)

function chunkOf_(file, name, offset) {
  const bytes = file.getBlob().getBytes();
  const from = Math.max(0, Math.floor(Number(offset) || 0));
  const part = bytes.slice(from, from + CHUNK);
  const end = from + part.length;
  return { ok: true, name, size: bytes.length, offset: from, next: end < bytes.length ? end : null, data: Utilities.base64Encode(part) };
}

function adminFileChunk_(user, body) {
  const files = orderLineFiles_(cleanId_(body.id), body.index);
  const f = files[Math.floor(Number(body.file) || 0)];
  if (!f) fail_('not-found');
  return chunkOf_(f.file, f.name, body.offset);
}

// ---------------------------------------------------------------- print zips

const ZIP_FOLDER = 'Postry print zips';
const ZIP_PART = 40 * 1024 * 1024; // Apps Script handles files up to 50 MB
const ZIP_DAYS = 7;

function zipFolder_() {
  const props = PropertiesService.getScriptProperties();
  const saved = props.getProperty('zipFolderId');
  if (saved) {
    try { return DriveApp.getFolderById(saved); } catch (err) { /* deleted: make a new one */ }
  }
  const found = DriveApp.getFoldersByName(ZIP_FOLDER);
  const folder = found.hasNext() ? found.next() : DriveApp.createFolder(ZIP_FOLDER);
  props.setProperty('zipFolderId', folder.getId());
  return folder;
}

/** Zips older than 7 days go to the bin (also run daily by a trigger). */
function cleanupZips() {
  const limit = Date.now() - ZIP_DAYS * DAY_MS;
  const it = zipFolder_().getFiles();
  let n = 0;
  while (it.hasNext()) {
    const f = it.next();
    if (f.getDateCreated().getTime() < limit) { f.setTrashed(true); n++; }
  }
  return n;
}

/**
 * Print queue download: every file of the given orders (Confirmed, advance
 * paid), optionally one size (A4, A3, A5 = Iris), in zips of up to 40 MB in
 * Drive "Postry print zips". A poster ordered twice is in the zip twice
 * (_1of2, _2of2); Iris photos once.
 */
function adminBuildZip_(user, body) {
  const ids = (Array.isArray(body.ids) ? body.ids : []).slice(0, 400).map(cleanId_);
  if (!ids.length) fail_('invalid');
  const size = ['A4', 'A3', 'A5'].indexOf(body.size) >= 0 ? body.size : '';
  cleanupZips();
  const sheet = ordersSheet_();
  const cols = orderCols_(sheet);
  const byId = {};
  sheet.getDataRange().getValues().slice(1).forEach((r) => {
    const v = String(r[cols.id]).trim();
    if (v && !byId[v]) byId[v] = r;
  });
  const products = productsIndex_();
  const entries = [];
  const missing = [];
  ids.forEach((id) => {
    const r = byId[id];
    if (!r) return missing.push({ orderId: id, name: 'order not found' });
    if (String(r[cols.status]).trim() !== 'Confirmed' || (cols.advPaid >= 0 && !yes(r[cols.advPaid]))) {
      return missing.push({ orderId: id, name: 'not in the print queue' });
    }
    itemsOf_(r, cols, products).forEach((d) => {
      if (size && d.size !== size) return;
      const files = lineFiles_(id, d);
      if (!files.length) return missing.push({ orderId: id, name: d.name + ' ' + d.size });
      const copies = d.type === 'iris' ? 1 : Math.max(1, Number(d.qty) || 1);
      files.forEach((f) => {
        for (let k = 1; k <= copies; k++) {
          entries.push({ file: f.file, size: f.file.getSize(), name: copies > 1 ? f.name.replace(/(\.\w+)$/, '_' + k + 'of' + copies + '$1') : f.name });
        }
      });
    });
  });
  if (!entries.length) return { ok: true, parts: [], missing, files: 0 };

  const groups = [];
  let cur = [];
  let curSize = 0;
  entries.forEach((e) => {
    if (cur.length && curSize + e.size > ZIP_PART) { groups.push(cur); cur = []; curSize = 0; }
    cur.push(e);
    curSize += e.size;
  });
  groups.push(cur);
  const stamp = Utilities.formatDate(new Date(), TZ, 'yyMMdd-HHmm');
  const folder = zipFolder_();
  const parts = groups.map((list, i) => {
    const name = 'Postry-print-' + (size || 'all') + '-' + stamp + (groups.length > 1 ? '-part' + (i + 1) : '') + '.zip';
    const zip = Utilities.zip(list.map((e) => e.file.getBlob().setName(e.name)), name);
    const f = folder.createFile(zip);
    return { zipId: f.getId(), name, size: f.getSize() };
  });
  return { ok: true, parts, missing, files: entries.length };
}

function adminZipChunk_(user, body) {
  const zid = String(body.zipId || '');
  if (!/^[\w-]{10,}$/.test(zid)) fail_('invalid');
  let file;
  try { file = DriveApp.getFileById(zid); } catch (err) { fail_('not-found'); }
  const home = zipFolder_().getId();
  let inside = false;
  const parents = file.getParents();
  while (parents.hasNext()) if (parents.next().getId() === home) inside = true;
  if (!inside || file.isTrashed()) fail_('not-found'); // only zips this script made
  return chunkOf_(file, file.getName(), body.offset);
}

// ---------------------------------------------------------------- WhatsApp templates

/** Messages tab -> { New, Shipped, Delivered } (defaults for rows that are missing). */
function readMessages_() {
  const out = {};
  DEFAULT_MESSAGES.forEach(([k, v]) => (out[k] = v));
  const sheet = SpreadsheetApp.getActive().getSheetByName(MESSAGES);
  if (!sheet) return out;
  sheet.getDataRange().getValues().slice(1).forEach((r) => {
    const k = String(r[0] || '').trim();
    const v = String(r[1] || '');
    if (k && v.trim()) out[k] = v;
  });
  return out;
}

// ---------------------------------------------------------------- live updates (Pusher Channels)
// Open /admin pages are told about new orders and changes through Pusher
// Channels (hosted WebSockets; this web app cannot hold a socket itself).
// Keys live in Script Properties only: PUSHER_APP_ID, PUSHER_KEY,
// PUSHER_SECRET, PUSHER_CLUSTER (see DEPLOY.md). Not set: nothing is sent and
// the pages refresh on their own every 15 s.
// One private channel; only signed-in Active team members get a pass for it
// (op pusherAuth). Events carry ids and statuses only, never customer data:
//   order.created  { id, createdAt }
//   order.updated  { ids, status, by }   (by: the team member's first name)

const LIVE_CHANNEL = 'private-postry-admin';
const SOCKET_ID = /^\d{1,20}\.\d{1,20}$/;

/** The four Pusher properties, or null when live updates are not set up. */
function pusherConfig_() {
  const p = PropertiesService.getScriptProperties();
  const c = {
    appId: String(p.getProperty('PUSHER_APP_ID') || '').trim(),
    key: String(p.getProperty('PUSHER_KEY') || '').trim(),
    secret: String(p.getProperty('PUSHER_SECRET') || '').trim(),
    cluster: String(p.getProperty('PUSHER_CLUSTER') || '').trim().toLowerCase(),
  };
  if (!/^\d+$/.test(c.appId) || !c.key || !c.secret || !/^[a-z0-9-]+$/.test(c.cluster)) return null;
  return c;
}

const hmacHex_ = (text, secret) =>
  hex_(Utilities.computeHmacSha256Signature(text, secret, Utilities.Charset.UTF_8));

/** JSON with every non-ASCII character escaped: the bytes signed are the bytes sent. */
const asciiJson_ = (v) => JSON.stringify(v).replace(/[\u007f-\uffff]/g, (c) => '\\u' + ('000' + c.charCodeAt(0).toString(16)).slice(-4));

/**
 * Signs a Pusher REST request (auth_version 1.0): params sorted by lower-case
 * key, body_md5 when there is a body, HMAC-SHA256 of
 * "METHOD\npath\nquery". Returns the full query string (with auth_signature).
 */
function pusherSign_(method, path, params, body, key, secret, timestamp) {
  const q = {};
  Object.keys(params || {}).forEach((k) => (q[k.toLowerCase()] = String(params[k])));
  q.auth_key = key;
  q.auth_timestamp = String(timestamp);
  q.auth_version = '1.0';
  if (body) q.body_md5 = hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, body, Utilities.Charset.UTF_8));
  const query = Object.keys(q).sort().map((k) => k + '=' + q[k]).join('&');
  const signature = hmacHex_(String(method).toUpperCase() + '\n' + path + '\n' + query, secret);
  return { query: query + '&auth_signature=' + signature, signature };
}

/** Private-channel pass for one socket: "key:HMAC(socket_id:channel)". */
function pusherAuthSig_(socketId, channel, key, secret) {
  return key + ':' + hmacHex_(socketId + ':' + channel, secret);
}

/**
 * Sends one event to the admin channel. Never throws and never fails the
 * request that called it: not set up -> nothing; Pusher down -> a warning in
 * the logs. socketId (the sender's own page) is left out of the delivery.
 */
function pusherPublish_(event, data, socketId) {
  try {
    const c = pusherConfig_();
    if (!c) return false;
    const msg = { name: event, channels: [LIVE_CHANNEL], data: asciiJson_(data) };
    if (socketId && SOCKET_ID.test(String(socketId))) msg.socket_id = String(socketId);
    const body = asciiJson_(msg);
    const path = '/apps/' + c.appId + '/events';
    const signed = pusherSign_('POST', path, {}, body, c.key, c.secret, Math.floor(Date.now() / 1000));
    const res = UrlFetchApp.fetch('https://api-' + c.cluster + '.pusher.com' + path + '?' + signed.query, {
      method: 'post', contentType: 'application/json', payload: body, muteHttpExceptions: true, followRedirects: false,
    });
    const code = res.getResponseCode();
    if (code !== 200) { console.warn('Pusher ' + event + ': HTTP ' + code + ' ' + String(res.getContentText()).slice(0, 200)); return false; }
    return true;
  } catch (err) {
    console.warn('Pusher ' + event + ' not sent: ' + err);
    return false;
  }
}

/** The name other team members see in "Updated by …": first name, never the email. */
function firstName_(user) {
  const name = String(user.teamName === undefined ? user.name : user.teamName).trim();
  if (!name || name.indexOf('@') >= 0) return 'A teammate'; // no Name in the Team tab: never the email
  return name.split(/\s+/)[0].slice(0, 40);
}

/**
 * After an admin write: order.updated for the orders it returned, one event
 * per status ({ ids, status, by }). The answer goes back unchanged.
 */
function liveUpdated_(user, body, res) {
  try {
    const orders = (res.order ? [res.order] : [])
      .concat(res.orders || [])
      .concat((res.results || []).filter((x) => x.ok && x.order).map((x) => x.order));
    const byStatus = {};
    orders.forEach((o) => {
      if (!o || !o.id) return;
      (byStatus[o.status] = byStatus[o.status] || []).push(o.id);
    });
    const by = firstName_(user);
    Object.keys(byStatus).forEach((status) => {
      // 10 KB per event at most: ids go in groups of 200 (about 4 KB).
      const ids = byStatus[status];
      for (let i = 0; i < ids.length; i += 200) pusherPublish_('order.updated', { ids: ids.slice(i, i + 200), status, by }, body.socketId);
    });
  } catch (err) {
    console.warn('order.updated not sent: ' + err);
  }
  return res;
}

/** Op pusherAuth { socketId, channel }: a pass for the admin channel, for a signed-in team member only. */
function adminPusherAuth_(user, body) {
  const channel = String(body.channel || '');
  const socketId = String(body.socketId || '');
  if (channel !== LIVE_CHANNEL || !SOCKET_ID.test(socketId)) fail_('invalid');
  const c = pusherConfig_();
  if (!c) fail_('live-off');
  return { ok: true, auth: pusherAuthSig_(socketId, channel, c.key, c.secret) };
}

// ---------------------------------------------------------------- PRICING
// Exact copy of src/lib/pricing.js (priceCart and helpers). Keep both in step:
// tests/apps-script.test.mjs fails if they ever disagree.

function num(v, d) {
  if (d === undefined) d = 0;
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
}
function yes(v) { return v === true || String(v).trim().toUpperCase() === 'TRUE'; }
function qtyOf(item) { return Math.max(1, Math.floor(num(item.qty, 1))); }
function isPoster(item) { return item.type === 'catalog' || item.type === 'design'; }
function tierKey(count) { return count >= 3 ? '3plus' : count === 2 ? '2' : '1'; }
function unitPrice(size, count, s) { return num(s[(size === 'a3' ? 'a3' : 'a4') + '_price_' + tierKey(Math.max(1, count))]); }
function irisPrice(eyes, s) {
  const e = Math.max(1, Math.floor(num(eyes, 1)));
  if (e === 1) return num(s.iris_price_1);
  if (e === 2) return num(s.iris_price_2);
  if (e === 3) return num(s.iris_price_3);
  return num(s.iris_price_4plus) + (e - 4) * num(s.iris_extra_eye);
}

function priceCart(items, s) {
  const list = Array.isArray(items) ? items : [];
  const posterCount = list.filter(isPoster).reduce((n, i) => n + qtyOf(i), 0);
  const irisCount = list.filter((i) => i.type === 'iris').reduce((n, i) => n + qtyOf(i), 0);

  const lines = list.map((i) => {
    const unit = i.type === 'iris' ? irisPrice(i.eyes, s) : unitPrice(i.size, posterCount, s);
    return Object.assign({}, i, { qty: qtyOf(i), unit, total: unit * qtyOf(i) });
  });

  const posterSubtotal = lines.filter(isPoster).reduce((n, l) => n + l.total, 0);
  const irisSubtotal = lines.filter((l) => l.type === 'iris').reduce((n, l) => n + l.total, 0);
  const subtotal = posterSubtotal + irisSubtotal;

  const discountFrom = num(s.discount_from);
  const discountPct = num(s.discount_percent);
  const discount =
    discountFrom > 0 && posterCount >= discountFrom ? Math.round((posterSubtotal * discountPct) / 100) : 0;

  const freeFrom = num(s.free_delivery_from);
  const freeByCount = freeFrom > 0 && posterCount + irisCount >= freeFrom;
  const freeByIris = irisCount > 0 && yes(s.iris_free_delivery);
  const freeDelivery = freeByCount || freeByIris;
  const delivery = list.length === 0 || freeDelivery ? 0 : num(s.delivery_fee);

  return { lines, posterCount, irisCount, subtotal, discount, delivery, freeDelivery, total: subtotal - discount + delivery };
}

// ---------------------------------------------------------------- run once from the editor

/**
 * Run once (Run ▸ setup): asks for permissions, creates the "Postry orders"
 * Drive folder, makes the Phone column plain text and adds the Status menu.
 */
function setup() {
  const ss = SpreadsheetApp.getActive();
  const orders = ss.getSheetByName(ORDERS);
  orders.getRange('D2:D').setNumberFormat('@');
  orders.getRange('B2:B').setNumberFormat('dd/MM/yyyy HH:mm');
  orders.getRange('J2:J').setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInList(STATUSES, true).setAllowInvalid(false).build(),
  );
  orders.getRange('G2:G').setWrap(true);
  orders.getRange('K2:K').setWrap(true);
  const folder = rootFolder_();
  uploadKey_('PST-000000-TEST');
  console.log('Ready. Orders folder: ' + folder.getUrl());
}

/**
 * Run once (Run ▸ setupFeatured): adds a "Featured" column of tick boxes to the
 * Products tab. The active posters you tick are the home page favourites
 * (up to 8, in Position order); with none ticked, the first 8 active ones show.
 * Safe to run again: existing ticks are kept.
 */
function setupFeatured() {
  const sheet = SpreadsheetApp.getActive().getSheetByName(PRODUCTS);
  const head = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map((h) => String(h).trim().toLowerCase());
  let col = head.findIndex((h) => h.indexOf('featured') === 0) + 1;
  if (!col) {
    col = sheet.getLastColumn() + 1;
    sheet.getRange(1, col).setValue('Featured').setFontWeight('bold');
  }
  const rows = Math.max(sheet.getMaxRows() - 1, 1);
  sheet.getRange(2, col, rows, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireCheckbox().build());
  CacheService.getScriptCache().remove('catalog');
  console.log('Featured column ready (column ' + col + '). Tick the posters to show on the home page.');
}

/**
 * Run once (Run ▸ setupFrames): adds the frame sizes to Settings (a4_frame_cm
 * "23 × 30", a3_frame_cm "30 × 40") and an "Orientation" column to the
 * Products tab with a Vertical / Horizontal dropdown (empty = Vertical).
 * Safe to run again: values already there are kept.
 */
function setupFrames() {
  const ss = SpreadsheetApp.getActive();
  const settings = ss.getSheetByName(SETTINGS);
  const known = settings.getDataRange().getValues().map((r) => String(r[0]).trim());
  SETTINGS_ADD.filter(([key]) => /_frame_cm$/.test(key)).forEach(([key, value, what]) => {
    if (known.indexOf(key) < 0) settings.appendRow([key, value, what]);
  });
  const sheet = ss.getSheetByName(PRODUCTS);
  const head = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map((h) => String(h).trim().toLowerCase());
  let col = head.findIndex((h) => h.indexOf('orientation') === 0) + 1;
  if (!col) {
    col = sheet.getLastColumn() + 1;
    sheet.getRange(1, col).setValue('Orientation').setFontWeight('bold');
  }
  const rows = Math.max(sheet.getMaxRows() - 1, 1);
  sheet.getRange(2, col, rows, 1).setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInList(['Vertical', 'Horizontal'], true).setAllowInvalid(true).build(),
  );
  CacheService.getScriptCache().remove('catalog');
  console.log('Frames ready: Settings a4_frame_cm / a3_frame_cm, Products column ' + col + ' (Orientation). Empty = Vertical.');
}

/**
 * Run after adding alerts (Run ▸ testNotify): asks for the email/Telegram
 * permissions and sends a sample alert. With TELEGRAM_TOKEN set, send any
 * message to your bot first so the script can find your chat.
 */
function testNotify() {
  const props = PropertiesService.getScriptProperties();
  const token = props.getProperty('TELEGRAM_TOKEN');
  if (token && !telegramChat_(token)) {
    console.log('Telegram: open your bot in Telegram, press Start (or send "hi"), then run testNotify again.');
  }
  notify_({
    id: 'PST-000000-TEST', total: 303, lang: 'fr', source: 'test', photos: false, folderUrl: '',
    customer: { name: 'Test alert', phone: '0600000000', city: 'Rabat', address: 'This is only a test', note: '' },
    items: '1 × Majorelle · A4 = 109 MAD\n1 × Atlas Dusk · A3 = 159 MAD\nDelivery: 35 MAD',
  });
  console.log('Sent. Email to ' + (props.getProperty('NOTIFY_EMAIL') || Session.getEffectiveUser().getEmail()) +
    (token ? ' and Telegram chat ' + (props.getProperty('TELEGRAM_CHAT_ID') || '(not found yet)') : ' (Telegram not set: add TELEGRAM_TOKEN)') + '.');
}

/**
 * Run once (Run ▸ setupProducts): creates Drive "Postry products" with one
 * sub-folder per category and checks it for new photos every 10 minutes.
 */
function setupProducts() {
  const root = productsFolder_();
  CATEGORIES.forEach((name) => {
    if (!root.getFoldersByName(name).hasNext()) root.createFolder(name);
  });
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'importProducts')
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('importProducts').timeBased().everyMinutes(10).create();
  const added = importProducts();
  console.log('Ready. Drop photos in: ' + root.getUrl() + (added.length ? ' | Added now: ' + added.join(', ') : ''));
}

/**
 * Run once (Run ▸ setupAdmin), signed in as the owner. Safe to run again.
 * - Orders: adds the admin columns after Source (Language, Status updated at,
 *   Updated by, Courier, Tracking, Admin notes, Test, Status log), the new
 *   Status dropdown, Courier "Ameex" and Language (from Notes) on past orders.
 * - Team: creates the tab with you as owner (Email | Name | Role | Active).
 * - Settings: adds the owner-only cost rows and advance_amount (80) / advance_payment_info.
 * - Messages: creates the tab with the three WhatsApp templates.
 * - Flags: checks every existing order for duplicates.
 * - A daily trigger empties print zips older than 7 days.
 * - Script properties: packs the old one-per-image "shared:…" entries.
 */
function setupAdmin() {
  const packed = tidyProperties_();
  if (packed) console.log('Packed ' + packed + ' image properties into a few: Script Properties is editable again.');
  const ss = SpreadsheetApp.getActive();
  const orders = ss.getSheetByName(ORDERS);

  const head = orders.getRange(1, 1, 1, orders.getLastColumn()).getValues()[0].map(headerKey_);
  ADMIN_HEADERS.forEach((h) => {
    if (head.indexOf(headerKey_(h)) >= 0) return;
    const col = head.length + 1;
    if (col > orders.getMaxColumns()) orders.insertColumnsAfter(orders.getMaxColumns(), 1);
    orders.getRange(1, col).setValue(h).setFontWeight('bold');
    head.push(headerKey_(h));
  });

  const cols = orderCols_(orders);
  const rows = Math.max(orders.getMaxRows() - 1, 1);
  orders.getRange(2, cols.status + 1, rows, 1).setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInList(STATUSES, true).setAllowInvalid(false).build(),
  );
  orders.getRange(2, cols.statusAt + 1, rows, 1).setNumberFormat('dd/MM/yyyy HH:mm');
  orders.getRange(2, cols.tracking + 1, rows, 1).setNumberFormat('@'); // tracking numbers keep their zeros
  orders.getRange(2, cols.adminNotes + 1, rows, 1).setWrap(true);
  orders.getRange(2, cols.log + 1, rows, 1).setWrap(true);
  orders.getRange(2, cols.advDate + 1, rows, 1).setNumberFormat('dd/MM/yyyy HH:mm');
  orders.getRange(2, cols.waSent + 1, rows, 1).setNumberFormat('dd/MM/yyyy HH:mm');

  // Past orders: Courier = Ameex and Language from Notes, where still empty.
  const n = orders.getLastRow() - 1;
  if (n > 0) {
    const values = orders.getRange(2, 1, n, orders.getLastColumn()).getValues();
    const fill = (k, fn) => {
      const range = orders.getRange(2, cols[k] + 1, n, 1);
      range.setValues(values.map((r) => [String(r[0]).trim() && !String(r[cols[k]]).trim() ? fn(r) : r[cols[k]]]));
    };
    fill('courier', () => DEFAULT_COURIER);
    fill('lang', (r) => langOf_('', r[cols.notes]));
    // Tick boxes for "Advance paid" on the existing rows only (each new order
    // gets its own), so the sheet's last row stays the last order.
    orders.getRange(2, cols.advPaid + 1, n, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireCheckbox().build());
  }
  const dups = scanDuplicates_();

  let team = ss.getSheetByName(TEAM);
  if (!team) {
    team = ss.insertSheet(TEAM);
    team.getRange(1, 1, 1, 4).setValues([['Email', 'Name', 'Role', 'Active']]).setFontWeight('bold');
    team.getRange(2, 1, 1, 4).setValues([[Session.getEffectiveUser().getEmail(), 'Mohamed', 'owner', true]]);
    team.setFrozenRows(1);
    team.getRange('C2:C100').setDataValidation(
      SpreadsheetApp.newDataValidation().requireValueInList(ROLES, true).setAllowInvalid(false).build(),
    );
    team.getRange('D2:D100').setDataValidation(SpreadsheetApp.newDataValidation().requireCheckbox().build());
  }

  const settings = ss.getSheetByName(SETTINGS);
  const known = settings.getDataRange().getValues().map((r) => String(r[0]).trim());
  SETTINGS_ADD.forEach(([key, value, what]) => {
    if (known.indexOf(key) < 0) settings.appendRow([key, value, what]);
  });

  if (!ss.getSheetByName(MESSAGES)) {
    const m = ss.insertSheet(MESSAGES);
    m.getRange(1, 1, 1, 2).setValues([['Status', 'Template']]).setFontWeight('bold');
    m.getRange(2, 1, DEFAULT_MESSAGES.length, 2).setValues(DEFAULT_MESSAGES);
    m.getRange(2, 2, DEFAULT_MESSAGES.length, 1).setWrap(true);
    m.setFrozenRows(1);
  }

  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'cleanupZips')
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('cleanupZips').timeBased().everyDays(1).create();

  console.log('Admin ready. Team: ' + readTeam_().map((m) => m.email + ' (' + m.role + (m.active ? '' : ', inactive') + ')').join(', ') +
    ' | Possible duplicates flagged: ' + dups + (readSettings_().advance_payment_info ? '' : ' | advance_payment_info is empty: messages say the transfer details come in a next message'));
}

/**
 * Runs by itself when someone edits the sheet by hand: a Status changed in the
 * Orders tab is stamped (Status updated at, Updated by, Status log) like one
 * changed from /admin. Changes made by the script itself don't trigger it.
 */
function onEdit(e) {
  try {
    const range = e && e.range;
    if (!range || range.getSheet().getName() !== ORDERS) return;
    const sheet = range.getSheet();
    const cols = orderCols_(sheet);
    if (cols.statusAt < 0 || cols.statusBy < 0 || cols.log < 0) return;
    const sc = cols.status + 1;
    if (sc < range.getColumn() || sc > range.getLastColumn()) return;
    const first = Math.max(range.getRow(), 2);
    const last = Math.min(range.getLastRow(), first + 199);
    if (last < first) return;

    let who = '';
    try { who = Session.getActiveUser().getEmail(); } catch (err) { /* not shared with simple triggers */ }
    who = (who || 'someone') + ' (in the sheet)';
    const now = new Date();
    const stamp = Utilities.formatDate(now, TZ, 'yyyy-MM-dd HH:mm');
    const single = first === last && range.getNumRows() === 1;
    for (let row = first; row <= last; row++) {
      const status = String(sheet.getRange(row, sc).getValue()).trim();
      if (!String(sheet.getRange(row, cols.id + 1).getValue()).trim()) continue;
      const was = single && e.oldValue !== undefined ? String(e.oldValue) : '';
      if (single && was === status) continue;
      sheet.getRange(row, cols.statusAt + 1).setValue(now);
      sheet.getRange(row, cols.statusBy + 1).setValue(who);
      const logCell = sheet.getRange(row, cols.log + 1);
      const log = String(logCell.getValue()).trim();
      const line = stamp + ' · ' + (was ? was + ' → ' : '') + (status || '(empty)') + ' · ' + who;
      logCell.setValue(log ? log + '\n' + line : line);
    }
  } catch (err) {
    console.warn('onEdit: ' + err);
  }
}

/** Optional check after setup: logs the catalog the site will receive. */
function testCatalog() {
  CacheService.getScriptCache().remove('catalog');
  console.log(JSON.stringify(catalog_(), null, 2));
}
