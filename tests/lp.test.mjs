import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { eligible, searchable, postersFor, favourites, readParams, bundle, toFree, COUNTS, packSizes, packPrice, nextCount, fillFrom, resizePack, photoPlaces, searchPosters, offerPrice } from '../src/lib/lp.js';
import { readyPacks, packThemes } from '../src/lib/ready-packs.js';
import { GROUPS, GIFT_TABS, THEMES, PACKS, PAGE_PACKS, FAN, FAN_ALIAS } from '../src/data/lp-posters.js';
import { nextSource, sourceLabel } from '../src/lib/source.js';
import { withQuery } from '../src/lib/keep-query.js';
import { lpName, track } from '../src/lib/track.js';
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
  const used = new Set([...GIFT_TABS, ...THEMES, ...FAN, ...Object.values(PACKS).map((p) => p.group).filter(Boolean)]);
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

test('packs: each one is possible, named in every language, and own photos stay within the limit', () => {
  const names = [json('../src/i18n/lp.fr.json'), json('../src/i18n/lp.ary.json'), json('../src/i18n/lp.en.json')].map((d) => d.common.pk);
  for (const [k, p] of Object.entries(PACKS)) {
    assert.ok(COUNTS.includes(p.n), k);
    assert.ok(p.own <= S.max_uploads && (p.own === p.n || GROUPS[p.group]), k);
    if (p.mode === 'mix') assert.equal(packSizes(p.n, 'mix')[0], 'a3', k);
    names.forEach((n) => assert.ok(n.packs[k], k));
  }
  for (const k of Object.values(PAGE_PACKS).flat()) assert.ok(PACKS[k], k);
  for (const k of THEMES) names.forEach((n) => assert.ok(n.themes[k], k));
});

test('store packs: filled from the catalog, and left out when a group runs thin', () => {
  const sample = GROUPS.football.first.map((en, i) => P(`f${i}`, en, 'Sport'));
  const [a, b] = readyPacks(['football', 'family'], sample);
  assert.deepEqual([a.k, a.n, a.pool[0].id, b.k, b.pool.length], ['football', 3, 'f0', 'family', 0]);
  assert.deepEqual(readyPacks(['football', 'family'], sample.slice(0, 2)).map((x) => x.k), ['family']);
  assert.deepEqual(packThemes(sample).map((x) => x.k), ['football']);
});

test('store packs: English has the same texts as French', () => {
  const [fr, en] = ['fr', 'en'].map((l) => json(`../src/i18n/lp.${l}.json`).common);
  const keys = (o, at = '') => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? keys(v, `${at}${k}.`) : [at + k])).sort();
  for (const k of ['pk', 'pick']) assert.deepEqual(keys(en[k]), keys(fr[k]), k);
  for (const l of ['fr', 'en', 'ary']) assert.deepEqual(Object.keys(json(`../src/i18n/${l}.json`).packs), Object.keys(json('../src/i18n/en.json').packs), l);
});

test('pack sizes and prices come from Settings', () => {
  assert.deepEqual(packSizes(3, 'mix'), ['a3', 'a4', 'a4']);
  assert.deepEqual(packSizes(4, 'mix'), ['a4', 'a4', 'a4', 'a4']); // a mix only tiles in threes
  assert.deepEqual(packSizes(2, 'a3'), ['a3', 'a3']);
  const p = packPrice(packSizes(6, 'a4'), S); // 594 − 10 %
  assert.deepEqual([p.goods, p.each, p.free, p.discount], [535, 89, true, 59]);
  const one = packPrice(['a4'], S);
  assert.deepEqual([one.goods, one.total, one.delivery, one.free], [139, 174, 35, false]);
  assert.equal(nextCount(5), 6);
  assert.equal(nextCount(12), 9);
});

test('packs: what the customer chose survives a change of size or theme', () => {
  const u = { u: { name: 'me.jpg' } }, mine = { p: 'x' }, auto = { p: 'a', auto: true };
  assert.deepEqual(fillFrom([null, mine, null], ['a', 'x', 'b']), [auto, mine, { p: 'b', auto: true }]);
  assert.deepEqual(fillFrom([null, null], ['a']), [auto, null]); // never the same poster twice
  assert.deepEqual(resizePack([auto, null, u, mine], 2), [u, mine]);
  assert.deepEqual(resizePack([u], 3, ['a']), [u, auto, null]);
  // Photos: empty frames first, then what the page filled in, never a customer's own choice.
  assert.deepEqual(photoPlaces([auto, mine, null, u], 1), [2]);
  assert.deepEqual(photoPlaces([auto, mine, null, u], 5), [0, 2]);
});

