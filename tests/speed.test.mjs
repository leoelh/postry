// The fast store: which picture file is shown, when the live catalog is asked
// again, when a background video loads, and the owner's "Publish catalog".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { posterFiles, driveIdOf, googleUrl, stepFor } from '../src/lib/posters.js';
import { isFresh, readLive, validCatalog, LIVE_TTL } from '../src/lib/swr.js';
import { videoFits } from '../src/lib/video.js';
import { DEFAULT_SETTINGS } from '../src/data/defaults.js';
import { duplicateIds, duplicateWarning } from '../scripts/duplicates.mjs';
import { earlyScripts, importsIn } from '../scripts/early-scripts.mjs';
import { makeEnv } from './support/gas-sandbox.mjs';

const A = 'https://lh3.googleusercontent.com/d/AAA_1-x=w1600';
const B = 'https://lh3.googleusercontent.com/d/BBB=w1600';
const files = posterFiles({ 'AAA_1-x': 'atlas-1a2b3c4d' });

test('pictures: a prepared one comes from /p/, in the smallest size that fits', () => {
  assert.equal(files.url({ image: A }, 320), '/p/atlas-1a2b3c4d-320.webp');
  assert.equal(files.url(A), '/p/atlas-1a2b3c4d-640.webp', 'an image link works too');
  assert.equal(files.url(A, 900), '/p/atlas-1a2b3c4d-1080.webp');
  assert.equal(files.url(A, 4000), '/p/atlas-1a2b3c4d-1080.webp');
  assert.deepEqual([1, 320, 321, 640, 641, 5000].map(stepFor), [320, 320, 640, 640, 1080, 1080]);
  const s = files.sources({ image: A });
  assert.equal(s.avif, '/p/atlas-1a2b3c4d-320.avif 320w, /p/atlas-1a2b3c4d-640.avif 640w, /p/atlas-1a2b3c4d-1080.avif 1080w');
  assert.match(s.webp, /-320\.webp 320w/);
  assert.equal(s.fallback, '/p/atlas-1a2b3c4d-640.webp');
});

test('pictures: one that was not prepared comes from Google at 640 px, never 1600', () => {
  assert.equal(files.sources({ image: B }), null);
  for (const w of [320, 640, 1080, 2400]) assert.doesNotMatch(files.url({ image: B }, w), /=w(1080|1600|2400)/);
  assert.equal(files.url({ image: B }, 1080), 'https://lh3.googleusercontent.com/d/BBB=w640');
  assert.equal(googleUrl('https://lh3.googleusercontent.com/d/BBB'), 'https://lh3.googleusercontent.com/d/BBB=w640');
  assert.equal(posterFiles().url(A), 'https://lh3.googleusercontent.com/d/AAA_1-x=w640', 'no list at all');
});

test('pictures: other links, uploads and missing ones pass through', () => {
  assert.equal(files.url('/art/atlas.webp', 320), '/art/atlas.webp');
  assert.equal(files.url('data:image/jpeg;base64,xx'), 'data:image/jpeg;base64,xx');
  assert.equal(files.url(null), '');
  assert.equal(files.url({}), '');
  assert.equal(driveIdOf('https://example.com/d/AAA'), '');
  assert.equal(posterFiles({}).url('https://lh3.googleusercontent.com/d/constructor=w1600'), 'https://lh3.googleusercontent.com/d/constructor=w640');
});

test('pictures: a /p/ file that is gone is replaced by Google\'s copy', () => {
  assert.equal(files.rescue('https://postry.store/p/atlas-1a2b3c4d-320.avif?x=1'), 'https://lh3.googleusercontent.com/d/AAA_1-x=w640');
  assert.equal(files.rescue('/p/other-00000000-320.avif'), '');
  assert.equal(files.rescue('/art/atlas.webp'), '');
  assert.equal(files.rescue(undefined), '');
});

const DATA = { ok: true, settings: {}, products: [{ id: 'atlas' }] };
const saved = (at, data = DATA) => JSON.stringify({ at, data });

test('live catalog: a copy under 10 minutes old is used without asking the sheet', () => {
  const now = 1_800_000_000_000;
  assert.equal(LIVE_TTL, 600_000);
  assert.deepEqual(readLive(saved(now - 1000), now), { data: DATA, refresh: false });
  assert.equal(isFresh(now - LIVE_TTL + 1, now), true);
  assert.equal(isFresh(now - LIVE_TTL, now), false);
  assert.equal(isFresh(now + 5000, now), false, 'a clock set back does not freeze the catalog');
  assert.equal(isFresh(undefined, now), false);
});

test('live catalog: old, missing or damaged copies mean the built-in catalog, then the sheet', () => {
  const now = 1_800_000_000_000;
  const ask = { data: null, refresh: true };
  for (const text of [null, '', '{', 'null', saved(now - LIVE_TTL), saved(now, { ok: false }), saved(now, { ok: true, products: [] }), '{"at":"x"}'])
    assert.deepEqual(readLive(text, now), ask, String(text));
});

test('live catalog: an empty or odd answer never replaces the posters', () => {
  assert.equal(validCatalog(DATA), true);
  for (const bad of [null, undefined, 'x', {}, { ok: false, products: [{ id: 'a' }] }, { ok: true }, { ok: true, products: [] }, { ok: true, products: [{}] }])
    assert.equal(validCatalog(bad), false);
});

