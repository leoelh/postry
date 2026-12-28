// The Profit page of /admin (owner only). Every number comes from op "profit"
// (Code.gs adminProfit_), which checks the owner on the server: staff never
// receive costs, profit or ad spend. Delivered and Returned orders count on
// the day they ended; their costs are frozen then (Cost snapshot).

import { money, signedMoney, pct, change, marginTone, periodRange, dayLabel, addDays } from '../lib/owner.js';
import { profitAdsChart, marginChart, waterfallChart, hBars, miniBar } from '../lib/charts.js';
import { swap, plural } from './admin-ui.js';

const PERIODS = [['today', 'Today'], ['7d', '7 days'], ['month', 'This month'], ['last', 'Last month'], ['custom', 'Custom']];
const ORDERS_PAGE = 25;

let period = 'month';
let custom = { from: '', to: '' };
let compare = true;
let data = null;
let asked = '';     // the period the data is for
let loading = false;
let failed = '';
let ordersShown = ORDERS_PAGE;
let best = 'posters';
let sort = { key: 'revenue', dir: -1 };
let width = 0;

export function forgetProfit() { data = null; asked = ''; failed = ''; }
export const refreshProfit = () => { asked = ''; };

const todayKey = () => new Date(Date.now() + 3600e3).toISOString().slice(0, 10); // Morocco: UTC+1
const rangeNow = () => periodRange(period, data?.today || todayKey(), custom);
const keyOfRange = (r) => `${r.from}|${r.to}|${compare ? 1 : 0}`;

async function fetchProfit(ctx) {
  const r = rangeNow();
  const k = keyOfRange(r);
  if (loading || asked === k) return;
  loading = true; failed = ''; asked = k;
  ctx.rerender();
  try {
    data = await ctx.call('profit', { from: r.from, to: r.to, compare }, { timeout: 90000 });
    ordersShown = ORDERS_PAGE;
  } catch (err) {
    failed = ctx.problem(err);
  } finally {
    loading = false;
    ctx.rerender();
  }
}

// ---------------------------------------------------------------- pieces

/**
 * "+12%" chip against the previous period. upGood: is a rise good (revenue) or bad (ad spend)?
 * points: for values that are already % (margin, delivery rate), the change in points.
 */
function trend(now, before, upGood = true, points = false) {
  if (!compare || !data?.previous) return '';
  if (points) {
    if (now === null || now === undefined || before === null || before === undefined) return '<span class="tile__trend" data-trend="flat" title="Nothing to compare in the previous period">—</span>';
    const d = Math.round((now - before) * 10) / 10;
    return `<span class="tile__trend" data-trend="${d === 0 ? 'flat' : (d > 0) === upGood ? 'up' : 'down'}" title="Against ${esc0(dayLabel(data.previous.from))} – ${esc0(dayLabel(data.previous.to))}">${d > 0 ? '+' : d < 0 ? '−' : ''}${Math.abs(d)} pts</span>`;
  }
  const c = change(now, before);
  if (c === null) return '<span class="tile__trend" data-trend="flat" title="Nothing to compare in the previous period">—</span>';
  const up = c > 0;
  const good = c === 0 ? null : up === upGood;
  return `<span class="tile__trend" data-trend="${good === null ? 'flat' : good ? 'up' : 'down'}" title="Against ${esc0(dayLabel(data.previous.from))} – ${esc0(dayLabel(data.previous.to))}">${c > 0 ? '+' : c < 0 ? '−' : ''}${pct(Math.abs(c))}</span>`;
}
const esc0 = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function card(label, value, { sub = '', tone = '', chip = '', big = false } = {}) {
  return `<div class="tile ptile2${tone ? ` ptile2--${tone}` : ''}${big ? ' ptile2--big' : ''}">
    <div class="tile__head"><span class="tile__label">${label}</span>${chip}</div>
    <div class="tile__value num">${value}</div>${sub ? `<div class="tile__sub">${sub}</div>` : ''}</div>`;
}

