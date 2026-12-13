// Ameex in apps-script/Code.gs: cities, sending a parcel (COD rule, no
// duplicates, sandbox for tests), the webhook (token, never trusts the posted
// status), the 30-min check and the status mapping. Ameex itself is a fake
// here (fakeAmeex), answering like the endpoints in their docs.
import { test } from 'node:test';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS } from '../src/data/defaults.js';
import { CITIES } from '../src/data/cities.js';
import { makeEnv } from './support/gas-sandbox.mjs';

const CLIENT = '1234-abc.apps.googleusercontent.com';
const exp = () => String(Math.floor(Date.now() / 1000) + 3000);
const claims = (email) => ({ aud: CLIENT, iss: 'https://accounts.google.com', email, email_verified: 'true', exp: exp() });
const TOKENS = { 'own.er.tok': claims('owner@example.com'), 'sta.ff.tok': claims('staff@example.com'), 'gho.st.tok': claims('stranger@example.com') };
const HOOK = 'hook-token-0123456789abcdef';
const SANDBOX_KEYS = { AMEEX_API_ID: 'id-sbx', AMEEX_API_KEY: 'test_sbx_secret_key', AMEEX_MODE: 'sandbox', AMEEX_WEBHOOK_TOKEN: HOOK };
const LIVE_KEYS = { AMEEX_API_ID: 'id-live', AMEEX_API_KEY: 'live_secret_key', AMEEX_MODE: 'live', AMEEX_WEBHOOK_TOKEN: HOOK };
const SECRETS = ['test_sbx_secret_key', 'live_secret_key', 'test_other_secret', HOOK];

// Cities as Ameex sends them: an object keyed by id (ids are numbers inside).
const AMEEX_CITIES = [
  { id: 1, name: 'Marrakech' }, { id: 2, name: 'Meknes' }, { id: 11, name: 'Tetouan' }, { id: 12, name: 'Martil' },
  { id: 30, name: 'Casablanca' }, { id: 31, name: 'Rabat' }, { id: 32, name: 'Fes' }, { id: 33, name: 'Tangier' },
  { id: 34, name: 'El Hoceima' }, { id: 35, name: 'KENITRA' }, { id: 36, name: 'Sale' },
];
// The 36 statuses /Statuts sent from the sandbox on 2026-12-13: [code, type, name, colour].
const AMEEX_STATUSES = [
  ['DELIVERED', 'fixed', 'Livré', '#9ccc65'], ['DISPOSITION', 'fixed', 'Mis à disposition', '#e56c33'], ['DISTRIBUTION', 'fixed', 'Mise en distribution', '#475f7b'],
  ['DRAFT', 'fixed', 'Brouillon', '#ababab'], ['IN_PROGRESS', 'fixed', 'En cours', '#ffba57'], ['IN_SHIPMENT', 'fixed', "En cours d'expédition", '#25a0d7'],
  ['NEW_PARCEL', 'fixed', 'Nouveau Colis', '#00cfdd'], ['PICKED_UP', 'fixed', 'Ramassé', '#89b1fa'], ['RECEIVED', 'fixed', 'Reçu', '#66cca0'],
  ['REFUNDED', 'fixed', 'Remboursé', '#6576ff'], ['RELAUNCH', 'fixed', 'Relancer', '#475f7b'], ['RELAUNCH_NEW', 'fixed', 'Relancer vers un nouveau client', '#475f7b'],
  ['RELAUNCH_TEAM', 'fixed', 'Relancer ( Suivi )', '#475f7b'], ['RESEND_NEW_CITY', 'fixed', 'Renvoyez vers nouvelle ville', '#ffba57'], ['RETURNED', 'fixed', 'Retourné', '#eb1a00'],
  ['SENT', 'fixed', 'Expédié', '#25a0d7'], ['WAITING_PICKUP', 'fixed', 'Attente De Ramassage', '#ffba57'], ['CANCELED', 'in_progress', 'Annulé', '#eb1a00'],
  ['CANCELED_TEAM', 'in_progress', 'Annulé ( Suivi )', '#eb1a00'], ['CONFIRMED_BY_LIVREUR', 'in_progress', 'Confirmé Par Livreur', '#01690b'], ['DOESNT_ORDER', 'in_progress', "Client n'a pas commandé", '#eb1a00'],
  ['NO_ANSWER', 'in_progress', 'Pas de réponse', '#ffba57'], ['NO_ANSWER_SMS', 'in_progress', 'Pas de réponse + SMS', '#ffba57'], ['NO_ANSWER_TEAM', 'in_progress', 'Pas de réponse ( Suivi )', '#ffba57'],
  ['OUT_OF_AREA', 'in_progress', 'Hors-zone', '#00cfdd'], ['POSTPONED', 'in_progress', 'Reporté', '#25a0d7'], ['POSTPONED_TEAM', 'in_progress', 'Reporté ( Suivi )', '#25a0d7'],
  ['PREPAR_RETURN', 'in_progress', 'PRÉPARATION RETOUR', '#ff0000'], ['REFUSE', 'in_progress', 'Refusé', '#eb1a00'], ['SCHEDULED', 'in_progress', 'Programmé', '#25a0e1'],
  ['TRAVELLING', 'in_progress', 'En Voyage', '#00cfdd'], ['UNREACHABLE', 'in_progress', 'Injoignable', '#00cfdd'], ['UNREACHABLE_TEAM', 'in_progress', 'Injoignable ( Suivi )', '#00cfdd'],
  ['VOICEMAIL', 'in_progress', 'Boîte vocale', '#00cfdd'], ['VOICEMAIL_TEAM', 'in_progress', 'Boîte vocale ( Suivi )', '#00cfdd'], ['WRONG_NUMBER', 'in_progress', 'Numéro Incorrect', '#eb1a00'],
];
const statusOf = (code) => { const s = AMEEX_STATUSES.find((x) => x[0] === code); return { name: s[2], color: s[3] }; };

/**
 * A fake Ameex answering in its envelope: { login, api: { type, msg, …, sandbox } }.
 * Shapes as the sandbox sent them on 2026-12-13: Add -> api.data.code;
 * Tracking -> api.tracking = [steps]; MassTracking -> api.tracking = { code: [steps] };
 * MassInfo -> api.parcels = { code: { code, statut, statut_name, … } }. A step is
 * { type, statut, statut_name, statut_color, statut_s…, sorting_time, time, time_str, comment };
 * here the newest step comes first, so the order of the list cannot be relied on.
 * Live answers (a non-test_ key) come without api.type, api.msg and api.sandbox,
 * as the live Cities answer did (2026-12-13); a live refusal is api.msg alone.
 */
function fakeAmeex({ acceptZero = true, wrongSide = false, noCode = false, business = 'id-live', refuse = '' } = {}) {
  const keys = { 'id-sbx': 'test_sbx_secret_key', 'id-live': 'live_secret_key', 'id-other': 'test_other_secret' };
  const parcels = {};
  let n = 0;
  const handler = (call) => {
    const id = call.headers['C-Api-Id'];
    if (!id || keys[id] !== call.headers['C-Api-Key']) return { body: { login: 'error', data: { pg_title: 'Page de connexion | AmeexApp' } } };
    const sandbox = keys[id].startsWith('test_');
    const side = (wrongSide ? !sandbox : sandbox) ? 1 : 0;
    const bare = !sandbox && !wrongSide; // live: no type, msg or sandbox
    const ok = (payload) => (bare ? { body: { login: 'success', api: { ...payload } } } : { body: { login: 'success', api: { type: 'success', msg: '', ...payload, sandbox: side } } });
    const no = (msg) => (bare ? { body: { login: 'success', api: { msg } } } : { body: { login: 'success', api: { type: 'error', msg, sandbox: side } } });
    const step = (h, i) => {
      const t = 1797190350 + i * 3600;
      return { type: 'SIMPLE', statut: h, statut_name: statusOf(h).name, statut_color: statusOf(h).color, statut_s: '', statut_s_name: '', statut_s_color: '',
        sorting_time: t, time: String(t), time_str: `2026-12-13 1${i}:32`, comment: '' };
    };
    const history = (p) => p.history.map(step).reverse();
    if (call.path === '/Delivery/Cities') return ok({ cities: Object.fromEntries(AMEEX_CITIES.map((c) => [String(c.id), c])), ...(bare ? { d_extra_fees_config: { enabled: 0, fees: {} } } : {}) });
    if (call.path === '/Delivery/Parcels/Statuts') return ok({ data: { status: Object.fromEntries(AMEEX_STATUSES.map(([code, type, name, color]) => [code, { type, name, color }])) } });
    if (call.path === '/Delivery/Parcels/Action/Type/Add') {
      const f = call.form;
      if (f.type !== 'SIMPLE' || !f.receiver || !/^\d{9,}$/.test(f.phone) || !f.city || f.cod === undefined) return no('Missing fields');
      if (!AMEEX_CITIES.some((c) => String(c.id) === f.city)) return no('Ville introuvable');
      if (Number(f.cod) === 0 && !acceptZero) return no('COD must be more than 0');
      // Live asks for the sender (2026-12-13); which field name it reads is not known: here, business_id.
      if (!sandbox && f.business_id !== business) return no("Veuillez choisir l'expéditeur");
      if (refuse) return no(refuse);
      const code = (sandbox ? 'SBX-' : 'AMX-') + String(++n).padStart(6, '0');
      parcels[code] = { code, history: ['NEW_PARCEL'], sandbox, form: f };
      if (noCode) return ok({ data: { id: n } });
      return ok({ msg: sandbox ? 'Sandbox parcel created.' : 'Colis ajouté avec succès', data: { code } });
    }
    const m = call.path.match(/^\/Delivery\/Parcels\/Tracking\/ParcelCode\/(.+)$/);
    if (m) {
      const p = parcels[decodeURIComponent(m[1])];
      if (!p || p.sandbox !== sandbox) return no('Colis introuvable');
      return ok({ tracking: history(p) });
    }
    const codes = call.form && String(call.form.codes || '').split(',').filter(Boolean);
    if (call.path === '/Delivery/Parcels/MassTracking') {
      if (codes.length > 100) return no('Max 100 codes');
      return ok({ tracking: Object.fromEntries(codes.filter((c) => parcels[c] && parcels[c].sandbox === sandbox && !parcels[c].onlyInfo).map((c) => [c, history(parcels[c])])) });
    }
    if (call.path === '/Delivery/Parcels/MassInfo') {
      return ok({ parcels: Object.fromEntries(codes.filter((c) => parcels[c] && parcels[c].sandbox === sandbox).map((c) => {
        const now = parcels[c].history.slice(-1)[0];
        return [c, { code: c, statut: now, statut_name: statusOf(now).name, statut_color: statusOf(now).color, statut_s: '', statut_s_name: '', receiver: 'x', city: 129, city_name: 'Casablanca', cod: '220.00', time: '1797190350', time_str: '2026-12-13 19:32', sandbox: 1 }];
      })) });
    }
    return { code: 404, body: 'Not found' };
  };
  // Moves a parcel on at Ameex.
  const move = (code, status) => parcels[code].history.push(status);
  return { handler, parcels, move };
}

