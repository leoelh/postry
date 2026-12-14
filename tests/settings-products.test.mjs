// The admin's Settings page (owner only) and Products page (owner and staff;
// delete: owner only): validation, the Settings log, unique product IDs,
// duplicate pictures, the chunked upload of the original file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { adminShop } from './support/admin-shop.mjs';

// ---------------------------------------------------------------- settings

test('settings: owner only; every row grouped, labelled, with its input type', () => {
  const shop = adminShop();
  assert.equal(shop.staff('settings').error, 'owner-only');
  assert.equal(shop.staff('saveSettings', { changes: [{ key: 'delivery_fee', value: 0 }] }).error, 'owner-only');
  assert.equal(shop.staff('settingsLog').error, 'owner-only');
  const r = shop.owner('settings');
  assert.equal(r.ok, true);
  const by = Object.fromEntries(r.rows.map((x) => [x.key, x]));
  assert.equal(by.a4_price_1.group, 'Prices');
  assert.equal(by.a4_price_1.type, 'money');
  assert.equal(by.a4_price_1.value, 139);
  assert.equal(by.store_open.type, 'bool');
  assert.equal(by.store_open.value, true);
  assert.equal(by.advance_payment_info.type, 'textarea');
  assert.equal(by.ameex_auto_stage.type, 'select');
  assert.equal(by.cost_frame_a4.group, 'Costs');
  assert.equal(by.cost_frame_a4.value, 30);
  assert.equal(by.usd_to_mad.value, 10);
  // secrets live in Script Properties: never here
  assert.ok(!JSON.stringify(r).match(/TOKEN|KEY|SECRET/));
});

test('settings: numbers must be numbers, no negative prices; nothing written when one value is wrong', () => {
  const shop = adminShop();
  const save = (changes) => shop.owner('saveSettings', { changes });
  let r = save([{ key: 'a4_price_1', value: -5 }]);
  assert.equal(r.error, 'invalid');
  assert.match(r.message, /A4, 1 poster: Can’t be negative/);
  assert.equal(save([{ key: 'delivery_fee', value: 'abc' }]).error, 'invalid');
  assert.equal(save([{ key: 'discount_percent', value: 120 }]).error, 'invalid');
  assert.equal(save([{ key: 'max_uploads', value: 2.5 }]).error, 'invalid');
  assert.equal(save([{ key: 'ameex_auto_stage', value: 'Shipped' }]).error, 'invalid');
  assert.equal(save([{ key: 'instagram', value: 'javascript:alert(1)' }]).error, 'invalid');
  assert.equal(save([{ key: 'not_a_key', value: 1 }]).error, 'invalid');
  r = save([{ key: 'delivery_fee', value: 30 }, { key: 'a3_price_1', value: 'x' }]);
  assert.equal(r.error, 'invalid');
  assert.equal(shop.setting('delivery_fee'), '35', 'nothing written');
});

test('settings: only the rows that changed are written and logged; catalog cache cleared; Publish now for prices', () => {
  const shop = adminShop();
  shop.env.get('catalog');
  assert.ok(shop.env.cacheMap.has('catalog'));
  const before = shop.env.sheets['Settings log'].rows.length;
  const r = shop.owner('saveSettings', { changes: [
    { key: 'a4_price_1', value: '149', was: 139 },
    { key: 'delivery_fee', value: 35, was: 35 }, // unchanged
    { key: 'store_open', value: false, was: true },
  ] });
  assert.equal(r.ok, true);
  assert.deepEqual([...r.changed], ['a4_price_1', 'store_open']);
  assert.equal(r.publish, true);
  assert.equal(shop.setting('a4_price_1'), 149);
  assert.equal(shop.setting('store_open'), false);
  assert.ok(!shop.env.cacheMap.has('catalog'));
  const log = shop.env.sheets['Settings log'].rows.slice(before);
  assert.deepEqual(log.map((x) => x.slice(1)), [
    ['owner@example.com', 'a4_price_1', '139', '149'],
    ['owner@example.com', 'store_open', 'true', 'FALSE'],
  ]);
  const h = shop.owner('settingsLog');
  assert.equal(h.entries[0].key, 'store_open', 'newest first');
  assert.equal(h.entries[0].label, 'Shop open');
  // a cost change does not ask to publish
  assert.equal(shop.owner('saveSettings', { changes: [{ key: 'cost_packaging', value: 12 }] }).publish, false);
});

test('settings: a price per poster going up as they buy more is a warning, not a refusal', () => {
  const shop = adminShop();
  const r = shop.owner('saveSettings', { changes: [{ key: 'a4_price_2', value: 150 }] });
  assert.equal(r.ok, true);
  assert.deepEqual([...r.warnings], ['A4: 2 posters cost more each than 1', 'A4: 3+ posters cost more each than 2'].slice(0, 1));
});

