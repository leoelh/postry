// A shop with the admin and Ameex set up, for the Ameex tests: Apps Script runs
// in tests/support/gas-sandbox.mjs, and Ameex is a fake (fakeAmeex) answering
// like the endpoints in their docs. Used by tests/ameex.test.mjs and
// tests/kanban.test.mjs.
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS } from '../../src/data/defaults.js';
import { makeEnv } from './gas-sandbox.mjs';

export const CLIENT = '1234-abc.apps.googleusercontent.com';
const exp = () => String(Math.floor(Date.now() / 1000) + 3000);
const claims = (email) => ({ aud: CLIENT, iss: 'https://accounts.google.com', email, email_verified: 'true', exp: exp() });
export const TOKENS = { 'own.er.tok': claims('owner@example.com'), 'sta.ff.tok': claims('staff@example.com'), 'gho.st.tok': claims('stranger@example.com') };
export const HOOK = 'hook-token-0123456789abcdef';
export const SANDBOX_KEYS = { AMEEX_API_ID: 'id-sbx', AMEEX_API_KEY: 'test_sbx_secret_key', AMEEX_MODE: 'sandbox', AMEEX_WEBHOOK_TOKEN: HOOK };
export const LIVE_KEYS = { AMEEX_API_ID: 'id-live', AMEEX_API_KEY: 'live_secret_key', AMEEX_MODE: 'live', AMEEX_WEBHOOK_TOKEN: HOOK };
export const SECRETS = ['test_sbx_secret_key', 'live_secret_key', 'test_other_secret', HOOK];

// Cities as Ameex sends them: an object keyed by id (ids are numbers inside).
export const AMEEX_CITIES = [
  { id: 1, name: 'Marrakech' }, { id: 2, name: 'Meknes' }, { id: 11, name: 'Tetouan' }, { id: 12, name: 'Martil' },
  { id: 30, name: 'Casablanca' }, { id: 31, name: 'Rabat' }, { id: 32, name: 'Fes' }, { id: 33, name: 'Tangier' },
  { id: 34, name: 'El Hoceima' }, { id: 35, name: 'KENITRA' }, { id: 36, name: 'Sale' },
];
// The 36 statuses /Statuts sent from the sandbox on 2026-12-13: [code, type, name, colour].
export const AMEEX_STATUSES = [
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
export const statusOf = (code) => { const s = AMEEX_STATUSES.find((x) => x[0] === code); return { name: s[2], color: s[3] }; };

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
export function fakeAmeex({ acceptZero = true, wrongSide = false, noCode = false, business = 'id-live', refuse = '' } = {}) {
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
      const refusal = typeof refuse === 'function' ? refuse(f) : refuse; // a message, or a function of the parcel
      if (refusal) return no(refusal);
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
export function shop({ props = SANDBOX_KEYS, acceptZero = true, setup = true, wrongSide = false, noCode = false, business, refuse } = {}) {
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

export const noSecrets = (env, what) => {
  const text = JSON.stringify(what) + env.logs.join('\n') + JSON.stringify(env.sheets);
  SECRETS.forEach((s) => assert.ok(!text.includes(s), `a secret leaked: ${s.slice(0, 6)}…`));
};
