// The kanban pipeline and auto-send to Ameex: the two courier statuses, the
// "Auto send" mark set by moves made in the admin (one change, a drag, a bulk
// move, "Advance received"), op ameexAuto (20 a call, checks first, Courier
// success / Courier failed), Retry, no duplicates, the 5-minute safety net,
// the print queue; then the page's Undo window (src/lib/autosend.js) and the
// board helpers (src/lib/admin.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shop, noSecrets, SANDBOX_KEYS } from './support/ameex-shop.mjs';
import { createAutoSend, UNDO_MS } from '../src/lib/autosend.js';
import {
  printQueue, inPrintQueue, autoSendIds, needsSendButton, isStale, timeAgo, customerHistory, historyOf, historyText, historyBad,
  callBackState, columnOrders, columnStats, canSendToAmeex, ameexSentAt, ownerTotals, dashboardStats,
} from '../src/lib/admin.js';

const OWNER = 'own.er.tok';
const STAFF = 'sta.ff.tok';
const ADD = '/Delivery/Parcels/Action/Type/Add';

/** A shop with auto-send on (unless off: true). */
function autoShop({ off = false, ...opts } = {}) {
  const s = shop(opts);
  const setting = (key, value) => { s.env.sheets.Settings.rows.find((r) => r[0] === key)[1] = value; };
  setting('ameex_auto_send', off ? 'FALSE' : 'TRUE');
  const adds = () => s.env.sent.ameex.filter((c) => c.path === ADD).length;
  const move = (ids, status, tok = OWNER) => s.admin(tok, 'updateStatuses', { changes: ids.map((orderId) => ({ orderId, status })) });
  const auto = (ids, tok = OWNER) => s.admin(tok, 'ameexAuto', { ids });
  const fresh = (opts2) => s.order(opts2).id;
  return { ...s, setting, adds, move, auto, fresh };
}

// ---------------------------------------------------------------- the mark: which moves send

test('auto-send mark: set by a single change, a drag of many, a bulk move and "Advance received"; never with auto-send off', () => {
  const { admin, row, move, fresh, setting } = autoShop();
  const one = fresh();
  assert.equal(admin(OWNER, 'update', { id: one, status: 'Confirmed' }).order.autoQueued !== '', true, 'one status change');
  const many = [fresh(), fresh(), fresh()];
  const r = move(many, 'Confirmed'); // a drag of three cards, or "Move to" on three selected
  r.results.forEach((x) => assert.ok(x.order.autoQueued, x.orderId));
  const adv = fresh();
  assert.ok(admin(STAFF, 'advanceReceived', { id: adv }).order.autoQueued, 'Advance received moves it to Confirmed');
  const advMany = [fresh(), fresh()];
  admin(OWNER, 'advanceReceived', { ids: advMany }).results.forEach((x) => assert.ok(x.order.autoQueued));
  assert.equal(typeof row(one)['Auto send'].getTime, 'function', 'a date in the sheet');
  // Off: no mark.
  setting('ameex_auto_send', 'FALSE');
  const quiet = fresh();
  assert.equal(admin(OWNER, 'update', { id: quiet, status: 'Confirmed' }).order.autoQueued, '');
});

test('auto-send mark: Undo (moved back) clears it; no mark for an order that already has a parcel; nothing is sent by a move', () => {
  const { env, row, move, fresh, adds, admin } = autoShop();
  const id = fresh();
  move([id], 'Confirmed');
  assert.ok(row(id)['Auto send']);
  move([id], 'New'); // Undo
  assert.equal(row(id)['Auto send'], '');
  assert.equal(row(id).Status, 'New');
  const sent = fresh();
  admin(OWNER, 'update', { id: sent, tracking: 'AMX-1', courier: 'Ameex' });
  move([sent], 'Confirmed');
  assert.equal(row(sent)['Auto send'], '', 'already has a parcel');
  assert.equal(adds(), 0, 'moves never call Ameex: the page sends after its Undo window');
  noSecrets(env, row(id));
});

// ---------------------------------------------------------------- sending

