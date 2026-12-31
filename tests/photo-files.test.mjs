// Several photos in one "Your photo" order: the checks made in the browser
// (src/lib/photo-files.js), the cart lines, the files sent, their links in the
// Orders sheet and the pictures shown in the admin (apps-script/Code.gs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acceptFor, cropped, heicSize, isHeic, printQuality } from '../src/lib/photo-files.js';
import { uploadsFor } from '../src/lib/order.js';
import { priceCart } from '../src/lib/pricing.js';
import { sizeLine } from '../src/lib/frames.js';
import { DEFAULT_SETTINGS } from '../src/data/defaults.js';
import { makeEnv } from './support/gas-sandbox.mjs';

const customer = { name: 'Salma Bennani', phone: '+212 6 12 34 56 78', city: 'Rabat', address: 'Agdal, rue 12', note: '' };
const photo = (size, over = {}) => ({ type: 'design', size, qty: 1, fit: 'cover', orient: 'portrait', fileName: 'IMG_1.jpg', width: 3024, height: 4032, ...over });

/** A sheet row by header name. */
const cellOf = (env, row, name) => row[env.sheets.Orders.rows[0].indexOf(name)];

function place(env, items, token = 'p') {
  const res = env.post({ action: 'order', token, lang: 'fr', customer, items, files: items.length, after: true });
  assert.equal(res.ok, true, res.error);
  uploadsFor(items.map((it, i) => ({ ...it, fileId: it.fileId ?? `f${i}` }))).forEach((u) => {
    const up = env.post({ action: 'upload', id: res.id, key: res.uploadKey, name: u.name, data: Buffer.from(`picture ${u.item}`).toString('base64'), mime: u.mime || 'image/jpeg' });
    assert.equal(up.ok, true, up.error);
  });
  return res;
}

