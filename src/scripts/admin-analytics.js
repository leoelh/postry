// The Analytics page of /admin (owner only): the target simulator, progress
// against the saved target, and what sells best. Every number comes from op
// "analytics" (Code.gs adminAnalytics_), which checks the owner on the server:
// staff never receive costs, profit or ad spend. The maths is in
// src/lib/analytics.js (tested); this file only draws it.

import { money, signedMoney, pct, marginTone, periodRange, dayLabel, addDays } from '../lib/owner.js';
import { hBars, miniBar, shareLine } from '../lib/charts.js';
import {
  SIM_GROUPS, SIM_LABELS, simInputs, simulate, scenarios, levers, setShare, pace,
  posterStats, bundleStats, packTrend, sourceStats, cityStats, insights, visitStats, MIN_ORDERS,
} from '../lib/analytics.js';
import { swap, plural } from './admin-ui.js';
import { bindTips } from './admin-profit.js';

const PERIODS = [['7d', '7 days'], ['30d', '30 days'], ['month', 'This month'], ['last', 'Last month'], ['custom', 'Custom']];
const LEVELS = [['source', 'Source'], ['campaign', 'Campaign'], ['content', 'Ad'], ['landing', 'Landing page'], ['lang', 'Language']];
const POSTER_SEGS = [['top', 'Top 10'], ['bottom', 'Bottom 10'], ['categories', 'Categories'], ['never', 'Never sold']];
const TAB_KEY = 'postry-an-tab';
const PAGE = { never: 40, cities: 15 };

let tab = (() => { try { return localStorage.getItem(TAB_KEY) === 'sells' ? 'sells' : 'target'; } catch { return 'target'; } })();
let period = '30d';
let custom = { from: '', to: '' };
let data = null;
let asked = '';
let loading = false;
let failed = '';
let width = 0;
// Simulator
let inp = null;      // the inputs (src/lib/analytics.js simInputs)
let goal = null;     // { kind, value, from, to }
let saving = false;
// What sells
let posterSeg = 'top';
let level = 'source';
const visitPick = { lp: '', v: '', lang: '' };
const LANG_NAMES = { fr: 'French', en: 'English', ar: 'Darija' };
const sorts = {
  posters: { key: 'profit', dir: -1 }, sources: { key: 'profit', dir: -1 }, cities: { key: 'orders', dir: -1 }, bundles: { key: 'n', dir: -1 },
};
const shown = { never: PAGE.never, cities: PAGE.cities };

export function forgetAnalytics() { data = null; asked = ''; failed = ''; inp = null; goal = null; }
export const refreshAnalytics = () => { asked = ''; };

const todayKey = () => new Date(Date.now() + 3600e3).toISOString().slice(0, 10); // Morocco: UTC+1
const rangeNow = () => periodRange(period, data?.today || todayKey(), custom);
const keyOfRange = (r) => `${r.from}|${r.to}`;
const esc0 = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const daysIn = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 864e5) + 1;
const monthDaysOf = (k) => { const [y, m] = k.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
const monthOf = (k) => ({ from: `${k.slice(0, 8)}01`, to: `${k.slice(0, 8)}${String(monthDaysOf(k)).padStart(2, '0')}` });
const int = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });
const one = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 1 });

async function fetchAnalytics(ctx) {
  const r = rangeNow();
  const k = keyOfRange(r);
  if (loading || asked === k) return;
  loading = true; failed = ''; asked = k;
  ctx.rerender();
  try {
    data = await ctx.call('analytics', { from: r.from, to: r.to }, { timeout: 90000 });
    if (!inp) startSimulator();
    shown.never = PAGE.never; shown.cities = PAGE.cities;
  } catch (err) {
    failed = ctx.problem(err);
  } finally {
    loading = false;
    ctx.rerender();
  }
}

/** The goal and the inputs: the saved target when there is one, else this month and the last 30 days. */
function startSimulator() {
  const t = data.target;
  goal = t ? { kind: t.kind, value: t.value, from: t.from, to: t.to } : { kind: 'orders', value: 50, ...monthOf(data.today) };
  inp = inputsFor(goal, t?.assumptions);
}

function inputsFor(g, assumptions = null) {
  const base = simInputs(data.sim, { days: daysIn(g.from, g.to), monthDays: monthDaysOf(g.from), kind: g.kind, value: g.value });
  if (!assumptions) return base;
  const a = assumptions;
  return {
    ...base,
    mix: a.mix && Object.keys(a.mix).length ? { ...base.mix, ...a.mix } : base.mix,
    returnRate: a.returnRate ?? base.returnRate,
    adsPerOrder: a.adsPerOrder ?? base.adsPerOrder,
    fixedMonth: a.fixedMonth ?? base.fixedMonth,
    frame: a.frame ? { ...base.frame, ...a.frame } : base.frame,
  };
}

const syncGoal = () => {
  inp.kind = goal.kind;
  inp.value = goal.value;
  inp.days = daysIn(goal.from, goal.to);
  inp.monthDays = monthDaysOf(goal.from);
};

// ---------------------------------------------------------------- pieces

const empty = (text) => `<div class="chempty">${text}</div>`;

function card(id, title, hint, body, { wide = false, acts = '' } = {}) {
  return `<section class="sec sec--card chcard${wide ? ' chcard--wide' : ''}" aria-labelledby="an-${id}">
    <div class="chcard__head"><h2 class="sec__t" id="an-${id}">${title}${hint ? ` <span class="sec__hint">${hint}</span>` : ''}</h2>${acts}</div>
    ${body}
  </section>`;
}

function seg(label, items, current, attr) {
  return `<div class="seg an-seg" role="group" aria-label="${label}" data-keep-scroll="${attr}">${items.map(([k, l]) => `<button type="button" aria-pressed="${current === k}" data-${attr}="${k}">${l}</button>`).join('')}</div>`;
}

/** Sorts a copy; empty values (—) always last. */
function sorted(rows, s) {
  const v = (r) => r[s.key];
  return rows.slice().sort((a, b) => {
    const x = v(a);
    const y = v(b);
    if (x === null || x === undefined) return y === null || y === undefined ? 0 : 1;
    if (y === null || y === undefined) return -1;
    if (typeof x === 'string') return x.localeCompare(y) * s.dir;
    return (x - y) * s.dir;
  });
}

