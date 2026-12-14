// A shop with the admin set up (owner from setupAdmin, one staff), for the
// Settings, Products and Profit tests. Costs start at setupAdmin's values:
// print A4 8 / A3 15 / A5 8, frame A4 30 / A3 43 / A5 18, packaging 10,
// Ameex 35 per delivered parcel, 1 $ = 10 DH.
import { DEFAULT_SETTINGS } from '../../src/data/defaults.js';
import { makeEnv } from './gas-sandbox.mjs';

export const CLIENT = '1234-abc.apps.googleusercontent.com';
const exp = () => String(Math.floor(Date.now() / 1000) + 3000);
const claims = (email) => ({ aud: CLIENT, iss: 'https://accounts.google.com', email, email_verified: 'true', exp: exp() });
export const TOKENS = { 'own.er.tok': claims('owner@example.com'), 'sta.ff.tok': claims('staff@example.com') };
export const customer = { name: 'Salma Bennani', phone: '0612345678', city: 'Rabat', address: 'Agdal, rue 12', note: '' };

export function adminShop(settings = {}) {
  const env = makeEnv({ ...DEFAULT_SETTINGS, ...settings }, { props: { GOOGLE_CLIENT_ID: CLIENT }, idTokens: TOKENS });
  env.ctx.setupAdmin();
  env.sheets.Team.rows.push(['staff@example.com', 'Yasmine', 'staff', true]);
  const call = (who, op, extra = {}) => env.post({ action: 'admin', op, idToken: who === 'staff' ? 'sta.ff.tok' : 'own.er.tok', ...extra });
  const owner = (op, extra) => call('owner', op, extra);
  const staff = (op, extra) => call('staff', op, extra);
  let n = 0;
  const order = (items, c = customer) => {
    const r = env.post({ action: 'order', token: `t${++n}-${Math.random()}`, lang: 'fr', customer: c, items, files: items.filter((i) => i.type === 'iris').length });
    if (!r.ok) throw new Error('order refused: ' + r.error);
    return r.id;
  };
  const setting = (key) => env.sheets.Settings.rows.find((r) => r[0] === key)?.[1];
  return { env, owner, staff, order, setting };
}

/** Today in Morocco (UTC+1), as the sandbox's Utilities.formatDate gives it. */
export const todayKey = () => new Date(Date.now() + 3600000).toISOString().slice(0, 10);
export const addDays = (k, n) => new Date(Date.parse(`${k}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