test('auto-send: parcel created -> Courier success, Tracking, COD, courier status, "Auto-sent to Ameex"; the team is told (ids only)', () => {
  const { env, ameex, admin, row, move, auto, fresh } = autoShop();
  const id = fresh();
  admin(OWNER, 'advanceReceived', { id }); // Confirmed, advance paid
  env.sent.pusher.length = 0;
  const r = auto([id], STAFF);
  assert.equal(r.ok, true, JSON.stringify(r));
  const x = r.results[0];
  assert.equal(x.ok, true);
  assert.match(x.code, /^SBX-/);
  assert.equal(x.order.status, 'Courier success');
  assert.equal(x.order.tracking, x.code);
  const saved = row(id);
  assert.equal(saved.Status, 'Courier success');
  assert.equal(saved['COD amount'], x.order.total - 80, 'COD: total minus the paid advance');
  assert.equal(saved['Courier status'], 'Nouveau Colis', 'first status from one MassTracking call');
  assert.equal(saved['Auto send'], '', 'mark cleared');
  assert.match(saved['Status log'], /Auto-sent to Ameex \(sandbox\): SBX-\d+ · COD \d+ DH · staff@example\.com/);
  assert.match(saved['Status log'], /Confirmed → Courier success · staff@example\.com/);
  assert.equal(ameex.parcels[x.code].form.city, '30', 'Casablanca, from the saved Ameex city id');
  assert.deepEqual(env.sent.ameex.filter((c) => c.path.includes('/Tracking/')).length, 0, 'no per-parcel tracking call');
  const ev = env.sent.pusher.filter((p) => p.event === 'order.updated');
  assert.deepEqual(ev.map((p) => p.data), [{ ids: [id], status: 'Courier success', by: 'Yasmine' }], 'ids and status only');
  assert.ok(ameexSentAt({ log: '2026-12-14 10:05 · Auto-sent to Ameex: AMX-1 · COD 220 DH · x' }), 'the pickup sheet finds "Auto-sent" lines');
  move([id], 'Printing');
  assert.equal(row(id).Status, 'Printing');
  noSecrets(env, r);
});

test('auto-send failures, one per reason: Courier failed with the reason (card and Status log); Ameex not called for the checks', () => {
  const refuse = (f) => (f.receiver === 'Refused Person' ? "Le client est dans la liste noire d'Ameex" : '');
  const { env, admin, row, move, auto, fresh, adds, order } = autoShop({ refuse });
  const city = fresh({ city: 'Tiznit' }); // no Ameex city
  const phone = fresh();
  env.sheets.Orders.rows.find((r) => r[0] === phone)[3] = '0812'; // a bad phone
  const zero = order({ items: [{ type: 'catalog', id: 'atlas', size: 'a4', qty: 1 }] }).id;
  const test = fresh();
  const courier = fresh();
  const refused = fresh();
  env.sheets.Orders.rows.find((r) => r[0] === refused)[2] = 'Refused Person';
  admin(OWNER, 'update', { id: test, test: true });
  admin(OWNER, 'update', { id: courier, courier: 'Amana' });
  const ids = [city, phone, zero, test, courier, refused];
  move(ids, 'Confirmed');
  // COD 0: the advance covers the whole order.
  const total = row(zero)['Total (MAD)'];
  admin(OWNER, 'advanceReceived', { id: zero, amount: total });
  const r = auto(ids);
  const by = Object.fromEntries(r.results.map((x) => [x.id, x]));
  assert.match(by[city].reason, /No Ameex city for “Tiznit”/);
  assert.match(by[phone].reason, /not a Moroccan number/);
  assert.match(by[zero].reason, /COD 0 DH/);
  assert.match(by[test].reason, /Test order/);
  assert.match(by[courier].reason, /courier is “Amana”, not Ameex/);
  assert.equal(by[refused].reason, "Le client est dans la liste noire d'Ameex", "Ameex's own message");
  ids.forEach((id) => {
    assert.equal(by[id].failed, true, id);
    assert.equal(by[id].order.status, 'Courier failed');
    assert.equal(by[id].order.courierFailure, by[id].reason);
    assert.equal(row(id).Status, 'Courier failed');
    assert.equal(row(id).Tracking, '');
    assert.ok(row(id)['Status log'].includes(`Not sent to Ameex: ${by[id].reason}`));
    assert.equal(row(id)['Auto send'], '');
  });
  assert.equal(adds(), 1, 'only the refused one reached Ameex');
  noSecrets(env, r);
});

