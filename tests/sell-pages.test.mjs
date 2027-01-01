// The ad pages with one angle each: src/data/sell/*.json, src/views/lp/Sell.astro.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DELIVERY, mixOf, offerPrice, ordered, postersFor, under, valentine, valentineBy } from '../src/lib/lp.js';
import { GROUPS } from '../src/data/lp-posters.js';
import { lpName } from '../src/lib/track.js';
import { packOffer } from '../src/lib/tiers.js';
import { DEFAULT_SETTINGS as S } from '../src/data/defaults.js';

const at = (f) => new URL(f, import.meta.url);
const json = (f) => JSON.parse(fs.readFileSync(at(f), 'utf8'));
const NAMES = ['cadeau', 'chambre', 'maman', 'objectifs', 'pour-lui', 'saint-valentin'];
const files = fs.readdirSync(at('../src/data/sell/')).map((f) => f.replace('.json', '')).sort();
const pages = Object.fromEntries(files.map((f) => [f, json(`../src/data/sell/${f}.json`)]));
const shared = Object.fromEntries(['fr', 'en', 'ary'].map((l) => [l, json(`../src/i18n/lp.${l}.json`).sell]));
const keys = (o, at = '') => (o && typeof o === 'object' ? Object.entries(o).flatMap(([k, v]) => keys(v, `${at}.${k}`)) : [at]);
const texts = (o) => (typeof o === 'string' ? [o] : o && typeof o === 'object' ? Object.values(o).flatMap(texts) : []);

test('the pages, each with its own name in the statistics', () => {
  assert.deepEqual(files, NAMES);
  const names = files.map((lp) => lpName({ lp }));
  assert.equal(new Set(names).size, files.length);
  assert.equal(lpName({ lp: 'saint-valentin' }), 'lp_saint_valentin');
});

test('the same texts in French, English and Darija', () => {
  for (const [f, d] of Object.entries(pages)) {
    assert.deepEqual(keys(d.en), keys(d.fr), `${f} en`);
    assert.deepEqual(keys(d.ar), keys(d.fr), `${f} ar`);
    for (const l of ['fr', 'en', 'ar']) assert.equal(d[l].benefits.length, 3, `${f} ${l}`);
  }
  assert.deepEqual(keys(shared.en), keys(shared.fr));
  assert.deepEqual(keys(shared.ary), keys(shared.fr));
});

test('no price, no date and no percentage is typed: they come from Settings and the calendar', () => {
  const PLACES = ['a4_from', 'gift', 'iris1', 'iris2', 'iris3', 'iris4', 'iris_extra', 'under', 'by', 'day', 'min', 'max', 'free', 'off_from', 'off_pct', 'cm_a5', 'wa', 'size', 'price', 'name', 'page'];
  for (const [f, d] of [...Object.entries(pages), ...Object.entries(shared)]) {
    for (const s of texts(['fr', 'en', 'ar'].some((l) => d[l]) ? [d.fr, d.en, d.ar] : d)) {
      assert.doesNotMatch(s, /\d+\s*(MAD|DH|درهم|%)/i, `${f}: ${s}`);
      assert.doesNotMatch(s, /\d+\s*(février|february|فبراير|jours|days|أيام)/i, `${f}: ${s}`);
      for (const [, k] of s.matchAll(/\{(\w+)\}/g)) assert.ok(PLACES.includes(k), `${f}: {${k}}`);
    }
  }
});

test('honest words: no invented urgency, no city', () => {
  for (const [f, d] of [...Object.entries(pages), ...Object.entries(shared)]) for (const s of texts(d)) {
    assert.doesNotMatch(s, /24 ?h|stock|plus que|only \d|watching|regardent|marrakech|مراكش|dernière chance|last chance/i, `${f}: ${s}`);
  }
});

