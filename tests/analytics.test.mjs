// Analytics page (owner only): the server's `analytics` action (orders of a
// period, ad spend, the simulator's baseline, targets) and the page's pure
// maths (src/lib/analytics.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adminShop, todayKey, addDays } from './support/admin-shop.mjs';
import {
  simInputs, simulate, scenarios, levers, setShare, pace, perOrder,
  posterStats, bundleStats, packTrend, sourceStats, cityStats, insights, visitStats, MIN_ORDERS,
} from '../src/lib/analytics.js';

// The live prices: A4 149 / 109 / 99, A3 179 / 159 / 149, delivery 35 (free from 3), Iris duo 269.
const LIVE = { a4_price_1: 149 };
const A4 = (qty = 1, id = 'majorelle') => ({ type: 'catalog', id, size: 'a4', qty });
const A3 = (qty = 1, id = 'atlas') => ({ type: 'catalog', id, size: 'a3', qty });
const IRIS = (format = 'duo', eyes = 2) => ({ type: 'iris', qty: 1, eyes, format, bg: 'black', layout: 'merge' });
const DESIGN = { type: 'design', size: 'a4', qty: 1, fileName: 'Vacances.jpg' };

const month = () => ({ from: addDays(todayKey(), -29), to: todayKey() });
const analytics = (shop, extra = {}) => {
  const r = shop.owner('analytics', { ...month(), ...extra });
  assert.equal(r.ok, true, r.error);
  return r;
};
const move = (shop, id, status) => assert.equal(shop.owner('update', { id, status }).ok, true);
const setCell = (shop, id, header, value) => {
  const rows = shop.env.sheets.Orders.rows;
  const col = rows[0].findIndex((h) => String(h).toLowerCase().startsWith(header.toLowerCase()));
  rows.find((r) => r[0] === id)[col] = value;
};

/** The owner's mix: 3 × 1 A4, 1 × 2 A4, 4 × 3 A4, 1 × 1 A3, 1 Iris duo, all confirmed. */
function mixShop() {
  const shop = adminShop(LIVE);
  const carts = [[A4()], [A4()], [A4()], [A4(2)], [A4(3)], [A4(3)], [A4(3)], [A4(3)], [A3()], [IRIS()]];
  carts.forEach((c) => move(shop, shop.order(c), 'Confirmed'));
  return shop;
}