function topCards(t, p) {
  const tone = marginTone(t.margin);
  const word = { good: 'above 40% margin', ok: '20–40% margin', bad: t.margin === null ? '' : 'below 20% margin' }[tone] || '';
  return `<div class="ptiles">
    ${card('Profit', signedMoney(t.profit), { tone, big: true, chip: trend(t.profit, p?.profit), sub: `${t.profit < 0 ? 'Loss · ' : ''}${word || 'no revenue yet'}` })}
    ${card('Margin', pct(t.margin), { tone, chip: trend(t.margin, p?.margin, true, true), sub: 'profit ÷ revenue' })}
    ${card('Revenue', money(t.revenue), { chip: trend(t.revenue, p?.revenue), sub: `${plural(t.delivered, 'delivered order')}${t.returned ? ` · ${t.returned} returned` : ''}` })}
    ${card('Ad spend', money(t.ads), { chip: trend(t.ads, p?.ads, false), sub: 'Expenses in the Ads category' })}
    ${card('Other expenses', money(t.other), { chip: trend(t.other, p?.other, false), sub: 'Everything else, one-off and recurring' })}
    ${card('Delivered', String(t.delivered), { chip: trend(t.delivered, p?.delivered), sub: `orders${t.returned ? `, ${t.returned} returned` : ''}` })}
  </div>`;
}

function secondRow(t, p) {
  const m = (label, value, sub, chip = '') => `<div class="kpi"><span class="kpi__l">${label}${chip}</span><span class="kpi__v num">${value}</span><span class="kpi__s">${sub}</span></div>`;
  return `<div class="kpis">
    ${m('ROAS', t.roas === null ? '—' : `${t.roas}×`, 'revenue ÷ ad spend', trend(t.roas, p?.roas))}
    ${m('Ad cost per delivered order', t.costPerDelivered === null ? '—' : money(t.costPerDelivered), 'ad spend ÷ delivered', trend(t.costPerDelivered, p?.costPerDelivered, false))}
    ${m('Break-even ad cost per order', t.breakEven === null ? '—' : money(t.breakEven), 'average profit before ads', trend(t.breakEven, p?.breakEven))}
    ${m('Delivery rate', pct(t.deliveryRate), 'delivered ÷ (delivered + returned)', trend(t.deliveryRate, p?.deliveryRate, true, true))}
    ${m('Average order value', t.aov === null ? '—' : money(t.aov), 'delivered orders', trend(t.aov, p?.aov))}
  </div>`;
}

