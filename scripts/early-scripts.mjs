// Build step (astro.config.mjs): the files a page's scripts import are named in
// its <head>. The browser then fetches them together instead of finding them one
// after the other, and all at low priority, so they never compete with the first
// picture, the fonts or the text. Scripts run in the same order as before.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TAG = /<script type="module" src="(\/_astro\/[^"]+\.js)"/g;
const IMPORT = /\b(?:from|import)\s*["'`]\.\/([\w.-]+\.js)["'`]/g; // not import("…"): those wait until needed

/** The page's HTML with its script files named early. depsOf(file) -> the files it imports. */
export function earlyScripts(html, depsOf) {
  const own = [...html.matchAll(TAG)].map((m) => m[1]);
  if (!own.length) return html;
  const seen = new Set(own);
  const queue = [...own];
  for (let f; (f = queue.shift());) for (const d of depsOf(f)) if (!seen.has(d)) { seen.add(d); queue.push(d); }
  own.forEach((f) => seen.delete(f));
  const links = [...seen].map((f) => `<link rel="modulepreload" href="${f}" fetchpriority="low">`).join('');
  return html.replace(TAG, (tag) => `${tag} fetchpriority="low"`).replace('</head>', () => `${links}</head>`);
}

export const importsIn = (code) => [...code.matchAll(IMPORT)].map((m) => `/_astro/${m[1]}`);

export default function earlyScriptsIntegration() {
  return {
    name: 'early-scripts',
    hooks: {
      'astro:build:done': ({ dir, logger }) => {
        const out = fileURLToPath(dir);
        const known = new Map();
        const depsOf = (f) => {
          if (!known.has(f)) known.set(f, importsIn(fs.readFileSync(path.join(out, f), 'utf8')).filter((d) => fs.existsSync(path.join(out, d))));
          return known.get(f);
        };
        let n = 0;
        for (const file of fs.readdirSync(out, { recursive: true })) {
          // The admin is all script: nothing to let through first.
          if (!file.endsWith('.html') || file.split(path.sep)[0] === 'admin') continue;
          const at = path.join(out, file);
          const html = fs.readFileSync(at, 'utf8');
          const next = earlyScripts(html, depsOf);
          if (next !== html) { fs.writeFileSync(at, next); n++; }
        }
        logger.info(`${n} pages`);
      },
    },
  };
}