test('settings: changed in the sheet meanwhile → refused, nothing overwritten', () => {
  const shop = adminShop();
  shop.env.sheets.Settings.rows.find((x) => x[0] === 'delivery_fee')[1] = 40;
  const r = shop.owner('saveSettings', { changes: [{ key: 'delivery_fee', value: 30, was: 35 }] });
  assert.equal(r.error, 'settings-changed');
  assert.equal(shop.setting('delivery_fee'), 40);
});

test('setupAdmin moves the old cost keys to the new ones, logged', () => {
  const shop = adminShop({ cost_a4: 60, cost_a3: 90, cost_iris: 40, cost_shipping: 30 });
  const keys = shop.env.sheets.Settings.rows.map((x) => x[0]);
  for (const k of ['cost_a4', 'cost_a3', 'cost_iris']) assert.ok(!keys.includes(k));
  assert.equal(shop.setting('cost_shipping'), '30', 'a cost already set is kept');
  assert.equal(shop.setting('cost_frame_a5'), 18);
  const log = shop.env.sheets['Settings log'].rows.map((x) => x[2]);
  assert.ok(log.includes('cost_a4') && log.includes('cost_print_a4'));
});

// ---------------------------------------------------------------- products

const sha = (buf) => createHash('sha256').update(buf).digest('hex');
const CHUNK = 3 * 1024 * 1024;

/** Sends a file the way the page does: 3 MB chunks (base64), then productAdd. */
function upload(shop, who, buf, fields = {}, mime = 'image/jpeg') {
  const uploadId = 'u' + randomBytes(6).toString('hex');
  const count = Math.max(1, Math.ceil(buf.length / CHUNK));
  for (let i = 0; i < count; i++) {
    const r = shop[who]('productUpload', { uploadId, index: i, count, data: buf.subarray(i * CHUNK, (i + 1) * CHUNK).toString('base64') });
    assert.equal(r.ok, true, r.error);
  }
  return shop[who]('productAdd', { uploadId, count, mime, hash: sha(buf), en: 'Sunset', category: 'Nature', ...fields });
}

test('products: owner and staff list and edit; only the owner deletes', () => {
  const shop = adminShop();
  const list = shop.staff('products');
  assert.equal(list.ok, true);
  assert.equal(list.canDelete, false);
  assert.deepEqual(list.products.map((p) => p.id), ['majorelle', 'atlas', 'old']);
  assert.ok(list.categories.includes('Nature'));
  const old = list.products.find((p) => p.id === 'old');
  assert.equal(old.active, false);
  const r = shop.staff('productSave', { id: 'old', row: old.row, fields: { active: true, featured: false, fr: 'Ancien', category: 'Vintage', orient: 'Horizontal' } });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.product.active, true);
  assert.equal(r.product.category, 'Vintage');
  assert.equal(shop.staff('productDelete', { id: 'old', row: old.row }).error, 'owner-only');
  assert.equal(shop.owner('productDelete', { id: 'old', row: old.row }).ok, true);
  assert.deepEqual(shop.owner('products').products.map((p) => p.id), ['majorelle', 'atlas']);
  const arch = shop.env.sheets['Products archive'].rows;
  assert.equal(arch[1][1], 'old');
  assert.equal(arch[1][0], false, 'archived off');
  assert.equal(shop.owner('productSave', { id: 'atlas', row: 3, fields: { en: '' } }).error, 'invalid');
});

test('products: renaming in English renames the Drive file', () => {
  const shop = adminShop();
  const file = shop.env.makeFile('Majorelle.png', 'pixels', 'image/png');
  shop.env.sheets.Products.rows[1][6] = file.getUrl();
  const r = shop.owner('productSave', { id: 'majorelle', row: 2, fields: { en: 'Majorelle Blue' } });
  assert.equal(r.renamed, true);
  assert.equal(file.getName(), 'Majorelle Blue.png');
  assert.equal(shop.env.sheets.Products.rows[1][2], 'Majorelle Blue');
});

test('products: drag to reorder numbers the positions again', () => {
  const shop = adminShop();
  // positions: atlas 1, majorelle 2, old 3 -> put old before atlas
  const r = shop.staff('productMove', { id: 'old', row: 4, before: 'atlas', beforeRow: 3 });
  assert.equal(r.ok, true);
  const pos = Object.fromEntries(shop.env.sheets.Products.rows.slice(1).map((x) => [x[1], x[7]]));
  assert.deepEqual(pos, { old: 1, atlas: 2, majorelle: 3 });
});

