// The Dashboard and Customers pages of /admin. Everything is computed in the
// browser from the orders the admin already loaded (src/lib/admin.js:
// dashboardStats, customersFrom), so there is no extra server call and staff
// see exactly what the server sent them: counts, never sums of money.

import { dashboardStats, customersFrom, searchCustomers, dateRange, TONE, intlPhone } from '../lib/admin.js';

const RANGES = [['today', 'Today'], ['7d', '7 days'], ['30d', '30 days'], ['month', 'This month'], ['all', 'All time']];
const RANGE_KEY = 'postry-admin-dash-range';
const pct = (x) => (x === null || x === undefined ? '—' : `${Math.round(x * 100)}%`);
const dayLabel = (key, unit) => {
  const d = unit === 'month' ? new Date(`${key}-01T00:00:00`) : new Date(`${key}T00:00:00`);
  return unit === 'month' ? d.toLocaleDateString('en-GB', { month: 'short', year: '2-digit' }) : d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
};

let range = (() => { try { return sessionStorage.getItem(RANGE_KEY) || '30d'; } catch { return '30d'; } })();
let query = '';

/**
 * @param {HTMLElement} box   the [data-view="dashboard"] section
 * @param {{ state, esc, mad, svg }} ctx
 */
export function renderDashboard(box, { state, esc, mad, svg }) {
  const owner = state.user?.role === 'owner';
  const span = range === 'all' ? [null, null] : dateRange(range, new Date());
  const s = dashboardStats(state.orders, span);
  const unit = (v) => String(v).replace(/ MAD$/, '<span class="tile__unit">MAD</span>');
  const tile = (label, value, sub) =>
    `<div class="tile"><span class="tile__head"><span class="tile__label">${label}</span></span><span class="tile__value num">${unit(value)}</span><span class="tile__sub">${sub}</span></div>`;

  const tiles = [
    tile('Orders', s.orders, `${s.confirmed} confirmed · ${s.cancelled} cancelled`),
    tile('Confirmation rate', pct(s.confirmRate), 'of orders past the first call'),
    tile('Delivery rate', pct(s.deliveryRate), `${s.delivered} delivered · ${s.returned} returned`),
    tile('Orders with 3+ posters', pct(s.basket.share), `${s.basket.pack3} of ${s.basket.orders} order${s.basket.orders === 1 ? '' : 's'} with posters`),
    tile('Posters per order', s.basket.avg === null ? '—' : s.basket.avg.toFixed(1), 'average, orders with posters'),
  ];
  if (owner) {
    tiles.unshift(tile('Revenue (delivered)', mad(s.revenue ?? 0), state.costsSet ? `est. profit ${mad(s.profit ?? 0)}` : 'add costs in Settings for profit'));
    tiles.push(tile('Average order', mad(s.average ?? 0), 'all orders in the period'));
  }

  // Orders per day (or month): one series, so no legend; hover shows the value.
  const top = Math.max(1, ...s.series.map((x) => x.n));
  const step = s.series.length > 16 ? Math.ceil(s.series.length / 8) : 1; // keep axis labels apart
  const bars = s.series.map((x, i) => {
    const label = dayLabel(x.key, s.unit);
    return `<li class="bar" title="${esc(label)}: ${x.n} order${x.n === 1 ? '' : 's'}">
      <span class="bar__track"><span class="bar__fill" style="height:${(x.n / top) * 100}%"></span></span>
      <span class="bar__x${i % step ? ' bar__x--hide' : ''}">${esc(s.unit === 'month' ? label : label.split(' ').slice(1).join(' '))}</span>
      <span class="visually-hidden">${esc(label)}: ${x.n}</span></li>`;
  }).join('');

  // Posters per order over time: one series (bars), a dashed line at 3 (the
  // 3-pack); the share with 3+ is in the tooltip and the table.
  const B = s.basket;
  const bTop = Math.max(3.5, ...B.series.map((x) => x.avg || 0));
  const bStep = B.series.length > 16 ? Math.ceil(B.series.length / 8) : 1;
  const bLabel = (key) => (B.unit === 'week' ? `Week of ${dayLabel(key, 'day')}` : dayLabel(key, B.unit));
  const bShort = (key) => (B.unit === 'month' ? dayLabel(key, 'month') : dayLabel(key, 'day').split(' ').slice(1).join(' '));
  const bTip = (x) => (x.orders ? `${x.avg.toFixed(1)} posters per order · ${pct(x.share)} with 3+ (${x.pack3} of ${x.orders})` : 'no orders with posters');
  const bBars = B.series.map((x, i) => `<li class="bar${x.avg >= 3 ? ' bar--pack' : ''}" title="${esc(bLabel(x.key))}: ${esc(bTip(x))}">
      <span class="bar__track"><span class="bar__fill" style="height:${((x.avg || 0) / bTop) * 100}%"></span></span>
      <span class="bar__x${i % bStep ? ' bar__x--hide' : ''}">${esc(bShort(x.key))}</span>
      <span class="visually-hidden">${esc(bLabel(x.key))}: ${esc(bTip(x))}</span></li>`).join('');

  const list = (title, rows, { tone = false, empty = 'Nothing yet' } = {}) => {
    const max = Math.max(1, ...rows.map((r) => r.n));
    return `<section class="dcard"><h2 class="dcard__t">${title}</h2>${rows.some((r) => r.n) ? `<ol class="rank" role="list">${rows.map((r) =>
      `<li class="rank__row"${tone ? ` data-tone="${TONE[r.key] || 'off'}"` : ''}>
        <span class="rank__name" dir="auto" title="${esc(r.key)}">${tone ? '<i aria-hidden="true"></i>' : ''}${esc(r.key)}</span>
        <span class="rank__n num">${r.n}</span>
        <span class="rank__bar" aria-hidden="true"><span style="width:${(r.n / max) * 100}%"></span></span></li>`).join('')}</ol>` : `<p class="dcard__empty">${empty}</p>`}</section>`;
  };

  box.innerHTML = `
    <div class="head">
      <div><h1 class="head__title">Dashboard</h1><p class="head__sub">${esc(RANGES.find(([k]) => k === range)[1])} · ${s.orders} order${s.orders === 1 ? '' : 's'}, test orders left out</p></div>
      <div class="seg dash__range" role="group" aria-label="Period">${RANGES.map(([k, l]) => `<button type="button" data-dash-range="${k}" aria-pressed="${k === range}">${l}</button>`).join('')}</div>
    </div>
    <div class="tiles dash__tiles">${tiles.join('')}</div>
    ${range === 'today' ? '' : `<section class="dcard dash__chart">
      <h2 class="dcard__t">Orders per ${s.unit}</h2>
      <ol class="bars" role="list" style="--n:${s.series.length}">${bars}</ol>
      <details class="dash__table"><summary>Show as a table</summary>
        <table class="mini"><thead><tr><th>${s.unit === 'month' ? 'Month' : 'Day'}</th><th class="r">Orders</th></tr></thead>
        <tbody>${s.series.map((x) => `<tr><td>${esc(dayLabel(x.key, s.unit))}</td><td class="r num">${x.n}</td></tr>`).join('')}</tbody></table>
      </details>
    </section>`}
    ${range === 'today' ? '' : `<section class="dcard dash__chart dash__basket">
      <h2 class="dcard__t">Posters per order, by ${B.unit}</h2>
      ${B.orders ? `<div class="bars-wrap"><ol class="bars" role="list" style="--n:${B.series.length}">${bBars}</ol>
        <span class="bars__ref" style="--ref:${(3 / bTop).toFixed(4)}" aria-hidden="true"><span>3</span></span></div>
      <details class="dash__table"><summary>Show as a table</summary>
        <table class="mini"><thead><tr><th>${B.unit === 'month' ? 'Month' : B.unit === 'week' ? 'Week' : 'Day'}</th><th class="r">Orders</th><th class="r">Posters / order</th><th class="r">3+ posters</th></tr></thead>
        <tbody>${B.series.map((x) => `<tr><td>${esc(bLabel(x.key))}</td><td class="r num">${x.orders}</td><td class="r num">${x.orders ? x.avg.toFixed(1) : '—'}</td><td class="r num">${pct(x.share)}</td></tr>`).join('')}</tbody></table>
      </details>` : '<p class="dcard__empty">No orders with posters in this period</p>'}
    </section>`}
    <div class="dash__grid">
      ${list('Best-selling posters', s.posters.map((r) => ({ key: r.key, n: r.n })), { empty: 'No catalogue posters in this period' })}
      ${list('Sizes (prints)', s.sizes)}
      ${list('Cities', s.cities)}
      ${list('Where orders come from', s.sources)}
      ${list('Status', s.status, { tone: true })}
    </div>`;
}