test('simulator: hand-checked case, 50 orders, the current mix, 15% returns, 30 MAD ads per order', () => {
  const shop = mixShop();
  const { sim } = analytics(shop);
  assert.equal(sim.example, false, '10 orders: the real mix');
  assert.equal(sim.orders, 10);
  assert.deepEqual(Object.fromEntries(Object.entries(sim.groups).map(([k, g]) => [k, g.share])), { a4x1: 30, a4x2: 10, a4x3: 40, a3x1: 10, mix: 0, iris: 10, design: 0 });
  // Per group: what it brings in, and what it costs delivered / returned (print + frame + packaging [+ Ameex 35]).
  assert.deepEqual([sim.groups.a4x1.revenue, sim.groups.a4x1.costDelivered, sim.groups.a4x1.costReturned], [184, 83, 48]);
  assert.deepEqual([sim.groups.a4x2.revenue, sim.groups.a4x2.costDelivered, sim.groups.a4x2.costReturned], [253, 121, 86]);
  assert.deepEqual([sim.groups.a4x3.revenue, sim.groups.a4x3.costDelivered, sim.groups.a4x3.costReturned], [297, 159, 124]);
  assert.deepEqual([sim.groups.a3x1.revenue, sim.groups.a3x1.costDelivered, sim.groups.a3x1.costReturned], [214, 103, 68]);
  assert.deepEqual([sim.groups.iris.revenue, sim.groups.iris.costDelivered, sim.groups.iris.costReturned], [269, 71, 36]);
  // No order yet: priced with priceCart (2 A4 + 1 A3 = 2 × 99 + 149, free delivery).
  assert.equal(sim.groups.mix.from, 'prices');
  assert.equal(sim.groups.mix.revenue, 347);

  const inp = { ...simInputs(sim, { days: 30, monthDays: 30, kind: 'orders', value: 50 }), returnRate: 15, adsPerOrder: 30, fixedMonth: 0 };
  const r = simulate(sim, inp);
  // By hand: delivered revenue .3×184 + .1×253 + .4×297 + .1×214 + .1×269 = 247.6
  //          delivered cost   .3×83  + .1×121 + .4×159 + .1×103 + .1×71  = 118
  //          returned cost    .3×48  + .1×86  + .4×124 + .1×68  + .1×36  = 83
  // per order: .85 × 247.6 = 210.46 in; .85 × 118 + .15 × 83 = 112.75 out; − 30 ads = 67.71
  assert.equal(r.orders, 50);
  assert.equal(r.revenue, 10523);
  assert.equal(r.costs, 5637.5);
  assert.equal(r.ads, 1500);
  assert.equal(r.profit, 3385.5);
  assert.equal(r.profitPerOrder, 67.71);
  assert.equal(r.margin, 32.2);
  assert.equal(r.ordersPerDay, 1.7);
  assert.equal(r.adsPerDay, 50);
  assert.equal(r.adsPerDayUsd, 5);
  assert.deepEqual(r.frames, { A4: 85, A3: 5, A5: 5 });
  assert.deepEqual([r.delivered, r.returned], [43, 7]);

  // ×0.5 / target / ×2, like the owner's table (≈1,200 / 3,300 / 6,750)
  const s = scenarios(sim, inp);
  assert.deepEqual(s.map((x) => x.orders), [25, 50, 100]);
  assert.deepEqual(s.map((x) => x.profit), [1692.75, 3385.5, 6771]);

  // A fixed 150 MAD a month comes off once.
  assert.equal(simulate(sim, { ...inp, fixedMonth: 150 }).profit, 3235.5);
  // Profit mode: the orders needed for 3,000 MAD after 150 fixed: ceil(3150 / 67.71) = 47.
  const p = simulate(sim, { ...inp, kind: 'profit', value: 3000, fixedMonth: 150 });
  assert.equal(p.orders, 47);
  assert.ok(p.profit >= 3000);
});

test('simulator: what-ifs, the lever that matters most, and an impossible target', () => {
  const shop = mixShop();
  const { sim } = analytics(shop);
  const inp = { ...simInputs(sim, { kind: 'orders', value: 50 }), returnRate: 15, adsPerOrder: 30, fixedMonth: 0 };
  // Frame price: A4 frames 10 MAD dearer → 85 × ... per order 1.7 × 10 = 17 MAD less each.
  const dear = simulate(sim, { ...inp, frame: { ...inp.frame, A4: inp.frame.A4 + 10 } });
  assert.equal(dear.profit, 3385.5 - 50 * 17);
  // More 3-packs: the others shrink in proportion and the mix still adds to 100.
  const mix = setShare(inp.mix, 'a4x3', 55);
  assert.equal(mix.a4x3, 55);
  assert.equal(Math.round(Object.values(mix).reduce((n, v) => n + v, 0)), 100);
  assert.equal(mix.a4x1, 22.5);
  // Levers, biggest first, each worth something.
  const l = levers(sim, inp);
  assert.deepEqual(l.map((x) => x.key).sort(), ['ads', 'frames', 'packs', 'returns']);
  assert.ok(l.every((x, i) => x.gain > 0 && (i === 0 || l[i - 1].gain >= x.gain)));
  const returns = l.find((x) => x.key === 'returns');
  assert.equal(returns.text, 'Cutting returns from 15% to 5%');
  // 10 points fewer returns on 50 orders: 5 more delivered (+247.6 − 118) and 5 fewer returned (+83).
  assert.equal(returns.gain, Math.round(50 * 0.1 * (247.6 - 118 + 83) * 100) / 100);
  // Every order losing money: no number of orders reaches a profit.
  const bad = simulate(sim, { ...inp, kind: 'profit', value: 1000, adsPerOrder: 500 });
  assert.equal(bad.impossible, true);
  assert.deepEqual(scenarios(sim, { ...inp, kind: 'profit', value: 1000, adsPerOrder: 500 }), []);
});

