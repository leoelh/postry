// Build step (astro.config.mjs): the emoji pictures of "Make it yours" at
// /emoji/<code>.svg, from the package @twemoji/svg (CC BY 4.0, see
// public/stickers/LICENSES.md). They get a width and a height: without them some
// browsers draw nothing on a canvas.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { emojiCodes } from '../src/lib/emoji.js';

const FROM = fileURLToPath(new URL('../node_modules/@twemoji/svg/', import.meta.url));
export const sizedSvg = (svg) => svg.replace(/<svg\b(?![^>]*\swidth=)/, '<svg width="512" height="512"');
export const emojiFile = (code) => sizedSvg(fs.readFileSync(path.join(FROM, `${code}.svg`), 'utf8'));

export default function emojiPictures() {
  return {
    name: 'emoji-pictures',
    hooks: {
      'astro:server:setup': ({ server }) => {
        server.middlewares.use('/emoji/', (req, res, next) => {
          const code = /^\/([0-9a-f-]+)\.svg/.exec(req.url)?.[1];
          if (!code || !emojiCodes().has(code)) return next();
          res.setHeader('Content-Type', 'image/svg+xml');
          res.end(emojiFile(code));
        });
      },
      'astro:build:done': ({ dir, logger }) => {
        const out = path.join(fileURLToPath(dir), 'emoji');
        fs.mkdirSync(out, { recursive: true });
        for (const code of emojiCodes()) fs.writeFileSync(path.join(out, `${code}.svg`), emojiFile(code));
        logger.info(`${emojiCodes().size} pictures`);
      },
    },
  };
}
