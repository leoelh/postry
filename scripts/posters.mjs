// Step 2 of the build: every active poster's picture -> AVIF and WebP at
// 320, 640 and 1080 px in public/p/, plus src/data/posters.json (which file
// belongs to which Drive picture).
//
// Work is kept in .cache/posters/ by Drive file id (and by GitHub's cache in
// CI), so only new posters are downloaded and converted. A picture that cannot
// be fetched is left out: the site then shows Google's 640 px copy, and the
// next build tries again. The print originals in Drive are never touched.
// REFRESH_POSTERS=1 downloads everything again.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { WIDTHS, driveIdOf } from '../src/lib/posters.js';

const CACHE = '.cache/posters';
const OUT = 'public/p';
const MANIFEST = 'src/data/posters.json';
const RECIPE = 'v1'; // change it to convert every picture again
const ENC = {
  avif: (s) => s.avif({ quality: 50, effort: 4 }),
  webp: (s) => s.webp({ quality: 72, effort: 5 }),
};
const JOBS = Math.max(2, os.availableParallelism() - 1);
sharp.concurrency(1); // the jobs already share the processor between them
const refresh = process.env.REFRESH_POSTERS === '1';

fs.mkdirSync(CACHE, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });

// One run at a time: two builds started together would write the same files.
const LOCK = '.cache/posters.lock';
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
for (let told = false; ;) {
  try { fs.writeFileSync(LOCK, String(process.pid), { flag: 'wx' }); break; } catch {
    let pid = 0;
    try { pid = Number(fs.readFileSync(LOCK, 'utf8')); } catch { continue; }
    if (!pid || !alive(pid)) { fs.rmSync(LOCK, { force: true }); continue; } // left by a stopped build
    if (!told) { told = true; console.log('posters: another build is preparing pictures, waiting'); }
    await new Promise((r) => setTimeout(r, 1000));
  }
}
process.on('exit', () => fs.rmSync(LOCK, { force: true }));

const catalog = JSON.parse(fs.readFileSync('src/data/catalog.json', 'utf8'));
const wanted = new Map(); // Drive id -> poster id
for (const p of catalog.products) {
  const id = driveIdOf(p.image);
  if (id && !wanted.has(id)) wanted.set(id, String(p.id));
}

const metaFile = (id) => path.join(CACHE, `${id}.json`);
const cacheFile = (id, w, ext) => path.join(CACHE, `${id}-${w}.${ext}`);
const eachFile = (fn) => WIDTHS.flatMap((w) => Object.keys(ENC).map((ext) => fn(w, ext)));

function cached(id) {
  if (refresh) return null;
  try {
    const m = JSON.parse(fs.readFileSync(metaFile(id), 'utf8'));
    return m.recipe === RECIPE && eachFile((w, ext) => fs.existsSync(cacheFile(id, w, ext))).every(Boolean) ? m : null;
  } catch { return null; }
}

/** Copy under a temporary name, then rename: a stopped build never leaves half a picture. */
function copyWhole(from, to) {
  if (fs.existsSync(to) && fs.statSync(to).size === fs.statSync(from).size) return;
  fs.copyFileSync(from, `${to}.tmp`);
  fs.renameSync(`${to}.tmp`, to);
}

async function download(id) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(`https://lh3.googleusercontent.com/d/${id}=w1600`, { signal: AbortSignal.timeout(60_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (!/^image\//.test(res.headers.get('content-type') ?? '')) throw new Error('not a picture');
      return Buffer.from(await res.arrayBuffer());
    } catch (err) {
      if (i >= 4) throw err;
      await new Promise((r) => setTimeout(r, 1500 * 2 ** i)); // Google slows down bursts
    }
  }
}

async function convert(id) {
  const buf = await download(id);
  fs.rmSync(metaFile(id), { force: true }); // not complete until it is written again below
  for (const w of WIDTHS) {
    const base = sharp(buf).rotate().resize({ width: w, withoutEnlargement: true });
    for (const [ext, enc] of Object.entries(ENC)) await enc(base.clone()).toFile(cacheFile(id, w, ext));
  }
  const meta = { recipe: RECIPE, hash: createHash('sha256').update(RECIPE).update(buf).digest('hex').slice(0, 8) };
  fs.writeFileSync(metaFile(id), JSON.stringify(meta)); // last: marks the picture as complete
  return meta;
}

const manifest = {};
const keep = new Set();
let made = 0, reused = 0;
const failed = [];
const queue = [...wanted];
const started = Date.now();
await Promise.all(Array.from({ length: JOBS }, async () => {
  for (let job; (job = queue.shift());) {
    const [id, posterId] = job;
    try {
      let meta = cached(id);
      if (meta) reused++;
      else { meta = await convert(id); made++; if (made % 25 === 0) console.log(`posters: ${made} converted`); }
      const base = `${posterId.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'p'}-${meta.hash}`;
      eachFile((w, ext) => {
        const name = `${base}-${w}.${ext}`;
        keep.add(name);
        const to = path.join(OUT, name);
        copyWhole(cacheFile(id, w, ext), to);
      });
      manifest[id] = base;
    } catch (err) {
      failed.push(posterId);
      console.warn(`posters: ${posterId} (${id}): ${err.message}`);
    }
  }
}));

// Posters switched off in the sheet leave the site (and, with their Drive
// file gone from the list, the cache as well).
for (const f of fs.readdirSync(OUT)) if (!keep.has(f)) fs.rmSync(path.join(OUT, f));
for (const f of fs.readdirSync(CACHE)) {
  const id = f.replace(/(?:-\d+\.(?:avif|webp)|\.json)$/, '');
  if (!wanted.has(id)) fs.rmSync(path.join(CACHE, f));
}

const sorted = Object.fromEntries(Object.keys(manifest).sort().map((k) => [k, manifest[k]]));
fs.writeFileSync(MANIFEST, JSON.stringify(sorted));

// What is live, in one small file: the scheduled build compares it with the
// new one and stops when nothing changed. Missing pictures: never "the same".
const version = createHash('sha256').update(fs.readFileSync('src/data/catalog.json')).update(JSON.stringify(sorted)).digest('hex').slice(0, 16);
fs.writeFileSync('public/catalog-version.json', JSON.stringify({ version: failed.length ? `incomplete-${version}` : version }));

const mb = [...keep].reduce((n, f) => n + fs.statSync(path.join(OUT, f)).size, 0) / 1048576;
console.log(`posters: ${made} new, ${reused} from the cache, ${failed.length} missing, ${mb.toFixed(1)} MB in ${OUT} (${Math.round((Date.now() - started) / 1000)} s)`);
if (failed.length) console.warn(`::warning::posters: ${failed.length} pictures could not be prepared; the site uses Google's 640 px copy for them.`);
