import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizePhone, uploadsFor, buildOrder, whatsappText } from '../src/lib/order.js';
import { DEFAULT_SETTINGS as S } from '../src/data/defaults.js';

test('Moroccan phone numbers', () => {
  assert.equal(normalizePhone('06 12 34 56 78'), '0612345678');
  assert.equal(normalizePhone('+212 6 12-34-56-78'), '0612345678');
  assert.equal(normalizePhone('212712345678'), '0712345678');
  assert.equal(normalizePhone('0522.12.34.56'), '0522123456');
  assert.equal(normalizePhone('٠٦١٢٣٤٥٦٧٨'), '0612345678'); // Arabic-Indic digits
  assert.equal(normalizePhone('0812345678'), null); // 8 is not a valid prefix
  assert.equal(normalizePhone('061234567'), null); // too short
  assert.equal(normalizePhone('+33612345678'), null);
});

const cart = [
  { key: 'c:atlas:a3', type: 'catalog', id: 'atlas', size: 'a3', qty: 1, name: { fr: "Crépuscule de l'Atlas", en: 'Atlas Dusk' } },
  { key: 'd:x1', type: 'design', fileId: 'x1', size: 'a4', qty: 2, fit: 'cover', orient: 'landscape', fileName: 'Vacances été.JPG', width: 4000, height: 3000 },
  { key: 'i:y', type: 'iris', eyes: 2, qty: 1, format: 'duo', bg: 'black', layout: 'merge', names: 'Sara & Youssef', date: '2026',
    files: [{ fileId: 'e1', label: 'Vous', w: 3000, h: 4000, crop: { x: 0.5, y: 0.5, z: 1.6 } }, { fileId: 'e2', label: 'Votre partenaire', w: 3000, h: 4000, crop: { x: 0.4, y: 0.5, z: 2 } }] },
];

test('uploads are named for the retoucher, in cart order', () => {
  assert.deepEqual(uploadsFor(cart).map((u) => u.name), [
    '02-design-A4-Vacances-ete.jpg',
    '03-iris-1-Vous.jpg',
    '03-iris-2-Votre-partenaire.jpg',
  ]);
});

test('order body: totals, cleaned fields, iris details', () => {
  const o = buildOrder({
    items: cart, settings: S, lang: 'fr', token: 't1', source: { label: 'direct' },
    customer: { name: '  Salma   B. ', phone: '+212 612345678', city: 'Rabat', address: 'Agdal', note: '' },
  });
  // 3 posters (1 A3 + 2 A4) -> 149 + 2*99 = 347; iris duo 269; free delivery.
  assert.equal(o.clientTotal, 347 + 269);
  assert.equal(o.customer.name, 'Salma B.');
  assert.equal(o.customer.phone, '0612345678');
  assert.equal(o.files, 3);
  assert.equal(o.items[2].eyesDetail[1].crop.z, 2);
  assert.equal(o.items[0].name, 'Atlas Dusk'); // poster names are always English
});

test('WhatsApp fallback lists items, total and customer', () => {
  const txt = whatsappText({
    items: cart, settings: S, lang: 'fr',
    strings: { waIntro: 'Bonjour', design: 'Votre design', cm: 'cm', orient: { portrait: 'vertical', landscape: 'horizontal' }, irisNames: { duo: 'Iris Duo' }, discount: 'Remise', delivery: 'Livraison', free: 'Offerte', total: 'Total', waImages: 'Images à envoyer' },
    customer: { name: 'Salma', phone: '0612345678', city: 'Rabat', address: 'Agdal', note: '' },
  });
  // ⁦…⁩ (invisible) keep the numbers in order inside Arabic text.
  assert.match(txt, /1 × Atlas Dusk, A3 ⁦30 × 40⁩ cm, vertical = 149 MAD/);
  assert.match(txt, /2 × Votre design, A4 ⁦30 × 23⁩ cm, horizontal = 198 MAD/);
  assert.match(txt, /Total: 616 MAD/);
  assert.match(txt, /Images à envoyer/);
});

import { frameCm, toOrient, sizeLine } from '../src/lib/frames.js';

test('frame sizes come from Settings and swap for a horizontal frame', () => {
  assert.equal(frameCm('a4', 'portrait', {}), '23 × 30');
  assert.equal(frameCm('a4', 'landscape', {}), '30 × 23');
  assert.equal(frameCm('a3', 'landscape', { a3_frame_cm: '30 × 40' }), '40 × 30');
  // Written either way round, or with an "x", still reads short side first.
  assert.equal(frameCm('a3', 'portrait', { a3_frame_cm: '42x31' }), '31 × 42');
  assert.equal(frameCm('a4', 'portrait', { a4_frame_cm: '21,5 × 29,7' }), '21,5 × 29,7');
  assert.equal(sizeLine({ size: 'a4', orient: 'landscape' }, {}, { cm: 'cm', orient: { landscape: 'horizontal' } }), 'A4 · ⁦30 × 23⁩ cm · horizontal');
});

test('the Products Orientation column: Horizontal in any language, else Vertical', () => {
  ['Horizontal', 'horizontale', 'Paysage', 'landscape', 'أفقي'].forEach((v) => assert.equal(toOrient(v), 'landscape', v));
  ['Vertical', '', undefined, 'Portrait', 'عمودي'].forEach((v) => assert.equal(toOrient(v), 'portrait', String(v)));
});