/** A shop with the admin and Ameex set up. */
function shop({ props = SANDBOX_KEYS, acceptZero = true, setup = true, wrongSide = false, noCode = false, business, refuse } = {}) {
  const ameex = fakeAmeex({ acceptZero, wrongSide, noCode, business, refuse });
  const env = makeEnv(DEFAULT_SETTINGS, { props: { GOOGLE_CLIENT_ID: CLIENT, PUSHER_APP_ID: '1700001', PUSHER_KEY: 'pk', PUSHER_SECRET: 'ps', PUSHER_CLUSTER: 'eu', ...props }, idTokens: TOKENS, ameex: ameex.handler });
  env.ctx.setupAdmin();
  env.sheets.Team.rows.push(['staff@example.com', 'Yasmine', 'staff', true]);
  if (setup) env.ctx.setupAmeex();
  const admin = (idToken, op, extra = {}) => env.post({ action: 'admin', op, idToken, ...extra });
  const order = ({ city = 'Casablanca', phone = '+212 6 12 34 56 78', items = [{ type: 'catalog', id: 'atlas', size: 'a4', qty: 3 }], note = 'Appelez avant 18h' } = {}) =>
    env.post({ action: 'order', token: Math.random().toString(36), lang: 'fr', customer: { name: 'Salma Bennani', phone, city, address: 'Maarif, rue 12', note }, items });
  const confirmed = (opts = {}, { advance = false, test = false } = {}) => {
    const o = order(opts);
    if (advance) admin('own.er.tok', 'advanceReceived', { id: o.id });
    else admin('own.er.tok', 'update', { id: o.id, status: 'Confirmed' });
    if (test) admin('own.er.tok', 'update', { id: o.id, test: true });
    return o;
  };
  const send = (id, extra = {}, tok = 'own.er.tok') => {
    const p = admin(tok, 'ameexPrepare', { id });
    assert.equal(p.ok, true, JSON.stringify(p));
    return admin(tok, 'ameexSend', { id, receiver: p.receiver, phone: p.phone, cityId: p.cityId, address: p.address, product: p.product, comment: p.comment, cod: p.cod, ...extra });
  };
  const row = (id) => {
    const head = env.sheets.Orders.rows[0];
    const r = env.sheets.Orders.rows.find((x) => x[0] === id);
    return Object.fromEntries(head.map((h, i) => [h, r[i] === undefined ? '' : r[i]]));
  };
  return { env, ameex, admin, order, confirmed, send, row };
}

const noSecrets = (env, what) => {
  const text = JSON.stringify(what) + env.logs.join('\n') + JSON.stringify(env.sheets);
  SECRETS.forEach((s) => assert.ok(!text.includes(s), `a secret leaked: ${s.slice(0, 6)}…`));
};

test("Code.gs city list is the site's list (src/data/cities.js)", () => {
  const { ctx } = makeEnv();
  assert.deepEqual(JSON.parse(vm.runInContext('JSON.stringify(SITE_CITIES)', ctx)), CITIES.map((c) => [c.fr, c.ar]));
});

test('cities match ignoring case, accents, articles and FR/AR spellings', () => {
  const { ctx } = makeEnv();
  const same = (a, b) => assert.equal(ctx.cityKey_(a), ctx.cityKey_(b), `${a} = ${b}`);
  same('Fès', 'FES'); same('Fès', 'Fez'); same('Tanger', 'Tangier'); same('Al Hoceïma', 'El Hoceima'); same('Kénitra', 'KENITRA');
  same('Marrakech', 'Marrakesh'); same('Salé', 'Sale'); same('Laâyoune', 'Laayoune'); same('Laâyoune', 'El Aaiun'); same('Tétouan', 'Tetuan');
  same('Casablanca', 'Casa'); same('Fquih Ben Salah', 'Fkih Ben Saleh'); same('Ksar El Kébir', 'Ksar Kebir'); same('Essaouira', 'Mogador');
  same('الحسيمة', 'الحسيمه'); same('أكادير', 'اكادير'); same('Ben Slimane', 'Benslimane');
  assert.notEqual(ctx.cityKey_('Rabat'), ctx.cityKey_('Salé'));
  assert.notEqual(ctx.cityKey_('Sidi Kacem'), ctx.cityKey_('Sidi Slimane'));
  const rows = ctx.matchCities_(AMEEX_CITIES.map((c) => ({ id: String(c.id), name: c.name })), ['casa', 'Bouznika']);
  const got = Object.fromEntries(rows.map((r) => [r[0], r[1]]));
  assert.equal(got['Fès'], '32'); assert.equal(got.Tanger, '33'); assert.equal(got['Al Hoceïma'], '34'); assert.equal(got['Kénitra'], '35');
  assert.equal(got.Marrakech, '1'); assert.equal(got['Salé'], '36'); assert.equal(got['Meknès'], '2', 'Meknès = Meknes'); assert.equal(got['Tétouan'], '11', 'Tétouan = Tetouan');
  assert.equal(got.Agadir, '', 'not at this courier: left to fill in');
  assert.equal(got.Bouznika, '', 'a city typed by a customer is listed too');
  assert.ok(!('casa' in got), '"casa" is Casablanca, already listed');
});

test('setupAmeex: columns, Ameex cities tab (unmatched first), statuses tab with suggested mapping, 30-min trigger', () => {
  const { env } = shop();
  env.ctx.setupAmeex(); // safe twice
  const head = env.sheets.Orders.rows[0];
  ['COD amount', 'Courier status', 'Courier status code', 'Courier color', 'Courier updated at', 'Ameex city id'].forEach((h) => assert.equal(head.filter((x) => x === h).length, 1, h));
  const cities = env.sheets['Ameex cities'].rows;
  assert.deepEqual(cities[0].slice(0, 3), ['Our city', 'Ameex id', 'Ameex name']);
  assert.equal(cities[1][1], '', 'cities to fill in come first');
  assert.deepEqual(cities.find((r) => r[0] === 'Fès').slice(1, 3), ['32', 'Fes']);
  assert.equal(cities.filter((r) => r[4]).length, AMEEX_CITIES.length + 1, 'every Ameex city listed in E:F');
  const tab = env.sheets['Ameex statuses'].rows;
  assert.deepEqual(tab[0], ['Ameex code', 'Ameex name', 'Colour', 'Our status (empty = no change)', 'Ameex type']);
  assert.equal(tab.length - 1, 36, 'the 36 real codes');
  assert.deepEqual(tab.find((r) => r[0] === 'DELIVERED'), ['DELIVERED', 'Livré', '#9ccc65', 'Delivered', 'fixed']);
  const map = Object.fromEntries(tab.slice(1).map((r) => [r[0], r[3]]));
  const moved = Object.fromEntries(Object.entries(map).filter(([, v]) => v));
  assert.deepEqual(moved, {
    DELIVERED: 'Delivered', RETURNED: 'Returned',
    PICKED_UP: 'Shipped', RECEIVED: 'Shipped', SENT: 'Shipped', IN_SHIPMENT: 'Shipped', TRAVELLING: 'Shipped', DISTRIBUTION: 'Shipped',
    IN_PROGRESS: 'Shipped', DISPOSITION: 'Shipped', SCHEDULED: 'Shipped', CONFIRMED_BY_LIVREUR: 'Shipped',
  }, 'every other code (attempts, cancellations, refusals, not picked up yet) changes nothing');
  const syncs = env.triggers.filter((t) => t.fn === 'ameexSync');
  assert.equal(syncs.length, 1);
  assert.equal(syncs[0].minutes, 30);
  // An id typed by hand for Agadir is kept when the tab is rebuilt, and a mapping the owner changed too.
  const agadir = env.sheets['Ameex cities'].rows.find((r) => r[0] === 'Agadir');
  agadir[1] = '2';
  env.sheets['Ameex statuses'].rows.find((r) => r[0] === 'CANCELED')[3] = 'Cancelled';
  env.ctx.setupAmeex();
  assert.equal(env.sheets['Ameex cities'].rows.find((r) => r[0] === 'Agadir')[1], '2');
  assert.equal(env.sheets['Ameex statuses'].rows.find((r) => r[0] === 'CANCELED')[3], 'Cancelled');
  noSecrets(env, {});
});

