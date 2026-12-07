// A sandbox that runs apps-script/Code.gs with small fakes of the Google
// services (Sheets, Drive, Cache, Properties, Lock, Utilities). Used by
// tests/apps-script.test.mjs and for end-to-end runs of the checkout.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createHmac, randomUUID } from 'node:crypto';
import { DEFAULT_SETTINGS } from '../../src/data/defaults.js';

const CODE = readFileSync(new URL('../../apps-script/Code.gs', import.meta.url), 'utf8');

function fakeSheet(rows) {
  const formats = {};
  return {
    rows,
    formats,
    getDataRange: () => ({ getValues: () => rows.map((r) => r.slice()) }),
    getLastRow: () => rows.length,
    appendRow: (r) => { rows.push(r.slice()); },
    getRange(a, c, nr, nc) {
      if (typeof a === 'string') {
        return {
          createTextFinder: (t) => ({ matchEntireCell: () => ({ findNext: () => (rows.some((r) => r[0] === t) ? {} : null) }) }),
          setNumberFormat() {}, setDataValidation() {}, setWrap() {},
        };
      }
      return {
        setNumberFormat: (f) => { formats[`${a},${c}`] = f; },
        setValues: (vals) => { rows[a - 1] = vals[0].slice(); },
      };
    },
  };
}

export function makeEnv(settings = DEFAULT_SETTINGS, opts = {}) {
  const sent = { mail: [], telegram: [] };
  const sheets = {
    Orders: fakeSheet([['Order ID', 'Date', 'Customer', 'Phone', 'City', 'Address', 'Items', 'Qty', 'Total (MAD)', 'Status', 'Notes', 'Design files', 'Source']]),
    Settings: fakeSheet([['Setting', 'Value', 'What it does'], ...Object.entries(settings).map(([k, v]) => [k, String(v), ''])]),
    Products: fakeSheet([
      ['Active', 'ID', 'Name EN', 'Name FR', 'Name AR', 'Category', 'Image (Google Drive link)', 'Position', 'Featured'],
      ['TRUE', 'majorelle', 'Majorelle', 'Majorelle', 'ماجوريل', 'Morocco', 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/view?usp=sharing', 2, true],
      [true, 'atlas', 'Atlas Dusk', "Crépuscule de l'Atlas", 'غروب الأطلس', 'Nature', '', 1, ''],
      ['FALSE', 'old', 'Old', 'Old', 'Old', 'Nature', '', 3, true],
    ]),
  };
  const cacheMap = new Map();
  const props = new Map(Object.entries(opts.props || {}));
  const folders = [];
  const shared = [];
  const makeFolder = (name) => {
    const f = {
      id: randomUUID(), name, files: [], children: [],
      getId: () => f.id, getUrl: () => `https://drive.google.com/drive/folders/${f.id}`,
      getName: () => f.name,
      createFolder: (n) => { const c = makeFolder(n); f.children.push(c); return c; },
      getFolders: () => { const list = f.children.slice(); return { hasNext: () => list.length > 0, next: () => list.shift() }; },
      getFoldersByName: (n) => { const hit = f.children.filter((c) => c.name === n); return { hasNext: () => hit.length > 0, next: () => hit[0] }; },
      getFiles: () => { const list = f.files.filter((x) => x.getId); return { hasNext: () => list.length > 0, next: () => list.shift() }; },
      addPhoto: (name, mime = 'image/jpeg') => {
        const id = 'F' + randomUUID().replace(/-/g, '').slice(0, 24);
        const file = { name, getId: () => id, getName: () => name, getMimeType: () => mime, getUrl: () => `https://drive.google.com/file/d/${id}/view?usp=drivesdk`, setSharing: () => shared.push(id) };
        f.files.push(file);
        return file;
      },
      createFile: (blob) => { f.files.push(blob); return blob; },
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
    console: { log() {}, warn() {}, error() {} },
    SpreadsheetApp: { getActive: () => ({ getSheetByName: (n) => sheets[n], getUrl: () => 'https://docs.google.com/spreadsheets/d/x' }), flush() {}, newDataValidation() { return { requireValueInList() { return this; }, setAllowInvalid() { return this; }, build() {} }; } },
    CacheService: { getScriptCache: () => ({ get: (k) => cacheMap.get(k) ?? null, put: (k, v) => cacheMap.set(k, v), remove: (k) => cacheMap.delete(k) }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props.get(k) ?? null, setProperty: (k, v) => props.set(k, v) }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }) },
    LanguageApp: { translate: (t, from, to) => `[${to}] ${t}` },
    DriveApp: {
      Access: { ANYONE_WITH_LINK: 'link' }, Permission: { VIEW: 'view' },
      getFileById: (id) => ({ setSharing: () => shared.push(id) }),
      getFolderById: (id) => { const f = folders.find((x) => x.id === id); if (!f) throw new Error('no folder'); return f; },
      getFoldersByName: (n) => { const hit = folders.filter((f) => f.name === n); return { hasNext: () => hit.length > 0, next: () => hit[0] }; },
      createFolder: (n) => makeFolder(n),
    },
    Utilities: {
      getUuid: () => randomUUID(),
      formatDate: () => '261206',
      newBlob: (data, mime, name) => ({ data, mime, name }),
      base64Decode: (s) => [...Buffer.from(s, 'base64')],
      base64EncodeWebSafe: (bytes) => Buffer.from(bytes).toString('base64url'),
      computeHmacSha256Signature: (v, k) => [...createHmac('sha256', k).update(v).digest()],
    },
    MailApp: { sendEmail: (m) => { if (opts.mailFails) throw new Error('quota'); sent.mail.push(m); } },
    Session: { getEffectiveUser: () => ({ getEmail: () => 'owner@example.com' }) },
    UrlFetchApp: {
      fetch: (url, o) => {
        const method = url.split('/').pop();
        const body = JSON.parse(o.payload);
        sent.telegram.push({ url, method, body });
        const result = method === 'getUpdates' ? [{ update_id: 1, message: { chat: { id: 4242 }, text: 'hi' } }] : {};
        return { getContentText: () => JSON.stringify({ ok: true, result }), getResponseCode: () => 200 };
      },
    },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (s) => ({ body: s, setMimeType() { return this; } }) },
  };
  vm.createContext(ctx);
  vm.runInContext(CODE, ctx);
  const post = (body) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }).body);
  const get = (action) => JSON.parse(ctx.doGet({ parameter: { action } }).body);
  return { ctx, sheets, folders, shared, cacheMap, props, sent, post, get, makeFolder };
}

