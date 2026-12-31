// Analytics page (owner only): the target simulator, its levers and pace,
// and the "what sells best" groupings. Pure functions, tested in
// tests/analytics.test.mjs. Every amount they start from comes from the
// owner-only `analytics` action (Code.gs), priced and costed there with the
// shop's own rules (priceCart, orderCost_): nothing here knows a price or a
// cost rule. The simulator only applies the owner's what-ifs on top
// (return rate, mix, ads per order, frame price).

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const SIZES = ['A4', 'A3', 'A5'];

export const SIM_GROUPS = ['a4x1', 'a4x2', 'a4x3', 'a3x1', 'mix', 'iris', 'design'];
export const SIM_LABELS = {
  a4x1: 'Single A4', a4x2: '2 A4', a4x3: '3-pack (3+ A4)', a3x1: 'Single A3', mix: 'Mixed A4 + A3', iris: 'Iris', design: 'Own design',
};
export const BUNDLES = ['a4x1', 'a4x2', 'a4x3', 'a4x4p', 'a3x1', 'mix', 'iris-solo', 'iris-duo', 'iris-family', 'design'];
export const BUNDLE_LABELS = {
  a4x1: '1 A4', a4x2: '2 A4', a4x3: '3 A4', a4x4p: '4+ A4', a3x1: '1 A3', mix: 'A4 + A3 mix',
  'iris-solo': 'Iris solo', 'iris-duo': 'Iris duo', 'iris-family': 'Iris family', design: 'Own design',
};
/** Insights need at least this many orders behind them. */
export const MIN_ORDERS = 10;

// ---------------------------------------------------------------- simulator

/** The simulator's inputs, from the server's baseline (sim) for a period of `days`. */
export function simInputs(sim, { days = 30, monthDays = 30, kind = 'orders', value = 50 } = {}) {
  const mix = {};
  SIM_GROUPS.forEach((g) => (mix[g] = Number(sim.groups?.[g]?.share) || 0));
  return {
    kind, value, days,
    mix,
    returnRate: Math.round((Number(sim.returnRate) || 0) * 1000) / 10, // percent
    adsPerOrder: r2(sim.adsPerOrder),
    frame: { A4: Number(sim.frame?.A4) || 0, A3: Number(sim.frame?.A3) || 0, A5: Number(sim.frame?.A5) || 0 },
    fixedMonth: r2(sim.fixedMonth),
    monthDays,
  };
}

/** Fixed expenses for the period: the month's, or its share by days. */
export const fixedFor = (inp) => r2(inp.days === inp.monthDays ? inp.fixedMonth : (inp.fixedMonth * inp.days) / (inp.monthDays || 30));

/**
 * What one order brings on average, under the inputs: when delivered, when
 * returned, and after the return rate and the ads.
 */
export function perOrder(sim, inp) {
  const total = SIM_GROUPS.reduce((n, g) => n + Math.max(0, Number(inp.mix[g]) || 0), 0);
  const w = (g) => (total ? Math.max(0, Number(inp.mix[g]) || 0) / total : 0);
  const r = Math.min(1, Math.max(0, (Number(inp.returnRate) || 0) / 100));
  const out = { revDelivered: 0, revReturned: Number(sim.returnedRevenue) || 0, costDelivered: 0, costReturned: 0, frames: { A4: 0, A3: 0, A5: 0 }, returnRate: r };
  SIM_GROUPS.forEach((g) => {
    const x = sim.groups?.[g];
    if (!x || !w(g)) return;
    // The frame price input against today's: the only cost the page changes.
    const delta = SIZES.reduce((n, z) => {
      const base = sim.frame?.[z];
      const now = inp.frame?.[z];
      return n + (base === null || base === undefined || now === undefined ? 0 : (Number(x.frames?.[z]) || 0) * (Number(now) - Number(base)));
    }, 0);
    out.revDelivered += w(g) * x.revenue;
    out.costDelivered += w(g) * (x.costDelivered + delta);
    out.costReturned += w(g) * (x.costReturned + delta);
    SIZES.forEach((z) => (out.frames[z] += w(g) * (Number(x.frames?.[z]) || 0)));
  });
  out.revenue = (1 - r) * out.revDelivered + r * out.revReturned;
  out.cost = (1 - r) * out.costDelivered + r * out.costReturned;
  out.beforeAds = out.revenue - out.cost;
  out.afterAds = out.beforeAds - (Number(inp.adsPerOrder) || 0);
  return out;
}