test('Retry: fix the order (phone, Ameex city), then Retry or drag it back to Confirmed; already-sent orders are never resent', () => {
  const { env, admin, row, move, auto, fresh, adds } = autoShop();
  const a = fresh();
  env.sheets.Orders.rows.find((r) => r[0] === a)[3] = '0812';
  const b = fresh({ city: 'Tiznit' });
  move([a, b], 'Confirmed');
  auto([a, b]);
  assert.equal(row(a).Status, 'Courier failed');
  // Fix in the panel, then Retry (ameexAuto from Courier failed).
  assert.equal(admin(STAFF, 'update', { id: a, phone: '12' }).error, 'ameex-phone', 'a bad phone is refused');
  assert.equal(admin(STAFF, 'update', { id: a, phone: '+212 6 11 22 33 44' }).order.phone, '0611223344');
  const r1 = auto([a]);
  assert.equal(r1.results[0].ok, true);
  assert.equal(row(a).Status, 'Courier success');
  assert.equal(row(a)['Courier failure'], '', 'the old reason goes');
  // Fix the city, drag back to Confirmed: the failure goes, the mark comes, then it is sent.
  assert.equal(admin(STAFF, 'update', { id: b, ameexCityId: '999' }).error, 'ameex-city');
  admin(STAFF, 'update', { id: b, ameexCityId: '31' });
  move([b], 'Confirmed');
  assert.equal(row(b)['Courier failure'], '');
  assert.ok(row(b)['Auto send']);
  assert.equal(auto([b]).results[0].ok, true);
  const n = adds();
  // Again, both: they have a parcel now.
  const again = auto([a, b]);
  assert.deepEqual(again.results.map((x) => x.skipped), ['ameex-already', 'ameex-already']);
  move([a], 'Confirmed');
  assert.equal(auto([a]).results[0].skipped, 'ameex-already');
  assert.equal(adds(), n, 'never sent twice');
});

test('no duplicates: a double drag, the same order twice in a call, two pages at once', () => {
  const { auto, move, fresh, adds, row, ameex } = autoShop();
  const id = fresh();
  move([id], 'Confirmed');
  move([id], 'Confirmed'); // dropped twice on the column
  const r = auto([id, id]);
  assert.equal(r.results.length, 1, 'ids are taken once');
  const other = auto([id], STAFF); // a second page, or the safety net, at the same time
  assert.equal(other.results[0].skipped, 'ameex-already');
  assert.equal(adds(), 1);
  assert.equal(Object.keys(ameex.parcels).length, 1);
  assert.equal(row(id).Status, 'Courier success');
});

test('batches: 20 orders a call at most; 25 orders go in two calls; Ameex down leaves them marked for later', () => {
  const { env, auto, move, fresh, adds, row } = autoShop();
  const ids = Array.from({ length: 25 }, () => fresh());
  move(ids, 'Confirmed');
  assert.equal(auto(ids).error, 'invalid', '21+ refused');
  const r1 = auto(ids.slice(0, 20));
  const r2 = auto(ids.slice(20));
  assert.equal(r1.results.filter((x) => x.ok).length + r2.results.filter((x) => x.ok).length, 25);
  assert.equal(adds(), 25);
  // Ameex down: nothing failed, the mark stays, the rest of the batch waits.
  const more = [fresh(), fresh()];
  move(more, 'Confirmed');
  const fetch = env.ctx.UrlFetchApp.fetch;
  env.ctx.UrlFetchApp.fetch = (url, o) => { if (url.startsWith('https://api.ameex.app/')) throw new Error('down'); return fetch(url, o); };
  const down = auto(more);
  env.ctx.UrlFetchApp.fetch = fetch;
  assert.deepEqual(down.results.map((x) => x.pending), ['ameex-down', 'ameex-down']);
  more.forEach((id) => { assert.equal(row(id).Status, 'Confirmed'); assert.ok(row(id)['Auto send']); });
});