test('simulator: too few orders starts from a labelled example mix, priced from Settings', () => {
  const shop = adminShop(LIVE);
  const { sim } = analytics(shop);
  assert.equal(sim.example, true);
  assert.equal(sim.returnRateFrom, 'example');
  assert.equal(sim.adsFrom, 'example');
  assert.equal(Object.values(sim.groups).reduce((n, g) => n + g.share, 0), 100);
  assert.equal(sim.groups.a4x1.revenue, 184); // 149 + 35, from priceCart
  assert.equal(sim.groups.a4x3.revenue, 297);
  assert.equal(sim.returnRate, 0.15);
  assert.equal(sim.adsPerOrder, 30);
  assert.deepEqual(sim.frame, { A4: 30, A3: 43, A5: 18 });
  const p = perOrder(sim, simInputs(sim));
  assert.ok(p.afterAds > 0);
});

test('bundles: each order grouped by what is inside', () => {
  const shop = adminShop(LIVE);
  const carts = {
    a4x1: [A4()], a4x2: [A4(2)], a4x3: [A4(3)], a4x4p: [A4(2), A4(2, 'atlas')], a3x1: [A3()],
    mix: [A4(), A3()], 'iris-solo': [IRIS('solo', 1)], 'iris-duo': [IRIS()], 'iris-family': [IRIS('family', 4)], design: [A4(), DESIGN],
  };
  const ids = {};
  for (const [k, c] of Object.entries(carts)) { ids[k] = shop.order(c); move(shop, ids[k], 'Confirmed'); }
  const extra = shop.order([A3(2)]); // 2 A3: a mix
  move(shop, extra, 'Confirmed');
  const r = analytics(shop);
  for (const [k, id] of Object.entries(ids)) assert.equal(r.orders.find((o) => o.id === id).bundle, k, k);
  assert.equal(r.orders.find((o) => o.id === extra).bundle, 'mix');
  const stats = bundleStats(r.orders);
  const pack = stats.find((b) => b.key === 'a4x3');
  assert.equal(pack.n, 1);
  assert.equal(pack.aov, 297);
  assert.equal(pack.profitPerOrder, 297 - 159);
  assert.equal(stats.find((b) => b.key === 'mix').n, 2);
  assert.equal(Math.round(stats.reduce((n, b) => n + (b.share || 0), 0)), 100);
  // No customer name, phone or address goes to the page.
  const text = JSON.stringify(r.orders);
  for (const word of ['Salma', '0612345678', 'Agdal']) assert.ok(!text.includes(word), word);
});

test('bundles: return rate, and the 3-pack share over time', () => {
  const orders = [
    { id: 'a', created: '2026-12-01', bundle: 'a4x3', final: 'Delivered', total: 297, profit: 138, revenue: 297 },
    { id: 'b', created: '2026-12-01', bundle: 'a4x1', final: 'Returned', total: 184, profit: -48, revenue: 0 },
    { id: 'c', created: '2026-12-02', bundle: 'a4x3', final: 'Returned', total: 297, profit: -124, revenue: 0 },
    { id: 'd', created: '2026-12-02', bundle: 'a4x4p', final: '', total: 396, profit: 170, revenue: 396 },
  ];
  const b = bundleStats(orders);
  assert.equal(b.find((x) => x.key === 'a4x3').returnRate, 50);
  assert.equal(b.find((x) => x.key === 'a4x1').returnRate, 100);
  assert.equal(b.find((x) => x.key === 'a4x4p').returnRate, null, 'on its way: not finished yet');
  const t = packTrend(orders, '2026-12-01', '2026-12-03');
  assert.equal(t.unit, 'day');
  assert.deepEqual(t.points.map((p) => p.share), [50, 100, null]);
});

