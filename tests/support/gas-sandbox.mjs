// A sandbox that runs apps-script/Code.gs with small fakes of the Google
// services (Sheets, Drive, Cache, Properties, Lock, Utilities). Used by
// tests/apps-script.test.mjs and for end-to-end runs of the checkout.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { DEFAULT_SETTINGS } from '../../src/data/defaults.js';

const CODE = readFileSync(new URL('../../apps-script/Code.gs', import.meta.url), 'utf8');

function fakeSheet(rows, name = '') {
  const formats = {};
  const validations = {};
  const width = () => rows.reduce((m, r) => Math.max(m, r.length), 0);
  const cell = (r, c) => { const v = rows[r - 1]?.[c - 1]; return v === undefined ? '' : v; };
  const put = (r, c, v) => {
    while (rows.length < r) rows.push([]);
    const row = rows[r - 1];
    while (row.length < c - 1) row.push('');
    row[c - 1] = v;
  };
  const sheet = {
    rows,
    formats,
    validations,
    getName: () => name,
    getDataRange: () => ({ getValues: () => { const w = width(); return rows.map((r) => Array.from({ length: w }, (_, i) => (r[i] === undefined ? '' : r[i]))); } }),
    getLastRow: () => rows.length,
    getLastColumn: () => width(),
    getMaxRows: () => Math.max(rows.length, 1000),
    getMaxColumns: () => Math.max(width(), 26),
    insertColumnsAfter() {},
    insertRowsAfter() {},
    deleteRows: (start, count) => { rows.splice(start - 1, count); },
    deleteRow: (r) => { rows.splice(r - 1, 1); },
    setFrozenRows() {},
    appendRow: (r) => { rows.push(r.slice()); },
    getRange(a, c, nr = 1, nc = 1) {
      if (typeof a === 'string') {
        return {
          createTextFinder: (t) => ({ matchEntireCell: () => ({ findNext: () => (rows.some((r) => r[0] === t) ? {} : null) }) }),
          setNumberFormat() {}, setDataValidation() {}, setWrap() {},
        };
      }
      const range = {
        getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => cell(a + i, c + j))),
        getValue: () => cell(a, c),
        setValues: (vals) => { vals.forEach((row, i) => row.forEach((v, j) => put(a + i, c + j, v))); return range; },
        setValue: (v) => { put(a, c, v); return range; },
        setRichTextValue: (v) => { put(a, c, v.text); sheet.links = v.links; return range; },
        setNumberFormat: (f) => { formats[`${a},${c}`] = f; return range; },
        setDataValidation: (v) => { validations[`${a},${c}`] = v; return range; },
        setWrap: () => range,
        setFontWeight: () => range,
        getRow: () => a, getColumn: () => c, getNumRows: () => nr,
        getLastRow: () => a + nr - 1, getLastColumn: () => c + nc - 1,
        getSheet: () => sheet,
      };
      return range;
    },
  };
  return sheet;
}