test('HEIC files: recognised by type or name; an iPhone is asked for JPEG', () => {
  assert.ok(isHeic({ type: 'image/heic', name: 'a' }) && isHeic({ type: '', name: 'IMG_1.HEIC' }) && isHeic({ type: 'image/heif' }));
  assert.ok(!isHeic({ type: 'image/jpeg', name: 'heic.jpg' }) && !isHeic(null));
  assert.ok(!acceptFor('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)').includes('heic'));
  assert.ok(!acceptFor('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5).includes('heic'), 'an iPad says it is a Mac');
  assert.ok(acceptFor('Mozilla/5.0 (Linux; Android 15)').includes('image/heic'));
});

test('HEIC size: the largest picture of the file, turned as the file says', () => {
  const file = (rot) => {
    const b = Buffer.alloc(600, 1);
    const box = (at, w, h) => { b.write('ispe', at); b.writeUInt32BE(0, at + 4); b.writeUInt32BE(w, at + 8); b.writeUInt32BE(h, at + 12); };
    box(100, 512, 512);
    box(200, 4032, 3024);
    if (rot !== undefined) { b.write('irot', 300); b[304] = rot; }
    return new Uint8Array(b);
  };
  assert.deepEqual(heicSize(file()), { width: 4032, height: 3024 });
  assert.deepEqual(heicSize(file(2)), { width: 4032, height: 3024 });
  assert.deepEqual(heicSize(file(1)), { width: 3024, height: 4032 });
  assert.equal(heicSize(new Uint8Array(50)), null);
});

test('print quality: a soft warning when the photo is too small for the size', () => {
  const phone = { width: 3024, height: 4032, orient: 'portrait', fit: 'cover' };
  assert.equal(printQuality({ ...phone, size: 'a4' }), 'ok');
  assert.equal(printQuality({ ...phone, size: 'a3' }), 'ok');
  const whatsapp = { width: 1200, height: 1600, orient: 'portrait', fit: 'cover' };
  assert.equal(printQuality({ ...whatsapp, size: 'a4' }), 'ok');
  assert.equal(printQuality({ ...whatsapp, size: 'a3' }), 'low', 'fine in A4, soft in A3');
  assert.equal(printQuality({ width: 750, height: 1000, size: 'a4', orient: 'portrait', fit: 'cover' }), 'low');
  assert.equal(printQuality({ width: 600, height: 800, size: 'a4', orient: 'portrait', fit: 'cover' }), 'tiny');
  assert.equal(printQuality({ width: 1600, height: 1200, size: 'a4', orient: 'portrait', fit: 'cover' }), 'low', 'a wide photo hung upright loses its sides');
  assert.equal(printQuality({ size: 'a3' }), 'ok', 'unknown size: nothing is said');
});

test('cropped: how much of the photo the frame takes away', () => {
  assert.ok(cropped({ width: 3024, height: 4032, size: 'a4', orient: 'portrait' }) < 0.1, 'a phone photo loses a sliver');
  assert.ok(cropped({ width: 2160, height: 3840, size: 'a4', orient: 'portrait' }) > 0.15, 'a story loses a fifth');
  assert.ok(cropped({ width: 4032, height: 3024, size: 'a4', orient: 'portrait' }) > 0.4);
});

test('uploads: one file per photo, whatever its quantity; a HEIC kept as it is keeps its name', () => {
  const up = uploadsFor([
    { type: 'catalog', id: 'atlas', size: 'a4', qty: 1 },
    { ...photo('a3', { fileId: 'x1', qty: 3, fileName: 'Été à la mer.JPG' }) },
    { ...photo('a4', { fileId: 'x2', fileName: 'IMG_9001.HEIC', mime: 'image/heic' }) },
  ]);
  assert.equal(up.length, 2);
  assert.deepEqual(up.map((u) => [u.item, u.fileId, u.mime]), [[2, 'x1', undefined], [3, 'x2', 'image/heic']]);
  assert.match(up[0].name, /^02-design-A3-.*\.jpg$/);
  assert.match(up[1].name, /^03-design-A4-.*\.heic$/);
});

test('the finish is written on the line of every photo', () => {
  const C = { cm: 'cm', orient: { portrait: 'vertical' }, mat: 'marge blanche', edge: 'bord à bord' };
  assert.match(sizeLine(photo('a4'), {}, C), /vertical · bord à bord$/);
  assert.match(sizeLine(photo('a4', { mat: true }), {}, C), /vertical · marge blanche$/);
  assert.match(sizeLine({ ...photo('a4'), type: 'catalog' }, {}, C), /vertical$/, 'catalogue posters as before');
});

test('photos and catalogue posters climb the same price ladder', () => {
  const S = DEFAULT_SETTINGS;
  const one = priceCart([photo('a4')], S);
  assert.equal(one.total, S.a4_price_1 + S.delivery_fee);
  const three = priceCart([photo('a4'), photo('a3'), { type: 'catalog', id: 'atlas', size: 'a4', qty: 1 }], S);
  assert.equal(three.total, 2 * S.a4_price_3plus + S.a3_price_3plus, 'free delivery from 3');
  const five = priceCart([photo('a4', { qty: 3 }), photo('a3', { qty: 2 })], S);
  const sub = 3 * S.a4_price_3plus + 2 * S.a3_price_3plus;
  assert.equal(five.subtotal, sub);
  assert.equal(five.total, sub - Math.round((sub * S.discount_percent) / 100));
});

test('order of 20 photos: every one in the sheet with its size, finish, quantity and link', () => {
  const env = makeEnv();
  env.ctx.setupAdmin(); // the sheet as it is live, with its "Items data" column
  const items = Array.from({ length: 20 }, (_, i) => photo(i % 3 ? 'a4' : 'a3', { qty: 1 + (i % 2), orient: i % 4 ? 'portrait' : 'landscape', fileName: `IMG_${i}.jpg`, ...(i % 5 ? {} : { mat: true }) }));
  const res = place(env, items);
  env.post({ action: 'after', id: res.id });
  assert.equal(env.post({ action: 'files', id: res.id, key: 'wrong' }).error, 'bad-key');
  const out = env.post({ action: 'files', id: res.id, key: res.uploadKey });
  assert.deepEqual(out, { ok: true }, 'no link and no name go back to the page');
  const row = env.sheets.Orders.rows[1];
  const lines = String(cellOf(env, row, 'Design files')).split('\n');
  assert.equal(lines.length, 21, 'the folder, then one line per photo');
  assert.match(lines[0], /^https:\/\/\S+$/);
  assert.match(lines[1], /^1 · A3 · .*cm · horizontal · white margin · × 1 · https:\/\/drive\.google\.com\/file\/d\/[^/]+\/view$/);
  assert.match(lines[2], /^2 · A4 · .*cm · vertical · edge to edge · × 2 · https:\/\/drive\.google\.com\/file\/d\/[^/]+\/view$/);
  assert.equal(new Set(lines.slice(1).map((l) => l.split(' · ').pop())).size, 20, 'a different file each');
  assert.equal(env.sheets.Orders.links.length, 21, 'and each one can be clicked');
  env.sheets.Orders.links.forEach((l) => assert.equal(l.at, l.url));
  assert.equal(cellOf(env, row, 'Total (DH)') ?? res.total, res.total);
  assert.equal([...env.props.keys()].filter((k) => k.startsWith('links:')).length, 0, 'nothing left to do');
});

test('a page closed after its photos: the links are written later, by themselves', () => {
  const env = makeEnv();
  const res = place(env, [photo('a4'), photo('a3', { mat: true })]);
  env.post({ action: 'after', id: res.id });
  assert.ok(env.props.has(`links:${res.id}`));
  env.ctx.finishPending_();
  assert.ok(!String(cellOf(env, env.sheets.Orders.rows[1], 'Design files')).includes('\n'), 'the page still has ten minutes');
  env.props.set(`links:${res.id}`, '1');
  env.ctx.finishPending_();
  assert.equal(String(cellOf(env, env.sheets.Orders.rows[1], 'Design files')).split('\n').length, 3);
  assert.ok(!env.props.has(`links:${res.id}`));
});

test('an order without photos is not touched', () => {
  const env = makeEnv();
  const res = env.post({ action: 'order', token: 'c', lang: 'fr', customer, items: [{ type: 'catalog', id: 'atlas', size: 'a4', qty: 1 }], after: true });
  env.post({ action: 'after', id: res.id });
  assert.equal([...env.props.keys()].filter((k) => k.startsWith('links:')).length, 0);
});

test('HEIC upload: saved as it is', () => {
  const env = makeEnv();
  place(env, [photo('a4', { fileName: 'IMG_9001.HEIC', mime: 'image/heic' })]);
  const file = env.folders.flatMap((f) => f.files).find((f) => /design/.test(f.name));
  assert.match(file.name, /\.heic$/);
  assert.equal(file.mime, 'image/heic');
});

test('admin: all the photos of an order in one call, then their small pictures; never for others', () => {
  const CLIENT = '1234-abc.apps.googleusercontent.com';
  const claims = (email) => ({ aud: CLIENT, iss: 'https://accounts.google.com', email, email_verified: 'true', exp: String(Math.floor(Date.now() / 1000) + 3000) });
  const env = makeEnv(DEFAULT_SETTINGS, { props: { GOOGLE_CLIENT_ID: CLIENT }, idTokens: { 'own.e.r': claims('owner@example.com'), 'gho.s.t': claims('nobody@example.com') } });
  env.ctx.setupAdmin();
  const res = place(env, [photo('a4'), { type: 'catalog', id: 'atlas', size: 'a4', qty: 1 }, photo('a3', { mat: true })]);
  env.post({ action: 'after', id: res.id });
  env.post({ action: 'files', id: res.id, key: res.uploadKey });
  const ask = (idToken, extra = {}) => env.post({ action: 'admin', op: 'orderPhotos', idToken, id: res.id, ...extra });

  const { lines } = ask('own.e.r');
  assert.deepEqual(lines.map((l) => [l.index, l.files.length]), [[0, 1], [2, 1]], 'the photos of each line, and nothing for the poster');
  assert.match(lines[1].files[0].name, /_A3_.*white-margin\.jpg$/, 'the names they are downloaded under');
  const same = env.post({ action: 'admin', op: 'itemFiles', idToken: 'own.e.r', id: res.id, index: 2 }).files;
  assert.deepEqual(lines[1].files, same.map(({ id, name, size }) => ({ id, name, size })), 'the same answer as one line at a time');

  const { thumbs } = ask('own.e.r', { thumbs: true });
  assert.deepEqual(Object.keys(thumbs).sort(), lines.map((l) => l.files[0].id).sort());
  Object.values(thumbs).forEach((t) => assert.match(t, /^data:image\/png;base64,[A-Za-z0-9+/=]+$/));

  assert.equal(ask('gho.s.t').ok, false);
  assert.equal(ask('nope').ok, false);
  assert.ok(!env.shared.some((id) => Object.keys(thumbs).includes(id)), 'no customer photo is made public');

  // The order list still gives the folder alone, though the cell now holds more.
  const o = env.post({ action: 'admin', op: 'orders', idToken: 'own.e.r' }).orders.find((x) => x.id === res.id);
  assert.match(o.files, /^https:\/\/\S+$/);
});
