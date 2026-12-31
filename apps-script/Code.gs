/**
 * Postry: web app behind the site (bound to the Postry Google Sheet).
 *
 *   GET  ?action=catalog  -> { ok, settings, products }        (cached 60 s)
 *   POST {action:'order', token, lang, customer, items, files, clientTotal, source}
 *                         -> { ok, id, total, uploadKey? }
 *   POST {action:'upload', id, key, name, data(base64)}  -> { ok }
 *   POST {action:'files', id, key}   every photo is in: their links go in the order's row -> { ok }
 *   POST {action:'step', lp, v, lang, steps}  -> { ok }     (how far visitors of an ad page get: counts only)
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
// Courier success / Courier failed: what Ameex said when the order was sent to it (auto-send).
const STATUSES = ['New', 'No answer', 'Awaiting advance', 'Confirmed', 'Courier success', 'Courier failed', 'Printing', 'Shipped', 'Delivered', 'Returned', 'Cancelled'];
const DEFAULT_COURIER = 'Ameex';

const MAX_QTY = 20;        // per cart line (same as the site)
const MAX_LINES = 40;
const MAX_GIFTS = 10;      // photo templates per order
const MAX_EYES = 6;        // Iris Family: up to 6 people
const MAX_UPLOAD_B64 = 28 * 1024 * 1024; // ~20 MB image
const TOKEN_TTL = 6 * 3600; // seconds (CacheService maximum)

// ---------------------------------------------------------------- routing

function doGet(e) {
  const action = (e && e.parameter && e.parameter.action) || '';
  try {
    if (action === 'catalog') return json_(catalog_());
    if (action === 'ready') return json_(ready_(e.parameter.ids));
    return json_({ ok: true, service: 'postry' });
  } catch (err) {
    console.error(err);
    return json_({ ok: false, error: 'server' });
  }
}

function doPost(e) {
  // Ameex status webhook: form-encoded, with ?k=<AMEEX_WEBHOOK_TOKEN> in the URL.
  if (e && e.parameter && e.parameter.k !== undefined) {
    try {
      return json_(ameexWebhook_(e));
    } catch (err) {
      console.error('Ameex webhook: ' + (err && err.code ? err.code : err));
      return json_({ ok: false, error: 'server' });
    }
  }
  let body;
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ ok: false, error: 'bad-json' });
  }
  try {
    if (body.action === 'order') return json_(order_(body));
    if (body.action === 'after') return json_(after_(body));
    if (body.action === 'upload') return json_(upload_(body));
    if (body.action === 'files') return json_(files_(body));
    if (body.action === 'step') return json_(step_(body));
    if (body.action === 'admin') return json_(admin_(body));
    return json_({ ok: false, error: 'unknown-action' });
  } catch (err) {
    console.error(err && err.stack ? err.stack : err);
    const out = { ok: false, error: err && err.code ? err.code : 'server' };
    if (err && err.detail) out.message = String(err.detail).slice(0, AMEEX_MSG_MAX); // e.g. what Ameex refused
    return json_(out);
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
  // templates: the Templates tab's choices for the photo gifts (the designs are part of the site).
  const out = { ok: true, settings: publicSettings_(settings), products, templates: readTemplates_() };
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
  const out = {};
  PUBLIC_KEYS.forEach((k) => {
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
  const started = Date.now();
  const settings = readSettings_();
  if (settings.store_open !== undefined && settings.store_open !== '' && !yes(settings.store_open)) fail_('closed');
  const res = placeOrder_(body, settings, null);
  console.log('Order ' + res.id + ' answered in ' + (Date.now() - started) + ' ms');
  return res;
}

// The customer waits for the answer to 'order', and every Google service used
// before it costs them up to a second. So only the row (and the Drive folder)
// is made first. The rest (live event, email, Telegram, the details file, the
// Ameex city) is kept in a script property and done by a second request the
// page sends without waiting for it: { action: 'after', id }. If that request
// never comes, finishPending_ does it (every 5 minutes, see ameexAutoSync).
// A page that does not ask for it (body.after) gets everything done at once.
const AFTER_PREFIX = 'after:';
const AFTER_LATE = 60000; // finishPending_ leaves younger ones to the page

function after_(body) {
  const id = String(body.id || '');
  if (!/^PST-\d{6}-[A-Z0-9]{4}$/.test(id)) fail_('invalid');
  finishOrder_(id);
  return { ok: true }; // the same answer whether there was something to do or not
}

/** Keeps what is left to do for an order. False when it can't be kept (over 9 KB): then it is done at once. */
function keepForLater_(id, job) {
  try {
    PropertiesService.getScriptProperties().setProperty(AFTER_PREFIX + id, JSON.stringify(job));
    return true;
  } catch (err) {
    return false;
  }
}

/** Does what is left for one order, once: whoever takes the property does it. */
function finishOrder_(id) {
  const props = PropertiesService.getScriptProperties();
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return false; // still kept: finishPending_ takes it
  let job = null;
  try {
    job = JSON.parse(props.getProperty(AFTER_PREFIX + id) || 'null');
    if (job) props.deleteProperty(AFTER_PREFIX + id);
  } finally {
    lock.releaseLock();
  }
  if (!job) return false;
  afterOrder_(id, job);
  return true;
}

/** Each part on its own: one that fails never stops the others. */
function afterOrder_(id, job) {
  if (job.city) {
    try { saveAmeexCity_(id, job.city); } catch (err) { console.warn('Order ' + id + ': Ameex city not saved'); }
  }
  pusherPublish_('order.created', job.live);
  try { notify_(job.alert); } catch (err) { console.error('Order ' + id + ': alert failed'); }
  if (job.folder) {
    expectFiles_(id);
    try { detailsFile_(DriveApp.getFolderById(job.folder), id, job.alert.customer, job.items, job.alert.lang); } catch (err) { console.warn('Order ' + id + ': details file not saved'); }
  }
}

/** Orders whose page closed before asking for the rest. Returns how many it finished. */
function finishPending_() {
  let n = 0;
  try {
    const all = PropertiesService.getScriptProperties().getProperties();
    Object.keys(all).filter((k) => k.indexOf(AFTER_PREFIX) === 0).forEach((k) => {
      if (Date.now() - Number(JSON.parse(all[k]).at) > AFTER_LATE && finishOrder_(k.slice(AFTER_PREFIX.length))) n++;
    });
    // Photos whose page closed before saying they were all in.
    Object.keys(all).filter((k) => k.indexOf(LINKS_PREFIX) === 0 && Date.now() - Number(all[k]) > LINKS_LATE).slice(0, 5)
      .forEach((k) => linkFiles_(k.slice(LINKS_PREFIX.length)));
  } catch (err) {
    console.warn('Orders left to finish: ' + (err && err.name || 'error'));
  }
  return n;
}

const detailsFile_ = (folder, id, customer, items, lang) =>
  folder.createFile(Utilities.newBlob(JSON.stringify({ id, customer, items, lang }, null, 2), 'application/json', '00-order-details.json'));

/** Writes the Ameex city found for a new order, unless someone chose one meanwhile. */
function saveAmeexCity_(id, city) {
  const found = ameexCityIdFor_(city);
  if (!found) return;
  withOrders_((t) => {
    if (t.cols.amxCity < 0 || !t.rows[id]) return;
    const cell = t.sheet.getRange(t.rows[id], t.cols.amxCity + 1);
    if (String(cell.getValue()).trim() === '') cell.setValue(found);
  });
}

/**
 * Writes a new order row: from the site (admin = null) or added by hand in the
 * admin (admin = { user, status, total, source }). Both use the same checks,
 * prices (priceCart), Drive folder, duplicate flags and live event. Only site
 * orders send the new-order alert and are refused while the store is closed.
 */
function placeOrder_(body, settings, admin) {
  const token = String(body.token || '').replace(/[^\w-]/g, '').slice(0, 64);
  const cache = CacheService.getScriptCache();
  if (token) {
    const seen = cache.get('tok:' + token);
    if (seen) return JSON.parse(seen); // double submit or retry: same answer, no second row
  }

  const customer = cleanCustomer_(body.customer || {});
  const templates = (Array.isArray(body.items) ? body.items : []).some((i) => i && i.type === 'template') ? readTemplates_() : [];
  settings.template_prices = templatePrices_(templates);
  const items = cleanItems_(body.items, settings, templates);
  const priced = priceCart(items, settings);
  const lang = ['fr', 'en', 'ar'].indexOf(body.lang) >= 0 ? body.lang : 'fr';
  const needsFiles = items.some((i) => i.type === 'design' || i.type === 'iris' || i.type === 'template');
  const later = !admin && body.after === true; // the page asks for the alerts itself, after the answer
  const amxCity = later ? '' : ameexCityIdFor_(customer.city); // before the lock: a read of the "Ameex cities" tab

  let res;
  let alert = null;
  let live = null;
  let folder = null;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) fail_('busy'); // the page tries again by itself
  try {
    if (token) {
      const seen = cache.get('tok:' + token);
      if (seen) return JSON.parse(seen);
    }
    // The whole tab in one read: headers, IDs already used, orders to compare with, the next free row.
    const sheet = SpreadsheetApp.getActive().getSheetByName(ORDERS);
    const all = sheet.getDataRange().getValues();
    const cols = orderColsOf_(all[0]);
    const id = newOrderId_(sheet, new Set(all.map((x) => String(x[0]))));

    let folderUrl = '';
    if (needsFiles) {
      folder = orderFolder_(id, customer.name);
      if (!later) detailsFile_(folder, id, customer, items, lang);
      folderUrl = folder.getUrl();
      cache.put('folder:' + id, folder.getId(), TOKEN_TTL);
    }

    // Added by hand: a price agreed with the customer replaces the shop price, and says so.
    const total = admin && admin.total !== null ? admin.total : priced.total;
    const notes = [
      customer.note,
      'Language: ' + { fr: 'French', en: 'English', ar: 'Arabic' }[lang],
      !admin && Number(body.clientTotal) !== priced.total && body.clientTotal !== undefined
        ? 'Check: the site showed ' + Number(body.clientTotal) + ' MAD' : '',
      admin ? 'Added in the admin by ' + admin.user.email : '',
      admin && total !== priced.total ? 'Price set by hand: ' + total + ' MAD (shop price ' + priced.total + ' MAD)' : '',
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
      total,
      'New',
      safe_(notes),
      folderUrl,
      safe_(admin ? admin.source : sourceText_(body.source)),
    ];
    // Admin columns (after Source), once setupAdmin() has added them.
    const extra = [['lang', lang], ['courier', DEFAULT_COURIER], ['itemsData', JSON.stringify(itemsData_(priced, settings))], ['advPaid', false]];
    if (amxCity) extra.push(['amxCity', amxCity]);
    if (cols.flags >= 0) {
      const dups = findDuplicates_(
        { id, time: Date.now(), row: Infinity, phone: dupPhone_(customer.phone), name: normName_(customer.name), city: normName_(customer.city), ignore: [], merged: false },
        dupEntries_(all.slice(1), cols));
      if (dups.length) extra.push(['flags', flagsText_({ possible: dups, notDup: [], merged: '' })]);
    }
    const base = row.length; // the 13 original columns; admin ones come after
    extra.forEach(([k, v]) => {
      if (cols[k] < base) return;
      while (row.length < cols[k]) row.push('');
      row[cols[k]] = v;
    });
    let shaped = null;
    if (admin) {
      // Its status as chosen, with who and when; the trigger stage marks it for auto-send like any move.
      needCols_(cols, STATUS_KEYS);
      while (row.length < sheet.getLastColumn()) row.push('');
      row[cols.status] = '';
      stampStatus_(row, cols, admin.status, admin.user.email, createdAt);
      autoMark_(row, cols, '', admin.status, autoSettings_(settings), createdAt);
    }
    const r = all.length + 1;
    sheet.getRange(r, 4).setNumberFormat('@'); // phone stays text: 06… keeps its 0
    sheet.getRange(r, 1, 1, row.length).setValues([row]);
    if (cols.advPaid >= 0) sheet.getRange(r, cols.advPaid + 1).setDataValidation(SpreadsheetApp.newDataValidation().requireCheckbox().build());
    SpreadsheetApp.flush();

    res = { ok: true, id, total };
    if (needsFiles) res.uploadKey = uploadKey_(id);
    if (admin) {
      const written = sheet.getRange(r, 1, 1, sheet.getLastColumn()).getValues()[0];
      shaped = shape_(written, orderCols_(sheet), admin.user);
      res.order = shaped;
    }
    if (!admin) alert = { id, customer, total, items: itemsText_(priced, settings), folderUrl, lang, source: sourceText_(body.source), photos: needsFiles };
    live = { id, createdAt: createdAt.toISOString() }; // nothing else: no name, phone, address or total
    if (later) res.after = keepForLater_(id, { at: Date.now(), live, alert, city: customer.city, folder: folder ? folder.getId() : '', items: folder ? items : [] });
    if (token) cache.put('tok:' + token, JSON.stringify(res), TOKEN_TTL);
  } finally {
    lock.releaseLock();
  }
  if (res.after) return res; // the page asks for the rest now: { action: 'after' }
  if (later) { // too big to keep: done now, as for a page that does not ask
    afterOrder_(res.id, { live, alert, city: customer.city, folder: folder ? folder.getId() : '', items });
    return res;
  }
  // After the lock and the row: neither can hold up or break the order.
  // Added in the admin: the other open admin pages are told, not the page that added it.
  if (folder) expectFiles_(res.id);
  if (live) pusherPublish_('order.created', live, admin ? body.socketId : undefined);
  if (alert) notify_(alert);
  return res;
}

const MANUAL_STATUSES = ['New', 'No answer', 'Awaiting advance', 'Confirmed'];
const MANUAL_SOURCES = ['WhatsApp', 'Instagram', 'Facebook', 'TikTok', 'Phone call', 'In person', 'Other'];

/**
 * op addOrder (owner and staff): an order taken by hand (WhatsApp, a call…).
 * { customer, items, lang, status, source, total, token }. Same checks and
 * prices as the site; total (optional) replaces the shop price and is noted.
 * Allowed while the store is closed. Returns { id, total, order, uploadKey }.
 */
function adminAddOrder_(user, body) {
  const settings = readSettings_();
  const status = MANUAL_STATUSES.indexOf(body.status) >= 0 ? body.status : 'New';
  const source = MANUAL_SOURCES.indexOf(body.source) >= 0 ? body.source : 'Other';
  let total = null;
  if (body.total !== undefined && body.total !== null && String(body.total).trim() !== '') {
    total = Number(String(body.total).replace(',', '.'));
    if (!isFinite(total) || total < 0 || total > 100000) fail_('invalid');
    total = Math.round(total * 100) / 100;
  }
  return placeOrder_(body, settings, { user, status, total, source: source + ' (added in the admin)' });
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
// While the customer fills in the form, the page asks for the posters of the cart
// to be read (?action=ready&ids=a,b): the order then finds them here for a few
// minutes and does not wait for the whole Products tab. Prices and "store open"
// are always read from the sheet.
const READY_SECONDS = 180;

function ready_(ids) {
  const want = new Set(String(ids || '').split(',').filter(Boolean).slice(0, MAX_LINES));
  const values = {};
  if (want.size) readProducts_().forEach((p) => { if (want.has(p.id)) values['ready:' + p.id] = JSON.stringify(p); });
  if (Object.keys(values).length) CacheService.getScriptCache().putAll(values, READY_SECONDS);
  return { ok: true };
}

/** { id: poster } for an order: kept by ready_, or the Products tab when one of them is not. */
function productsFor_(ids) {
  const out = {};
  if (!ids.length) return out;
  try {
    const got = CacheService.getScriptCache().getAll(ids.map((id) => 'ready:' + id));
    ids.forEach((id) => { if (got['ready:' + id]) out[id] = JSON.parse(got['ready:' + id]); });
    if (ids.every((id) => out[id])) return out;
  } catch (err) { /* the tab, then */ }
  readProducts_().forEach((p) => (out[p.id] = p));
  return out;
}

function cleanItems_(raw, settings, templates) {
  if (!Array.isArray(raw) || raw.length === 0) fail_('empty');
  if (raw.length > MAX_LINES) fail_('invalid');
  const qty = (q) => Math.min(MAX_QTY, Math.max(1, Math.floor(Number(q) || 1)));
  const size = (s) => (s === 'a3' ? 'a3' : 'a4');
  const products = productsFor_(raw.filter((it) => it && it.type === 'catalog').map((it) => String(it.id)));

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
    if (it.type === 'template') {
      const id = String(it.id || '');
      if (!TEMPLATE_ID.test(id)) fail_('invalid');
      const row = (templates || []).filter((t) => t.id === id)[0];
      if (row && !row.active) fail_('unavailable'); // switched off in the admin
      return {
        type: 'template', id, name: (row && row.name) || text_(it.name, 60) || id, size: size(it.size), qty: qty(it.qty),
        orient: 'portrait', theme: text_(it.theme, 40), message: multiline_(it.message, 300), year: text_(it.year, 4),
        photos: Math.min(40, Math.max(0, Math.floor(Number(it.photos) || 0))),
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
  const maxUploads = Number(settings.max_uploads) || 20;
  if (designs > maxUploads) fail_('too-many-designs');
  if (items.filter((i) => i.type === 'template').length > MAX_GIFTS) fail_('too-many-designs');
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
  if (l.type === 'template') return 'Photo gift: ' + l.name + ' · ' + frame() + (l.theme ? ' · ' + l.theme : '');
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
      name: l.type === 'catalog' || l.type === 'template' ? l.name : l.type === 'design' ? 'Custom design' : IRIS_NAMES[l.format],
      size: l.type === 'iris' ? 'A5' : l.size.toUpperCase(),
      qty: l.qty, unit: l.unit, total: l.total, label: lineLabel_(l, s),
    };
    // Posters: how the print hangs and the frame's outside size, for the print queue.
    if (l.type !== 'iris') { d.orient = ORIENT_WORD[l.orient] || 'vertical'; d.cm = frameCm_(l.size, l.orient, s); if (l.mat) d.mat = true; }
    if (l.type === 'catalog') { d.id = l.id; if (l.image) d.image = l.image; }
    if (l.type === 'iris') { d.eyes = l.eyes; d.format = l.format; }
    if (l.type === 'template') {
      d.id = l.id;
      d.photos = l.photos;
      if (l.theme) d.theme = l.theme;
      if (l.message) d.message = l.message; // shown in the order panel, to check the spelling
      if (l.year) d.year = l.year;
    }
    return d;
  });
}