export function makeEnv(settings = DEFAULT_SETTINGS, opts = {}) {
  const sent = { mail: [], telegram: [], tokeninfo: [], pusher: [], github: [], ameex: [] };
  const logs = []; // every console line, to check that no secret is ever logged
  // Pusher REST calls fail on demand: fail.pusher = 'throw' (network error) or an HTTP code.
  const fail = { pusher: opts.pusherFails || '' };
  const sheets = {
    Orders: fakeSheet([['Order ID', 'Date', 'Customer', 'Phone', 'City', 'Address', 'Items', 'Qty', 'Total (MAD)', 'Status', 'Notes', 'Design files', 'Source']], 'Orders'),
    Settings: fakeSheet([['Setting', 'Value', 'What it does'], ...Object.entries(settings).map(([k, v]) => [k, String(v), ''])], 'Settings'),
    Products: fakeSheet([
      ['Active', 'ID', 'Name EN', 'Name FR', 'Name AR', 'Category', 'Image (Google Drive link)', 'Position', 'Featured'],
      ['TRUE', 'majorelle', 'Majorelle', 'Majorelle', 'ماجوريل', 'Morocco', 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/view?usp=sharing', 2, true],
      [true, 'atlas', 'Atlas Dusk', "Crépuscule de l'Atlas", 'غروب الأطلس', 'Nature', '', 1, ''],
      ['FALSE', 'old', 'Old', 'Old', 'Old', 'Nature', '', 3, true],
    ], 'Products'),
  };
  // Google ID tokens the fake tokeninfo endpoint accepts: { token: claims }.
  const idTokens = opts.idTokens || {};
  const cacheMap = new Map();
  const props = new Map(Object.entries(opts.props || {}));
  const folders = [];
  const shared = [];
  const files = new Map(); // id -> fake Drive file
  const triggers = [];
  const lock = { held: false, busy: false };
  const bytesOf = (data) => (Array.isArray(data) ? data : [...Buffer.from(String(data ?? ''))]);
  const makeBlob = (data, mime, name) => {
    const b = { data, mime, name, getBytes: () => bytesOf(b.data), getDataAsString: () => Buffer.from(bytesOf(b.data)).toString('utf8'), getName: () => b.name, setName: (n) => { b.name = n; return b; }, getContentType: () => b.mime };
    return b;
  };
  const makeFile = (name, data, mime = 'image/jpeg', parent = null, created = new Date()) => {
    const id = 'F' + randomUUID().replace(/-/g, '').slice(0, 24);
    const f = {
      id, name, data, mime, parent, created, trashed: false,
      getId: () => id, getName: () => f.name, setName: (n) => { f.name = n; return f; }, getMimeType: () => f.mime,
      getUrl: () => `https://drive.google.com/file/d/${id}/view?usp=drivesdk`,
      getSize: () => bytesOf(f.data).length,
      getBlob: () => makeBlob(f.data, f.mime, f.name),
      getThumbnail: () => makeBlob('thumb of ' + f.name, 'image/png', 'thumb.png'),
      getDateCreated: () => f.created,
      setTrashed: (v) => { f.trashed = v; },
      isTrashed: () => f.trashed,
      setSharing: () => shared.push(id),
      getParents: () => { const list = f.parent ? [f.parent] : []; return { hasNext: () => list.length > 0, next: () => list.shift() }; },
    };
    files.set(id, f);
    return f;
  };
  const makeFolder = (name) => {
    const f = {
      id: randomUUID(), name, files: [], children: [],
      getId: () => f.id, getUrl: () => `https://drive.google.com/drive/folders/${f.id}`,
      getName: () => f.name,
      createFolder: (n) => { const c = makeFolder(n); f.children.push(c); return c; },
      getFolders: () => { const list = f.children.slice(); return { hasNext: () => list.length > 0, next: () => list.shift() }; },
      getFoldersByName: (n) => { const hit = f.children.filter((c) => c.name === n); return { hasNext: () => hit.length > 0, next: () => hit[0] }; },
      getFiles: () => { const list = f.files.filter((x) => !x.trashed); return { hasNext: () => list.length > 0, next: () => list.shift() }; },
      addPhoto: (name, mime = 'image/jpeg', data = 'pixels of ' + name) => {
        const file = makeFile(name, data, mime, f);
        f.files.push(file);
        return file;
      },
      createFile: (blob) => { const file = makeFile(blob.name, blob.data, blob.mime, f); file.entries = blob.entries; f.files.push(file); return file; },
      getFilesByName: (n) => { const hit = f.files.filter((b) => b.name === n); return { hasNext: () => hit.length > 0, next: () => hit[0] }; },
      searchFolders: (q) => {
        const id = q.match(/"(.+)"/)[1];
        const hit = f.children.filter((c) => c.name.includes(id));
        return { hasNext: () => hit.length > 0, next: () => hit[0] };
      },
    };
    folders.push(f);
    return f;
  };
  const ctx = {
    console: { log: (...a) => logs.push(a.join(' ')), warn: (...a) => logs.push(a.join(' ')), error: (...a) => logs.push(a.join(' ')) },
    SpreadsheetApp: {
      newRichTextValue: () => {
        const v = { text: '', links: [] };
        const b = { setText: (t) => { v.text = t; return b; }, setLinkUrl: (from, to, url) => { v.links.push({ at: v.text.slice(from, to), url }); return b; }, build: () => v };
        return b;
      },
      getActive: () => ({
        getSheetByName: (n) => sheets[n] || null,
        insertSheet: (n) => (sheets[n] = fakeSheet([], n)),
        getUrl: () => 'https://docs.google.com/spreadsheets/d/x',
      }),
      flush() {},
      newDataValidation() {
        const v = { kind: '', requireValueInList(list) { v.kind = 'list'; v.list = list; return v; }, requireCheckbox() { v.kind = 'checkbox'; return v; }, setAllowInvalid() { return v; }, build: () => ({ kind: v.kind, list: v.list }) };
        return v;
      },
    },
    // Like Google's: a value holds at most 100 KB (UTF-8) and a bigger one throws.
    // opts.cacheBroken makes every save throw (the service failing).
    CacheService: { getScriptCache: () => {
      const putOne = (k, v) => {
        if (opts.cacheBroken) throw new Error('Service error: Cache');
        if (Buffer.byteLength(String(v), 'utf8') > 100 * 1024) throw new Error('Argument too large: value');
        cacheMap.set(k, String(v));
      };
      return {
        get: (k) => cacheMap.get(k) ?? null,
        getAll: (keys) => Object.fromEntries(keys.filter((k) => cacheMap.has(k)).map((k) => [k, cacheMap.get(k)])),
        put: (k, v) => putOne(k, v),
        putAll: (o) => Object.entries(o).forEach(([k, v]) => putOne(k, v)),
        remove: (k) => cacheMap.delete(k),
        removeAll: (keys) => keys.forEach((k) => cacheMap.delete(k)),
      };
    } },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => props.get(k) ?? null,
        setProperty: (k, v) => {
          if (Buffer.byteLength(String(v), 'utf8') > 9 * 1024) throw new Error('Argument too large: value'); // Google's limit
          props.set(k, String(v));
        },
        setProperties: (o) => Object.entries(o).forEach(([k, v]) => props.set(k, String(v))),
        getProperties: () => Object.fromEntries(props),
        deleteProperty: (k) => props.delete(k),
      }),
    },
    // lock.held: is it taken now (for the tests of what must not hold it); lock.busy: someone else has it.
    LockService: { getScriptLock: () => ({
      waitLock() { if (lock.busy) throw new Error('Lock timeout'); lock.held = true; },
      tryLock: () => { if (lock.busy) return false; lock.held = true; return true; },
      releaseLock() { lock.held = false; },
    }) },
    LanguageApp: { translate: (t, from, to) => `[${to}] ${t}` },
    DriveApp: {
      Access: { ANYONE_WITH_LINK: 'link' }, Permission: { VIEW: 'view' },
      getFileById: (id) => files.get(id) || { setSharing: () => shared.push(id) },
      getFolderById: (id) => { const f = folders.find((x) => x.id === id); if (!f) throw new Error('no folder'); return f; },
      getFoldersByName: (n) => { const hit = folders.filter((f) => f.name === n); return { hasNext: () => hit.length > 0, next: () => hit[0] }; },
      createFolder: (n) => makeFolder(n),
    },
    Utilities: {
      getUuid: () => randomUUID(),
      // Day keys are real (Morocco, UTC+1); every other pattern gives the fixed '261206' the order ids use.
      formatDate: (d, tz, p) => (p === 'yyyy-MM-dd' ? new Date(+d + 3600000).toISOString().slice(0, 10) : '261206'),
      newBlob: (data, mime, name) => makeBlob(data, mime, name),
      base64Encode: (bytes) => Buffer.from(bytes.map((b) => b & 255)).toString('base64'),
      zip: (blobs, name) => { const z = makeBlob(blobs.flatMap((b) => b.getBytes()), 'application/zip', name); z.entries = blobs.map((b) => b.getName()); return z; },
      base64Decode: (s) => [...Buffer.from(s, 'base64')],
      sleep: (ms) => { sent.slept = (sent.slept || 0) + ms; },
      base64EncodeWebSafe: (bytes) => Buffer.from(bytes).toString('base64url'),
      computeHmacSha256Signature: (v, k) => [...createHmac('sha256', k).update(v).digest()],
      DigestAlgorithm: { SHA_256: 'sha256', MD5: 'md5' },
      Charset: { UTF_8: 'UTF-8', US_ASCII: 'US-ASCII' },
      computeDigest: (alg, v) => [...createHash(alg).update(Array.isArray(v) ? Buffer.from(v.map((b) => b & 255)) : v).digest()].map((b) => (b > 127 ? b - 256 : b)), // signed, like Apps Script
    },
    MailApp: { sendEmail: (m) => { if (opts.mailFails) throw new Error('quota'); sent.mail.push(m); } },
    Session: { getEffectiveUser: () => ({ getEmail: () => 'owner@example.com' }), getActiveUser: () => ({ getEmail: () => opts.activeUser || '' }) },
    UrlFetchApp: {
      fetch: (url, o) => {
        if (url.startsWith('https://oauth2.googleapis.com/tokeninfo?id_token=')) {
          const token = decodeURIComponent(url.split('=')[1]);
          sent.tokeninfo.push(token);
          const claims = idTokens[token];
          return {
            getResponseCode: () => (claims ? 200 : 400),
            getContentText: () => JSON.stringify(claims || { error: 'invalid_token' }),
          };
        }
        if (/^https:\/\/api-[a-z0-9-]+\.pusher\.com\//.test(url)) {
          // Pusher REST: recorded with the query parsed and the event data decoded.
          const u = new URL(url);
          const body = JSON.parse(o.payload);
          sent.pusher.push({ url, path: u.pathname, query: Object.fromEntries(u.searchParams), payload: o.payload, body, event: body.name, data: JSON.parse(body.data), options: o });
          if (fail.pusher === 'throw') throw new Error('Address unavailable: ' + u.host);
          const code = Number(fail.pusher) || 200;
          return { getResponseCode: () => code, getContentText: () => (code === 200 ? '{}' : 'error') };
        }
        if (url.startsWith('https://api.ameex.app/')) {
          // Ameex: answered by opts.ameex(call) -> { code?, body } (a fake courier in tests/ameex.test.mjs).
          const call = { url, path: url.replace('https://api.ameex.app/customer', ''), method: o.method, headers: o.headers || {}, form: o.payload || null };
          sent.ameex.push(call);
          const r = opts.ameex ? opts.ameex(call) : { code: 200, body: { login: 'error' } };
          if (r === 'throw') throw new Error('Address unavailable: api.ameex.app');
          return { getResponseCode: () => r.code || 200, getContentText: () => (typeof r.body === 'string' ? r.body : JSON.stringify(r.body)) };
        }
        if (url.startsWith('https://api.github.com/')) {
          sent.github.push({ url, options: o, body: JSON.parse(o.payload) });
          if (fail.github === 'throw') throw new Error('Address unavailable: api.github.com');
          return { getResponseCode: () => Number(fail.github) || 204, getContentText: () => '' };
        }
        const method = url.split('/').pop();
        const body = JSON.parse(o.payload);
        sent.telegram.push({ url, method, body });
        const result = method === 'getUpdates' ? [{ update_id: 1, message: { chat: { id: 4242 }, text: 'hi' } }] : {};
        return { getContentText: () => JSON.stringify({ ok: true, result }), getResponseCode: () => 200 };
      },
    },
    ScriptApp: {
      getProjectTriggers: () => triggers.slice(),
      deleteTrigger: (t) => triggers.splice(triggers.indexOf(t), 1),
      newTrigger: (fn) => {
        const t = { fn, getHandlerFunction: () => fn };
        const chain = { timeBased: () => chain, everyDays: (d) => { t.days = d; return chain; }, everyMinutes: (m) => { t.minutes = m; return chain; }, create: () => { triggers.push(t); return t; } };
        return chain;
      },
    },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (s) => ({ body: s, setMimeType() { return this; } }) },
  };
  vm.createContext(ctx);
  vm.runInContext(CODE, ctx);
  const post = (body) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }).body);
  const get = (action) => JSON.parse(ctx.doGet({ parameter: { action } }).body);
  // A raw doPost event: query/form parameters and a body (the Ameex webhook).
  const postRaw = (parameter, contents = '', type = 'application/x-www-form-urlencoded') =>
    JSON.parse(ctx.doPost({ parameter, postData: { contents, type } }).body);
  return { ctx, sheets, folders, shared, cacheMap, props, sent, fail, post, postRaw, get, makeFolder, makeFile, files, triggers, idTokens, logs, lock };
}