test('prepare: COD = total − advance when paid, else the total; short product text; city matched or left to choose', () => {
  const { admin, confirmed } = shop();
  const paid = confirmed({}, { advance: true });
  const p = admin('own.er.tok', 'ameexPrepare', { id: paid.id });
  assert.equal(p.cod, paid.total - 80);
  assert.equal(p.product, '3 posters A4');
  assert.equal(p.phone, '0612345678');
  assert.equal(p.cityId, '30');
  assert.equal(p.orderNum, paid.id);
  assert.equal(p.comment, 'Appelez avant 18h', 'the customer note, without our Language line');
  assert.equal(p.mode, 'sandbox');
  assert.deepEqual(p.cities.map((c) => c.name).slice(0, 2), ['Casablanca', 'El Hoceima'], 'sorted by name');
  const full = confirmed({ city: 'Agadir', items: [{ type: 'catalog', id: 'atlas', size: 'a3', qty: 1 }, { type: 'catalog', id: 'majorelle', size: 'a4', qty: 2 }] });
  const q = admin('sta.ff.tok', 'ameexPrepare', { id: full.id });
  assert.equal(q.cod, full.total);
  assert.equal(q.cityId, '', 'no match: the dialog shows the city list');
  assert.equal(q.product, '1 poster A3 + 2 posters A4');
  assert.equal(admin('gho.st.tok', 'ameexPrepare', { id: full.id }).error, 'forbidden', 'Team tab checked, as for every admin op');
});

test('send: parcel code in Tracking, Courier Ameex, COD amount, Status log; never twice', () => {
  const { env, ameex, confirmed, send, row, admin } = shop();
  const o = confirmed({}, { advance: true });
  const r = send(o.id);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.match(r.order.tracking, /^SBX-\d{6}$/);
  assert.equal(r.order.courier, 'Ameex');
  assert.equal(r.order.codAmount, o.total - 80);
  assert.equal(r.order.courierStatus, 'Nouveau Colis');
  assert.equal(r.order.courierColor, '#00cfdd');
  assert.equal(r.order.status, 'Confirmed', 'NEW_PARCEL is not mapped: our status stays');
  const sent = ameex.parcels[r.order.tracking].form;
  assert.deepEqual({ ...sent }, { type: 'SIMPLE', receiver: 'Salma Bennani', phone: '0612345678', city: '30', cod: String(o.total - 80), address: 'Maarif, rue 12', product: '3 posters A4', comment: 'Appelez avant 18h', order_num: o.id });
  const saved = row(o.id);
  assert.equal(saved.Tracking, r.order.tracking);
  assert.equal(saved['COD amount'], o.total - 80);
  assert.equal(saved['Courier status'], 'Nouveau Colis', 'the first status, asked right after the Add');
  assert.match(saved['Status log'], new RegExp(`Sent to Ameex \\(sandbox\\): ${r.order.tracking} · COD ${o.total - 80} DH · owner@example.com`));
  // Second click, or another teammate at the same time: refused, Ameex not called again.
  const calls = env.sent.ameex.length;
  assert.equal(send(o.id).error, 'ameex-already');
  assert.equal(env.sent.ameex.filter((c) => c.path.endsWith('/Add')).length, calls - env.sent.ameex.filter((c) => !c.path.endsWith('/Add')).length);
  assert.equal(Object.keys(ameex.parcels).length, 1);
  // Live pages told (order.updated, ids and status only).
  const ev = env.sent.pusher.filter((p) => p.event === 'order.updated').pop();
  assert.deepEqual(ev.data.ids, [o.id]);
  noSecrets(env, r);
});

test('send: the Ameex code saved by the cache is written back if the sheet missed it', () => {
  const { env, confirmed, send, row } = shop();
  const o = confirmed();
  env.cacheMap.set('ameexSent:' + o.id, 'SBX-424242');
  assert.equal(send(o.id).error, 'ameex-already');
  assert.equal(row(o.id).Tracking, 'SBX-424242');
});

test('send: edited amount; negative blocked; 0 needs a second yes; staff can send; only Confirmed orders', () => {
  const { ameex, confirmed, send, order, admin } = shop();
  const a = confirmed();
  assert.equal(send(a.id, { cod: -5 }).error, 'ameex-cod-negative');
  assert.equal(send(a.id, { cod: 'abc' }).error, 'ameex-cod');
  assert.equal(send(a.id, { cod: 0 }).error, 'ameex-cod-zero');
  assert.equal(Object.keys(ameex.parcels).length, 0, 'nothing reached Ameex');
  const zero = send(a.id, { cod: 0, confirmZero: true });
  assert.equal(zero.ok, true);
  assert.equal(zero.order.codAmount, 0);
  const b = confirmed();
  const edited = send(b.id, { cod: '150,5' }, 'sta.ff.tok');
  assert.equal(edited.order.codAmount, 150.5);
  assert.equal(ameex.parcels[edited.order.tracking].form.cod, '150.5');
  const fresh = order();
  assert.equal(send(fresh.id).error, 'ameex-not-confirmed');
  const c = confirmed();
  assert.equal(send(c.id, { phone: '12345' }).error, 'ameex-phone');
  assert.equal(send(c.id, { cityId: '999' }).error, 'ameex-city');
  assert.equal(admin('own.er.tok', 'ameexSend', { id: c.id }).error, 'invalid');
});

test('send: COD 0 refused by Ameex comes back with its message', () => {
  const { confirmed, send, row } = shop({ acceptZero: false });
  const o = confirmed();
  const r = send(o.id, { cod: 0, confirmZero: true });
  assert.equal(r.error, 'ameex-refused');
  assert.equal(r.message, 'COD must be more than 0');
  assert.equal(row(o.id).Tracking, '', 'nothing saved');
});

test('keys: a live key never runs in sandbox, a test_ key never sends a real parcel; Test orders stay in sandbox once live', () => {
  // Sandbox mode with a live key: refused before any call.
  const wrong = shop({ props: { ...SANDBOX_KEYS, AMEEX_API_KEY: 'live_secret_key', AMEEX_API_ID: 'id-live' }, setup: false });
  assert.throws(() => wrong.env.ctx.setupAmeex(), /ameex-key-mode/);
  assert.equal(wrong.env.sent.ameex.length, 0);

  const live = shop({ props: { ...LIVE_KEYS } });
  const real = live.confirmed();
  const r = live.send(real.id);
  assert.match(r.order.tracking, /^AMX-/, 'live keys for a real order');
  const t = live.confirmed({}, { test: true });
  assert.equal(live.send(t.id).error, 'ameex-not-set', 'a Test order needs the sandbox keys once live');
  live.env.props.set('AMEEX_TEST_API_ID', 'id-other');
  live.env.props.set('AMEEX_TEST_API_KEY', 'test_other_secret');
  const p = live.admin('own.er.tok', 'ameexPrepare', { id: t.id });
  assert.equal(p.mode, 'sandbox');
  const s = live.send(t.id);
  assert.match(s.order.tracking, /^SBX-/, 'Test order: sandbox');
  noSecrets(live.env, [r, s, p]);
});

test('webhook: refused without the token; never trusts the posted status; maps through the tab; tells the admin (id only)', () => {
  const { env, ameex, confirmed, send, row } = shop();
  const o = confirmed({}, { advance: true });
  const code = send(o.id).order.tracking;
  const before = env.sent.ameex.length;
  // No token, a wrong one, a JSON body without k: rejected, Ameex not asked, nothing changed.
  assert.equal(env.postRaw({ CODE: code, STATUT: 'DELIVERED' }, `CODE=${code}&STATUT=DELIVERED`).ok, false);
  assert.equal(env.postRaw({ k: 'nope', CODE: code, STATUT: 'DELIVERED' }).error, 'forbidden');
  assert.equal(env.postRaw({ k: HOOK.slice(0, -1) + 'x', CODE: code }).error, 'forbidden');
  assert.equal(env.sent.ameex.length, before);
  assert.equal(row(o.id).Status, 'Confirmed');
  // Right token, but the posted status is a lie: Ameex still says NEW_PARCEL.
  const lie = env.postRaw({ k: HOOK, CODE: code, STATUT: 'DELIVERED', STATUT_NAME: 'Livré', STATUT_COLOR: '#000' });
  assert.equal(lie.ok, true);
  assert.equal(row(o.id).Status, 'Confirmed', 'the posted STATUT is not trusted');
  assert.ok(env.sent.ameex.some((c) => c.path === `/Delivery/Parcels/Tracking/ParcelCode/${code}`), 'the real status was fetched');
  // The parcel really moves.
  ameex.move(code, 'PICKED_UP');
  env.sent.pusher.length = 0;
  assert.equal(env.postRaw({ k: HOOK, CODE: code, STATUT: 'PICKED_UP', SANDBOX: '1' }).updated, 1);
  const saved = row(o.id);
  assert.equal(saved.Status, 'Shipped');
  assert.equal(saved['Courier status'], 'Ramassé');
  assert.equal(saved['Courier status code'], 'PICKED_UP');
  assert.equal(saved['Courier color'], '#89b1fa');
  assert.equal(typeof saved['Courier updated at'].getTime, 'function', 'a date');
  assert.match(saved['Status log'], /Confirmed → Shipped · Ameex/);
  assert.deepEqual(env.sent.pusher.map((p) => [p.event, p.data]), [['order.courier', { id: o.id }]], 'payload: the order id only');
  // Unknown parcel: ignored.
  assert.equal(env.postRaw({ k: HOOK, CODE: 'SBX-999999' }).ignored, 'unknown-parcel');
  noSecrets(env, lie);
});