test('keys refused: the first order fails with the reason, the rest fail the same way without calling Ameex', () => {
  const { env, auto, move, fresh, row } = autoShop();
  const ids = [fresh(), fresh(), fresh()];
  move(ids, 'Confirmed');
  env.props.set('AMEEX_API_KEY', 'test_wrong');
  env.sent.ameex.length = 0;
  const r = auto(ids);
  assert.ok(r.results.every((x) => x.failed && /refused the keys/.test(x.reason)));
  assert.equal(env.sent.ameex.length, 1, 'one call, not three');
  ids.forEach((id) => assert.equal(row(id).Status, 'Courier failed'));
  noSecrets(env, r);
});

// ---------------------------------------------------------------- safety net

test('5-minute safety net: sends what a closed page left (marked 2+ minutes ago), never a status typed in the sheet', () => {
  const { env, ctx = env.ctx, move, fresh, row, adds, setting } = autoShop({ props: { ...SANDBOX_KEYS } });
  const left = fresh();
  const young = fresh();
  const sheetMoved = fresh();
  move([left, young], 'Confirmed');
  env.sheets.Orders.rows.find((r) => r[0] === sheetMoved)[9] = 'Confirmed'; // typed in the sheet: no mark
  const head = env.sheets.Orders.rows[0];
  env.sheets.Orders.rows.find((r) => r[0] === left)[head.indexOf('Auto send')] = new Date(Date.now() - 3 * 60000);
  env.sent.pusher.length = 0;
  assert.equal(ctx.ameexAutoSync(), 1);
  assert.equal(row(left).Status, 'Courier success');
  assert.equal(row(young).Status, 'Confirmed', 'still inside the page\'s window');
  assert.equal(row(sheetMoved).Status, 'Confirmed', 'not covered: a sheet edit never sends');
  assert.equal(row(sheetMoved).Tracking, '');
  assert.deepEqual(env.sent.pusher.filter((p) => p.event === 'order.updated').map((p) => p.data), [{ ids: [left], status: 'Courier success', by: 'Auto-send' }]);
  // Later: the young one too; a failed one is not tried again; auto-send off: nothing.
  ctx.ameexNow_ = () => Date.now() + 5 * 60000;
  assert.equal(ctx.ameexAutoSync(), 1);
  assert.equal(row(young).Status, 'Courier success');
  const n = adds();
  assert.equal(ctx.ameexAutoSync(), 0);
  const off = fresh();
  move([off], 'Confirmed');
  setting('ameex_auto_send', 'FALSE');
  assert.equal(ctx.ameexAutoSync(), 0);
  assert.equal(adds(), n);
});

test('safety net: Ameex down -> left marked, sent at the next run once Ameex is back', () => {
  const { env, move, fresh, row } = autoShop();
  const id = fresh();
  move([id], 'Confirmed');
  env.ctx.ameexNow_ = () => Date.now() + 3 * 60000;
  const fetch = env.ctx.UrlFetchApp.fetch;
  env.ctx.UrlFetchApp.fetch = (url, o) => { if (url.startsWith('https://api.ameex.app/')) throw new Error('down'); return fetch(url, o); };
  assert.equal(env.ctx.ameexAutoSync(), 0);
  assert.equal(row(id).Status, 'Confirmed');
  env.ctx.UrlFetchApp.fetch = fetch;
  assert.equal(env.ctx.ameexAutoSync(), 1);
  assert.equal(row(id).Status, 'Courier success');
});

// ---------------------------------------------------------------- Ameex statuses, print queue

test('Ameex moves Courier success -> Shipped -> Delivered, and never touches Courier failed', () => {
  const { env, ameex, auto, move, fresh, row } = autoShop();
  const ok = fresh();
  move([ok], 'Confirmed');
  const code = auto([ok]).results[0].code;
  ameex.move(code, 'PICKED_UP');
  env.ctx.ameexSync();
  assert.equal(row(ok).Status, 'Shipped');
  ameex.move(code, 'DELIVERED');
  env.ctx.ameexSync();
  assert.equal(row(ok).Status, 'Delivered');
  // A failed order that somehow has a parcel code: Ameex statuses never move it.
  assert.equal(env.ctx.courierMove_('Courier failed', 'Shipped'), false);
  assert.equal(env.ctx.courierMove_('Courier failed', 'Cancelled'), false);
  assert.equal(env.ctx.courierMove_('Courier success', 'Shipped'), true);
  assert.equal(env.ctx.courierMove_('Courier success', 'Confirmed'), false, 'never backwards');
});