function th(table, key, label, num = true) {
  const s = sorts[table];
  return `<th scope="col"${num ? ' class="num"' : ''} aria-sort="${s.key === key ? (s.dir > 0 ? 'ascending' : 'descending') : 'none'}">
    <button type="button" data-an-sort="${table}:${key}">${label}${s.key === key ? (s.dir > 0 ? ' ↑' : ' ↓') : ''}</button></th>`;
}

const rateCell = (v, bad = false) => (v === null || v === undefined ? '<span class="muted">—</span>' : `<span class="${bad ? 'bad' : ''}">${pct(v)}</span>`);
const profitCell = (v, missing = false, max = 0) => (v === null || v === undefined
  ? '<span class="flag" title="Some costs are missing in Settings">Costs missing</span>'
  : `<span class="${v < 0 ? 'bad' : ''}">${signedMoney(v)}</span>${missing ? ' <span class="flag" title="Some orders have missing costs">?</span>' : ''}${max ? miniBar(v, max, v < 0 ? 'bad' : 'good') : ''}`);

// ---------------------------------------------------------------- target: progress

const TONE_WORD = { good: 'On pace', ok: 'Slightly behind', bad: 'Behind' };

function progressBar(label, p, unit, fmt) {
  if (!p) return '';
  const word = p.reached ? 'Reached ✓' : p.finished ? 'Ended' : TONE_WORD[p.tone] || 'Not started';
  const needText = p.reached ? 'Target reached.'
    : p.left === 0 ? `Ended at ${fmt(p.done)} of ${fmt(p.goal)}.`
    : `You need <b>${fmt(p.need)}${unit}</b> a day${p.now === null ? '' : `; you’re at <b>${fmt(p.now)}${unit}</b>`}.`;
  return `<div class="anbar anbar--${p.reached ? 'good' : p.tone || 'none'}">
    <div class="anbar__top"><span class="anbar__l">${label}</span><span class="anbar__v num"><b>${fmt(p.done)}</b> / ${fmt(p.goal)}</span><span class="anbar__tag">${word}</span></div>
    <div class="anbar__track" role="progressbar" aria-label="${label}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(p.share * 100)}"><i style="width:${(p.share * 100).toFixed(1)}%"></i><span class="anbar__pace" style="left:${Math.min(100, (p.elapsed / p.days) * 100).toFixed(1)}%" title="Where you should be today"></span></div>
    <p class="anbar__s">${needText}</p>
  </div>`;
}

function progressCard() {
  const t = data.target;
  const pr = data.progress;
  if (!t || !pr) {
    return card('pg', 'Progress', '', `<p class="sub">No target saved yet. Set one below and press <b>Save target</b>: this card then tracks it day by day.</p>`, { wide: true });
  }
  // The other goal (profit for an orders target, orders for a profit target) from the target's own assumptions.
  const tIn = inputsFor({ kind: t.kind, value: t.value, from: t.from, to: t.to }, t.assumptions);
  const sim = simulate(data.sim, tIn);
  const goalOrders = t.kind === 'orders' ? t.value : sim.orders;
  const goalProfit = t.kind === 'profit' ? t.value : sim.profit;
  const po = goalOrders ? pace({ kind: 'orders', value: goalOrders }, pr) : null;
  const pp = goalProfit > 0 ? pace({ kind: 'profit', value: goalProfit }, pr) : null;
  const left = pr.finished ? 'Ended' : pr.elapsed === 0 ? `Starts ${esc0(dayLabel(t.from))}` : `${plural(pr.left, 'day')} left`;
  return card('pg', 'Progress', `${esc0(dayLabel(t.from, true))} – ${esc0(dayLabel(t.to, true))} · ${left}`, `
    <div class="anprog">
      ${progressBar('Orders', po, ' orders', (v) => one.format(v))}
      ${pp ? progressBar('Profit', pp, '', (v) => `${int.format(v)} MAD`) : `<p class="sub">At this target the simulator expects ${signedMoney(goalProfit)}: no profit bar to track.</p>`}
    </div>
    <p class="sub">Orders: confirmed or further, placed in the period. Profit: delivered and returned orders so far, after ads and expenses. The mark on each bar is where you should be today.${t.kind === 'orders' ? ' The profit goal is what the simulator expects for this many orders.' : ' The orders goal is what the simulator says you need for this profit.'}</p>`, { wide: true });
}

// ---------------------------------------------------------------- target: simulator

const r1 = (n) => Math.round(n * 10) / 10;

function mixSum() {
  const total = SIM_GROUPS.reduce((n, g) => n + (Number(inp.mix[g]) || 0), 0);
  const ok = Math.abs(total - 100) < 0.5; // rounding of the shares
  return `<span class="num ${ok ? '' : 'an-warn'}">${ok ? '100' : one.format(total)}%</span>${ok ? '' : ' <span class="sub">not 100%: the shares are scaled to 100</span>'}`;
}