test('search: any language, accents and order ignored, categories by their everyday names', () => {
  const list = [
    { id: '1', name: { en: 'Messi – Argentina 10', fr: 'Messi', ar: 'ميسي' }, category: 'Sport' },
    { id: '2', name: { en: 'Coffee Cat', fr: 'Chat café', ar: 'قطة القهوة' }, category: 'Art' },
    P('3', 'BMW M4', 'Voitures'), P('4', 'Twin', 'Art'), P('4', 'Twin II', 'Art'),
  ];
  const ids = (q, c) => searchPosters(list, q, c).map((p) => p.id);
  assert.deepEqual(ids('argentina messi'), ['1']);
  assert.deepEqual(ids('ميسي'), ['1']);
  assert.deepEqual(ids('cafe'), ['2']);
  assert.deepEqual(ids('foot'), ['1']);
  assert.deepEqual(ids('voitures'), ['3']);
  assert.deepEqual(ids('', 'Art'), ['2', '4', '4']);
  assert.deepEqual(ids('zzz'), []);
  assert.deepEqual(searchable(list).map((p) => p.id), ['1', '2', '3']);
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
    for (const [, name] of v.matchAll(/\{(\w+)\}/g)) assert.match(name, /^(a4_from|a3_from|a4_one|a3_one|advance|fee|iris2|free|n3|cm_a4|cm_a3|wa|name|size|n|total|price|pct|q|max|iris1|iris_extra|pack3|single|save)$/, k);
  }
});

test('couple and iris: the same texts in English, French and Darija, no typed prices, no deadline promise, no city', () => {
  const flat = (o, at = '') => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? flat(v, `${at}${k}.`) : [[at + k, v]]));
  const [en, fr, ary] = ['en', 'fr', 'ary'].map((l) => { const { common, couple, iris } = json(`../src/i18n/lp.${l}.json`); return { common, couple, iris }; });
  const keys = (o) => flat(o).map(([k]) => k).filter((k) => !/\.(one|two|few|many|other)$/.test(k)).sort();
  assert.deepEqual(keys(en), keys(fr));
  assert.deepEqual(keys(ary), keys(fr));
  for (const [k, v] of flat(en)) {
    const bare = v.replace(/\{\w+\}/g, '');
    assert.doesNotMatch(bare, /\d+\s*(MAD|DH|%)/i, k);
    assert.doesNotMatch(bare, /tomorrow|same day|today|24\s*h|marrak/i, k);
  }
});

test('gift cards: prices and delivery come from Settings', () => {
  assert.deepEqual(offerPrice('poster:a4', S), { goods: S.a4_price_1, delivery: S.delivery_fee, free: false });
  assert.equal(offerPrice('iris:2', S).goods, S.iris_price_2);
  assert.equal(offerPrice('iris:2', { ...S, iris_free_delivery: 'TRUE' }).free, true);
  assert.equal(offerPrice('iris:2', { ...S, iris_free_delivery: 'FALSE' }).delivery, S.delivery_fee);
  assert.equal(offerPrice('pack:3:mix', S).goods, packPrice(packSizes(3, 'mix'), S).goods);
  assert.equal(offerPrice('iris:2', { ...S, iris_price_2: 300 }).goods, 300);
});

test('language switch: the query string is kept exactly as it is', () => {
  const ad = '?utm_source=ig&utm_campaign=St%20Valentin%2F1&fbclid=AbC-1_2';
  assert.equal(withQuery('/lp/couple/', ad), `/lp/couple/${ad}`);
  assert.equal(withQuery('/lp/couple/', ''), '/lp/couple/');
  assert.equal(withQuery('/lp/iris/?f=duo#creer', ad), `/lp/iris/?f=duo&${ad.slice(1)}#creer`);
  assert.equal(withQuery('/lp/iris/?f=duo', '?f=family&v=b'), '/lp/iris/?f=duo&v=b');
});

test('events carry the language, and the page name on the couple and iris pages', () => {
  assert.equal(lpName({ lp: 'couple' }), 'lp_couple');
  assert.equal(lpName({ lp: 'iris', v: 'b' }), 'lp_iris');
  assert.equal(lpName({ lp: 'fan', v: 'a', c: 'football' }), 'lp-fan-football');
  const sent = [];
  const page = (lang, lp) => Object.assign(globalThis, { window: { fbq: (...a) => sent.push(a[2]) }, document: { documentElement: { lang } }, postryLp: lp });
  try {
    page('ar', { lp: 'couple' });
    track('AddToCart', { value: 139 });
    page('fr', { lp: 'fan' });
    track('AddToCart', { value: 99 });
    assert.deepEqual(sent, [{ currency: 'MAD', lang: 'ar', content_name: 'lp_couple', value: 139 }, { currency: 'MAD', lang: 'fr', value: 99 }]);
  } finally { for (const k of ['window', 'document', 'postryLp']) delete globalThis[k]; }
});
