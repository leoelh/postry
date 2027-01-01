import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CONFIG } from '../src/config.js';
import { track } from '../src/lib/track.js';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const files = (dir) => fs.readdirSync(new URL(`../${dir}/`, import.meta.url), { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? files(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
const code = files('src').filter((f) => /\.(astro|js|ts)$/.test(f));

test('the Meta Pixel is on, and one file loads it, in the head every shop page shares', () => {
  assert.match(CONFIG.META_PIXEL_ID, /^\d{15,16}$/);
  const pixels = read('src/components/Pixels.astro');
  for (const part of ["fbq('init', meta)", "fbq('track', 'PageView')", 'connect.facebook.net/en_US/fbevents.js']) {
    assert.equal(pixels.split(part).length - 1, 1, part);
    assert.deepEqual(code.filter((f) => read(f).includes(part)), ['src/components/Pixels.astro'], part);
  }
  assert.deepEqual(code.filter((f) => read(f).includes('<Pixels')), ['src/layouts/Base.astro'], 'never in the admin');
  assert.equal(read('src/layouts/Base.astro').split('<Pixels').length - 1, 1);
});

test('Purchase: only on the thank-you page, in MAD, with the order id as eventID', () => {
  assert.deepEqual(code.filter((f) => /track\('Purchase'/.test(read(f)) && f !== 'src/lib/track.js'), ['src/views/Thanks.astro']);
  const thanks = read('src/views/Thanks.astro');
  assert.match(thanks, /if \(!sessionStorage\.getItem\(seen\)\) \{\s*track\('Purchase', \{ value: o\.total, num_items: o\.num \}, \{ eventID: o\.id \}\)/);
  const sent = [];
  const before = globalThis.window;
  globalThis.window = { fbq: (...a) => sent.push(a) };
  track('Purchase', { value: 297, num_items: 3 }, { eventID: 'PST-1' });
  globalThis.window = before;
  assert.deepEqual([sent[0][0], sent[0][1], sent[0][2].value, sent[0][2].currency, sent[0][3]], ['track', 'Purchase', 297, 'MAD', { eventID: 'PST-1' }]);
});