function inputsBlock(esc) {
  const s = data.sim;
  const g = s.groups;
  const frame0 = s.frame.A4 || 30;
  const field = (key, label, value, { step = 1, min = 0, max = 100000, suffix = '' } = {}) =>
    `<label class="lbl an-f"><span>${label}</span><span class="an-f__in"><input class="input num" type="number" inputmode="decimal" min="${min}" max="${max}" step="${step}" value="${esc(String(value))}" data-an-in="${key}" data-f="an:${key}" />${suffix ? `<span class="an-f__suf">${suffix}</span>` : ''}</span></label>`;
  const slider = (key, label, value, min, max, out) => `<div class="an-sl">
      <label class="an-sl__l" for="an-${key}"><span>${label}</span><output class="num" data-an-out="${key}">${out}</output></label>
      <input type="range" id="an-${key}" min="${min}" max="${max}" step="1" value="${esc(String(value))}" data-an-in="${key}" data-f="an:sl:${key}" />
    </div>`;
  const adsMax = Math.max(150, Math.ceil((inp.adsPerOrder * 2) / 10) * 10);
  return `<div class="an-inputs">
    <fieldset class="an-fs"><legend>Order mix <span class="sub">% of orders · ${s.example ? 'example' : 'last 30 days'}</span></legend>
      <div class="an-mix">${SIM_GROUPS.map((k) => field(`mix:${k}`, `${SIM_LABELS[k]}${g[k].n ? ` <span class="sub">${g[k].n}</span>` : ''}`, inp.mix[k], { step: 0.1, max: 100, suffix: '%' })).join('')}</div>
      <p class="an-mixsum">Total <span data-an-mixsum>${mixSum()}</span></p>
    </fieldset>
    <fieldset class="an-fs"><legend>What if</legend>
      ${slider('returnRate', 'Return rate', inp.returnRate, 0, 60, `${one.format(inp.returnRate)}%`)}
      ${slider('pack', '3-packs in the mix', inp.mix.a4x3, 0, 100, `${one.format(inp.mix.a4x3)}%`)}
      ${slider('adsPerOrder', 'Ad cost per order', inp.adsPerOrder, 0, adsMax, `${int.format(inp.adsPerOrder)} MAD`)}
      ${slider('frameA4', 'Frame price (A4; A3 and A5 follow)', inp.frame.A4, Math.max(1, Math.round(frame0 * 0.4)), Math.round(frame0 * 2), frameText())}
    </fieldset>
    <fieldset class="an-fs"><legend>Costs</legend>
      <div class="an-mix">
        ${field('returnRate', 'Return rate', inp.returnRate, { step: 0.5, max: 100, suffix: '%' })}
        ${field('adsPerOrder', 'Ads per order', inp.adsPerOrder, { step: 1, suffix: 'MAD' })}
        ${field('frame:A4', 'A4 frame', inp.frame.A4, { suffix: 'MAD' })}
        ${field('frame:A3', 'A3 frame', inp.frame.A3, { suffix: 'MAD' })}
        ${field('frame:A5', 'A5 frame (Iris)', inp.frame.A5, { suffix: 'MAD' })}
        ${field('fixedMonth', 'Fixed expenses / month', inp.fixedMonth, { step: 10, suffix: 'MAD' })}
      </div>
    </fieldset>
    <button class="btn btn--ghost btn--sm" type="button" data-an-reset>Reset to my data</button>
  </div>`;
}

const frameText = () => `A4 ${int.format(inp.frame.A4)} · A3 ${int.format(inp.frame.A3)} · A5 ${int.format(inp.frame.A5)} MAD`;

function resultsBlock() {
  const r = simulate(data.sim, inp);
  if (r.impossible) {
    return `<div class="an-res"><div class="notice notice--bad" role="status"><p>Each order loses <b>${money(-r.perOrder.afterAds)}</b> after ads, so no number of orders reaches this profit. Lower the ad cost per order or the returns, or sell more 3-packs.</p></div></div>`;
  }
  const tone = marginTone(r.margin);
  const head = inp.kind === 'profit'
    ? `You need <b>${plural(r.orders, 'order')}</b> to make ${money(inp.value)} profit.`
    : `<b>${plural(r.orders, 'order')}</b> would leave you <b class="${r.profit < 0 ? 'bad' : ''}">${signedMoney(r.profit)}</b>.`;
  const t = (label, value, sub = '', cls = '') => `<div class="an-t${cls ? ` ${cls}` : ''}"><span class="an-t__l">${label}</span><span class="an-t__v num">${value}</span>${sub ? `<span class="an-t__s">${sub}</span>` : ''}</div>`;
  const lv = levers(data.sim, inp);
  const top = lv[0];
  return `<div class="an-res">
    <p class="an-head">${head}</p>
    <div class="an-ts">
      ${t('Profit', signedMoney(r.profit), `${pct(r.margin)} margin`, `an-t--big an-t--${tone || 'none'}`)}
      ${t('Money collected', money(r.revenue), `${r.delivered} delivered · ${r.returned} returned`)}
      ${t('Order costs', money(r.costs), 'print, frames, packaging, delivery')}
      ${t('Ads', money(r.ads), `${money(inp.adsPerOrder)} per order`)}
      ${t('Fixed expenses', money(r.fixed), `${plural(inp.days, 'day')}`)}
      ${t('Profit per order', r.profitPerOrder === null ? '—' : signedMoney(r.profitPerOrder), 'after ads and fixed')}
      ${t('Orders per day', one.format(r.ordersPerDay), `over ${plural(inp.days, 'day')}`)}
      ${t('Ad budget per day', money(r.adsPerDay), r.adsPerDayUsd === null ? '' : `≈ $${one.format(r.adsPerDayUsd)}`)}
      ${t('Frames to buy', `${r.frames.A4 + r.frames.A3 + r.frames.A5}`, `A4 ${r.frames.A4} · A3 ${r.frames.A3} · A5 ${r.frames.A5}`)}
    </div>
    ${top ? `<div class="plines an-lever"><p><b>What matters most:</b> ${esc0(top.text)} adds <b>${signedMoney(top.gain)}</b>.</p>${lv.length > 1 ? `<ul class="an-levers">${lv.slice(1).map((x) => `<li>${esc0(x.text)}: <b class="num">${signedMoney(x.gain)}</b></li>`).join('')}</ul>` : ''}</div>` : ''}
  </div>`;
}

function compareBlock() {
  const list = scenarios(data.sim, inp);
  if (!list.length) return '';
  const row = (label, fn, cls = () => '') => `<tr><th scope="row">${label}</th>${list.map((x) => `<td class="num${x.factor === 1 ? ' is-you' : ''} ${cls(x)}">${fn(x)}</td>`).join('')}</tr>`;
  return `<div class="an-cmp">
    <h3 class="an-h3">Compare <span class="sub">half, your target, double · same mix and costs</span></h3>
    <div class="stable" data-keep-scroll="ancmp"><table class="stbl an-cmpt">
      <thead><tr><th scope="col"></th>${list.map((x) => `<th scope="col" class="num${x.factor === 1 ? ' is-you' : ''}">${x.factor === 1 ? 'Your target' : `×${x.factor}`}<span class="an-cmpt__n">${plural(x.orders, 'order')}</span></th>`).join('')}</tr></thead>
      <tbody>
        ${row('Profit', (x) => signedMoney(Math.round(x.profit)), (x) => (x.profit < 0 ? 'bad' : 'an-strong'))}
        ${row('Margin', (x) => pct(x.margin))}
        ${row('Money collected', (x) => money(Math.round(x.revenue)))}
        ${row('Order costs', (x) => money(Math.round(x.costs)))}
        ${row('Ads', (x) => money(Math.round(x.ads)))}
        ${row('Profit per order', (x) => (x.profitPerOrder === null ? '—' : signedMoney(x.profitPerOrder)))}
        ${row('Orders per day', (x) => one.format(x.ordersPerDay))}
        ${row('Ad budget per day', (x) => money(x.adsPerDay))}
      </tbody>
    </table></div>
  </div>`;
}