test('print queue: Courier success always; Confirmed only while auto-send is off (page and zip agree)', () => {
  const o = (id, status, extra = {}) => ({ id, status, advancePaid: true, lines: [{ type: 'catalog', size: 'A4', qty: 1, name: id }], ...extra });
  const orders = [o('cs', 'Courier success'), o('cf', 'Confirmed'), o('fail', 'Courier failed'), o('np', 'Courier success', { advancePaid: false }), o('t', 'Courier success', { test: true })];
  const ids = (q) => [...q.A4, ...q.A3, ...q.A5].map((x) => x.order.id);
  assert.deepEqual(ids(printQueue(orders, { on: true, stage: 'Confirmed' })), ['cs']);
  assert.deepEqual(ids(printQueue(orders, { on: false })), ['cs', 'cf']);
  assert.deepEqual(ids(printQueue(orders)), ['cs', 'cf'], 'no settings: as before, plus Courier success');
  assert.equal(inPrintQueue(o('x', 'Courier success')), true);

  const { env, admin, move, auto, fresh, setting, ctx = env.ctx } = autoShop();
  const sent = fresh();
  admin(OWNER, 'advanceReceived', { id: sent });
  auto([sent]);
  const conf = fresh();
  setting('ameex_auto_send', 'FALSE');
  admin(OWNER, 'advanceReceived', { id: conf });
  const head = env.sheets.Orders.rows[0];
  const r = (id) => env.sheets.Orders.rows.find((x) => x[0] === id);
  const cols = ctx.orderCols_(env.sheets.Orders);
  assert.equal(ctx.inPrintQueue_(r(sent), cols, { on: true }), true);
  assert.equal(ctx.inPrintQueue_(r(conf), cols, { on: true }), false);
  assert.equal(ctx.inPrintQueue_(r(conf), cols, { on: false }), true);
  assert.ok(head.includes('Advance paid'));
  move([conf], 'Courier failed');
  assert.equal(ctx.inPrintQueue_(r(conf), cols, { on: false }), false, 'Courier failed is not printed');
});

test('the courier statuses count like Confirmed: in progress, confirmed rate; Send to Ameex offered on Courier failed', () => {
  const list = [{ status: 'Courier success', total: 100 }, { status: 'Courier failed', total: 50 }, { status: 'Confirmed', total: 10 }];
  assert.equal(ownerTotals(list).inProgress, 160);
  assert.equal(ownerTotals(list).inProgressCount, 3);
  const now = new Date();
  const d = dashboardStats(list.map((x) => ({ ...x, date: now.toISOString() })), [null, null], { now });
  assert.equal(d.confirmed, 3);
  assert.equal(canSendToAmeex({ status: 'Courier failed', tracking: '' }), true);
  assert.equal(canSendToAmeex({ status: 'Courier success', tracking: '' }), false);
});

test('call back: saved and cleared from the panel; only real dates', () => {
  const { admin, fresh, row } = autoShop();
  const id = fresh();
  const at = new Date(Date.now() + 2 * 3600000).toISOString();
  assert.equal(admin(STAFF, 'update', { id, callBack: at }).order.callBack, at);
  assert.equal(typeof row(id)['Call back at'].getTime, 'function');
  assert.equal(admin(STAFF, 'update', { id, callBack: 'soon' }).error, 'invalid');
  assert.equal(admin(STAFF, 'update', { id, callBack: '' }).order.callBack, '');
});

// ---------------------------------------------------------------- the page: Undo window and batches

function fakeClock() {
  let now = 0;
  let timers = [];
  let n = 0;
  return {
    setTimer: (fn, ms) => { const id = ++n; timers.push({ id, at: now + ms, fn }); return id; },
    clearTimer: (id) => { timers = timers.filter((t) => t.id !== id); },
    /** Moves the clock on, running every timer due (and the promises they start). */
    async tick(ms) {
      const end = now + ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        const t = timers[0];
        if (!t || t.at > end) break;
        timers.shift();
        now = t.at;
        t.fn();
        for (let i = 0; i < 20; i++) await Promise.resolve();
      }
      now = end;
      for (let i = 0; i < 20; i++) await Promise.resolve();
    },
    now: () => now,
  };
}

