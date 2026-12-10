// The posters shown beside the home page's scroll story.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { storyPosters } from '../src/lib/home-story.js';

const p = (id, category, en, featured = false) => ({ id, category, name: { en }, featured });
const list = [
  p('a', 'Girls', 'Amore'), p('draft-309', 'Girls', 'Pink Leopard'),
  p('b', 'Voitures', 'Porsche', true), p('c', 'Voitures', 'Ferrari F1'), p('draft-285', 'Voitures', 'Ferrari SF-24'),
];

test('until a Girls poster is featured: the owner\'s pick, then the first one', () => {
  assert.equal(storyPosters(list).girls.id, 'draft-309');
  assert.equal(storyPosters(list.filter((x) => x.id !== 'draft-309')).girls.id, 'a');
});

test('a featured Girls poster takes over', () => {
  assert.equal(storyPosters([...list, p('z', 'Girls', 'Cherries', true)]).girls.id, 'z');
});

test('the Ferrari headline always shows a Ferrari, even when another car is featured', () => {
  assert.equal(storyPosters(list).cars.id, 'draft-285');
  assert.equal(storyPosters(list.filter((x) => x.id !== 'draft-285')).cars.id, 'c');
  assert.equal(storyPosters([]).cars, undefined);
});

test('the story has the same shape in the four dictionaries', () => {
  for (const l of ['en', 'fr', 'ar', 'ary']) {
    const { hero } = JSON.parse(fs.readFileSync(new URL(`../src/i18n/${l}.json`, import.meta.url), 'utf8'));
    assert.equal(hero.story.titles.length, 3, l);
    assert.equal(hero.story.labels.length, 4, l);
    for (const b of hero.story.blocks) assert.deepEqual(Object.keys(b), ['eyebrow', 'text', 'cta'], l);
    for (const x of [hero.text, ...hero.story.labels.slice(1)]) assert.match(x, /\{price\}/, l);
  }
});
