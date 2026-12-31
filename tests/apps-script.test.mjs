// Runs apps-script/Code.gs in a sandbox with small fakes of the Google services,
// so the server's pricing, validation, dedupe and uploads are checked offline.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { priceCart } from '../src/lib/pricing.js';
import { DEFAULT_SETTINGS } from '../src/data/defaults.js';
import { makeEnv } from './support/gas-sandbox.mjs';

const customer = { name: 'Salma Bennani', phone: '+212 6 12 34 56 78', city: 'Rabat', address: 'Agdal, rue 12', note: '=HYPERLINK("x")' };
const items = [
  { type: 'catalog', id: 'majorelle', name: 'Majorelle', size: 'a3', qty: 1, unit: 1 },
  { type: 'design', size: 'a4', qty: 2, fit: 'cover', orient: 'landscape', fileName: 'Vacances.jpg', width: 4000, height: 3000, unit: 1 },
  { type: 'iris', qty: 1, eyes: 2, format: 'duo', bg: 'black', layout: 'merge', names: 'Sara & Youssef', date: '2026',
    eyesDetail: [{ label: 'Vous', width: 3000, height: 4000, crop: { x: 0.5, y: 0.5, z: 1.6 } }, { label: 'Partenaire', width: 3000, height: 4000, crop: { x: 0.4, y: 0.5, z: 2 } }] },
];

test('server pricing is identical to the site pricing (random carts)', () => {
  const { ctx } = makeEnv();
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed % n; };
  const settingsSets = [DEFAULT_SETTINGS, { ...DEFAULT_SETTINGS, iris_free_delivery: 'FALSE', discount_from: '0', free_delivery_from: '4', a3_price_2: '155' }, { ...DEFAULT_SETTINGS, template_price_a3: '219' }, { ...DEFAULT_SETTINGS, template_free_delivery: 'TRUE', iris_free_delivery: 'FALSE' }];
  for (const s of settingsSets) {
    for (let k = 0; k < 400; k++) {
      const cart = Array.from({ length: rnd(6) }, () => {
        const t = ['catalog', 'design', 'iris', 'template'][rnd(4)];
        return t === 'iris' ? { type: t, eyes: 1 + rnd(6), qty: 1 + rnd(3) } : { type: t, size: rnd(2) ? 'a3' : 'a4', qty: 1 + rnd(4) };
      });
      const a = priceCart(cart, s);
      const b = ctx.priceCart(cart, Object.fromEntries(Object.entries(s).map(([key, v]) => [key, String(v)])));
      assert.deepEqual(
        [b.total, b.discount, b.delivery, b.subtotal, b.lines.map((l) => l.unit)],
        [a.total, a.discount, a.delivery, a.subtotal, a.lines.map((l) => l.unit)],
        JSON.stringify(cart),
      );
    }
  }
});

test('catalog: active products, sorted, Drive links turned into image URLs', () => {
  const { get, shared } = makeEnv();
  const c = get('catalog');
  assert.equal(c.ok, true);
  assert.deepEqual(c.products.map((p) => p.id), ['atlas', 'majorelle']);
  assert.equal(c.products[1].image, 'https://lh3.googleusercontent.com/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345=w1600');
  assert.deepEqual(shared, ['1AbCdEfGhIjKlMnOpQrStUvWxYz012345']);
  assert.equal(c.settings.a4_price_1, '139');
  assert.equal(c.products[0].name.ar, 'غروب الأطلس');
  assert.deepEqual(c.products.map((p) => p.featured), [false, true], 'Featured tick boxes reach the site');
});

