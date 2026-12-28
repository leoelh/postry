// Light SVG charts for the Profit and Analytics pages of /admin: plain strings, no library.
// Colours come from CSS (classes .ch-*), so dark and light follow the theme.
// Every mark that matters carries data-tip (the tooltip text, lines split by
// "\n"); the page shows it on hover, focus or tap. Profit and loss also carry
// a + / − sign, so colour is never the only signal.

import { short, signedMoney, money, pct, dayLabel } from './owner.js';

const escA = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const n2 = (v) => Math.round(v * 100) / 100;

/** A round upper bound and step for an axis from lo to hi (lo ≤ 0 ≤ hi). */
export function niceScale(lo, hi, count = 4) {
  let min = Math.min(0, lo);
  let max = Math.max(0, hi);
  if (min === max) max = 1;
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) || 10 * mag;
  min = Math.floor(min / step) * step;
  max = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = min; v <= max + step / 2; v += step) ticks.push(n2(v));
  return { min, max, step, ticks };
}

/** Bucket label: "14 Dec", "Week of 7 Dec" or "Dec 2026". */
export function bucketLabel(b, unit, long = false) {
  if (unit === 'month') {
    const d = new Date(`${b.key}T12:00:00Z`);
    return d.toLocaleDateString('en-GB', { month: 'short', ...(long ? { year: 'numeric' } : {}), timeZone: 'UTC' });
  }
  if (unit === 'week') return long ? `${dayLabel(b.key)} – ${dayLabel(b.end)}` : dayLabel(b.key);
  return dayLabel(b.key);
}

const tip = (lines) => ` data-tip="${escA(lines.filter(Boolean).join('\n'))}" tabindex="0"`;

function frame(w, h, pad, scale, fmt) {
  const y = (v) => pad.t + ((scale.max - v) / (scale.max - scale.min)) * (h - pad.t - pad.b);
  const grid = scale.ticks.map((v) => `
    <line class="ch-grid${v === 0 ? ' ch-zero' : ''}" x1="${pad.l}" x2="${w - pad.r}" y1="${n2(y(v))}" y2="${n2(y(v))}" />
    <text class="ch-ax" x="${pad.l - 6}" y="${n2(y(v)) + 3.5}" text-anchor="end">${escA(fmt(v))}</text>`).join('');
  return { y, grid };
}

function xLabels(series, unit, x, w, h, pad) {
  const every = Math.max(1, Math.ceil(series.length / Math.max(2, Math.floor((w - pad.l - pad.r) / 58))));
  // Every n-th bucket; the last one too when it is far enough from the one before.
  const last = series.length - 1;
  const show = (i) => i % every === 0 || (i === last && x(last) - x(last - (last % every)) >= 58);
  return series.map((b, i) => (show(i) ? `<text class="ch-ax" x="${n2(x(i))}" y="${h - 6}" text-anchor="middle">${escA(bucketLabel(b, unit))}</text>` : '')).join('');
}

/**
 * 1. Profit (line) and ad spend (bars) per day / week / month. Same unit (MAD),
 * one axis. Loss points are red, with a "−" in the tooltip and on the marker.
 */