test('webhook: SANDBOX=1 events are ignored once live', () => {
  const { env, ameex, confirmed, send, row } = shop({ props: LIVE_KEYS });
  const o = confirmed();
  const code = send(o.id).order.tracking;
  ameex.move(code, 'DELIVERED');
  assert.equal(env.postRaw({ k: HOOK, CODE: code, SANDBOX: '1' }).ignored, 'sandbox');
  assert.equal(row(o.id).Status, 'Confirmed');
  assert.equal(env.postRaw({ k: HOOK, CODE: code }).updated, 1);
  assert.equal(row(o.id).Status, 'Delivered');
});

test('webhook: refused while AMEEX_WEBHOOK_TOKEN is missing or short', () => {
  const { env } = shop({ props: { ...SANDBOX_KEYS, AMEEX_WEBHOOK_TOKEN: 'short' } });
  assert.equal(env.postRaw({ k: 'short', CODE: 'SBX-1' }).error, 'forbidden');
  env.props.delete('AMEEX_WEBHOOK_TOKEN');
  assert.equal(env.postRaw({ k: '', CODE: 'SBX-1' }).error, 'forbidden');
});

test('30-min check: unfinished Ameex orders only (Delivered ones until Ameex pays); statuses only move forward; Cancelled never touched', () => {
  const { env, ameex, confirmed, send, row, admin } = shop();
  const ids = [];
  for (let i = 0; i < 3; i++) { const o = confirmed(); send(o.id); ids.push(o.id); }
  const code = (id) => row(id).Tracking;
  // Order 1: Delivered at Ameex. Order 2: we marked it Delivered by hand, Ameex still says picked up. Order 3: Cancelled by us.
  ameex.move(code(ids[0]), 'DELIVERED');
  admin('own.er.tok', 'update', { id: ids[1], status: 'Delivered' });
  ameex.move(code(ids[1]), 'PICKED_UP');
  admin('own.er.tok', 'update', { id: ids[2], status: 'Cancelled' });
  ameex.move(code(ids[2]), 'DELIVERED');
  env.sent.ameex.length = 0;
  env.sent.pusher.length = 0;
  assert.equal(env.ctx.ameexSync(), 2);
  const massCodes = () => env.sent.ameex.filter((c) => c.path === '/Delivery/Parcels/MassTracking').flatMap((c) => c.form.codes.split(','));
  assert.deepEqual(massCodes(), [code(ids[0]), code(ids[1])], 'Cancelled orders are not asked about; Delivered ones are, for the payout');
  assert.equal(row(ids[0]).Status, 'Delivered');
  assert.equal(row(ids[1]).Status, 'Delivered', 'never moved back');
  assert.equal(row(ids[1])['Courier status'], 'Ramassé', "Ameex's status is still shown");
  assert.equal(row(ids[2]).Status, 'Cancelled');
  assert.deepEqual(env.sent.pusher.map((p) => p.data), [{ id: ids[0] }, { id: ids[1] }]);
  assert.equal(env.ctx.ameexSync(), 0, 'nothing new: nothing written');
  // Ameex pays the COD: our status stays Delivered, the order is followed no more.
  ameex.move(code(ids[0]), 'REFUNDED');
  assert.equal(env.ctx.ameexSync(), 1);
  assert.equal(row(ids[0]).Status, 'Delivered');
  assert.equal(row(ids[0])['Courier status code'], 'REFUNDED');
  env.sent.ameex.length = 0;
  env.ctx.ameexSync();
  assert.deepEqual(massCodes(), [code(ids[1])], 'paid: not asked about again');
  // Delivered more than 45 days ago and never paid: no longer asked about either.
  const head = env.sheets.Orders.rows[0];
  env.sheets.Orders.rows.find((x) => x[0] === ids[1])[head.indexOf('Status updated at')] = new Date(Date.now() - 46 * 86400000);
  env.sent.ameex.length = 0;
  env.ctx.ameexSync();
  assert.equal(massCodes().length, 0);
  assert.equal(env.ctx.courierMove_('Shipped', 'Returned'), true);
  assert.equal(env.ctx.courierMove_('Delivered', 'Returned'), false);
  assert.equal(env.ctx.courierMove_('Printing', 'Shipped'), true);
  assert.equal(env.ctx.courierMove_('Shipped', 'Cancelled'), true, 'when the owner maps a status to Cancelled');
  assert.equal(env.ctx.courierMove_('Delivered', 'Cancelled'), false);
});

test('30-min check: 250 parcels go in 3 calls of at most 100', () => {
  const { env, ameex, row } = shop();
  const head = env.sheets.Orders.rows[0];
  const col = (h) => head.indexOf(h);
  for (let i = 0; i < 250; i++) {
    const r = Array(head.length).fill('');
    r[0] = `PST-261206-T${String(i).padStart(3, '0')}`; r[1] = new Date(); r[col('Status')] = 'Shipped';
    r[col('Courier')] = 'Ameex'; r[col('Tracking')] = `SBX-${String(i).padStart(6, '0')}`;
    env.sheets.Orders.rows.push(r);
    ameex.parcels[`SBX-${String(i).padStart(6, '0')}`] = { history: ['NEW_PARCEL', i === 7 ? 'DELIVERED' : 'PICKED_UP'], sandbox: true };
  }
  env.sent.ameex.length = 0;
  env.ctx.ameexSync();
  const calls = env.sent.ameex.filter((c) => c.path === '/Delivery/Parcels/MassTracking').map((c) => c.form.codes.split(',').length);
  assert.deepEqual(calls, [100, 100, 50]);
  assert.equal(row('PST-261206-T007').Status, 'Delivered');
  assert.equal(row('PST-261206-T008')['Courier status'], 'Ramassé');
});

test('Ameex down or keys refused: a clear error, nothing saved', () => {
  const { env, confirmed, send, row } = shop();
  const o = confirmed();
  env.props.set('AMEEX_API_KEY', 'test_wrong');
  assert.equal(send(o.id).error, 'ameex-auth');
  assert.equal(row(o.id).Tracking, '');
  assert.equal(env.ctx.ameexSync(), 0, 'the 30-min check never throws');
});

test('refresh: the status now, for an Ameex parcel only', () => {
  const { ameex, confirmed, send, admin } = shop();
  const o = confirmed();
  assert.equal(admin('own.er.tok', 'ameexRefresh', { id: o.id }).error, 'ameex-no-parcel');
  const code = send(o.id).order.tracking;
  ameex.move(code, 'RETURNED');
  const r = admin('sta.ff.tok', 'ameexRefresh', { id: o.id });
  assert.equal(r.order.courierStatus, 'Retourné');
  assert.equal(r.order.status, 'Returned');
});

test('Ameex answers are read whatever their shape', () => {
  const { ctx } = makeEnv();
  const plain = (v) => JSON.parse(JSON.stringify(v));
  assert.deepEqual(plain(ctx.ameexCityList_({ 12: 'Rabat', 13: 'Salé' })), [{ id: '12', name: 'Rabat' }, { id: '13', name: 'Salé' }]);
  assert.deepEqual(plain(ctx.ameexCityList_([{ ID: 4, VILLE: 'Fès' }])), [{ id: '4', name: 'Fès' }]);
  assert.deepEqual(plain(ctx.ameexStatusList_({ api: 'success', data: { DELIVERED: { name: 'Livré', color: 'green' } } })), [{ code: 'DELIVERED', name: 'Livré', color: 'green' }]);
  assert.deepEqual(plain(ctx.ameexParcelInfo_({ status: 'success', data: { CODE: 'X-1', STATUT: { code: 'DELIVERED', name: 'Livré', color: '#0f0' } } }, 'X-1')),
    { code: 'X-1', status: 'DELIVERED', name: 'Livré', color: '#0f0' });
  assert.equal(plain(ctx.ameexParcelInfo_({ data: { 'A-1': { statut: 'NEW' }, 'A-2': { statut: 'DELIVERED' } } }, 'A-2')).status, 'DELIVERED', 'keyed by code');
  assert.equal(plain(ctx.ameexParcelInfo_({ data: [{ code: 'A-1', statut: 'NEW' }, { code: 'A-2', statut: 'DELIVERED' }] }, 'A-2')).status, 'DELIVERED');
  assert.equal(ctx.ameexNewCode_({ api: 'success', data: { parcel_code: 'SBX-77' } }), 'SBX-77');
  assert.equal(ctx.cssColor_('red;background:url(x)'), '', 'only plain colours go into a style attribute');
  assert.equal(ctx.cssColor_('27ae60'), '#27ae60');
});