function simulatorCard(esc) {
  const s = data.sim;
  const src = s.example
    ? `<div class="notice" role="status"><p><b>Example numbers.</b> Fewer than ${MIN_ORDERS} orders in the last 30 days (${s.orders} so far), so the mix${s.returnRateFrom === 'example' ? ', the return rate' : ''}${s.adsFrom === 'example' ? ' and the ads per order' : ''} start from an example. Prices and costs are your real Settings. Change anything to match what you expect.</p></div>`
    : `<p class="sub">Starting numbers from your last 30 days: ${plural(s.orders, 'order')}${s.returnRateFrom === 'example' ? '; the return rate is an example until 10 orders are delivered or returned' : ''}${s.adsFrom === 'example' ? '; ads per order is an example until ad spend is in Expenses' : ''}. Prices and costs come from Settings.</p>`;
  const r = goal;
  return card('sim', 'Target simulator', '', `
    <div class="an-goal">
      <div class="seg" role="group" aria-label="Goal">${[['orders', 'Orders'], ['profit', 'Profit']].map(([k, l]) => `<button type="button" aria-pressed="${goal.kind === k}" data-an-kind="${k}">${l}</button>`).join('')}</div>
      <label class="lbl an-goal__v"><span>${goal.kind === 'profit' ? 'Profit to make' : 'Orders to send'}</span><span class="an-f__in"><input class="input num" type="number" inputmode="numeric" min="1" step="${goal.kind === 'profit' ? 100 : 1}" value="${esc(String(goal.value))}" data-an-goal data-f="an:goal" /><span class="an-f__suf">${goal.kind === 'profit' ? 'MAD' : 'orders'}</span></span></label>
      <label class="lbl"><span>From</span><input class="input" type="date" value="${esc(r.from)}" data-an-gdate="from" data-f="an:gfrom" /></label>
      <label class="lbl"><span>To</span><input class="input" type="date" value="${esc(r.to)}" data-an-gdate="to" data-f="an:gto" /></label>
      <button class="btn btn--gold btn--sm an-goal__save" type="button" data-an-save${saving ? ' disabled' : ''}>${saving ? 'Saving…' : 'Save target'}</button>
    </div>
    ${src}
    ${s.missing?.length ? `<div class="notice notice--bad" role="status"><p>Some costs are not set: ${esc(s.missing.join(', '))}. They count as 0 here until you set them. <a href="/admin/orders/?view=settings" data-nav>Open Settings</a></p></div>` : ''}
    <div class="an-sim">
      ${inputsBlock(esc)}
      <div class="an-out" data-an-results aria-live="polite">${resultsBlock()}</div>
    </div>
    <div data-an-compare>${compareBlock()}</div>
    <p class="sub">An order here is one sent to the customer: delivered or returned. Returned orders keep the advance if one was paid, and cost print, frame and packaging (no delivery). Ads and fixed expenses are spread over the period.</p>`, { wide: true });
}

function targetTab(esc) {
  return `<div class="chgrid">${progressCard()}${simulatorCard(esc)}${savedList()}</div>`;
}

function savedList() {
  const list = data.targets || [];
  if (!list.length) return '';
  return card('tg', 'Saved targets', 'the Targets tab of the sheet', `<ul class="an-saved">${list.map((t) => `<li${data.target?.id === t.id ? ' class="is-on"' : ''}>
    <span class="num">${esc0(dayLabel(t.from, true))} – ${esc0(dayLabel(t.to, true))}</span>
    <b class="num">${t.kind === 'profit' ? money(t.value) : plural(t.value, 'order')}</b>
    <span class="sub">${data.target?.id === t.id ? 'tracked' : esc0(t.id)}</span></li>`).join('')}</ul>`, { wide: true });
}

// ---------------------------------------------------------------- what sells

function insightsCard() {
  const list = insights(data.orders, data.ads);
  return `<section class="sec sec--card an-ins" aria-labelledby="an-ins">
    <h2 class="sec__t" id="an-ins">Insights <span class="sec__hint">from this period</span></h2>
    ${list.length ? `<ul class="an-ins__list">${list.map((x) => `<li class="an-ins__i an-ins__i--${x.tone}"><span class="an-ins__ico" aria-hidden="true">${x.tone === 'bad' ? '!' : '↗'}</span><span>${esc0(x.text)}</span></li>`).join('')}</ul>`
      : `<p class="sub">Not enough data yet: a finding shows once at least ${MIN_ORDERS} orders are behind it (${plural(data.orders.length, 'order')} in this period).</p>`}
  </section>`;
}

function summary() {
  const o = data.orders;
  const del = o.filter((x) => x.final === 'Delivered').length;
  const ret = o.filter((x) => x.final === 'Returned').length;
  const way = o.length - del - ret;
  const rev = o.reduce((n, x) => n + (x.revenue || 0), 0);
  const known = o.filter((x) => x.profit !== null && x.profit !== undefined);
  const prof = known.reduce((n, x) => n + x.profit, 0);
  const ads = data.ads.reduce((n, a) => n + a.mad, 0);
  return `<div class="kpis an-kpis">
    <div class="kpi"><span class="kpi__l">Orders</span><span class="kpi__v num">${o.length}</span><span class="kpi__s">${del} delivered · ${ret} returned · ${way} on the way</span></div>
    <div class="kpi"><span class="kpi__l">Revenue</span><span class="kpi__v num">${money(rev)}</span><span class="kpi__s">on the way: as if delivered</span></div>
    <div class="kpi"><span class="kpi__l">Profit before ads</span><span class="kpi__v num ${prof < 0 ? 'bad' : ''}">${signedMoney(prof)}</span><span class="kpi__s">${known.length < o.length ? `${o.length - known.length} with missing costs` : 'order costs only'}</span></div>
    <div class="kpi"><span class="kpi__l">Ad spend</span><span class="kpi__v num">${money(ads)}</span><span class="kpi__s">Expenses in Ads</span></div>
    <div class="kpi"><span class="kpi__l">Profit after ads</span><span class="kpi__v num ${prof - ads < 0 ? 'bad' : ''}">${signedMoney(prof - ads)}</span><span class="kpi__s">before other expenses</span></div>
  </div>`;
}