test('products: a chunked upload of the original file, put back together byte for byte, off unless ticked', () => {
  const shop = adminShop();
  const buf = randomBytes(CHUNK * 2 + 12345); // three chunks
  const r = upload(shop, 'staff', buf, { fr: 'Coucher', ar: 'غروب' });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.product.id, 'sunset');
  assert.equal(r.product.active, false);
  assert.equal(r.product.hash, sha(buf));
  const folder = shop.env.folders.find((f) => f.name === 'Nature');
  const file = folder.files.find((f) => f.name === 'Sunset.jpg');
  assert.ok(file, 'in Postry products/Nature, named after the English name');
  assert.equal(Buffer.from(file.getBlob().getBytes()).equals(buf), true, 'never compressed: the same bytes');
  assert.ok(shop.env.shared.includes(file.getId()), 'shared by link');
  const tmp = shop.env.folders.find((f) => f.name === 'Postry product uploads (temporary)');
  assert.ok(tmp.files.every((f) => f.trashed), 'chunks removed');
  assert.equal(upload(shop, 'owner', randomBytes(100), { en: 'Lit', active: true }).product.active, true);
});

test('products: a chunk that went wrong is refused (wrong size, or the file does not match its hash)', () => {
  const shop = adminShop();
  const buf = randomBytes(CHUNK + 10);
  assert.equal(shop.owner('productUpload', { uploadId: 'abcdefgh1', index: 0, count: 2, data: buf.subarray(0, 1000).toString('base64') }).error, 'invalid');
  shop.owner('productUpload', { uploadId: 'abcdefgh2', index: 0, count: 2, data: buf.subarray(0, CHUNK).toString('base64') });
  assert.equal(shop.owner('productAdd', { uploadId: 'abcdefgh2', count: 2, mime: 'image/jpeg', hash: sha(buf), en: 'X' }).error, 'upload-missing');
  shop.owner('productUpload', { uploadId: 'abcdefgh2', index: 1, count: 2, data: buf.subarray(CHUNK).toString('base64') });
  assert.equal(shop.owner('productAdd', { uploadId: 'abcdefgh2', count: 2, mime: 'image/jpeg', hash: sha(Buffer.from('other')), en: 'X' }).error, 'upload-corrupt');
  assert.equal(shop.owner('productAdd', { uploadId: 'abcdefgh2', count: 2, mime: 'application/pdf', hash: sha(buf), en: 'X' }).error, 'product-type');
});

test('products: IDs are unique against every row, inactive and archived ones too, and never reused', () => {
  const shop = adminShop();
  // "old" is an inactive row: a new poster named Old gets old-2
  assert.equal(upload(shop, 'owner', randomBytes(50), { en: 'Old' }).product.id, 'old-2');
  // delete old-2: its ID is still taken
  const p = shop.owner('products').products.find((x) => x.id === 'old-2');
  shop.owner('productDelete', { id: 'old-2', row: p.row });
  assert.equal(upload(shop, 'owner', randomBytes(50), { en: 'Old' }).product.id, 'old-3');
  // even a row deleted by hand from the sheet: the register remembers its ID
  const rows = shop.env.sheets.Products.rows;
  rows.splice(rows.findIndex((x) => x[1] === 'old-3'), 1);
  assert.equal(upload(shop, 'owner', randomBytes(50), { en: 'Old' }).product.id, 'old-4');
  // the Drive import uses the same register
  const ids = [...shop.env.ctx.productIdsUsed_()];
  assert.ok(['old', 'old-2', 'old-3', 'old-4', 'majorelle', 'atlas'].every((x) => ids.includes(x)));
});

test('products: the same picture is a duplicate (warned before upload, refused unless confirmed)', () => {
  const shop = adminShop();
  const buf = randomBytes(2000);
  upload(shop, 'owner', buf, { en: 'First' });
  const check = shop.staff('productCheck', { hashes: [sha(buf), sha(randomBytes(10))] });
  assert.deepEqual(Object.keys(check.dups), [sha(buf)]);
  assert.equal(check.dups[sha(buf)].id, 'first');
  const again = upload(shop, 'staff', buf, { en: 'Second' });
  assert.equal(again.error, 'product-duplicate');
  assert.match(again.message, /first/);
  assert.equal(upload(shop, 'staff', buf, { en: 'Second', force: true }).ok, true);
  // the same Drive file on another row is also a duplicate
  const list = shop.owner('products').products;
  assert.ok(shop.env.ctx.productDuplicate_(shop.env.ctx.readProductRows_().list, shop.env.ctx.driveId_(list[0].image), ''));
});

test('products: names in French and Arabic suggested from English', () => {
  const shop = adminShop();
  const r = shop.staff('productTranslate', { text: 'Sunset' });
  assert.deepEqual([r.fr, r.ar], ['[fr] Sunset', '[ar] Sunset']);
});

test('the Drive import still works, with IDs from the register and hashes filled in', () => {
  const shop = adminShop();
  const root = shop.env.ctx.productsFolder_();
  const humour = root.createFolder('Humour');
  humour.addPhoto('old.jpg');
  const added = shop.env.ctx.importProducts();
  assert.equal(added.length, 1);
  const row = shop.env.sheets.Products.rows.at(-1);
  assert.equal(row[1], 'old-2', 'not the inactive "old"');
  assert.equal(row[0], false);
  const hashCol = shop.env.sheets.Products.rows[0].indexOf('Image hash');
  assert.match(String(row[hashCol]), /^[0-9a-f]{64}$/);
});