export function profitAdsChart(series, unit, w = 640, h = 240) {
  const pad = { t: 14, r: 12, b: 24, l: 44 };
  const lo = Math.min(0, ...series.map((s) => s.profit));
  const hi = Math.max(0, ...series.map((s) => Math.max(s.profit, s.ads)));
  const scale = niceScale(lo, hi);
  const { y, grid } = frame(w, h, pad, scale, short);
  const slot = (w - pad.l - pad.r) / series.length;
  const x = (i) => pad.l + slot * (i + 0.5);
  const bw = Math.max(2, Math.min(22, slot * 0.56));
  const bars = series.map((s, i) => {
    if (!s.ads) return '';
    const top = y(s.ads);
    const hgt = Math.max(1, y(0) - top);
    const r = Math.min(4, bw / 2, hgt);
    const x0 = x(i) - bw / 2;
    // Rounded at the data end, square at the baseline.
    return `<path class="ch-ads" d="M${n2(x0)} ${n2(y(0))}V${n2(top + r)}q0 -${r} ${r} -${r}h${n2(bw - 2 * r)}q${r} 0 ${r} ${r}V${n2(y(0))}z" />`;
  }).join('');
  const pts = series.map((s, i) => [x(i), y(s.profit), s.profit]);
  const line = pts.length > 1 ? `<polyline class="ch-line" points="${pts.map(([a, b]) => `${n2(a)},${n2(b)}`).join(' ')}" />` : '';
  const dots = pts.map(([a, b, v]) => (pts.length <= 45 || v < 0)
    ? `<circle class="ch-dot${v < 0 ? ' ch-dot--loss' : ''}" cx="${n2(a)}" cy="${n2(b)}" r="${v < 0 ? 4.5 : 3.5}" />${v < 0 && slot >= 14 ? `<text class="ch-minus" x="${n2(a)}" y="${n2(b) + 3.5}" text-anchor="middle">−</text>` : ''}` : '').join('');
  const hits = series.map((s, i) => `<rect class="ch-hit" x="${n2(pad.l + slot * i)}" y="${pad.t}" width="${n2(slot)}" height="${h - pad.t - pad.b}"${tip([
    bucketLabel(s, unit, true), `Profit ${signedMoney(s.profit)}${s.profit < 0 ? ' (loss)' : ''}`, `Ad spend ${money(s.ads)}`, `Revenue ${money(s.revenue)}`,
  ])} />`).join('');
  return `<svg class="chart" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="Profit and ad spend per ${unit}">
    ${grid}${bars}${line}${dots}${xLabels(series, unit, x, w, h, pad)}${hits}</svg>`;
}

/**
 * 2. Margin % over time, with the dashed 40% target. Buckets without revenue
 * leave a gap. The axis stays within −100% … 100%: a day far below (a big
 * expense on a quiet day) sits on the edge with a ▼, its exact value in the tooltip.
 */
export function marginChart(series, unit, w = 640, h = 220, target = 40) {
  const pad = { t: 14, r: 12, b: 24, l: 48 };
  const vals = series.map((s) => s.margin).filter((v) => v !== null && v !== undefined);
  const LO = -100;
  const HI = 100;
  const scale = niceScale(Math.max(LO, Math.min(0, ...vals)), Math.min(HI, Math.max(target + 10, ...vals)));
  const clip = (v) => Math.max(scale.min, Math.min(scale.max, v));
  const { y, grid } = frame(w, h, pad, scale, (v) => `${short(v)}%`);
  const slot = (w - pad.l - pad.r) / series.length;
  const x = (i) => pad.l + slot * (i + 0.5);
  const segs = [];
  let cur = [];
  series.forEach((s, i) => {
    if (s.margin === null || s.margin === undefined) { if (cur.length) segs.push(cur); cur = []; return; }
    cur.push([x(i), y(clip(s.margin)), s.margin]);
  });
  if (cur.length) segs.push(cur);
  const lines = segs.map((p) => (p.length > 1 ? `<polyline class="ch-line" points="${p.map(([a, b]) => `${n2(a)},${n2(b)}`).join(' ')}" />` : '')).join('');
  const dots = segs.flat().map(([a, b, v]) => {
    if (v < scale.min) return `<path class="ch-dot ch-dot--loss" d="M${n2(a - 5)} ${n2(b - 6)}h10l-5 8z" />`;
    if (v > scale.max) return `<path class="ch-dot" d="M${n2(a - 5)} ${n2(b + 6)}h10l-5 -8z" />`;
    return series.length <= 45 || v < target ? `<circle class="ch-dot${v < 20 ? ' ch-dot--loss' : v < target ? ' ch-dot--low' : ''}" cx="${n2(a)}" cy="${n2(b)}" r="3.5" />` : '';
  }).join('');
  const ty = n2(y(target));
  const hits = series.map((s, i) => `<rect class="ch-hit" x="${n2(pad.l + slot * i)}" y="${pad.t}" width="${n2(slot)}" height="${h - pad.t - pad.b}"${tip([
    bucketLabel(s, unit, true), s.margin === null || s.margin === undefined ? 'No revenue' : `Margin ${pct(s.margin)}${s.margin < target ? ` (below ${target}%)` : ''}`, `Profit ${signedMoney(s.profit)}`,
  ])} />`).join('');
  return `<svg class="chart" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="Margin per ${unit}, target ${target}%">
    ${grid}<line class="ch-target" x1="${pad.l}" x2="${w - pad.r}" y1="${ty}" y2="${ty}" />
    <text class="ch-tlabel" x="${w - pad.r - 2}" y="${ty - 5}" text-anchor="end">Target ${target}%</text>
    ${lines}${dots}${xLabels(series, unit, x, w, h, pad)}${hits}</svg>`;
}