function postersCard(esc, w) {
  const p = posterStats(data.orders, data.products);
  const acts = seg('Posters', POSTER_SEGS, posterSeg, 'an-pseg');
  if (posterSeg === 'never') {
    const list = p.never;
    const body = list.length ? `<ul class="an-never">${list.slice(0, shown.never).map((x) => `<li><span dir="auto">${esc(x.name)}</span><span class="sub">${esc(x.category || '')}</span></li>`).join('')}</ul>
      ${list.length > shown.never ? `<p><button class="btn btn--ghost btn--sm" type="button" data-an-more="never">Show ${Math.min(PAGE.never, list.length - shown.never)} more</button></p>` : ''}`
      : empty('Every active poster sold at least once in this period.');
    return card('ps', 'What sells best', `${plural(list.length, 'active poster')} with no order in this period`, body, { wide: true, acts });
  }
  const rows = posterSeg === 'categories' ? p.categories : posterSeg === 'bottom' ? p.bottom : p.top;
  if (!rows.length) return card('ps', 'What sells best', '', empty('No orders in this period.'), { wide: true, acts });
  const list = sorted(rows, sorts.posters);
  const max = Math.max(0, ...rows.map((r) => Math.abs(r.profit || 0)));
  const cat = posterSeg === 'categories';
  const chart = cat ? `<div class="chcard__plot" data-keep-scroll="anpc">${hBars(rows.slice(0, 12).map((x) => ({
    label: x.name, value: x.profit ?? 0, text: x.profit === null ? 'costs missing' : signedMoney(x.profit), tone: (x.profit ?? 0) < 0 ? 'bad' : '',
    tip: [x.name, `Profit ${x.profit === null ? 'costs missing' : signedMoney(x.profit)}`, `Revenue ${money(x.revenue)}`, `${plural(x.orders, 'order')} · ${plural(x.units, 'print')}`, x.returnRate === null ? '' : `Returns ${pct(x.returnRate)}`],
  })), w, { valW: 96 })}</div>` : '';
  return card('ps', 'What sells best', posterSeg === 'bottom' ? 'least profit first · tap a column to sort' : 'by profit · tap a column to sort', `${chart}
    <div class="stable" data-keep-scroll="anpt"><table class="stbl">
      <thead><tr>${th('posters', 'name', cat ? 'Category' : 'Poster', false)}${cat ? '' : th('posters', 'category', 'Category', false)}${th('posters', 'orders', 'Orders')}${th('posters', 'units', 'Units')}${th('posters', 'a4', 'A4 / A3')}${th('posters', 'revenue', 'Revenue')}${th('posters', 'profit', 'Profit')}${th('posters', 'returnRate', 'Returns')}</tr></thead>
      <tbody>${list.map((x) => `<tr>
        <th scope="row" dir="auto">${esc(x.name || '(no name)')}</th>
        ${cat ? '' : `<td dir="auto" class="muted">${esc(x.category)}</td>`}
        <td class="num">${x.orders}</td><td class="num">${x.units}</td>
        <td class="num">${x.a4} / ${x.a3}</td>
        <td class="num">${money(x.revenue)}</td>
        <td class="num">${profitCell(x.profit, false, max)}</td>
        <td class="num">${rateCell(x.returnRate, x.returnRate >= 25)}</td>
      </tr>`).join('')}</tbody></table></div>
    <p class="sub">A poster’s revenue and profit are its share of each order (by its price; frames and printing by size; packaging and delivery by quantity). Orders on their way count as if delivered.</p>`, { wide: true, acts });
}

function bundlesCard(w) {
  const b = bundleStats(data.orders);
  const any = b.some((x) => x.n);
  const r = rangeNow();
  const trend = packTrend(data.orders, r.from, r.to);
  const maxShare = Math.max(0, ...b.map((x) => x.share || 0));
  const list = sorted(b, sorts.bundles);
  const body = any ? `<div class="stable" data-keep-scroll="anbt"><table class="stbl">
      <thead><tr>${th('bundles', 'label', 'What’s inside', false)}${th('bundles', 'n', 'Orders')}${th('bundles', 'share', 'Share')}${th('bundles', 'aov', 'Avg order')}${th('bundles', 'profitPerOrder', 'Profit / order')}${th('bundles', 'returnRate', 'Returns')}</tr></thead>
      <tbody>${list.map((x) => `<tr class="${x.n ? '' : 'is-none'}">
        <th scope="row">${x.label}</th>
        <td class="num">${x.n}</td>
        <td class="num">${x.share === null ? '—' : pct(x.share)}${miniBar(x.share || 0, maxShare)}</td>
        <td class="num">${x.aov === null ? '—' : money(x.aov)}</td>
        <td class="num">${x.profitPerOrder === null ? '—' : `<span class="${x.profitPerOrder < 0 ? 'bad' : ''}">${signedMoney(x.profitPerOrder)}</span>`}</td>
        <td class="num">${rateCell(x.returnRate, x.returnRate >= 25)}</td>
      </tr>`).join('')}</tbody></table></div>
    <h3 class="an-h3">3-packs over time <span class="sub">share of orders with 3 or more A4 posters, per ${trend.unit}</span></h3>
    <div class="chcard__plot" data-keep-scroll="anbtr">${trend.points.some((p) => p.share !== null) ? shareLine(trend.points, trend.unit, w, w < 500 ? 180 : 200) : empty('No orders to chart.')}</div>
    <p class="chleg"><span class="chleg__i chleg__i--line"></span>3+ A4 share of orders</p>`
    : empty('No orders in this period.');
  return card('bd', 'Bundles', 'orders grouped by what’s inside', body, { wide: true });
}

