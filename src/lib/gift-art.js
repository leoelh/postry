// The pictures "Make it yours" draws: stickers, emojis, paper textures. On the
// screen each one is kept at about the size it is shown (phones have little
// canvas memory), its small picture standing in until it is there; for a print
// every file is opened at its full size first.
import { stickerOf } from './gift-free.js';
import { emojiUrl, splitText } from './emoji.js';
import { filesOf } from './gift-bg.js';
import { canvasOf, loadImage } from './gift-draw.js';

export const stickerUrl = (id) => `/stickers/${id}.webp`;
export const stickerThumb = (id) => `/stickers/t/${id}.webp`;
const STEPS = [128, 256, 512, 900, 1500];

function inked(img, ink, w, h) {
  const c = canvasOf(w, h);
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, c.width, c.height);
  if (ink) {
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = ink;
    ctx.fillRect(0, 0, c.width, c.height);
  }
  return c;
}

/** Pictures by name, for one screen or one print. onReady: something new can be drawn. */
export class Art {
  constructor({ print = false, onReady = () => {} } = {}) {
    Object.assign(this, { print, onReady, made: new Map(), jobs: new Map(), coming: 0, timer: 0 });
  }

  /** Pictures come in one after the other: the page is drawn again for all of them, not for each. */
  tell() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.onReady(), this.coming ? 350 : 30);
  }

  /** What to draw now for this file at `px` wide, or null. Asks for a better one when it is too small. */
  get(url, { ink = '', px = 512, thumb = '', most = Infinity } = {}) {
    const key = `${url}|${ink}`;
    const had = this.made.get(key);
    if (this.print) return had?.img ?? null;
    const want = Math.min(STEPS.find((s) => s >= px * 0.92) ?? STEPS.at(-1), most);
    if ((!had || had.px < want) && !this.jobs.has(`${key}|${want}`)) {
      this.coming++;
      this.make(key, url, ink, want).catch(() => {}).then(() => { this.coming--; this.tell(); });
    }
    if (had) return had.img;
    return thumb ? this.get(thumb, { ink, px: 1 }) : null;
  }

  make(key, url, ink, want) {
    const job = `${key}|${want}`;
    if (!this.jobs.has(job)) {
      this.jobs.set(job, loadImage(url).then((img) => {
        const [w, h] = [img.naturalWidth || img.width, img.naturalHeight || img.height];
        const vector = url.endsWith('.svg');
        if (this.print) { this.made.set(key, { img: ink ? inked(img, ink, w, h) : img, px: Infinity }); return; }
        const k = vector ? want / Math.max(w, h) : Math.min(1, want / w);
        if ((this.made.get(key)?.px ?? 0) < want) this.made.set(key, { img: inked(img, ink, w * k, h * k), px: want });
      }).catch((err) => { this.jobs.delete(job); throw err; }));
    }
    return this.jobs.get(job);
  }

  sticker(it, k) {
    const s = stickerOf(it.src);
    return this.get(stickerUrl(it.src), { ink: s.tint ? it.ink : '', px: it.w * k, thumb: stickerThumb(it.src), most: s.w });
  }

  emoji(code, px) { return this.get(emojiUrl(code), { px }); }

  /** A texture or the stencil of a pattern. The phone's preview has its own small files. */
  bg(file, ink = '') { return this.get(`/backgrounds/${file}${this.print ? '' : '-s'}.webp`, { ink, px: 1500 }); }

  /** Everything a design needs, ready to be drawn at k pixels per page unit. Rejects when a picture could not be had. */
  async ready(free, k) {
    const jobs = [];
    const want = (url, ink = '', px = 512, most = Infinity) => jobs.push(this.make(`${url}|${ink}`, url, ink, Math.min(STEPS.find((s) => s >= px * 0.92) ?? STEPS.at(-1), most)));
    for (const it of free.items) {
      const s = it.type === 'sticker' ? stickerOf(it.src) : null;
      if (s) want(stickerUrl(it.src), s.tint ? it.ink : '', it.w * k, s.w);
      if (it.type === 'emoji') want(emojiUrl(it.src), '', it.w * k);
      if (it.type === 'text') splitText(it.text).forEach((p) => { if (p.code) want(emojiUrl(p.code), '', it.size * 1.2 * k); });
    }
    filesOf(free.bg).forEach(({ file, ink }) => want(`/backgrounds/${file}${this.print ? '' : '-s'}.webp`, ink, 1500));
    await Promise.all(jobs);
  }
}