test('sources: ad spend matched by platform, campaign and ad; ranked by profit; losses flagged', () => {
  const shop = adminShop(LIVE);
  const today = todayKey();
  const a = shop.order([A4(3)]);
  const b = shop.order([A4()]);
  const c = shop.order([A4()]);
  move(shop, a, 'Delivered');
  move(shop, b, 'Delivered');
  move(shop, c, 'Returned');
  setCell(shop, a, 'Source', 'facebook / paid_social / winter-sale | lp=fan | v=a | content: story-1 | landing: /lp/fan/');
  setCell(shop, b, 'Source', 'ig / story / winter-sale | content: story-2 | landing: /lp/fan/');
  setCell(shop, c, 'Source', 'tiktok / cpc / launch | landing: /fr/');
  // The form's example uses "·"; "/" works too. One ad without platform stays "Not linked".
  const save = (name, amount, platform) => assert.equal(shop.owner('expenseSave', { expense: { name, category: 'Ads', amount, currency: 'MAD', repeat: { kind: 'once' }, start: today, platform } }).ok, true);
  save('Meta winter', 100, 'Meta · Winter sale · story-1');
  save('Meta winter 2', 40, 'facebook / winter-sale / story-2');
  save('TikTok', 150, 'TikTok / launch');
  save('Boost', 20, '');
  const r = analytics(shop);
  assert.deepEqual(r.ads.find((x) => x.name === 'Meta winter'), { day: today, mad: 100, source: 'Meta', campaign: 'winter sale', content: 'story-1', name: 'Meta winter' });

  const src = sourceStats(r.orders, r.ads, 'source');
  assert.deepEqual(src.map((x) => x.key), ['Meta', 'Not linked', 'TikTok']);
  const meta = src[0];
  assert.equal(meta.orders, 2);
  assert.equal(meta.ads, 140);
  assert.equal(meta.revenue, 297 + 184);
  assert.equal(meta.profit, 297 - 159 + 184 - 83 - 140);
  assert.equal(meta.roas, Math.round((481 / 140) * 100) / 100);
  assert.equal(meta.costPerDelivered, 70);
  assert.equal(meta.deliveredPct, 100);
  const tiktok = src.find((x) => x.key === 'TikTok');
  assert.equal(tiktok.profit, -48 - 150);
  assert.equal(tiktok.loss, true);
  assert.equal(tiktok.deliveredPct, 0);
  assert.equal(src.find((x) => x.key === 'Not linked').ads, 20);

  const camp = sourceStats(r.orders, r.ads, 'campaign');
  assert.equal(camp.find((x) => x.key === 'Meta / winter-sale').ads, 140, '"Winter sale" and "winter-sale" are one campaign');
  const ad = sourceStats(r.orders, r.ads, 'content');
  assert.equal(ad.find((x) => x.key === 'Meta / winter-sale / story-1').ads, 100);
  assert.equal(ad.find((x) => x.key === 'Meta / winter-sale / story-1').orders, 1);
  const land = sourceStats(r.orders, r.ads, 'landing');
  assert.equal(land.find((x) => x.key === '/lp/fan/').orders, 2);
  assert.equal(land[0].ads, null, 'landing pages: no ad spend to match');
  assert.equal(sourceStats(r.orders, r.ads, 'lang').find((x) => x.key === 'French').orders, 3);
});

test('posters, categories, never sold; cities with many returns', () => {
  const shop = adminShop(LIVE);
  const a = shop.order([A4(2, 'majorelle'), A4(1, 'atlas')]);
  const b = shop.order([A3(1, 'majorelle')], { name: 'Omar', phone: '0611111111', city: 'Casablanca', address: 'Maarif', note: '' });
  move(shop, a, 'Delivered');
  move(shop, b, 'Returned');
  const r = analytics(shop);
  const p = posterStats(r.orders, r.products);
  const maj = p.list.find((x) => x.key === 'majorelle');
  assert.equal(maj.orders, 2);
  assert.equal(maj.units, 3);
  assert.deepEqual([maj.a4, maj.a3], [2, 1]);
  assert.equal(maj.returnRate, 50);
  assert.ok(p.top.length >= 1 && p.top[0].profit >= p.top[p.top.length - 1].profit);
  assert.deepEqual(p.never, [], 'both posters sold');
  assert.deepEqual(posterStats(r.orders.filter((o) => o.id === b), r.products).never.map((x) => x.id), ['atlas']);
  const cities = cityStats(r.orders);
  assert.equal(cities.list.find((c) => c.name === 'Casablanca').returnRate, 100);
  assert.equal(cities.overall, 50);
});