function sourcesCard(esc) {
  const rows = sourceStats(data.orders, data.ads, level);
  const acts = seg('Group by', LEVELS, level, 'an-level');
  if (!rows.length) return card('sr', 'Sources', '', empty('No orders or ad spend in this period.'), { wide: true, acts });
  const withAds = ['source', 'campaign', 'content'].includes(level);
  const list = sorted(rows, sorts.sources);
  const max = (k) => Math.max(0, ...rows.map((r) => Math.abs(r[k] || 0)));
  const mx = { revenue: max('revenue'), ads: max('ads'), profit: max('profit') };
  const name = (k) => esc(k.replace(/ \/ \(none\)/g, ' / —'));
  return card('sr', 'Sources', `ranked by profit${withAds ? ', after ads' : ', before ads'} · tap a column to sort`, `
    <div class="stable" data-keep-scroll="anst"><table class="stbl">
      <thead><tr>${th('sources', 'key', LEVELS.find((l) => l[0] === level)[1], false)}${th('sources', 'orders', 'Orders')}${th('sources', 'deliveredPct', 'Delivered')}${th('sources', 'revenue', 'Revenue')}${withAds ? `${th('sources', 'ads', 'Ad spend')}${th('sources', 'roas', 'ROAS')}${th('sources', 'costPerDelivered', 'Ads / delivered')}` : ''}${th('sources', 'profit', 'Profit')}</tr></thead>
      <tbody>${list.map((x) => `<tr class="${x.loss ? 'is-loss' : ''}">
        <th scope="row" dir="auto">${name(x.key)}${x.loss ? ' <span class="flag flag--bad">Losing money</span>' : ''}</th>
        <td class="num">${x.orders}</td>
        <td class="num">${rateCell(x.deliveredPct)}</td>
        <td class="num">${money(x.revenue)}${miniBar(x.revenue, mx.revenue)}</td>
        ${withAds ? `<td class="num">${money(x.ads)}${miniBar(x.ads, mx.ads, 'ads')}</td>
        <td class="num">${x.roas === null ? '—' : `${x.roas}×`}</td>
        <td class="num">${x.costPerDelivered === null ? '—' : money(x.costPerDelivered)}</td>` : ''}
        <td class="num">${profitCell(x.profit, x.missing, mx.profit)}</td>
      </tr>`).join('')}</tbody></table></div>
    <p class="sub">${withAds
      ? 'Ad spend comes from Expenses (category Ads) and is linked by its Platform / campaign / ad, e.g. “Meta / winter-sale / story-1” (“·” works too). Ads that name no platform show as “Not linked”.'
      : 'Landing pages and languages have no ad spend of their own: profit here is before ads.'} Delivered: of the orders that are delivered or returned.</p>`, { wide: true, acts });
}

