import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { eligible, postersFor, favourites, readParams, nextSwap, bundle, toFree } from '../src/lib/lp.js';
import { GROUPS, GIFT_TABS, GIFT_SETS, FAN, FAN_ALIAS } from '../src/data/lp-posters.js';
import { nextSource, sourceLabel } from '../src/lib/source.js';
import { DEFAULT_SETTINGS as S } from '../src/data/defaults.js';

const json = (f) => JSON.parse(fs.readFileSync(new URL(f, import.meta.url), 'utf8'));
const P = (id, en, category, more = {}) => ({ id, name: { en }, category, ...more });

test('collections: hand-picked first, then the rule, never an avoided or ambiguous poster', () => {
  const list = [
    P('1', 'Some Player', 'Sport'), P('2', 'Messi – Argentina 10', 'Sport'), P('3', 'Once – Max Verstappen', 'Sport'),
    P('4', 'F*ck Them All', 'Motivation'), P('5', 'Stay Hard', 'Motivation'),
    P('6', 'Twin A', 'Motivation'), P('6', 'Twin B', 'Girls'),
  ];
  assert.deepEqual(postersFor('football', list).map((p) => p.id), ['2', '1']);
  assert.deepEqual(postersFor('f1', list).map((p) => p.id), ['3']);
  assert.deepEqual(postersFor('motivation', list).map((p) => p.id), ['5']);
  assert.deepEqual(eligible(list).map((p) => p.id), ['1', '2', '3', '5']);
  assert.deepEqual(postersFor('nope', list), []);
  assert.deepEqual(favourites([P('1', 'A', 'Art', { featured: true }), P('2', 'B', 'Art')]).map((p) => p.id), ['1']);
});

test('every group used by a page exists, and fills from its own list', () => {
  const used = new Set([...GIFT_TABS, ...GIFT_SETS, ...FAN]);
  for (const k of [...used, ...Object.values(FAN_ALIAS)]) assert.ok(GROUPS[k], k);
  for (const k of used) {
    const g = GROUPS[k];
    // A fixed sample, never the live catalog: the owner may switch any poster off in the sheet.
    const sample = g.first.map((en, i) => P(`${k}-${i}`, en, g.cats[0]));
    assert.deepEqual(postersFor(k, [...sample].reverse()).map((p) => p.name.en), g.first, k);
    assert.deepEqual(postersFor(k, sample.slice(1)).map((p) => p.name.en), g.first.slice(1), `${k}: one switched off`);
    assert.deepEqual(postersFor(k, []), [], k);
  }
});

// Information only: it cannot fail, so switching posters off never blocks a deploy.
// The pages hide a thin tab or set, and a thin ?c= shows the favourites instead.
test('live catalog: thin groups are only reported', (t) => {
  try {
    const { products } = json('../src/data/catalog.json');
    for (const k of new Set([...GIFT_TABS, ...FAN])) {
      const n = postersFor(k, products).length;
      if (n < 4) t.diagnostic(`warning: "${k}" has only ${n} active posters`);
    }
  } catch (err) { t.diagnostic(`warning: live catalog not readable (${err.message})`); }
});

test('?v= and ?c=', () => {
  assert.deepEqual(readParams('?c=football&v=b'), { v: 'b', c: 'football' });
  assert.deepEqual(readParams('?c=Foot&v=B'), { v: 'b', c: 'football' });
  assert.deepEqual(readParams('?c=<script>&v=z'), { v: 'a', c: 'fav' });
  assert.deepEqual(readParams(''), { v: 'a', c: 'fav' });
});

test('swap: never a poster already on the wall, and goes round', () => {
  const pool = ['a', 'b', 'c', 'd', 'e'];
  assert.equal(nextSwap(pool, ['a', 'b', 'c'], 'a'), 'd');
  assert.equal(nextSwap(pool, ['d', 'b', 'c'], 'd'), 'e');
  assert.equal(nextSwap(pool, ['e', 'b', 'c'], 'e'), 'a');
  assert.equal(nextSwap(['a', 'b', 'c'], ['a', 'b', 'c'], 'a'), 'a');
});

