// Live updates in apps-script/Code.gs: Pusher REST signing and private-channel
// passes (checked against the worked examples in Pusher's docs), the pusherAuth
// op, and the events sent after an order and after status changes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { DEFAULT_SETTINGS } from '../src/data/defaults.js';
import { makeEnv } from './support/gas-sandbox.mjs';

const CLIENT = '1234-abc.apps.googleusercontent.com';
const exp = () => String(Math.floor(Date.now() / 1000) + 3000);
const claims = (email) => ({ aud: CLIENT, iss: 'https://accounts.google.com', email, email_verified: 'true', exp: exp() });
const TOKENS = {
  'own.er.tok': claims('owner@example.com'),
  'sta.ff.tok': claims('staff@example.com'),
  'gho.st.tok': claims('stranger@example.com'),
  'old.st.aff': claims('former@example.com'),
  'nam.e.less': claims('noname@example.com'),
};
const PUSHER = { PUSHER_APP_ID: '1700001', PUSHER_KEY: 'pk-test-key', PUSHER_SECRET: 'pk-test-secret', PUSHER_CLUSTER: 'eu' };
const customer = { name: 'Salma Bennani', phone: '0612345678', city: 'Rabat', address: 'Agdal, rue 12', note: 'Appeler après 18h' };
const poster = [{ type: 'catalog', id: 'atlas', size: 'a3', qty: 2 }];

function shop({ pusher = true, fails = '' } = {}) {
  const env = makeEnv(DEFAULT_SETTINGS, { props: { GOOGLE_CLIENT_ID: CLIENT, ...(pusher ? PUSHER : {}) }, idTokens: TOKENS, pusherFails: fails });
  env.ctx.setupAdmin();
  env.sheets.Team.rows.push(
    ['staff@example.com', 'Yasmine El Idrissi', 'staff', true],
    ['former@example.com', 'Old', 'staff', false],
    ['noname@example.com', '', 'staff', true],
  );
  const admin = (idToken, op, extra = {}) => env.post({ action: 'admin', op, idToken, ...extra });
  const order = (token = Math.random().toString(36)) => env.post({ action: 'order', token, lang: 'en', customer, items: poster });
  return { env, admin, order };
}

// ---------------------------------------------------------------- signatures (Pusher docs examples)

test('pusherSign_ matches the REST API worked example in the Pusher docs', () => {
  // https://pusher.com/docs/channels/library_auth_reference/rest-api/ ("Worked example")
  const { ctx } = makeEnv();
  const body = '{"name":"foo","channels":["project-3"],"data":"{\\"some\\":\\"data\\"}"}';
  const r = ctx.pusherSign_('POST', '/apps/3/events', {}, body, '278d425bdf160c739803', '7ad3773142a6692b25b8', 1353088179);
  assert.equal(r.signature, 'da454824c97ba181a32ccc17a72625ba02771f50b50e1e7430e47a1f3f457e6c');
  assert.equal(r.query,
    'auth_key=278d425bdf160c739803&auth_timestamp=1353088179&auth_version=1.0' +
    '&body_md5=ec365a775a4cd0599faeb73354201b6f' +
    '&auth_signature=da454824c97ba181a32ccc17a72625ba02771f50b50e1e7430e47a1f3f457e6c');
});

test('pusherSign_ sorts extra params by lower-case key and leaves body_md5 out without a body', () => {
  const { ctx } = makeEnv();
  const r = ctx.pusherSign_('get', '/apps/3/channels', { Info: 'user_count', filter_by_prefix: 'private-' }, '', 'k', 's', 100);
  const query = 'auth_key=k&auth_timestamp=100&auth_version=1.0&filter_by_prefix=private-&info=user_count';
  assert.equal(r.query, `${query}&auth_signature=${createHmac('sha256', 's').update(`GET\n/apps/3/channels\n${query}`).digest('hex')}`);
});

test('pusherAuthSig_ matches the private-channel example in the Pusher docs', () => {
  // https://pusher.com/docs/channels/library_auth_reference/auth-signatures/ (private channel, worked example)
  const { ctx } = makeEnv();
  assert.equal(ctx.pusherAuthSig_('1234.1234', 'private-foobar', '278d425bdf160c739803', '7ad3773142a6692b25b8'),
    '278d425bdf160c739803:58df8b0c36d6982b82c3ecf6b4662e34fe8c25bba48f5369f135bf843651c3a4');
});

// ---------------------------------------------------------------- pusherAuth op