function sourceText_(s) {
  if (!s || typeof s !== 'object') return 'direct';
  const label = text_(s.label, 120) || 'direct';
  const extra = ['utm_content', 'utm_term'].filter((k) => s[k]).map((k) => k.replace('utm_', '') + ': ' + text_(s[k], 80));
  if (s.template) extra.push('template: ' + text_(s.template, 60));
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
  finishPending_();
  // Looking through Drive, translating and reading pictures take from seconds to a
  // minute: outside the lock, which new orders wait for. Only the writing takes it.
  const sheet = SpreadsheetApp.getActive().getSheetByName(PRODUCTS);
  const colsOf = (rows) => {
    const head = rows[0].map((h) => String(h).trim().toLowerCase());
    const col = (start) => head.findIndex((h) => h.indexOf(start) === 0);
    return { head, image: col('image'), position: col('position') };
  };
  // Files already in the sheet, by Drive file id (any link style).
  const knownIn = (rows, c) => new Set(rows.slice(1).map((r) => driveId_(r[c.image])).filter(Boolean));
  const before = sheet.getDataRange().getValues();
  const known = knownIn(before, colsOf(before));

  const root = productsFolder_();
  const sources = [{ folder: root, category: '' }];
  const subs = root.getFolders();
  while (subs.hasNext()) {
    const f = subs.next();
    sources.push({ folder: f, category: f.getName().trim() });
  }

  const found = [];
  sources.forEach((src) => {
    const files = src.folder.getFiles();
    while (files.hasNext()) {
      const file = files.next();
      const fileId = file.getId();
      if (known.has(fileId)) continue;
      if (!/^image\//.test(file.getMimeType())) continue;
      const fr = titleFromFile_(file.getName());
      if (!fr) continue;
      known.add(fileId);
      try {
        file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
        markShared_(fileId);
      } catch (err) {
        console.warn('Could not share ' + file.getName() + ': ' + err);
      }
      found.push({ fileId, url: file.getUrl(), fr, en: translate_(fr, 'en'), ar: translate_(fr, 'ar'), category: src.category });
    }
  });

  const added = [];
  if (found.length) {
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(20000)) return []; // the next run adds them
    try {
      // Read again: the tab may have changed during the search (another run, the admin).
      const rows = sheet.getDataRange().getValues();
      const c = colsOf(rows);
      const now = knownIn(rows, c);
      const ids = productIdsUsed_(); // every ID ever given (Products, its archive, the register): never reused
      let position = rows.slice(1).reduce((m, r) => Math.max(m, Number(r[c.position]) || 0), 0);
      found.filter((p) => !now.has(p.fileId)).forEach((p) => {
        const id = newProductId_(p.fr, ids);
        registerProductIds_([id]);
        position += 1;
        sheet.appendRow(c.head.map((h) => {
          if (h.indexOf('active') === 0) return false; // unticked: the owner approves each poster first
          if (h.indexOf('id') === 0) return id;
          if (h.indexOf('name en') === 0) return safe_(p.en);
          if (h.indexOf('name fr') === 0) return safe_(p.fr);
          if (h.indexOf('name ar') === 0) return safe_(p.ar);
          if (h.indexOf('category') === 0) return safe_(p.category);
          if (h.indexOf('image') === 0 && h !== 'image hash') return p.url;
          if (h.indexOf('position') === 0) return position;
          return '';
        }));
        added.push(p.fr + (p.category ? ' (' + p.category + ')' : ''));
      });
      SpreadsheetApp.flush();
    } finally {
      lock.releaseLock();
    }
  }

  if (added.length) {
    CacheService.getScriptCache().remove('catalog');
    notifyProducts_(added);
  }
  hashProducts_(60000); // pictures of older posters, for the duplicate check (a minute a run)
  return added;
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

function translate_(text, to, from) {
  try {
    return LanguageApp.translate(text, from || 'fr', to) || text;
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

/** A new order ID. `taken`: the IDs already read from the sheet (else each try looks there). */
function newOrderId_(sheet, taken) {
  const day = Utilities.formatDate(new Date(), TZ, 'yyMMdd');
  for (let tries = 0; tries < 10; tries++) {
    let tail = '';
    for (let i = 0; i < 4; i++) tail += ID_CHARS.charAt(Math.floor(Math.random() * ID_CHARS.length));
    const id = 'PST-' + day + '-' + tail;
    if (!(taken ? taken.has(id) : sheet.getRange('A:A').createTextFinder(id).matchEntireCell(true).findNext())) return id;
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

  if (/^\d+-print-/i.test(name)) fail_('invalid'); // print files are only made in the admin
  if (/^\d{2}-project\.json$/.test(name)) {
    if (data.length > 200000) fail_('too-large');
    folder.createFile(Utilities.newBlob(cleanProjectJson_(Utilities.base64Decode(data)), 'application/json', name));
    return { ok: true };
  }
  const mime = /^image\/(jpeg|png|webp|heic)$/.test(body.mime) ? body.mime : 'image/jpeg';
  folder.createFile(Utilities.newBlob(Utilities.base64Decode(data), mime, name));
  return { ok: true };
}

// ---------------------------------------------------------------- the photos' links, in the order's row

// "Design files" cell: the order's Drive folder, then one line per photo:
//   https://drive.google.com/drive/folders/…
//   1 · A4 · 23 × 30 cm · vertical · edge to edge · × 2 · https://drive.google.com/file/d/…/view
// The page asks for it once its photos are in. If it was closed before that,
// finishPending_ writes what did arrive. The files stay private in Drive.
const LINKS_PREFIX = 'links:';
const LINKS_LATE = 10 * 60000;

function files_(body) {
  const id = String(body.id || '');
  if (!/^PST-\d{6}-[A-Z0-9]{4}$/.test(id) || String(body.key || '') !== uploadKey_(id)) fail_('bad-key');
  linkFiles_(id);
  return { ok: true }; // nothing of the order goes back to the page
}

/** Remembers that an order waits for photos. */
const expectFiles_ = (id) => PropertiesService.getScriptProperties().setProperty(LINKS_PREFIX + id, String(Date.now()));

const fileUrl_ = (id) => 'https://drive.google.com/file/d/' + id + '/view';

function linkFiles_(id) {
  const sheet = ordersSheet_();
  const cols = orderCols_(sheet);
  const row = rowsById_(sheet, cols)[id];
  if (row && cols.files >= 0) {
    // Drive is read before the lock: it must not hold up new orders.
    const r = sheet.getRange(row, 1, 1, sheet.getLastColumn()).getValues()[0];
    const lines = itemsOf_(r, cols, {});
    const found = uploadsOf_(id, lines);
    const text = [String(r[cols.files] || '').split('\n')[0]];
    const links = [];
    lines.forEach((d, i) => found[i].forEach((f, k) => {
      const url = fileUrl_(f.file.getId());
      const what = d.type === 'design' ? [d.size, d.cm ? d.cm + ' cm' : '', d.orient, d.cm ? (d.mat ? 'white margin' : 'edge to edge') : '', '× ' + d.qty] : [d.name, 'eye ' + (k + 1)];
      const start = text.join('\n').length + 1;
      const line = [i + 1].concat(what.filter(Boolean), url).join(' · ');
      text.push(line);
      links.push({ start: start + line.length - url.length, end: start + line.length, url });
    }));
    if (links.length) {
      withOrders_((t) => {
        if (!t.rows[id]) return;
        const cell = t.sheet.getRange(t.rows[id], t.cols.files + 1);
        const all = text.join('\n');
        try {
          const rich = SpreadsheetApp.newRichTextValue().setText(all);
          if (/^https:/.test(text[0])) rich.setLinkUrl(0, text[0].length, text[0]);
          links.forEach((l) => rich.setLinkUrl(l.start, l.end, l.url));
          cell.setRichTextValue(rich.build());
        } catch (err) {
          cell.setValue(all); // the same text, without clickable links
        }
      });
    }
  }
  PropertiesService.getScriptProperties().deleteProperty(LINKS_PREFIX + id);
}

/**
 * The customer's files of each line of an order: [[{ file, name }], …], [] for
 * the lines without any. Each Drive folder is listed once, however many photos.
 */
function uploadsOf_(orderId, lines) {
  const folders = {};
  const inFolder = (id) => {
    if (!folders[id]) {
      folders[id] = [];
      try {
        const it = folderFor_(id).getFiles();
        while (it.hasNext()) { const f = it.next(); folders[id].push({ file: f, name: f.getName() }); }
        folders[id].sort((x, y) => (x.name < y.name ? -1 : 1));
      } catch (err) { /* no folder: no files */ }
    }
    return folders[id];
  };
  return lines.map((d) => {
    if (d.type !== 'design' && d.type !== 'iris') return [];
    const prefix = String(d.pos).padStart(2, '0') + '-';
    return named_(orderId, d, inFolder(d.from || orderId).filter((f) => f.name.indexOf(prefix) === 0).map((f) => f.file));
  });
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
//   op 'updateStatuses' { changes:[{orderId, status, noAuto?}] } -> { results:[{orderId, ok, order|error}] }
//   op 'whatsappSent' { id }                     -> { order }
//   op 'advanceReceived' { id, amount? }         -> { order }   (and moves it to Confirmed)
//   op 'notDuplicate' { id, of }                 -> { orders }
//   op 'merge' { id, into }  (owner)             -> { orders }
//   op 'itemFiles' { id, index }                 -> { files:[{name, size, id}] }
//   op 'orderPhotos' { id, thumbs? }             -> { lines:[{index, files}] } or { thumbs:{fileId: data URL} }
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
  // Ameex (setupAmeex): what the parcel asks the customer to pay, and the courier's own status.
  'COD amount', 'Courier status', 'Courier status code', 'Courier color', 'Courier updated at',
  // The Ameex city of the order: set when the order comes in (its city in the "Ameex cities"
  // tab), and by each send (the city the parcel went to). Used first by the next send.
  'Ameex city id',
  // Auto-send (ameexAuto): when the admin moved the order into the trigger stage (cleared once
  // it is sent, fails or leaves the stage), and why Ameex refused it (Courier failed).
  'Auto send', 'Courier failure',
  // No answer: when to call the customer back.
  'Call back at',
  // Owner: the order's costs, frozen when it becomes Delivered or Returned (JSON).
  'Cost snapshot',
];
// Settings rows setupAdmin() adds when missing: [key, value, what it does].
const SETTINGS_ADD = [
  ['advance_amount', 80, 'Advance the customer sends after the WhatsApp confirmation (MAD). 0 = no advance'],
  ['advance_payment_info', '', 'Where to send the advance (bank, RIB, CashPlus…): goes into the WhatsApp confirmation message'],
  ['a4_frame_cm', '23 × 30', 'Outside size of the A4 frame in cm, short side first (a horizontal frame swaps them)'],
  ['a3_frame_cm', '30 × 40', 'Outside size of the A3 frame in cm, short side first (a horizontal frame swaps them)'],
  ['ameex_auto_send', 'FALSE', 'TRUE: an order moved to ameex_auto_stage in the admin goes to Ameex by itself, 10 s later (Undo meanwhile)'],
  ['template_price_a4', 0, 'Price of an A4 photo gift (template) in MAD. 0 = the same prices as the posters'],
  ['template_price_a3', 0, 'Price of an A3 photo gift (template) in MAD. 0 = the same prices as the posters'],
  ['template_free_delivery', 'TRUE', 'TRUE: an order with a photo gift is delivered free'],
  ['templates_open', 'FALSE', 'TRUE: the photo gifts are on the shop. FALSE: hidden (the owner can still try them)'],
  ['ameex_auto_stage', 'Confirmed', 'The stage that sends an order to Ameex when ameex_auto_send is TRUE (Confirmed or Printing)'],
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
  cod: ['cod amount', -1], cStatus: ['courier status', -1], cCode: ['courier status code', -1],
  cColor: ['courier color', -1], cAt: ['courier updated at', -1], amxCity: ['ameex city id', -1],
  autoQ: ['auto send', -1], cFail: ['courier failure', -1], callBack: ['call back at', -1],
  costSnap: ['cost snapshot', -1],
};

const headerKey_ = (h) => String(h).trim().toLowerCase().replace(/\s*\(.*\)\s*$/, '').replace(/\s+/g, ' ');

function orderCols_(sheet) {
  const last = sheet.getLastColumn();
  return orderColsOf_(last ? sheet.getRange(1, 1, 1, last).getValues()[0] : []);
}

/** The same from a header row already read. */
function orderColsOf_(headers) {
  const head = headers.map(headerKey_);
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
  if (op === 'addOrder') return adminAddOrder_(user, body);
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
  if (op === 'orderPhotos') return adminOrderPhotos_(user, body);
  if (op === 'fileChunk') return adminFileChunk_(user, body);
  // Photo gifts: a file of the project, saved in the order's folder (owner and staff).
  if (op === 'giftFile') return liveUpdated_(user, body, adminGiftFile_(user, body));
  // Photo templates (owner): on or off, order, featured, category, prices.
  if (op === 'templates') return adminTemplates_(user);
  if (op === 'templateSave') return adminTemplateSave_(user, body);
  if (op === 'templateShop') return adminTemplateShop_(user, body);
  if (op === 'buildZip') return adminBuildZip_(user, body);
  if (op === 'zipChunk') return adminZipChunk_(user, body);
  if (op === 'publishCatalog') return adminPublishCatalog_(user);
  // Ameex: the summary to check, sending the parcel, its status now.
  if (op === 'ameexPrepare') return adminAmeexPrepare_(user, body);
  if (op === 'ameexSend') return liveUpdated_(user, body, adminAmeexSend_(user, body));
  if (op === 'ameexRefresh') return liveUpdated_(user, body, adminAmeexRefresh_(user, body));
  // Bulk: the review table for many orders, then up to 20 parcels a call.
  if (op === 'ameexPrepareMany') return adminAmeexPrepareMany_(user, body);
  if (op === 'ameexSendMany') return liveUpdated_(user, body, adminAmeexSendMany_(user, body));
  // Auto-send: after the page's 10-second Undo window, up to 20 orders a call.
  if (op === 'ameexAuto') return liveUpdated_(user, body, adminAmeexAuto_(user, body));
  // Settings (owner): every row of the Settings tab, saved one changed row at a time, with a log.
  if (op === 'settings') return adminSettings_(user);
  if (op === 'saveSettings') return adminSaveSettings_(user, body);
  if (op === 'settingsLog') return adminSettingsLog_(user, body);
  // Products (owner and staff; delete: owner).
  if (op === 'products') return adminProducts_(user);
  if (op === 'productSave') return adminProductSave_(user, body);
  if (op === 'productMove') return adminProductMove_(user, body);
  if (op === 'productDelete') return adminProductDelete_(user, body);
  if (op === 'productTranslate') return adminProductTranslate_(user, body);
  if (op === 'productCheck') return adminProductCheck_(user, body);
  if (op === 'productUpload') return adminProductUpload_(user, body);
  if (op === 'productAdd') return adminProductAdd_(user, body);
  // Profit and expenses (owner).
  if (op === 'profit') return adminProfit_(user, body);
  if (op === 'analytics') return adminAnalytics_(user, body);
  if (op === 'targetSave') return adminTargetSave_(user, body);
  if (op === 'expenses') return adminExpenses_(user);
  if (op === 'expenseSave') return adminExpenseSave_(user, body);
  if (op === 'expenseActive') return adminExpenseActive_(user, body);
  if (op === 'expenseChange') return adminExpenseChange_(user, body);
  if (op === 'expenseOverride') return adminExpenseOverride_(user, body);
  if (op === 'recalcCost') return liveUpdated_(user, body, adminRecalcCost_(user, body));
  if (op === 'frameReused') return liveUpdated_(user, body, adminFrameReused_(user, body));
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
  const costs = owner ? costRates_(readSettings_()) : null;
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
    // Auto-send to Ameex (Settings): the page starts the 10-second Undo window with it.
    autoSend: autoSettings_(s),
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
/**
 * A DH amount from a cell. A cell with a date format hands back a Date for
 * 220 (07/08/1900): read its day number back (days since 30/12/1899).
 */
function amountOf_(v) {
  if (v && typeof v === 'object' && typeof v.getTime === 'function') {
    const base = new Date(1899, 11, 30).getTime();
    return Math.round((v.getTime() - base) / 864000) / 100 || 0;
  }
  return Number(v) || 0;
}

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
    files: /^https:\/\//.test(str('files')) ? str('files').split(/\s/)[0] : '', // the folder; a line per photo may follow it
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
    // Ameex: the COD amount sent with the parcel (null: none sent), and its status there.
    codAmount: str('cod') === '' ? null : amountOf_(get('cod')),
    courierStatus: str('cStatus'),
    courierCode: str('cCode'),
    courierColor: cssColor_(str('cColor')),
    courierAt: isoOf_(get('cAt')),
    ameexCityId: str('amxCity'),
    // Auto-send: queued since (the admin moved it into the trigger stage), Ameex's refusal, call back time.
    autoQueued: isoOf_(get('autoQ')),
    courierFailure: str('cFail'),
    callBack: isoOf_(get('callBack')),
  };
  const products = ctx && ctx.products;
  o.lines = itemsOf_(r, cols, products).map((d) => {
    const p = d.type === 'catalog' && products ? products[String(d.id || d.name || '').toLowerCase()] || products[String(d.name || '').toLowerCase()] : null;
    const image = d.image || (p && p.imageLink) || '';
    return Object.assign({
      pos: d.pos, type: d.type, name: d.name, size: d.size, qty: d.qty, total: d.total, label: d.label,
      orient: d.orient || '', cm: d.cm || '', mat: d.mat === true,
      thumb: d.type === 'catalog' && image ? imageUrl_(image).replace(/=w\d+$/, '=w400') : '',
      // The print file in Drive (Open file / Download in the order panel).
      image: d.type === 'catalog' ? image : '',
      from: d.from || '',
      // Photo gifts: the message (to check the spelling), and since when the print file is in the folder.
    }, d.type === 'template' ? { id: d.id, theme: d.theme || '', message: d.message || '', year: d.year || '', photos: d.photos || 0, print: d.print || '' } : {});
  });
  // Flags: duplicates found when the order arrived (Flags column), minus the
  // pairs marked "Not a duplicate", plus "test" in the name or address.
  const fl = parseFlags_(get('flags'));
  o.flags = [];
  if (/\btest/i.test(o.address) || /\btest/i.test(o.name)) o.flags.push({ type: 'test-like' });
  const dups = fl.possible.filter((x) => fl.notDup.indexOf(x) < 0);
  if (dups.length && !fl.merged) o.flags.push({ type: 'duplicate', refs: dups });
  o.mergedInto = fl.merged;
  if (costs) {
    // Owner only: frozen costs once Delivered / Returned, else today's (as if delivered).
    const m = orderMoney_(o, cols.costSnap >= 0 ? readSnap_(get('costSnap')) : null, o.lines, costs);
    o.money = m;
    o.cost = m.cost;
    o.profit = m.profit;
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
  // No answer: when to call back ('' clears it).
  if (body.callBack !== undefined) {
    const v = String(body.callBack || '').trim();
    const d = v ? new Date(v) : null;
    if (d && (isNaN(d) || Math.abs(d.getTime() - Date.now()) > 366 * 86400000)) fail_('invalid');
    ch.callBack = d || '';
  }
  // Fixing an order Ameex refused (Courier failed): the phone, the address, the Ameex city.
  if (body.phone !== undefined) {
    ch.phone = normalizePhone_(body.phone);
    if (!ch.phone) fail_('ameex-phone');
  }
  if (body.address !== undefined) {
    ch.address = safe_(text_(body.address, 300));
    if (ch.address.length < 3) fail_('invalid');
  }
  if (body.ameexCityId !== undefined) {
    ch.amxCity = text_(body.ameexCityId, 20);
    if (ch.amxCity && !ameexCities_().byId[ch.amxCity]) fail_('ameex-city');
  }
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
      before[cols.status] = ch.status;
      if (ch.tracking !== undefined) before[cols.tracking] = ch.tracking;
      autoMark_(before, cols, was, ch.status, autoSettings_(), now).forEach((k) => set(k, before[cols[k]]));
      if (freezeCost_(before, cols, ch.status, user.email, now)) set('costSnap', before[cols.costSnap]);
    }
    if (ch.phone !== undefined) sheet.getRange(row, cols.phone + 1).setNumberFormat('@'); // 06… keeps its 0
    ['tracking', 'courier', 'adminNotes', 'test', 'advPaid', 'advAmount', 'advDate', 'callBack', 'phone', 'address', 'amxCity'].forEach((k) => {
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
  const o = orderFromRow_(r, cols, user.role === 'owner' ? costRatesNow_() : null, ctx || { products: productsIndex_() });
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

// ---------------------------------------------------------------- auto-send marks
// With ameex_auto_send TRUE, an order the admin moves into the trigger stage
// (one status change, a drag, a bulk "Move to", "Advance received") gets the
// time in "Auto send": the page sends it after its 10-second Undo window, and
// ameexAutoSync (every 5 minutes) sends the ones a closed page left behind.
// A status typed in the sheet never gets the mark: it is not sent by itself.

const AUTO_STAGES = ['Confirmed', 'Printing'];

/** { on, stage } from the Settings tab (stage: Confirmed unless set to another allowed one). */
function autoSettings_(settings) {
  const s = settings || readSettings_();
  const stage = String(s.ameex_auto_stage || '').trim();
  return { on: yes(s.ameex_auto_send), stage: AUTO_STAGES.indexOf(stage) >= 0 ? stage : 'Confirmed' };
}

/**
 * After a status change made from the admin (was -> next), in a row's values:
 * the "Auto send" time is set when the order enters the trigger stage with no
 * parcel yet (auto-send on), and cleared when it leaves the stage; a courier
 * failure is cleared once the order leaves Courier failed. Returns the keys
 * changed (columns that exist only).
 */
function autoMark_(r, cols, was, next, auto, now) {
  const keys = [];
  if (cols.autoQ >= 0) {
    const enters = auto.on && next === auto.stage && was !== auto.stage && !String(cols.tracking >= 0 ? r[cols.tracking] || '' : '').trim();
    const v = enters ? now : next === auto.stage ? r[cols.autoQ] : '';
    if (v !== r[cols.autoQ] && String(v) !== String(r[cols.autoQ])) { r[cols.autoQ] = v; keys.push('autoQ'); }
  }
  if (cols.cFail >= 0 && next !== 'Courier failed' && String(r[cols.cFail] || '').trim()) { r[cols.cFail] = ''; keys.push('cFail'); }
  return keys;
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
  const quiet = {}; // noAuto: an Undo on the page; moving back never marks the order for auto-send
  list.forEach((c) => {
    const id = cleanId_(c && c.orderId);
    if (STATUSES.indexOf(c.status) < 0) fail_('invalid');
    next[id] = c.status; // the last change of an order wins
    quiet[id] = c.noAuto === true;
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
    const auto = autoSettings_();
    const extra = {};
    const changed = found.filter((id) => {
      const r = block[t.rows[id] - top];
      const was = String(r[t.cols.status] || '').trim();
      if (!stampStatus_(r, t.cols, next[id], user.email, now)) return false;
      autoMark_(r, t.cols, was, next[id], quiet[id] ? { on: false, stage: auto.stage } : auto, now).forEach((k) => (extra[k] = true));
      if (freezeCost_(r, t.cols, next[id], user.email, now)) extra.costSnap = true;
      return true;
    });
    const keys = STATUS_KEYS.concat(Object.keys(extra));
    try {
      keys.forEach((k) => t.sheet.getRange(top, t.cols[k] + 1, height, 1).setValues(block.map((r) => [r[t.cols[k]]])));
    } catch (err) {
      // A row in between holds a value the Status dropdown refuses (typed by hand):
      // write only the rows that changed, one by one.
      console.warn('updateStatuses: block write refused, writing row by row');
      changed.forEach((id) => keys.forEach((k) => t.sheet.getRange(t.rows[id], t.cols[k] + 1).setValue(block[t.rows[id] - top][t.cols[k]])));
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
    const was = String(o.r[t.cols.status]).trim();
    if (EARLY_STATUSES.indexOf(was) >= 0) {
      stampStatus_(o.r, t.cols, 'Confirmed', user.email, now);
      keys.push.apply(keys, STATUS_KEYS);
      keys.push.apply(keys, autoMark_(o.r, t.cols, was, 'Confirmed', autoSettings_(), now));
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
    const auto = autoSettings_();
    const extra = {};
    const changed = [];
    const skipped = {};
    found.forEach((id) => {
      const r = block[t.rows[id] - top];
      if (yes(r[t.cols.advPaid])) { skipped[id] = true; return; }
      r[t.cols.advPaid] = true;
      r[t.cols.advAmount] = amount;
      r[t.cols.advDate] = now;
      const was = String(r[t.cols.status]).trim();
      if (EARLY_STATUSES.indexOf(was) >= 0 && stampStatus_(r, t.cols, 'Confirmed', user.email, now)) {
        autoMark_(r, t.cols, was, 'Confirmed', auto, now).forEach((k) => (extra[k] = true));
      }
      changed.push(id);
    });
    const keys = ADVANCE_KEYS.concat(STATUS_KEYS, Object.keys(extra));
    if (changed.length) {
      try {
        keys.forEach((k) => t.sheet.getRange(top, t.cols[k] + 1, height, 1).setValues(block.map((r) => [r[t.cols[k]]])));
      } catch (err) {
        // A row in between holds a value a dropdown refuses (typed by hand): only the changed rows, one by one.
        console.warn('advanceReceived: block write refused, writing row by row');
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
  const costs = costRates_(readSettings_());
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
  settings.template_prices = templatePrices_(readTemplates_());
  const products = productsIndex_();
  return withOrders_((t) => {
    needCols_(t.cols, ['flags', 'itemsData', 'adminNotes'].concat(STATUS_KEYS));
    const a = orderRow_(t, into);
    const b = orderRow_(t, id);
    if (parseFlags_(b.r[t.cols.flags]).merged) fail_('invalid'); // already merged
    const lines = itemsOf_(a.r, t.cols, products)
      .concat(itemsOf_(b.r, t.cols, products).map((d) => Object.assign({}, d, { from: d.from || id })));
    if (!lines.length) fail_('invalid');
    const priced = priceCart(lines.map((d) => ({ type: d.type, id: d.id, size: String(d.size || 'A4').toLowerCase(), qty: d.qty, eyes: d.eyes || 1 })), settings);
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

const extOf_ = (name) => { const m = String(name).match(/\.(jpe?g|png|webp|heic|pdf|tiff?)$/i); return m ? '.' + m[1].toLowerCase() : '.jpg'; };

/**
 * The files of one order line, named PST-261207-V8V3_A4_Wanted-Nami.jpg
 * (…_white-margin.jpg when the customer chose a white margin inside the frame):
 * the product's picture for a catalog poster; the customer's uploads (saved
 * as "NN-…" in the order's Drive folder) for a custom design or an Iris.
 */
function lineFiles_(orderId, d) {
  const base = fileBase_(orderId, d);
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
  // A photo gift prints from its rendered print file (made in the admin): none yet, nothing to print.
  if (d.type === 'template') {
    const png = newestNamed_(folder, prefix + 'print-' + d.size + '.png') || newestNamed_(folder, prefix + 'print-' + d.size + '.pdf');
    return png ? [{ file: png, name: base + extOf_(png.getName()) }] : [];
  }
  const found = [];
  const it = folder.getFiles();
  while (it.hasNext()) {
    const f = it.next();
    if (f.getName().indexOf(prefix) === 0) found.push(f);
  }
  found.sort((x, y) => (x.getName() < y.getName() ? -1 : 1));
  return named_(orderId, d, found);
}

const fileBase_ = (orderId, d) => orderId + '_' + (d.size || 'A4') + '_' + fileSlug_(d.name) + (d.mat ? '_white-margin' : '');

/** The customer's files of a line, with the names they are downloaded under. */
const named_ = (orderId, d, found) => found.map((f, k) => ({
  file: f,
  name: fileBase_(orderId, d) + (d.type === 'iris' ? '_eye' + (k + 1) : found.length > 1 ? '_' + (k + 1) : '') + extOf_(f.getName()),
}));

/** The files of line `index` of an order, checked against the sheet. */
function orderLineFiles_(id, index, all) {
  const sheet = ordersSheet_();
  const cols = orderCols_(sheet);
  const row = rowsById_(sheet, cols)[id];
  if (!row) fail_('not-found');
  const r = sheet.getRange(row, 1, 1, sheet.getLastColumn()).getValues()[0];
  const d = itemsOf_(r, cols, productsIndex_())[Math.floor(Number(index))];
  if (!d) fail_('not-found');
  return all && d.type === 'template' ? giftFiles_(id, d) : lineFiles_(id, d);
}

function adminItemFiles_(user, body) {
  const files = orderLineFiles_(cleanId_(body.id), body.index, true);
  // id: the Drive file, for Open file / Download in the order panel (the uploads have no link in the sheet).
  return { ok: true, files: files.map((f) => Object.assign({ name: f.name, size: f.file.getSize(), id: f.file.getId() }, f.kind ? { kind: f.kind } : {})) };
}

/**
 * op orderPhotos (owner and staff): the customer's photos of an order, all at
 * once: { lines: [{ index, files: [{ id, name, size }] }] }. With thumbs: true,
 * { thumbs: { fileId: small picture } }: the files are private, so the page
 * can't ask Drive for them itself.
 */
function adminOrderPhotos_(user, body) {
  const id = cleanId_(body.id);
  const sheet = ordersSheet_();
  const cols = orderCols_(sheet);
  const row = rowsById_(sheet, cols)[id];
  if (!row) fail_('not-found');
  const lines = itemsOf_(sheet.getRange(row, 1, 1, sheet.getLastColumn()).getValues()[0], cols, {});
  const found = uploadsOf_(id, lines);
  if (!body.thumbs) {
    return { ok: true, lines: found.map((l, index) => ({ index, files: l.map((f) => ({ id: f.file.getId(), name: f.name, size: f.file.getSize() })) })).filter((l, i) => lines[i].type === 'design' || lines[i].type === 'iris') };
  }
  const thumbs = {};
  found.forEach((l) => l.forEach((f) => {
    try {
      const b = f.file.getThumbnail();
      if (b) thumbs[f.file.getId()] = 'data:' + (b.getContentType() || 'image/png') + ';base64,' + Utilities.base64Encode(b.getBytes());
    } catch (err) { /* Drive has not made it yet: the page keeps its icon */ }
  }));
  return { ok: true, thumbs };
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
  const files = orderLineFiles_(cleanId_(body.id), body.index, true);
  // By id when the page gives one: the list may have changed since it was read.
  const f = body.fileId ? files.filter((x) => x.file.getId() === String(body.fileId))[0] : files[Math.floor(Number(body.file) || 0)];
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
  try { cleanupUploads_(); } catch (err) { console.warn('Upload chunks not cleaned (' + (err && err.name || 'error') + ')'); }
  return n;
}

/**
 * Print queue download: every file of the given orders (Confirmed, advance
 * paid), optionally one size (A4, A3, A5 = Iris), in zips of up to 40 MB in
 * Drive "Postry print zips". A poster ordered twice is in the zip twice
 * (_1of2, _2of2); Iris photos once.
 */
/**
 * The print queue: advance paid, and Courier success (Ameex has the parcel),
 * or Confirmed while auto-send is off. Same rule as printQueue in src/lib/admin.js.
 */
// Statuses a parcel sent to Ameex moves on from (to Courier success). Printing and later stay as they are.
const BEFORE_COURIER = ['', 'New', 'No answer', 'Awaiting advance', 'Confirmed', 'Courier failed'];

/** Same rule as inPrintQueue in src/lib/admin.js. advance: the Settings amount (0: none asked, none needed). */
function inPrintQueue_(r, cols, auto, advance) {
  const status = String(r[cols.status]).trim();
  // Confirmed waits for Ameex first when auto-send fires at Confirmed; with the trigger at Printing it is printed first.
  const ok = status === 'Courier success' || (status === 'Confirmed' && !(auto.on && (auto.stage || 'Confirmed') === 'Confirmed'));
  return ok && (cols.advPaid < 0 || advance === 0 || yes(r[cols.advPaid]));
}

function adminBuildZip_(user, body) {
  const ids = (Array.isArray(body.ids) ? body.ids : []).slice(0, 400).map(cleanId_);
  if (!ids.length) fail_('invalid');
  const size = ['A4', 'A3', 'A5'].indexOf(body.size) >= 0 ? body.size : '';
  const selected = body.selected === true;
  const settings = readSettings_();
  const auto = autoSettings_(settings);
  const advance = advanceAmount_(settings);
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
    // The print queue's orders, or any order the team selected on the board ("Download print files").
    if (!selected && !inPrintQueue_(r, cols, auto, advance)) return missing.push({ orderId: id, name: 'not in the print queue' });
    itemsOf_(r, cols, products).forEach((d) => {
      if (size && d.size !== size) return;
      const files = lineFiles_(id, d);
      if (!files.length) return missing.push({ orderId: id, name: d.name + ' ' + d.size + (d.type === 'template' ? ' (render its print file first)' : '') });
      const copies = d.type === 'iris' ? 1 : Math.max(1, Number(d.qty) || 1);
      files.forEach((f) => {
        for (let k = 1; k <= copies; k++) {
          entries.push({ file: f.file, size: f.file.getSize(), name: copies > 1 ? f.name.replace(/(\.\w+)$/, '_' + k + 'of' + copies + '$1') : f.name });
        }
      });
    });
  });
  if (!entries.length) return { ok: true, parts: [], missing, files: 0 };
  // Several photos of one order can carry the same name: a zip would keep only the last one.
  const used = {};
  entries.forEach((e) => {
    const base = e.name;
    for (let n = 2; used[e.name]; n++) e.name = base.replace(/(\.\w+)$/, '_' + n + '$1');
    used[e.name] = true;
  });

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
      .concat((res.results || []).filter((x) => x.order).map((x) => x.order)); // auto-send: failed ones moved too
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

// ---------------------------------------------------------------- AMEEX (courier)
// Parcels go to Ameex from the admin, and their status comes back on its own.
//
//   op ameexPrepare { id }  -> the summary to check (receiver, phone, city, address,
//                              product, comment, COD) and Ameex's cities
//   op ameexSend { id, receiver, phone, cityId, address, product, comment, cod, confirmZero? }
//                           -> { order }: the parcel code goes in Tracking, Courier = Ameex,
//                              the amount in "COD amount", a line in the Status log
//   op ameexRefresh { id }  -> { order }: Ameex's status now
//   op ameexPrepareMany { ids }   -> { cities, parcels }: the bulk review table (problems per order)
//   op ameexSendMany { parcels }  -> { results }: up to 20 parcels, each as one ameexSend
//   Webhook (doPost with ?k=AMEEX_WEBHOOK_TOKEN): a signal only. The posted status
//   is never trusted (Apps Script cannot read Ameex's signature header): the
//   parcel's real status is fetched from Ameex, then saved.
//   ameexSync (every 30 min): MassTracking of every Ameex parcel not finished yet.
//
// Keys live in Script Properties only (never sent to the page, logged or in the repo):
//   AMEEX_API_ID, AMEEX_API_KEY   the account's keys (a key starting with test_ = sandbox)
//   AMEEX_MODE                    sandbox (the default) or live
//   AMEEX_WEBHOOK_TOKEN           the k= of the webhook URL (16+ characters)
//   AMEEX_TEST_API_ID / AMEEX_TEST_API_KEY   once live: the sandbox keys for orders marked Test
// Orders marked Test always go to the sandbox. A live key is never used in
// sandbox mode, and a test_ key never sends a real parcel.
//
// Our order Status only changes through the "Ameex statuses" tab (Ameex code ->
// our status), only forward (Confirmed → Printing → Shipped → Delivered / Returned),
// and never on a Cancelled order.

const AMEEX_BASE = 'https://api.ameex.app/customer';
const AMEEX_CITIES = 'Ameex cities';
const AMEEX_STATUSES = 'Ameex statuses';
const AMEEX_CHECK = 'Ameex check';
const AMEEX_BATCH = 100; // codes per MassTracking call (Ameex's maximum)
const AMEEX_PER_MIN = 50; // Ameex allows 60 calls a minute: keep a margin
const DONE_STATUSES = ['Delivered', 'Returned', 'Cancelled'];
// Ameex's "Remboursé": Ameex paid the COD to the shop. Our status stays; the admin shows "Paid by Ameex".
const AMEEX_PAID = 'REFUNDED';
const PAYOUT_DAYS = 45; // a Delivered parcel is followed this long for Ameex's payout

/**
 * Does the 30-min check still need this Ameex order? Not once Returned or
 * Cancelled; once Delivered, until Ameex marks the COD paid (REFUNDED) or
 * PAYOUT_DAYS after the order was marked Delivered.
 */
function ameexFollow_(r, cols, now) {
  const status = String(r[cols.status]).trim();
  if (DONE_STATUSES.indexOf(status) < 0) return true;
  if (status !== 'Delivered' || String(r[cols.cCode]).trim().toUpperCase() === AMEEX_PAID) return false;
  const at = cols.statusAt >= 0 ? asDate_(r[cols.statusAt]) : null;
  return !at || now - at.getTime() < PAYOUT_DAYS * 86400000;
}
const AMEEX_KEYS = ['cod', 'cStatus', 'cCode', 'cColor', 'cAt'];
// How far an order is along; Ameex only ever moves it further (Courier success -> Shipped ->
// Delivered / Returned). Courier failed has no rank: Ameex never touches it.
const COURIER_RANK = { New: 0, 'No answer': 0, 'Awaiting advance': 0, Confirmed: 1, 'Courier success': 1.5, Printing: 2, Shipped: 3, Delivered: 4, Returned: 4 };

// Same list as src/data/cities.js (tests/ameex.test.mjs checks they agree).
const SITE_CITIES = [
  ['Agadir', 'أكادير'], ['Ait Melloul', 'أيت ملول'], ['Al Hoceïma', 'الحسيمة'], ['Azrou', 'أزرو'], ['Béni Mellal', 'بني ملال'],
  ['Benslimane', 'بنسليمان'], ['Berkane', 'بركان'], ['Berrechid', 'برشيد'], ['Bouskoura', 'بوسكورة'], ['Casablanca', 'الدار البيضاء'],
  ['Chefchaouen', 'شفشاون'], ['Dakhla', 'الداخلة'], ['Dar Bouazza', 'دار بوعزة'], ['El Jadida', 'الجديدة'], ['Errachidia', 'الرشيدية'],
  ['Essaouira', 'الصويرة'], ['Fès', 'فاس'], ['Fnideq', 'الفنيدق'], ['Fquih Ben Salah', 'الفقيه بن صالح'], ['Guelmim', 'كلميم'],
  ['Ifrane', 'إفران'], ['Inezgane', 'إنزكان'], ['Kénitra', 'القنيطرة'], ['Khémisset', 'الخميسات'], ['Khénifra', 'خنيفرة'],
  ['Khouribga', 'خريبكة'], ['Ksar El Kébir', 'القصر الكبير'], ['Laâyoune', 'العيون'], ['Larache', 'العرائش'], ['Martil', 'مرتيل'],
  ['Marrakech', 'مراكش'], ['Meknès', 'مكناس'], ['Mohammedia', 'المحمدية'], ['Nador', 'الناظور'], ['Ouarzazate', 'ورزازات'],
  ['Oujda', 'وجدة'], ['Rabat', 'الرباط'], ['Safi', 'آسفي'], ['Saïdia', 'السعيدية'], ['Salé', 'سلا'],
  ['Settat', 'سطات'], ['Sidi Kacem', 'سيدي قاسم'], ['Sidi Slimane', 'سيدي سليمان'], ['Skhirat', 'الصخيرات'], ['Tanger', 'طنجة'],
  ['Taroudant', 'تارودانت'], ['Taza', 'تازة'], ['Témara', 'تمارة'], ['Tétouan', 'تطوان'], ['Tiznit', 'تيزنيت'],
  ['Youssoufia', 'اليوسفية'],
];

// Other spellings of the same city, written as cityKey_ gives them.
const CITY_ALIASES = {
  casa: 'casablanca', darelbeida: 'casablanca', darbeida: 'casablanca', fez: 'fes', tangier: 'tanger', tanja: 'tanger',
  marakesh: 'marakech', marakch: 'marakech', aiun: 'layune', aaiun: 'layune', layun: 'layune', tetuan: 'tetuan', tetwan: 'tetuan',
  sala: 'sale', sla: 'sale', jadida: 'jadida', hoceima: 'hoceima', husaima: 'hoceima', ksarkebir: 'ksarelkebir', ksarlkbir: 'ksarelkebir',
  fkihbensaleh: 'fquihbensalah', fkihbensalah: 'fquihbensalah', fquihbensaleh: 'fquihbensalah', asfi: 'safi', mogador: 'esauira',
  gulimine: 'guelmim', gulmim: 'guelmim', chauen: 'chefchauen', chefchauen: 'chefchauen', mohamedia: 'mohamedia',
  benimelal: 'benimelal', kenitra: 'kenitra', benslimane: 'benslimane', berechid: 'berechid',
  // Ameex's own spellings (its city list, 2026-12-13)
  berchid: 'berechid', ifran: 'ifrane', inzegane: 'inezgane', uarzazat: 'uarzazate', warzazat: 'uarzazate', warzazate: 'uarzazate',
  sidisliman: 'sidislimane',
};

/**
 * "Al Hoceïma", "el hoceima", "الحسيمة" -> the same key: case, accents,
 * articles, spaces, ou/u, double letters and a note in brackets
 * ("Azrou(reg meknes)") ignored.
 */
function cityKey_(v) {
  let k = String(v === undefined || v === null ? '' : v).replace(/\([^)]*\)/g, ' ').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  k = k.replace(/[ً-ٰٟـ]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');
  k = k.replace(/[^a-z0-9ء-ي]+/g, ' ').trim();
  k = k.replace(/^(el|al|ad|ar|as|at|ed|er|es|ez) /, '').replace(/^ال/, '');
  k = k.replace(/ /g, '').replace(/ou/g, 'u').replace(/(.)\1+/g, '$1');
  return CITY_ALIASES[k] || k;
}

function ameexMode_() {
  return String(PropertiesService.getScriptProperties().getProperty('AMEEX_MODE') || '').trim().toLowerCase() === 'live' ? 'live' : 'sandbox';
}

/** The keys for a sandbox or a live call. Keys that don't fit the mode are refused. */
function ameexKeys_(sandbox) {
  const p = PropertiesService.getScriptProperties();
  const get = (k) => String(p.getProperty(k) || '').trim();
  const live = ameexMode_() === 'live';
  let id;
  let key;
  if (sandbox) {
    id = get('AMEEX_TEST_API_ID');
    key = get('AMEEX_TEST_API_KEY');
    if (!key && !live) { id = get('AMEEX_API_ID'); key = get('AMEEX_API_KEY'); }
    if (!id || !key) fail_('ameex-not-set');
    if (key.indexOf('test_') !== 0) fail_('ameex-key-mode'); // never a real parcel for a test
  } else {
    if (!live) fail_('ameex-key-mode');
    id = get('AMEEX_API_ID');
    key = get('AMEEX_API_KEY');
    if (!id || !key) fail_('ameex-not-set');
    if (key.indexOf('test_') === 0) fail_('ameex-key-mode');
  }
  return { id, key };
}

// Live Add only: the sender ("Business" in Ameex's own parcel form), sent under
// every name it may have, all in the one request (never one try per name).
const AMEEX_SENDER_FIELDS = ['business', 'business_id', 'expediteur', 'expediteur_id', 'sender', 'sender_id'];

/** The live sender: AMEEX_BUSINESS_ID, else AMEEX_API_ID (the same number at Ameex). '' if neither is set. */
function ameexBusinessId_() {
  const p = PropertiesService.getScriptProperties();
  return String(p.getProperty('AMEEX_BUSINESS_ID') || '').trim() || String(p.getProperty('AMEEX_API_ID') || '').trim();
}

/**
 * A live Add that Ameex refused, added under what is already in the "Ameex
 * check" tab: when, the order, Ameex's message, the field names sent (never
 * their values: the customer and the ids stay out) and Ameex's whole answer.
 * Best effort: never in the way of the refusal reaching the dialog.
 */
function ameexLogRefusal_(id, message, res, fields) {
  try {
    const ss = SpreadsheetApp.getActive();
    const tab = ss.getSheetByName(AMEEX_CHECK) || ss.insertSheet(AMEEX_CHECK);
    if (tab.getLastRow() < 1) tab.getRange(1, 1, 1, 3).setValues([['Step', 'Result', 'Details']]).setFontWeight('bold');
    const answer = JSON.stringify(res && res.data !== undefined ? res.data : null);
    tab.getRange(tab.getLastRow() + 1, 1, 1, 3).setValues([[
      'Live Add refused · ' + Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm') + ' · ' + id,
      String(message).slice(0, 500),
      ('HTTP ' + (res ? res.code : '?') + ' · fields sent: ' + fields.join(', ') + ' · answer: ' + answer).slice(0, 45000),
    ]]);
  } catch (e) {
    console.warn('Ameex check tab: the refusal could not be written');
  }
}

/** A parcel or order goes to the sandbox: marked Test, a sandbox code, or the sandbox mode. */
const ameexSandbox_ = (test, code) => test || /^SBX-/i.test(String(code || '')) || ameexMode_() !== 'live';
const isAmeex_ = (courier) => /^\s*ameex\s*$/i.test(String(courier || ''));

/** Now, in ms (a function so the tests can hold the clock still). */
function ameexNow_() { return Date.now(); }

/**
 * At most AMEEX_PER_MIN calls to Ameex per clock minute, counted across every
 * execution (the bulk send runs one Apps Script call per 20 parcels, back to
 * back): the count lives in the cache. Over it, this waits for the next minute.
 */
function ameexRate_() {
  const cache = CacheService.getScriptCache();
  const now = ameexNow_();
  let win = Math.floor(now / 60000);
  let n = Number(cache.get('ameexMin:' + win)) || 0;
  if (n >= AMEEX_PER_MIN) {
    Utilities.sleep((win + 1) * 60000 - now + 250);
    win += 1;
    n = Number(cache.get('ameexMin:' + win)) || 0;
  }
  try { cache.put('ameexMin:' + win, String(n + 1), 180); } catch (e) { /* best effort */ }
}

/**
 * One call to Ameex. form: sent form-encoded. Returns { code, data }. Throws
 * ameex-auth (keys refused), ameex-busy (rate limit), ameex-down (no answer).
 * Ameex's refusals (4xx with a message) come back as they are: see ameexError_.
 */
function ameexFetch_(method, path, form, sandbox) {
  const k = ameexKeys_(sandbox);
  ameexRate_(); // 60 calls a minute at most (Ameex's limit), for all executions together
  const opts = {
    method, muteHttpExceptions: true, followRedirects: true,
    headers: { 'C-Api-Id': k.id, 'C-Api-Key': k.key, Accept: 'application/json' },
  };
  if (form) opts.payload = form;
  const where = path.replace(/\/ParcelCode\/.*$/, '/ParcelCode/…');
  let res;
  try {
    res = UrlFetchApp.fetch(AMEEX_BASE + path, opts);
  } catch (err) {
    console.warn('Ameex ' + where + ': not reached');
    fail_('ameex-down');
  }
  const code = res.getResponseCode();
  let data = null;
  try { data = JSON.parse(res.getContentText() || 'null'); } catch (err) { /* not JSON */ }
  if ((data && data.login === 'error') || code === 401 || code === 403) fail_('ameex-auth');
  if (code === 429) fail_('ameex-busy');
  if (code >= 500 || data === null) {
    console.warn('Ameex ' + where + ': HTTP ' + code);
    fail_('ameex-down');
  }
  // Ameex says which side answered (api.sandbox): a sandbox call answered by live, or the reverse, stops here.
  const api = ameexApi_(data);
  if (api !== data && api.sandbox !== undefined && api.sandbox !== null && api.sandbox !== '' &&
    /^(1|true)$/i.test(String(api.sandbox)) !== !!sandbox) {
    console.warn('Ameex ' + where + ': answered from the ' + (sandbox ? 'live' : 'sandbox') + ' side');
    fail_('ameex-key-mode');
  }
  return { code, data };
}

/** Ameex's envelope { login, api: { type, msg, …, sandbox } } -> api. An answer without it stays as it is. */
function ameexApi_(data) {
  return data && typeof data === 'object' && !Array.isArray(data) && data.api && typeof data.api === 'object' && !Array.isArray(data.api) ? data.api : data;
}

/** A message field as text ('' for nothing: empty, false, [] or {}). */
function ameexText_(v) {
  if (v === undefined || v === null || v === false || v === 0) return '';
  if (v === true) return 'error';
  if (typeof v === 'object') return (Array.isArray(v) ? v.length : Object.keys(v).length) ? JSON.stringify(v) : '';
  return String(v).trim();
}

const AMEEX_MSG_MAX = 1000; // Ameex's refusal message reaches the dialog whole (up to this)

// Envelope fields that say how the call went, not what it returned.
const AMEEX_META = /^(type|msg|message|error|errors|sandbox|status|success|login)$/i;

/**
 * Ameex's refusal message, or null when the call worked.
 * Envelope { login, api: { … } }:
 *  - api.type present (the sandbox): "success" under HTTP 400 works, anything else is refused;
 *  - no api.type (live): HTTP 400+, an error/errors field, status "error" or
 *    success false are refused; a msg/message alone, with nothing else in the
 *    answer, is a refusal too. A msg next to real content ("Colis créé" with
 *    the parcel code) is not: calling that a refusal could send a parcel twice.
 */
function ameexError_(res) {
  const d = res.data;
  const api = ameexApi_(d);
  const flag = (v) => /^(error|fail|failed|ko|false)$/i.test(String(v));
  if (api !== d) {
    const type = ameexText_(api.type).toLowerCase();
    const inData = api.data && typeof api.data === 'object' && !Array.isArray(api.data) ? api.data : {};
    const said = ameexText_(api.msg) || ameexText_(api.message) || ameexText_(inData.msg) || ameexText_(inData.message);
    const wrong = ameexText_(api.error) || ameexText_(api.errors) || ameexText_(inData.error) || ameexText_(inData.errors);
    const out = (m) => String(m).slice(0, AMEEX_MSG_MAX);
    if (type) {
      if (type === 'success' && res.code < 400) return null;
      return out(said || wrong || 'Ameex answered "' + type + '"');
    }
    if (res.code >= 400) return out(said || wrong || 'HTTP ' + res.code);
    if (wrong) return out(wrong === 'error' && said ? said : wrong);
    if (flag(api.status) || api.success === false || flag(api.success)) return out(said || 'Ameex answered "' + ameexText_(api.status || 'error') + '"');
    const content = Object.keys(api).some((k) => !AMEEX_META.test(k) && ameexText_(api[k]) !== '' &&
      !(k.toLowerCase() === 'code' && /^\d{3}$/.test(String(api[k]))));
    if (said && !content) return out(said);
    return null;
  }
  const bad = res.code >= 400 || (d && typeof d === 'object' && !Array.isArray(d) &&
    (flag(d.api) || flag(d.status) || d.success === false || d.error === true || (typeof d.error === 'string' && d.error)));
  if (!bad) return null;
  const pickMsg = (o) => (o && typeof o === 'object' ? pick_(o, ['message', 'msg', 'error', 'errors', 'detail']) : '');
  let m = pickMsg(d) || pickMsg(d && d.data);
  if (m && typeof m === 'object') m = JSON.stringify(m);
  return String(m || 'HTTP ' + res.code).slice(0, AMEEX_MSG_MAX);
}

/** Ameex refused: its message goes to the page (detail); its whole answer (raw) only to the sandbox check. */
function ameexFail_(message, raw, code) {
  const err = new Error(code || 'ameex-refused');
  err.code = code || 'ameex-refused';
  if (message) err.detail = message;
  if (raw !== undefined) Object.defineProperty(err, 'raw', { value: raw, enumerable: false });
  throw err;
}

// ---------------------------------------------------------------- Ameex answers
// Ameex's answers are read by key name, whatever their nesting, so a field
// moved or renamed in their API needs no change here.

function lowKeys_(o) {
  const out = {};
  Object.keys(o || {}).forEach((k) => (out[k.toLowerCase()] = o[k]));
  return out;
}

/** The first non-empty value among these keys (any case). */
function pick_(o, names) {
  const l = lowKeys_(o);
  for (let i = 0; i < names.length; i++) {
    const v = l[names[i]];
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return '';
}

/** The list in an answer: itself, its data/list/…, or an object's entries ({ "12": "Rabat" } -> [{ _key, _value }]). */
function listOf_(data, depth) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object' || (depth || 0) > 3) return [];
  const l = lowKeys_(data);
  const keys = ['data', 'list', 'result', 'results', 'items', 'cities', 'villes', 'statuts', 'statuses', 'parcels'];
  for (let i = 0; i < keys.length; i++) {
    if (l[keys[i]] && typeof l[keys[i]] === 'object') return listOf_(l[keys[i]], (depth || 0) + 1);
  }
  return Object.keys(data)
    .filter((k) => !/^(api|login|type|sandbox|status|success|message|msg|code|count|total)$/i.test(k))
    .map((k) => (data[k] && typeof data[k] === 'object' ? Object.assign({ _key: k }, data[k]) : { _key: k, _value: data[k] }));
}

/** Object keyed by id/code -> entries with _key ({ "1": { id: 1, name } } -> [{ _key: "1", id: 1, name }]). */
function entriesOf_(box) {
  if (Array.isArray(box)) return box;
  return Object.keys(box).map((k) => (box[k] && typeof box[k] === 'object' ? Object.assign({ _key: k }, box[k]) : { _key: k, _value: box[k] }));
}

/** Cities answer ({ api: { cities: { "1": { id: 1, name: "Marrakech" } } } }) -> [{ id, name }]. */
function ameexCityList_(data) {
  const api = ameexApi_(data);
  const box = api && typeof api === 'object' ? api.cities || (api.data && typeof api.data === 'object' ? api.data.cities : null) : null;
  const list = box && typeof box === 'object' ? entriesOf_(box) : listOf_(api);
  return list.map((c) => (c && typeof c === 'object'
    ? { id: String(pick_(c, ['id', 'city_id', 'ville_id', 'city', '_key'])).trim(), name: String(pick_(c, ['name', 'ville', 'nom', 'city_name', 'ville_name', 'label', 'title', '_value'])).trim() }
    : { id: '', name: '' }))
    .filter((c) => c.id && c.name && typeof c.name === 'string');
}

/**
 * Statuses answer ({ api: { data: { status: { DELIVERED: { type, name, color } } } } })
 * -> [{ code, name, color, type }].
 */
function ameexStatusList_(data) {
  const api = ameexApi_(data);
  const inner = api && typeof api === 'object' ? (api.data && typeof api.data === 'object' && api.data.status) || api.status : null;
  if (inner && typeof inner === 'object' && !Array.isArray(inner)) {
    return Object.keys(inner).map((code) => {
      const v = inner[code];
      const o = v && typeof v === 'object' ? v : { name: v };
      return { code: String(code).trim(), name: String(pick_(o, ['name', 'label']) || code).trim(), color: cssColor_(pick_(o, ['color', 'colour'])), type: String(o.type || '').trim() };
    }).filter((x) => x.code);
  }
  return listOf_(api).map((s) => {
    if (!s || typeof s !== 'object') return null;
    const code = String(pick_(s, ['code', 'statut', 'status', 'key', 'slug', 'id', '_key'])).trim();
    const name = String(pick_(s, ['name', 'label', 'statut_name', 'status_name', 'nom', 'title', 'text', '_value'])).trim();
    return code ? { code, name: name || code, color: cssColor_(pick_(s, ['color', 'colour', 'statut_color', 'status_color', 'bg', 'background'])) } : null;
  }).filter(Boolean);
}

const NOT_A_STATUS = /^(success|ok|error|fail|failed|ko|true|false|\d{3})$/i;
const CODE_FIELDS = ['code', 'parcel_code', 'parcel-code', 'parcelcode', 'code_parcel', 'tracking', 'tracking_number', 'barcode'];

/**
 * The part of an answer about one parcel: the value under a key equal to its
 * code, or the object whose code field is its code (Mass answers hold many
 * parcels: another parcel's history must never be read as this one's).
 */
function aboutCode_(data, code) {
  const want = String(code || '').toUpperCase();
  if (!want) return data;
  const seen = [data];
  for (let i = 0; i < seen.length && i < 3000; i++) {
    const o = seen[i];
    if (!o || typeof o !== 'object') continue;
    if (i > 0 && !Array.isArray(o) && String(pick_(o, CODE_FIELDS) || '').toUpperCase() === want) return o;
    const keys = Object.keys(o);
    for (let j = 0; j < keys.length; j++) {
      if (keys[j].toUpperCase() === want && o[keys[j]] && typeof o[keys[j]] === 'object') return o[keys[j]];
      seen.push(o[keys[j]]);
    }
  }
  return data;
}

let AMEEX_KNOWN = null; // this execution: the status codes of the Ameex statuses tab

/** The status codes Ameex uses (from the tab), to tell a status from any other field. Empty before setupAmeex. */
function ameexKnown_() {
  if (!AMEEX_KNOWN) AMEEX_KNOWN = Object.keys(ameexStatusMap_());
  return AMEEX_KNOWN;
}

/** "2026-12-13 10:05:00", "13/12/2026 10:05", ISO, 1797190350 (seconds) or ms -> ms, or NaN. */
function whenMs_(v) {
  const s = String(v === undefined || v === null ? '' : v).trim();
  if (/^\d{9,10}$/.test(s)) return +s * 1000;
  if (/^\d{12,13}$/.test(s)) return +s;
  let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) return new Date(+m[3], +m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)).getTime();
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)).getTime();
  return NaN;
}

/**
 * A parcel's status in a Tracking / MassTracking / MassInfo / Add answer.
 * The nearest object (outside lists) with a status and, when it says one,
 * this code wins; else, in a status history, the latest entry (by date, else
 * the last one). With the statuses tab filled in, only Ameex's own codes
 * count as a status. -> { code, status, name, color } or null.
 */
function ameexParcelInfo_(data, code, known) {
  const codes = known || ameexKnown_();
  const want = String(code || '').toUpperCase();
  const queue = [{ o: aboutCode_(ameexApi_(data), code), list: false, n: 0 }];
  const fromLists = [];
  for (let i = 0; i < queue.length && i < 3000; i++) {
    const { o, list } = queue[i];
    if (!o || typeof o !== 'object') continue;
    if (!Array.isArray(o)) {
      let st = pick_(o, ['statut', 'status', 'parcel_statut', 'statut_code', 'status_code', 'last_statut', 'last_status']);
      let name = pick_(o, ['statut_name', 'status_name', 'statut_label', 'status_label', 'statut_text']);
      let color = pick_(o, ['statut_color', 'status_color', 'color']);
      const sub = pick_(o, ['statut_s_name', 'status_s_name', 'sub_statut_name', 'sub_status_name']);
      if (st && typeof st === 'object' && !Array.isArray(st)) { // { status: { code, name, color } }
        name = name || pick_(st, ['name', 'label', 'nom']);
        color = color || pick_(st, ['color', 'colour']);
        st = pick_(st, ['code', 'key', 'slug', 'id']);
      }
      const c = String(pick_(o, CODE_FIELDS) || '').toUpperCase();
      const s0 = typeof st === 'object' ? '' : String(st).trim();
      const ok = s0 !== '' && !NOT_A_STATUS.test(s0) && (!codes.length || codes.indexOf(s0.toUpperCase()) >= 0) && (!want || !c || c === want);
      if (ok) {
        const subName = sub && typeof sub !== 'object' ? String(sub).trim() : '';
        const nm = String(name || '').trim();
        const info = { code: c || want, status: s0, name: nm && subName && subName !== nm ? nm + ' · ' + subName : nm, color: cssColor_(color) };
        if (!list) return info;
        fromLists.push({ info, at: whenMs_(pick_(o, ['sorting_time', 'time', 'time_str', 'u_time', 'date', 'created_at', 'updated_at', 'datetime', 'date_time', 'at'])), n: i });
      }
    }
    Object.keys(o).forEach((k) => queue.push({ o: o[k], list: list || Array.isArray(o) }));
  }
  if (!fromLists.length) return null;
  const dated = fromLists.every((x) => !isNaN(x.at));
  fromLists.sort((a, b) => (dated ? a.at - b.at : 0) || a.n - b.n);
  return fromLists[fromLists.length - 1].info;
}

/** The new parcel's code in an Add answer ('' if none): api.data first, then the rest. */
function ameexNewCode_(data) {
  const api = ameexApi_(data);
  const known = ameexKnown_();
  const queue = [api && api.data, api];
  for (let i = 0; i < queue.length && i < 2000; i++) {
    const o = queue[i];
    if (!o || typeof o !== 'object') continue;
    if (!Array.isArray(o)) {
      const c = String(pick_(o, CODE_FIELDS) || '').trim();
      if (/^[A-Za-z0-9][\w-]{3,40}$/.test(c) && !NOT_A_STATUS.test(c) && known.indexOf(c.toUpperCase()) < 0) return c;
    }
    Object.keys(o).forEach((k) => queue.push(o[k]));
  }
  return '';
}

/** "#2ecc71", "rgb(…)", "green" -> itself; anything else -> '' (it goes into a style attribute). */
function cssColor_(v) {
  const s = String(v === undefined || v === null ? '' : v).trim();
  if (/^#?[0-9a-f]{3}([0-9a-f]{3})?([0-9a-f]{2})?$/i.test(s)) return s.charAt(0) === '#' ? s : '#' + s;
  if (/^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*(0|1|0?\.\d+)\s*)?\)$/i.test(s)) return s;
  if (/^[a-z]{3,20}$/i.test(s)) return s.toLowerCase();
  return '';
}

// ---------------------------------------------------------------- cities

/**
 * The Ameex cities tab: A Our city | B Ameex id | C Ameex name, then (E, F)
 * every Ameex city. An empty B is a city to fill in: type its Ameex id, or
 * its name in C. -> { byId, all, ours: { cityKey: { id, name } } }
 */
function ameexCities_() {
  const sheet = SpreadsheetApp.getActive().getSheetByName(AMEEX_CITIES);
  if (!sheet) fail_('ameex-not-set-up');
  const rows = sheet.getDataRange().getValues().slice(1);
  const all = [];
  const byId = {};
  const byKey = {};
  rows.forEach((r) => {
    const id = String(r[4] === undefined ? '' : r[4]).trim();
    const name = String(r[5] === undefined ? '' : r[5]).trim();
    if (!id || !name || byId[id]) return;
    const c = { id, name };
    all.push(c);
    byId[id] = c;
    if (!byKey[cityKey_(name)]) byKey[cityKey_(name)] = c;
  });
  const ours = {};
  rows.forEach((r) => {
    const our = String(r[0] || '').trim();
    if (!our) return;
    const id = String(r[1] === undefined ? '' : r[1]).trim();
    const c = byId[id] || byKey[cityKey_(r[2])];
    if (c) ours[cityKey_(our)] = c;
  });
  return { byId, byKey, all, ours };
}

/** An order's city -> the Ameex city, or null: the tab first, then the same name in Ameex's list. */
function ameexCityFor_(city, idx) {
  const k = cityKey_(city);
  if (!k) return null;
  if (idx.ours[k]) return idx.ours[k];
  if (idx.byKey[k]) return idx.byKey[k];
  const site = SITE_CITIES.filter((c) => cityKey_(c[0]) === k || cityKey_(c[1]) === k)[0];
  if (site) return idx.ours[cityKey_(site[0])] || idx.byKey[cityKey_(site[0])] || idx.byKey[cityKey_(site[1])] || null;
  return null;
}

/**
 * For a new order: the Ameex city id of the city typed at checkout, from the
 * "Ameex cities" tab ('' before setupAmeex, or when it has no match). Never
 * throws: the order comes first.
 */
function ameexCityIdFor_(city) {
  try {
    if (!SpreadsheetApp.getActive().getSheetByName(AMEEX_CITIES)) return '';
    const c = ameexCityFor_(city, ameexCities_());
    return c ? c.id : '';
  } catch (e) {
    return '';
  }
}

/** The order's Ameex city: the id saved on the order if Ameex still has it, else its city name matched. */
function ameexOrderCity_(r, cols, idx) {
  const saved = cols.amxCity >= 0 ? String(r[cols.amxCity] === undefined ? '' : r[cols.amxCity]).trim() : '';
  if (saved && idx.byId[saved]) return idx.byId[saved];
  return ameexCityFor_(r[cols.city], idx);
}

/** Our cities (the site's list, then the other cities typed in orders) matched to Ameex's: [[our, id, name]]. */
function matchCities_(ameex, extra) {
  const byKey = {};
  ameex.forEach((c) => { const k = cityKey_(c.name); if (k && !byKey[k]) byKey[k] = c; });
  const seen = {};
  const out = [];
  SITE_CITIES.concat((extra || []).map((n) => [n, ''])).forEach(([fr, ar]) => {
    const k = cityKey_(fr);
    if (!k || seen[k]) return;
    seen[k] = true;
    const c = byKey[k] || (ar ? byKey[cityKey_(ar)] : null);
    out.push([fr, c ? c.id : '', c ? c.name : '']);
  });
  return out;
}

/** Fetches Ameex's cities and (re)writes the tab. Ids filled in by hand are kept. Returns the unmatched cities. */
function ameexSetupCities_() {
  const res = ameexFetch_('get', '/Delivery/Cities', null, ameexMode_() !== 'live');
  const err = ameexError_(res);
  if (err !== null) ameexFail_(err);
  const ameex = ameexCityList_(res.data);
  if (!ameex.length) fail_('ameex-no-cities');
  const ss = SpreadsheetApp.getActive();
  const sheet = ss.getSheetByName(AMEEX_CITIES) || ss.insertSheet(AMEEX_CITIES);
  const before = {};
  sheet.getDataRange().getValues().slice(1).forEach((r) => {
    const our = String(r[0] || '').trim();
    if (our && (String(r[1]).trim() || String(r[2]).trim())) before[cityKey_(our)] = [String(r[1]).trim(), String(r[2]).trim()];
  });
  const orders = ordersSheet_();
  const cols = orderCols_(orders);
  const typed = orders.getLastRow() > 1 ? orders.getRange(2, cols.city + 1, orders.getLastRow() - 1, 1).getValues().map((r) => String(r[0]).trim()).filter(Boolean) : [];
  const rows = matchCities_(ameex, typed).map(([our, id, name]) => {
    const kept = before[cityKey_(our)];
    return kept && !id ? [our, kept[0], kept[1]] : [our, id, name];
  });
  rows.sort((a, b) => (!!a[1] === !!b[1] ? 0 : a[1] ? 1 : -1)); // the ones to fill in first
  const height = Math.max(rows.length, ameex.length) + 1;
  const grid = [];
  for (let i = 0; i < height; i++) {
    const a = i === 0 ? ['Our city', 'Ameex id', 'Ameex name'] : rows[i - 1] || ['', '', ''];
    const b = i === 0 ? ['All Ameex cities: id', 'name'] : ameex[i - 1] ? [ameex[i - 1].id, ameex[i - 1].name] : ['', ''];
    grid.push([a[0], a[1], a[2], '', b[0], b[1]]);
  }
  if (sheet.getLastRow() > 0) sheet.getRange(1, 1, Math.max(sheet.getLastRow(), 1), 6).setValues(
    Array.from({ length: Math.max(sheet.getLastRow(), 1) }, () => ['', '', '', '', '', '']));
  sheet.getRange(1, 2, height, 1).setNumberFormat('@');
  sheet.getRange(1, 5, height, 1).setNumberFormat('@');
  sheet.getRange(1, 1, height, 6).setValues(grid);
  sheet.getRange(1, 1, 1, 6).setFontWeight('bold');
  sheet.setFrozenRows(1);
  return rows.filter((r) => !r[1] && !r[2]).map((r) => r[0]);
}

// ---------------------------------------------------------------- statuses

// What each of Ameex's 36 statuses (read from /Statuts in the sandbox,
// 2026-12-13) suggests for our order, written in the Ameex statuses tab the
// first time; the tab is what counts. Not listed (or empty): only the Courier
// status changes. Delivery attempts (no answer, postponed, refused…) leave the
// order as it is: it becomes Delivered or Returned with Ameex's final status.
const AMEEX_SUGGESTED = {
  // On its way (fixed statuses after the pickup, and the courier's own steps)
  PICKED_UP: 'Shipped', RECEIVED: 'Shipped', SENT: 'Shipped', IN_SHIPMENT: 'Shipped', TRAVELLING: 'Shipped',
  DISTRIBUTION: 'Shipped', IN_PROGRESS: 'Shipped', DISPOSITION: 'Shipped', SCHEDULED: 'Shipped', CONFIRMED_BY_LIVREUR: 'Shipped',
  // The end
  DELIVERED: 'Delivered', RETURNED: 'Returned',
  // No change: DRAFT, NEW_PARCEL, WAITING_PICKUP (not picked up yet); REFUNDED (money paid out, after Delivered);
  // RELAUNCH, RELAUNCH_NEW, RELAUNCH_TEAM, RESEND_NEW_CITY; CANCELED, CANCELED_TEAM, DOESNT_ORDER, REFUSE,
  // PREPAR_RETURN (a return starts: Returned comes with RETURNED); NO_ANSWER, NO_ANSWER_SMS, NO_ANSWER_TEAM,
  // OUT_OF_AREA, POSTPONED, POSTPONED_TEAM, UNREACHABLE, UNREACHABLE_TEAM, VOICEMAIL, VOICEMAIL_TEAM, WRONG_NUMBER.
};

/** The suggested status for an Ameex code ('' = no change; a code Ameex adds later too). */
function suggestStatus_(code) {
  return AMEEX_SUGGESTED[String(code || '').trim().toUpperCase()] || '';
}

/** The Ameex statuses tab -> { CODE: { name, color, ours } }. */
function ameexStatusMap_() {
  const sheet = SpreadsheetApp.getActive().getSheetByName(AMEEX_STATUSES);
  const out = {};
  if (!sheet) return out;
  sheet.getDataRange().getValues().slice(1).forEach((r) => {
    const code = String(r[0] === undefined ? '' : r[0]).trim();
    if (!code) return;
    const ours = String(r[3] || '').trim();
    out[code.toUpperCase()] = { name: String(r[1] || '').trim(), color: cssColor_(r[2]), ours: STATUSES.indexOf(ours) >= 0 ? ours : '' };
  });
  return out;
}

/** Fetches Ameex's statuses and writes the tab. Mappings already chosen are kept. Returns the rows. */
function ameexSetupStatuses_() {
  const res = ameexFetch_('get', '/Delivery/Parcels/Statuts', null, ameexMode_() !== 'live');
  const err = ameexError_(res);
  if (err !== null) ameexFail_(err);
  const list = ameexStatusList_(res.data);
  if (!list.length) fail_('ameex-no-statuses');
  const ss = SpreadsheetApp.getActive();
  const sheet = ss.getSheetByName(AMEEX_STATUSES) || ss.insertSheet(AMEEX_STATUSES);
  const before = {};
  sheet.getDataRange().getValues().slice(1).forEach((r) => {
    const code = String(r[0] === undefined ? '' : r[0]).trim().toUpperCase();
    if (code) before[code] = String(r[3] || '').trim();
  });
  const rows = list.map((s) => [s.code, s.name, s.color,
    Object.prototype.hasOwnProperty.call(before, s.code.toUpperCase()) ? before[s.code.toUpperCase()] : suggestStatus_(s.code),
    s.type || '']);
  const old = sheet.getLastRow();
  if (old > 0) sheet.getRange(1, 1, old, 5).setValues(Array.from({ length: old }, () => ['', '', '', '', '']));
  sheet.getRange(1, 1, 1, 5).setValues([['Ameex code', 'Ameex name', 'Colour', 'Our status (empty = no change)', 'Ameex type']]).setFontWeight('bold');
  sheet.getRange(2, 1, rows.length, 1).setNumberFormat('@');
  sheet.getRange(2, 1, rows.length, 5).setValues(rows);
  AMEEX_KNOWN = null; // read again from the new tab
  sheet.getRange(2, 4, Math.max(rows.length, 1), 1).setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInList(STATUSES, true).setAllowInvalid(false).build());
  sheet.setFrozenRows(1);
  return rows;
}

/**
 * Ameex may move an order from `was` to `next`: only forward, never a
 * Cancelled one. Cancelled itself (if the tab maps a status to it): only
 * before Delivered / Returned.
 */
function courierMove_(was, next) {
  if (!next || was === next || was === 'Cancelled' || was === 'Courier failed') return false;
  if (next === 'Cancelled') return was !== 'Delivered' && was !== 'Returned';
  const a = COURIER_RANK[was];
  const b = COURIER_RANK[next];
  if (b === undefined) return false;
  return a === undefined || b > a;
}

/**
 * Saves a parcel's status in an order's row values. Returns the keys changed
 * (Courier status…, and Status with its log line when the tab maps it).
 */
function ameexApply_(r, cols, info, map, now) {
  const code = String(info.status || '').trim();
  const m = map[code.toUpperCase()] || {};
  const name = info.name || m.name || code;
  const color = cssColor_(info.color) || m.color || '';
  const keys = [];
  if (String(r[cols.cCode]).trim() !== code || String(r[cols.cStatus]).trim() !== name) {
    r[cols.cCode] = code;
    r[cols.cStatus] = name;
    r[cols.cAt] = now;
    keys.push('cCode', 'cStatus', 'cAt');
  }
  if (String(r[cols.cColor]).trim() !== color) { r[cols.cColor] = color; keys.push('cColor'); }
  if (m.ours && courierMove_(String(r[cols.status]).trim(), m.ours) && stampStatus_(r, cols, m.ours, 'Ameex', now)) {
    keys.push.apply(keys, STATUS_KEYS);
    if (freezeCost_(r, cols, m.ours, 'Ameex', now)) keys.push('costSnap');
  }
  return keys;
}

// ---------------------------------------------------------------- send a parcel

/** "3 posters A4 + 1 poster A3 + 1 Iris Duo" for the parcel's product field. */
function ameexProduct_(lines) {
  const order = [];
  const n = {};
  (lines || []).forEach((d) => {
    const key = d.type === 'iris' ? String(d.name || 'Iris') : 'poster ' + String(d.size || 'A4').toUpperCase();
    if (!(key in n)) { n[key] = 0; order.push(key); }
    n[key] += Math.max(1, Number(d.qty) || 1);
  });
  return order.map((k) => (k.indexOf('poster ') === 0 ? n[k] + ' poster' + (n[k] > 1 ? 's' : '') + ' ' + k.slice(7) : n[k] + ' ' + k))
    .join(' + ').slice(0, 120);
}

/** COD: the total, minus the advance when it is paid. */
function codDefault_(r, cols) {
  const total = Number(r[cols.total]) || 0;
  const adv = cols.advPaid >= 0 && yes(r[cols.advPaid]) ? Number(r[cols.advAmount]) || 0 : 0;
  return Math.max(0, total - adv);
}

/** The customer's note without our own lines (Language, Check). */
function customerNote_(notes) {
  return String(notes || '').split('\n').map((l) => l.trim()).filter((l) => l && !/^(Language|Check):/.test(l)).join(' ').replace(/^'/, '').slice(0, 300);
}

/** The summary of one order for the send dialog (single or bulk). */
function ameexDraft_(r, cols, idx, products) {
  const id = String(r[cols.id] || '').trim();
  const city = ameexOrderCity_(r, cols, idx);
  const test = yes(r[cols.test]);
  return {
    id,
    mode: ameexSandbox_(test, '') ? 'sandbox' : 'live',
    test,
    status: String(r[cols.status] || '').trim(),
    tracking: String(r[cols.tracking] || '').trim(),
    receiver: String(r[cols.name] || '').trim().replace(/^'/, ''),
    phone: normalizePhone_(phoneOf_(r[cols.phone])) || phoneOf_(r[cols.phone]),
    phoneOk: !!normalizePhone_(phoneOf_(r[cols.phone])),
    address: String(r[cols.address] || '').trim().replace(/^'/, ''),
    city: String(r[cols.city] || '').trim().replace(/^'/, ''),
    cityId: city ? city.id : '',
    cityName: city ? city.name : '',
    product: ameexProduct_(itemsOf_(r, cols, products)),
    comment: customerNote_(r[cols.notes]),
    orderNum: id,
    cod: codDefault_(r, cols),
  };
}

const ameexCityChoices_ = (idx) => idx.all.slice().sort((a, b) => a.name.localeCompare(b.name));

function adminAmeexPrepare_(user, body) {
  const id = cleanId_(body.id);
  const idx = ameexCities_(); // first: before setupAmeex, "run setupAmeex" is the answer
  const sheet = ordersSheet_();
  const cols = orderCols_(sheet);
  if (AMEEX_KEYS.concat(['tracking', 'courier', 'test']).some((k) => cols[k] < 0)) fail_('ameex-not-set-up');
  const row = rowsById_(sheet, cols)[id];
  if (!row) fail_('not-found');
  const r = sheet.getRange(row, 1, 1, sheet.getLastColumn()).getValues()[0];
  const d = ameexDraft_(r, cols, idx, productsIndex_());
  return {
    ok: true, mode: d.mode, receiver: d.receiver, phone: d.phone, address: d.address, city: d.city, cityId: d.cityId,
    product: d.product, comment: d.comment, orderNum: d.orderNum, cod: d.cod, cities: ameexCityChoices_(idx),
  };
}

const AMEEX_PREPARE_MAX = 200;
const AMEEX_BATCH_SEND = 20;

/**
 * op ameexPrepareMany { ids } -> { mode, cities, parcels }: one summary per
 * order for the bulk review table, read in one go. Each says what is wrong
 * with it (problems): 'sent' (has a parcel), 'not-confirmed', 'city' (no
 * Ameex city), 'phone', 'cod' (0), 'test' (goes to the sandbox).
 */
function adminAmeexPrepareMany_(user, body) {
  const ids = Array.isArray(body.ids) ? body.ids.map(cleanId_).filter(Boolean) : [];
  if (!ids.length || ids.length > AMEEX_PREPARE_MAX) fail_('invalid');
  const idx = ameexCities_();
  const sheet = ordersSheet_();
  const cols = orderCols_(sheet);
  if (AMEEX_KEYS.concat(['tracking', 'courier', 'test']).some((k) => cols[k] < 0)) fail_('ameex-not-set-up');
  const values = sheet.getDataRange().getValues();
  const byId = {};
  values.slice(1).forEach((r) => { const k = String(r[cols.id] || '').trim(); if (k && !byId[k]) byId[k] = r; });
  const products = productsIndex_();
  const seen = {};
  const parcels = ids.filter((id) => !seen[id] && (seen[id] = true)).map((id) => {
    const r = byId[id];
    if (!r) return { id, missing: true, problems: ['not-found'] };
    const d = ameexDraft_(r, cols, idx, products);
    const problems = [];
    if (d.tracking) problems.push('sent');
    else if (SENDABLE_STATUSES.indexOf(d.status) < 0) problems.push('not-confirmed');
    if (!d.cityId) problems.push('city');
    if (!d.phoneOk) problems.push('phone');
    if (!(d.cod > 0)) problems.push('cod');
    if (d.test) problems.push('test');
    d.problems = problems;
    return d;
  });
  return { ok: true, mode: ameexMode_(), batch: AMEEX_BATCH_SEND, cities: ameexCityChoices_(idx), parcels };
}

/**
 * op ameexSendMany { parcels: [{ id, receiver, phone, cityId, address, product, comment, cod, confirmZero? }] }
 * -> { results: [{ id, ok, code, order } | { id, ok: false, error, message }] }
 * At most 20 a call (Apps Script stops a call at 6 minutes). Each goes
 * through ameexSendOrder_, as one "Send to Ameex": under the lock, refused if
 * Tracking already has a code, so a parcel is never sent twice. Without the
 * extra status call (the webhook and the 30-min check bring it). If Ameex
 * can't be used (keys refused, down, busy) or time runs short, the rest of
 * the batch is not tried: they come back with that error, to send again.
 */
function adminAmeexSendMany_(user, body) {
  const list = Array.isArray(body.parcels) ? body.parcels : [];
  if (!list.length || list.length > AMEEX_BATCH_SEND) fail_('invalid');
  const idx = ameexCities_();
  const started = ameexNow_();
  const results = [];
  let stop = '';
  list.forEach((p) => {
    const id = cleanId_(p && p.id);
    if (!id) return results.push({ id: '', ok: false, error: 'invalid' });
    if (!stop && ameexNow_() - started > 270000) stop = 'ameex-later'; // 4.5 min: leave room before the 6-min stop
    if (stop) return results.push({ id, ok: false, error: stop });
    try {
      const sent = ameexSendOrder_(id, p, user.email, { idx, track: false });
      results.push({ id, ok: true, code: sent.code, sandbox: sent.sandbox, order: shape_(sent.r, sent.cols, user) });
    } catch (err) {
      const code = err.code || 'server';
      const out = { id, ok: false, error: code };
      if (err.detail) out.message = String(err.detail).slice(0, AMEEX_MSG_MAX);
      results.push(out);
      if (['ameex-auth', 'ameex-down', 'ameex-busy', 'ameex-not-set', 'ameex-key-mode', 'server'].indexOf(code) >= 0) stop = code;
      if (code === 'server') console.warn('Ameex bulk send: ' + err);
    }
  });
  return { ok: true, results };
}

/** Checks the summary sent by the page. -> the fields for Ameex's Add. */
function ameexFields_(body, idx) {
  const receiver = text_(body.receiver, 80);
  const phone = normalizePhone_(body.phone);
  const address = text_(body.address, 300);
  const cityId = text_(body.cityId, 20);
  const raw = String(body.cod === undefined || body.cod === null ? '' : body.cod).trim().replace(',', '.');
  const cod = Number(raw);
  if (receiver.length < 2 || address.length < 3) fail_('invalid');
  if (!phone) fail_('ameex-phone');
  if (!cityId || !idx.byId[cityId]) fail_('ameex-city');
  if (!raw || !isFinite(cod) || cod > 100000) fail_('ameex-cod');
  if (cod < 0) fail_('ameex-cod-negative');
  if (cod === 0 && body.confirmZero !== true) fail_('ameex-cod-zero');
  return {
    type: 'SIMPLE', receiver, phone, city: cityId, cod: String(Math.round(cod * 100) / 100), address,
    product: text_(body.product, 120), comment: text_(body.comment, 300),
  };
}

// The statuses an order can be sent to Ameex from (by hand, or again after a refusal).
const SENDABLE_STATUSES = ['Confirmed', 'Courier failed'];

/**
 * Sends one order to Ameex, under the lock: refused if Tracking already has a
 * code (or one was sent in the last 6 hours), or if the order isn't in
 * opts.statuses (Confirmed or Courier failed). Once Ameex has the parcel the
 * order moves on to Courier success, and its auto-send mark and failure are
 * cleared. by: who sent it (for the Status log); opts.auto: "Auto-sent" in
 * the log. -> { order row values, code, sandbox }
 */
function ameexSendOrder_(id, body, by, opts) {
  const o0 = opts || {};
  const idx = o0.idx || ameexCities_();
  const f = ameexFields_(body, idx);
  const cache = CacheService.getScriptCache();
  return withOrders_((t) => {
    needCols_(t.cols, AMEEX_KEYS.concat(['tracking', 'courier', 'test'], STATUS_KEYS));
    const o = orderRow_(t, id);
    if (String(o.r[t.cols.tracking] || '').trim()) fail_('ameex-already');
    const lost = cache.get('ameexSent:' + id);
    if (lost === '?') fail_('ameex-no-code'); // Ameex said yes without a code we could read: check Ameex first
    if (lost) {
      // Ameex took it but the sheet missed the code: write it now, never send twice.
      o.r[t.cols.tracking] = lost;
      o.r[t.cols.courier] = DEFAULT_COURIER;
      o.save(['tracking', 'courier']);
      SpreadsheetApp.flush();
      fail_('ameex-already');
    }
    if ((o0.statuses || SENDABLE_STATUSES).indexOf(String(o.r[t.cols.status]).trim()) < 0) fail_('ameex-not-confirmed');
    const sandbox = ameexSandbox_(yes(o.r[t.cols.test]), '');
    f.order_num = id;
    if (!sandbox) {
      const business = ameexBusinessId_();
      if (!business) fail_('ameex-not-set');
      AMEEX_SENDER_FIELDS.forEach((k) => { f[k] = business; });
    }
    const res = ameexFetch_('post', '/Delivery/Parcels/Action/Type/Add', f, sandbox); // one click, one request
    const err = ameexError_(res);
    if (err !== null) {
      if (!sandbox) ameexLogRefusal_(id, err, res, Object.keys(f));
      ameexFail_(err, res.data);
    }
    const code = ameexNewCode_(res.data);
    if (!code) {
      // Ameex said yes, so the parcel may exist: no second send for 6 hours, and a line in the log.
      const api = ameexApi_(res.data) || {};
      console.warn('Ameex Add: no parcel code in the answer (keys: ' + Object.keys(api).join(', ') + ')');
      try { cache.put('ameexSent:' + id, '?', 21600); } catch (e) { /* best effort */ }
      const note = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm') + ' · Ameex accepted a parcel but sent no code we could read: find it in Ameex and type its code in Tracking · ' + by;
      const was = String(o.r[t.cols.log] || '').trim();
      o.r[t.cols.log] = was ? was + '\n' + note : note;
      o.save(['log']);
      SpreadsheetApp.flush();
      ameexFail_('', res.data, 'ameex-no-code');
    }
    // Remembered first: should the sheet fail now, a second click still can't send it twice.
    try { cache.put('ameexSent:' + id, code, 21600); } catch (e) { /* the Tracking cell is the main guard */ }
    const now = new Date();
    o.r[t.cols.tracking] = code;
    o.r[t.cols.courier] = DEFAULT_COURIER;
    o.r[t.cols.cod] = Number(f.cod);
    const line = Utilities.formatDate(now, TZ, 'yyyy-MM-dd HH:mm') + ' · ' + (o0.auto ? 'Auto-sent' : 'Sent') + ' to Ameex' + (sandbox ? ' (sandbox)' : '') +
      ': ' + code + ' · COD ' + f.cod + ' DH · ' + by;
    const log = String(o.r[t.cols.log] || '').trim();
    o.r[t.cols.log] = log ? log + '\n' + line : line;
    const keys = ['tracking', 'courier', 'cod', 'log'];
    // Ameex has the parcel: Courier success, unless the order is already further on
    // (auto-send from Printing: it stays in Printing). The auto-send mark and an earlier refusal go.
    if (BEFORE_COURIER.indexOf(String(o.r[t.cols.status] || '').trim()) >= 0 && stampStatus_(o.r, t.cols, 'Courier success', by, now)) keys.push.apply(keys, STATUS_KEYS);
    ['autoQ', 'cFail'].forEach((k) => { if (t.cols[k] >= 0 && o.r[t.cols[k]] !== '') { o.r[t.cols[k]] = ''; keys.push(k); } });
    if (t.cols.amxCity >= 0) { o.r[t.cols.amxCity] = f.city; keys.push('amxCity'); } // the city it really went to
    let info = ameexParcelInfo_(res.data, code);
    if (info) keys.push.apply(keys, ameexApply_(o.r, t.cols, info, ameexStatusMap_(), now));
    o.save(keys.filter((k, i) => keys.indexOf(k) === i));
    SpreadsheetApp.flush();
    if (!info && o0.track !== false) {
      // Ameex's Add answer holds only the code: ask for the first status now (saved
      // already, so a slow or failed call here costs nothing; the 30-min check retries).
      try { info = ameexTrack_(code, sandbox); } catch (e) { info = null; }
      const more = info ? ameexApply_(o.r, t.cols, info, ameexStatusMap_(), new Date()) : [];
      if (more.length) { o.save(more.filter((k, i) => more.indexOf(k) === i)); SpreadsheetApp.flush(); }
    }
    return { r: o.r, cols: t.cols, code, sandbox, raw: res.data };
  });
}

function adminAmeexSend_(user, body) {
  const id = cleanId_(body.id);
  const sent = ameexSendOrder_(id, body, user.email);
  return { ok: true, code: sent.code, sandbox: sent.sandbox, order: shape_(sent.r, sent.cols, user) };
}

// ---------------------------------------------------------------- auto-send
//   op ameexAuto { ids }  (up to 20) -> { results }: each order still in the trigger stage (or
//   Courier failed: Retry) without a parcel is checked, then sent as one ameexSend would:
//     - parcel created -> Courier success (Tracking, COD amount, courier status, "Auto-sent to Ameex")
//     - refused, or impossible -> Courier failed, the reason in "Courier failure" and the Status log;
//       no call to Ameex for a Test order, another courier, no Ameex city, a bad phone, COD 0
//     - Ameex down or busy -> left as it is (still marked): the 5-minute check tries again
//   ameexAutoSync (every 5 minutes, made by setupAdmin): the orders a closed page left behind.

const AUTO_GRACE = 2 * 60000; // the 5-minute check leaves younger marks to the page (its 10-second Undo window)
const AUTO_SYNC_MAX = 40; // orders per 5-minute run, in calls of 20
const AUTO_BY = 'Auto-send';
// Ameex can't be used right now: the order stays as it is, the rest of the batch waits too.
const AUTO_LATER = ['ameex-down', 'ameex-busy', 'ameex-later', 'server'];
// Errors that mean "not like this": the order becomes Courier failed with this reason.
const AUTO_FAIL_TEXT = {
  'ameex-phone': 'The phone is not a Moroccan number (06…, 07…, 05…).',
  'ameex-city': 'Ameex does not know this city: choose the Ameex city in the order.',
  'ameex-cod': 'The COD amount is not a number.',
  'ameex-cod-negative': 'The COD amount is below 0.',
  'ameex-cod-zero': 'Nothing to collect (COD 0 DH): send it by hand if that is right.',
  invalid: 'The name or the address is missing.',
  'ameex-no-code': 'Ameex accepted a parcel but sent no code: find it in Ameex and type its code in Tracking.',
  'ameex-auth': 'Ameex refused the keys (AMEEX_API_ID, AMEEX_API_KEY in Script Properties).',
  'ameex-not-set': 'Ameex is not connected: its keys are missing in Script Properties.',
  'ameex-key-mode': 'The Ameex keys do not match AMEEX_MODE.',
  'ameex-not-set-up': 'Run setupAmeex once in Apps Script (the Ameex cities tab is missing).',
  'ameex-refused': 'Ameex refused the parcel.',
};
// After one of these, the rest of the batch fails the same way without calling Ameex.
const AUTO_STOP = ['ameex-auth', 'ameex-not-set', 'ameex-key-mode', 'ameex-not-set-up'];

/** Why an order can't go to Ameex, found without asking Ameex; '' when it can. */
function autoPrecheck_(r, cols, d) {
  if (d.test) return 'Test order: never sent to Ameex by itself.';
  const courier = cols.courier >= 0 ? String(r[cols.courier] || '').trim() : '';
  if (courier && !isAmeex_(courier)) return 'The courier is “' + courier.slice(0, 40) + '”, not Ameex.';
  if (!d.cityId) return 'No Ameex city for “' + String(d.city || '?').slice(0, 60) + '”: choose it in the order.';
  if (!d.phoneOk) return AUTO_FAIL_TEXT['ameex-phone'];
  if (!(d.cod > 0)) return 'Nothing to collect (COD ' + d.cod + ' DH): send it by hand if that is right.';
  if (d.receiver.length < 2 || d.address.length < 3) return AUTO_FAIL_TEXT.invalid;
  return '';
}

/** Still to auto-send: in the trigger stage (or Courier failed), no parcel. */
const autoInStage_ = (r, cols, auto) => {
  const status = String(r[cols.status]).trim();
  return (status === auto.stage || status === 'Courier failed') && !String(r[cols.tracking] || '').trim();
};

/** Courier failed, with the reason (Status log too). Only while the order still waits for a parcel. */
function autoFail_(id, reason, by, auto) {
  return withOrders_((t) => {
    if (!t.rows[id]) return { id, ok: false, skipped: 'not-found' };
    const o = orderRow_(t, id);
    if (!autoInStage_(o.r, t.cols, auto)) return { id, ok: false, skipped: 'not-in-stage' };
    const now = new Date();
    const keys = ['log', 'cFail', 'autoQ'];
    if (stampStatus_(o.r, t.cols, 'Courier failed', by, now)) keys.push.apply(keys, STATUS_KEYS);
    const line = Utilities.formatDate(now, TZ, 'yyyy-MM-dd HH:mm') + ' · Not sent to Ameex: ' + String(reason).replace(/\s+/g, ' ').slice(0, 300) + ' · ' + by;
    const log = String(o.r[t.cols.log] || '').trim();
    o.r[t.cols.log] = log ? log + '\n' + line : line;
    o.r[t.cols.cFail] = safe_(String(reason).replace(/\s+/g, ' ').slice(0, AMEEX_MSG_MAX));
    o.r[t.cols.autoQ] = '';
    o.save(keys.filter((k, i) => keys.indexOf(k) === i));
    SpreadsheetApp.flush();
    return { id, ok: false, failed: true, reason: String(reason).slice(0, AMEEX_MSG_MAX) };
  });
}

/**
 * Sends these orders (20 at most), one after the other, each under the lock
 * as ameexSendOrder_. -> [{ id, ok, code?, failed?, reason?, pending?, skipped? }].
 * Then one MassTracking call per mode brings the first courier status.
 */
function ameexAutoBatch_(ids, by) {
  const auto = autoSettings_();
  const started = ameexNow_();
  const out = [];
  let stop = '';
  let idx = null;
  try { idx = ameexCities_(); } catch (err) { stop = err.code || 'server'; }
  const products = productsIndex_();
  const codes = { sandbox: [], live: [] };
  ids.forEach((id) => {
    if (!stop && ameexNow_() - started > 270000) stop = 'ameex-later'; // 4.5 min: leave room before the 6-min stop
    if (AUTO_LATER.indexOf(stop) >= 0) return out.push({ id, ok: false, pending: stop });
    if (stop) return out.push(autoFail_(id, AUTO_FAIL_TEXT[stop] || stop, by, auto));
    const pre = withOrders_((t) => {
      if (!t.rows[id]) return { skip: 'not-found' };
      const r = orderRow_(t, id).r;
      if (String(r[t.cols.tracking] || '').trim()) return { skip: 'ameex-already' };
      if (!autoInStage_(r, t.cols, auto)) return { skip: 'not-in-stage' };
      const d = ameexDraft_(r, t.cols, idx, products);
      return { d, reason: autoPrecheck_(r, t.cols, d) };
    });
    if (pre.skip) return out.push({ id, ok: false, skipped: pre.skip });
    if (pre.reason) return out.push(autoFail_(id, pre.reason, by, auto));
    const d = pre.d;
    try {
      const sent = ameexSendOrder_(id, {
        receiver: d.receiver, phone: d.phone, cityId: d.cityId, address: d.address, product: d.product, comment: d.comment, cod: d.cod,
      }, by, { idx, track: false, auto: true, statuses: [auto.stage, 'Courier failed'] });
      codes[sent.sandbox ? 'sandbox' : 'live'].push(sent.code);
      out.push({ id, ok: true, code: sent.code, sandbox: sent.sandbox });
    } catch (err) {
      const code = err.code || 'server';
      if (code === 'server') console.warn('Ameex auto-send: server error (' + String(err && err.name || 'Error') + ')'); // the type only: a message may quote a cell
      if (AUTO_LATER.indexOf(code) >= 0) { stop = code; return out.push({ id, ok: false, pending: code }); }
      if (code === 'ameex-already' || code === 'ameex-not-confirmed' || code === 'not-found') return out.push({ id, ok: false, skipped: code });
      if (AUTO_STOP.indexOf(code) >= 0) stop = code;
      out.push(autoFail_(id, code === 'ameex-refused' && err.detail ? err.detail : AUTO_FAIL_TEXT[code] || code, by, auto));
    }
  });
  // The parcels' first status: one MassTracking per mode (the webhook and the 30-min check follow).
  ['live', 'sandbox'].forEach((mode) => {
    if (!codes[mode].length) return;
    try {
      const res = ameexFetch_('post', '/Delivery/Parcels/MassTracking', { codes: codes[mode].join(',') }, mode === 'sandbox');
      if (ameexError_(res) !== null) return;
      const infos = {};
      codes[mode].forEach((c) => { const info = ameexParcelInfo_(res.data, c); if (info) infos[c] = info; });
      ameexSave_(infos);
    } catch (err) {
      console.warn('Ameex auto-send: first status not read (' + (err.code || 'error') + ')');
    }
  });
  return out;
}

/** The orders of these results as the page sees them, with their status (for the live event). */
function autoShaped_(results, user) {
  const sheet = ordersSheet_();
  const cols = orderCols_(sheet);
  const rows = rowsById_(sheet, cols);
  const width = sheet.getLastColumn();
  const ctx = { products: productsIndex_() };
  return results.map((x) => {
    if (x.pending || x.skipped || !rows[x.id]) return x; // nothing changed on those
    const r = sheet.getRange(rows[x.id], 1, 1, width).getValues()[0];
    return Object.assign({}, x, user ? { order: shape_(r, cols, user, ctx) } : { status: String(r[cols.status]).trim() });
  });
}

function adminAmeexAuto_(user, body) {
  const ids = idList_(body.ids);
  if (ids.length > AMEEX_BATCH_SEND) fail_('invalid');
  needCols_(orderCols_(ordersSheet_()), ['autoQ', 'cFail', 'tracking', 'courier', 'test'].concat(STATUS_KEYS));
  return { ok: true, results: autoShaped_(ameexAutoBatch_(ids, user.email), user) };
}

/**
 * Every 5 minutes (trigger made by setupAdmin), while ameex_auto_send is TRUE:
 * the orders marked by the admin more than 2 minutes ago that are still in
 * the trigger stage, with no parcel and no failure (the page was closed
 * before it sent them, or Ameex was down). Returns how many were sent.
 */
function ameexAutoSync() {
  finishPending_(); // new orders whose alerts were not asked for by the page
  const auto = autoSettings_();
  if (!auto.on) return 0;
  const sheet = ordersSheet_();
  const cols = orderCols_(sheet);
  if (['autoQ', 'cFail', 'tracking'].some((k) => cols[k] < 0) || sheet.getLastRow() < 2) return 0;
  const now = ameexNow_();
  const ids = [];
  sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues().forEach((r) => {
    const id = String(r[cols.id] || '').trim();
    if (!id || ids.length >= AUTO_SYNC_MAX || ids.indexOf(id) >= 0) return;
    if (String(r[cols.status]).trim() !== auto.stage || String(r[cols.tracking] || '').trim() || String(r[cols.cFail] || '').trim()) return;
    const at = asDate_(r[cols.autoQ]);
    if (!at || now - at.getTime() < AUTO_GRACE) return;
    ids.push(id);
  });
  let sent = 0;
  for (let i = 0; i < ids.length; i += AMEEX_BATCH_SEND) {
    const results = autoShaped_(ameexAutoBatch_(ids.slice(i, i + AMEEX_BATCH_SEND), AUTO_BY), null);
    sent += results.filter((x) => x.ok).length;
    // The open admin pages: ids and status only.
    const byStatus = {};
    results.forEach((x) => { if (x.status) (byStatus[x.status] = byStatus[x.status] || []).push(x.id); });
    Object.keys(byStatus).forEach((status) => pusherPublish_('order.updated', { ids: byStatus[status], status, by: AUTO_BY }));
    if (results.some((x) => x.pending)) break; // Ameex can't be used now: the next run tries again
  }
  return sent;
}

// ---------------------------------------------------------------- status updates

/** Fetches one parcel's status. -> info or null. */
function ameexTrack_(code, sandbox) {
  const res = ameexFetch_('get', '/Delivery/Parcels/Tracking/ParcelCode/' + encodeURIComponent(code), null, sandbox);
  const err = ameexError_(res);
  if (err !== null) ameexFail_(err);
  return ameexParcelInfo_(res.data, code);
}

/** The row of the order whose Tracking is this code. -> { id, test, code } or null. */
function orderByParcel_(code) {
  const sheet = ordersSheet_();
  const cols = orderCols_(sheet);
  if (cols.tracking < 0 || sheet.getLastRow() < 2) return null;
  const want = String(code).trim().toUpperCase();
  const rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues();
  for (let i = 0; i < rows.length; i++) {
    if (String(rows[i][cols.tracking]).trim().toUpperCase() === want && isAmeex_(rows[i][cols.courier])) {
      return { id: String(rows[i][cols.id]).trim(), test: cols.test >= 0 && yes(rows[i][cols.test]), code: String(rows[i][cols.tracking]).trim() };
    }
  }
  return null;
}

/** Saves fresh statuses ({ code: info }) in the orders with those parcels. -> the ids that changed. */
function ameexSave_(infos) {
  const codes = Object.keys(infos);
  if (!codes.length) return [];
  const map = ameexStatusMap_();
  return withOrders_((t) => {
    needCols_(t.cols, AMEEX_KEYS.concat(STATUS_KEYS, ['tracking']));
    const changed = [];
    const now = new Date();
    const byCode = {};
    codes.forEach((c) => (byCode[c.toUpperCase()] = infos[c]));
    const last = t.sheet.getLastRow();
    const tracking = last > 1 ? t.sheet.getRange(2, t.cols.tracking + 1, last - 1, 1).getValues() : [];
    Object.keys(t.rows).forEach((id) => {
      const cell = tracking[t.rows[id] - 2];
      const code = String(cell ? cell[0] : '').trim().toUpperCase();
      if (!code || !byCode[code]) return;
      const o = orderRow_(t, id);
      if (!isAmeex_(o.r[t.cols.courier])) return;
      const keys = ameexApply_(o.r, t.cols, byCode[code], map, now);
      if (keys.length) { o.save(keys); changed.push(id); }
    });
    if (changed.length) SpreadsheetApp.flush();
    return changed;
  });
}

/** Tells the open admin pages that these orders' parcels moved (payload: the order id only). */
function liveCourier_(ids) {
  ids.slice(0, 50).forEach((id) => pusherPublish_('order.courier', { id }));
}

function adminAmeexRefresh_(user, body) {
  const id = cleanId_(body.id);
  const sheet = ordersSheet_();
  const cols = orderCols_(sheet);
  needCols_(cols, AMEEX_KEYS.concat(['tracking', 'courier']));
  const row = rowsById_(sheet, cols)[id];
  if (!row) fail_('not-found');
  const r = sheet.getRange(row, 1, 1, sheet.getLastColumn()).getValues()[0];
  const code = String(r[cols.tracking] || '').trim();
  if (!code || !isAmeex_(r[cols.courier])) fail_('ameex-no-parcel');
  const info = ameexTrack_(code, ameexSandbox_(cols.test >= 0 && yes(r[cols.test]), code));
  if (!info) fail_('ameex-no-status');
  const infos = {};
  infos[code] = info;
  ameexSave_(infos);
  const at = rowsById_(sheet, cols)[id]; // found again: the row may have moved meanwhile
  return { ok: true, order: shape_(sheet.getRange(at, 1, 1, sheet.getLastColumn()).getValues()[0], cols, user) };
}

/** Same text, compared in constant time. */
function sameText_(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/**
 * Ameex's webhook (doPost with ?k=). A wrong or missing k: refused, nothing
 * read. The posted STATUT is not trusted: the parcel's status is fetched from
 * Ameex and saved. Sandbox events (SANDBOX=1) are ignored once live.
 */
function ameexWebhook_(e) {
  const p = e.parameter || {};
  const want = String(PropertiesService.getScriptProperties().getProperty('AMEEX_WEBHOOK_TOKEN') || '').trim();
  if (want.length < 16 || !sameText_(String(p.k || ''), want)) return { ok: false, error: 'forbidden' };
  let code = String(p.CODE || p.code || '').trim();
  if (!code && e.postData && /json/i.test(String(e.postData.type || ''))) {
    try { code = String(pick_(JSON.parse(e.postData.contents || '{}'), ['code']) || '').trim(); } catch (err) { /* no code */ }
  }
  const sandboxEvent = /^(1|true)$/i.test(String(p.SANDBOX || p.sandbox || ''));
  if (sandboxEvent && ameexMode_() === 'live') return { ok: true, ignored: 'sandbox' };
  if (!/^[\w-]{3,40}$/.test(code)) return { ok: true, ignored: 'no-code' };
  const o = orderByParcel_(code);
  if (!o) return { ok: true, ignored: 'unknown-parcel' };
  const info = ameexTrack_(o.code, ameexSandbox_(o.test, o.code));
  if (!info) return { ok: true, ignored: 'no-status' };
  const infos = {};
  infos[o.code] = info;
  const changed = ameexSave_(infos);
  liveCourier_(changed);
  return { ok: true, updated: changed.length };
}

/**
 * Every 30 minutes (trigger made by setupAmeex): the status of every Ameex
 * parcel whose order isn't Delivered, Returned or Cancelled, 100 codes a call.
 * Catches the webhooks that never came. Returns how many orders changed.
 */
function ameexSync() {
  const sheet = ordersSheet_();
  const cols = orderCols_(sheet);
  if (cols.tracking < 0 || AMEEX_KEYS.some((k) => cols[k] < 0) || sheet.getLastRow() < 2) return 0;
  const want = { sandbox: [], live: [] };
  sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues().forEach((r) => {
    const code = String(r[cols.tracking] || '').trim();
    if (!code || !isAmeex_(r[cols.courier]) || !ameexFollow_(r, cols, Date.now())) return;
    const list = want[ameexSandbox_(cols.test >= 0 && yes(r[cols.test]), code) ? 'sandbox' : 'live'];
    if (list.indexOf(code) < 0) list.push(code);
  });
  const infos = {};
  ['live', 'sandbox'].forEach((mode) => {
    const codes = want[mode];
    for (let i = 0; i < codes.length; i += AMEEX_BATCH) {
      const batch = codes.slice(i, i + AMEEX_BATCH);
      try {
        const res = ameexFetch_('post', '/Delivery/Parcels/MassTracking', { codes: batch.join(',') }, mode === 'sandbox');
        const err = ameexError_(res);
        if (err !== null) { console.warn('Ameex sync (' + mode + '): refused: ' + err); break; }
        batch.forEach((c) => { const info = ameexParcelInfo_(res.data, c); if (info) infos[c] = info; });
        // Codes MassTracking said nothing about: MassInfo (the parcel's details, with its status).
        const rest = batch.filter((c) => !infos[c]);
        if (rest.length) {
          const more = ameexFetch_('post', '/Delivery/Parcels/MassInfo', { codes: rest.join(',') }, mode === 'sandbox');
          if (ameexError_(more) === null) rest.forEach((c) => { const info = ameexParcelInfo_(more.data, c); if (info) infos[c] = info; });
        }
      } catch (err) {
        console.warn('Ameex sync (' + mode + '): ' + (err.code || err));
        break; // keys missing or Ameex down: the next run tries again
      }
    }
  });
  const changed = ameexSave_(infos);
  liveCourier_(changed);
  return changed.length;
}

// ---------------------------------------------------------------- run from the editor

/**
 * Run once (Run ▸ setupAmeex), after adding the Script Properties. Safe to run again.
 * - Orders: adds COD amount, Courier status, Courier status code, Courier color, Courier updated at.
 * - Ameex cities tab: our cities matched to Ameex's (fill in the empty ones).
 * - Ameex statuses tab: Ameex's statuses and the status each one gives our order.
 * - A trigger checks the parcels every 30 minutes.
 */
function setupAmeex() {
  const orders = ordersSheet_();
  addAdminHeaders_(orders);
  const cols = orderCols_(orders);
  const rows = Math.max(orders.getMaxRows() - 1, 1);
  orders.getRange(2, cols.cAt + 1, rows, 1).setNumberFormat('dd/MM/yyyy HH:mm');
  orders.getRange(2, cols.cod + 1, rows, 1).setNumberFormat('0'); // an amount, not a date (the column before it holds dates)
  orders.getRange(2, cols.tracking + 1, rows, 1).setNumberFormat('@');
  const unmatched = ameexSetupCities_();
  const statuses = ameexSetupStatuses_();
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'ameexSync')
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('ameexSync').timeBased().everyMinutes(30).create();
  const token = String(PropertiesService.getScriptProperties().getProperty('AMEEX_WEBHOOK_TOKEN') || '').trim();
  console.log('Ameex ready (' + ameexMode_() + '). Statuses: ' + statuses.length +
    ' | Cities to fill in (tab "' + AMEEX_CITIES + '"): ' + (unmatched.length ? unmatched.join(', ') : 'none') +
    (token.length >= 16 ? '' : ' | AMEEX_WEBHOOK_TOKEN is missing or shorter than 16 characters: the webhook refuses everything until it is set'));
}

/**
 * Sandbox check (Run ▸ ameexSandboxCheck), sandbox mode only. Writes what
 * happened in the "Ameex check" tab: setup, Ameex's statuses and cities (and
 * which of our cities matched), 4 parcels on 4 Test orders (advance paid, no
 * advance, edited amount, COD 0), then Tracking, MassTracking and MassInfo.
 * Every Ameex answer is copied there whole (they never hold the keys). The
 * Test orders are made once and used again while they have no parcel.
 */
function ameexSandboxCheck() {
  if (ameexMode_() !== 'sandbox') throw new Error('AMEEX_MODE is live: the check only runs in sandbox.');
  const ss = SpreadsheetApp.getActive();
  const tab = ss.getSheetByName(AMEEX_CHECK) || ss.insertSheet(AMEEX_CHECK);
  const out = [['Step', 'Result', 'Details']];
  const CELL = 45000; // a Sheets cell holds 50,000 characters
  const note = (step, result, details) => out.push([step, String(result).slice(0, 500), String(details === undefined ? '' : details).slice(0, CELL)]);
  const raw = (v) => JSON.stringify(v === undefined ? null : v);
  const run = (step, fn) => {
    try { return fn(); } catch (err) {
      note(step, 'FAILED: ' + (err.code || err.message || err) + (err.detail ? ': ' + err.detail : ''), err.raw !== undefined ? 'answer: ' + raw(err.raw) : '');
      return null;
    }
  };
  try {
    run('Keys', () => { ameexKeys_(true); note('Keys', 'OK', 'sandbox keys found (test_ key)'); });
    run('Setup', () => { setupAmeex(); note('Setup', 'OK', 'tabs "' + AMEEX_CITIES + '" and "' + AMEEX_STATUSES + '" written, 30-min trigger on'); });
    run('Statuses', () => {
      const res = ameexFetch_('get', '/Delivery/Parcels/Statuts', null, true);
      const err = ameexError_(res);
      const list = ameexStatusList_(res.data);
      note('Statuses', err === null ? list.length + ' read: ' + list.map((x) => x.code + (suggestStatus_(x.code) ? ' → ' + suggestStatus_(x.code) : '')).join(', ') : 'REFUSED: ' + err, raw(res.data));
    });
    run('Cities', () => {
      const res = ameexFetch_('get', '/Delivery/Cities', null, true);
      const idx = ameexCities_();
      const ours = SITE_CITIES.map((c) => c[0]);
      const missing = ours.filter((c) => !ameexCityFor_(c, idx));
      note('Cities', ameexCityList_(res.data).length + ' read · our ' + ours.length + ': ' + (ours.length - missing.length) + ' matched' +
        (missing.length ? ', to fill in: ' + missing.join(', ') : ''), raw(res.data));
    });
    const cases = [
      { label: '1 advance paid', advance: 80, cod: null },
      { label: '2 no advance', advance: 0, cod: null },
      { label: '3 edited amount', advance: 80, cod: 150 },
      { label: '4 COD 0', advance: 0, cod: 0 },
    ];
    const codes = [];
    cases.forEach((c) => run('Parcel ' + c.label, () => {
      const id = ameexTestOrder_(c.label, c.advance);
      const prep = adminAmeexPrepare_({ role: 'owner' }, { id });
      if (!prep.cityId) throw new Error('Casablanca is not matched in the "' + AMEEX_CITIES + '" tab');
      const body = Object.assign({}, prep, { cod: c.cod === null ? prep.cod : c.cod, confirmZero: c.cod === 0 });
      const sent = ameexSendOrder_(id, body, 'ameexSandboxCheck');
      codes.push(sent.code);
      note('Parcel ' + c.label, 'OK ' + sent.code, 'order ' + id + ' · COD sent ' + body.cod + ' DH (default ' + prep.cod + ') · answer: ' + raw(sent.raw));
    }));
    if (codes.length) {
      run('Tracking', () => {
        const res = ameexFetch_('get', '/Delivery/Parcels/Tracking/ParcelCode/' + encodeURIComponent(codes[0]), null, true);
        const info = ameexParcelInfo_(res.data, codes[0]);
        note('Tracking ' + codes[0], info ? info.status + ' · ' + info.name + ' · ' + info.color : 'NO STATUS FOUND', raw(res.data));
      });
      ['MassTracking', 'MassInfo'].forEach((ep) => run(ep, () => {
        const res = ameexFetch_('post', '/Delivery/Parcels/' + ep, { codes: codes.join(',') }, true);
        const err = ameexError_(res);
        note(ep, err !== null ? 'REFUSED: ' + err : codes.map((c) => { const i = ameexParcelInfo_(res.data, c); return c + ': ' + (i ? i.status : '?'); }).join(' | '), raw(res.data));
      }));
      run('Sync', () => note('Sync', ameexSync() + ' orders updated', ''));
    }
  } finally {
    const old = Math.max(tab.getLastRow(), 1);
    tab.getRange(1, 1, old, 3).setValues(Array.from({ length: old }, () => ['', '', '']));
    tab.getRange(1, 1, out.length, 3).setValues(out);
    tab.getRange(1, 1, 1, 3).setFontWeight('bold');
    tab.getRange(2, 3, out.length, 1).setWrap(true);
    console.log(out.map((r) => r[0] + ': ' + r[1]).join('\n'));
  }
}

/**
 * Live check (Run ▸ ameexLiveCheck), live mode only. Read-only: it calls
 * Cities and Statuts with the live keys, creates no parcel and changes no
 * tab but "Ameex check", where it writes what Ameex answered: how many
 * cities and statuses, whether the ids in the "Ameex cities" tab (filled in
 * the sandbox) exist in live with the same name, which of our cities have
 * no live match, and which status codes differ from the "Ameex statuses" tab.
 */
function ameexLiveCheck() {
  if (ameexMode_() !== 'live') throw new Error('AMEEX_MODE is not live: set it to live first (the check uses the live keys).');
  const ss = SpreadsheetApp.getActive();
  const tab = ss.getSheetByName(AMEEX_CHECK) || ss.insertSheet(AMEEX_CHECK);
  const out = [['Step', 'Result', 'Details']];
  const CELL = 45000;
  const note = (step, result, details) => out.push([step, String(result).slice(0, 500), String(details === undefined ? '' : details).slice(0, CELL)]);
  const raw = (v) => { const t = JSON.stringify(v === undefined ? null : v); return t.length > CELL ? t.slice(0, CELL) + ' … (cut: ' + t.length + ' characters)' : t; };
  const run = (step, fn) => {
    try { return fn(); } catch (err) {
      note(step, 'FAILED: ' + (err.code || err.message || err) + (err.detail ? ': ' + err.detail : ''), err.raw !== undefined ? 'answer: ' + raw(err.raw) : '');
      return null;
    }
  };
  try {
    note('Mode', 'live', 'read-only: Cities and Statuts only, no parcel is created');
    run('Keys', () => { ameexKeys_(false); note('Keys', 'OK', 'live keys found (not a test_ key)'); });
    run('Sender', () => {
      const own = String(PropertiesService.getScriptProperties().getProperty('AMEEX_BUSINESS_ID') || '').trim();
      note('Sender', ameexBusinessId_() ? 'OK' : 'MISSING', (own ? 'AMEEX_BUSINESS_ID' : 'AMEEX_API_ID (AMEEX_BUSINESS_ID is empty)') +
        ', sent with each live parcel as ' + AMEEX_SENDER_FIELDS.join(', '));
    });
    run('Cities', () => {
      const res = ameexFetch_('get', '/Delivery/Cities', null, false);
      const err = ameexError_(res);
      if (err !== null) return note('Cities', 'REFUSED: ' + err, raw(res.data));
      const list = ameexCityList_(res.data);
      const byId = {};
      list.forEach((c) => { byId[c.id] = c; });
      // The tab's ids (matched or typed in the sandbox) checked against the live list.
      const sheet = ss.getSheetByName(AMEEX_CITIES);
      const rows = sheet ? sheet.getDataRange().getValues().slice(1).filter((r) => String(r[0] || '').trim()) : [];
      const gone = [];
      const renamed = [];
      rows.forEach((r) => {
        const id = String(r[1] === undefined ? '' : r[1]).trim();
        if (!id) return;
        const live = byId[id];
        if (!live) gone.push(r[0] + ' (id ' + id + ')');
        else if (cityKey_(live.name) !== cityKey_(r[2]) && cityKey_(live.name) !== cityKey_(r[0])) renamed.push(r[0] + ': id ' + id + ' is "' + live.name + '" in live');
      });
      const missing = matchCities_(list, []).filter((m) => !m[1]).map((m) => m[0]);
      note('Cities', list.length + ' read · tab ids: ' + (rows.length ? (gone.length || renamed.length ? (gone.length + renamed.length) + ' to check' : 'all OK in live') : 'no "' + AMEEX_CITIES + '" tab yet') +
        ' · our cities with no live match by name: ' + (missing.length ? missing.join(', ') : 'none'),
        (gone.length ? 'not in live: ' + gone.join(', ') + '\n' : '') + (renamed.length ? 'other city in live: ' + renamed.join(' | ') + '\n' : '') + 'answer: ' + raw(res.data));
    });
    run('Statuses', () => {
      const res = ameexFetch_('get', '/Delivery/Parcels/Statuts', null, false);
      const err = ameexError_(res);
      if (err !== null) return note('Statuses', 'REFUSED: ' + err, raw(res.data));
      const list = ameexStatusList_(res.data);
      const known = Object.keys(ameexStatusMap_());
      const codes = list.map((x) => x.code.toUpperCase());
      const added = codes.filter((c) => known.indexOf(c) < 0);
      const dropped = known.filter((c) => codes.indexOf(c) < 0);
      note('Statuses', list.length + ' read · ' + (!known.length ? 'no "' + AMEEX_STATUSES + '" tab yet' : !added.length && !dropped.length ? 'same codes as the tab' :
        (added.length ? 'new in live: ' + added.join(', ') : '') + (added.length && dropped.length ? ' · ' : '') + (dropped.length ? 'not in live: ' + dropped.join(', ') : '')), raw(res.data));
    });
  } finally {
    const old = Math.max(tab.getLastRow(), 1);
    tab.getRange(1, 1, old, 3).setValues(Array.from({ length: old }, () => ['', '', '']));
    tab.getRange(1, 1, out.length, 3).setValues(out);
    tab.getRange(1, 1, 1, 3).setFontWeight('bold');
    tab.getRange(2, 3, out.length, 1).setWrap(true);
    console.log(out.map((r) => r[0] + ': ' + r[1]).join('\n'));
  }
}

/**
 * A Confirmed Test order for the sandbox check: the one made by an earlier
 * run (same label, no parcel yet), else a new one. Returns its id.
 */
function ameexTestOrder_(label, advance) {
  return withOrders_((t) => {
    const name = 'Test Ameex ' + label;
    const width = t.sheet.getLastColumn();
    const now = new Date();
    const values = t.sheet.getLastRow() > 1 ? t.sheet.getRange(2, 1, t.sheet.getLastRow() - 1, width).getValues() : [];
    const at = values.findIndex((r) => String(r[t.cols.name]).trim() === name && !String(r[t.cols.tracking]).trim() && yes(r[t.cols.test]));
    const fresh = at < 0;
    const r = fresh ? Array.from({ length: width }, () => '') : values[at];
    const set = (k, v) => { if (t.cols[k] >= 0 && t.cols[k] < width) r[t.cols[k]] = v; };
    const id = fresh ? newOrderId_(t.sheet) : String(r[t.cols.id]).trim();
    set('id', id); set('name', name); set('phone', '0600000000');
    set('city', 'Casablanca'); set('address', 'Adresse de test, sandbox Ameex'); set('qty', 3); set('total', 300);
    set('items', '3 × Test poster · A4 = 300 MAD\nDelivery: free'); set('status', 'Confirmed'); set('notes', 'Sandbox check');
    set('test', true); set('courier', DEFAULT_COURIER);
    set('itemsData', JSON.stringify([{ pos: 1, type: 'catalog', name: 'Test poster', size: 'A4', qty: 3, unit: 100, total: 300 }]));
    set('advPaid', advance > 0); set('advAmount', advance > 0 ? advance : ''); set('advDate', advance > 0 ? now : '');
    if (fresh) set('date', now);
    const row = fresh ? t.sheet.getLastRow() + 1 : at + 2;
    t.sheet.getRange(row, t.cols.phone + 1).setNumberFormat('@');
    t.sheet.getRange(row, 1, 1, width).setValues([r]);
    SpreadsheetApp.flush();
    return id;
  });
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
function isPoster(item) { return item.type === 'catalog' || item.type === 'design' || item.type === 'template'; }
function tierKey(count) { return count >= 3 ? '3plus' : count === 2 ? '2' : '1'; }
function unitPrice(size, count, s) { return num(s[(size === 'a3' ? 'a3' : 'a4') + '_price_' + tierKey(Math.max(1, count))]); }
function templatePrice(id, size, count, s) {
  const z = size === 'a3' ? 'a3' : 'a4';
  return num(((s.template_prices || {})[id] || {})[z]) || num(s['template_price_' + z]) || unitPrice(z, count, s);
}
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
    const unit = i.type === 'iris' ? irisPrice(i.eyes, s)
      : i.type === 'template' ? templatePrice(i.id, i.size, posterCount, s)
      : unitPrice(i.size, posterCount, s);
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
  const freeByGift = yes(s.template_free_delivery) && list.some((i) => i.type === 'template');
  const freeDelivery = freeByCount || freeByIris || freeByGift;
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

  addAdminHeaders_(orders);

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
  orders.getRange(2, cols.cod + 1, rows, 1).setNumberFormat('0');
  orders.getRange(2, cols.cAt + 1, rows, 1).setNumberFormat('dd/MM/yyyy HH:mm');
  orders.getRange(2, cols.autoQ + 1, rows, 1).setNumberFormat('dd/MM/yyyy HH:mm:ss');
  orders.getRange(2, cols.callBack + 1, rows, 1).setNumberFormat('dd/MM/yyyy HH:mm');
  orders.getRange(2, cols.cFail + 1, rows, 1).setWrap(true);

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
  setupCosts_(settings, Session.getEffectiveUser().getEmail() + ' (setupAdmin)');
  settingsLogSheet_();
  expensesSheet_(true);
  targetsSheet_(true);
  setupProductsAdmin_();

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
  // Auto-send's safety net (does nothing while ameex_auto_send is FALSE).
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'ameexAutoSync')
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('ameexAutoSync').timeBased().everyMinutes(5).create();

  console.log('Admin ready. Team: ' + readTeam_().map((m) => m.email + ' (' + m.role + (m.active ? '' : ', inactive') + ')').join(', ') +
    ' | Possible duplicates flagged: ' + dups + (readSettings_().advance_payment_info ? '' : ' | advance_payment_info is empty: messages say the transfer details come in a next message'));
}

/** Adds the missing admin columns after the last one (ADMIN_HEADERS order). Safe to run again. */
function addAdminHeaders_(orders) {
  const head = orders.getRange(1, 1, 1, orders.getLastColumn()).getValues()[0].map(headerKey_);
  ADMIN_HEADERS.forEach((h) => {
    if (head.indexOf(headerKey_(h)) >= 0) return;
    const col = head.length + 1;
    if (col > orders.getMaxColumns()) orders.insertColumnsAfter(orders.getMaxColumns(), 1);
    orders.getRange(1, col).setValue(h).setFontWeight('bold');
    head.push(headerKey_(h));
  });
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
      if (cols.costSnap >= 0 && FINAL_STATUSES.indexOf(status) >= 0) {
        const r = sheet.getRange(row, 1, 1, sheet.getLastColumn()).getValues()[0];
        if (freezeCost_(r, cols, status, who, now)) sheet.getRange(row, cols.costSnap + 1).setValue(r[cols.costSnap]);
      }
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

// ================================================================ SETTINGS PAGE (owner)
// The admin's Settings page edits the Settings tab: every row, grouped and
// labelled (SETTINGS_SCHEMA), each value checked here before it is written.
// Only the rows that changed are written, each one logged in "Settings log"
// (date, who, key, old value, new value). Secrets live in Script Properties:
// they never appear here.

const SETTINGS_LOG = 'Settings log';
const SETTINGS_LOG_HEAD = ['Date', 'Who', 'Key', 'Old value', 'New value'];
// What the site reads (publicSettings_): a change here asks for "Publish now".
const PUBLIC_KEYS = [
  'a4_price_1', 'a4_price_2', 'a4_price_3plus', 'a3_price_1', 'a3_price_2', 'a3_price_3plus',
  'delivery_fee', 'free_delivery_from', 'discount_from', 'discount_percent', 'whatsapp', 'instagram',
  'max_uploads', 'store_open', 'iris_price_1', 'iris_price_2', 'iris_price_3', 'iris_price_4plus',
  'iris_extra_eye', 'iris_free_delivery', 'advance_amount', 'a4_frame_cm', 'a3_frame_cm',
  'template_price_a4', 'template_price_a3', 'template_free_delivery', 'templates_open',
];
const SETTINGS_GROUPS = ['Prices', 'Delivery & discounts', 'Iris', 'Advance', 'Frames', 'Store', 'Ameex', 'Costs', 'Other'];
// type: money (a price, ≥ 0), int (whole number ≥ 0), percent (0 to 100), rate (> 0), bool, text, textarea, url, phone, select.
const SETTINGS_SCHEMA = [
  { key: 'a4_price_1', group: 'Prices', label: 'A4, 1 poster', type: 'money' },
  { key: 'a4_price_2', group: 'Prices', label: 'A4, each of 2 posters', type: 'money' },
  { key: 'a4_price_3plus', group: 'Prices', label: 'A4, each of 3 or more', type: 'money' },
  { key: 'a3_price_1', group: 'Prices', label: 'A3, 1 poster', type: 'money' },
  { key: 'a3_price_2', group: 'Prices', label: 'A3, each of 2 posters', type: 'money' },
  { key: 'a3_price_3plus', group: 'Prices', label: 'A3, each of 3 or more', type: 'money' },
  { key: 'template_price_a4', group: 'Prices', label: 'Photo gift, A4', type: 'money', help: '0 = same prices as the posters' },
  { key: 'template_price_a3', group: 'Prices', label: 'Photo gift, A3', type: 'money', help: '0 = same prices as the posters' },
  { key: 'delivery_fee', group: 'Delivery & discounts', label: 'Delivery fee', type: 'money' },
  { key: 'free_delivery_from', group: 'Delivery & discounts', label: 'Free delivery from (prints)', type: 'int', help: '0 = never free' },
  { key: 'template_free_delivery', group: 'Delivery & discounts', label: 'Free delivery with a photo gift', type: 'bool' },
  { key: 'discount_from', group: 'Delivery & discounts', label: 'Discount from (posters)', type: 'int', help: '0 = no discount' },
  { key: 'discount_percent', group: 'Delivery & discounts', label: 'Discount', type: 'percent' },
  { key: 'iris_price_1', group: 'Iris', label: '1 eye', type: 'money' },
  { key: 'iris_price_2', group: 'Iris', label: '2 eyes (Duo)', type: 'money' },
  { key: 'iris_price_3', group: 'Iris', label: '3 eyes', type: 'money' },
  { key: 'iris_price_4plus', group: 'Iris', label: '4 eyes', type: 'money' },
  { key: 'iris_extra_eye', group: 'Iris', label: 'Each eye after 4', type: 'money' },
  { key: 'iris_free_delivery', group: 'Iris', label: 'Free delivery with an Iris', type: 'bool' },
  { key: 'advance_amount', group: 'Advance', label: 'Advance amount', type: 'money', help: '0 = no advance' },
  { key: 'advance_payment_info', group: 'Advance', label: 'Where to send the advance', type: 'textarea', help: 'Goes into the WhatsApp confirmation' },
  { key: 'a4_frame_cm', group: 'Frames', label: 'A4 frame, outside size (cm)', type: 'text', help: 'Short side first, e.g. 23 × 30' },
  { key: 'a3_frame_cm', group: 'Frames', label: 'A3 frame, outside size (cm)', type: 'text', help: 'Short side first, e.g. 30 × 40' },
  { key: 'store_open', group: 'Store', label: 'Shop open', type: 'bool', help: 'Off: the site shows a notice and orders are paused' },
  { key: 'templates_open', group: 'Store', label: 'Photo gifts on the shop', type: 'bool', help: 'Off: the page is hidden from customers' },
  { key: 'whatsapp', group: 'Store', label: 'WhatsApp number', type: 'phone', help: 'International, e.g. 212703530147' },
  { key: 'instagram', group: 'Store', label: 'Instagram link', type: 'url' },
  { key: 'max_uploads', group: 'Store', label: 'Most photos per order', type: 'int' },
  { key: 'ameex_auto_send', group: 'Ameex', label: 'Send to Ameex by itself', type: 'bool' },
  { key: 'ameex_auto_stage', group: 'Ameex', label: 'When an order reaches', type: 'select', options: AUTO_STAGES },
  { key: 'cost_print_a4', group: 'Costs', label: 'Printing, A4', type: 'money' },
  { key: 'cost_print_a3', group: 'Costs', label: 'Printing, A3', type: 'money' },
  { key: 'cost_print_a5', group: 'Costs', label: 'Printing, A5 (Iris)', type: 'money' },
  { key: 'cost_frame_a4', group: 'Costs', label: 'Frame, A4', type: 'money', help: 'Supplier tiers: 55 / 30 / 26' },
  { key: 'cost_frame_a3', group: 'Costs', label: 'Frame, A3', type: 'money', help: 'Supplier tiers: 80 / 43 / 38' },
  { key: 'cost_frame_a5', group: 'Costs', label: 'Frame, 15 × 21 (Iris)', type: 'money', help: 'Supplier tiers: 39 / 21 / 18' },
  { key: 'cost_packaging', group: 'Costs', label: 'Packaging, per order', type: 'money' },
  { key: 'cost_shipping', group: 'Costs', label: 'Ameex, per delivered parcel', type: 'money', help: 'Returns cost 0' },
  { key: 'usd_to_mad', group: 'Costs', label: '1 US dollar in DH', type: 'rate', help: 'For expenses entered in $' },
];
const SCHEMA_BY_KEY = {};
SETTINGS_SCHEMA.forEach((d) => (SCHEMA_BY_KEY[d.key] = d));
// The price tiers that should not go up as the customer buys more.
const TIER_CHECKS = [
  ['a4_price_1', 'a4_price_2', 'A4: 2 posters cost more each than 1'],
  ['a4_price_2', 'a4_price_3plus', 'A4: 3+ posters cost more each than 2'],
  ['a3_price_1', 'a3_price_2', 'A3: 2 posters cost more each than 1'],
  ['a3_price_2', 'a3_price_3plus', 'A3: 3+ posters cost more each than 2'],
];

/** A Settings cell as the page shows it: true/false, a number, or text. */
function settingValue_(def, v) {
  if (def && def.type === 'bool') return yes(v);
  if (def && ['money', 'int', 'percent', 'rate'].indexOf(def.type) >= 0) {
    const n = Number(String(v).trim().replace(',', '.'));
    return String(v).trim() === '' || !isFinite(n) ? String(v) : n;
  }
  return v === null || v === undefined ? '' : String(v);
}

/** Checks one value. { value } to write, or { error } in plain words. */
function checkSetting_(def, raw) {
  const type = def ? def.type : 'text';
  const s = String(raw === null || raw === undefined ? '' : raw).trim();
  if (['money', 'int', 'percent', 'rate'].indexOf(type) >= 0) {
    if (s === '') return { error: 'Enter a number' };
    const n = Number(s.replace(',', '.'));
    if (!isFinite(n)) return { error: 'Enter a number' };
    if (n < 0) return { error: 'Can’t be negative' };
    if (type === 'int' && Math.floor(n) !== n) return { error: 'Enter a whole number' };
    if (type === 'percent' && n > 100) return { error: 'At most 100' };
    if (type === 'rate' && n <= 0) return { error: 'Must be more than 0' };
    return { value: Math.round(n * 100) / 100 };
  }
  if (type === 'bool') {
    if (raw === true || raw === false) return { value: raw };
    if (/^(true|false)$/i.test(s)) return { value: s.toUpperCase() === 'TRUE' };
    return { error: 'On or off' };
  }
  if (type === 'select') return def.options.indexOf(s) >= 0 ? { value: s } : { error: 'Choose one of: ' + def.options.join(', ') };
  if (type === 'phone') {
    const d = s.replace(/[\s+().-]/g, '');
    return /^\d{8,15}$/.test(d) ? { value: d } : { error: 'Digits only, with the country code' };
  }
  if (type === 'url') return s === '' || /^https:\/\/\S+$/.test(s) ? { value: s.slice(0, 300) } : { error: 'A link starting with https://' };
  if (type === 'textarea') return s.length <= 1000 ? { value: multiline_(raw, 1000) } : { error: 'At most 1000 characters' };
  if (s.length > 300) return { error: 'At most 300 characters' };
  return { value: safe_(s) };
}

/** "Price goes up as they buy more": warnings only, never blocking. */
function settingsWarnings_(s) {
  const out = [];
  TIER_CHECKS.forEach(([a, b, text]) => {
    const x = Number(s[a]);
    const y = Number(s[b]);
    if (s[a] !== undefined && s[b] !== undefined && isFinite(x) && isFinite(y) && y > x) out.push(text);
  });
  return out;
}

function settingsSheet_() {
  return SpreadsheetApp.getActive().getSheetByName(SETTINGS);
}

function settingsLogSheet_() {
  const ss = SpreadsheetApp.getActive();
  let log = ss.getSheetByName(SETTINGS_LOG);
  if (!log) {
    log = ss.insertSheet(SETTINGS_LOG);
    log.getRange(1, 1, 1, SETTINGS_LOG_HEAD.length).setValues([SETTINGS_LOG_HEAD]).setFontWeight('bold');
    log.setFrozenRows(1);
  }
  return log;
}

const logCell_ = (v) => (v === true ? 'TRUE' : v === false ? 'FALSE' : v === null || v === undefined ? '' : String(v));

function logSettings_(entries) {
  if (!entries.length) return;
  const log = settingsLogSheet_();
  const rows = entries.map((e) => [e.at || new Date(), e.who, e.key, logCell_(e.was), logCell_(e.now)]);
  log.getRange(log.getLastRow() + 1, 1, rows.length, SETTINGS_LOG_HEAD.length).setValues(rows);
}

/** Settings tab rows: [{ key, value, note, row }] in sheet order. */
function settingsRows_() {
  const values = settingsSheet_().getDataRange().getValues();
  const out = [];
  values.slice(1).forEach((r, i) => {
    const key = String(r[0] || '').trim();
    if (!key) return;
    out.push({ key, value: r[1], note: String(r[2] || '').trim(), row: i + 2 });
  });
  return out;
}

/** op settings (owner): every row, its group, label and input. */
function adminSettings_(user) {
  ownerOnly_(user);
  const s = readSettings_();
  const rows = settingsRows_().map((x) => {
    const def = SCHEMA_BY_KEY[x.key];
    return {
      key: x.key, value: settingValue_(def, x.value), note: x.note,
      group: def ? def.group : 'Other', label: def ? def.label : x.key, type: def ? def.type : 'text',
      help: def && def.help ? def.help : '', options: def && def.options ? def.options : null,
      public: PUBLIC_KEYS.indexOf(x.key) >= 0,
    };
  });
  return { ok: true, groups: SETTINGS_GROUPS, rows, warnings: settingsWarnings_(s) };
}

/**
 * op saveSettings (owner): { changes: [{ key, value, was }] }. "was" is the
 * value the page showed: if the sheet holds something else now, nothing is
 * written ('settings-changed'). Writes only the rows whose value changes.
 */
function adminSaveSettings_(user, body) {
  ownerOnly_(user);
  const list = Array.isArray(body.changes) ? body.changes : [];
  if (!list.length || list.length > 80) fail_('invalid');
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = settingsSheet_();
    const rows = {};
    settingsRows_().forEach((x) => { if (!(x.key in rows)) rows[x.key] = x; });
    const errors = {};
    const stale = [];
    const writes = [];
    list.forEach((c) => {
      const key = String(c && c.key || '').trim();
      const cur = rows[key];
      if (!cur) { errors[key || '?'] = 'Not in the Settings tab'; return; }
      const def = SCHEMA_BY_KEY[key];
      const check = checkSetting_(def, c.value);
      if (check.error) { errors[key] = check.error; return; }
      const now = settingValue_(def, cur.value);
      if (c.was !== undefined && logCell_(settingValue_(def, c.was)) !== logCell_(now)) { stale.push(key); return; }
      if (logCell_(check.value) === logCell_(now)) return; // unchanged
      writes.push({ key, row: cur.row, was: cur.value, now: check.value });
    });
    const bad = Object.keys(errors);
    if (bad.length) return { ok: false, error: 'invalid', message: bad.map((k) => (SCHEMA_BY_KEY[k] ? SCHEMA_BY_KEY[k].label : k) + ': ' + errors[k]).join('\n') };
    if (stale.length) return { ok: false, error: 'settings-changed', message: stale.join(', ') };
    const at = new Date();
    writes.forEach((w) => sheet.getRange(w.row, 2).setValue(w.now));
    logSettings_(writes.map((w) => ({ at, who: user.email, key: w.key, was: w.was, now: w.now })));
    if (writes.length) {
      CacheService.getScriptCache().remove(CATALOG_KEY);
      SpreadsheetApp.flush();
    }
    const changed = writes.map((w) => w.key);
    return {
      ok: true, changed,
      publish: changed.some((k) => PUBLIC_KEYS.indexOf(k) >= 0),
      warnings: settingsWarnings_(readSettings_()),
    };
  } finally {
    lock.releaseLock();
  }
}

/** op settingsLog (owner): the newest entries first, 50 at a time. */
function adminSettingsLog_(user, body) {
  ownerOnly_(user);
  const sheet = SpreadsheetApp.getActive().getSheetByName(SETTINGS_LOG);
  if (!sheet || sheet.getLastRow() < 2) return { ok: true, entries: [], total: 0 };
  const all = sheet.getRange(2, 1, sheet.getLastRow() - 1, SETTINGS_LOG_HEAD.length).getValues();
  const offset = Math.max(0, Math.floor(Number(body.offset) || 0));
  const entries = all.reverse().slice(offset, offset + 50).map((r) => ({
    at: isoOf_(r[0]), who: String(r[1] || ''), key: String(r[2] || ''), was: String(r[3]), now: String(r[4]),
    label: SCHEMA_BY_KEY[String(r[2])] ? SCHEMA_BY_KEY[String(r[2])].label : String(r[2] || ''),
  }));
  return { ok: true, entries, total: all.length };
}

// ================================================================ COSTS, EXPENSES, PROFIT (owner)
// Order costs come from Settings (cost_print_*, cost_frame_*, cost_packaging,
// cost_shipping). When an order becomes Delivered or Returned, its costs are
// frozen in "Cost snapshot" (JSON): later changes to Settings never change
// past results. The owner can recalculate one order on purpose.
// Expenses (ads and everything else) are rules in the Expenses tab, counted
// day by day in a period, never copied into rows.
// Every number here goes to the owner only (ownerOnly_): staff never receive
// costs, profit or ad spend.

const FINAL_STATUSES = ['Delivered', 'Returned'];
const PIPELINE_STATUSES = ['Confirmed', 'Courier success', 'Printing', 'Shipped'];
const COST_DEFAULTS = {
  cost_print_a4: 8, cost_print_a3: 15, cost_print_a5: 8,
  cost_frame_a4: 30, cost_frame_a3: 43, cost_frame_a5: 18,
  cost_packaging: 10, cost_shipping: 35, usd_to_mad: 10,
};
const COST_NOTES = {
  cost_print_a4: 'Owner only: printing one A4 poster (MAD)',
  cost_print_a3: 'Owner only: printing one A3 poster (MAD)',
  cost_print_a5: 'Owner only: printing one A5 Iris print (MAD)',
  cost_frame_a4: 'Owner only: one A4 frame, what you pay now (supplier tiers 55 / 30 / 26)',
  cost_frame_a3: 'Owner only: one A3 frame, what you pay now (supplier tiers 80 / 43 / 38)',
  cost_frame_a5: 'Owner only: one 15 × 21 frame for Iris (supplier tiers 39 / 21 / 18)',
  cost_packaging: 'Owner only: packaging, per order (MAD)',
  cost_shipping: 'Owner only: Ameex, per delivered parcel (MAD). Returns cost 0',
  usd_to_mad: 'Owner only: 1 US dollar in DH, for expenses entered in $',
};
const OLD_COST_KEYS = ['cost_a4', 'cost_a3', 'cost_iris'];
const SIZES = ['A4', 'A3', 'A5'];
const r2_ = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** The unit costs from Settings; missing: the keys that are empty or not numbers. */
function costRates_(s) {
  const out = { print: {}, frame: {}, packaging: 0, shipping: 0, missing: [] };
  const read = (key) => {
    const v = s[key];
    const n = Number(String(v === undefined || v === null ? '' : v).trim().replace(',', '.'));
    if (v === undefined || String(v).trim() === '' || !isFinite(n) || n < 0) { out.missing.push(key); return null; }
    return n;
  };
  SIZES.forEach((z) => {
    out.print[z] = read('cost_print_' + z.toLowerCase());
    out.frame[z] = read('cost_frame_' + z.toLowerCase());
  });
  out.packaging = read('cost_packaging');
  out.shipping = read('cost_shipping');
  out.set = out.missing.length === 0;
  return out;
}

let COST_RATES = null; // this execution
function costRatesNow_() {
  if (!COST_RATES) COST_RATES = costRates_(readSettings_());
  return COST_RATES;
}

const sizeOf_ = (l) => {
  if (l.type === 'iris') return 'A5';
  const z = String(l.size || '').toUpperCase();
  return SIZES.indexOf(z) >= 0 ? z : 'A4';
};

/**
 * One order's costs under a status: print and frame for each item (by size,
 * × qty; Iris uses A5), packaging once, shipping only when Delivered.
 * missing: the Settings keys it needed that are empty.
 */
function orderCost_(lines, status, rates) {
  const out = { print: 0, frame: 0, packaging: 0, shipping: 0, missing: [] };
  const need = (v, key) => {
    if (v === null || v === undefined) { if (out.missing.indexOf(key) < 0) out.missing.push(key); return 0; }
    return v;
  };
  if (!lines.length) out.missing.push('items');
  lines.forEach((l) => {
    const z = sizeOf_(l);
    const q = Math.max(1, Math.floor(Number(l.qty) || 1));
    out.print += q * need(rates.print[z], 'cost_print_' + z.toLowerCase());
    out.frame += q * need(rates.frame[z], 'cost_frame_' + z.toLowerCase());
  });
  out.packaging = need(rates.packaging, 'cost_packaging');
  out.shipping = status === 'Delivered' ? need(rates.shipping, 'cost_shipping') : 0;
  ['print', 'frame', 'packaging', 'shipping'].forEach((k) => (out[k] = r2_(out[k])));
  return out;
}

function readSnap_(v) {
  const t = String(v === null || v === undefined ? '' : v).trim();
  if (!t) return null;
  try {
    const s = JSON.parse(t);
    return s && typeof s === 'object' ? s : null;
  } catch (err) {
    return null;
  }
}

/**
 * Freezes the order's costs in "Cost snapshot" when it is Delivered or
 * Returned and has none yet (or one taken under the other final status).
 * Keeps "frame reused". Returns true when the cell changed.
 */
function freezeCost_(r, cols, status, by, now, force) {
  if (cols.costSnap === undefined || cols.costSnap < 0 || FINAL_STATUSES.indexOf(status) < 0) return false;
  const old = readSnap_(r[cols.costSnap]);
  if (old && old.status === status && !force) return false;
  const c = orderCost_(itemsOf_(r, cols, null), status, costRatesNow_());
  const snap = {
    v: 1, status, at: (now || new Date()).toISOString(), by: String(by || ''),
    print: c.print, frame: c.frame, packaging: c.packaging, shipping: c.shipping,
    frameReused: !!(old && old.frameReused), missing: c.missing,
  };
  r[cols.costSnap] = JSON.stringify(snap);
  return true;
}

/** The order's revenue under the counting rules (Delivered: total; Returned: the advance kept). */
function revenueOf_(o) {
  if (o.test || o.status === 'Cancelled') return 0;
  if (o.status === 'Returned') return o.advancePaid ? o.advanceAmount : 0;
  return o.total;
}

/**
 * The cost/profit breakdown of one order (owner): frozen when Delivered or
 * Returned with a snapshot, else computed now (in progress: as if delivered).
 */
function orderMoney_(o, snap, lines, rates) {
  const status = FINAL_STATUSES.indexOf(o.status) >= 0 ? o.status : 'Delivered';
  const frozen = !!(snap && FINAL_STATUSES.indexOf(o.status) >= 0);
  const c = frozen ? snap : orderCost_(lines, status, rates);
  const frameReused = !!(frozen && snap.frameReused && o.status === 'Returned');
  const parts = { print: r2_(c.print), frame: frameReused ? 0 : r2_(c.frame), packaging: r2_(c.packaging), shipping: r2_(c.shipping) };
  const cost = r2_(parts.print + parts.frame + parts.packaging + parts.shipping);
  const revenue = r2_(o.status === 'Returned' || o.status === 'Delivered' || o.test || o.status === 'Cancelled' ? revenueOf_(o) : o.total);
  const missing = (c.missing || []).slice();
  return {
    revenue, cost, parts, profit: missing.length ? null : r2_(revenue - cost),
    frozen, frozenAt: frozen ? String(snap.at || '') : '', frameReused, missing,
    expected: FINAL_STATUSES.indexOf(o.status) < 0,
  };
}

// ---------------------------------------------------------------- owner actions on one order

/** op recalcCost (owner): freezes the order's costs again with today's Settings. */
function adminRecalcCost_(user, body) {
  ownerOnly_(user);
  const id = cleanId_(body.id);
  return withOrders_((t) => {
    needCols_(t.cols, ['costSnap']);
    const o = orderRow_(t, id);
    const status = String(o.r[t.cols.status] || '').trim();
    if (FINAL_STATUSES.indexOf(status) < 0) fail_('not-final');
    freezeCost_(o.r, t.cols, status, user.email, new Date(), true);
    o.save(['costSnap']);
    SpreadsheetApp.flush();
    return { ok: true, order: shape_(o.r, t.cols, user) };
  });
}

/** op frameReused (owner): a Returned order's frame went back in stock (its frame cost is removed). */
function adminFrameReused_(user, body) {
  ownerOnly_(user);
  const id = cleanId_(body.id);
  return withOrders_((t) => {
    needCols_(t.cols, ['costSnap']);
    const o = orderRow_(t, id);
    const status = String(o.r[t.cols.status] || '').trim();
    if (status !== 'Returned') fail_('not-returned');
    if (!readSnap_(o.r[t.cols.costSnap])) freezeCost_(o.r, t.cols, status, user.email, new Date());
    const snap = readSnap_(o.r[t.cols.costSnap]);
    snap.frameReused = body.on === true;
    o.r[t.cols.costSnap] = JSON.stringify(snap);
    o.save(['costSnap']);
    SpreadsheetApp.flush();
    return { ok: true, order: shape_(o.r, t.cols, user) };
  });
}

// ---------------------------------------------------------------- days

/** "yyyy-MM-dd" in Morocco's time zone. */
function dayKey_(d) {
  return Utilities.formatDate(d, TZ, 'yyyy-MM-dd');
}
const KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const keyDate_ = (k) => new Date(Date.UTC(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1, Number(k.slice(8, 10))));
const keyOf_ = (d) => d.toISOString().slice(0, 10);
const addDays_ = (k, n) => keyOf_(new Date(keyDate_(k).getTime() + n * DAY_MS));
const daysBetween_ = (a, b) => Math.round((keyDate_(b) - keyDate_(a)) / DAY_MS);
const daysInMonth_ = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); // m: 0-11

/** A cell (Date or text) -> "yyyy-MM-dd", or ''. */
function cellKey_(v) {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v === 'object' && typeof v.getTime === 'function') return isNaN(v.getTime()) ? '' : dayKey_(v);
  const s = String(v).trim();
  if (KEY_RE.test(s) && !isNaN(keyDate_(s).getTime())) return s;
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); // 01/12/2026, as the sheet may show it
  if (m) return m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
  return '';
}

function validKey_(k) {
  const s = String(k || '').trim();
  return KEY_RE.test(s) && keyOf_(keyDate_(s)) === s ? s : '';
}

// ---------------------------------------------------------------- expenses

const EXPENSES = 'Expenses';
const EXPENSE_HEAD = ['Id', 'Name', 'Category', 'Amount', 'Currency', 'Repeat', 'Start date', 'End date', 'Platform/Campaign', 'Note', 'Active'];
const EXPENSE_CATEGORIES = ['Ads', 'Packaging & supplies', 'Software & subscriptions', 'Salaries', 'Rent', 'Phone & internet', 'Other'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const EXPENSE_COLS = { id: 'id', name: 'name', category: 'category', amount: 'amount', currency: 'currency', repeat: 'repeat', start: 'start date', end: 'end date', platform: 'platform/campaign', note: 'note', active: 'active' };

function expensesSheet_(create) {
  const ss = SpreadsheetApp.getActive();
  let sheet = ss.getSheetByName(EXPENSES);
  if (!sheet && create) {
    sheet = ss.insertSheet(EXPENSES);
    sheet.getRange(1, 1, 1, EXPENSE_HEAD.length).setValues([EXPENSE_HEAD]).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function expenseCols_(sheet) {
  const head = sheet.getRange(1, 1, 1, Math.max(1, sheet.getLastColumn())).getValues()[0].map((h) => String(h).trim().toLowerCase());
  const out = {};
  Object.keys(EXPENSE_COLS).forEach((k) => (out[k] = head.indexOf(EXPENSE_COLS[k])));
  return out;
}

/**
 * The Repeat cell, read: "Once", "Daily", "Weekly on Monday", "Monthly on day 31",
 * "Yearly on 10 March", "Override of EXP-7". Missing parts come from the start date.
 */
function parseRepeat_(text, start) {
  const t = String(text || '').trim().toLowerCase();
  const d = start ? keyDate_(start) : null;
  if (!t || /^(once|one-off|one off)$/.test(t)) return { kind: 'once' };
  if (t === 'daily') return { kind: 'daily' };
  let m = t.match(/^weekly(?: on (\w+))?$/);
  if (m) {
    const w = m[1] ? WEEKDAYS.findIndex((x) => x.toLowerCase().indexOf(m[1].slice(0, 3)) === 0) : -1;
    return { kind: 'weekly', weekday: w >= 0 ? w : d ? d.getUTCDay() : 1 };
  }
  m = t.match(/^monthly(?: on (?:day )?(\d{1,2}))?$/);
  if (m) return { kind: 'monthly', day: Math.min(31, Math.max(1, Number(m[1]) || (d ? d.getUTCDate() : 1))) };
  m = t.match(/^yearly(?: on (\d{1,2}) (\w+))?$/);
  if (m) {
    const mo = m[2] ? MONTHS.findIndex((x) => x.toLowerCase().indexOf(m[2].slice(0, 3)) === 0) : -1;
    return { kind: 'yearly', day: Number(m[1]) || (d ? d.getUTCDate() : 1), month: mo >= 0 ? mo : d ? d.getUTCMonth() : 0 };
  }
  m = t.match(/^override(?: of)? (\S+)$/);
  if (m) return { kind: 'override', of: m[1].toUpperCase() };
  return { kind: 'once' };
}

function repeatText_(r) {
  if (r.kind === 'daily') return 'Daily';
  if (r.kind === 'weekly') return 'Weekly on ' + WEEKDAYS[r.weekday];
  if (r.kind === 'monthly') return 'Monthly on day ' + r.day;
  if (r.kind === 'yearly') return 'Yearly on ' + r.day + ' ' + MONTHS[r.month];
  if (r.kind === 'override') return 'Override of ' + r.of;
  return 'Once';
}

/** Expenses tab -> rules. */
function readExpenses_() {
  const sheet = expensesSheet_(false);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const c = expenseCols_(sheet);
  const get = (r, k) => (c[k] >= 0 ? r[c[k]] : '');
  return sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues().map((r, i) => {
    const start = cellKey_(get(r, 'start'));
    const cur = String(get(r, 'currency') || 'MAD').trim().toUpperCase();
    const activeCell = get(r, 'active');
    return {
      row: i + 2,
      id: String(get(r, 'id') || '').trim().toUpperCase(),
      name: String(get(r, 'name') || '').trim(),
      category: String(get(r, 'category') || '').trim() || 'Other',
      amount: Number(String(get(r, 'amount')).replace(',', '.')) || 0,
      currency: cur === 'USD' || cur === '$' ? 'USD' : 'MAD',
      repeat: parseRepeat_(get(r, 'repeat'), start),
      start, end: cellKey_(get(r, 'end')),
      platform: String(get(r, 'platform') || '').trim(),
      note: String(get(r, 'note') || '').trim(),
      active: activeCell === '' || activeCell === null ? true : yes(activeCell),
    };
  }).filter((x) => x.id && x.start);
}

/** Does the rule fall on this day ("yyyy-MM-dd")? */
function occursOn_(rule, key) {
  if (key < rule.start || (rule.end && key > rule.end)) return false;
  const r = rule.repeat;
  if (r.kind === 'once' || r.kind === 'override') return key === rule.start;
  if (r.kind === 'daily') return true;
  const d = keyDate_(key);
  if (r.kind === 'weekly') return d.getUTCDay() === r.weekday;
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  if (r.kind === 'monthly') return d.getUTCDate() === Math.min(r.day, daysInMonth_(y, m)); // day 31 = the month's last day
  if (r.kind === 'yearly') return m === r.month && d.getUTCDate() === Math.min(r.day, daysInMonth_(y, m));
  return false;
}

const toMad_ = (rule, usd) => r2_(rule.currency === 'USD' ? rule.amount * usd : rule.amount);

/**
 * Every expense that falls between two days (both included), in MAD.
 * A single-day override ("ads were $5 on 12 Dec") replaces its rule that day.
 */
function expenseDays_(rules, from, to, usd) {
  const out = [];
  if (!from || !to || to < from) return out;
  const live = rules.filter((x) => x.active);
  const overrides = {};
  live.filter((x) => x.repeat.kind === 'override').forEach((x) => (overrides[x.repeat.of + '|' + x.start] = x));
  const used = {};
  const plain = live.filter((x) => x.repeat.kind !== 'override');
  const n = Math.min(daysBetween_(from, to), 800);
  for (let i = 0; i <= n; i++) {
    const day = addDays_(from, i);
    plain.forEach((rule) => {
      if (!occursOn_(rule, day)) return;
      const o = overrides[rule.id + '|' + day];
      if (o) used[o.id] = true;
      const src = o || rule;
      out.push({ day, id: rule.id, name: rule.name, category: rule.category, platform: rule.platform, amount: src.amount, currency: src.currency, mad: toMad_(src, usd), override: !!o });
    });
  }
  // An override on a day its rule doesn't fall on still counts (it says what was spent).
  live.filter((x) => x.repeat.kind === 'override' && !used[x.id] && x.start >= from && x.start <= to).forEach((o) => {
    const base = plain.filter((x) => x.id === o.repeat.of)[0] || o;
    out.push({ day: o.start, id: base.id, name: base.name || o.name, category: base.category || o.category, platform: base.platform || o.platform, amount: o.amount, currency: o.currency, mad: toMad_(o, usd), override: true });
  });
  return out;
}

const isAds_ = (category) => /^ads?$/i.test(String(category || '').trim());

function nextExpenseId_(rules) {
  const top = rules.reduce((m, x) => Math.max(m, Number((x.id.match(/^EXP-(\d+)$/) || [])[1]) || 0), 0);
  return 'EXP-' + (top + 1);
}

function expenseCategories_(rules) {
  const out = EXPENSE_CATEGORIES.slice();
  rules.forEach((x) => { if (x.category && out.indexOf(x.category) < 0) out.push(x.category); });
  return out;
}

function shapeExpense_(x, usd) {
  return {
    id: x.id, name: x.name, category: x.category, amount: x.amount, currency: x.currency, mad: toMad_(x, usd),
    repeat: x.repeat, repeatText: repeatText_(x.repeat), start: x.start, end: x.end, platform: x.platform,
    note: x.note, active: x.active,
  };
}

function today_() {
  return dayKey_(new Date());
}

/** op expenses (owner): the rules, the categories, the next 30 days. */
function adminExpenses_(user) {
  ownerOnly_(user);
  const s = readSettings_();
  const usd = Number(s.usd_to_mad) || COST_DEFAULTS.usd_to_mad;
  const rules = readExpenses_();
  const today = today_();
  const upcoming = expenseDays_(rules, addDays_(today, 1), addDays_(today, 30), usd);
  return {
    ok: true, today, usdToMad: usd,
    rules: rules.map((x) => shapeExpense_(x, usd)),
    categories: expenseCategories_(rules),
    upcoming: { list: upcoming, total: r2_(upcoming.reduce((n, x) => n + x.mad, 0)) },
  };
}

/** Checks an expense the page sends. */
function cleanExpense_(e) {
  if (!e || typeof e !== 'object') fail_('invalid');
  const name = text_(e.name, 80);
  const category = text_(e.category, 40);
  const amount = Number(String(e.amount).replace(',', '.'));
  const currency = String(e.currency || 'MAD').toUpperCase();
  const start = validKey_(e.start);
  const end = e.end ? validKey_(e.end) : '';
  if (!name || !category || !isFinite(amount) || amount < 0 || ['MAD', 'USD'].indexOf(currency) < 0 || !start) fail_('invalid');
  if (e.end && (!end || end < start)) fail_('invalid');
  const kinds = ['once', 'daily', 'weekly', 'monthly', 'yearly'];
  const rp = e.repeat && typeof e.repeat === 'object' ? e.repeat : { kind: 'once' };
  if (kinds.indexOf(rp.kind) < 0) fail_('invalid');
  const d = keyDate_(start);
  const repeat = { kind: rp.kind };
  if (rp.kind === 'weekly') repeat.weekday = rp.weekday >= 0 && rp.weekday <= 6 ? Math.floor(rp.weekday) : d.getUTCDay();
  if (rp.kind === 'monthly') repeat.day = rp.day >= 1 && rp.day <= 31 ? Math.floor(rp.day) : d.getUTCDate();
  if (rp.kind === 'yearly') {
    repeat.day = rp.day >= 1 && rp.day <= 31 ? Math.floor(rp.day) : d.getUTCDate();
    repeat.month = rp.month >= 0 && rp.month <= 11 ? Math.floor(rp.month) : d.getUTCMonth();
  }
  return {
    name: safe_(name), category: safe_(category), amount: r2_(amount), currency, repeat, start, end,
    platform: safe_(text_(e.platform, 80)), note: safe_(text_(e.note, 200)), active: e.active !== false,
  };
}

function expenseRow_(head, x) {
  return head.map((h) => {
    const k = String(h).trim().toLowerCase();
    if (k === 'id') return x.id;
    if (k === 'name') return x.name;
    if (k === 'category') return x.category;
    if (k === 'amount') return x.amount;
    if (k === 'currency') return x.currency;
    if (k === 'repeat') return repeatText_(x.repeat);
    if (k === 'start date') return x.start;
    if (k === 'end date') return x.end || '';
    if (k === 'platform/campaign') return x.platform;
    if (k === 'note') return x.note;
    if (k === 'active') return x.active;
    return '';
  });
}

function withExpenses_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = expensesSheet_(true);
    const head = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
    const c = expenseCols_(sheet);
    return fn({ sheet, head, c, rules: readExpenses_() });
  } finally {
    lock.releaseLock();
  }
}

function writeExpense_(t, x, row) {
  const values = expenseRow_(t.head, x);
  const at = row || t.sheet.getLastRow() + 1;
  const range = t.sheet.getRange(at, 1, 1, values.length);
  // Dates stay text ("2026-12-01"): read the same in every time zone.
  if (t.c.start >= 0) t.sheet.getRange(at, t.c.start + 1).setNumberFormat('@');
  if (t.c.end >= 0) t.sheet.getRange(at, t.c.end + 1).setNumberFormat('@');
  range.setValues([values]);
}

function findExpense_(t, id) {
  const rule = t.rules.filter((x) => x.id === String(id || '').trim().toUpperCase())[0];
  if (!rule) fail_('not-found');
  return rule;
}

/** op expenseSave (owner): a new expense (no id) or an edit of one. */
function adminExpenseSave_(user, body) {
  ownerOnly_(user);
  const x = cleanExpense_(body.expense);
  return withExpenses_((t) => {
    if (body.expense.id) {
      const old = findExpense_(t, body.expense.id);
      x.id = old.id;
      writeExpense_(t, x, old.row);
    } else {
      x.id = nextExpenseId_(t.rules);
      writeExpense_(t, x);
    }
    SpreadsheetApp.flush();
    return { ok: true, id: x.id };
  });
}

/** op expenseActive (owner): the rule's on/off switch. */
function adminExpenseActive_(user, body) {
  ownerOnly_(user);
  return withExpenses_((t) => {
    const rule = findExpense_(t, body.id);
    if (t.c.active < 0) fail_('not-set-up');
    t.sheet.getRange(rule.row, t.c.active + 1).setValue(body.active === true);
    return { ok: true };
  });
}

/**
 * op expenseChange (owner): "from this date, it costs X". The old rule ends the
 * day before (past days keep the old amount) and a new rule starts that day.
 */
function adminExpenseChange_(user, body) {
  ownerOnly_(user);
  const from = validKey_(body.from);
  const amount = Number(String(body.amount).replace(',', '.'));
  if (!from || !isFinite(amount) || amount < 0) fail_('invalid');
  return withExpenses_((t) => {
    const old = findExpense_(t, body.id);
    if (['once', 'override'].indexOf(old.repeat.kind) >= 0) fail_('invalid');
    if (old.end && from > old.end) fail_('invalid');
    const currency = ['MAD', 'USD'].indexOf(String(body.currency || '').toUpperCase()) >= 0 ? String(body.currency).toUpperCase() : old.currency;
    if (from <= old.start) {
      // Nothing before the change: it is a plain edit of the amount.
      const same = Object.assign({}, old, { amount: r2_(amount), currency });
      writeExpense_(t, same, old.row);
      return { ok: true, id: old.id };
    }
    t.sheet.getRange(old.row, t.c.end + 1).setNumberFormat('@').setValue(addDays_(from, -1));
    const next = Object.assign({}, old, {
      id: nextExpenseId_(t.rules), amount: r2_(amount), currency, start: from, end: old.end,
      note: safe_(text_('From ' + from + ', was ' + old.amount + ' ' + old.currency + ' (' + old.id + ')' + (old.note ? '. ' + old.note : ''), 200)),
    });
    writeExpense_(t, next);
    SpreadsheetApp.flush();
    return { ok: true, id: next.id };
  });
}

/** op expenseOverride (owner): one day's real amount for a rule ("ads were $5 on 12 Dec"). */
function adminExpenseOverride_(user, body) {
  ownerOnly_(user);
  const day = validKey_(body.day);
  const amount = Number(String(body.amount).replace(',', '.'));
  if (!day || !isFinite(amount) || amount < 0) fail_('invalid');
  return withExpenses_((t) => {
    let rule = findExpense_(t, body.id);
    if (rule.repeat.kind === 'override') fail_('invalid');
    // After a "change from a date", the same expense goes on under a new rule: use the one in effect that day.
    if (!occursOn_(rule, day)) {
      const same = t.rules.filter((x) => x.repeat.kind !== 'override' && x.name === rule.name && x.category === rule.category && x.platform === rule.platform && occursOn_(x, day))[0];
      if (same) rule = same;
    }
    const currency = ['MAD', 'USD'].indexOf(String(body.currency || '').toUpperCase()) >= 0 ? String(body.currency).toUpperCase() : rule.currency;
    const same = t.rules.filter((x) => x.repeat.kind === 'override' && x.repeat.of === rule.id && x.start === day)[0];
    const x = {
      id: same ? same.id : nextExpenseId_(t.rules), name: rule.name, category: rule.category, amount: r2_(amount), currency,
      repeat: { kind: 'override', of: rule.id }, start: day, end: day, platform: rule.platform,
      note: safe_(text_('Instead of ' + rule.amount + ' ' + rule.currency + ' that day', 200)), active: true,
    };
    writeExpense_(t, x, same ? same.row : 0);
    SpreadsheetApp.flush();
    return { ok: true, id: x.id };
  });
}

// ---------------------------------------------------------------- sources

const MEDIUMS = /^(cpc|cpm|paid|paid_social|paidsocial|social|ads?|email|organic|story|stories|reels?|feed|display|banner|video|influencer|bio)$/i;

/** "facebook", "Meta", "ig", "l.instagram.com", "facebook (fbclid)" -> one name. */
function normSource_(v) {
  const s = String(v || '').trim().toLowerCase().replace(/\s*\((fb|tt|g)clid\)$/, '').replace(/^(www|m|l|lm)\./, '').replace(/\.(com|net|org|ma)$/, '');
  if (!s) return 'direct';
  if (/^(facebook|fb|meta|instagram|ig|insta)$/.test(s)) return 'Meta';
  if (/^(tiktok|tt)$/.test(s)) return 'TikTok';
  if (/^(google|gads|adwords)$/.test(s)) return 'Google';
  if (s === 'direct') return 'direct';
  return s;
}

/**
 * An order's Source cell -> { source, campaign, content, lp, v, landing }.
 * The cell: "facebook / cpc / spring | lp=fan | v=a | content: story-1 | landing: /lp/fan/".
 */
function sourceOf_(text) {
  const all = String(text || '').split('|').map((x) => x.trim());
  const label = all[0];
  const parts = label.split(' / ').map((x) => x.trim()).filter(Boolean);
  const source = normSource_(parts[0] || 'direct');
  let campaign = parts.length >= 3 ? parts[2] : parts.length === 2 && !MEDIUMS.test(parts[1]) ? parts[1] : '';
  campaign = campaign.toLowerCase();
  const tag = (k) => {
    const hit = all.slice(1).filter((x) => x.toLowerCase().indexOf(k) === 0)[0];
    return hit ? hit.slice(k.length).trim() : '';
  };
  return { source, campaign, content: tag('content:').toLowerCase(), lp: tag('lp=').toLowerCase(), v: tag('v=').toLowerCase(), landing: tag('landing:') };
}

/**
 * An ad expense's Platform / campaign / ad ("Meta / spring-sale / story-1",
 * or with "·" as in the form's example "Meta · Winter sale") -> { source, campaign, content }.
 */
function adTarget_(text) {
  const parts = String(text || '').split(/\s*[\/·]\s*/).map((x) => x.trim()).filter(Boolean);
  return { source: parts.length ? normSource_(parts[0]) : '', campaign: (parts[1] || '').toLowerCase(), content: (parts[2] || '').toLowerCase() };
}

// ---------------------------------------------------------------- the Profit page

/** The highest stage an order reached: from its status and its Status log. */
const STAGE_RANK = { New: 0, 'No answer': 0, 'Awaiting advance': 0, Confirmed: 1, 'Courier success': 1, 'Courier failed': 1, Printing: 1, Shipped: 2, Delivered: 3, Returned: 3 };
function stageReached_(status, log) {
  let best = STAGE_RANK[status] !== undefined ? STAGE_RANK[status] : 0;
  String(log || '').split('\n').forEach((line) => {
    const m = line.match(/→ ([^·]+?) ·/);
    if (m && STAGE_RANK[m[1].trim()] !== undefined) best = Math.max(best, STAGE_RANK[m[1].trim()]);
  });
  return best;
}

/** One sheet row -> what the Profit page needs about it. */
function profitOrder_(r, cols, rates, products, settings) {
  const get = (k) => (cols[k] >= 0 && cols[k] < r.length ? r[cols[k]] : '');
  const id = String(get('id') || '').trim();
  if (!id) return null;
  const status = String(get('status') || '').trim() || 'New';
  const date = asDate_(get('date'));
  const snap = cols.costSnap >= 0 ? readSnap_(get('costSnap')) : null;
  const statusAt = asDate_(get('statusAt'));
  const paid = yes(get('advPaid'));
  const o = {
    id, status, name: String(get('name') || '').trim(), city: String(get('city') || '').trim(),
    date: date ? date.toISOString() : '', created: date ? dayKey_(date) : '',
    total: Number(get('total')) || 0, test: yes(get('test')),
    advancePaid: paid, advanceAmount: paid ? (Number(get('advAmount')) || advanceAmount_(settings)) : 0,
    source: String(get('source') || '').trim(), reached: stageReached_(status, get('log')),
  };
  o.lines = itemsOf_(r, cols, products).map((d) => {
    const p = d.type === 'catalog' && products ? products[String(d.id || d.name || '').toLowerCase()] || products[String(d.name || '').toLowerCase()] : null;
    const line = { type: d.type, name: d.type === 'catalog' ? (p ? p.name.en : d.name) : d.type === 'design' ? 'Custom design' : d.name, id: d.id || (p ? p.id : ''), category: p ? p.category : d.type === 'iris' ? 'Iris' : d.type === 'design' ? 'Your design' : d.type === 'template' ? 'Photo gifts' : '', size: sizeOf_(d), qty: Math.max(1, Number(d.qty) || 1), total: Number(d.total) || 0 };
    if (d.type === 'iris') {
      const eyes = Math.max(1, Number(d.eyes) || 1);
      line.format = ['solo', 'duo', 'family'].indexOf(d.format) >= 0 ? d.format : eyes === 1 ? 'solo' : eyes === 2 ? 'duo' : 'family';
    }
    return line;
  });
  o.lang = langOf_(get('lang'), get('notes'));
  o.money = orderMoney_(o, snap, o.lines, rates);
  // Counted on the day it became Delivered / Returned.
  const at = snap && snap.at ? new Date(snap.at) : statusAt || date;
  o.day = FINAL_STATUSES.indexOf(status) >= 0 && at && !isNaN(at.getTime()) ? dayKey_(at) : '';
  return o;
}

/** Freezes the costs of Delivered / Returned orders that have none yet (orders older than the snapshots). */
function freezeMissing_(t) {
  if (t.cols.costSnap === undefined || t.cols.costSnap < 0) return 0;
  const last = t.sheet.getLastRow();
  if (last < 2) return 0;
  const width = t.sheet.getLastColumn();
  const values = t.sheet.getRange(2, 1, last - 1, width).getValues();
  const now = new Date();
  let n = 0;
  values.forEach((r, i) => {
    const status = String(r[t.cols.status] || '').trim();
    if (!String(r[t.cols.id] || '').trim() || FINAL_STATUSES.indexOf(status) < 0 || readSnap_(r[t.cols.costSnap])) return;
    const at = asDate_(r[t.cols.statusAt]) || now;
    if (freezeCost_(r, t.cols, status, 'Profit page', at)) {
      t.sheet.getRange(i + 2, t.cols.costSnap + 1).setValue(r[t.cols.costSnap]);
      n++;
    }
  });
  if (n) SpreadsheetApp.flush();
  return n;
}

function periodOf_(from, to) {
  const a = validKey_(from);
  const b = validKey_(to);
  if (!a || !b || b < a || daysBetween_(a, b) > 731) fail_('invalid');
  return { from: a, to: b, days: daysBetween_(a, b) + 1 };
}

const pctOf_ = (a, b) => (b ? Math.round((a / b) * 10000) / 10000 : null);

/** Totals of a period: revenue, order costs, ads, other expenses, profit and the ratios. */
function periodTotals_(orders, days, range) {
  const t = { revenue: 0, print: 0, frame: 0, packaging: 0, shipping: 0, ads: 0, other: 0, delivered: 0, returned: 0, deliveredRevenue: 0, missing: 0, orders: 0 };
  orders.forEach((o) => {
    if (o.test || !o.day || o.day < range.from || o.day > range.to) return;
    const m = o.money;
    t.orders++;
    t.revenue += m.revenue;
    ['print', 'frame', 'packaging', 'shipping'].forEach((k) => (t[k] += m.parts[k]));
    if (o.status === 'Delivered') { t.delivered++; t.deliveredRevenue += m.revenue; } else t.returned++;
    if (m.missing.length) t.missing++;
  });
  days.forEach((x) => { if (isAds_(x.category)) t.ads += x.mad; else t.other += x.mad; });
  Object.keys(t).forEach((k) => (t[k] = r2_(t[k])));
  t.orderCosts = r2_(t.print + t.frame + t.packaging + t.shipping);
  t.beforeAds = r2_(t.revenue - t.orderCosts);
  t.profit = r2_(t.beforeAds - t.ads - t.other);
  t.margin = pctOf_(t.profit, t.revenue);
  t.roas = t.ads ? r2_(t.revenue / t.ads) : null;
  t.costPerDelivered = t.delivered ? r2_(t.ads / t.delivered) : null;
  t.breakEven = t.delivered ? r2_(t.beforeAds / t.delivered) : null;
  t.deliveryRate = pctOf_(t.delivered, t.delivered + t.returned);
  t.aov = t.delivered ? r2_(t.deliveredRevenue / t.delivered) : null;
  return t;
}

/** Day, week or month buckets for the charts, so a long period stays readable. */
function bucketsOf_(range) {
  const unit = range.days <= 62 ? 'day' : range.days <= 210 ? 'week' : 'month';
  const out = [];
  let k = range.from;
  while (k <= range.to) {
    let end;
    if (unit === 'day') end = k;
    else if (unit === 'week') end = addDays_(k, 6);
    else { const d = keyDate_(k); end = keyOf_(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0))); }
    if (end > range.to) end = range.to;
    out.push({ key: k, end });
    k = addDays_(end, 1);
  }
  return { unit, list: out };
}

/**
 * One order's revenue and profit split over its lines: revenue by each line's
 * total; print and frame by each line's weight at today's unit costs (qty
 * share if unknown); packaging and shipping by qty.
 */
function lineMoney_(o, rates) {
  const m = o.money;
  const lineSum = o.lines.reduce((n, l) => n + l.total, 0) || 1;
  const qtySum = o.lines.reduce((n, l) => n + l.qty, 0) || 1;
  const shared = m.parts.packaging + m.parts.shipping;
  const weight = (l) => l.qty * ((rates.print[l.size] || 0) + (rates.frame[l.size] || 0));
  const wSum = o.lines.reduce((n, l) => n + weight(l), 0);
  return o.lines.map((l) => {
    const lineShare = l.total / lineSum;
    const qtyShare = l.qty / qtySum;
    const pfShare = wSum ? weight(l) / wSum : qtyShare;
    return { line: l, revenue: m.revenue * lineShare, profit: m.revenue * lineShare - (m.parts.print + m.parts.frame) * pfShare - shared * qtyShare };
  });
}

/** op profit (owner): every number of the Profit page for a period (and the one before it). */
function adminProfit_(user, body) {
  ownerOnly_(user);
  const range = periodOf_(body.from, body.to);
  const settings = readSettings_();
  const rates = costRates_(settings);
  COST_RATES = rates;
  const usd = Number(settings.usd_to_mad) || COST_DEFAULTS.usd_to_mad;
  const products = productsIndex_();
  const values = withOrders_((t) => {
    freezeMissing_(t);
    return { cols: t.cols, rows: t.sheet.getDataRange().getValues().slice(1) };
  });
  const orders = values.rows.map((r) => profitOrder_(r, values.cols, rates, products, settings)).filter(Boolean);
  const rules = readExpenses_();
  const days = expenseDays_(rules, range.from, range.to, usd);
  const totals = periodTotals_(orders, days, range);
  let previous = null;
  if (body.compare) {
    const prev = { from: addDays_(range.from, -range.days), to: addDays_(range.from, -1), days: range.days };
    previous = Object.assign(periodTotals_(orders, expenseDays_(rules, prev.from, prev.to, usd), prev), { from: prev.from, to: prev.to });
  }
  const counted = orders.filter((o) => !o.test && o.day && o.day >= range.from && o.day <= range.to);

  // 1-2. Per day (or week / month): revenue, costs, ads, other, profit, margin.
  const b = bucketsOf_(range);
  const series = b.list.map((x) => {
    const inB = (k) => k >= x.key && k <= x.end;
    const s = { key: x.key, end: x.end, revenue: 0, orderCosts: 0, ads: 0, other: 0 };
    counted.forEach((o) => { if (inB(o.day)) { s.revenue += o.money.revenue; s.orderCosts += o.money.cost; } });
    days.forEach((d) => { if (inB(d.day)) { if (isAds_(d.category)) s.ads += d.mad; else s.other += d.mad; } });
    ['revenue', 'orderCosts', 'ads', 'other'].forEach((k) => (s[k] = r2_(s[k])));
    s.profit = r2_(s.revenue - s.orderCosts - s.ads - s.other);
    s.margin = pctOf_(s.profit, s.revenue);
    return s;
  });

  // 3. Waterfall: revenue down to profit.
  const waterfall = [
    { key: 'revenue', label: 'Revenue', value: totals.revenue },
    { key: 'print', label: 'Printing', value: -totals.print },
    { key: 'frame', label: 'Frames', value: -totals.frame },
    { key: 'packaging', label: 'Packaging', value: -totals.packaging },
    { key: 'shipping', label: 'Shipping', value: -totals.shipping },
    { key: 'ads', label: 'Ads', value: -totals.ads },
    { key: 'other', label: 'Other expenses', value: -totals.other },
    { key: 'profit', label: 'Profit', value: totals.profit, total: true },
  ].map((x) => Object.assign(x, { value: r2_(x.value) }));

  // 4. Orders flow: the orders placed in the period, and how far they got.
  const placed = orders.filter((o) => !o.test && o.created && o.created >= range.from && o.created <= range.to);
  const flow = [
    { key: 'New', n: placed.length },
    { key: 'Confirmed', n: placed.filter((o) => o.reached >= 1).length },
    { key: 'Shipped', n: placed.filter((o) => o.reached >= 2).length },
    { key: 'Delivered', n: placed.filter((o) => o.status === 'Delivered').length },
    { key: 'Returned', n: placed.filter((o) => o.status === 'Returned').length },
  ].map((x) => Object.assign(x, { pct: pctOf_(x.n, placed.length) }));

  // 5. Best sellers: each line's share of the order's revenue and costs.
  const posters = {};
  const cats = {};
  counted.forEach((o) => {
    lineMoney_(o, rates).forEach((x) => {
      const l = x.line;
      const pk = l.type === 'catalog' ? (l.id || l.name) : l.name;
      if (!posters[pk]) posters[pk] = { key: pk, name: l.name, qty: 0, revenue: 0, profit: 0 };
      posters[pk].qty += l.qty;
      posters[pk].revenue += x.revenue;
      posters[pk].profit += x.profit;
      const ck = l.category || 'No category';
      if (!cats[ck]) cats[ck] = { key: ck, name: ck, qty: 0, revenue: 0, profit: 0 };
      cats[ck].qty += l.qty;
      cats[ck].revenue += x.revenue;
      cats[ck].profit += x.profit;
    });
  });
  const top = (map, n) => Object.keys(map).map((k) => map[k]).map((x) => Object.assign(x, { revenue: r2_(x.revenue), profit: r2_(x.profit) }))
    .sort((a, b2) => b2.profit - a.profit).slice(0, n);

  // 6. Expenses by category, and what is coming in the next 30 days.
  const byCat = {};
  days.forEach((d) => (byCat[d.category] = r2_((byCat[d.category] || 0) + d.mad)));
  const today = today_();
  const upcoming = expenseDays_(rules, addDays_(today, 1), addDays_(today, 30), usd);

  // 7. By source and campaign: revenue, profit before ads, ad spend, ROAS, profit.
  const src = {};
  const row = (source, campaign) => {
    const k = source + '|' + campaign;
    if (!src[k]) src[k] = { source, campaign, orders: 0, revenue: 0, beforeAds: 0, ads: 0 };
    return src[k];
  };
  counted.forEach((o) => {
    const t = sourceOf_(o.source);
    [row(t.source, ''), t.campaign ? row(t.source, t.campaign) : null].forEach((x) => {
      if (!x) return;
      if (o.status === 'Delivered') x.orders++;
      x.revenue += o.money.revenue;
      x.beforeAds += o.money.revenue - o.money.cost;
    });
  });
  days.filter((d) => isAds_(d.category)).forEach((d) => {
    const t = adTarget_(d.platform);
    const source = t.source || 'Not linked';
    row(source, '').ads += d.mad;
    if (t.campaign) row(source, t.campaign).ads += d.mad;
  });
  const sources = Object.keys(src).map((k) => src[k]).map((x) => ({
    source: x.source, campaign: x.campaign, orders: x.orders, revenue: r2_(x.revenue), ads: r2_(x.ads),
    roas: x.ads ? r2_(x.revenue / x.ads) : null, profit: r2_(x.beforeAds - x.ads),
  }));

  // Pipeline (shown apart, never in profit): confirmed or on their way, as if delivered.
  const pipe = orders.filter((o) => !o.test && PIPELINE_STATUSES.indexOf(o.status) >= 0);
  const pipeline = {
    n: pipe.length,
    revenue: r2_(pipe.reduce((n, o) => n + o.money.revenue, 0)),
    profit: r2_(pipe.reduce((n, o) => n + (o.money.profit || 0), 0)),
    byStatus: PIPELINE_STATUSES.map((s) => {
      const l = pipe.filter((o) => o.status === s);
      return { status: s, n: l.length, revenue: r2_(l.reduce((n, o) => n + o.money.revenue, 0)), profit: r2_(l.reduce((n, o) => n + (o.money.profit || 0), 0)) };
    }),
  };

  // The two plain lines.
  const avgRevenue = totals.delivered ? totals.revenue / totals.delivered : 0;
  const avgCost = totals.delivered ? totals.orderCosts / totals.delivered : 0;
  const otherPer = totals.delivered ? totals.other / totals.delivered : 0;
  const month = { from: today.slice(0, 8) + '01', to: keyOf_(new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0))) };
  const fixed = r2_(expenseDays_(rules, month.from, month.to, usd).filter((d) => !isAds_(d.category)).reduce((n, d) => n + d.mad, 0));
  const lines = {
    adsPerOrder: totals.delivered ? r2_(0.6 * avgRevenue - avgCost - otherPer) : null,
    fixedMonth: fixed,
    month: today.slice(0, 7),
    needOrders: totals.breakEven && totals.breakEven > 0 ? Math.ceil(fixed / totals.breakEven) : null,
  };

  return {
    ok: true, period: range, unit: b.unit, today, totals, previous, series, waterfall, flow,
    best: { posters: top(posters, 10), categories: top(cats, 8) },
    expenses: { byCategory: Object.keys(byCat).map((k) => ({ category: k, mad: byCat[k] })).sort((a, b2) => b2.mad - a.mad), upcoming: upcoming, upcomingTotal: r2_(upcoming.reduce((n, x) => n + x.mad, 0)) },
    sources, pipeline, lines, missingKeys: rates.missing, usdToMad: usd,
    orders: counted.sort((a, b2) => (a.day < b2.day ? 1 : a.day > b2.day ? -1 : 0)).map((o) => ({
      id: o.id, day: o.day, status: o.status, name: o.name, revenue: o.money.revenue, parts: o.money.parts, cost: o.money.cost,
      profit: o.money.profit, missing: o.money.missing, frameReused: o.money.frameReused,
    })),
  };
}

// ================================================================ ANALYTICS (owner)
// Targets, the simulator's starting numbers and "what sells best". The page
// does the grouping and the what-if maths; every amount it starts from is
// computed here with the same pricing (priceCart) and cost rules (orderCost_,
// orderMoney_) as the Profit page. Owner only: staff never receive any of it.

const TARGETS = 'Targets';
const TARGET_HEAD = ['Id', 'From', 'To', 'Kind', 'Value', 'Saved at', 'Saved by', 'Assumptions'];
const SIM_GROUPS = ['a4x1', 'a4x2', 'a4x3', 'a3x1', 'mix', 'iris', 'design'];
// When a group has no order yet: what such an order holds (priced with priceCart).
const SIM_RECIPES = {
  a4x1: [{ type: 'catalog', size: 'a4', qty: 1 }],
  a4x2: [{ type: 'catalog', size: 'a4', qty: 2 }],
  a4x3: [{ type: 'catalog', size: 'a4', qty: 3 }],
  a3x1: [{ type: 'catalog', size: 'a3', qty: 1 }],
  mix: [{ type: 'catalog', size: 'a4', qty: 2 }, { type: 'catalog', size: 'a3', qty: 1 }],
  iris: [{ type: 'iris', eyes: 2, qty: 1, format: 'duo' }],
  design: [{ type: 'design', size: 'a4', qty: 1 }],
};
// Until there are 10 orders in the last 30 days: a labelled example, not data.
const SIM_EXAMPLE = { mix: { a4x1: 30, a4x2: 15, a4x3: 30, a3x1: 5, mix: 5, iris: 10, design: 5 }, returnRate: 0.15, adsPerOrder: 30 };
const SIM_MIN = 10;

/**
 * What an order holds: a4x1, a4x2, a4x3, a4x4p (4+ A4), a3x1, mix (A4 + A3,
 * 2+ A3, or posters with an Iris), iris-solo / iris-duo / iris-family, design
 * (any line with the customer's own design or a photo gift).
 */
function bundleOf_(lines) {
  if (!lines || !lines.length) return '';
  if (lines.some((l) => l.type === 'design' || l.type === 'template')) return 'design';
  const iris = lines.filter((l) => l.type === 'iris');
  const posters = lines.filter((l) => l.type !== 'iris');
  if (!posters.length) {
    const rank = { solo: 1, duo: 2, family: 3 };
    let best = 'solo';
    let units = 0;
    iris.forEach((l) => {
      const f = rank[l.format] ? l.format : 'solo';
      if (rank[f] > rank[best]) best = f;
      units += Math.max(1, Number(l.qty) || 1);
    });
    return 'iris-' + (units > 1 ? 'family' : best);
  }
  if (iris.length) return 'mix';
  let a4 = 0;
  let a3 = 0;
  posters.forEach((l) => { const q = Math.max(1, Number(l.qty) || 1); if (sizeOf_(l) === 'A3') a3 += q; else a4 += q; });
  if (a3 && a4) return 'mix';
  if (a3) return a3 === 1 ? 'a3x1' : 'mix';
  return a4 === 1 ? 'a4x1' : a4 === 2 ? 'a4x2' : a4 === 3 ? 'a4x3' : 'a4x4p';
}

/** The simulator's group of a bundle: 4+ A4 counts with the 3-pack, every Iris together. */
function simGroupOf_(bundle) {
  if (bundle === 'a4x4p') return 'a4x3';
  if (bundle.indexOf('iris') === 0) return 'iris';
  return bundle;
}

/** Frames (and prints) by size in one order. */
function unitsOf_(lines) {
  const u = { A4: 0, A3: 0, A5: 0 };
  lines.forEach((l) => (u[sizeOf_(l)] += Math.max(1, Math.floor(Number(l.qty) || 1))));
  return u;
}

const counts_ = (o) => !o.test && o.status !== 'Cancelled' && (FINAL_STATUSES.indexOf(o.status) >= 0 || PIPELINE_STATUSES.indexOf(o.status) >= 0);

/** One order, as the Analytics page gets it: no name, no phone, no address. */
function analyticsOrder_(o, rates) {
  const src = sourceOf_(o.source);
  const final = FINAL_STATUSES.indexOf(o.status) >= 0 ? o.status : '';
  return {
    id: o.id, created: o.created, status: o.status, final, bundle: bundleOf_(o.lines), total: o.total,
    city: o.city, lang: o.lang, source: src.source, campaign: src.campaign, content: src.content, lp: src.lp, v: src.v, landing: src.landing,
    revenue: o.money.revenue, cost: o.money.cost, profit: o.money.profit, missing: o.money.missing.length > 0,
    units: unitsOf_(o.lines),
    lines: lineMoney_(o, rates).map((x) => ({
      key: x.line.type === 'catalog' ? String(x.line.id || x.line.name) : x.line.type === 'design' ? 'design' : x.line.type === 'template' ? 'gift-' + x.line.id : 'iris-' + (x.line.format || 'solo'),
      type: x.line.type, name: x.line.name, category: x.line.category || 'No category', size: x.line.size, qty: x.line.qty,
      revenue: r2_(x.revenue), profit: o.money.profit === null ? null : r2_(x.profit),
    })),
  };
}

/**
 * The simulator's starting numbers, from the orders placed in the last 30 days
 * (Delivered, Returned or on their way, not Test): for each group its share,
 * what it brings in and what it costs at today's Settings (delivered and
 * returned), and its frames; then the return rate, ads per order and the
 * month's fixed expenses. Too few orders: the example mix, marked as such.
 */
function simBaseline_(orders, rules, rates, settings, usd, today) {
  const from = addDays_(today, -29);
  const recent = orders.filter((o) => counts_(o) && o.created >= from && o.created <= today);
  const groups = {};
  SIM_GROUPS.forEach((g) => (groups[g] = { n: 0, revenue: 0, costDelivered: 0, costReturned: 0, frames: { A4: 0, A3: 0, A5: 0 }, missing: [] }));
  const missing = {};
  recent.forEach((o) => {
    const b = bundleOf_(o.lines);
    if (!b) return;
    const g = groups[simGroupOf_(b)];
    const cd = orderCost_(o.lines, 'Delivered', rates);
    const cr = orderCost_(o.lines, 'Returned', rates);
    cd.missing.forEach((k) => (missing[k] = true));
    const u = unitsOf_(o.lines);
    g.n++;
    g.revenue += o.total;
    g.costDelivered += cd.print + cd.frame + cd.packaging + cd.shipping;
    g.costReturned += cr.print + cr.frame + cr.packaging;
    SIZES.forEach((z) => (g.frames[z] += u[z]));
  });
  const total = recent.length;
  const real = total >= SIM_MIN;
  const out = {};
  SIM_GROUPS.forEach((key) => {
    const g = groups[key];
    if (g.n) {
      out[key] = {
        n: g.n, from: 'orders', revenue: r2_(g.revenue / g.n), costDelivered: r2_(g.costDelivered / g.n), costReturned: r2_(g.costReturned / g.n),
        frames: { A4: r2_(g.frames.A4 / g.n), A3: r2_(g.frames.A3 / g.n), A5: r2_(g.frames.A5 / g.n) },
      };
    } else {
      const items = SIM_RECIPES[key];
      const cd = orderCost_(items, 'Delivered', rates);
      const cr = orderCost_(items, 'Returned', rates);
      cd.missing.forEach((k) => (missing[k] = true));
      out[key] = {
        n: 0, from: 'prices', revenue: priceCart(items, settings).total,
        costDelivered: r2_(cd.print + cd.frame + cd.packaging + cd.shipping), costReturned: r2_(cr.print + cr.frame + cr.packaging),
        frames: unitsOf_(items),
      };
    }
    out[key].share = real ? Math.round((g.n / total) * 1000) / 10 : SIM_EXAMPLE.mix[key];
  });
  const finals = recent.filter((o) => FINAL_STATUSES.indexOf(o.status) >= 0);
  const returned = finals.filter((o) => o.status === 'Returned');
  const ads = expenseDays_(rules, from, today, usd).filter((d) => isAds_(d.category)).reduce((n, d) => n + d.mad, 0);
  const month = { from: today.slice(0, 8) + '01', to: keyOf_(new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0))) };
  const fixedMonth = r2_(expenseDays_(rules, month.from, month.to, usd).filter((d) => !isAds_(d.category)).reduce((n, d) => n + d.mad, 0));
  return {
    from, to: today, orders: total, example: !real, groups: out,
    returnRate: finals.length >= SIM_MIN ? pctOf_(returned.length, finals.length) : SIM_EXAMPLE.returnRate,
    returnRateFrom: finals.length >= SIM_MIN ? 'orders' : 'example',
    returnedRevenue: returned.length ? r2_(returned.reduce((n, o) => n + revenueOf_(o), 0) / returned.length) : 0,
    adsPerOrder: real && ads > 0 ? r2_(ads / total) : SIM_EXAMPLE.adsPerOrder,
    adsFrom: real && ads > 0 ? 'orders' : 'example',
    fixedMonth, month: today.slice(0, 7),
    frame: { A4: rates.frame.A4, A3: rates.frame.A3, A5: rates.frame.A5 },
    usd, missing: Object.keys(missing),
  };
}

function targetsSheet_(create) {
  const ss = SpreadsheetApp.getActive();
  let sheet = ss.getSheetByName(TARGETS);
  if (!sheet && create) {
    sheet = ss.insertSheet(TARGETS);
    sheet.getRange(1, 1, 1, TARGET_HEAD.length).setValues([TARGET_HEAD]).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function readTargets_() {
  const sheet = targetsSheet_(false);
  if (!sheet || sheet.getLastRow() < 2) return [];
  return sheet.getRange(2, 1, sheet.getLastRow() - 1, TARGET_HEAD.length).getValues().map((r) => {
    let assumptions = null;
    try { assumptions = r[7] ? JSON.parse(String(r[7])) : null; } catch (err) { assumptions = null; }
    const at = asDate_(r[5]);
    return {
      id: String(r[0] || '').trim(), from: cellKey_(r[1]), to: cellKey_(r[2]),
      kind: String(r[3] || '').trim().toLowerCase() === 'profit' ? 'profit' : 'orders',
      value: Number(r[4]) || 0, savedAt: at ? at.toISOString() : '', savedBy: String(r[6] || ''), assumptions,
    };
  }).filter((x) => x.id && x.from && x.to && x.value > 0);
}

/** The target to track: the last one saved whose period holds today, else the last one saved. */
function activeTarget_(targets, today) {
  const live = targets.filter((x) => x.from <= today && x.to >= today);
  return (live.length ? live : targets).slice(-1)[0] || null;
}

/** Where a target stands today: confirmed orders placed and profit made so far, days gone and left. */
function targetProgress_(target, orders, rules, usd, today) {
  if (!target) return null;
  const end = target.to < today ? target.to : today;
  const started = target.from <= today;
  const range = { from: target.from, to: end, days: started ? daysBetween_(target.from, end) + 1 : 0 };
  const done = started ? orders.filter((o) => counts_(o) && o.reached >= 1 && o.created >= target.from && o.created <= end).length : 0;
  const totals = started ? periodTotals_(orders, expenseDays_(rules, target.from, end, usd), range) : null;
  return {
    orders: done, profit: totals ? totals.profit : 0,
    days: daysBetween_(target.from, target.to) + 1, elapsed: range.days,
    left: target.to < today ? 0 : daysBetween_(today, target.to) + (started ? 0 : 1),
    finished: target.to < today,
  };
}

/** op analytics (owner): the orders of a period (compact), its ad spend, the active posters, the simulator's baseline and the targets. */
function adminAnalytics_(user, body) {
  ownerOnly_(user);
  const range = periodOf_(body.from, body.to);
  const settings = readSettings_();
  const rates = costRates_(settings);
  COST_RATES = rates;
  const usd = Number(settings.usd_to_mad) || COST_DEFAULTS.usd_to_mad;
  const products = productsIndex_();
  const values = withOrders_((t) => {
    freezeMissing_(t);
    return { cols: t.cols, rows: t.sheet.getDataRange().getValues().slice(1) };
  });
  const all = values.rows.map((r) => profitOrder_(r, values.cols, rates, products, settings)).filter(Boolean);
  const rules = readExpenses_();
  const today = today_();
  const inRange = all.filter((o) => counts_(o) && o.created && o.created >= range.from && o.created <= range.to);
  const ads = expenseDays_(rules, range.from, range.to, usd).filter((d) => isAds_(d.category)).map((d) => {
    const t = adTarget_(d.platform);
    return { day: d.day, mad: d.mad, source: t.source, campaign: t.campaign, content: t.content, name: d.name };
  });
  const targets = readTargets_();
  const target = activeTarget_(targets, today);
  return {
    ok: true, period: range, today,
    orders: inRange.map((o) => analyticsOrder_(o, rates)),
    ads, visits: visits_(range, all),
    products: readProducts_().filter((p) => p.active).map((p) => ({ id: p.id, name: p.name.en, category: p.category })),
    sim: simBaseline_(all, rules, rates, settings, usd, today),
    target, progress: targetProgress_(target, all, rules, usd, today),
    targets: targets.slice(-12).reverse(),
    missingKeys: rates.missing,
  };
}

// ---------------------------------------------------------------- visits of the ad pages
// The "Landing pages" tab: how far the visitors of the photo gift ad pages
// (/lp/photo-love …) get. One row per visit's message, added up per day later.
// Counts only: nothing about the visitor. Written without the lock, so that
// counting never makes an order wait.

const VISITS = 'Landing pages';
const VISIT_STEPS = ['lp_view', 'template_click', 'editor_open', 'photos_added', 'add_to_cart', 'checkout_start', 'order_placed'];
const VISIT_HEAD = ['Day', 'Page', 'Version', 'Language', 'Visits', 'Design tapped', 'Editor open', 'Photos added', 'Added to cart', 'Checkout', 'Order sent'];
const VISIT_ROWS = 4000;  // from here the days gone by are added up
const VISIT_MAX = 20000;  // never more: someone sending rubbish must not fill the sheet

/** { lp, v, lang, steps } from an ad page (src/lib/steps.js). */
function step_(body) {
  const lp = String(body.lp || '');
  const steps = Array.isArray(body.steps) ? body.steps.slice(0, 20) : [];
  const row = VISIT_STEPS.map((k) => (steps.indexOf(k) >= 0 ? 1 : 0));
  if (!/^[a-z][a-z0-9-]{1,39}$/.test(lp) || row.indexOf(1) < 0) fail_('invalid');
  const ss = SpreadsheetApp.getActive();
  let sheet = ss.getSheetByName(VISITS);
  if (!sheet) {
    try {
      sheet = ss.insertSheet(VISITS);
      sheet.appendRow(VISIT_HEAD);
      sheet.setFrozenRows(1);
    } catch (err) { // two first visitors at once: the other one made it
      sheet = ss.getSheetByName(VISITS);
      if (!sheet) throw err;
    }
  }
  const n = sheet.getLastRow();
  if (n > VISIT_MAX) return { ok: true };
  sheet.appendRow([today_(), lp, body.v === 'b' ? 'b' : 'a', ['fr', 'en', 'ar'].indexOf(body.lang) >= 0 ? body.lang : 'fr'].concat(row));
  if (n > VISIT_ROWS && n % 200 === 0) addUpVisits_(sheet);
  return { ok: true };
}

/** The rows of the days gone by become one row per day, page, version and language. Today's, at the bottom, are not touched. */
function addUpVisits_(sheet) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(200)) return; // an order is being written: next time
  try {
    const today = today_();
    const rows = sheet.getRange(2, 1, Math.max(1, sheet.getLastRow() - 1), VISIT_HEAD.length).getValues();
    const end = rows.findIndex((r) => cellKey_(r[0]) === today);
    const old = end < 0 ? rows : rows.slice(0, end);
    const sums = {};
    old.forEach((r) => {
      const key = [cellKey_(r[0]), r[1], r[2], r[3]];
      const k = key.join('|');
      if (!sums[k]) sums[k] = key.concat(VISIT_STEPS.map(() => 0));
      VISIT_STEPS.forEach((_, i) => (sums[k][4 + i] += Number(r[4 + i]) || 0));
    });
    const out = Object.keys(sums).map((k) => sums[k]);
    if (!out.length || out.length >= old.length) return;
    sheet.getRange(2, 1, out.length, VISIT_HEAD.length).setValues(out);
    sheet.deleteRows(2 + out.length, old.length - out.length);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
}

/** The visits of a period, with the orders that came from each page: [{ lp, v, lang, steps: [7 numbers], orders }]. */
function visits_(range, orders) {
  const sheet = SpreadsheetApp.getActive().getSheetByName(VISITS);
  const map = {};
  const at = (lp, v, lang) => {
    const k = [lp, v, lang].join('|');
    if (!map[k]) map[k] = { lp, v, lang, steps: VISIT_STEPS.map(() => 0), orders: 0 };
    return map[k];
  };
  if (sheet && sheet.getLastRow() > 1) {
    sheet.getRange(2, 1, sheet.getLastRow() - 1, VISIT_HEAD.length).getValues().forEach((r) => {
      const day = cellKey_(r[0]);
      if (!day || day < range.from || day > range.to) return;
      const x = at(String(r[1]), String(r[2]), String(r[3]));
      VISIT_STEPS.forEach((_, i) => (x.steps[i] += Number(r[4 + i]) || 0));
    });
  }
  const pages = {};
  Object.keys(map).forEach((k) => (pages[map[k].lp] = true));
  orders.forEach((o) => {
    if (o.test || !o.created || o.created < range.from || o.created > range.to) return;
    const s = sourceOf_(o.source);
    if (pages[s.lp]) at(s.lp, s.v === 'b' ? 'b' : 'a', ['fr', 'en', 'ar'].indexOf(o.lang) >= 0 ? o.lang : 'fr').orders++;
  });
  return Object.keys(map).map((k) => map[k]);
}

/** op targetSave (owner): a goal for a period, orders or profit, with the simulator's assumptions. */
function adminTargetSave_(user, body) {
  ownerOnly_(user);
  const t = body.target || {};
  const range = periodOf_(t.from, t.to);
  const kind = t.kind === 'profit' ? 'profit' : t.kind === 'orders' ? 'orders' : fail_('invalid');
  const value = Number(t.value);
  if (!isFinite(value) || value <= 0 || value > 10000000) fail_('invalid');
  const keep = {};
  const a = t.assumptions && typeof t.assumptions === 'object' ? t.assumptions : {};
  ['returnRate', 'adsPerOrder', 'fixedMonth'].forEach((k) => { if (isFinite(Number(a[k]))) keep[k] = r2_(a[k]); });
  if (a.mix && typeof a.mix === 'object') {
    keep.mix = {};
    SIM_GROUPS.forEach((g) => { if (isFinite(Number(a.mix[g]))) keep.mix[g] = r2_(a.mix[g]); });
  }
  if (a.frame && typeof a.frame === 'object') {
    keep.frame = {};
    SIZES.forEach((z) => { if (isFinite(Number(a.frame[z]))) keep.frame[z] = r2_(a.frame[z]); });
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = targetsSheet_(true);
    const top = readTargets_().reduce((m, x) => Math.max(m, Number((x.id.match(/^TGT-(\d+)$/) || [])[1]) || 0), 0);
    const id = 'TGT-' + (top + 1);
    const v = kind === 'orders' ? Math.round(value) : r2_(value);
    sheet.appendRow([id, range.from, range.to, kind === 'profit' ? 'Profit' : 'Orders', v, new Date(), String(user.email || ''), JSON.stringify(keep)]);
    sheet.getRange(sheet.getLastRow(), 2, 1, 2).setNumberFormat('yyyy-mm-dd');
    SpreadsheetApp.flush();
    return { ok: true, id };
  } finally {
    lock.releaseLock();
  }
}

// ---------------------------------------------------------------- setup (setupAdmin)

/**
 * Settings: adds the cost rows (with their starting values) and fills the
 * empty ones; the old cost_a4 / cost_a3 / cost_iris rows are replaced by
 * cost_print_* and cost_frame_* and removed. Every change goes in "Settings log".
 */
function setupCosts_(settings, who) {
  const values = settings.getDataRange().getValues();
  const keys = values.map((r) => String(r[0]).trim());
  const log = [];
  Object.keys(COST_DEFAULTS).forEach((k) => {
    const i = keys.indexOf(k);
    if (i < 0) {
      settings.appendRow([k, COST_DEFAULTS[k], COST_NOTES[k]]);
      log.push({ who, key: k, was: '', now: COST_DEFAULTS[k] });
    } else if (String(values[i][1]).trim() === '') {
      settings.getRange(i + 1, 2).setValue(COST_DEFAULTS[k]);
      settings.getRange(i + 1, 3).setValue(COST_NOTES[k]);
      log.push({ who, key: k, was: '', now: COST_DEFAULTS[k] });
    }
  });
  const old = [];
  values.forEach((r, i) => { if (OLD_COST_KEYS.indexOf(String(r[0]).trim()) >= 0) old.push(i + 1); });
  old.reverse().forEach((n) => {
    log.push({ who, key: String(values[n - 1][0]).trim(), was: values[n - 1][1], now: '(removed: now cost_print_* + cost_frame_*)' });
    settings.deleteRow(n);
  });
  logSettings_(log);
  COST_RATES = null;
  return log.length;
}

// ================================================================ PRODUCTS PAGE (owner and staff)
// The admin edits the Products tab. Owner and staff edit; only the owner
// deletes (the row moves to "Products archive", the poster goes off, nothing
// is deleted from Drive). New posters: the original file, never compressed
// (it is the print file), is sent in chunks, put together here and saved in
// Drive "Postry products/<category>", named after its English name and shared
// by link. Each new ID is unique against every ID ever given: the Products
// tab (active or not), the archive and the "Product IDs" register, so an ID
// is never reused.

const PRODUCTS_ARCHIVE = 'Products archive';
const PRODUCT_IDS = 'Product IDs';
const UPLOAD_FOLDER = 'Postry product uploads (temporary)';
const UPLOAD_CHUNK = 3 * 1024 * 1024; // bytes; a multiple of 3, so the chunks' base64 join into the file's
const UPLOAD_MAX = 45 * 1024 * 1024; // Apps Script handles files up to 50 MB
const UPLOAD_MAX_CHUNKS = Math.ceil(UPLOAD_MAX / UPLOAD_CHUNK);
const PRODUCT_TYPES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/tiff': '.tif' };
const PRODUCT_HEAD = ['Active', 'ID', 'Name EN', 'Name FR', 'Name AR', 'Category', 'Image (Google Drive link)', 'Position', 'Featured', 'Orientation', 'Image hash'];

function productsSheet_() {
  return SpreadsheetApp.getActive().getSheetByName(PRODUCTS);
}

/** Products columns by header (the first header starting with each name). */
function productCols_(sheet) {
  const head = sheet.getRange(1, 1, 1, Math.max(1, sheet.getLastColumn())).getValues()[0].map((h) => String(h).trim().toLowerCase());
  const col = (start) => head.findIndex((h) => h.indexOf(start) === 0);
  return {
    head, active: col('active'), id: col('id'), en: col('name en'), fr: col('name fr'), ar: col('name ar'),
    category: col('category'), image: col('image ('), position: col('position'), featured: col('featured'),
    orientation: col('orientation'), hash: col('image hash'),
  };
}

/** "image (" first: "Image hash" must not be taken for the image link. */
function productImageCol_(c) {
  if (c.image >= 0) return c.image;
  return c.head.findIndex((h) => h.indexOf('image') === 0 && h !== 'image hash');
}

function productFrom_(r, c, row) {
  const get = (k) => (c[k] >= 0 ? r[c[k]] : '');
  const link = String(r[productImageCol_(c)] || '').trim();
  const file = driveId_(link);
  return {
    row, id: String(get('id') || '').trim(),
    active: yes(get('active')), featured: yes(get('featured')),
    en: String(get('en') || '').trim(), fr: String(get('fr') || '').trim(), ar: String(get('ar') || '').trim(),
    category: String(get('category') || '').trim(),
    position: Number(get('position')) || 0,
    orient: toOrient_(get('orientation')) === 'landscape' ? 'Horizontal' : 'Vertical',
    image: link, file,
    thumb: file ? 'https://lh3.googleusercontent.com/d/' + file + '=w400' : /^https:\/\//.test(link) ? link : '',
    hash: String(get('hash') || '').trim(),
  };
}

function readProductRows_() {
  const sheet = productsSheet_();
  const c = productCols_(sheet);
  const last = sheet.getLastRow();
  const values = last > 1 ? sheet.getRange(2, 1, last - 1, Math.max(1, sheet.getLastColumn())).getValues() : [];
  return { sheet, c, list: values.map((r, i) => productFrom_(r, c, i + 2)).filter((p) => p.id) };
}

/** Every ID ever given to a poster: the Products tab, its archive and the register. */
function productIdsUsed_() {
  const ss = SpreadsheetApp.getActive();
  const ids = new Set();
  const add = (sheet, header) => {
    if (!sheet || sheet.getLastRow() < 2) return;
    const head = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map((h) => String(h).trim().toLowerCase());
    const i = head.findIndex((h) => h === header || h.indexOf(header) === 0);
    if (i < 0) return;
    sheet.getRange(2, i + 1, sheet.getLastRow() - 1, 1).getValues().forEach((r) => {
      const v = String(r[0] || '').trim().toLowerCase();
      if (v) ids.add(v);
    });
  };
  add(productsSheet_(), 'id');
  add(ss.getSheetByName(PRODUCTS_ARCHIVE), 'id');
  add(ss.getSheetByName(PRODUCT_IDS), 'id');
  return ids;
}

function registerProductIds_(list) {
  if (!list.length) return;
  const ss = SpreadsheetApp.getActive();
  let reg = ss.getSheetByName(PRODUCT_IDS);
  if (!reg) {
    reg = ss.insertSheet(PRODUCT_IDS);
    reg.getRange(1, 1, 1, 2).setValues([['ID', 'Given at']]).setFontWeight('bold');
    reg.setFrozenRows(1);
  }
  const now = new Date();
  reg.getRange(reg.getLastRow() + 1, 1, list.length, 2).setValues(list.map((id) => [id, now]));
}

/** A new ID from the English name, unique against every ID ever given (case ignored). */
function newProductId_(name, used) {
  const base = slugify_(name);
  let id = base;
  let n = 2;
  while (used.has(id.toLowerCase())) id = base + '-' + n++;
  used.add(id.toLowerCase());
  return id;
}

/** Same Drive file, or the same picture (SHA-256 of the file), already in Products? */
function productDuplicate_(list, file, hash) {
  return list.filter((p) => (file && p.file === file) || (hash && p.hash && p.hash === hash))[0] || null;
}

const hexOf_ = (bytes) => bytes.map((b) => ((b + 256) % 256).toString(16).padStart(2, '0')).join('');
const sha256_ = (bytes) => hexOf_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes));

function categoryFolder_(name) {
  const root = productsFolder_();
  const clean = String(name || '').replace(/[\\/:*?"<>|#%]+/g, ' ').trim();
  if (!clean) return root;
  const it = root.getFoldersByName(clean);
  return it.hasNext() ? it.next() : root.createFolder(clean);
}

const fileName_ = (en, ext) => String(en).replace(/[\\/:*?"<>|#%]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) + ext;
const extOfName_ = (name) => { const m = String(name || '').match(/\.[a-z0-9]{2,5}$/i); return m ? m[0].toLowerCase() : '.jpg'; };

function withProducts_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    return fn(readProductRows_());
  } finally {
    lock.releaseLock();
  }
}

/** The product by row and id: the row must still hold that id (rows may move in the sheet). */
function productAt_(t, id, row) {
  const key = String(id || '').trim();
  const at = t.list.filter((p) => p.row === Number(row) && p.id === key)[0];
  if (at) return at;
  const same = t.list.filter((p) => p.id === key);
  if (same.length === 1) return same[0];
  fail_(same.length ? 'product-dup-id' : 'not-found');
}

function shapeProduct_(p) {
  const out = Object.assign({}, p);
  delete out.file;
  return out;
}

/** op products (owner and staff): every poster (active or not), and the categories in use. */
function adminProducts_(user) {
  const t = readProductRows_();
  const count = {};
  t.list.forEach((p) => (count[p.id.toLowerCase()] = (count[p.id.toLowerCase()] || 0) + 1));
  const cats = [];
  CATEGORIES.concat(t.list.map((p) => p.category)).forEach((x) => { if (x && cats.indexOf(x) < 0) cats.push(x); });
  return {
    ok: true, canDelete: user.role === 'owner', canPublish: user.role === 'owner',
    products: t.list.map((p) => Object.assign(shapeProduct_(p), count[p.id.toLowerCase()] > 1 ? { dupId: true } : {})),
    categories: cats.sort((a, b) => a.localeCompare(b)),
  };
}

/** Checks the fields the page may change. */
function cleanProductFields_(f) {
  const out = {};
  if (!f || typeof f !== 'object') fail_('invalid');
  ['en', 'fr', 'ar'].forEach((k) => {
    if (f[k] === undefined) return;
    const v = text_(f[k], 80);
    if (!v && k === 'en') fail_('invalid');
    out[k] = safe_(v);
  });
  if (f.category !== undefined) out.category = safe_(text_(f.category, 40));
  if (f.orient !== undefined) {
    if (['Vertical', 'Horizontal'].indexOf(f.orient) < 0) fail_('invalid');
    out.orient = f.orient;
  }
  if (f.position !== undefined) {
    const n = Number(f.position);
    if (!isFinite(n) || n < 0 || n > 100000) fail_('invalid');
    out.position = Math.round(n);
  }
  if (f.active !== undefined) out.active = f.active === true;
  if (f.featured !== undefined) out.featured = f.featured === true;
  return out;
}

/** op productSave (owner and staff): { id, row, fields }. Renaming in English renames the Drive file too. */
function adminProductSave_(user, body) {
  const f = cleanProductFields_(body.fields);
  return withProducts_((t) => {
    const p = productAt_(t, body.id, body.row);
    const c = t.c;
    const set = (k, v) => { if (c[k] >= 0) t.sheet.getRange(p.row, c[k] + 1).setValue(v); };
    let renamed = null;
    if (f.en !== undefined && f.en !== p.en) {
      set('en', f.en);
      if (p.file) {
        try {
          const file = DriveApp.getFileById(p.file);
          file.setName(fileName_(f.en, extOfName_(file.getName())));
          renamed = true;
        } catch (err) {
          console.warn('Products: the Drive file of ' + p.id + ' was not renamed (' + (err && err.name || 'error') + ')');
          renamed = false;
        }
      }
    }
    if (f.fr !== undefined) set('fr', f.fr);
    if (f.ar !== undefined) set('ar', f.ar);
    if (f.category !== undefined) set('category', f.category);
    if (f.orient !== undefined) set('orientation', f.orient);
    if (f.position !== undefined) set('position', f.position);
    if (f.active !== undefined) set('active', f.active);
    if (f.featured !== undefined) set('featured', f.featured);
    CacheService.getScriptCache().remove(CATALOG_KEY);
    SpreadsheetApp.flush();
    const after = readProductRows_().list.filter((x) => x.row === p.row)[0];
    return { ok: true, product: shapeProduct_(after), renamed };
  });
}

/**
 * op productMove (owner and staff): puts a poster before another one (before:
 * null = at the end) and numbers every position again 1, 2, 3… in that order.
 */
function adminProductMove_(user, body) {
  return withProducts_((t) => {
    if (t.c.position < 0) fail_('not-set-up');
    const p = productAt_(t, body.id, body.row);
    const order = t.list.slice().sort((a, b) => (a.position || 1e9) - (b.position || 1e9) || a.row - b.row).filter((x) => x !== p);
    let at = order.length;
    if (body.before) {
      const target = productAt_(t, body.before, body.beforeRow);
      at = order.indexOf(target);
      if (at < 0) at = order.length;
    }
    order.splice(at, 0, p);
    const pos = {};
    order.forEach((x, i) => (pos[x.row] = i + 1));
    const last = t.sheet.getLastRow();
    const col = t.sheet.getRange(2, t.c.position + 1, last - 1, 1);
    const values = col.getValues().map((r, i) => [pos[i + 2] !== undefined ? pos[i + 2] : r[0]]);
    col.setValues(values);
    CacheService.getScriptCache().remove(CATALOG_KEY);
    SpreadsheetApp.flush();
    return { ok: true, positions: order.map((x) => ({ id: x.id, row: x.row, position: pos[x.row] })) };
  });
}

/** op productDelete (owner): the poster goes off and its row moves to "Products archive". Drive is untouched. */
function adminProductDelete_(user, body) {
  ownerOnly_(user);
  return withProducts_((t) => {
    const p = productAt_(t, body.id, body.row);
    const ss = SpreadsheetApp.getActive();
    let arch = ss.getSheetByName(PRODUCTS_ARCHIVE);
    const head = t.sheet.getRange(1, 1, 1, t.sheet.getLastColumn()).getValues()[0];
    if (!arch) {
      arch = ss.insertSheet(PRODUCTS_ARCHIVE);
      arch.getRange(1, 1, 1, head.length + 2).setValues([head.concat(['Archived at', 'Archived by'])]).setFontWeight('bold');
      arch.setFrozenRows(1);
    }
    const r = t.sheet.getRange(p.row, 1, 1, head.length).getValues()[0];
    if (t.c.active >= 0) r[t.c.active] = false;
    arch.appendRow(r.concat([new Date(), user.email]));
    registerProductIds_([p.id]);
    t.sheet.deleteRow(p.row);
    CacheService.getScriptCache().remove(CATALOG_KEY);
    SpreadsheetApp.flush();
    return { ok: true };
  });
}

/** op productTranslate (owner and staff): French and Arabic suggestions from the English name. */
function adminProductTranslate_(user, body) {
  const text = text_(body.text, 80);
  if (!text) fail_('invalid');
  return { ok: true, fr: translate_(text, 'fr', 'en'), ar: translate_(text, 'ar', 'en') };
}

/** op productCheck (owner and staff): which of these pictures (SHA-256) are already in Products. */
function adminProductCheck_(user, body) {
  const hashes = Array.isArray(body.hashes) ? body.hashes.slice(0, 100).map((h) => String(h).toLowerCase()) : [];
  const list = readProductRows_().list;
  const dups = {};
  hashes.forEach((h) => {
    if (!/^[0-9a-f]{64}$/.test(h)) return;
    const p = productDuplicate_(list, '', h);
    if (p) dups[h] = { id: p.id, en: p.en, thumb: p.thumb };
  });
  return { ok: true, dups };
}

function uploadFolder_() {
  const props = PropertiesService.getScriptProperties();
  const saved = props.getProperty('productUploadFolderId');
  if (saved) {
    try { return DriveApp.getFolderById(saved); } catch (err) { /* deleted: make a new one */ }
  }
  const found = DriveApp.getFoldersByName(UPLOAD_FOLDER);
  const folder = found.hasNext() ? found.next() : DriveApp.createFolder(UPLOAD_FOLDER);
  props.setProperty('productUploadFolderId', folder.getId());
  return folder;
}

const UPLOAD_ID = /^[a-z0-9]{8,40}$/;
const chunkName_ = (uploadId, i) => uploadId + '.' + ('00' + i).slice(-3) + '.b64';

/**
 * op productUpload (owner and staff): one chunk of a new poster's file,
 * { uploadId, index, count, data } (base64 of 3 MB of the file). Kept in a
 * temporary Drive folder until productAdd puts the file together. A chunk sent
 * twice (a retry) replaces the first.
 */
function adminProductUpload_(user, body) {
  const uploadId = String(body.uploadId || '');
  const index = Number(body.index);
  const count = Number(body.count);
  const data = String(body.data || '');
  if (!UPLOAD_ID.test(uploadId) || !(count >= 1 && count <= UPLOAD_MAX_CHUNKS) || !(index >= 0 && index < count) || Math.floor(index) !== index) fail_('invalid');
  if (!data || data.length > Math.ceil(UPLOAD_CHUNK / 3) * 4 || !/^[A-Za-z0-9+/]+=*$/.test(data)) fail_('invalid');
  // Every chunk but the last is exactly UPLOAD_CHUNK bytes: their base64 join without padding in between.
  if (index < count - 1 && data.length !== (UPLOAD_CHUNK / 3) * 4) fail_('invalid');
  const folder = uploadFolder_();
  const name = chunkName_(uploadId, index);
  const old = folder.getFilesByName(name);
  while (old.hasNext()) old.next().setTrashed(true);
  folder.createFile(Utilities.newBlob(data, 'text/plain', name));
  return { ok: true, index };
}

/** The chunks of an upload, put back together: the file's bytes. */
function assembleUpload_(uploadId, count) {
  const folder = uploadFolder_();
  const parts = [];
  const files = [];
  for (let i = 0; i < count; i++) {
    const it = folder.getFilesByName(chunkName_(uploadId, i));
    if (!it.hasNext()) fail_('upload-missing');
    const f = it.next();
    files.push(f);
    parts.push(f.getBlob().getDataAsString());
  }
  return { bytes: Utilities.base64Decode(parts.join('')), files };
}

/**
 * op productAdd (owner and staff): makes the poster from an upload. { uploadId,
 * count, mime, hash, en, fr, ar, category, orient, active, featured, force }.
 * The file's SHA-256 must match the page's (else 'upload-corrupt'). The same
 * picture already in Products is refused ('product-duplicate', with which one)
 * unless force. The new row is off (Active unticked) unless active is true.
 */
function adminProductAdd_(user, body) {
  const uploadId = String(body.uploadId || '');
  const count = Number(body.count);
  if (!UPLOAD_ID.test(uploadId) || !(count >= 1 && count <= UPLOAD_MAX_CHUNKS)) fail_('invalid');
  const ext = PRODUCT_TYPES[String(body.mime || '')];
  if (!ext) fail_('product-type');
  const f = cleanProductFields_({ en: body.en, fr: body.fr, ar: body.ar, category: body.category, orient: body.orient || 'Vertical' });
  if (!f.en) fail_('invalid');
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const t = readProductRows_();
    const up = assembleUpload_(uploadId, count);
    if (up.bytes.length > UPLOAD_MAX) fail_('too-large');
    const hash = sha256_(up.bytes);
    if (body.hash && String(body.hash).toLowerCase() !== hash) fail_('upload-corrupt');
    const dup = productDuplicate_(t.list, '', hash);
    if (dup && body.force !== true) {
      const err = new Error('product-duplicate');
      err.code = 'product-duplicate';
      err.detail = dup.id + ' · ' + dup.en;
      throw err;
    }
    const folder = categoryFolder_(f.category);
    const file = folder.createFile(Utilities.newBlob(up.bytes, body.mime, fileName_(f.en, ext)));
    try {
      file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
      markShared_(file.getId());
    } catch (err) {
      console.warn('Products: a new file could not be shared by link (' + (err && err.name || 'error') + ')');
    }
    const used = productIdsUsed_();
    const id = newProductId_(f.en, used);
    const position = t.list.reduce((m, p) => Math.max(m, p.position), 0) + 1;
    const head = t.c.head;
    const row = head.map((h, i) => {
      if (i === t.c.active) return body.active === true;
      if (i === t.c.id) return id;
      if (i === t.c.en) return f.en;
      if (i === t.c.fr) return f.fr || f.en;
      if (i === t.c.ar) return f.ar || f.fr || f.en;
      if (i === t.c.category) return f.category || '';
      if (i === productImageCol_(t.c)) return file.getUrl();
      if (i === t.c.position) return position;
      if (i === t.c.featured) return body.featured === true;
      if (i === t.c.orientation) return f.orient || 'Vertical';
      if (i === t.c.hash) return hash;
      return '';
    });
    t.sheet.appendRow(row);
    registerProductIds_([id]);
    up.files.forEach((x) => x.setTrashed(true));
    CacheService.getScriptCache().remove(CATALOG_KEY);
    SpreadsheetApp.flush();
    const added = readProductRows_().list.filter((p) => p.id === id)[0];
    return { ok: true, product: shapeProduct_(added) };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Fills "Image hash" for posters that have none (the ones added before it,
 * or by the Drive import), for at most `budget` ms: the duplicate check then
 * knows their pictures too. Run by importProducts every 10 minutes.
 */
function hashProducts_(budget) {
  const start = Date.now();
  const t = readProductRows_();
  if (t.c.hash < 0) return 0;
  // Reading the pictures is slow: without the lock. Then all are written at once,
  // each row found again by its ID (rows may have moved meanwhile).
  const got = {};
  t.list.some((p) => {
    if (Date.now() - start > budget) return true;
    if (p.hash || !p.file) return false;
    try {
      got[p.id] = { file: p.file, hash: sha256_(DriveApp.getFileById(p.file).getBlob().getBytes()) };
    } catch (err) {
      got[p.id] = { file: p.file, hash: '' };
    }
    return false;
  });
  if (!Object.keys(got).length) return 0;
  return withProducts_((now) => {
    let n = 0;
    now.list.forEach((p) => {
      const g = got[p.id];
      if (!g || p.hash || p.file !== g.file) return;
      now.sheet.getRange(p.row, now.c.hash + 1).setValue(g.hash || 'unreadable');
      if (g.hash) n++;
    });
    SpreadsheetApp.flush();
    return n;
  });
}

/** Temporary upload chunks older than a day go to the bin (run daily with cleanupZips). */
function cleanupUploads_() {
  const limit = Date.now() - DAY_MS;
  const it = uploadFolder_().getFiles();
  let n = 0;
  while (it.hasNext()) {
    const f = it.next();
    if (f.getDateCreated().getTime() < limit) { f.setTrashed(true); n++; }
  }
  return n;
}

/** setupAdmin: the "Image hash" column, the ID register (every ID in Products and its archive). */
function setupProductsAdmin_() {
  const sheet = productsSheet_();
  const c = productCols_(sheet);
  if (c.hash < 0) {
    const col = sheet.getLastColumn() + 1;
    if (col > sheet.getMaxColumns()) sheet.insertColumnsAfter(sheet.getMaxColumns(), 1);
    sheet.getRange(1, col).setValue('Image hash').setFontWeight('bold');
  }
  const ss = SpreadsheetApp.getActive();
  const reg = ss.getSheetByName(PRODUCT_IDS);
  const inReg = new Set();
  if (reg && reg.getLastRow() > 1) reg.getRange(2, 1, reg.getLastRow() - 1, 1).getValues().forEach((r) => inReg.add(String(r[0]).trim().toLowerCase()));
  const missing = [];
  productIdsUsed_().forEach((id) => { if (!inReg.has(id)) missing.push(id); });
  registerProductIds_(missing);
  if (!reg && !missing.length) registerProductIds_([]);
  return missing.length;
}

// ================================================================ PHOTO GIFTS ("Design your gift")
// The designs are part of the site (templates-src/, src/data/templates.json).
// The Templates tab only holds the owner's choices for them: on or off, order,
// featured, category, own prices. A template without a row is on, at the usual
// price. The tab is made the first time something is changed in the admin.
//
// An order's folder holds, for line NN of the order: NN-photo-SS-name.jpg (the
// original photos), NN-project.json (which photo goes where, the texts),
// NN-preview.png, and once rendered in the admin NN-print-A4.png / .pdf.
// Customer photos stay in that folder: never in the logs or the live messages.

const TEMPLATES = 'Templates';
const TEMPLATE_HEAD = ['Active', 'ID', 'Name', 'Category', 'Position', 'Featured', 'Price A4', 'Price A3'];
const TEMPLATE_ID = /^[a-z0-9-]{2,60}$/;
const TEMPLATE_CATEGORIES = ['couples', 'family-baby', 'friends-birthdays', 'calendars', 'minimal-text'];

/** Templates tab -> [{ id, name, active, category, position, featured, priceA4, priceA3 }]. [] while there is no tab. */
function readTemplates_() {
  const sheet = SpreadsheetApp.getActive().getSheetByName(TEMPLATES);
  if (!sheet) return [];
  const rows = sheet.getDataRange().getValues();
  if (!rows.length) return [];
  const head = rows[0].map(headerKey_);
  const get = (r, name) => { const i = head.indexOf(headerKey_(name)); return i >= 0 ? r[i] : ''; };
  const seen = {};
  return rows.slice(1).map((r) => {
    const id = String(get(r, 'ID') || '').trim();
    if (!TEMPLATE_ID.test(id) || seen[id]) return null;
    seen[id] = true;
    const category = String(get(r, 'Category') || '').trim();
    const active = get(r, 'Active');
    return {
      id, name: text_(get(r, 'Name'), 60), active: active === '' ? true : yes(active),
      category: TEMPLATE_CATEGORIES.indexOf(category) >= 0 ? category : '',
      position: Math.max(0, num(get(r, 'Position'))), featured: yes(get(r, 'Featured')),
      priceA4: Math.max(0, num(get(r, 'Price A4'))), priceA3: Math.max(0, num(get(r, 'Price A3'))),
    };
  }).filter(Boolean);
}

/** The own prices of the templates, as priceCart reads them: { id: { a4, a3 } }. */
function templatePrices_(rows) {
  const out = {};
  rows.forEach((t) => { if (t.priceA4 || t.priceA3) out[t.id] = { a4: t.priceA4, a3: t.priceA3 }; });
  return out;
}

function templatesSheet_() {
  const ss = SpreadsheetApp.getActive();
  let sheet = ss.getSheetByName(TEMPLATES);
  if (!sheet) {
    sheet = ss.insertSheet(TEMPLATES);
    sheet.getRange(1, 1, 1, TEMPLATE_HEAD.length).setValues([TEMPLATE_HEAD]).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function templatesAnswer_() {
  const s = readSettings_();
  return {
    ok: true, templates: readTemplates_(),
    shop: { open: yes(s.templates_open), a4: num(s.template_price_a4), a3: num(s.template_price_a3), free: yes(s.template_free_delivery) },
    posters: { a4: num(s.a4_price_1), a3: num(s.a3_price_1) },
  };
}

/** op templates (owner): the choices saved so far, and the shop switch and prices. */
function adminTemplates_(user) {
  ownerOnly_(user);
  return templatesAnswer_();
}

/**
 * op templateSave (owner): { changes: [{ id, name, active, featured, category, position, priceA4, priceA3 }] }.
 * Only the fields given are written. A template without a row gets one.
 */
function adminTemplateSave_(user, body) {
  ownerOnly_(user);
  const list = Array.isArray(body.changes) ? body.changes : [];
  if (!list.length || list.length > 200) fail_('invalid');
  const price = (v) => {
    const n = v === '' || v === null ? 0 : Number(String(v).replace(',', '.'));
    if (!isFinite(n) || n < 0 || n > 10000) fail_('invalid');
    return Math.round(n * 100) / 100;
  };
  const changes = list.map((c) => {
    if (!c || !TEMPLATE_ID.test(String(c.id || ''))) fail_('invalid');
    const set = {};
    if (c.name !== undefined) set.name = safe_(text_(c.name, 60));
    if (c.active !== undefined) set.active = c.active === true;
    if (c.featured !== undefined) set.featured = c.featured === true;
    if (c.category !== undefined) {
      if (TEMPLATE_CATEGORIES.indexOf(c.category) < 0) fail_('invalid');
      set.category = c.category;
    }
    if (c.position !== undefined) {
      const n = Math.floor(Number(c.position));
      if (!(n >= 1 && n <= 9999)) fail_('invalid');
      set.position = n;
    }
    if (c.priceA4 !== undefined) set['price a4'] = price(c.priceA4);
    if (c.priceA3 !== undefined) set['price a3'] = price(c.priceA3);
    return { id: String(c.id), set };
  });
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = templatesSheet_();
    const values = sheet.getDataRange().getValues();
    const head = values[0].map(headerKey_);
    const idCol = head.indexOf('id');
    if (idCol < 0) fail_('server');
    const rowOf = {};
    values.slice(1).forEach((r, i) => { const id = String(r[idCol]).trim(); if (id && !rowOf[id]) rowOf[id] = i + 2; });
    let next = values.length + 1;
    changes.forEach((c) => {
      if (!rowOf[c.id]) {
        rowOf[c.id] = next++;
        sheet.getRange(rowOf[c.id], idCol + 1).setValue(c.id);
        if (c.set.active === undefined) c.set.active = true;
      }
      Object.keys(c.set).forEach((k) => {
        const col = head.indexOf(k);
        if (col >= 0) sheet.getRange(rowOf[c.id], col + 1).setValue(c.set[k]);
      });
    });
    CacheService.getScriptCache().remove(CATALOG_KEY);
    SpreadsheetApp.flush();
    return templatesAnswer_();
  } finally {
    lock.releaseLock();
  }
}

/** op templateShop (owner): { open?, free?, a4?, a3? }: the Settings rows of the photo gifts (added when missing), logged like the others. */
function adminTemplateShop_(user, body) {
  ownerOnly_(user);
  const set = {};
  if (body.open !== undefined) set.templates_open = body.open === true;
  if (body.free !== undefined) set.template_free_delivery = body.free === true;
  if (body.a4 !== undefined) set.template_price_a4 = body.a4;
  if (body.a3 !== undefined) set.template_price_a3 = body.a3;
  const keys = Object.keys(set);
  if (!keys.length) fail_('invalid');
  keys.forEach((k) => {
    const check = checkSetting_(SCHEMA_BY_KEY[k], set[k] === '' ? 0 : set[k]);
    if (check.error) fail_('invalid');
    set[k] = check.value;
  });
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = settingsSheet_();
    const rows = {};
    settingsRows_().forEach((x) => { if (!(x.key in rows)) rows[x.key] = x; });
    const log = [];
    keys.forEach((k) => {
      if (rows[k]) sheet.getRange(rows[k].row, 2).setValue(set[k]);
      else sheet.appendRow([k, set[k], (SETTINGS_ADD.filter((x) => x[0] === k)[0] || [])[2] || '']);
      const was = rows[k] ? rows[k].value : '';
      if (logCell_(was) !== logCell_(set[k])) log.push({ who: user.email, key: k, was, now: set[k] });
    });
    logSettings_(log);
    CacheService.getScriptCache().remove(CATALOG_KEY);
    SpreadsheetApp.flush();
    return templatesAnswer_();
  } finally {
    lock.releaseLock();
  }
}

// ---------------------------------------------------------------- a gift's files in the order's folder

/** The latest file of that exact name in a folder (null if none). */
function newestNamed_(folder, name) {
  let best = null;
  const it = folder.getFiles();
  while (it.hasNext()) {
    const f = it.next();
    if (f.getName() === name && !f.isTrashed() && (!best || f.getDateCreated().getTime() >= best.getDateCreated().getTime())) best = f;
  }
  return best;
}

/** Every file of a photo gift, with what it is: project, preview, photo or print. */
function giftFiles_(orderId, d) {
  let folder;
  try { folder = folderFor_(d.from || orderId); } catch (err) { return []; }
  const prefix = String(d.pos).padStart(2, '0') + '-';
  const out = [];
  const it = folder.getFiles();
  while (it.hasNext()) {
    const f = it.next();
    const m = f.getName().indexOf(prefix) === 0 && !f.isTrashed() && f.getName().slice(prefix.length).match(/^(photo|project|preview|print)\b/);
    if (m) out.push({ file: f, name: f.getName(), kind: m[1] });
  }
  return out.sort((x, y) => (x.name < y.name ? -1 : 1));
}

/** project.json as received: it must be one of our projects. Returns its text. */
function cleanProjectJson_(bytes) {
  let p = null;
  try { p = JSON.parse(Utilities.newBlob(bytes).getDataAsString('UTF-8')); } catch (err) { /* not JSON */ }
  if (!p || typeof p !== 'object' || p.v !== 1 || !TEMPLATE_ID.test(String(p.template || '')) || typeof p.photos !== 'object') fail_('invalid');
  return JSON.stringify(p, null, 1);
}

const GIFT_NAMES = {
  photo: /^photo-\d{2}-[\p{L}\p{N}._-]{1,70}\.(jpg|png|webp)$/u,
  project: /^project\.json$/,
  preview: /^preview\.png$/,
  print: /^print-(A4|A3)\.(png|pdf)$/,
};
const GIFT_MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'application/pdf', json: 'application/json' };

/**
 * op giftFile (owner and staff): one file of a photo gift, from the admin's
 * editor or print render: { id, index, kind, name, uploadId, count } once its
 * chunks are in (op productUpload). It replaces the file of the same name.
 * A new project makes the old print file wrong: it goes to the bin, and the
 * print queue asks for a new one. Returns the order.
 */
function adminGiftFile_(user, body) {
  const id = cleanId_(body.id);
  const kind = String(body.kind || '');
  const name = String(body.name || '');
  const uploadId = String(body.uploadId || '');
  const count = Number(body.count);
  if (!GIFT_NAMES[kind] || !GIFT_NAMES[kind].test(name)) fail_('invalid');
  if (!UPLOAD_ID.test(uploadId) || !(count >= 1 && count <= UPLOAD_MAX_CHUNKS)) fail_('invalid');
  const up = assembleUpload_(uploadId, count);
  if (up.bytes.length > UPLOAD_MAX) fail_('too-large');
  const data = kind === 'project' ? cleanProjectJson_(up.bytes) : up.bytes;
  const products = productsIndex_();
  const order = withOrders_((t) => {
    needCols_(t.cols, ['itemsData']);
    const a = orderRow_(t, id);
    const lines = itemsOf_(a.r, t.cols, products);
    const d = lines[Math.floor(Number(body.index))];
    if (!d || d.type !== 'template') fail_('not-found');
    if (kind === 'print' && name.indexOf('print-' + d.size + '.') !== 0) fail_('invalid');
    const folder = folderFor_(d.from || id);
    const prefix = String(d.pos).padStart(2, '0') + '-';
    const project = kind === 'project' ? JSON.parse(data) : null;
    if (project && project.template !== d.id) fail_('invalid');
    // The new file first: if saving it fails, the old one is still there.
    const made = folder.createFile(Utilities.newBlob(data, GIFT_MIME[name.split('.').pop()], prefix + name));
    const it = folder.getFiles();
    while (it.hasNext()) {
      const f = it.next();
      const same = f.getName() === prefix + name && f.getId() !== made.getId();
      if (same || (project && f.getName().indexOf(prefix + 'print-') === 0)) f.setTrashed(true);
    }
    if (project) {
      delete d.print;
      const message = multiline_(project.message && project.message.text, 300);
      const year = text_(project.texts && project.texts.year, 4);
      if (message) d.message = message; else delete d.message;
      if (year) d.year = year; else delete d.year;
    }
    if (kind === 'print' && /\.png$/.test(name)) d.print = new Date().toISOString(); // the print queue reads this
    if (project || kind === 'print') {
      a.r[t.cols.itemsData] = JSON.stringify(lines);
      a.save(['itemsData']);
      SpreadsheetApp.flush();
    }
    return shape_(a.r, t.cols, user, { products });
  });
  up.files.forEach((f) => f.setTrashed(true));
  return { ok: true, order };
}