test('what a page sells exists', () => {
  const ids = new Set(json('../src/data/templates.json').map((t) => t.id));
  for (const [f, d] of Object.entries(pages)) {
    for (const g of [...(d.items ?? []).map((x) => x.posters), ...d.mix, ...(d.packs ?? []).map((x) => x.group), d.pack.group].filter(Boolean)) assert.ok(GROUPS[g], `${f}: ${g}`);
    for (const t of [...(d.items ?? []).map((x) => x.gift), d.hero.frames?.gift, d.hero.frames?.gift2].filter(Boolean)) assert.ok(ids.has(t), `${f}: ${t}`);
    for (const l of ['fr', 'en', 'ar']) for (const p of d.packs ?? []) assert.ok(d[l].packsT[p.k], `${f} ${l}: ${p.k}`);
  }
});

test('the rap posters of "for him" are rappers', () => {
  const P = (en, i) => ({ id: String(i), name: { en }, category: 'Musique' });
  const got = postersFor('rap', ['Abbey Road – The Beatles', 'Lana Del Rey', 'Inkonnu', 'Stormy – OMEGA', 'Another Rapper'].map(P)).map((p) => p.name.en);
  assert.deepEqual(got, ['Stormy – OMEGA', 'Inkonnu', 'Another Rapper']);
});

test('Valentine: the promise follows the calendar', () => {
  const on = (m, d, h = 12) => valentine(new Date(2027, m - 1, d, h), DELIVERY.max);
  const by = valentineBy(2027);
  assert.deepEqual([by.getMonth() + 1, by.getDate()], [2, 9]); // 14 February less the longest delivery
  assert.equal(on(1, 1), 'before');
  assert.equal(on(2, 1), 'before');
  assert.equal(on(2, 8, 23), 'before');
  assert.equal(on(2, 9, 0), 'late');
  assert.equal(on(2, 10), 'late');
  assert.equal(on(2, 14, 23), 'late');
  assert.equal(on(2, 15, 0), 'after');
  assert.equal(on(7, 1), 'after');
  assert.equal(on(12, 31), 'after');
  const d = pages['saint-valentin'];
  for (const l of ['fr', 'en', 'ar']) for (const k of ['until', 'delay']) assert.deepEqual(Object.keys(d[l][k]), ['before', 'late', 'after']);
  // The page writes this function into the HTML as it is: it must stand alone.
  assert.equal(new Function('d', 'm', `return (${valentine.toString()})(d, m)`)(new Date(2027, 1, 10), 5), 'late');
});

test('"less than" follows the price of three posters, and is always true', () => {
  assert.equal(under(297), 300);
  assert.equal(under(300), 350);
  for (let p = 1; p < 900; p += 1) assert.ok(under(p) > p);
  assert.ok(under(packOffer('a4', S).total) > packOffer('a4', S).total);
});

test('a photo gift has its own price on a card', () => {
  assert.equal(offerPrice('gift:make-it-yours:a4', { ...S, template_price_a4: 199 }).goods, 199);
});

test('every page sells the whole shop: nothing but the order changes', () => {
  const view = fs.readFileSync(at('../src/views/lp/Sell.astro'), 'utf8');
  for (const part of ['<LpPosters', '<LpBuilder', '<IrisBuilder', 'id="gifts"', 'data-own-photo']) assert.ok(view.includes(part), part);
  for (const [f, d] of Object.entries(pages)) {
    assert.ok(d.mix.includes('pink') && d.mix.includes('cars'), `${f}: posters for her and for him at the top of the list`);
    if (f !== 'objectifs') assert.ok(d.items.some((x) => x.iris), `${f}: Iris among the first products`);
  }
  const list = ['a', 'b', 'c', 'd'].map((id) => ({ id }));
  assert.deepEqual(ordered(list, ['c', 'zz', 'b']).map((p) => p.id), ['c', 'b', 'a', 'd']);
});

test('the top of the list takes turns between the groups, without what the page shows already', () => {
  const P = (id, en, category) => ({ id, name: { en }, category });
  const list = [P('1', 'Stay Hard', 'Motivation'), P('2', 'Hustle', 'Motivation'), P('3', 'Ciao Bella', 'Girls'), P('4', 'Lucky Me', 'Girls')];
  assert.deepEqual(mixOf(['motivation', 'pink'], list, 2), ['1', '3', '2', '4']);
  assert.deepEqual(mixOf(['motivation', 'pink'], list, 2, ['1']), ['2', '3', '4']);
});