function page({ eligible = () => true, saved = () => true } = {}) {
  const clock = fakeClock();
  const calls = [];
  const done = [];
  const a = createAutoSend({
    send: async (ids) => { calls.push(ids); return ids.map((id) => ({ id, ok: true })); },
    eligible, saved, onDone: (x) => done.push(x), setTimer: clock.setTimer, clearTimer: clock.clearTimer,
  });
  return { a, clock, calls, done };
}

test('page: nothing is sent during the 10 s Undo window; then one call (single move, drag of many)', async () => {
  const { a, clock, calls } = page();
  const single = a.schedule(['A'], clock.now());
  assert.deepEqual(single.ids, ['A']);
  assert.equal(a.stateOf('A'), 'waiting');
  assert.equal(a.secondsLeft(single.key, clock.now()), 10);
  await clock.tick(UNDO_MS - 1);
  assert.equal(calls.length, 0);
  await clock.tick(1);
  assert.deepEqual(calls, [['A']]);
  assert.equal(a.stateOf('A'), '');
  a.schedule(['B', 'C', 'D'], clock.now()); // a drag of three cards
  await clock.tick(UNDO_MS);
  assert.deepEqual(calls[1], ['B', 'C', 'D']);
});

test('page: Undo sends nothing; a double drag adds nothing twice; moved away meanwhile: left out', async () => {
  const moved = new Set();
  const { a, clock, calls } = page({ eligible: (id) => !moved.has(id) });
  const m = a.schedule(['A', 'B'], clock.now());
  assert.equal(a.schedule(['A', 'B'], clock.now()), null, 'dropped twice: nothing new');
  assert.deepEqual(a.undo(m.key), ['A', 'B']);
  await clock.tick(UNDO_MS * 2);
  assert.equal(calls.length, 0, 'Undo: nothing sent');
  a.schedule(['C', 'D'], clock.now());
  moved.add('D'); // moved by hand to another column before the time was up
  await clock.tick(UNDO_MS);
  assert.deepEqual(calls, [['C']]);
});

test('page: 45 orders go in calls of 20, 20, 5, one after the other; statuses saved first', async () => {
  let saving = true;
  const { a, clock, calls, done } = page({ saved: () => !saving });
  const ids = Array.from({ length: 45 }, (_, i) => `P${i}`);
  a.schedule(ids, clock.now());
  await clock.tick(UNDO_MS);
  assert.equal(calls.length, 0, 'waits while the status changes are still being saved');
  assert.equal(a.stateOf('P0'), 'sending');
  saving = false;
  await clock.tick(500);
  assert.deepEqual(calls.map((c) => c.length), [20, 20, 5]);
  assert.equal(done[0].results.length, 45);
  assert.equal(a.pending(), 0);
});

test('page: Retry / Send now go at once; a failed call stops the rest (the safety net sends them)', async () => {
  const clock = fakeClock();
  const calls = [];
  const a = createAutoSend({
    send: async (ids) => { calls.push(ids); if (calls.length === 1) throw Object.assign(new Error('network'), { code: 'network' }); return []; },
    setTimer: clock.setTimer, clearTimer: clock.clearTimer,
  });
  const out = await a.sendNow(Array.from({ length: 30 }, (_, i) => `R${i}`));
  assert.equal(calls.length, 1);
  assert.equal(out.error.code, 'network');
  assert.equal(a.pending(), 0);
});

// ---------------------------------------------------------------- board helpers