test('the order form still works before setupAmeex', () => {
  const { order } = shop({ setup: false });
  assert.equal(order().ok, true);
  const { admin, confirmed } = shop({ setup: false });
  assert.equal(admin('own.er.tok', 'ameexPrepare', { id: confirmed().id }).error, 'ameex-not-set-up', 'the admin says to run setupAmeex');
});

test('admin page helpers: COD rule, mismatch warning, typed amount, safe colours', async () => {
  const { codFor, codMismatch, checkCod, canSendToAmeex, hasAmeexParcel, paidByAmeex, safeColor } = await import('../src/lib/admin.js');
  assert.equal(paidByAmeex({ tracking: 'SBX-1', courier: 'Ameex', courierCode: 'REFUNDED' }), true, 'Remboursé: Paid by Ameex');
  assert.equal(paidByAmeex({ tracking: 'SBX-1', courier: 'Ameex', courierCode: 'DELIVERED' }), false);
  assert.equal(paidByAmeex({ tracking: '', courier: 'Ameex', courierCode: 'REFUNDED' }), false);
  assert.equal(codFor({ total: 300, advancePaid: true, advanceAmount: 80 }), 220);
  assert.equal(codFor({ total: 300, advancePaid: false, advanceAmount: 80 }), 300, 'advance not paid: the full total');
  assert.equal(codFor({ total: 50, advancePaid: true, advanceAmount: 80 }), 0);
  const parcel = { total: 300, advancePaid: false, advanceAmount: 0, tracking: 'SBX-1', courier: 'Ameex', codAmount: 300 };
  assert.equal(codMismatch(parcel), null);
  assert.equal(codMismatch({ ...parcel, advancePaid: true, advanceAmount: 80 }), 300, 'advance ticked after sending: Ameex still has 300');
  assert.equal(codMismatch({ ...parcel, codAmount: 150 }), 150, 'an edited amount is flagged too');
  assert.equal(codMismatch({ ...parcel, codAmount: null }), null, 'older parcels without a COD amount');
  assert.equal(codMismatch({ ...parcel, courier: 'Other' }), null);
  assert.deepEqual(checkCod('150,5'), { ok: true, value: 150.5, error: '' });
  assert.equal(checkCod('-1').error, 'negative');
  assert.equal(checkCod('').error, 'empty');
  assert.equal(checkCod('abc').error, 'nan');
  assert.equal(checkCod('0').error, 'zero');
  assert.deepEqual(checkCod('0', { confirmZero: true }), { ok: true, value: 0, error: '' });
  assert.equal(canSendToAmeex({ status: 'Confirmed', tracking: '' }), true);
  assert.equal(canSendToAmeex({ status: 'Confirmed', tracking: 'SBX-1' }), false);
  assert.equal(canSendToAmeex({ status: 'New', tracking: '' }), false);
  assert.equal(hasAmeexParcel({ tracking: 'SBX-1', courier: ' ameex ' }), true);
  assert.equal(safeColor('#27ae60'), '#27ae60');
  assert.equal(safeColor('red;}body{display:none'), '');
});

test("Ameex's real envelope: statuses keyed by code, cities keyed by id, api.type and api.msg", () => {
  const { ctx } = makeEnv();
  const plain = (v) => JSON.parse(JSON.stringify(v));
  // As copied from the "Ameex check" tab on 2026-12-13.
  const statuses = { login: 'success', api: { type: 'success', msg: '', data: { status: { DELIVERED: { type: 'fixed', name: 'Livré', color: '#9ccc65' }, CANCELED: { type: 'in_progress', name: 'Annulé', color: '#eb1a00' } } }, sandbox: 1 } };
  assert.deepEqual(plain(ctx.ameexStatusList_(statuses)), [
    { code: 'DELIVERED', name: 'Livré', color: '#9ccc65', type: 'fixed' }, { code: 'CANCELED', name: 'Annulé', color: '#eb1a00', type: 'in_progress' }]);
  const cities = { login: 'success', api: { type: 'success', msg: '', cities: { 1: { id: 1, name: 'Marrakech' }, 2: { id: 2, name: 'Meknes' }, 11: { id: 11, name: 'Tetouan' } }, sandbox: 1 } };
  assert.deepEqual(plain(ctx.ameexCityList_(cities)), [{ id: '1', name: 'Marrakech' }, { id: '2', name: 'Meknes' }, { id: '11', name: 'Tetouan' }]);
  assert.equal(ctx.ameexError_({ code: 200, data: statuses }), null);
  assert.equal(ctx.ameexError_({ code: 200, data: { login: 'success', api: { type: 'error', msg: 'Ville introuvable' } } }), 'Ville introuvable');
  assert.equal(ctx.ameexError_({ code: 200, data: { login: 'success', api: { type: 'warning', msg: '' } } }), 'Ameex answered "warning"');
  assert.equal(ctx.ameexError_({ code: 200, data: { login: 'success', api: { type: 'error', msg: { phone: ['invalid'] } } } }), '{"phone":["invalid"]}');
});

test('Ameex refuses (api.type error): its message reaches the admin, nothing saved', () => {
  const { env, confirmed, send, row } = shop();
  const o = confirmed();
  env.sheets['Ameex cities'].rows.push(['', '', '', '', '999', 'Ghost town']); // in our tab, unknown to Ameex
  const r = send(o.id, { cityId: '999' });
  assert.equal(r.error, 'ameex-refused');
  assert.equal(r.message, 'Ville introuvable');
  assert.equal(row(o.id).Tracking, '');
});

test('an answer from the wrong side (live for a sandbox call, or the reverse) is refused', () => {
  const { env } = shop({ wrongSide: true, setup: false });
  assert.throws(() => env.ctx.setupAmeex(), /ameex-key-mode/);
});

test('Ameex accepted but no code could be read: no second send for 6 hours, a line in the Status log', () => {
  const { ameex, confirmed, send, row } = shop({ noCode: true });
  const o = confirmed();
  assert.equal(send(o.id).error, 'ameex-no-code');
  assert.match(row(o.id)['Status log'], /Ameex accepted a parcel but sent no code we could read/);
  assert.equal(send(o.id).error, 'ameex-no-code', 'refused before calling Ameex again');
  assert.equal(Object.keys(ameex.parcels).length, 1, 'one parcel at Ameex, not two');
});

test('30-min check: MassInfo for the codes MassTracking says nothing about', () => {
  const { env, ameex, confirmed, send, row } = shop();
  const o = confirmed();
  const code = send(o.id).order.tracking;
  ameex.move(code, 'DELIVERED');
  ameex.parcels[code].onlyInfo = true;
  env.sent.ameex.length = 0;
  assert.equal(env.ctx.ameexSync(), 1);
  assert.deepEqual(env.sent.ameex.map((c) => c.path), ['/Delivery/Parcels/MassTracking', '/Delivery/Parcels/MassInfo']);
  assert.equal(row(o.id).Status, 'Delivered');
});

test('status history: the latest entry (by date, whatever the order); never another parcel\'s; only real codes', () => {
  const { ctx } = makeEnv();
  const known = ['NEW_PARCEL', 'PICKED_UP', 'DELIVERED'];
  const wrap = (data) => ({ login: 'success', api: { type: 'success', msg: '', data, sandbox: 1 } });
  const newestFirst = wrap({ history: [{ status: 'DELIVERED', date: '13/12/2026 18:00' }, { status: 'PICKED_UP', date: '13/12/2026 09:00' }, { status: 'NEW_PARCEL', date: '12/12/2026 20:00' }] });
  assert.equal(ctx.ameexParcelInfo_(newestFirst, 'SBX-1', known).status, 'DELIVERED');
  const oldestFirst = wrap({ history: [{ status: 'NEW_PARCEL' }, { status: 'PICKED_UP' }] });
  assert.equal(ctx.ameexParcelInfo_(oldestFirst, 'SBX-1', known).status, 'PICKED_UP', 'no dates: the last one');
  const mass = wrap([{ code: 'SBX-1', history: [{ status: 'DELIVERED' }] }, { code: 'SBX-2', history: [] }]);
  assert.equal(ctx.ameexParcelInfo_(mass, 'SBX-2', known), null, "SBX-1's history is not SBX-2's");
  assert.equal(ctx.ameexParcelInfo_(wrap({ code: 'SBX-1', status: 'fixed' }), 'SBX-1', known), null, 'not one of Ameex\'s codes');
  assert.equal(ctx.ameexNewCode_(wrap({ status: 'NEW_PARCEL', parcel: { code: 'SBX-9' } })), 'SBX-9');
});