test('order: row written with server total, text phone, safe notes, Drive folder', () => {
  const env = makeEnv();
  const res = env.post({ action: 'order', token: 'tok1', lang: 'ar', customer, items, files: 3, clientTotal: 999, source: { label: 'facebook / cpc / promo', utm_content: 'video1', landing: '/ar/iris' } });
  assert.equal(res.ok, true);
  assert.match(res.id, /^PST-261206-[A-Z2-9]{4}$/);
  assert.equal(res.total, 149 + 198 + 269);
  assert.ok(res.uploadKey.length >= 20);
  const row = env.sheets.Orders.rows[1];
  assert.equal(row[0], res.id);
  assert.equal(row[3], '0612345678');
  assert.equal(env.sheets.Orders.formats['2,4'], '@');
  assert.equal(row[7], 4); // 3 posters + 1 iris
  assert.equal(row[8], 616);
  assert.equal(row[9], 'New');
  // Frame size in cm and orientation: the sheet's own for a catalog poster, the customer's for a design.
  assert.match(row[6], /1 × Majorelle · A3 · 30 × 40 cm · vertical = 149 MAD/);
  assert.match(row[6], /2 × Custom design · A4 · 30 × 23 cm · horizontal = 198 MAD/);
  assert.match(row[6], /Iris Duo · 2 eyes · black background · merged · "Sara & Youssef · 2026" = 269 MAD/);
  assert.match(row[6], /Delivery: free/);
  assert.ok(row[10].startsWith("'="), 'formula-looking note is neutralised');
  assert.match(row[10], /Language: Arabic/);
  assert.match(row[10], /site showed 999 MAD/);
  assert.match(row[11], /^https:\/\/drive\.google\.com\/drive\/folders\//);
  assert.equal(row[12], 'facebook / cpc / promo | content: video1 | landing: /ar/iris');
  const folder = env.folders.find((f) => f.name.startsWith(res.id));
  assert.equal(folder.name, `${res.id} - Salma Bennani`);
  assert.equal(folder.files[0].name, '00-order-details.json');
  assert.equal(JSON.parse(folder.files[0].data).items[2].eyesDetail[1].crop.z, 2);
});

test('order: same token twice -> one row, same answer', () => {
  const env = makeEnv();
  const a = env.post({ action: 'order', token: 'same', lang: 'fr', customer, items });
  const b = env.post({ action: 'order', token: 'same', lang: 'fr', customer, items });
  assert.deepEqual(a, b);
  assert.equal(env.sheets.Orders.rows.length, 2);
});

test('order: catalog-only has no folder and no upload key; delivery charged', () => {
  const env = makeEnv();
  const res = env.post({ action: 'order', token: 't', lang: 'fr', customer, items: [{ type: 'catalog', id: 'atlas', size: 'a4', qty: 1 }] });
  assert.equal(res.total, 139 + 35);
  assert.equal(res.uploadKey, undefined);
  assert.equal(env.sheets.Orders.rows[1][11], '');
  assert.match(env.sheets.Orders.rows[1][6], /Delivery: 35 MAD/);
});

test('order: refusals', () => {
  const env = makeEnv();
  const bad = (body) => env.post({ action: 'order', lang: 'fr', customer, items, ...body }).error;
  assert.equal(bad({ customer: { ...customer, phone: '0812345678' } }), 'invalid');
  assert.equal(bad({ customer: { ...customer, address: '' } }), 'invalid');
  assert.equal(bad({ items: [] }), 'empty');
  assert.equal(bad({ items: [{ type: 'catalog', id: 'nope', size: 'a4' }] }), 'unavailable');
  assert.equal(bad({ items: [{ type: 'catalog', id: 'old', size: 'a4' }] }), 'unavailable', 'switched off in the sheet');
  assert.equal(bad({ items: [{ type: 'mystery' }] }), 'invalid');
  assert.equal(bad({ items: Array.from({ length: 21 }, () => ({ type: 'design', size: 'a4' })) }), 'too-many-designs', 'at most 20 photos (Settings: max_uploads)');
  assert.equal(env.post({ action: 'nope' }).error, 'unknown-action');
  assert.equal(JSON.parse(env.ctx.doPost({ postData: { contents: '{oops' } }).body).error, 'bad-json');
  assert.equal(env.sheets.Orders.rows.length, 1, 'nothing written');

  const closed = makeEnv({ ...DEFAULT_SETTINGS, store_open: 'FALSE' });
  assert.equal(closed.post({ action: 'order', lang: 'fr', customer, items }).error, 'closed');
});

test('order: quantities and eyes are clamped, prices come from the sheet', () => {
  const env = makeEnv();
  const res = env.post({ action: 'order', token: 'c', lang: 'fr', customer, items: [
    { type: 'catalog', id: 'atlas', size: 'a4', qty: 500, unit: 1 },
    { type: 'iris', eyes: 40, qty: 1, format: 'family' },
  ] });
  // 20 A4 at 99 = 1980, 10% off = 198; iris capped at 6 eyes = 369 + 2*50 = 469
  assert.equal(res.total, 1980 - 198 + 469);
});

test('upload: needs the right key, saves once, rejects junk', () => {
  const env = makeEnv();
  const res = env.post({ action: 'order', token: 'u', lang: 'fr', customer, items });
  const data = Buffer.from('fake jpeg bytes').toString('base64');
  const up = (b) => env.post({ action: 'upload', id: res.id, key: res.uploadKey, name: '02-design-A4-Vacances.jpg', data, mime: 'image/jpeg', ...b });
  assert.equal(up({ key: 'wrong' }).error, 'bad-key');
  assert.equal(up({ id: 'PST-261206-ZZZZ' }).error, 'bad-key');
  assert.equal(up({}).ok, true);
  assert.equal(up({}).duplicate, true, 'a retry does not save the file twice');
  assert.equal(up({ name: '../../evil name?.jpg' }).ok, true);
  assert.equal(up({ data: '' }).error, 'empty');
  const folder = env.folders.find((f) => f.name.startsWith(res.id));
  assert.deepEqual(folder.files.map((f) => f.name), ['00-order-details.json', '02-design-A4-Vacances.jpg', 'evil-name-.jpg']);
  assert.equal(Buffer.from(folder.files[1].data).toString(), 'fake jpeg bytes');

  // the cache can be lost (it only lives 6 h): the folder is found again by search
  env.cacheMap.clear();
  assert.equal(up({ name: '03-iris-1-Vous.jpg' }).ok, true);
});

test('alerts: email to the owner and Telegram, once per order', () => {
  const env = makeEnv(DEFAULT_SETTINGS, { props: { TELEGRAM_TOKEN: '123:abc' } });
  const res = env.post({ action: 'order', token: 'n1', lang: 'ar', customer, items });
  env.post({ action: 'order', token: 'n1', lang: 'ar', customer, items }); // retry: no second alert
  assert.equal(env.sent.mail.length, 1);
  const m = env.sent.mail[0];
  assert.equal(m.to, 'owner@example.com');
  assert.equal(m.subject, `New order ${res.id} · 616 MAD · Salma Bennani`);
  assert.match(m.htmlBody, /https:\/\/wa\.me\/212612345678/);
  assert.match(m.htmlBody, /Photos \(Drive\)/);
  assert.match(m.body, /Language: Arabic/);
  const tg = env.sent.telegram.filter((x) => x.method === 'sendMessage');
  assert.equal(tg.length, 1);
  assert.equal(tg[0].body.chat_id, '4242'); // found from the bot's last message, then saved
  assert.equal(env.props.get('TELEGRAM_CHAT_ID'), '4242');
  assert.match(tg[0].body.text, new RegExp(`<b>${res.id}</b> · <b>616 MAD</b>`));
  assert.ok(!/<script|&(?!amp;|lt;|gt;|quot;)/.test(tg[0].body.text.replace(/<\/?(b|a)( href="[^"]*")?>/g, '')), 'text is HTML-escaped');
});

test('alerts: no Telegram without a token; a failing email never loses the order', () => {
  const env = makeEnv(DEFAULT_SETTINGS, { mailFails: true });
  const res = env.post({ action: 'order', token: 'n2', lang: 'fr', customer, items });
  assert.equal(res.ok, true);
  assert.equal(env.sheets.Orders.rows.length, 2);
  assert.equal(env.sent.telegram.length, 0);
});

// ---------------------------------------------------------------- answer first, the rest after

test('order: the page gets its answer before the alerts; "after" sends them once', () => {
  const env = makeEnv(DEFAULT_SETTINGS, { props: { TELEGRAM_TOKEN: '123:abc', TELEGRAM_CHAT_ID: '4242', PUSHER_APP_ID: '1', PUSHER_KEY: 'k', PUSHER_SECRET: 's', PUSHER_CLUSTER: 'eu' } });
  const res = env.post({ action: 'order', after: true, token: 'a1', lang: 'ar', customer, items });
  assert.equal(res.ok, true);
  assert.equal(res.after, true);
  assert.equal(env.sheets.Orders.rows[1][0], res.id, 'the row is there');
  assert.match(env.sheets.Orders.rows[1][11], /drive\.google\.com/, 'and its folder');
  const quiet = () => [env.sent.mail.length, env.sent.telegram.length, env.sent.pusher.length];
  assert.deepEqual(quiet(), [0, 0, 0], 'nothing the customer waits for');

  // A double submit gets the same answer: still one order, and the page may ask again.
  assert.deepEqual(env.post({ action: 'order', after: true, token: 'a1', lang: 'ar', customer, items }), res);

  assert.deepEqual(env.post({ action: 'after', id: res.id }), { ok: true });
  assert.deepEqual(quiet(), [1, 1, 1]);
  assert.equal(env.sent.mail[0].subject, `New order ${res.id} · 616 MAD · Salma Bennani`);
  assert.deepEqual(Object.keys(env.sent.pusher[0].data).sort(), ['createdAt', 'id']);
  const folder = env.folders.find((f) => f.name.startsWith(res.id));
  assert.deepEqual(folder.files.map((f) => f.name), ['00-order-details.json']);
  const details = JSON.parse(folder.files[0].data);
  assert.deepEqual([details.id, details.lang, details.items.length, details.customer.city], [res.id, 'ar', 3, 'Rabat']);

  assert.deepEqual(env.post({ action: 'after', id: res.id }), { ok: true }, 'asked twice');
  assert.deepEqual(quiet(), [1, 1, 1], 'sent once');
  assert.equal(folder.files.length, 1);
  assert.ok(![...env.props.keys()].some((k) => k.startsWith('after:')), 'no customer details stay behind');
  assert.ok(!env.logs.join('\n').includes('Salma'), 'nor in the logs');
});

test('order: posters read while the form is filled in; prices, "closed" and unknown posters still come from the sheet', () => {
  const env = makeEnv();
  const cart = [{ type: 'catalog', id: 'majorelle', size: 'a4', qty: 1 }];
  const order = (token, list = cart) => env.post({ action: 'order', after: true, token, lang: 'fr', customer, items: list });
  let reads = 0;
  const range = env.sheets.Products.getDataRange;
  env.sheets.Products.getDataRange = (...a) => { reads++; return range(...a); };
  assert.deepEqual(JSON.parse(env.ctx.doGet({ parameter: { action: 'ready', ids: 'majorelle,nope' } }).body), { ok: true });
  assert.equal(reads, 1);
  const first = order('r1');
  assert.deepEqual([first.ok, first.total, reads], [true, 139 + 35, 1], 'the order does not read the tab');
  assert.match(env.sheets.Orders.rows[1][6], /1 × Majorelle · A4/);
  env.sheets.Settings.rows.find((r) => r[0] === 'a4_price_1')[1] = '150';
  assert.equal(order('r2').total, 150 + 35, 'a new price counts at once');
  assert.equal(order('r3', [...cart, { type: 'catalog', id: 'old', size: 'a4', qty: 1 }]).error, 'unavailable');
  assert.equal(reads, 2, 'one that was not asked for: the tab is read');
  env.sheets.Settings.rows.push(['store_open', 'FALSE', '']);
  assert.equal(order('r4').error, 'closed');
  const gift = makeEnv();
  gift.sheets.Products.getDataRange = () => assert.fail('no poster in the order: no reason to read them');
  assert.equal(gift.post({ action: 'order', after: true, token: 'g', customer, items: [items[1]] }).ok, true);
});

test('order: the page is closed too early: the 5-minute check sends the alerts, once', () => {
  const env = makeEnv();
  const res = env.post({ action: 'order', after: true, token: 'a2', lang: 'fr', customer, items: items.slice(0, 1) });
  env.ctx.finishPending_();
  assert.equal(env.sent.mail.length, 0, 'under a minute old: left to the page');
  const key = `after:${res.id}`;
  env.props.set(key, JSON.stringify({ ...JSON.parse(env.props.get(key)), at: Date.now() - 61000 }));
  env.ctx.importProducts(); // one of the two jobs that check
  assert.equal(env.sent.mail.length, 1);
  assert.equal(env.ctx.finishPending_(), 0);
  assert.equal(env.sent.mail.length, 1);
  assert.equal(env.post({ action: 'after', id: 'PST-1' }).error, 'invalid');
});

test('order: too long to keep, or a page that does not ask: everything is done at once', () => {
  const env = makeEnv();
  const many = Array.from({ length: 30 }, (_, i) => ({ ...items[2], names: `Sara et Youssef ${i}`, date: '2026' }));
  const big = env.post({ action: 'order', after: true, token: 'b1', lang: 'fr', customer, items: many });
  assert.equal(big.ok, true);
  assert.equal(big.after, false);
  assert.equal(env.sent.mail.length, 1);
  assert.equal(env.folders.find((f) => f.name.startsWith(big.id)).files.length, 1);
  const old = env.post({ action: 'order', token: 'b2', lang: 'fr', customer, items: items.slice(0, 1) });
  assert.equal(old.after, undefined);
  assert.equal(env.sent.mail.length, 2);
});

test('order: someone else holds the lock for too long: "busy", nothing saved, the page can try again', () => {
  const env = makeEnv();
  env.lock.busy = true;
  assert.deepEqual(env.post({ action: 'order', after: true, token: 'l1', customer, items }), { ok: false, error: 'busy' });
  assert.equal(env.sheets.Orders.rows.length, 1);
  env.lock.busy = false;
  assert.equal(env.post({ action: 'order', after: true, token: 'l1', customer, items }).ok, true);
  assert.equal(env.sheets.Orders.rows.length, 2);
});

test('products: looking through Drive, translating and reading pictures never hold up an order', () => {
  const env = makeEnv(DEFAULT_SETTINGS);
  env.sheets.Products.rows[0].push('Image hash');
  env.sheets.Products.rows.slice(1).forEach((r) => r.push(''));
  const root = env.makeFolder('Postry products');
  env.props.set('productsFolderId', root.id);
  const nature = root.createFolder('Nature');
  nature.addPhoto('Nuit bleue.jpg');
  const slow = [];
  const watch = (o, k) => { const f = o[k]; o[k] = (...a) => { slow.push([k, env.lock.held]); return f(...a); }; };
  watch(nature, 'getFiles');
  watch(env.ctx.LanguageApp, 'translate');
  watch(env.ctx.DriveApp, 'getFileById');
  assert.deepEqual([...env.ctx.importProducts()], ['Nuit bleue (Nature)']);
  assert.ok(slow.length >= 4, 'all of them were watched');
  assert.deepEqual(slow.filter(([, held]) => held), []);
  const row = env.sheets.Products.rows.at(-1);
  assert.match(row.at(-1), /^[0-9a-f]{64}$/, 'its picture is known to the duplicate check');
  // Orders have the lock: the photo waits for the next run, nothing is lost.
  nature.addPhoto('Jour rouge.jpg');
  env.lock.busy = true;
  assert.deepEqual([...env.ctx.importProducts()], []);
  env.lock.busy = false;
  assert.deepEqual([...env.ctx.importProducts()], ['Jour rouge (Nature)']);
});

test('products: photos dropped in Drive become rows once, translated, waiting for approval', () => {
  const env = makeEnv(DEFAULT_SETTINGS, { props: { TELEGRAM_TOKEN: '123:abc', TELEGRAM_CHAT_ID: '4242' } });
  const root = env.makeFolder('Postry products');
  env.props.set('productsFolderId', root.id);
  const nature = root.createFolder('Nature');
  nature.addPhoto('nuit_au sahara (1).JPG');
  nature.addPhoto('Majorelle.png'); // same title as an existing product id
  nature.addPhoto('notes.pdf', 'application/pdf'); // not an image: ignored
  root.addPhoto('Sans catégorie.webp');
  env.get('catalog'); // fills the catalog cache

  const added = env.ctx.importProducts();
  assert.deepEqual([...added].sort(), ['Majorelle (Nature)', 'Nuit au sahara (Nature)', 'Sans catégorie']);
  const rows = env.sheets.Products.rows;
  const row = rows.find((r) => r[3] === 'Nuit au sahara');
  // Added unticked: the owner approves each poster before it goes on the site.
  assert.deepEqual(row.slice(0, 6), [false, 'nuit-au-sahara', '[en] Nuit au sahara', 'Nuit au sahara', '[ar] Nuit au sahara', 'Nature']);
  assert.match(row[6], /^https:\/\/drive\.google\.com\/file\/d\/F/);
  assert.deepEqual(rows.slice(4).map((r) => r[7]).sort(), [4, 5, 6]); // after the 3 existing positions
  assert.ok(rows.some((r) => r[1] === 'majorelle-2'), 'id kept unique');
  assert.equal(env.shared.filter((id) => id.startsWith('F')).length, 3, 'new images shared by link');

  // not on the site until ticked; the alert says so
  let ids = env.get('catalog').products.map((p) => p.id);
  assert.ok(!ids.includes('nuit-au-sahara') && !ids.includes('majorelle-2'));
  assert.match(env.sent.telegram.at(-1).body.text, /waiting for your approval/);
  assert.match(env.sent.telegram.at(-1).body.text, /tick Active/);

  // ticked by the owner: on the site at the next catalog refresh
  row[0] = true;
  env.cacheMap.clear();
  ids = env.get('catalog').products.map((p) => p.id);
  assert.ok(ids.includes('nuit-au-sahara'));

  // second run: nothing new, nothing duplicated
  assert.deepEqual([...env.ctx.importProducts()], []);
  assert.equal(env.sheets.Products.rows.length, rows.length);
});

// ---------------------------------------------------------------- big catalogs
// A cache value holds 100 KB at most, about 330 posters: bigger catalogs are
// cached in pieces, and a failed cache save never costs the site its posters.
function bigCatalogEnv(n, opts) {
  const env = makeEnv(DEFAULT_SETTINGS, opts);
  const rows = env.sheets.Products.rows;
  for (let i = 0; i < n; i++) {
    const id = `poster-${i}`;
    const drive = `1Big${String(i).padStart(4, '0')}abcdefghijklmnopqrstuv`; // a Drive file id
    rows.push(['TRUE', id, `Poster number ${i}`, `Affiche numéro ${i}`, `الملصق رقم ${i}`, 'Art', `https://drive.google.com/file/d/${drive}/view`, 10 + i, '']);
  }
  return env;
}

test('catalog: 600 posters are served, then served again from the cache in pieces', () => {
  const env = bigCatalogEnv(600);
  const first = env.get('catalog');
  assert.equal(first.ok, true);
  assert.equal(first.products.length, 602); // 600 + the 2 active fixture posters
  assert.ok(JSON.stringify(first).length > 150 * 1024, 'well over one cache value');
  const pieces = [...env.cacheMap.keys()].filter((k) => k.startsWith('catalog:'));
  assert.ok(pieces.length >= 2, 'saved in several pieces');
  // Second request: from the cache (the sheet is not read again).
  env.sheets.Products.rows.splice(1);
  const second = env.get('catalog');
  assert.deepEqual(second, first);
});

test('catalog: when the cache cannot save, the posters still come back', () => {
  const env = bigCatalogEnv(600, { cacheBroken: true });
  const c = env.get('catalog');
  assert.equal(c.ok, true);
  assert.equal(c.products.length, 602);
});

test('catalog: a missing cache piece means a fresh read, never a broken answer', () => {
  const env = bigCatalogEnv(400);
  env.get('catalog');
  const piece = [...env.cacheMap.keys()].find((k) => k.startsWith('catalog:'));
  env.cacheMap.delete(piece); // evicted by Google
  const c = env.get('catalog');
  assert.equal(c.ok, true);
  assert.equal(c.products.length, 402);
});

test('catalog: the same Drive picture is listed once (the first by position)', () => {
  const env = makeEnv();
  const rows = env.sheets.Products.rows;
  const majorelle = rows.find((r) => r[1] === 'majorelle');
  // An import added the same file again under another name, later in the list.
  rows.push(['TRUE', 'img-2894-copy', 'IMG 2894 - Copy', 'IMG 2894 - Copy', 'IMG 2894 - Copy', '', majorelle[6], 50, '']);
  const ids = env.get('catalog').products.map((p) => p.id);
  assert.deepEqual(ids, ['atlas', 'majorelle']);
});

test('catalog: of two rows with the same picture, the one with a category wins, even placed later', () => {
  const env = makeEnv();
  const rows = env.sheets.Products.rows;
  const majorelle = rows.find((r) => r[1] === 'majorelle'); // position 2, category Morocco
  rows.push(['TRUE', 'photo-5-copy', 'Photo 5 - Copy', 'Photo 5 - Copy', 'Photo 5 - Copy', '', majorelle[6], 1, '']);
  const ids = env.get('catalog').products.map((p) => p.id);
  assert.deepEqual(ids, ['atlas', 'majorelle']);
});

test('products: a Drive file already in the sheet is skipped whatever its link looks like', () => {
  const env = makeEnv();
  const root = env.makeFolder('Postry products');
  env.props.set('productsFolderId', root.id);
  const a = root.addPhoto('Coucher de soleil.jpg');
  const b = root.addPhoto('Dunes.jpg');
  const c = root.addPhoto('Medina.jpg');
  const rows = env.sheets.Products.rows;
  // The same files, pasted by hand with three different link styles.
  rows.push(['TRUE', 'sunset', 'Sunset', 'Coucher', 'غروب', 'Nature', `https://drive.google.com/file/d/${a.id}/view?usp=drivesdk`, 10, '']);
  rows.push(['TRUE', 'dunes', 'Dunes', 'Dunes', 'كثبان', 'Nature', `https://drive.google.com/open?id=${b.id}`, 11, '']);
  rows.push(['TRUE', 'medina', 'Medina', 'Médina', 'المدينة', 'Ville', `https://lh3.googleusercontent.com/d/${c.id}=w1600`, 12, '']);
  const before = rows.length;
  assert.deepEqual([...env.ctx.importProducts()], []);
  assert.equal(rows.length, before);
});

test('catalog: one picture per Drive file, whatever the link style', () => {
  const env = makeEnv();
  const rows = env.sheets.Products.rows;
  const id = '1SameFileAbCdEfGhIjKlMnOpQrStUv';
  rows.push(['TRUE', 'a', 'A', 'A', 'A', 'Art', `https://drive.google.com/file/d/${id}/view`, 10, '']);
  rows.push(['TRUE', 'b', 'B', 'B', 'B', '', `https://drive.google.com/file/d/${id}/view?usp=drivesdk`, 11, '']);
  rows.push(['TRUE', 'c', 'C', 'C', 'C', '', `https://drive.google.com/open?id=${id}`, 12, '']);
  const ids = env.get('catalog').products.map((p) => p.id);
  assert.deepEqual(ids.filter((x) => ['a', 'b', 'c'].includes(x)), ['a']);
});