test('pusherAuth: a pass for an active team member, for the admin channel only', () => {
  const { admin } = shop();
  const ok = admin('sta.ff.tok', 'pusherAuth', { socketId: '123.456', channel: 'private-postry-admin' });
  assert.equal(ok.ok, true);
  const sig = createHmac('sha256', PUSHER.PUSHER_SECRET).update('123.456:private-postry-admin').digest('hex');
  assert.equal(ok.auth, `${PUSHER.PUSHER_KEY}:${sig}`);
  assert.ok(!JSON.stringify(ok).includes(PUSHER.PUSHER_SECRET), 'the secret never leaves the server');
});

test('pusherAuth refused like every admin op: bad token, not on the team, inactive', () => {
  const { admin } = shop();
  const args = { socketId: '123.456', channel: 'private-postry-admin' };
  assert.equal(admin(undefined, 'pusherAuth', args).error, 'auth');
  assert.equal(admin('unk.no.wn', 'pusherAuth', args).error, 'auth');
  assert.equal(admin('gho.st.tok', 'pusherAuth', args).error, 'forbidden', 'not on the Team tab');
  assert.equal(admin('old.st.aff', 'pusherAuth', args).error, 'forbidden', 'Active unticked');
});

test('pusherAuth refused for another channel or a malformed socket id; live-off when not set up', () => {
  const { admin } = shop();
  for (const channel of ['private-foobar', 'postry-admin', 'presence-postry-admin', 'private-postry-admin ', '']) {
    assert.equal(admin('own.er.tok', 'pusherAuth', { socketId: '123.456', channel }).error, 'invalid', channel);
  }
  for (const socketId of ['', '123', 'abc.def', '1.2.3', '123.456:private-x', '1'.repeat(30) + '.1']) {
    assert.equal(admin('own.er.tok', 'pusherAuth', { socketId, channel: 'private-postry-admin' }).error, 'invalid', socketId);
  }
  const off = shop({ pusher: false });
  assert.equal(off.admin('own.er.tok', 'pusherAuth', { socketId: '1.2', channel: 'private-postry-admin' }).error, 'live-off');
});

// ---------------------------------------------------------------- order.created

