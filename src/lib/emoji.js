// The emojis of "Make it yours": Twemoji pictures (CC BY 4.0, see
// public/stickers/LICENSES.md), never the device's own, so the print is exactly the
// screen. The list and the search words are made from Unicode's names
// (src/data/emoji); the pictures are copied to /emoji/ by scripts/emoji.mjs.
import LIST from '../data/emoji/list.json' with { type: 'json' };
import { PRINTABLE } from './gift.js';

export const GROUPS = Object.keys(LIST);
export const TONES = ['1f3fb', '1f3fc', '1f3fd', '1f3fe', '1f3ff'];
/** [{ code, tones }] of a group: `tones`, it also comes in five skin colours. */
export const emojisOf = (group) => LIST[group].split(' ').map((c) => (c.endsWith('*') ? { code: c.slice(0, -1), tones: true } : { code: c, tones: false }));
/** The same one in a skin colour. */
export function toned(code, tone) {
  const p = code.split('-');
  if (p[1] === 'fe0f') p.splice(1, 1);
  p.splice(1, 0, tone);
  return p.join('-');
}
let codes = null;
/** Every code there is a picture for. */
export const emojiCodes = () => (codes ??= new Set(GROUPS.flatMap((g) => emojisOf(g).flatMap((e) => (e.tones ? [e.code, ...TONES.map((t) => toned(e.code, t))] : [e.code])))));
export const emojiUrl = (code) => `/emoji/${code}.svg`;
export const charOf = (code) => String.fromCodePoint(...code.split('-').map((h) => Number.parseInt(h, 16)));

const ONE = /\p{RI}\p{RI}|[#*0-9]\uFE0F?\u20E3|\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?(?:[\u{E0020}-\u{E007F}]+)?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?)*/gu;
const hex = (s) => [...s].map((c) => c.codePointAt(0).toString(16));
/** The picture of an emoji as it was typed: itself, without its skin colours, or its first part. Null when there is none. */
export function codeOf(raw) {
  const have = emojiCodes();
  const all = hex(raw);
  const bare = all.filter((c) => c !== 'fe0f');
  const plain = all.filter((c) => !TONES.includes(c));
  const tries = [all, bare, plain, plain.filter((c) => c !== 'fe0f'), [bare[0]]];
  for (const t of tries) if (have.has(t.join('-'))) return t.join('-');
  return null;
}
/** ©, ® and ™ are letters unless the phone asked for the emoji. */
const isLetter = (raw) => /^[\u00A9\u00AE\u2122]$/.test(raw);

/**
 * A text cut in pieces: [{ text }, { code, raw }]. `printable`: what neither the
 * fonts nor the pictures can show is left out.
 */
export function splitText(text, { printable = false } = {}) {
  const out = [];
  const add = (s) => {
    const t = printable ? [...s].filter((ch) => PRINTABLE.test(ch) && !(ch === '\u200D')).join('') : s;
    if (!t) return;
    if (out.at(-1)?.text !== undefined) out.at(-1).text += t; else out.push({ text: t });
  };
  let at = 0;
  for (const m of text.matchAll(ONE)) {
    const code = isLetter(m[0]) ? null : codeOf(m[0]);
    if (!code) continue;
    add(text.slice(at, m.index));
    out.push({ code, raw: m[0] });
    at = m.index + m[0].length;
  }
  add(text.slice(at));
  return out;
}
