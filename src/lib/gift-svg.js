// Reading and refilling a template's design.svg as text (no DOM), shared by the
// build (scripts/templates.mjs) and the admin's print render (src/lib/gift-print.js).
// Everything except the photo slots and the year text is copied byte for byte.

const IDENTITY = [1, 0, 0, 1, 0, 0];
/** a × b, for SVG matrices [a b c d e f]. */
export const mul = (a, b) => [
  a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
];

/** "matrix(…) translate(…)" -> one matrix. */
export function parseTransform(text) {
  let m = IDENTITY;
  for (const [, fn, args] of String(text ?? '').matchAll(/(\w+)\s*\(([^)]*)\)/g)) {
    const v = args.split(/[\s,]+/).filter(Boolean).map(Number);
    if (fn === 'matrix') m = mul(m, v);
    else if (fn === 'translate') m = mul(m, [1, 0, 0, 1, v[0], v[1] ?? 0]);
    else if (fn === 'scale') m = mul(m, [v[0], 0, 0, v[1] ?? v[0], 0, 0]);
    else if (fn === 'rotate') {
      const r = (v[0] * Math.PI) / 180;
      const rot = [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0];
      m = mul(m, v.length > 1 ? mul(mul([1, 0, 0, 1, v[1], v[2]], rot), [1, 0, 0, 1, -v[1], -v[2]]) : rot);
    } else throw new Error(`transform not supported: ${fn}`);
  }
  return m;
}

const attr = (tag, name) => tag.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`))?.[1];
const numAttr = (tag, name) => Number.parseFloat(attr(tag, name));

/**
 * The photo slots and the year text of a design: where each sits in the text
 * (start, end), its box in its own coordinates and its matrix to the page.
 */
export function readDesign(svg) {
  const slots = [];
  let year = null;
  const stack = [IDENTITY];
  const tags = /<(\/?)([a-zA-Z][\w:]*)((?:\s+[\w:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
  for (let t; (t = tags.exec(svg));) {
    const [all, close, name, attrs, self] = t;
    if (close) { stack.pop(); continue; }
    const m = attrs.includes('transform="') ? mul(stack.at(-1), parseTransform(attr(attrs, 'transform'))) : stack.at(-1);
    const slot = name === 'image' ? attr(attrs, 'data-slot') : undefined;
    if (slot !== undefined) {
      slots.push({
        n: Number(slot), m, start: t.index, end: t.index + all.length + (self ? 0 : '</image>'.length),
        box: ['x', 'y', 'width', 'height'].map((k) => numAttr(attrs, k)),
      });
    }
    if (name === 'text' && attr(attrs, 'id') === 'text-year') {
      const end = svg.indexOf('</text>', t.index) + '</text>'.length;
      year = {
        m, start: t.index, end, x: numAttr(attrs, 'x'), y: numAttr(attrs, 'y'), size: numAttr(attrs, 'font-size'),
        weight: numAttr(attrs, 'font-weight') || 400, fill: attr(attrs, 'fill'), len: numAttr(attrs, 'textLength'),
        family: attr(attrs, 'font-family').split(',')[0].replace(/['"]/g, '').trim(),
      };
    }
    if (!self) stack.push(m);
  }
  return { slots, year };
}

/** Canva's signature block: not part of the picture. */
export const stripMetadata = (svg) => svg.replace(/<metadata\b[\s\S]*?<\/metadata>/g, '');

/** The design with its slots and year replaced: slotSvg(slot) and yearSvg(year) give the new markup. */
export function rebuild(svg, design, slotSvg, yearSvg = () => '') {
  const cuts = design.slots.map((s) => [s.start, s.end, slotSvg(s)]);
  if (design.year) cuts.push([design.year.start, design.year.end, yearSvg(design.year)]);
  cuts.sort((a, b) => a[0] - b[0]);
  const out = [];
  let at = 0;
  for (const [start, end, text] of cuts) { out.push(svg.slice(at, start), text); at = end; }
  out.push(svg.slice(at));
  return out.join('');
}

/** The root <svg> at a pixel size, filling it (A3 in pixels is 0.03% off A4's shape). `inside` goes first in it. */
export const sized = (svg, w, h, inside = '') => svg.replace(/<svg\b[^>]*>/, (tag) =>
  tag.replace(/\swidth="[^"]*"/, '').replace(/\sheight="[^"]*"/, '').replace(/\spreserveAspectRatio="[^"]*"/, '')
    .replace('<svg', `<svg width="${w}" height="${h}" preserveAspectRatio="xMidYMid slice"`) + inside);