test('order.created after a new order: signed REST call, payload is only { id, createdAt }', () => {
  const { env, order } = shop();
  const r = order('one');
  assert.equal(r.ok, true);
  assert.equal(env.sent.pusher.length, 1);
  const call = env.sent.pusher[0];
  assert.equal(call.path, `/apps/${PUSHER.PUSHER_APP_ID}/events`);
  assert.match(call.url, /^https:\/\/api-eu\.pusher\.com\//);
  assert.equal(call.options.muteHttpExceptions, true);
  assert.equal(call.event, 'order.created');
  assert.deepEqual(call.body.channels, ['private-postry-admin']);
  assert.deepEqual(Object.keys(call.data).sort(), ['createdAt', 'id']);
  assert.equal(call.data.id, r.id);
  assert.ok(Math.abs(Date.parse(call.data.createdAt) - Date.now()) < 60000);
  for (const secret of [customer.name, customer.phone, '612345678', customer.address, 'Rabat', String(r.total)]) {
    assert.ok(!call.payload.includes(secret), `no ${secret} in the event`);
  }
  // the request is signed the way Pusher checks it
  const q = { ...call.query };
  const sig = q.auth_signature;
  delete q.auth_signature;
  assert.equal(q.auth_key, PUSHER.PUSHER_KEY);
  assert.equal(q.body_md5, createHash('md5').update(call.payload).digest('hex'));
  const query = Object.keys(q).sort().map((k) => `${k}=${q[k]}`).join('&');
  assert.equal(sig, createHmac('sha256', PUSHER.PUSHER_SECRET).update(`POST\n${call.path}\n${query}`).digest('hex'));

  // a double submit is answered from the cache: no second event
  order('one');
  assert.equal(env.sent.pusher.length, 1);
});

test('the order still saves when Pusher throws, answers an error, or is not set up', () => {
  for (const [label, opts] of [['throws', { fails: 'throw' }], ['HTTP 500', { fails: '500' }], ['not set up', { pusher: false }]]) {
    const { env, order } = shop(opts);
    const r = order();
    assert.equal(r.ok, true, label);
    assert.equal(env.sheets.Orders.rows.length, 2, `${label}: row written`);
    assert.equal(env.sheets.Orders.rows[1][0], r.id);
    assert.equal(env.sent.mail.length, 1, `${label}: the email alert still goes out`);
    assert.equal(env.sent.pusher.length, opts.pusher === false ? 0 : 1, label);
  }
});

test('half-filled Pusher properties: nothing is sent, nothing breaks', () => {
  const env = makeEnv(DEFAULT_SETTINGS, { props: { PUSHER_KEY: 'k', PUSHER_SECRET: 's', PUSHER_CLUSTER: 'eu' } });
  const r = env.post({ action: 'order', token: 'x', lang: 'fr', customer, items: poster });
  assert.equal(r.ok, true);
  assert.equal(env.sent.pusher.length, 0);
});

// ---------------------------------------------------------------- order.updated

test('order.updated after a single status change: { ids, status, by } with the first name', () => {
  const { env, admin, order } = shop();
  const { id } = order();
  env.sent.pusher.length = 0;
  const r = admin('sta.ff.tok', 'update', { id, status: 'Confirmed', socketId: '111.222' });
  assert.equal(r.ok, true);
  assert.equal(env.sent.pusher.length, 1);
  const call = env.sent.pusher[0];
  assert.equal(call.event, 'order.updated');
  assert.deepEqual(call.data, { ids: [id], status: 'Confirmed', by: 'Yasmine' });
  assert.equal(call.body.socket_id, '111.222', 'the sender\'s own page is left out');
  assert.ok(!call.payload.includes('staff@example.com'), 'never the email');
});

test('order.updated after a bulk change (pipeline drag, keys, bulk bar): one event per status', () => {
  const { env, admin, order } = shop();
  const ids = [order().id, order().id, order().id];
  env.sent.pusher.length = 0;
  const r = admin('own.er.tok', 'updateStatuses', { changes: [
    { orderId: ids[0], status: 'Printing' }, { orderId: ids[1], status: 'Printing' }, { orderId: ids[2], status: 'Cancelled' }, { orderId: 'PST-NOPE', status: 'Printing' },
  ] });
  assert.equal(r.ok, true);
  const events = env.sent.pusher.map((c) => c.data);
  assert.equal(env.sent.pusher.every((c) => c.event === 'order.updated'), true);
  assert.deepEqual(events.find((d) => d.status === 'Printing'), { ids: [ids[0], ids[1]], status: 'Printing', by: 'Mohamed' });
  assert.deepEqual(events.find((d) => d.status === 'Cancelled'), { ids: [ids[2]], status: 'Cancelled', by: 'Mohamed' });
  assert.equal(events.length, 2);
  assert.equal(env.sent.pusher[0].body.socket_id, undefined, 'no socketId sent: delivered to every page');
});

test('a status change still saves when Pusher fails; no Name in the Team tab -> "A teammate"', () => {
  const { env, admin, order } = shop({ fails: 'throw' });
  const { id } = order();
  const r = admin('nam.e.less', 'updateStatuses', { changes: [{ orderId: id, status: 'No answer' }] });
  assert.equal(r.ok, true);
  assert.equal(r.results[0].order.status, 'No answer');
  assert.equal(env.sheets.Orders.rows[1][9], 'No answer');
  assert.deepEqual(env.sent.pusher.at(-1).data, { ids: [id], status: 'No answer', by: 'A teammate' });
});

test('advance received and merge tell the other pages too; reads (orders, pusherAuth) send nothing', () => {
  const { env, admin, order } = shop();
  const a = order().id;
  const b = order().id;
  env.sent.pusher.length = 0;
  admin('own.er.tok', 'orders');
  admin('own.er.tok', 'pusherAuth', { socketId: '1.2', channel: 'private-postry-admin' });
  assert.equal(env.sent.pusher.length, 0);
  admin('own.er.tok', 'advanceReceived', { id: a });
  assert.deepEqual(env.sent.pusher.at(-1).data, { ids: [a], status: 'Confirmed', by: 'Mohamed' });
  admin('own.er.tok', 'merge', { id: b, into: a });
  const last = env.sent.pusher.slice(-2).map((c) => c.data);
  assert.deepEqual(last.find((d) => d.status === 'Cancelled').ids, [b]);
  assert.deepEqual(last.find((d) => d.status === 'Confirmed').ids, [a]);
});

test('the public catalog and order answers never carry team, orders or Pusher keys', () => {
  const { env, order } = shop();
  const r = order();
  const text = JSON.stringify(env.get('catalog')) + JSON.stringify(r);
  for (const word of ['PUSHER', PUSHER.PUSHER_KEY, PUSHER.PUSHER_SECRET, 'staff@example.com', 'Yasmine', customer.phone]) {
    assert.ok(!text.includes(word), word);
  }
});