/**
 * The whole period for N orders sent (delivered + returned): money collected,
 * costs, ads, fixed expenses, profit, margin, per day, frames to buy.
 * In profit mode N is the orders needed to reach the profit (null: never, each order loses money).
 */
export function simulate(sim, inp, n = null) {
  const p = perOrder(sim, inp);
  const fixed = fixedFor(inp);
  let orders = n;
  if (orders === null) {
    if (inp.kind === 'profit') orders = p.afterAds > 0 ? Math.max(0, Math.ceil((Number(inp.value) + fixed) / p.afterAds)) : null;
    else orders = Math.max(0, Math.round(Number(inp.value) || 0));
  }
  if (orders === null) return { orders: null, impossible: true, perOrder: p, fixed };
  const days = Math.max(1, Number(inp.days) || 1);
  const ads = orders * (Number(inp.adsPerOrder) || 0);
  const revenue = orders * p.revenue;
  const costs = orders * p.cost;
  const profit = revenue - costs - ads - fixed;
  const usd = Number(sim.usd) || 0;
  const frames = {};
  SIZES.forEach((z) => (frames[z] = Math.ceil(orders * p.frames[z] - 1e-9)));
  return {
    orders, impossible: false, perOrder: p, fixed: r2(fixed),
    delivered: Math.round(orders * (1 - p.returnRate)), returned: orders - Math.round(orders * (1 - p.returnRate)),
    revenue: r2(revenue), costs: r2(costs), ads: r2(ads), profit: r2(profit),
    margin: revenue ? Math.round((profit / revenue) * 1000) / 10 : null,
    profitPerOrder: orders ? r2(profit / orders) : null,
    ordersPerDay: Math.round((orders / days) * 10) / 10,
    adsPerDay: r2(ads / days), adsPerDayUsd: usd ? r2(ads / days / usd) : null,
    frames,
  };
}

/** The target, half of it and twice it, side by side (by order count). */
export function scenarios(sim, inp) {
  const base = simulate(sim, inp);
  if (base.impossible) return [];
  return [0.5, 1, 2].map((k) => ({ factor: k, ...simulate(sim, inp, Math.round(base.orders * k)) }));
}

/** Sets one group's share and spreads the rest over the others as they were. */
export function setShare(mix, key, value) {
  const v = Math.min(100, Math.max(0, Number(value) || 0));
  const others = SIM_GROUPS.filter((g) => g !== key);
  const rest = others.reduce((n, g) => n + Math.max(0, Number(mix[g]) || 0), 0);
  const out = { ...mix, [key]: v };
  others.forEach((g) => (out[g] = rest ? Math.round(((Math.max(0, Number(mix[g]) || 0) / rest) * (100 - v)) * 10) / 10 : Math.round(((100 - v) / others.length) * 10) / 10));
  return out;
}

const fmt = (n) => new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(Math.round(n));

/**
 * What each lever adds to the period's profit, at the same number of orders,
 * biggest first: returns −10 points, 3-packs +15 points, ads per order −25%,
 * frames 10% cheaper.
 */