test('set totals come from Settings', () => {
  assert.deepEqual(bundle(1, 'a4', S), { n: 1, unit: 139, total: 174, discount: 0, delivery: 35, free: false });
  assert.deepEqual(bundle(3, 'a4', S), { n: 3, unit: 99, total: 297, discount: 0, delivery: 0, free: true });
  assert.equal(bundle(5, 'a4', S).total, 445); // 495 − 10 % (49.5, rounded to 50)
  assert.equal(bundle(3, 'a3', { ...S, a3_price_3plus: 120 }).total, 360);
});

test('posters missing for free delivery', () => {
  const c = (qty) => [{ type: 'catalog', size: 'a4', qty }];
  assert.equal(toFree(c(1), S), 2);
  assert.equal(toFree(c(3), S), 0);
  assert.equal(toFree(c(1), { ...S, free_delivery_from: 4 }), 3);
  assert.equal(toFree([{ type: 'iris', eyes: 2, qty: 1 }], S), 0);
});

test('source: lp, v and c are recorded, the first touch is kept', () => {
  const now = 1e12;
  const first = nextSource(null, { search: '?utm_source=facebook&utm_campaign=fan-football', landing: '/lp/fan/', lp: { lp: 'fan', v: 'a', c: 'football' }, now });
  assert.equal(sourceLabel(first), 'facebook / fan-football | lp=fan | v=a | c=football');
  // Back later without tags: the first touch stays, the landing page is the new one.
  const again = nextSource(first, { landing: '/lp/gift/', lp: { lp: 'gift', v: 'b' }, now: now + 1000 });
  assert.equal(sourceLabel(again), 'facebook / fan-football | lp=gift | v=b');
  assert.equal(again.landing, '/lp/fan/');
  assert.equal(again.at, now);
  // A store page without tags changes nothing; a new ad replaces everything.
  assert.equal(nextSource(first, { landing: '/', now: now + 1000 }), null);
  assert.equal(sourceLabel(nextSource(first, { search: '?utm_source=tiktok', now: now + 1000 })), 'tiktok');
  assert.equal(sourceLabel({ ref: 'instagram.com' }), 'instagram.com');
});

test('source: a long campaign never pushes lp and v out of the 120 characters the sheet keeps', () => {
  const l = sourceLabel({ utm_source: 'facebook', utm_medium: 'cpc', utm_campaign: 'x'.repeat(120), lp: 'fan', v: 'b', c: 'motivation' });
  assert.equal(l.length, 120);
  assert.ok(l.endsWith(' | lp=fan | v=b | c=motivation'));
});

test('texts: same keys in French and Darija, no typed prices, no deadline promise, no city', () => {
  const fr = json('../src/i18n/lp.fr.json'), ary = json('../src/i18n/lp.ary.json');
  const flat = (o, at = '') => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? flat(v, `${at}${k}.`) : [[at + k, v]]));
  const keys = (o) => flat(o).map(([k]) => k).filter((k) => !/\.(one|two|few|many|other)$/.test(k)).sort();
  assert.deepEqual(keys(fr), keys(ary));
  for (const [k, v] of [...flat(fr), ...flat(ary)]) {
    const bare = v.replace(/\{\w+\}/g, '');
    assert.doesNotMatch(bare, /\d+\s*(MAD|DH|درهم|%)/i, k);
    assert.doesNotMatch(bare, /\b\d{1,2}\s*(h\b|h\d|:\d)|demain|aujourd'hui|le jour même|24\s*h|غدا|غدّا|اليوم|نهار الثاني/i, k);
    assert.doesNotMatch(bare, /marrak|مراكش/i, k);
    for (const [, name] of v.matchAll(/\{(\w+)\}/g)) assert.match(name, /^(a4_from|a3_from|a4_one|a3_one|advance|fee|iris2|free|n3|cm_a4|cm_a3|wa|name|size|n|total)$/, k);
  }
});