test('the exact answers the sandbox sent (2026-12-13): Add, Tracking, MassTracking, MassInfo; sub-status; times in seconds', () => {
  const { ctx } = makeEnv();
  const known = AMEEX_STATUSES.map((x) => x[0]);
  const add = { login: 'success', api: { type: 'success', msg: 'Sandbox parcel created.', data: { code: 'SBX-51F67915' }, sandbox: 1 } };
  assert.equal(ctx.ameexError_({ code: 200, data: add }), null);
  assert.equal(ctx.ameexNewCode_(add), 'SBX-51F67915');
  const step = (statut, t, sub = '') => ({ type: 'SIMPLE', statut, statut_name: statusOf(statut).name, statut_color: statusOf(statut).color, statut_s: sub ? 'X' : '', statut_s_name: sub, statut_s_color: '', sorting_time: t, time: String(t), time_str: '2026-12-13 19:32', comment: '' });
  const one = { login: 'success', api: { type: 'success', msg: '', tracking: [step('NEW_PARCEL', 1797190350)], sandbox: 1 } };
  assert.deepEqual({ ...ctx.ameexParcelInfo_(one, 'SBX-51F67915', known) }, { code: 'SBX-51F67915', status: 'NEW_PARCEL', name: 'Nouveau Colis', color: '#00cfdd' });
  const steps = [step('PICKED_UP', 1797200000), step('POSTPONED', 1797290000, 'Client absent'), step('NEW_PARCEL', 1797190350)];
  const many = { login: 'success', api: { type: 'success', msg: '', tracking: steps, sandbox: 1 } };
  const now = ctx.ameexParcelInfo_(many, 'SBX-51F67915', known);
  assert.equal(now.status, 'POSTPONED', 'the latest by sorting_time, wherever it sits in the list');
  assert.equal(now.name, 'Reporté · Client absent', 'with the sub-status');
  const mass = { login: 'success', api: { type: 'success', msg: '', tracking: { 'SBX-1': [step('DELIVERED', 1797300000)], 'SBX-2': [step('NEW_PARCEL', 1797190350)] }, sandbox: 1 } };
  assert.equal(ctx.ameexParcelInfo_(mass, 'SBX-1', known).status, 'DELIVERED');
  assert.equal(ctx.ameexParcelInfo_(mass, 'SBX-2', known).status, 'NEW_PARCEL');
  const info = { login: 'success', api: { type: 'success', msg: '', parcels: { 'SBX-1': { code: 'SBX-1', statut: 'NEW_PARCEL', statut_name: 'Nouveau Colis', statut_color: '#00cfdd', statut_s: '', statut_s_name: '', receiver: 'Test', phone: '0600000000', city: 129, city_name: 'Casablanca', cod: '220.00', time: '1797190350', time_str: '2026-12-13 19:32', sandbox: 1 } }, sandbox: 1 } };
  assert.equal(ctx.ameexParcelInfo_(info, 'SBX-1', known).status, 'NEW_PARCEL');
  assert.equal(ctx.ameexParcelInfo_(info, 'SBX-9', known), null, 'not about another parcel');
});

test("Ameex's spellings of our cities match (Berrchid, Ifran, Inzegane, Ouarzazat, Azrou(reg meknes)…)", () => {
  const { ctx } = makeEnv();
  const ameex = [['62', 'Azrou(reg meknes)'], ['308', 'azrou ait melloul'], ['154', 'Benslimane ( reg mohamedia)'], ['75', 'Berrchid'], ['61', 'Ifran'], ['46', 'Atlas Saghir ifrane'],
    ['64', 'Inzegane'], ['55', 'Ouarzazat'], ['38', 'Sidi Sliman (reg kacem)'], ['66', 'Ait Meloul'], ['102', 'Taroudannt'], ['80', 'Al Hoceima'], ['98', 'Tanger'], ['466', 'TANGER-bougdour']]
    .map(([id, name]) => ({ id, name }));
  const got = Object.fromEntries(ctx.matchCities_(ameex, []).filter((r) => r[1]).map((r) => [r[0], r[1]]));
  const want = { Azrou: '62', Benslimane: '154', Berrechid: '75', Ifrane: '61', Inezgane: '64', Ouarzazate: '55', 'Sidi Slimane': '38', 'Ait Melloul': '66', Taroudant: '102', 'Al Hoceïma': '80', Tanger: '98' };
  Object.keys(want).forEach((c) => assert.equal(got[c], want[c], c));
});

test('COD amount read right even from a cell with a date format (220 shown as 07/08/1900)', () => {
  const { ctx } = makeEnv();
  const asDate = (n) => new Date(new Date(1899, 11, 30).getTime() + n * 86400000);
  assert.equal(ctx.amountOf_(asDate(220)), 220);
  assert.equal(ctx.amountOf_(asDate(0)), 0);
  assert.equal(ctx.amountOf_(asDate(199.5)), 199.5);
  assert.equal(ctx.amountOf_(150), 150);
  assert.equal(ctx.amountOf_('300'), 300);
});

test('answers with and without api.type / api.sandbox (sandbox vs live)', () => {
  const { ctx } = makeEnv();
  const e = (api, code = 200) => ctx.ameexError_({ code, data: { login: 'success', api } });
  // The live Cities answer (2026-12-13): no type, no msg, no sandbox.
  const liveCities = { login: 'success', api: { cities: { 129: { id: 129, name: 'Casablanca' } }, d_extra_fees_config: { enabled: 0 } } };
  assert.equal(ctx.ameexError_({ code: 200, data: liveCities }), null);
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.ameexCityList_(liveCities))), [{ id: '129', name: 'Casablanca' }]);
  assert.equal(e({ data: { status: { DELIVERED: { name: 'Livré' } } } }), null, 'live Statuts');
  assert.equal(e({ data: { code: 'AMX-1' } }), null, 'live Add');
  assert.equal(e({ msg: 'Colis ajouté', data: { code: 'AMX-1' } }), null, 'a msg next to the parcel code is not a refusal');
  assert.equal(e({ msg: 'Colis ajouté', code: 'AMX-1' }), null);
  assert.equal(e({ tracking: [] }), null, 'empty tracking is still an answer');
  assert.equal(e({ error: false, errors: [], data: { code: 'AMX-1' } }), null, 'empty error fields');
  // Live refusals, without api.type.
  assert.equal(e({ msg: 'Ville introuvable' }), 'Ville introuvable', 'a msg alone');
  assert.equal(e({ message: 'Téléphone invalide', code: 422 }), 'Téléphone invalide');
  assert.equal(e({ error: 'Invalid phone' }), 'Invalid phone');
  assert.equal(e({ errors: { phone: ['required'] }, data: {} }), '{"phone":["required"]}');
  assert.equal(e({ error: true, msg: 'COD invalide' }), 'COD invalide');
  assert.equal(e({ status: 'error', msg: 'Non autorisé', data: { x: 1 } }), 'Non autorisé');
  assert.equal(e({ cities: {} }, 422), 'HTTP 422');
  // The sandbox shape, with api.type.
  assert.equal(e({ type: 'success', msg: 'Sandbox parcel created.', data: { code: 'SBX-1' }, sandbox: 1 }), null);
  assert.equal(e({ type: 'error', msg: 'Ville introuvable', sandbox: 1 }), 'Ville introuvable');
  assert.equal(e({ type: 'success', data: {} }, 500), 'Ameex answered "success"');
});

test('live mode with live answers (no type, no sandbox): setup, send, track, sync, refusals', () => {
  const { env, ameex, confirmed, send, row } = shop({ props: { ...LIVE_KEYS } });
  assert.ok(env.sheets['Ameex cities'].rows.length > 1, 'setupAmeex worked in live');
  const o = confirmed();
  const r = send(o.id);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.match(r.order.tracking, /^AMX-/);
  assert.equal(row(o.id)['Courier status'], 'Nouveau Colis', 'first status read from a live Tracking answer');
  ameex.move(r.order.tracking, 'DELIVERED');
  assert.equal(env.ctx.ameexSync(), 1);
  assert.equal(row(o.id).Status, 'Delivered');
  const bad = confirmed();
  env.sheets['Ameex cities'].rows.push(['', '', '', '', '999', 'Ghost town']);
  const no = send(bad.id, { cityId: '999' });
  assert.equal(no.error, 'ameex-refused');
  assert.equal(no.message, 'Ville introuvable', 'a live refusal (msg alone) reaches the admin');
  assert.equal(row(bad.id).Tracking, '');
  noSecrets(env, [r, no]);
});

test('live Add: the sender (AMEEX_BUSINESS_ID, else AMEEX_API_ID) under 6 names in one request; never in the sandbox', () => {
  const SENDER = ['business', 'business_id', 'expediteur', 'expediteur_id', 'sender', 'sender_id'];
  const live = shop({ props: { ...LIVE_KEYS } });
  const o = live.confirmed();
  live.env.sent.ameex.length = 0;
  const r = live.send(o.id);
  assert.equal(r.ok, true, JSON.stringify(r));
  const adds = live.env.sent.ameex.filter((c) => c.path === '/Delivery/Parcels/Action/Type/Add');
  assert.equal(adds.length, 1, 'one click, one request');
  SENDER.forEach((k) => assert.equal(adds[0].form[k], 'id-live', k + ': AMEEX_API_ID when AMEEX_BUSINESS_ID is empty'));

  const own = shop({ props: { ...LIVE_KEYS, AMEEX_BUSINESS_ID: ' 22963 ' }, business: '22963' });
  const o2 = own.confirmed();
  assert.equal(own.send(o2.id).ok, true);
  const add2 = own.env.sent.ameex.filter((c) => c.path === '/Delivery/Parcels/Action/Type/Add')[0];
  SENDER.forEach((k) => assert.equal(add2.form[k], '22963', k));

  const sbx = shop();
  const o3 = sbx.confirmed();
  assert.equal(sbx.send(o3.id).ok, true);
  const add3 = sbx.env.sent.ameex.filter((c) => c.path === '/Delivery/Parcels/Action/Type/Add')[0];
  SENDER.forEach((k) => assert.equal(add3.form[k], undefined, 'no sender in the sandbox: ' + k));
});