test('insights: only with at least 10 orders behind them', () => {
  const few = Array.from({ length: MIN_ORDERS - 1 }, (_, i) => ({
    id: `o${i}`, created: '2026-12-01', bundle: 'a4x3', final: 'Returned', total: 297, profit: -124, revenue: 0, city: 'Casablanca',
    source: 'Meta', campaign: 'x', content: '', lang: 'fr', lines: [{ key: 'p', type: 'catalog', name: 'P', category: 'Football', size: 'A4', qty: 3, revenue: 0, profit: -124 }],
  }));
  assert.deepEqual(insights(few, []), []);

  const many = [];
  for (let i = 0; i < 12; i++) many.push({ id: `f${i}`, created: '2026-12-01', bundle: 'a4x3', final: 'Delivered', total: 297, profit: 138, revenue: 297, city: 'Rabat', source: 'Meta', campaign: 'story', content: '', lang: 'fr', lines: [{ key: 'f', type: 'catalog', name: 'Goal', category: 'Football', size: 'A4', qty: 3, revenue: 297, profit: 138 }] });
  for (let i = 0; i < 10; i++) many.push({ id: `c${i}`, created: '2026-12-01', bundle: 'a4x1', final: i < 5 ? 'Returned' : 'Delivered', total: 184, profit: i < 5 ? -48 : 101, revenue: i < 5 ? 0 : 184, city: 'Casablanca', source: 'TikTok', campaign: 'launch', content: '', lang: 'fr', lines: [{ key: 'm', type: 'catalog', name: 'Calm', category: 'Motivation', size: 'A4', qty: 1, revenue: 0, profit: 0 }] });
  const ads = [{ day: '2026-12-01', mad: 900, source: 'TikTok', campaign: 'launch', content: '' }];
  const text = insights(many, ads).map((x) => x.text).join('\n');
  assert.match(text, /Football posters sell 1\.6× more than the average category/);
  assert.match(text, /3 A4 orders bring 138 MAD profit each/);
  assert.match(text, /Meta \/ story brings the most profit per order/);
  assert.match(text, /TikTok \/ launch lost/);
  assert.match(text, /Casablanca returns 50% of parcels/);
});

test('an empty period: nothing breaks, every table is empty', () => {
  const shop = adminShop(LIVE);
  const id = shop.order([A4()]);
  move(shop, id, 'Delivered');
  const r = analytics(shop, { from: '2020-01-01', to: '2020-01-31' });
  assert.deepEqual(r.orders, []);
  assert.deepEqual(r.ads, []);
  assert.deepEqual(posterStats(r.orders, r.products).top, []);
  assert.equal(posterStats(r.orders, r.products).never.length, r.products.length);
  assert.ok(bundleStats(r.orders).every((b) => b.n === 0 && b.share === null && b.aov === null));
  assert.deepEqual(sourceStats(r.orders, r.ads), []);
  assert.deepEqual(cityStats(r.orders).list, []);
  assert.deepEqual(insights(r.orders, r.ads), []);
  assert.ok(packTrend(r.orders, '2020-01-01', '2020-01-31').points.every((p) => p.share === null));
});

test('targets: saved in the Targets tab, progress and pace against it', () => {
  const shop = adminShop(LIVE);
  const today = todayKey();
  const from = addDays(today, -9);
  const to = addDays(today, 20); // 30 days, 10 gone, 20 left
  assert.equal(shop.staff('targetSave', { target: { from, to, kind: 'orders', value: 60 } }).error, 'owner-only');
  assert.equal(shop.owner('targetSave', { target: { from, to, kind: 'orders', value: -3 } }).error, 'invalid');
  assert.equal(shop.owner('targetSave', { target: { from: to, to: from, kind: 'orders', value: 3 } }).error, 'invalid');
  const saved = shop.owner('targetSave', { target: { from, to, kind: 'orders', value: 60, assumptions: { returnRate: 15, adsPerOrder: 30, mix: { a4x3: 40 }, secret: 'x' } } });
  assert.equal(saved.ok, true, saved.error);
  const row = shop.env.sheets.Targets.rows[1];
  assert.deepEqual(JSON.parse(JSON.stringify(row.slice(0, 5))), ['TGT-1', from, to, 'Orders', 60]);
  assert.deepEqual(JSON.parse(row[7]), { returnRate: 15, adsPerOrder: 30, mix: { a4x3: 40 } });

  const ids = [shop.order([A4()]), shop.order([A4(3)]), shop.order([A4()])];
  move(shop, ids[0], 'Delivered');
  move(shop, ids[1], 'Confirmed');
  // still New: not counted
  const r = analytics(shop);
  assert.equal(r.target.id, 'TGT-1');
  assert.equal(r.progress.orders, 2);
  assert.equal(r.progress.profit, 184 - 83);
  assert.deepEqual([r.progress.days, r.progress.elapsed, r.progress.left], [30, 10, 20]);
  const p = pace(r.target, r.progress);
  assert.equal(p.need, 2.9); // 58 left over 20 days
  assert.equal(p.now, 0.2); // 2 in 10 days
  assert.equal(p.tone, 'bad');
  // On pace / nearly on pace
  assert.equal(pace({ kind: 'orders', value: 30 }, { orders: 10, days: 30, elapsed: 10, left: 20 }).tone, 'good');
  assert.equal(pace({ kind: 'orders', value: 30 }, { orders: 9, days: 30, elapsed: 10, left: 20 }).tone, 'ok');
  assert.equal(pace({ kind: 'profit', value: 1000 }, { profit: 1200, days: 30, elapsed: 3, left: 27 }).reached, true);
});