/** Period buttons (one listener on the section). */
export function bindDashboard(box, rerender) {
  box.addEventListener('click', (e) => {
    const b = e.target.closest('[data-dash-range]');
    if (!b) return;
    range = b.dataset.dashRange;
    try { sessionStorage.setItem(RANGE_KEY, range); } catch {}
    rerender();
  });
}

/**
 * @param {HTMLElement} box   the [data-view="customers"] section
 * @param {{ state, esc, mad, svg, when }} ctx
 */
export function renderCustomers(box, { state, esc, mad, svg, when }) {
  const owner = state.user?.role === 'owner';
  const all = customersFrom(state.orders);
  const list = searchCustomers(all, query);
  const repeat = all.filter((c) => c.orders > 1).length;
  const row = (c) => `
    <li class="cust" data-cust="${esc(c.key)}">
      <div class="cust__who">
        <span class="cust__name" dir="auto" title="${esc(c.name)}">${esc(c.name)}</span>
        <span class="cust__meta"><span class="num">${esc(c.phone)}</span> · <span dir="auto">${esc(c.city)}</span></span>
      </div>
      <span class="cust__n num" title="${c.orders} order${c.orders === 1 ? '' : 's'}">${c.orders}<small> order${c.orders === 1 ? '' : 's'}</small></span>
      <span class="cust__flags">${c.orders > 1 ? '<span class="badge badge--gold">Repeat</span>' : ''}${c.returned ? `<span class="badge badge--warn" title="Refused at delivery">${c.returned} returned</span>` : ''}</span>
      ${owner ? `<span class="cust__spent num" title="Delivered orders">${c.spent ? mad(c.spent) : '—'}</span>` : ''}
      <span class="cust__last sub">${esc(when(c.last))}</span>
      <span class="cust__acts">
        <a class="act" href="https://wa.me/${esc(intlPhone(c.phone))}" target="_blank" rel="noopener noreferrer" aria-label="WhatsApp ${esc(c.name)}" title="WhatsApp">${svg('wa', 17)}</a>
        <button class="act" type="button" data-cust-open="${esc(c.ids[0])}" aria-label="Open the latest order of ${esc(c.name)}" title="Latest order">${svg('open', 17)}</button>
      </span>
      ${c.orders > 1 ? `<details class="cust__orders"><summary>All ${c.orders} orders</summary><ul role="list">${c.ids.map((id) => {
        const o = state.orders.find((x) => x.id === id);
        return `<li><a href="?id=${encodeURIComponent(id)}" data-cust-open="${esc(id)}" class="num">${esc(id)}</a><span class="sub">${esc(when(o?.date))}</span><span class="pill" data-tone="${TONE[o?.status] || 'off'}"><i aria-hidden="true"></i>${esc(o?.status || '')}</span>${owner ? `<span class="num">${mad(o?.total)}</span>` : ''}</li>`;
      }).join('')}</ul></details>` : ''}
    </li>`;

  const focused = document.activeElement?.matches?.('[data-cust-search]');
  box.innerHTML = `
    <div class="head">
      <div><h1 class="head__title">Customers</h1><p class="head__sub">${all.length} customer${all.length === 1 ? '' : 's'} · ${repeat} came back more than once · found by phone number</p></div>
    </div>
    <label class="field field--search cust__search">${svg('search', 16)}<span class="visually-hidden">Search customers</span><input type="search" data-cust-search placeholder="Search name, phone or city" value="${esc(query)}" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" /></label>
    ${list.length ? `<ul class="custs" role="list">${list.slice(0, 300).map(row).join('')}</ul>${list.length > 300 ? `<p class="sub">Showing 300 of ${list.length}: search to narrow down.</p>` : ''}`
      : `<div class="state"><p class="state__title">${all.length ? 'No customer matches this search' : 'No customers yet'}</p><p class="state__text">${all.length ? 'Try a name, a city or part of the phone number.' : 'Customers appear here with their first order.'}</p></div>`}`;
  if (focused) {
    const input = box.querySelector('[data-cust-search]');
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }
}

/** Search box and "open order" links (one set of listeners on the section). */
export function bindCustomers(box, { rerender, openOrder }) {
  let t = 0;
  box.addEventListener('input', (e) => {
    if (!e.target.matches('[data-cust-search]')) return;
    query = e.target.value;
    clearTimeout(t);
    t = setTimeout(rerender, 120);
  });
  box.addEventListener('click', (e) => {
    const a = e.target.closest('[data-cust-open]');
    if (!a) return;
    e.preventDefault();
    openOrder(a.dataset.custOpen);
  });
}