export function levers(sim, inp) {
  const base = simulate(sim, inp);
  if (base.impossible || !base.orders) return [];
  const at = (next) => simulate(sim, next, base.orders).profit - base.profit;
  const out = [];
  const r = Number(inp.returnRate) || 0;
  if (r > 0) {
    const to = Math.max(0, r - 10);
    out.push({ key: 'returns', gain: r2(at({ ...inp, returnRate: to })), text: `Cutting returns from ${fmt(r)}% to ${fmt(to)}%` });
  }
  const pack = Number(inp.mix.a4x3) || 0;
  if (pack < 100) {
    const to = Math.min(100, pack + 15);
    out.push({ key: 'packs', gain: r2(at({ ...inp, mix: setShare(inp.mix, 'a4x3', to) })), text: `Selling more 3-packs (${fmt(pack)}% → ${fmt(to)}% of orders)` });
  }
  const ads = Number(inp.adsPerOrder) || 0;
  if (ads > 0) {
    const to = r2(ads * 0.75);
    out.push({ key: 'ads', gain: r2(at({ ...inp, adsPerOrder: to })), text: `Cutting ad cost per order from ${fmt(ads)} to ${fmt(to)} MAD` });
  }
  if (SIZES.some((z) => Number(inp.frame[z]) > 0)) {
    const frame = {};
    SIZES.forEach((z) => (frame[z] = r2((Number(inp.frame[z]) || 0) * 0.9)));
    out.push({ key: 'frames', gain: r2(at({ ...inp, frame })), text: 'Paying 10% less for frames' });
  }
  return out.filter((x) => x.gain > 0).sort((a, b) => b.gain - a.gain);
}

// ---------------------------------------------------------------- progress

/**
 * Where the saved target stands: done, the pace needed for the days left and
 * the pace so far, and a tone against the pace (good / ok / bad).
 */
export function pace(target, prog) {
  if (!target || !prog) return null;
  const goal = Number(target.value) || 0;
  const done = target.kind === 'profit' ? Number(prog.profit) || 0 : Number(prog.orders) || 0;
  const left = Math.max(0, Number(prog.left) || 0);
  const elapsed = Math.max(0, Number(prog.elapsed) || 0);
  const days = Math.max(1, Number(prog.days) || 1);
  const need = left > 0 ? Math.max(0, goal - done) / left : null;
  const now = elapsed > 0 ? done / elapsed : null;
  const expected = (goal * elapsed) / days;
  let tone = '';
  if (done >= goal && goal > 0) tone = 'good';
  else if (elapsed > 0) {
    const ratio = expected > 0 ? done / expected : 1;
    tone = ratio >= 1 ? 'good' : ratio >= 0.8 ? 'ok' : 'bad';
  }
  return {
    goal, done, share: goal ? Math.min(1, Math.max(0, done / goal)) : 0,
    need: need === null ? null : Math.round(need * 10) / 10,
    now: now === null ? null : Math.round(now * 10) / 10,
    left, elapsed, days, tone, reached: goal > 0 && done >= goal, finished: !!prog.finished,
  };
}

// ---------------------------------------------------------------- what sells best

const add = (a, b) => (a === null || b === null ? null : a + b);
const rate = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null); // percent, 1 decimal

/** Posters (catalog lines) and categories (every line) of the orders: orders, units, revenue, profit, return rate, size split. */
export function posterStats(orders, products = []) {
  const posters = new Map();
  const cats = new Map();
  const bump = (map, key, base, o, l) => {
    if (!map.has(key)) map.set(key, { ...base, orders: 0, units: 0, revenue: 0, profit: 0, missing: false, finals: 0, returned: 0, a4: 0, a3: 0, seen: new Set() });
    const x = map.get(key);
    if (!x.seen.has(o.id)) {
      x.seen.add(o.id);
      x.orders++;
      if (o.final) x.finals++;
      if (o.final === 'Returned') x.returned++;
    }
    x.units += l.qty;
    x.revenue += l.revenue;
    if (l.profit === null) x.missing = true;
    else x.profit += l.profit;
    if (l.size === 'A3') x.a3 += l.qty;
    else if (l.size === 'A4') x.a4 += l.qty;
  };
  orders.forEach((o) => o.lines.forEach((l) => {
    if (l.type === 'catalog') bump(posters, l.key, { key: l.key, name: l.name, category: l.category }, o, l);
    bump(cats, l.category, { key: l.category, name: l.category }, o, l);
  }));
  const done = (x) => {
    const { seen, ...rest } = x;
    return { ...rest, revenue: r2(x.revenue), profit: x.missing ? null : r2(x.profit), returnRate: rate(x.returned, x.finals) };
  };
  const list = [...posters.values()].map(done);
  const byProfit = (a, b) => (b.profit ?? -Infinity) - (a.profit ?? -Infinity) || b.units - a.units;
  const ranked = list.slice().sort(byProfit);
  const top = ranked.slice(0, 10);
  const bottom = ranked.slice(top.length).reverse().slice(0, 10);
  const sold = new Set(list.map((x) => String(x.key).toLowerCase()));
  const soldNames = new Set(list.map((x) => String(x.name).toLowerCase()));
  const never = products.filter((p) => !sold.has(String(p.id).toLowerCase()) && !soldNames.has(String(p.name).toLowerCase()));
  return { list, top, bottom, categories: [...cats.values()].map(done).sort(byProfit), never };
}

