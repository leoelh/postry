/**
 * Postry: web app behind the site (bound to the Postry Google Sheet).
 *
 *   GET  ?action=catalog  -> { ok, settings, products }        (cached 60 s)
 *   POST {action:'order', token, lang, customer, items, files, clientTotal, source}
 *                         -> { ok, id, total, uploadKey? }
 *   POST {action:'upload', id, key, name, data(base64)}  -> { ok }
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
const STATUSES = ['New', 'Confirmed', 'Shipped', 'Delivered', 'Cancelled', 'Returned'];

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
      };
    });
}

function catalog_() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get('catalog');
  if (hit) return JSON.parse(hit);
  const settings = readSettings_();
  const products = readProducts_()
    .filter((p) => p.active)
    .sort((a, b) => a.position - b.position)
    .map((p) => ({ id: p.id, name: p.name, category: p.category, image: imageUrl_(p.imageLink), position: p.position, featured: p.featured }));
  const out = { ok: true, settings: publicSettings_(settings), products };
  cache.put('catalog', JSON.stringify(out), 60);
  return out;
}

/** Only what the site needs (never anything added later for internal use). */
function publicSettings_(s) {
  const keys = [
    'a4_price_1', 'a4_price_2', 'a4_price_3plus', 'a3_price_1', 'a3_price_2', 'a3_price_3plus',
    'delivery_fee', 'free_delivery_from', 'discount_from', 'discount_percent', 'whatsapp', 'instagram',
    'max_uploads', 'store_open', 'iris_price_1', 'iris_price_2', 'iris_price_3', 'iris_price_4plus',
    'iris_extra_eye', 'iris_free_delivery',
  ];
  const out = {};
  keys.forEach((k) => {
    if (s[k] === undefined || s[k] === '') return;
    out[k] = k === 'whatsapp' ? String(s[k]).replace(/\D/g, '') : s[k];
  });
  return out;
}

/** Drive share link -> direct image URL; the file is made viewable by link once. */
function imageUrl_(link) {
  if (!link) return '';
  const m = String(link).match(/\/d\/([\w-]{20,})/) || String(link).match(/[?&]id=([\w-]{20,})/);
  if (!m) return /^https:\/\//.test(link) ? link : '';
  const id = m[1];
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('shared:' + id)) {
    try {
      DriveApp.getFileById(id).setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
      props.setProperty('shared:' + id, '1');
    } catch (err) {
      console.warn('Could not share image ' + id + ': ' + err);
    }
  }
  return 'https://lh3.googleusercontent.com/d/' + id + '=w1600';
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

    const row = [
      id,
      new Date(),
      safe_(customer.name),
      customer.phone,
      safe_(customer.city),
      safe_(customer.address),
      itemsText_(priced),
      priced.posterCount + priced.irisCount,
      priced.total,
      'New',
      safe_(notes),
      folderUrl,
      safe_(sourceText_(body.source)),
    ];
    const r = sheet.getLastRow() + 1;
    sheet.getRange(r, 4).setNumberFormat('@'); // phone stays text: 06… keeps its 0
    sheet.getRange(r, 1, 1, row.length).setValues([row]);
    SpreadsheetApp.flush();

    res = { ok: true, id, total: priced.total };
    if (needsFiles) res.uploadKey = uploadKey_(id);
    if (token) cache.put('tok:' + token, JSON.stringify(res), TOKEN_TTL);
    alert = { id, customer, total: priced.total, items: itemsText_(priced), folderUrl, lang, source: sourceText_(body.source), photos: needsFiles };
  } finally {
    lock.releaseLock();
  }
  notify_(alert); // after the lock: a slow alert never holds up the next order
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
      return { type: 'catalog', id: p.id, name: p.name.fr || p.name.en, size: size(it.size), qty: qty(it.qty) };
    }
    if (it.type === 'design') {
      return {
        type: 'design', size: size(it.size), qty: qty(it.qty),
        fit: it.fit === 'contain' ? 'contain' : 'cover',
        orient: it.orient === 'landscape' ? 'landscape' : 'portrait',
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

/** One readable line per cart line, then discount and delivery. */
function itemsText_(p) {
  const lines = p.lines.map((l) => {
    let what;
    if (l.type === 'catalog') what = l.name + ' · ' + l.size.toUpperCase();
    else if (l.type === 'design') {
      what = 'Custom design · ' + l.size.toUpperCase() + ' · ' + l.orient + (l.fit === 'contain' ? ' · whole image' : '');
    } else {
      const text = [l.names, l.date].filter(Boolean).join(' · ');
      what = IRIS_NAMES[l.format] + ' · ' + l.eyes + (l.eyes > 1 ? ' eyes' : ' eye') + ' · ' + l.bg + ' background' +
        (l.eyes > 1 ? ' · ' + (l.layout === 'merge' ? 'merged' : 'side by side') : '') + (text ? ' · "' + text + '"' : '');
    }
    return l.qty + ' × ' + what + ' = ' + l.total + ' MAD';
  });
  if (p.discount) lines.push('Discount: -' + p.discount + ' MAD');
  lines.push('Delivery: ' + (p.delivery ? p.delivery + ' MAD' : 'free'));
  return lines.join('\n');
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
// next position, Active TRUE. Photos already in the Products tab are skipped,
// so renaming or moving the file later changes nothing on the site.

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
    const known = rows.slice(1).map((r) => String(r[c.image] || '')).join(' ');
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
        if (known.indexOf(file.getId()) >= 0) continue;

        const fr = titleFromFile_(file.getName());
        if (!fr) continue;
        const id = uniqueId_(slugify_(fr), ids);
        ids.add(id);
        const en = translate_(fr, 'en');
        const ar = translate_(fr, 'ar');
        try {
          file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
          PropertiesService.getScriptProperties().setProperty('shared:' + file.getId(), '1');
        } catch (err) {
          console.warn('Could not share ' + file.getName() + ': ' + err);
        }
        position += 1;
        const row = head.map((h) => {
          if (h.indexOf('active') === 0) return true;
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
  const msg = 'New poster' + (added.length > 1 ? 's' : '') + ' on the site:\n' + added.map((a) => '• ' + a).join('\n');
  try {
    const token = PropertiesService.getScriptProperties().getProperty('TELEGRAM_TOKEN');
    const chat = token && telegramChat_(token);
    if (chat) telegram_(token, 'sendMessage', { chat_id: chat, text: msg + '\n\nFix names in the Products tab if needed.' });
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

/** Optional check after setup: logs the catalog the site will receive. */
function testCatalog() {
  CacheService.getScriptCache().remove('catalog');
  console.log(JSON.stringify(catalog_(), null, 2));
}