/** The photo gift ad pages: visits -> editor -> orders, for one page, version and language or all of them. */
function visitsCard(esc, w) {
  const title = 'Photo gift ad pages';
  if (!data.visits) return card('vs', title, '', empty('Paste the latest Code.gs in Apps Script to count the visits of these pages.'), { wide: true });
  const s = visitStats(data.visits, visitPick);
  if (!s.pages.length) return card('vs', title, 'visits → editor → orders', empty('No visit in this period.'), { wide: true });
  const select = (key, label, list) => `<label class="lbl"><span>${label}</span><select class="input" data-an-visit="${key}" data-f="an:v:${key}">${[['', 'All'], ...list].map(([v, l]) => `<option value="${esc(v)}"${visitPick[key] === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
  return card('vs', title, 'visits → editor → orders', `
    <div class="an-vis">${select('lp', 'Page', s.pages.map((p) => [p, p]))}${select('v', 'Version (?v=)', [['a', 'A'], ['b', 'B']])}${select('lang', 'Language', Object.entries(LANG_NAMES))}</div>
    ${hBars([...s.bars, { label: 'Orders in the sheet', n: s.orders, pct: s.bars[0].n ? (s.orders / s.bars[0].n) * 100 : null, tone: 'good' }].map((b) => ({ label: b.label, value: b.n, tone: b.tone, text: `${int.format(b.n)}${b.pct === null ? '' : ` · ${one.format(b.pct)}%`}` })), w, { valW: 110 })}
    <div class="stable" data-keep-scroll="anvs"><table class="stbl">
      <thead><tr><th scope="col">Page</th><th scope="col">Version</th><th scope="col">Language</th><th scope="col" class="num">Visits</th><th scope="col" class="num">Editor</th><th scope="col" class="num">In cart</th><th scope="col" class="num">Orders</th><th scope="col" class="num">Orders / visits</th></tr></thead>
      <tbody>${s.rows.map((x) => `<tr><th scope="row">${esc(x.lp)}</th><td>${esc(x.v.toUpperCase())}</td><td>${esc(LANG_NAMES[x.lang] || x.lang)}</td>
        <td class="num">${int.format(x.visits)}</td><td class="num">${int.format(x.editor)}</td><td class="num">${int.format(x.cart)}</td><td class="num">${int.format(x.orders)}</td><td class="num">${rateCell(x.orderPct)}</td></tr>`).join('')}</tbody></table></div>
    <p class="sub">Each step counts once per visit. Orders: every order placed from the page, new ones too, without Test. Your own visits with ?preview are not counted.</p>`, { wide: true });
}

function citiesCard(esc) {
  const c = cityStats(data.orders);
  if (!c.list.length) return card('ct', 'Cities', '', empty('No orders in this period.'), { wide: true });
  const list = sorted(c.list, sorts.cities);
  return card('ct', 'Cities', `all cities return ${pct(c.overall)} · tap a column to sort`, `
    <div class="stable" data-keep-scroll="anct"><table class="stbl">
      <thead><tr>${th('cities', 'name', 'City', false)}${th('cities', 'orders', 'Orders')}${th('cities', 'deliveredPct', 'Delivered')}${th('cities', 'returned', 'Returns')}${th('cities', 'returnRate', 'Return rate')}</tr></thead>
      <tbody>${list.slice(0, shown.cities).map((x) => `<tr>
        <th scope="row" dir="auto">${esc(x.name)}${x.high ? ' <span class="flag flag--bad">Many returns</span>' : ''}</th>
        <td class="num">${x.orders}</td>
        <td class="num">${rateCell(x.deliveredPct)}</td>
        <td class="num">${x.returned}</td>
        <td class="num">${rateCell(x.returnRate, x.high)}</td>
      </tr>`).join('')}</tbody></table></div>
    ${list.length > shown.cities ? `<p><button class="btn btn--ghost btn--sm" type="button" data-an-more="cities">Show ${Math.min(PAGE.cities, list.length - shown.cities)} more</button></p>` : ''}
    <p class="sub">“Many returns”: at least 5 orders delivered or returned, and a return rate of 25% or 1.5× the average.</p>`, { wide: true });
}

function periodBar(esc) {
  const r = rangeNow();
  return `<div class="pfbar">
    <div class="seg pfbar__seg" role="group" aria-label="Period" data-keep-scroll="anper">${PERIODS.map(([k, l]) => `<button type="button" aria-pressed="${period === k}" data-an-period="${k}">${l}</button>`).join('')}</div>
    ${period === 'custom' ? `<span class="pfbar__dates">
      <label class="sr" for="an-from">From</label><input class="input" type="date" id="an-from" data-f="an:from" data-an-date="from" value="${esc(custom.from || r.from)}" max="${esc(todayKey())}" />
      <span aria-hidden="true">–</span>
      <label class="sr" for="an-to">To</label><input class="input" type="date" id="an-to" data-f="an:to" data-an-date="to" value="${esc(custom.to || r.to)}" max="${esc(todayKey())}" /></span>` : `<span class="pfbar__range num">${esc(dayLabel(r.from, true))}${r.to !== r.from ? ` – ${esc(dayLabel(r.to, true))}` : ''}</span>`}
  </div>`;
}

function sellsTab(esc, w) {
  return `${periodBar(esc)}
    <p class="sub">Orders placed in the period that are delivered, returned or on their way (counted as if delivered). Test and cancelled orders are left out.</p>
    ${insightsCard()}
    ${summary()}
    <div class="chgrid">${postersCard(esc, w)}${bundlesCard(w)}${sourcesCard(esc)}${visitsCard(esc, w)}${citiesCard(esc)}</div>`;
}

/** @param {{ esc, svg, call, toast, problem, rerender }} ctx */
export function renderAnalytics(box, ctx) {
  const { esc, svg } = ctx;
  const r = rangeNow();
  if (keyOfRange(r) !== asked && !loading) queueMicrotask(() => fetchAnalytics(ctx));
  width = box.clientWidth || width || 1000;
  const head = `
    <div class="head">
      <div><h1 class="head__title">Analytics</h1><p class="head__sub">Only you see this page. Set a target, try what-ifs, and see what sells best.</p></div>
      <div class="head__acts">
        <a class="btn btn--ghost btn--sm" href="/admin/orders/?view=profit" data-nav>Profit</a>
        <button class="btn btn--ghost btn--sm" type="button" data-an-reload${loading ? ' disabled' : ''}>${svg('refresh', 16)}Refresh</button>
      </div>
    </div>
    <div class="seg an-tabs" role="tablist" aria-label="Analytics">${[['target', 'Target & simulator'], ['sells', 'What sells best']].map(([k, l]) => `<button type="button" role="tab" aria-selected="${tab === k}" aria-pressed="${tab === k}" data-an-tab="${k}">${l}</button>`).join('')}</div>`;
  if (!data) {
    swap(box, head + (failed
      ? `<div class="state state--error"><p class="state__title">Analytics did not load</p><p class="state__text">${esc(failed)}</p><button class="btn btn--ghost btn--sm" type="button" data-an-reload>Try again</button></div>`
      : '<div class="state"><p class="state__text">Reading the orders, costs and expenses…</p></div>'));
    return;
  }
  if (!inp) startSimulator();
  const pad = 34;
  const w = Math.max(280, Math.floor((width - pad) / 10) * 10);
  const stale = keyOfRange(r) !== asked || loading;
  swap(box, `${head}
    <div class="pf an${stale && tab === 'sells' ? ' is-loading' : ''}" aria-busy="${stale}">
      ${tab === 'target' ? targetTab(esc) : sellsTab(esc, w)}
    </div>`);
}

// ---------------------------------------------------------------- live edits

/** Redraws only the results, the comparison and the mix total, so the field being edited keeps focus. */
function patch(box) {
  box._html = ''; // the page now differs from its last full drawing: the next one redraws for sure
  const set = (sel, html) => { const el = box.querySelector(sel); if (el) el.innerHTML = html; };
  set('[data-an-results]', resultsBlock());
  set('[data-an-compare]', compareBlock());
  set('[data-an-mixsum]', mixSum());
  const out = (k, text) => { const el = box.querySelector(`[data-an-out="${k}"]`); if (el) el.textContent = text; };
  out('returnRate', `${one.format(inp.returnRate)}%`);
  out('pack', `${one.format(inp.mix.a4x3)}%`);
  out('adsPerOrder', `${int.format(inp.adsPerOrder)} MAD`);
  out('frameA4', frameText());
  // Keep every other control on the same value.
  const val = {
    returnRate: inp.returnRate, adsPerOrder: inp.adsPerOrder, pack: inp.mix.a4x3, frameA4: inp.frame.A4, fixedMonth: inp.fixedMonth,
    ...Object.fromEntries(SIM_GROUPS.map((g) => [`mix:${g}`, inp.mix[g]])),
    ...Object.fromEntries(['A4', 'A3', 'A5'].map((z) => [`frame:${z}`, inp.frame[z]])),
  };
  box.querySelectorAll('[data-an-in]').forEach((el) => {
    if (el === document.activeElement) return;
    const v = val[el.dataset.anIn];
    if (v !== undefined && String(el.value) !== String(v)) el.value = String(v);
  });
}

function onInput(key, raw) {
  const n = Number(String(raw).replace(',', '.'));
  if (!Number.isFinite(n) || n < 0) return false;
  if (key.startsWith('mix:')) inp.mix = { ...inp.mix, [key.slice(4)]: Math.min(100, n) };
  else if (key.startsWith('frame:')) inp.frame = { ...inp.frame, [key.slice(6)]: n };
  else if (key === 'pack') inp.mix = setShare(inp.mix, 'a4x3', n);
  else if (key === 'frameA4') {
    // A3 and A5 follow the A4 frame in the same proportion as today's prices.
    const base = data.sim.frame;
    const k = base.A4 ? n / base.A4 : 1;
    inp.frame = { A4: n, A3: Math.round((base.A3 || 0) * k), A5: Math.round((base.A5 || 0) * k) };
  } else if (key === 'returnRate') inp.returnRate = Math.min(100, r1(n));
  else if (key === 'adsPerOrder') inp.adsPerOrder = n;
  else if (key === 'fixedMonth') inp.fixedMonth = n;
  else return false;
  return true;
}

async function saveTarget(box, ctx) {
  if (saving) return;
  if (!(Number(goal.value) > 0)) { ctx.toast('Enter a goal above 0.'); return; }
  saving = true;
  ctx.rerender();
  try {
    const assumptions = { mix: inp.mix, returnRate: inp.returnRate, adsPerOrder: inp.adsPerOrder, fixedMonth: inp.fixedMonth, frame: inp.frame };
    await ctx.call('targetSave', { target: { ...goal, assumptions } }, { write: true });
    ctx.toast('Target saved in the Targets tab.');
    asked = '';
    const keep = { inp, goal };
    data = await ctx.call('analytics', { ...rangeNow() }, { timeout: 90000 });
    asked = keyOfRange(rangeNow());
    ({ inp, goal } = keep);
  } catch (err) {
    ctx.toast(ctx.problem(err));
  } finally {
    saving = false;
    ctx.rerender();
  }
}

/** @param {() => { call, problem, rerender, toast }} getCtx */
export function bindAnalytics(box, getCtx) {
  bindTips(box);
  box.addEventListener('click', (e) => {
    const ctx = getCtx();
    const t = e.target;
    if (t.closest('[data-tip]') && e.pointerType !== 'mouse') return;
    const tb = t.closest('[data-an-tab]');
    if (tb) {
      tab = tb.dataset.anTab;
      try { localStorage.setItem(TAB_KEY, tab); } catch {}
      ctx.rerender();
      return;
    }
    const per = t.closest('[data-an-period]');
    if (per) {
      period = per.dataset.anPeriod;
      if (period === 'custom' && !custom.from) custom = periodRange('30d', data?.today || todayKey());
      ctx.rerender();
      return;
    }
    if (t.closest('[data-an-reload]')) { asked = ''; failed = ''; ctx.rerender(); return; }
    const kind = t.closest('[data-an-kind]');
    if (kind && inp) {
      if (goal.kind !== kind.dataset.anKind) {
        // Keep the same plan: switching to profit starts from the profit these orders make, and back.
        const r = simulate(data.sim, inp);
        goal.kind = kind.dataset.anKind;
        goal.value = goal.kind === 'profit' ? Math.max(100, Math.round((r.profit || 1000) / 100) * 100) : Math.max(1, r.orders || 50);
        syncGoal();
        ctx.rerender();
      }
      return;
    }
    if (t.closest('[data-an-save]')) { saveTarget(box, ctx); return; }
    if (t.closest('[data-an-reset]')) {
      inp = inputsFor(goal);
      ctx.rerender();
      return;
    }
    const ps = t.closest('[data-an-pseg]');
    if (ps) {
      posterSeg = ps.dataset.anPseg;
      sorts.posters = { key: 'profit', dir: posterSeg === 'bottom' ? 1 : -1 };
      ctx.rerender();
      return;
    }
    const lv = t.closest('[data-an-level]');
    if (lv) { level = lv.dataset.anLevel; ctx.rerender(); return; }
    const so = t.closest('[data-an-sort]');
    if (so) {
      const [table, key] = so.dataset.anSort.split(':');
      const text = ['name', 'category', 'key', 'label'].includes(key);
      sorts[table] = sorts[table].key === key ? { key, dir: -sorts[table].dir } : { key, dir: text ? 1 : -1 };
      ctx.rerender();
      return;
    }
    const more = t.closest('[data-an-more]');
    if (more) { shown[more.dataset.anMore] += PAGE[more.dataset.anMore]; ctx.rerender(); }
  });
  box.addEventListener('input', (e) => {
    if (!inp) return;
    const t = e.target;
    const k = t.closest('[data-an-in]');
    if (k) { if (onInput(k.dataset.anIn, k.value)) patch(box); return; }
    if (t.closest('[data-an-goal]')) {
      const n = Number(t.value);
      if (Number.isFinite(n) && n > 0) { goal.value = n; syncGoal(); patch(box); }
    }
  });
  box.addEventListener('change', (e) => {
    const ctx = getCtx();
    const t = e.target;
    const vs = t.closest('[data-an-visit]');
    if (vs) { visitPick[vs.dataset.anVisit] = vs.value; ctx.rerender(); return; }
    // A finished edit: redraw the whole page from the state (values, sliders' ranges).
    if (t.closest('[data-an-in]') || t.closest('[data-an-goal]')) { ctx.rerender(); return; }
    const gd = t.closest('[data-an-gdate]');
    if (gd && /^\d{4}-\d{2}-\d{2}$/.test(gd.value)) {
      goal = { ...goal, [gd.dataset.anGdate]: gd.value };
      if (goal.to < goal.from) goal.to = goal.from;
      if (daysIn(goal.from, goal.to) > 366) goal.to = addDays(goal.from, 365);
      syncGoal();
      ctx.rerender();
      return;
    }
    const d = t.closest('[data-an-date]');
    if (d && /^\d{4}-\d{2}-\d{2}$/.test(d.value)) {
      custom = { ...rangeNow(), [d.dataset.anDate]: d.value };
      if (custom.to < custom.from) custom.to = custom.from;
      if (custom.from < addDays(custom.to, -730)) custom.from = addDays(custom.to, -730);
      ctx.rerender();
    }
  });
  let last = 0;
  new ResizeObserver(() => {
    const w = box.clientWidth;
    if (!w || Math.abs(w - last) < 10) return;
    last = w;
    if (!box.hidden && data) getCtx().rerender();
  }).observe(box);
}