/** Bundle groups: share of orders, average order value, profit per order, return rate. */
export function bundleStats(orders) {
  const map = new Map(BUNDLES.map((k) => [k, { key: k, label: BUNDLE_LABELS[k], n: 0, total: 0, profit: 0, profitN: 0, finals: 0, returned: 0 }]));
  orders.forEach((o) => {
    const x = map.get(o.bundle);
    if (!x) return;
    x.n++;
    x.total += Number(o.total) || 0;
    if (o.profit !== null && o.profit !== undefined) { x.profit += o.profit; x.profitN++; }
    if (o.final) x.finals++;
    if (o.final === 'Returned') x.returned++;
  });
  const all = orders.filter((o) => map.has(o.bundle)).length;
  return [...map.values()].map((x) => ({
    key: x.key, label: x.label, n: x.n, share: rate(x.n, all),
    aov: x.n ? r2(x.total / x.n) : null, profitPerOrder: x.profitN ? r2(x.profit / x.profitN) : null,
    returnRate: rate(x.returned, x.finals),
  }));
}

const isPack = (b) => b === 'a4x3' || b === 'a4x4p';

/** Day, week or month buckets of a period (same rule as the Profit page). */
export function buckets(from, to) {
  const key = (d) => d.toISOString().slice(0, 10);
  const at = (k) => new Date(`${k}T00:00:00Z`);
  const days = Math.round((at(to) - at(from)) / 864e5) + 1;
  const unit = days <= 14 ? 'day' : days <= 210 ? 'week' : 'month'; // a share per day is too jumpy past two weeks
  const out = [];
  let k = from;
  while (k <= to) {
    const d = at(k);
    let end;
    if (unit === 'day') end = k;
    else if (unit === 'week') end = key(new Date(d.getTime() + 6 * 864e5));
    else end = key(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)));
    if (end > to) end = to;
    out.push({ key: k, end });
    k = key(new Date(at(end).getTime() + 864e5));
  }
  return { unit, list: out };
}

/** The share of 3+ A4 packs among the orders placed in each bucket. */
export function packTrend(orders, from, to) {
  const b = buckets(from, to);
  return {
    unit: b.unit,
    points: b.list.map((x) => {
      const inB = orders.filter((o) => o.created >= x.key && o.created <= x.end && o.bundle);
      const packs = inB.filter((o) => isPack(o.bundle)).length;
      return { key: x.key, end: x.end, n: inB.length, packs, share: inB.length ? Math.round((packs / inB.length) * 1000) / 10 : null };
    }),
  };
}

const normKey = (v) => String(v || '').trim().toLowerCase().replace(/[\s_]+/g, '-');
const NONE = '(none)';

/** How an order or an ad is grouped at a level of the sources table. */
function sourceKey(x, level) {
  const s = x.source || '';
  const c = normKey(x.campaign) || NONE;
  const a = normKey(x.content) || NONE;
  if (level === 'source') return s;
  if (level === 'campaign') return `${s} / ${c}`;
  return `${s} / ${c} / ${a}`;
}