test('videos: not with "save data", nor on 2G or 3G', () => {
  assert.equal(videoFits(undefined), true, 'Safari does not say');
  assert.equal(videoFits({ effectiveType: '4g' }), true);
  assert.equal(videoFits({ effectiveType: '4g', saveData: true }), false);
  assert.equal(videoFits({ effectiveType: '3g' }), true, 'ordinary 4G phones often say 3g');
  for (const effectiveType of ['slow-2g', '2g']) assert.equal(videoFits({ effectiveType }), false);
});

test('build: posters sharing an id are named in a warning', () => {
  const list = [{ id: 'a', name: { en: 'One' } }, { id: 'b', name: { fr: 'Deux' } }, { id: 'a', name: { en: '100%\nThree' } }, { id: 'c', name: 'Four' }];
  assert.deepEqual(duplicateIds(list), [{ id: 'a', names: ['One', '100% Three'] }]);
  assert.match(duplicateWarning(list), /^::warning::.*a = "One" and "100%25 Three"$/);
  assert.equal(duplicateWarning(list.slice(0, 2)), '');
  assert.equal(duplicateWarning(undefined), '');
});

test('build: the files a page\'s scripts import are named in the head, on-demand ones are not', () => {
  assert.deepEqual(importsIn('import{a as b}from"./x.1.js";import"./y.js";export{c}from"./z.js";const q=()=>import("./later.js")'), ['/_astro/x.1.js', '/_astro/y.js', '/_astro/z.js']);
  const deps = { '/_astro/a.js': ['/_astro/s.js', '/_astro/b.js'], '/_astro/b.js': ['/_astro/s.js'], '/_astro/s.js': ['/_astro/t.js', '/_astro/s.js'] };
  const html = '<head><title>x</title></head><script type="module" src="/_astro/a.js"></script><script type="module" src="/_astro/b.js"></script>';
  const out = earlyScripts(html, (f) => deps[f] ?? []);
  assert.deepEqual([...out.matchAll(/modulepreload" href="([^"]+)" fetchpriority="low"/g)].map((m) => m[1]), ['/_astro/s.js', '/_astro/t.js']);
  assert.match(out, /<script type="module" src="\/_astro\/a\.js" fetchpriority="low"><\/script>/);
  assert.equal(earlyScripts('<head></head>', () => []), '<head></head>');
});

// ---------- "Publish catalog" (Code.gs) ----------
const CLIENT = '1234-abc.apps.googleusercontent.com';
const claims = (email) => ({ aud: CLIENT, iss: 'https://accounts.google.com', email, email_verified: 'true', exp: String(Math.floor(Date.now() / 1000) + 3000) });
const WHO = { owner: 'own.e.r', staff: 'sta.f.f' };
const SECRET = 'github_pat_TESTONLY';

function shop(props = { GITHUB_TOKEN: SECRET }) {
  const env = makeEnv({ ...DEFAULT_SETTINGS }, {
    props: { GOOGLE_CLIENT_ID: CLIENT, ...props },
    idTokens: { 'own.e.r': claims('owner@example.com'), 'sta.f.f': claims('staff@example.com') },
  });
  env.ctx.setupAdmin();
  env.sheets.Team.rows.push(['staff@example.com', 'Yasmine', 'staff', true]);
  const publish = (who, extra = {}) => env.post({ action: 'admin', op: 'publishCatalog', idToken: WHO[who], ...extra });
  return { env, publish };
}

test('publish: the owner starts a build on GitHub; the token stays on the server', () => {
  const { env, publish } = shop();
  const logs = [];
  env.ctx.console.warn = env.ctx.console.error = env.ctx.console.log = (...a) => logs.push(a.join(' '));
  env.get('catalog');
  assert.ok(env.cacheMap.has('catalog'));
  const r = publish('owner');
  assert.deepEqual(r, { ok: true });
  assert.equal(env.cacheMap.has('catalog'), false, 'the build reads the sheet itself');
  assert.equal(env.sent.github.length, 1);
  const { url, options, body } = env.sent.github[0];
  assert.equal(url, 'https://api.github.com/repos/leoelh/postry/dispatches');
  assert.equal(options.method, 'post');
  assert.equal(options.headers.Authorization, `Bearer ${SECRET}`);
  assert.deepEqual(body, { event_type: 'publish-catalog' });

  assert.equal(publish('owner').error, 'publish-recent', 'one request a minute');
  assert.equal(env.sent.github.length, 1);

  for (const [code, error] of [[401, 'publish-token'], [403, 'publish-token'], [404, 'publish-token'], [500, 'publish-failed'], ['throw', 'publish-failed']]) {
    env.cacheMap.delete('publishCatalog');
    env.fail.github = code;
    const bad = publish('owner');
    assert.deepEqual(bad, { ok: false, error });
    assert.doesNotMatch(JSON.stringify(bad), /github_pat/);
  }
  assert.doesNotMatch(logs.join('\n'), /github_pat/, 'never logged');
});

test('publish: owner only, and nothing is sent without a token', () => {
  const { env, publish } = shop();
  assert.equal(publish('staff').error, 'owner-only');
  assert.equal(env.post({ action: 'admin', op: 'publishCatalog', idToken: 'nobody' }).ok, false);
  assert.equal(env.sent.github.length, 0);
  const bare = shop({});
  assert.equal(bare.publish('owner').error, 'publish-not-set');
  assert.equal(bare.env.sent.github.length, 0);
  assert.doesNotMatch(JSON.stringify(env.get('catalog')), /github_pat|GITHUB/i);
});