/**
 * 3. Where the money goes: revenue, then each cost going down, then profit.
 * Horizontal rows, so the labels stay readable on a phone.
 */
export function waterfallChart(steps, w = 640) {
  const row = 30;
  const labelW = Math.min(118, Math.max(92, w * 0.24));
  const valW = 92;
  const pad = { t: 6, b: 6 };
  const h = pad.t + pad.b + row * steps.length;
  let run = 0;
  const spans = steps.map((s) => {
    if (s.key === 'revenue') { run = s.value; return [0, s.value]; }
    if (s.total) return [0, s.value];
    const a = run;
    run = n2(run + s.value);
    return [Math.min(a, run), Math.max(a, run)];
  });
  const lo = Math.min(0, ...spans.map((x) => x[0]));
  const hi = Math.max(1, ...spans.map((x) => x[1]));
  const x0 = labelW;
  const x1 = w - valW;
  const x = (v) => x0 + ((v - lo) / (hi - lo)) * (x1 - x0);
  const rev = steps[0]?.value || 0;
  const rows = steps.map((s, i) => {
    const [a, b] = spans[i];
    const top = pad.t + row * i;
    const cls = s.key === 'revenue' ? 'ch-wf-rev' : s.total ? (s.value < 0 ? 'ch-wf-loss' : 'ch-wf-profit') : 'ch-wf-cost';
    const bw = Math.max(s.value ? 2 : 0, x(b) - x(a));
    const share = rev > 0 && s.key !== 'revenue' ? ` · ${pct((Math.abs(s.value) / rev) * 100)} of revenue` : '';
    const val = s.key === 'revenue' ? money(s.value) : s.total ? signedMoney(s.value) : s.value ? `−${money(-s.value)}` : money(0);
    return `<g${tip([s.label, `${val}${share}`])} class="ch-row">
      <text class="ch-lbl${s.total ? ' ch-lbl--b' : ''}" x="0" y="${top + row / 2 + 4}">${escA(s.label)}</text>
      <rect class="${cls}" x="${n2(x(a))}" y="${top + 7}" width="${n2(bw)}" height="${row - 14}" rx="3" />
      ${i < steps.length - 1 && !steps[i + 1].total ? `<line class="ch-wf-link" x1="${n2(x(s.key === 'revenue' ? b : a))}" x2="${n2(x(s.key === 'revenue' ? b : a))}" y1="${top + row - 7}" y2="${top + row + 7}" />` : ''}
      <text class="ch-val${s.total ? ' ch-lbl--b' : ''}" x="${w}" y="${top + row / 2 + 4}" text-anchor="end">${escA(val)}</text>
      <rect class="ch-hit" x="0" y="${top}" width="${w}" height="${row}" />
    </g>`;
  }).join('');
  return `<svg class="chart" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="Revenue down to profit">
    <line class="ch-zero" x1="${n2(x(0))}" x2="${n2(x(0))}" y1="${pad.t}" y2="${h - pad.b}" />${rows}</svg>`;
}

/**
 * Horizontal bars (best sellers, expenses by category, orders flow).
 * items: [{ label, value, text, tip: [lines], tone }]; negative values go left of zero.
 */