export const SOURCE_LEVELS = ['source', 'campaign', 'content', 'landing', 'lang'];
const LANGS = { fr: 'French', en: 'English', ar: 'Arabic' };
// ---------------------------------------------------------------- the photo gift ad pages

export const VISIT_STEPS = ['Visits', 'Design tapped', 'Editor open', 'Photos added', 'Added to cart', 'Checkout', 'Order sent'];

/**
 * How far the visitors got: visits is op analytics' [{ lp, v, lang, steps, orders }],
 * pick what to keep ('' = all). bars: a line per step with its share of the visits;
 * rows: page by page, version by version and language by language, best first.
 */
export function visitStats(visits, pick = {}) {
  const list = (visits ?? []).filter((x) => ['lp', 'v', 'lang'].every((k) => !pick[k] || x[k] === pick[k]));
  const sum = (l) => ({ steps: VISIT_STEPS.map((_, i) => l.reduce((n, x) => n + (Number(x.steps[i]) || 0), 0)), orders: l.reduce((n, x) => n + x.orders, 0) });
  const all = sum(list);
  return {
    pages: [...new Set((visits ?? []).map((x) => x.lp))].sort(),
    orders: all.orders,
    bars: VISIT_STEPS.map((label, i) => ({ label, n: all.steps[i], pct: rate(all.steps[i], all.steps[0]) })),
    rows: list.map((x) => ({ ...x, visits: x.steps[0], editor: x.steps[2], cart: x.steps[4], orderPct: rate(x.orders, x.steps[0]) }))
      .sort((a, b) => b.orders - a.orders || b.visits - a.visits),
  };
}

const landingOf = (o) => (o.lp ? `/lp/${o.lp}/` : o.landing || 'unknown');

/**
 * Orders, delivered %, revenue, ad spend (matched by platform, campaign and
 * ad from the Expenses tab), ROAS, cost per delivered order and profit, by
 * source, campaign or ad; by landing page or language without ad spend.
 * Ranked by profit; ad spend that matches no order stays visible.
 */
export function sourceStats(orders, ads, level = 'source') {
  const withAds = ['source', 'campaign', 'content'].includes(level);
  const map = new Map();
  const row = (key) => {
    if (!map.has(key)) map.set(key, { key, orders: 0, delivered: 0, finals: 0, revenue: 0, beforeAds: 0, missing: false, ads: withAds ? 0 : null });
    return map.get(key);
  };
  orders.forEach((o) => {
    const key = level === 'landing' ? landingOf(o) : level === 'lang' ? LANGS[o.lang] || o.lang || 'unknown' : sourceKey(o, level);
    const x = row(key);
    x.orders++;
    if (o.final) x.finals++;
    if (o.final === 'Delivered') x.delivered++;
    x.revenue += Number(o.revenue) || 0;
    if (o.profit === null || o.profit === undefined) x.missing = true;
    else x.beforeAds += o.profit;
  });
  if (withAds) {
    ads.forEach((a) => {
      const key = a.source ? sourceKey(a, level) : 'Not linked';
      row(key).ads += Number(a.mad) || 0;
    });
  }
  return [...map.values()].map((x) => {
    const profit = x.beforeAds - (x.ads || 0);
    return {
      key: x.key, orders: x.orders, delivered: x.delivered, deliveredPct: rate(x.delivered, x.finals),
      revenue: r2(x.revenue), ads: x.ads === null ? null : r2(x.ads),
      roas: x.ads ? r2(x.revenue / x.ads) : null,
      costPerDelivered: x.ads && x.delivered ? r2(x.ads / x.delivered) : null,
      profit: r2(profit), missing: x.missing, loss: profit < 0,
    };
  }).sort((a, b) => b.profit - a.profit || b.orders - a.orders);
}