test('live Add refused: one request, the whole message in the dialog, the raw answer in the Ameex check tab', () => {
  const { env, confirmed, send, row } = shop({ props: { ...LIVE_KEYS }, business: 'someone-else' });
  delete env.sheets['Ameex check'];
  const o = confirmed();
  env.sent.ameex.length = 0;
  const r = send(o.id);
  assert.equal(r.error, 'ameex-refused');
  assert.equal(r.message, "Veuillez choisir l'expéditeur");
  assert.equal(env.sent.ameex.filter((c) => c.path === '/Delivery/Parcels/Action/Type/Add').length, 1, 'never retried');
  assert.equal(row(o.id).Tracking, '');
  const logged = env.sheets['Ameex check'].rows;
  assert.deepEqual(logged[0], ['Step', 'Result', 'Details']);
  const line = logged[logged.length - 1];
  assert.match(line[0], new RegExp(`^Live Add refused · .+ · ${o.id}$`));
  assert.equal(line[1], "Veuillez choisir l'expéditeur");
  assert.match(line[2], /^HTTP 200 · fields sent: type, receiver, phone, city, cod, address, product, comment, order_num, business, business_id, expediteur, expediteur_id, sender, sender_id · answer: \{"login":"success","api":\{"msg":"Veuillez choisir l'expéditeur"\}\}$/);
  assert.ok(!line.join(' ').includes('id-live') && !line.join(' ').includes('0612345678'), 'no ids or customer data in the tab');
  // A second refusal goes under the first.
  const count = logged.length;
  const o2 = confirmed();
  send(o2.id);
  assert.equal(env.sheets['Ameex check'].rows.length, count + 1);
  assert.match(env.sheets['Ameex check'].rows.slice(-1)[0][0], new RegExp(o2.id));
  noSecrets(env, [r]);
});

test("a long Ameex refusal reaches the dialog whole (not cut at 300 characters)", () => {
  const long = 'Le champ expéditeur est obligatoire. ' + 'Détail '.repeat(90);
  const { confirmed, send } = shop({ props: { ...LIVE_KEYS }, refuse: long.trim() });
  const r = send(confirmed().id);
  assert.equal(r.error, 'ameex-refused');
  assert.equal(r.message, long.trim());
});