export function hBars(items, w = 640, { row = 28, labelW, valW = 96 } = {}) {
  if (!items.length) return '';
  const lw = labelW ?? Math.min(170, Math.max(96, w * 0.32));
  const h = row * items.length + 4;
  const lo = Math.min(0, ...items.map((i) => i.value));
  const hi = Math.max(0, ...items.map((i) => i.value)) || 1;
  const x0 = lw;
  const x1 = w - valW;
  const x = (v) => x0 + ((v - lo) / (hi - lo || 1)) * (x1 - x0);
  const z = x(0);
  const bars = items.map((it, i) => {
    const top = 2 + row * i;
    const a = Math.min(z, x(it.value));
    const bw = Math.max(it.value ? 2 : 0, Math.abs(x(it.value) - z));
    return `<g class="ch-row"${tip(it.tip || [it.label, it.text])}>
      <text class="ch-lbl" x="0" y="${top + row / 2 + 4}">${escA(it.label.length > 26 ? `${it.label.slice(0, 25)}…` : it.label)}</text>
      <rect class="ch-bar${it.tone ? ` ch-bar--${it.tone}` : ''}" x="${n2(a)}" y="${top + 6}" width="${n2(bw)}" height="${row - 12}" rx="3" />
      <text class="ch-val" x="${w}" y="${top + row / 2 + 4}" text-anchor="end">${escA(it.text)}</text>
      <rect class="ch-hit" x="0" y="${top}" width="${w}" height="${row}" />
    </g>`;
  }).join('');
  return `<svg class="chart" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img">${lo < 0 ? `<line class="ch-zero" x1="${n2(z)}" x2="${n2(z)}" y1="0" y2="${h}" />` : ''}${bars}</svg>`;
}

/** A tiny inline bar for table cells (By source): share of the column's largest value. */
export function miniBar(value, max, tone = '') {
  const w = max > 0 ? Math.max(value ? 2 : 0, Math.round((Math.abs(value) / max) * 100)) : 0;
  return `<span class="mbar${tone ? ` mbar--${tone}` : ''}" aria-hidden="true"><i style="width:${w}%"></i></span>`;
}

/**
 * Analytics: a share (%) over time, 0–100, as a line with dots; buckets with
 * no orders leave a gap. points: [{ key, end, share, n, packs }].
 */
export function shareLine(points, unit, w = 640, h = 200, label = '3-packs') {
  const pad = { t: 14, r: 12, b: 24, l: 44 };
  const scale = niceScale(0, 100, 4);
  const { y, grid } = frame(w, h, pad, scale, (v) => `${short(v)}%`);
  const slot = (w - pad.l - pad.r) / points.length;
  const x = (i) => pad.l + slot * (i + 0.5);
  const segs = [];
  let cur = [];
  points.forEach((p, i) => {
    if (p.share === null || p.share === undefined) { if (cur.length) segs.push(cur); cur = []; return; }
    cur.push([x(i), y(p.share)]);
  });
  if (cur.length) segs.push(cur);
  const lines = segs.map((s) => (s.length > 1 ? `<polyline class="ch-line" points="${s.map(([a, b]) => `${n2(a)},${n2(b)}`).join(' ')}" />` : '')).join('');
  const dots = points.length <= 45 ? segs.flat().map(([a, b]) => `<circle class="ch-dot" cx="${n2(a)}" cy="${n2(b)}" r="3.5" />`).join('') : '';
  const hits = points.map((p, i) => `<rect class="ch-hit" x="${n2(pad.l + slot * i)}" y="${pad.t}" width="${n2(slot)}" height="${h - pad.t - pad.b}"${tip([
    bucketLabel(p, unit, true), p.share === null ? 'No orders' : `${label}: ${pct(p.share)}`, p.n ? `${p.packs} of ${p.n} order${p.n === 1 ? '' : 's'}` : '',
  ])} />`).join('');
  return `<svg class="chart" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="Share of ${escA(label)} per ${unit}">
    ${grid}${lines}${dots}${xLabels(points, unit, x, w, h, pad)}${hits}</svg>`;
}