function plainLines(d) {
  const l = d.lines;
  const ads = l.adsPerOrder === null
    ? 'Deliver orders in this period to see how much you can spend on ads per order.'
    : l.adsPerOrder <= 0
      ? 'Even with no ads, the orders of this period stay under a 40% margin: check prices and costs.'
      : `You can spend up to <b>${money(l.adsPerOrder)}</b> on ads per delivered order and stay at 40%.`;
  const monthName = new Date(`${l.month}-01T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' });
  const fixed = !l.fixedMonth
    ? `No fixed expenses in ${monthName} yet (rent, salaries, subscriptions…). Add them in Expenses.`
    : `Your fixed expenses in ${monthName} are <b>${money(l.fixedMonth)}</b>: ${l.needOrders === null ? 'deliver orders in this period to see how many cover them.' : `you need <b>${plural(l.needOrders, 'delivered order')}</b> to cover them.`}`;
  return `<div class="plines"><p>${ads}</p><p>${fixed}</p></div>`;
}

function pipelineCard(pl) {
  if (!pl.n) return '';
  return `<section class="sec sec--card pipe" aria-labelledby="pipe-t">
    <h2 class="sec__t" id="pipe-t">Not counted yet <span class="sec__hint">confirmed or on their way, as if delivered</span></h2>
    <p class="pipe__sum"><b class="num">${plural(pl.n, 'order')}</b> · revenue <b class="num">${money(pl.revenue)}</b> · expected profit <b class="num">${signedMoney(pl.profit)}</b> <span class="muted">before ads</span></p>
    <ul class="pipe__list">${pl.byStatus.filter((s) => s.n).map((s) => `<li><span>${esc0(s.status)}</span><span class="num">${s.n}</span><span class="num">${money(s.revenue)}</span><span class="num">${signedMoney(s.profit)}</span></li>`).join('')}</ul>
  </section>`;
}

const empty = (text) => `<div class="chempty">${text}</div>`;

function chartCard(id, title, hint, body, { wide = false, legend = '', acts = '' } = {}) {
  return `<section class="sec sec--card chcard${wide ? ' chcard--wide' : ''}" aria-labelledby="ch-${id}">
    <div class="chcard__head"><h2 class="sec__t" id="ch-${id}">${title}${hint ? ` <span class="sec__hint">${hint}</span>` : ''}</h2>${acts}</div>
    ${legend}<div class="chcard__plot" data-keep-scroll="${id}">${body}</div>
  </section>`;
}

function charts(d, wWide, wHalf) {
  const anyMoney = d.series.some((s) => s.revenue || s.ads || s.other || s.orderCosts);
  const unitWord = { day: 'per day', week: 'per week', month: 'per month' }[d.unit];
  const c1 = chartCard('pa', 'Profit and ad spend', unitWord, anyMoney ? profitAdsChart(d.series, d.unit, wWide, wWide < 500 ? 200 : 250) : empty('No orders or expenses in this period.'), {
    wide: true,
    legend: '<p class="chleg"><span class="chleg__i chleg__i--line"></span>Profit <span class="chleg__i chleg__i--loss"></span>Loss (−) <span class="chleg__i chleg__i--ads"></span>Ad spend</p>',
  });
  const c2 = chartCard('mg', 'Margin', unitWord, d.series.some((s) => s.margin !== null) ? marginChart(d.series, d.unit, wHalf, 210) : empty('No revenue in this period, so no margin.'), {
    legend: '<p class="chleg"><span class="chleg__i chleg__i--line"></span>Margin <span class="chleg__i chleg__i--target"></span>40% target</p>',
  });
  const c3 = chartCard('wf', 'Where the money goes', 'revenue down to profit', d.totals.revenue || d.totals.ads || d.totals.other ? waterfallChart(d.waterfall, wHalf) : empty('Nothing earned or spent in this period.'));
  const f0 = d.flow[0].n;
  const c4 = chartCard('fl', 'Orders flow', 'orders placed in the period', f0 ? hBars(d.flow.map((x) => ({
    label: x.key, value: x.n, text: `${x.n} · ${pct(x.pct)}`, tone: x.key === 'Returned' ? 'bad' : x.key === 'Delivered' ? 'good' : '',
    tip: [x.key, `${plural(x.n, 'order')} · ${pct(x.pct)} of the ${f0} placed`],
  })), wHalf, { valW: 84 }) : empty('No orders placed in this period.'));
  const list = best === 'posters' ? d.best.posters : d.best.categories;
  const c5 = chartCard('bs', 'Best sellers', 'by profit', list.length ? hBars(list.map((x) => ({
    label: x.name || '(no name)', value: x.profit, text: signedMoney(x.profit), tone: x.profit < 0 ? 'bad' : '',
    tip: [x.name, `Profit ${signedMoney(x.profit)}`, `Revenue ${money(x.revenue)}`, plural(x.qty, 'print')],
  })), wHalf, { valW: 92 }) : empty('No delivered orders in this period.'), {
    acts: `<div class="seg" role="group" aria-label="Best sellers by"><button type="button" aria-pressed="${best === 'posters'}" data-pf-best="posters">Posters</button><button type="button" aria-pressed="${best === 'categories'}" data-pf-best="categories">Categories</button></div>`,
  });
  const ex = d.expenses;
  const up = ex.upcoming.slice(0, 6);
  const c6 = chartCard('ex', 'Expenses by category', 'this period', `${ex.byCategory.length ? hBars(ex.byCategory.map((x) => ({
    label: x.category, value: x.mad, text: money(x.mad), tone: /^ads$/i.test(x.category) ? 'ads' : 'muted',
    tip: [x.category, money(x.mad), d.totals.revenue ? `${pct((x.mad / d.totals.revenue) * 100)} of revenue` : ''],
  })), wHalf) : empty('No expenses in this period.')}
    <div class="upc"><p class="upc__t"><span>Next 30 days</span><b class="num">${money(ex.upcomingTotal)}</b></p>
    ${up.length ? `<ul class="upc__list">${up.map((x) => `<li><span class="num">${esc0(dayLabel(x.day))}</span><span dir="auto">${esc0(x.name)}</span><span class="num">${money(x.mad)}</span></li>`).join('')}</ul>${ex.upcoming.length > up.length ? `<p class="sub">and ${ex.upcoming.length - up.length} more.</p>` : ''}` : '<p class="sub">Nothing planned.</p>'}
    <a class="btn btn--ghost btn--sm" href="/admin/orders/?view=expenses" data-nav>Open Expenses</a></div>`);
  return `<div class="chgrid">${c1}${c2}${c3}${c4}${c5}${c6}${sourcesCard(d)}</div>`;
}

function sourcesCard(d) {
  const rows = d.sources;
  if (!rows.length) return chartCard('src', 'By source', 'from the order’s Source column', empty('No orders or ad spend in this period.'), { wide: true });
  const tops = rows.filter((r) => !r.campaign);
  const val = (r) => (sort.key === 'source' ? r.source.toLowerCase() : r[sort.key] ?? -Infinity);
  const cmp = (a, b) => (val(a) < val(b) ? -1 : val(a) > val(b) ? 1 : 0) * sort.dir;
  const ordered = tops.sort(cmp).flatMap((t) => [t, ...rows.filter((r) => r.campaign && r.source === t.source).sort(cmp)]);
  const max = (k) => Math.max(0, ...rows.map((r) => Math.abs(r[k] || 0)));
  const mx = { revenue: max('revenue'), ads: max('ads'), profit: max('profit') };
  const th = (k, label, num = true) => `<th scope="col"${num ? ' class="num"' : ''} aria-sort="${sort.key === k ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none'}">
    <button type="button" data-pf-sort="${k}">${label}${sort.key === k ? (sort.dir > 0 ? ' ↑' : ' ↓') : ''}</button></th>`;
  return chartCard('src', 'By source', 'utm_source and campaign · tap a column to sort', `
    <div class="stable" data-keep-scroll="srct"><table class="stbl">
      <thead><tr>${th('source', 'Source', false)}${th('orders', 'Delivered')}${th('revenue', 'Revenue')}${th('ads', 'Ad spend')}${th('roas', 'ROAS')}${th('profit', 'Profit')}</tr></thead>
      <tbody>${ordered.map((r) => `<tr class="${r.campaign ? 'is-sub' : ''}">
        <th scope="row" dir="auto">${esc0(r.campaign || r.source)}</th>
        <td class="num">${r.orders}</td>
        <td class="num">${money(r.revenue)}${miniBar(r.revenue, mx.revenue)}</td>
        <td class="num">${money(r.ads)}${miniBar(r.ads, mx.ads, 'ads')}</td>
        <td class="num">${r.roas === null ? '—' : `${r.roas}×`}</td>
        <td class="num ${r.profit < 0 ? 'bad' : ''}">${signedMoney(r.profit)}${miniBar(r.profit, mx.profit, r.profit < 0 ? 'bad' : 'good')}</td>
      </tr>`).join('')}</tbody>
    </table></div>
    <p class="sub">Ads are linked to a source by the expense’s Platform/Campaign (Meta, TikTok, Google… then the campaign name). Unlinked ads show as “Not linked”.</p>`, { wide: true });
}

function ordersTable(d) {
  const list = d.orders;
  const missingN = list.filter((o) => o.missing.length).length;
  const rows = list.slice(0, ordersShown).map((o) => {
    const c = o.parts;
    const costTip = `Printing ${money(c.print)} · Frames ${money(c.frame)}${o.frameReused ? ' (reused)' : ''} · Packaging ${money(c.packaging)} · Shipping ${money(c.shipping)}`;
    return `<tr>
      <th scope="row"><a href="/admin/orders/?view=profit&id=${encodeURIComponent(o.id)}" data-pf-open="${esc0(o.id)}" class="num">${esc0(o.id)}</a><span class="ot__who" dir="auto">${esc0(o.name)}</span></th>
      <td class="num">${esc0(dayLabel(o.day))}</td>
      <td><span class="ot__st ot__st--${o.status === 'Delivered' ? 'good' : 'bad'}">${esc0(o.status)}</span></td>
      <td class="num">${money(o.revenue)}</td>
      <td class="num" title="${esc0(costTip)}">${o.missing.length ? `<span class="flag" title="Missing in Settings: ${esc0(o.missing.join(', '))}">Costs missing</span>` : money(o.cost)}</td>
      <td class="num ${o.profit !== null && o.profit < 0 ? 'bad' : ''}">${o.profit === null ? '<span class="flag">?</span>' : signedMoney(o.profit)}</td>
    </tr>`;
  }).join('');
  return `<section class="sec sec--card" aria-labelledby="ot-t">
    <h2 class="sec__t" id="ot-t">Orders in the period <span class="sec__hint">${plural(list.length, 'order')}${missingN ? ` · <span class="bad">${missingN} with missing costs</span>` : ''}</span></h2>
    ${list.length ? `<div class="stable" data-keep-scroll="ot"><table class="stbl otbl">
      <thead><tr><th scope="col">Order</th><th scope="col" class="num">Day</th><th scope="col">Status</th><th scope="col" class="num">Revenue</th><th scope="col" class="num">Costs</th><th scope="col" class="num">Profit</th></tr></thead>
      <tbody>${rows}</tbody></table></div>
      ${list.length > ordersShown ? `<p><button class="btn btn--ghost btn--sm" type="button" data-pf-more>Show ${Math.min(ORDERS_PAGE, list.length - ordersShown)} more</button></p>` : ''}`
      : empty('No delivered or returned orders in this period.')}
    <p class="sub">Returned orders: only the advance counts as revenue, and shipping costs 0. Costs are frozen when an order is delivered or returned.</p>
  </section>`;
}

function periodBar(esc) {
  const r = rangeNow();
  return `<div class="pfbar">
    <div class="seg pfbar__seg" role="group" aria-label="Period" data-keep-scroll="pseg">${PERIODS.map(([k, l]) => `<button type="button" aria-pressed="${period === k}" data-pf-period="${k}">${l}</button>`).join('')}</div>
    ${period === 'custom' ? `<span class="pfbar__dates">
      <label class="sr" for="pf-from">From</label><input class="input" type="date" id="pf-from" data-f="pf:from" data-pf-date="from" value="${esc(custom.from || r.from)}" max="${esc(todayKey())}" />
      <span aria-hidden="true">–</span>
      <label class="sr" for="pf-to">To</label><input class="input" type="date" id="pf-to" data-f="pf:to" data-pf-date="to" value="${esc(custom.to || r.to)}" max="${esc(todayKey())}" /></span>` : `<span class="pfbar__range num">${esc(dayLabel(r.from, true))}${r.to !== r.from ? ` – ${esc(dayLabel(r.to, true))}` : ''}</span>`}
    <label class="check check--sm"><input type="checkbox" data-pf-compare ${compare ? 'checked' : ''} />Compare with the previous period</label>
  </div>`;
}

/** @param {{ esc, svg, call, toast, problem, rerender, openOrder }} ctx */
export function renderProfit(box, ctx) {
  const { esc, svg } = ctx;
  const r = rangeNow();
  if (keyOfRange(r) !== asked && !loading) queueMicrotask(() => fetchProfit(ctx));
  width = box.clientWidth || width || 1000;
  const head = `
    <div class="head">
      <div><h1 class="head__title">Profit</h1><p class="head__sub">Only you see this page. Orders count on the day they were delivered or returned.</p></div>
      <div class="head__acts">
        <a class="btn btn--ghost btn--sm" href="/admin/orders/?view=expenses" data-nav>Expenses</a>
        <button class="btn btn--ghost btn--sm" type="button" data-pf-reload${loading ? ' disabled' : ''}>${svg('refresh', 16)}Refresh</button>
      </div>
    </div>${periodBar(esc)}`;
  if (!data) {
    swap(box, head + (failed
      ? `<div class="state state--error"><p class="state__title">Profit did not load</p><p class="state__text">${esc(failed)}</p><button class="btn btn--ghost btn--sm" type="button" data-pf-reload>Try again</button></div>`
      : '<div class="state"><p class="state__text">Adding up the orders and expenses…</p></div>'));
    return;
  }
  const t = data.totals;
  const p = compare ? data.previous : null;
  // Chart widths from the page width: two columns from 64rem.
  const two = width >= 1000;
  const pad = 34;
  const wWide = Math.max(280, Math.floor((width - pad) / 10) * 10);
  const wHalf = two ? Math.max(280, Math.floor(((width - 16) / 2 - pad) / 10) * 10) : wWide;
  const stale = keyOfRange(r) !== asked || loading;
  swap(box, `${head}
    <div class="pf${stale ? ' is-loading' : ''}" aria-busy="${stale}">
      ${data.missingKeys?.length ? `<div class="notice notice--bad" role="status"><p>Some costs are not set: ${esc(data.missingKeys.join(', '))}. Orders that need them are flagged, never counted as 0. <a href="/admin/orders/?view=settings" data-nav>Open Settings</a></p></div>` : ''}
      ${t.missing ? `<div class="notice" role="status"><p>${plural(t.missing, 'order')} in this period ${t.missing === 1 ? 'has' : 'have'} missing costs: profit is shown without ${t.missing === 1 ? 'it' : 'them'} where it can’t be known.</p></div>` : ''}
      ${topCards(t, p)}
      ${secondRow(t, p)}
      ${plainLines(data)}
      ${pipelineCard(data.pipeline)}
      ${charts(data, wWide, wHalf)}
      ${ordersTable(data)}
    </div>`);
}

// ---------------------------------------------------------------- tooltips

let tipEl = null;
let pinned = null;
function showTip(target, x, y) {
  if (!tipEl) {
    tipEl = document.createElement('div');
    tipEl.className = 'chtip';
    tipEl.setAttribute('role', 'tooltip');
    document.body.appendChild(tipEl);
  }
  const lines = target.getAttribute('data-tip').split('\n');
  tipEl.innerHTML = `<b>${esc0(lines[0])}</b>${lines.slice(1).map((l) => `<span>${esc0(l)}</span>`).join('')}`;
  tipEl.hidden = false;
  const r = tipEl.getBoundingClientRect();
  const left = Math.min(innerWidth - r.width - 8, Math.max(8, x - r.width / 2));
  const top = y - r.height - 14 < 8 ? y + 18 : y - r.height - 14;
  tipEl.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  target.classList.add('is-tip');
}
function hideTip() {
  if (tipEl) tipEl.hidden = true;
  document.querySelectorAll('.is-tip').forEach((x) => x.classList.remove('is-tip'));
  pinned = null;
}

/** Chart tooltips (data-tip): hover and focus show them; a tap pins one, a tap again or elsewhere hides it. Also used by the Analytics page. */
export function bindTips(box) {
  box.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    const t = e.target.closest?.('[data-tip]');
    if (!t) { if (!pinned) hideTip(); return; }
    document.querySelectorAll('.is-tip').forEach((x) => x !== t && x.classList.remove('is-tip'));
    showTip(t, e.clientX, e.clientY);
  });
  box.addEventListener('pointerleave', () => { if (!pinned) hideTip(); });
  box.addEventListener('focusin', (e) => {
    const t = e.target.closest?.('[data-tip]');
    if (!t) return;
    const r = t.getBoundingClientRect();
    showTip(t, r.left + r.width / 2, r.top);
  });
  box.addEventListener('focusout', () => { if (!pinned) hideTip(); });
  addEventListener('scroll', () => hideTip(), { passive: true });
  box.addEventListener('click', (e) => {
    const tp = e.target.closest?.('[data-tip]');
    if (tp && e.pointerType !== 'mouse') {
      // Touch: tap shows the exact numbers; tap again (or elsewhere) hides them.
      if (pinned === tp) hideTip();
      else { hideTip(); pinned = tp; showTip(tp, e.clientX, e.clientY); }
      return;
    }
    if (pinned && !tp) hideTip();
  });
}

/** @param {() => { call, problem, rerender, openOrder }} getCtx */
export function bindProfit(box, getCtx) {
  bindTips(box);
  box.addEventListener('click', (e) => {
    const ctx = getCtx();
    const t = e.target;
    if (t.closest('[data-tip]') && e.pointerType !== 'mouse') return;
    const per = t.closest('[data-pf-period]');
    if (per) {
      period = per.dataset.pfPeriod;
      if (period === 'custom' && !custom.from) custom = periodRange('month', data?.today || todayKey());
      ctx.rerender();
      return;
    }
    if (t.closest('[data-pf-reload]')) { asked = ''; failed = ''; ctx.rerender(); return; }
    if (t.closest('[data-pf-more]')) { ordersShown += ORDERS_PAGE; ctx.rerender(); return; }
    const bs = t.closest('[data-pf-best]');
    if (bs) { best = bs.dataset.pfBest; ctx.rerender(); return; }
    const so = t.closest('[data-pf-sort]');
    if (so) {
      const k = so.dataset.pfSort;
      sort = sort.key === k ? { key: k, dir: -sort.dir } : { key: k, dir: k === 'source' ? 1 : -1 };
      ctx.rerender();
      return;
    }
    const op = t.closest('[data-pf-open]');
    if (op && !e.metaKey && !e.ctrlKey) { e.preventDefault(); ctx.openOrder(op.dataset.pfOpen); }
  });
  box.addEventListener('change', (e) => {
    const ctx = getCtx();
    if (e.target.closest('[data-pf-compare]')) { compare = e.target.checked; ctx.rerender(); return; }
    const d = e.target.closest('[data-pf-date]');
    if (d && /^\d{4}-\d{2}-\d{2}$/.test(d.value)) {
      custom = { ...rangeNow(), [d.dataset.pfDate]: d.value };
      if (custom.to < custom.from) custom.to = custom.from;
      if (custom.from < addDays(custom.to, -730)) custom.from = addDays(custom.to, -730);
      ctx.rerender();
    }
  });
  // Charts are drawn for the page width: redraw when it changes.
  let last = 0;
  new ResizeObserver(() => {
    const w = box.clientWidth;
    if (!w || Math.abs(w - last) < 10) return;
    last = w;
    if (!box.hidden && data) getCtx().rerender();
  }).observe(box);
}
