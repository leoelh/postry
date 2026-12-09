// "Fit the frame" (default) or "White margin": the customer's choice travels
// from the product window to the cart, the order, the sheet and the print files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS } from '../src/data/defaults.js';
import { makeEnv } from './support/gas-sandbox.mjs';
import { sizeLine } from '../src/lib/frames.js';
import { buildOrder, whatsappText } from '../src/lib/order.js';
import { catalogKey } from '../src/lib/cart.js';

const C = { cm: 'cm', orient: { portrait: 'vertical', landscape: 'horizontal' }, mat: 'white margin' };
const customer = { name: 'Salma Bennani', phone: '0612345678', city: 'Rabat', address: 'Agdal', note: '' };

test('labels: only a white margin is mentioned (fitting the frame is the default)', () => {
  assert.equal(sizeLine({ size: 'a3', orient: 'portrait' }, {}, C), 'A3 · ⁦30 × 40⁩ cm · vertical');
  assert.equal(sizeLine({ size: 'a3', orient: 'portrait', mat: true }, {}, C), 'A3 · ⁦30 × 40⁩ cm · vertical · white margin');
  assert.equal(sizeLine({ size: 'a4', mat: true }, {}, { ...C, mat: 'marge blanche' }), 'A4 · ⁦23 × 30⁩ cm · vertical · marge blanche');
});

test('cart: the same poster with and without a margin are two lines', () => {
  assert.equal(catalogKey('atlas', 'a3'), 'c:atlas:a3');
  assert.equal(catalogKey('atlas', 'a3', true), 'c:atlas:a3:m');
  assert.notEqual(catalogKey('atlas', 'a3', false), catalogKey('atlas', 'a3', true));
});

test('order body: mat only when chosen', () => {
  const items = [
    { type: 'catalog', id: 'atlas', size: 'a3', qty: 1, name: { en: 'Atlas Dusk' } },
    { type: 'catalog', id: 'majorelle', size: 'a4', qty: 1, name: { en: 'Majorelle' }, mat: true },
  ];
  const o = buildOrder({ items, customer, settings: DEFAULT_SETTINGS, lang: 'fr', token: 't' });
  assert.equal('mat' in o.items[0], false);
  assert.equal(o.items[1].mat, true);
  const wa = whatsappText({ items, customer, settings: DEFAULT_SETTINGS, lang: 'fr', strings: { ...C, mat: 'marge blanche', design: 'Design', waIntro: '', discount: '', delivery: '', free: '', total: '' } });
  assert.match(wa, /Majorelle, A4 .* cm, vertical, marge blanche = /);
  assert.doesNotMatch(wa.split('\n').find((l) => l.includes('Atlas')), /marge/);
});

test('sheet, admin and print files say "white margin"; anything but true is the default', () => {
  const CLIENT = '1234-abc.apps.googleusercontent.com';
  const claims = { aud: CLIENT, iss: 'https://accounts.google.com', email: 'owner@example.com', email_verified: 'true', exp: String(Math.floor(Date.now() / 1000) + 3000) };
  const env = makeEnv(DEFAULT_SETTINGS, { props: { GOOGLE_CLIENT_ID: CLIENT }, idTokens: { 'own.e.r': claims } });
  env.ctx.setupAdmin();
  env.sheets.Products.rows[1][6] = env.makeFile('majorelle.jpg', 'MAJORELLE').getUrl(); // the poster's file in Drive
  const res = env.post({ action: 'order', token: 'm1', lang: 'fr', customer, items: [
    { type: 'catalog', id: 'majorelle', size: 'a3', qty: 1, mat: true },
    { type: 'catalog', id: 'atlas', size: 'a4', qty: 1, mat: 'yes' },
  ] });
  assert.equal(res.ok, true);
  const row = env.sheets.Orders.rows[1];
  assert.match(row[6], /1 × Majorelle · A3 · 30 × 40 cm · vertical · white margin = \d+ MAD/);
  assert.match(row[6], /1 × Atlas Dusk · A4 · 23 × 30 cm · vertical = /);
  const order = env.post({ action: 'admin', op: 'orders', idToken: 'own.e.r' }).orders[0];
  assert.equal(order.lines[0].mat, true);
  assert.equal(order.lines[1].mat, false);
  const files = env.post({ action: 'admin', op: 'itemFiles', idToken: 'own.e.r', id: res.id, index: 0 });
  assert.match(files.files[0].name, new RegExp(`^${res.id}_A3_Majorelle_white-margin\\.jpg$`));
});
