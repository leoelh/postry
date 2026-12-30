// Step 1 of the build: the live catalog (Google Sheet, through Apps Script)
// -> src/data/catalog.json, so the pages are built with the posters in them.
// If the sheet cannot be reached or answers something odd, the last saved file
// is kept and the build goes on. SKIP_CATALOG=1 skips the request.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { CONFIG } from '../src/config.js';
import { validCatalog } from '../src/lib/swr.js';
import { driveIdOf } from '../src/lib/posters.js';
import { duplicateWarning } from './duplicates.mjs';

const FILE = 'src/data/catalog.json';
const TRIES = 3;
const TIMEOUT = 45_000; // a cold Apps Script can take a while

const read = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return null; } };
const text = (d) => `${JSON.stringify({ ok: true, settings: d.settings ?? {}, products: d.products, templates: d.templates ?? [] }, null, 1)}\n`;

async function live() {
  const res = await fetch(`${CONFIG.APPS_SCRIPT_URL}?action=catalog`, { redirect: 'follow', signal: AbortSignal.timeout(TIMEOUT) });
  const data = await res.json();
  if (!validCatalog(data)) throw new Error(`unexpected answer (HTTP ${res.status})`);
  return data;
}

/** A sudden near-empty list is more likely a sheet accident than a decision. */
const suspicious = (now, before) => before >= 20 && now < before * 0.3;

const old = read();
let source = 'saved'; // becomes 'live' when the sheet answers
if (process.env.SKIP_CATALOG === '1' || !CONFIG.APPS_SCRIPT_URL) {
  console.log('catalog: request skipped, using the saved file');
} else {
  for (let i = 1; i <= TRIES; i++) {
    try {
      const data = await live();
      if (old && suspicious(data.products.length, old.products?.length ?? 0) && process.env.FORCE_CATALOG !== '1') {
        console.warn(`::warning::catalog: the sheet has only ${data.products.length} posters (it had ${old.products.length}). Kept the saved catalog. To publish it anyway, run the workflow with "force".`);
        break;
      }
      const next = text(data);
      source = 'live';
      const same = old && text(old) === next && fs.readFileSync(FILE, 'utf8') === next;
      if (!same) fs.writeFileSync(FILE, next);
      console.log(`catalog: ${data.products.length} posters (${same ? 'no change' : 'updated'})`);
      break;
    } catch (err) {
      console.warn(`catalog: try ${i} of ${TRIES} failed: ${err.message}`);
      if (i === TRIES) {
        if (!old || !validCatalog(old)) { console.error('catalog: no saved catalog to fall back to'); process.exit(1); }
        console.warn(`::warning::catalog: the sheet did not answer. Using the last saved catalog (${old.products.length} posters).`);
      } else await new Promise((r) => setTimeout(r, 3000 * i));
    }
  }
}

// Only a warning: the owner corrects the sheet, the site is published anyway.
const warning = duplicateWarning(read()?.products);
if (warning) console.warn(warning);

// The list of Drive pictures (the key of the CI picture cache).
const ids = [...new Set((read()?.products ?? []).map((p) => driveIdOf(p.image)).filter(Boolean))].sort();
fs.mkdirSync('.cache', { recursive: true });
fs.writeFileSync('.cache/poster-ids.txt', `${ids.join('\n')}\n`);
fs.writeFileSync('.cache/catalog-source.txt', source); // read by deploy.yml
console.log(`catalog: version ${createHash('sha256').update(fs.readFileSync(FILE)).digest('hex').slice(0, 12)}, ${ids.length} pictures`);