test('ameexLiveCheck: live only, read-only (Cities and Statuts, no parcel), answers and differences in the Ameex check tab', () => {
  const sbx = shop();
  assert.throws(() => sbx.env.ctx.ameexLiveCheck(), /not live/);
  const { env } = shop({ props: { ...LIVE_KEYS } });
  const tabs = Object.keys(env.sheets).filter((n) => n !== 'Ameex check');
  const before = JSON.stringify(tabs.map((n) => env.sheets[n].rows));
  // A city typed in the sandbox whose id is another city in live, and one id live doesn't have.
  const cityRows = env.sheets['Ameex cities'].rows;
  cityRows.find((x) => x[0] === 'Agadir').splice(1, 2, '1', 'Agadir');
  cityRows.find((x) => x[0] === 'Azrou').splice(1, 2, '62', 'Azrou(reg meknes)');
  env.sheets['Ameex statuses'].rows.push(['OLD_CODE', 'Ancien', '', '', 'fixed']);
  env.sent.ameex.length = 0;
  env.ctx.ameexLiveCheck();
  assert.deepEqual(env.sent.ameex.map((c) => c.path), ['/Delivery/Cities', '/Delivery/Parcels/Statuts'], 'no parcel created');
  assert.ok(env.sent.ameex.every((c) => c.headers['C-Api-Id'] === 'id-live'), 'live keys');
  const t = Object.fromEntries(env.sheets['Ameex check'].rows.slice(1).filter((r) => r[0]).map((r) => [r[0], r]));
  assert.equal(t.Keys[1], 'OK');
  assert.equal(t.Sender[1], 'OK');
  assert.match(t.Sender[2], /^AMEEX_API_ID \(AMEEX_BUSINESS_ID is empty\), sent with each live parcel as business, business_id/);
  assert.match(t.Cities[1], /^11 read · tab ids: 2 to check · our cities with no live match by name: /);
  assert.match(t.Cities[2], /not in live: Azrou \(id 62\)/);
  assert.match(t.Cities[2], /other city in live: Agadir: id 1 is "Marrakech" in live/);
  assert.match(t.Cities[2], /answer: \{"login":"success","api":\{"cities"/);
  assert.match(t.Statuses[1], /^36 read · not in live: OLD_CODE/);
  cityRows.find((x) => x[0] === 'Agadir').splice(1, 2, '', '');
  cityRows.find((x) => x[0] === 'Azrou').splice(1, 2, '', '');
  env.sheets['Ameex statuses'].rows.pop();
  assert.equal(JSON.stringify(tabs.map((n) => env.sheets[n].rows)), before, 'no other tab changed');
  noSecrets(env, {});
});

test('ameexSandboxCheck: every step in the Ameex check tab with the whole answers; Test orders used again after a failure', () => {
  const { env } = shop({ acceptZero: false, setup: false });
  env.ctx.ameexSandboxCheck();
  const tab = () => Object.fromEntries(env.sheets['Ameex check'].rows.slice(1).filter((r) => r[0]).map((r) => [r[0], r]));
  let t = tab();
  assert.equal(t.Setup[1], 'OK');
  assert.match(t.Statuses[1], /^36 read: DELIVERED → Delivered/);
  assert.match(t.Cities[1], /^11 read · our 51: \d+ matched, to fill in: Agadir/);
  ['1 advance paid', '2 no advance', '3 edited amount'].forEach((l) => assert.match(t['Parcel ' + l][1], /^OK SBX-/, l));
  assert.match(t['Parcel 1 advance paid'][2], /COD sent 220 DH \(default 220\) · answer: \{"login":"success","api":\{"type":"success"/);
  assert.match(t['Parcel 3 edited amount'][2], /COD sent 150 DH \(default 220\)/);
  assert.match(t['Parcel 4 COD 0'][1], /^FAILED: ameex-refused: COD must be more than 0/);
  assert.match(t['Parcel 4 COD 0'][2], /^answer: \{"login":"success","api":\{"type":"error","msg":"COD must be more than 0"/);
  assert.match(t['Tracking SBX-000001'][1], /^NEW_PARCEL · Nouveau Colis · #00cfdd/);
  assert.match(t.MassTracking[1], /SBX-000001: NEW_PARCEL \| SBX-000002: NEW_PARCEL/);
  assert.match(t.MassInfo[1], /SBX-000003: NEW_PARCEL/);
  const tests = () => env.sheets.Orders.rows.filter((r) => String(r[2]).startsWith('Test Ameex')).length;
  assert.equal(tests(), 4);
  env.ctx.ameexSandboxCheck();
  t = tab();
  assert.equal(tests(), 7, 'the COD 0 order (no parcel) is used again; the 3 with a parcel get new ones');
  noSecrets(env, {});
});

// ---------------------------------------------------------------- bulk send (Ready to ship)

const setCell = (env, id, header, value) => {
  const head = env.sheets.Orders.rows[0];
  env.sheets.Orders.rows.find((x) => x[0] === id)[head.indexOf(header)] = value;
};
const draft = (p) => ({ id: p.id, receiver: p.receiver, phone: p.phone, cityId: p.cityId, address: p.address, product: p.product, comment: p.comment, cod: p.cod });

test('checkout: the Ameex city id is saved with the order; the next send uses it first', () => {
  const { env, order, confirmed, admin, row } = shop();
  const casa = order();
  assert.equal(row(casa.id)['Ameex city id'], '30', 'Casablanca, from the "Ameex cities" tab');
  assert.equal(row(order({ city: 'Agadir' }).id)['Ameex city id'], '', 'no match: left empty');
  const before = shop({ setup: false });
  assert.equal(before.env.post({ action: 'order', token: 't1', lang: 'fr', customer: { name: 'Salma Bennani', phone: '0612345678', city: 'Rabat', address: 'Agdal 12' }, items: [{ type: 'catalog', id: 'atlas', size: 'a4', qty: 1 }] }).ok, true, 'orders still work before setupAmeex');
  const o = confirmed();
  setCell(env, o.id, 'Ameex city id', '31');
  assert.equal(admin('own.er.tok', 'ameexPrepare', { id: o.id }).cityId, '31', 'the saved id wins over the city name');
  setCell(env, o.id, 'Ameex city id', '999');
  assert.equal(admin('own.er.tok', 'ameexPrepare', { id: o.id }).cityId, '30', 'an id Ameex no longer has: the name again');
});

test('bulk prepare: one summary per order, with what is wrong with it', () => {
  const { env, order, confirmed, send, admin } = shop();
  const good = confirmed();
  const noCity = confirmed({ city: 'Agadir' });
  const badPhone = confirmed();
  setCell(env, badPhone.id, 'Phone', '12345');
  const zero = confirmed({}, { advance: true });
  setCell(env, zero.id, 'Advance amount', 10000);
  const t = confirmed({}, { test: true });
  const sent = confirmed();
  const code = send(sent.id).order.tracking;
  const fresh = order();
  const r = admin('sta.ff.tok', 'ameexPrepareMany', { ids: [good.id, noCity.id, badPhone.id, zero.id, t.id, sent.id, fresh.id, 'PST-000000-NONE', good.id] });
  assert.equal(r.ok, true, JSON.stringify(r));
  const by = Object.fromEntries(r.parcels.map((p) => [p.id, p]));
  assert.equal(r.parcels.length, 8, 'each order once');
  assert.deepEqual([...by[good.id].problems], []);
  assert.equal(by[good.id].cityId, '30');
  assert.equal(by[good.id].product, '3 posters A4');
  assert.equal(by[good.id].cod, good.total);
  assert.deepEqual([...by[noCity.id].problems], ['city']);
  assert.deepEqual([...by[badPhone.id].problems], ['phone']);
  assert.deepEqual([...by[zero.id].problems], ['cod']);
  assert.deepEqual([...by[t.id].problems], ['test']);
  assert.equal(by[t.id].mode, 'sandbox');
  assert.deepEqual([...by[sent.id].problems], ['sent']);
  assert.equal(by[sent.id].tracking, code);
  assert.deepEqual([...by[fresh.id].problems], ['not-confirmed']);
  assert.deepEqual([...by['PST-000000-NONE'].problems], ['not-found']);
  assert.ok(r.cities.length > 5 && r.batch === 20);
  assert.equal(admin('gho.st.tok', 'ameexPrepareMany', { ids: [good.id] }).error, 'forbidden', 'Team tab checked');
  assert.equal(admin('own.er.tok', 'ameexPrepareMany', { ids: [] }).error, 'invalid');
});

test('bulk send: one Add per parcel, codes saved, never twice (second click, same order twice, already sent)', () => {
  const { env, ameex, confirmed, admin, row } = shop();
  const ids = [confirmed().id, confirmed({}, { advance: true }).id, confirmed({ city: 'Rabat' }).id];
  const prep = admin('sta.ff.tok', 'ameexPrepareMany', { ids });
  env.sent.ameex.length = 0;
  env.sent.pusher.length = 0;
  const parcels = prep.parcels.map(draft);
  parcels[1].cod = 99; // edited in the table
  const r = admin('sta.ff.tok', 'ameexSendMany', { parcels: parcels.concat([parcels[0]]) });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.results.map((x) => x.ok), [true, true, true, false]);
  assert.equal(r.results[3].error, 'ameex-already', 'the same order twice in one batch: sent once');
  const adds = env.sent.ameex.filter((c) => c.path === '/Delivery/Parcels/Action/Type/Add');
  assert.equal(adds.length, 3);
  assert.equal(env.sent.ameex.filter((c) => c.path.includes('/Tracking/')).length, 0, 'no extra status call: the webhook and the 30-min check bring it');
  r.results.slice(0, 3).forEach((x, i) => {
    assert.match(x.code, /^SBX-/);
    assert.equal(row(ids[i]).Tracking, x.code);
    assert.equal(row(ids[i]).Courier, 'Ameex');
    assert.equal(x.order.tracking, x.code);
  });
  assert.equal(row(ids[1])['COD amount'], 99);
  assert.equal(row(ids[2])['Ameex city id'], '31', 'the city it went to is saved');
  assert.equal(ameex.parcels[r.results[2].code].form.city, '31');
  assert.ok(env.sent.pusher.length >= 1, 'the team is told (order ids only)');
  // Second click on "Send": nothing goes to Ameex again.
  const again = admin('own.er.tok', 'ameexSendMany', { parcels });
  assert.deepEqual(again.results.map((x) => x.error), ['ameex-already', 'ameex-already', 'ameex-already']);
  assert.equal(env.sent.ameex.filter((c) => c.path === '/Delivery/Parcels/Action/Type/Add').length, 3);
  assert.equal(Object.keys(ameex.parcels).length, 3);
  noSecrets(env, [r, again]);
});

test('bulk send: partial failure, each row its own result; a failed row sent again alone', () => {
  const { env, confirmed, admin, row } = shop();
  env.sheets['Ameex cities'].rows.push(['', '', '', '', '999', 'Ghost town']); // in our tab, unknown to Ameex
  const ids = [confirmed().id, confirmed().id, confirmed().id, confirmed().id];
  const parcels = admin('own.er.tok', 'ameexPrepareMany', { ids }).parcels.map(draft);
  parcels[1].cityId = '999';
  parcels[2].phone = '12345';
  parcels[3].cod = 0; // without the second yes
  const r = admin('own.er.tok', 'ameexSendMany', { parcels });
  assert.equal(r.results[0].ok, true);
  assert.deepEqual({ ...r.results[1] }, { id: ids[1], ok: false, error: 'ameex-refused', message: 'Ville introuvable' });
  assert.equal(r.results[2].error, 'ameex-phone');
  assert.equal(r.results[3].error, 'ameex-cod-zero');
  assert.equal(row(ids[1]).Tracking, '');
  // Fixed, then retried alone.
  const retry = admin('own.er.tok', 'ameexSendMany', { parcels: [{ ...parcels[1], cityId: '30' }] });
  assert.equal(retry.results[0].ok, true);
  assert.equal(row(ids[1]).Tracking, retry.results[0].code);
  const zero = admin('own.er.tok', 'ameexSendMany', { parcels: [{ ...parcels[3], confirmZero: true }] });
  assert.equal(zero.results[0].ok, true, 'COD 0 once confirmed');
  assert.equal(admin('own.er.tok', 'ameexSendMany', { parcels: Array.from({ length: 21 }, () => parcels[0]) }).error, 'invalid', '20 a call at most');
});

test('bulk send: keys refused or Ameex down stops the batch (no hammering); the rest can be sent later', () => {
  const { env, confirmed, admin, row } = shop();
  const ids = [confirmed().id, confirmed().id, confirmed().id];
  const parcels = admin('own.er.tok', 'ameexPrepareMany', { ids }).parcels.map(draft);
  env.props.set('AMEEX_API_KEY', 'test_wrong');
  env.sent.ameex.length = 0;
  const r = admin('own.er.tok', 'ameexSendMany', { parcels });
  assert.deepEqual(r.results.map((x) => x.error), ['ameex-auth', 'ameex-auth', 'ameex-auth']);
  assert.equal(env.sent.ameex.length, 1, 'one call, not three');
  env.props.set('AMEEX_API_KEY', 'test_sbx_secret_key');
  assert.ok(admin('own.er.tok', 'ameexSendMany', { parcels }).results.every((x) => x.ok));
  ids.forEach((id) => assert.match(row(id).Tracking, /^SBX-/));
});

test('bulk send: under 4.5 minutes a call; what is left comes back as "later", unsent', () => {
  const { env, confirmed, admin, row } = shop();
  const ids = [confirmed().id, confirmed().id, confirmed().id];
  const parcels = admin('own.er.tok', 'ameexPrepareMany', { ids }).parcels.map(draft);
  const clock = { t: Date.UTC(2026, 11, 14, 9, 0, 5) };
  env.ctx.ameexNow_ = () => clock.t;
  const send1 = env.ctx.ameexSendOrder_;
  env.ctx.ameexSendOrder_ = (...a) => { const out = send1(...a); clock.t += 280000; return out; }; // a very slow Ameex
  const r = admin('own.er.tok', 'ameexSendMany', { parcels });
  assert.deepEqual(r.results.map((x) => x.ok ? 'ok' : x.error), ['ok', 'ameex-later', 'ameex-later']);
  assert.equal(row(ids[1]).Tracking, '');
});

test('rate limit: 50 Ameex calls a minute at most, counted across calls (batches of 20 back to back)', () => {
  const { env, confirmed, admin } = shop();
  const T = Date.UTC(2026, 11, 14, 9, 0, 10); // 10 s into a minute
  env.ctx.ameexNow_ = () => T + (env.sent.slept || 0); // time moves only while waiting: only the count can make it wait
  const ids = Array.from({ length: 60 }, () => confirmed().id);
  const parcels = admin('own.er.tok', 'ameexPrepareMany', { ids }).parcels.map(draft);
  env.sent.slept = 0;
  env.sent.ameex.length = 0;
  const batch = (n) => admin('own.er.tok', 'ameexSendMany', { parcels: parcels.slice(n * 20, n * 20 + 20) });
  assert.ok(batch(0).results.every((x) => x.ok));
  assert.ok(batch(1).results.every((x) => x.ok));
  assert.equal(env.sent.slept, 0, '40 calls: no wait');
  assert.ok(batch(2).results.every((x) => x.ok));
  assert.equal(env.sent.ameex.length, 60);
  assert.equal(env.sent.slept, 50250, 'call 51 waits for the next minute (50 s here), once');
});