const cityKey = (v) => String(v || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ');

/** Orders, delivered %, returns per city; flags cities that return far more than the rest. */
export function cityStats(orders) {
  const map = new Map();
  let finals = 0;
  let returned = 0;
  orders.forEach((o) => {
    const k = cityKey(o.city) || 'unknown';
    if (!map.has(k)) map.set(k, { key: k, name: String(o.city || '').trim() || 'Unknown', orders: 0, delivered: 0, returned: 0, finals: 0 });
    const x = map.get(k);
    x.orders++;
    if (o.final) { x.finals++; finals++; }
    if (o.final === 'Delivered') x.delivered++;
    if (o.final === 'Returned') { x.returned++; returned++; }
  });
  const overall = finals ? returned / finals : 0;
  return {
    overall: rate(returned, finals),
    list: [...map.values()].map((x) => {
      const rr = x.finals ? x.returned / x.finals : 0;
      return { ...x, deliveredPct: rate(x.delivered, x.finals), returnRate: rate(x.returned, x.finals), high: x.finals >= 5 && rr >= Math.max(0.25, overall * 1.5) };
    }).sort((a, b) => b.orders - a.orders || a.name.localeCompare(b.name)),
  };
}

// ---------------------------------------------------------------- insights

const times = (a, b) => Math.round((a / b) * 10) / 10;

/**
 * 3 to 5 plain findings, each backed by at least MIN_ORDERS orders; none
 * when the data can't support one.
 */
export function insights(orders, ads = []) {
  const out = [];
  const posters = posterStats(orders);
  const cats = posters.categories.filter((c) => c.orders > 0);
  if (cats.length >= 2) {
    const avg = cats.reduce((n, c) => n + c.units, 0) / cats.length;
    const best = cats.slice().sort((a, b) => b.units - a.units)[0];
    if (best.orders >= MIN_ORDERS && avg > 0 && best.units >= 1.5 * avg) {
      out.push({ key: 'category', tone: 'good', text: `${best.name} posters sell ${times(best.units, avg)}× more than the average category (${best.units} posters in ${best.orders} orders).` });
    }
  }
  const withProfit = orders.filter((o) => o.profit !== null && o.profit !== undefined);
  const avgProfit = withProfit.length ? withProfit.reduce((n, o) => n + o.profit, 0) / withProfit.length : null;
  const bundles = bundleStats(orders).filter((b) => b.n >= MIN_ORDERS && b.profitPerOrder !== null);
  if (bundles.length && avgProfit > 0) {
    const best = bundles.sort((a, b) => b.profitPerOrder - a.profitPerOrder)[0];
    if (best.profitPerOrder >= 1.2 * avgProfit) {
      out.push({ key: 'bundle', tone: 'good', text: `${best.label} orders bring ${fmt(best.profitPerOrder)} MAD profit each, ${times(best.profitPerOrder, avgProfit)}× the average order.` });
    }
  }
  const campaigns = sourceStats(orders, ads, 'campaign').filter((s) => s.key !== 'Not linked' && s.orders >= MIN_ORDERS);
  if (campaigns.length >= 2) {
    const best = campaigns.slice().sort((a, b) => b.profit / b.orders - a.profit / a.orders)[0];
    if (best.profit > 0) out.push({ key: 'source', tone: 'good', text: `${best.key.replace(/ \/ \(none\)$/, '')} brings the most profit per order: ${fmt(best.profit / best.orders)} MAD after ads.` });
  }
  campaigns.filter((s) => s.loss).slice(-1).forEach((s) => {
    out.push({ key: 'loss', tone: 'bad', text: `${s.key.replace(/ \/ \(none\)$/, '')} lost ${fmt(-s.profit)} MAD after ads over ${s.orders} orders.` });
  });
  const cities = cityStats(orders);
  const worst = cities.list.filter((c) => c.finals >= MIN_ORDERS && c.high).sort((a, b) => b.returnRate - a.returnRate)[0];
  if (worst) out.push({ key: 'city', tone: 'bad', text: `${worst.name} returns ${fmt(worst.returnRate)}% of parcels (all cities: ${fmt(cities.overall)}%).` });
  return out.slice(0, 5);
}