test('which moves start the Undo window: entering the trigger stage, without a parcel, auto-send on', () => {
  const orders = { a: { id: 'a', tracking: '' }, b: { id: 'b', tracking: 'AMX-1' }, c: { id: 'c', tracking: '' } };
  const find = (id) => orders[id];
  const auto = { on: true, stage: 'Confirmed' };
  assert.deepEqual(autoSendIds({ a: 'Confirmed', b: 'Confirmed', c: 'Printing' }, { a: 'New', b: 'New', c: 'Confirmed' }, find, auto), ['a']);
  assert.deepEqual(autoSendIds({ a: 'Confirmed' }, { a: 'Courier failed' }, find, auto), ['a'], 'dragged back from Courier failed');
  assert.deepEqual(autoSendIds({ a: 'Confirmed' }, { a: 'New' }, find, { on: false }), []);
  assert.equal(needsSendButton({ status: 'Confirmed', tracking: '', autoQueued: '', courierFailure: '' }, auto), true, 'moved in the sheet');
  assert.equal(needsSendButton({ status: 'Confirmed', tracking: '', autoQueued: '2026-12-14T10:00:00Z' }, auto), false);
  assert.equal(needsSendButton({ status: 'Confirmed', tracking: '' }, { on: false }), false);
});

test('ageing: amber after 24 h in New / No answer / Awaiting advance, 48 h in Confirmed / Courier failed', () => {
  const now = Date.parse('2026-12-14T12:00:00Z');
  const h = (n) => new Date(now - n * 3600000).toISOString();
  assert.equal(isStale({ status: 'New', date: h(25) }, now), true);
  assert.equal(isStale({ status: 'New', date: h(23) }, now), false);
  assert.equal(isStale({ status: 'No answer', date: h(100), statusAt: h(2) }, now), false, 'counts from the last move');
  assert.equal(isStale({ status: 'Confirmed', statusAt: h(47) }, now), false);
  assert.equal(isStale({ status: 'Courier failed', statusAt: h(49) }, now), true);
  assert.equal(isStale({ status: 'Printing', statusAt: h(200) }, now), false);
  assert.equal(isStale({ status: 'New', date: h(30), test: true }, now), false);
  assert.deepEqual([timeAgo(h(0), now), timeAgo(new Date(now - 5 * 60000).toISOString(), now), timeAgo(h(3), now), timeAgo(h(50), now), timeAgo('', now)], ['now', '5m', '3h', '2d', '']);
});

test('customer history: by phone, "3 orders · 1 returned", red with returns or refusals; first orders say nothing', () => {
  const orders = [
    { id: '1', phone: '0612345678', status: 'Delivered' },
    { id: '2', phone: '+212 6 12 34 56 78', status: 'Returned' },
    { id: '3', phone: '212612345678', status: 'New' },
    { id: '4', phone: '0700000000', status: 'New' },
    { id: '5', phone: '0711111111', status: 'Shipped', courierCode: 'REFUSE' },
    { id: '6', phone: '0612345678', status: 'New', test: true },
  ];
  const map = customerHistory(orders);
  const h = historyOf(orders[2], map);
  assert.equal(historyText(h), '3 orders · 1 returned');
  assert.equal(historyBad(h), true);
  assert.equal(historyOf(orders[3], map), null, 'a first order');
  assert.equal(historyText(historyOf(orders[4], map)), '1 order · 1 refused');
});

test('No answer column: sorted by call-back time (soonest first), then the rest; column totals and COD on the road', () => {
  const list = [
    { id: 'a', status: 'No answer' }, { id: 'b', status: 'No answer', callBack: '2026-12-14T16:00:00Z' },
    { id: 'c', status: 'New' }, { id: 'd', status: 'No answer', callBack: '2026-12-14T09:00:00Z' },
  ];
  assert.deepEqual(columnOrders(list, 'No answer').map((o) => o.id), ['d', 'b', 'a']);
  assert.deepEqual(columnOrders(list, 'New').map((o) => o.id), ['c']);
  const now = Date.parse('2026-12-14T10:00:00Z');
  assert.equal(callBackState(list[3], now), 'due');
  assert.equal(callBackState({ callBack: '2026-12-14T10:20:00Z' }, now), 'soon');
  assert.equal(callBackState(list[1], now), 'later');
  const cs = [{ total: 300, advancePaid: true, advanceAmount: 80, codAmount: 220 }, { total: 100, codAmount: null }];
  assert.deepEqual(columnStats(cs, 'Courier success'), { n: 2, total: 400, cod: 320 });
  assert.equal(columnStats(cs, 'Printing').cod, null);
});