test('analytics is owner only, checked on the server', () => {
  const shop = adminShop(LIVE);
  move(shop, shop.order([A4()]), 'Delivered');
  assert.equal(shop.staff('analytics', month()).error, 'owner-only');
  assert.equal(shop.owner('analytics', { from: 'x', to: 'y' }).error, 'invalid');
});

test('visits of the ad pages: counted without the lock, added up per day, read by the owner with the real orders', () => {
  const shop = adminShop({ settings: LIVE });
  const { env } = shop;
  const send = (o) => env.post({ action: 'step', lp: 'photo-love', v: 'a', lang: 'fr', steps: ['lp_view'], ...o });
  assert.equal(send({}).ok, true);
  assert.equal(send({ steps: ['template_click', 'editor_open', 'nonsense'] }).ok, true);
  assert.equal(send({ v: 'b', lang: 'ar' }).ok, true);
  for (const bad of [{ lp: '=1+1' }, { lp: '' }, { steps: [] }, { steps: ['x'] }, { steps: 'lp_view' }]) assert.equal(send(bad).error, 'invalid');
  const tab = env.sheets['Landing pages'];
  assert.equal(tab.rows.length, 4);
  assert.deepEqual([...tab.rows[1]], [todayKey(), 'photo-love', 'a', 'fr', 1, 0, 0, 0, 0, 0, 0]);
  const id = shop.order([A4()]);
  setCell(shop, id, 'Source', 'facebook / love | lp=photo-love | v=b | template: love-letter');
  setCell(shop, id, 'Language', 'ar');
  const { visits } = analytics(shop);
  assert.deepEqual(visits, [
    { lp: 'photo-love', v: 'a', lang: 'fr', steps: [1, 1, 1, 0, 0, 0, 0], orders: 0 },
    { lp: 'photo-love', v: 'b', lang: 'ar', steps: [1, 0, 0, 0, 0, 0, 0], orders: 1 },
  ]);
  const s = visitStats(visits, { v: 'b' });
  assert.deepEqual([s.pages, s.orders, s.bars[0].n, s.rows[0].orderPct], [['photo-love'], 1, 1, 100]);
  assert.equal(visitStats(visits).bars[1].pct, 50);
  assert.deepEqual(visitStats(undefined).pages, []);
  assert.equal(env.post({ action: 'admin', op: 'analytics', idToken: 'nobody' }).ok, false);

  // Days gone by: one row per day, page, version and language; today's rows stay as they are.
  const old = addDays(todayKey(), -3);
  tab.rows.splice(1, 0, ...Array.from({ length: 4198 }, (_, i) => [old, 'photo-love', i % 2 ? 'a' : 'b', 'fr', 1, i % 4 ? 0 : 1, 0, 0, 0, 0, 0]));
  tab.rows.splice(tab.rows.length - 1, 1); // 4200 rows in all with the header
  while (tab.rows.length < 4200) tab.rows.push([todayKey(), 'photo-love', 'a', 'fr', 1, 0, 0, 0, 0, 0, 0]);
  tab.rows.length = 4200;
  const total = () => tab.rows.slice(1).reduce((n, r) => n + r[4], 0);
  const before = total();
  assert.equal(send({}).ok, true);
  assert.equal(total(), before + 1);
  assert.ok(tab.rows.length < 10, String(tab.rows.length));
  assert.deepEqual([...tab.rows[1]].slice(0, 5), [old, 'photo-love', 'b', 'fr', 2099]);
});
