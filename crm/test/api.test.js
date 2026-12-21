import { test } from 'node:test';
import assert from 'node:assert/strict';
import { start, day, SITE } from './helpers.js';

const lead = (extra = {}) => ({
  type: 'general', name: 'Asha Verma', phone: '+91 98765 43210', email: 'asha@example.com', event_type: 'Hotel booking request',
  city: 'Varanasi', guest_count: '2', event_date: day(10), message: 'Two nights please', source: 'gulabimahal-website',
  source_channel: 'booking-dialog', source_page: '/', metadata: { business: 'Gulabi Mahal', check_in: day(10), check_out: day(12), room: 'ganga', intent: 'booking_request', booking_ref: 'GM-270210-ABCD' },
  ...extra,
});

test('the website can send a booking request and it reaches the team', async () => {
  const t = await start();
  try {
    const r = await t.call('/api/leads', { method: 'POST', body: lead() });
    assert.equal(r.status, 201);
    assert.equal(r.json.reference, 'GM-270210-ABCD');
    assert.equal(r.headers.get('access-control-allow-origin'), SITE);
    assert.equal(t.sent.length, 1, 'team alert email');
    const cookie = await t.login();
    const list = await t.call('/api/staff/enquiries?view=open', { cookie, origin: null });
    assert.equal(list.json.total, 1);
    assert.equal(list.json.enquiries[0].kind, 'booking');
    assert.equal(list.json.enquiries[0].phone_digits, '9876543210');
    // The same reference again gets a fresh one.
    const again = await t.call('/api/leads', { method: 'POST', body: lead() });
    assert.notEqual(again.json.reference, 'GM-270210-ABCD');
  } finally { t.stop(); }
});

test('other websites are refused, bad leads are refused', async () => {
  const t = await start();
  try {
    assert.equal((await t.call('/api/leads', { method: 'POST', body: lead(), origin: 'https://www.gestureindia.in' })).status, 403);
    assert.equal((await t.call('/api/leads', { method: 'POST', body: lead({ name: '' }) })).status, 400);
    assert.equal((await t.call('/api/leads', { method: 'POST', body: lead({ phone: '12', email: '' }) })).status, 400);
    const pre = await t.call('/api/public/stays/bookings', { method: 'OPTIONS' });
    assert.equal(pre.status, 204);
    assert.match(pre.headers.get('access-control-allow-headers'), /Authorization/);
  } finally { t.stop(); }
});

test('availability follows confirmed bookings, blocks and festival prices', async () => {
  const t = await start();
  try {
    const q = `/api/public/stays/availability?property=gulabimahal&check_in=${day(10)}&check_out=${day(12)}&guests=2`;
    let r = await t.call(q);
    assert.equal(r.status, 200);
    assert.equal(r.json.rooms.length, 5);
    assert.deepEqual(r.json.rooms.find(x => x.id === 'ganga'), { id: 'ganga', available: true, nightly_rate: 10000, total: 20000, nights: 2, currency: 'INR' });

    const cookie = await t.login();
    const made = await t.call('/api/leads', { method: 'POST', body: lead() });
    // Confirming needs a room; confirming a free room works; a second booking for the same nights is refused.
    assert.equal((await t.call(`/api/staff/enquiries/${made.json.id}`, { method: 'PATCH', body: { status: 'confirmed' }, cookie, origin: null })).status, 409);
    assert.equal((await t.call(`/api/staff/enquiries/${made.json.id}`, { method: 'PATCH', body: { status: 'confirmed', assigned_room_id: 'ganga' }, cookie, origin: null })).status, 200);
    const other = await t.call('/api/leads', { method: 'POST', body: lead({ metadata: { check_in: day(11), check_out: day(13) } }) });
    assert.equal((await t.call(`/api/staff/enquiries/${other.json.id}`, { method: 'PATCH', body: { status: 'confirmed', assigned_room_id: 'ganga' }, cookie, origin: null })).status, 409);
    r = await t.call(q);
    assert.equal(r.json.rooms.find(x => x.id === 'ganga').available, false);

    await t.call('/api/staff/blocks', { method: 'POST', body: { room_id: 'court', start_date: day(11), end_date: day(11), reason: 'repairs' }, cookie, origin: null });
    await t.call('/api/staff/rate-periods', { method: 'POST', body: { label: 'Dev Deepawali', start_date: day(10), end_date: day(10), percent_extra: 50 }, cookie, origin: null });
    r = await t.call(q);
    assert.equal(r.json.rooms.find(x => x.id === 'court').available, false);
    const banaras = r.json.rooms.find(x => x.id === 'banaras');
    assert.equal(banaras.total, 7500 * 1.5 + 7500);

    // A team member cannot change prices; an administrator can.
    const desk = await t.login('desk', 'another long password');
    assert.equal((await t.call('/api/staff/rooms/banaras', { method: 'PATCH', body: { base_rate: 1 }, cookie: desk, origin: null })).status, 403);
    assert.equal((await t.call('/api/public/stays/availability?check_in=2020-01-01&check_out=2020-01-02')).status, 400);
  } finally { t.stop(); }
});

test('live chat: offered only when switched on and someone is available', async () => {
  const t = await start();
  try {
    const key = 'a'.repeat(64);
    assert.equal((await t.call('/api/public/live-chat/status')).json.available, false);
    assert.equal((await t.call('/api/public/live-chat/start', { method: 'POST', body: { chat_key: key, name: 'Ravi' } })).status, 503);
    const cookie = await t.login();
    await t.call('/api/staff/settings', { method: 'PATCH', body: { live_chat_on: '1' }, cookie, origin: null });
    await t.call('/api/staff/available', { method: 'POST', body: { on: true }, cookie, origin: null });
    assert.equal((await t.call('/api/public/live-chat/status')).json.available, true);

    const s = await t.call('/api/public/live-chat/start', { method: 'POST', body: { chat_key: key, name: 'Ravi', page: '/', text: 'Is the Ganga room free?' } });
    assert.equal(s.status, 201);
    assert.equal(s.json.status, 'waiting');
    const chats = await t.call('/api/staff/chats', { cookie, origin: null });
    const id = chats.json.chats[0].id;
    assert.equal((await t.call(`/api/staff/chats/${id}/take`, { method: 'POST', body: {}, cookie, origin: null })).status, 200);
    await t.call(`/api/staff/chats/${id}/send`, { method: 'POST', body: { text: 'Namaste Ravi, yes it is.' }, cookie, origin: null });
    const p = await t.call('/api/public/live-chat/poll', { method: 'POST', body: { chat_key: key, after: -1 } });
    assert.equal(p.json.status, 'taken');
    assert.equal(p.json.team_name, 'Owner');
    assert.ok(p.json.messages.some(m => m.from === 'team' && m.text === 'Namaste Ravi, yes it is.'));
    const v = await t.call('/api/public/live-chat/send', { method: 'POST', body: { chat_key: key, text: 'Thank you', ref: 'v1', after: 3 } });
    assert.ok(v.json.messages.some(m => m.ref === 'v1'));
    const e = await t.call('/api/public/live-chat/end', { method: 'POST', body: { chat_key: key } });
    assert.equal(e.json.status, 'ended');
    assert.equal((await t.call('/api/public/live-chat/poll', { method: 'POST', body: { chat_key: 'b'.repeat(64) } })).status, 404);
  } finally { t.stop(); }
});

test('visitor count: counted once a day, bots and scripts ignored, other sites refused', async () => {
  const t = await start();
  try {
    const ua = { 'User-Agent': 'Mozilla/5.0 (iPhone) Mobile Safari' };
    const pv = (page, extra = {}) => t.call('/api/public/page-view', { method: 'POST', body: { site: 'gulabimahal', page, referrer_host: 'www.google.com', ...extra }, headers: ua });
    assert.equal((await pv('/')).status, 204);
    await pv('/guides.html');
    await pv('/index.html');
    await t.call('/api/public/page-view', { method: 'POST', body: { page: '/' }, headers: { 'User-Agent': 'Googlebot/2.1' } });
    await t.call('/api/public/page-view', { method: 'POST', body: { page: '/' }, headers: ua, origin: null });
    assert.equal((await t.call('/api/public/page-view', { method: 'POST', body: { page: '/' }, headers: ua, origin: 'https://gestureindia.in' })).status, 403);
    const cookie = await t.login();
    const v = await t.call('/api/staff/visitors', { cookie, origin: null });
    assert.equal(v.json.today.visitors, 1);
    assert.equal(v.json.today.page_views, 3);
    assert.deepEqual(v.json.top_pages.map(p => [p.page, p.views]), [['/', 2], ['/guides', 1]]);
    assert.deepEqual(v.json.sources, [{ source: 'google.com', visitors: 1 }]);
    assert.equal(v.json.active_now, 1);
    assert.equal(v.json.last_30.phone, 1);
  } finally { t.stop(); }
});

test('My booking: reference + phone sign-in, change and cancel requests', async () => {
  const t = await start();
  try {
    assert.equal((await t.call('/api/public/stays/sign-in')).json.open, false);
    const made = await t.call('/api/leads', { method: 'POST', body: lead() });
    const cookie = await t.login();
    await t.call('/api/staff/settings', { method: 'PATCH', body: { guest_sign_in_on: '1' }, cookie, origin: null });
    assert.equal((await t.call('/api/public/stays/sign-in/reference', { method: 'POST', body: { reference: made.json.reference, phone: '9999999999' } })).status, 401);
    const s = await t.call('/api/public/stays/sign-in/reference', { method: 'POST', body: { reference: made.json.reference.toLowerCase(), phone: '098765 43210' } });
    assert.equal(s.status, 200);
    const auth = { Authorization: `Bearer ${s.json.session}` };
    const b = await t.call('/api/public/stays/bookings', { headers: auth });
    assert.equal(b.json.bookings.length, 1);
    assert.equal(b.json.bookings[0].status_label, 'Request received');
    assert.equal(b.json.bookings[0].can_cancel, true);
    const ref = made.json.reference;
    assert.equal((await t.call(`/api/public/stays/bookings/${ref}/change`, { method: 'POST', body: { check_in: day(20), check_out: day(22), note: 'Later please' }, headers: auth })).status, 201);
    assert.equal((await t.call(`/api/public/stays/bookings/${ref}/cancel`, { method: 'POST', body: {}, headers: auth })).status, 201);
    assert.equal((await t.call('/api/public/stays/bookings/GM-000000-AAAA/cancel', { method: 'POST', body: {}, headers: auth })).status, 404);
    const reqs = await t.call('/api/staff/guest-requests', { cookie, origin: null });
    assert.equal(reqs.json.requests.length, 2);
    await t.call('/api/public/stays/sign-out', { method: 'POST', body: {}, headers: auth });
    assert.equal((await t.call('/api/public/stays/bookings', { headers: auth })).status, 401);
  } finally { t.stop(); }
});

test('My booking: emailed code only for an address we hold, and a wrong code is refused', async () => {
  const t = await start();
  try {
    const cookie = await t.login();
    await t.call('/api/staff/settings', { method: 'PATCH', body: { guest_sign_in_on: '1' }, cookie, origin: null });
    await t.call('/api/leads', { method: 'POST', body: lead() });
    const before = t.sent.length;
    const stranger = await t.call('/api/public/stays/sign-in/start', { method: 'POST', body: { contact: 'nobody@example.com', channel: 'email' } });
    assert.equal(stranger.status, 200);
    assert.equal(t.sent.length, before, 'no email to an address with no booking');
    const st = await t.call('/api/public/stays/sign-in/start', { method: 'POST', body: { contact: 'Asha@Example.com', channel: 'email' } });
    assert.equal(st.json.sent_to, 'as**@example.com');
    const code = /code is (\d{6})/.exec(t.sent.at(-1).text)[1];
    const auth = { Authorization: `Bearer ${st.json.token}` };
    assert.equal((await t.call('/api/public/stays/sign-in/verify', { method: 'POST', body: { code: code === '000000' ? '111111' : '000000' }, headers: auth })).status, 401);
    const ok = await t.call('/api/public/stays/sign-in/verify', { method: 'POST', body: { code }, headers: auth });
    assert.ok(ok.json.session);
    const b = await t.call('/api/public/stays/bookings', { headers: { Authorization: `Bearer ${ok.json.session}` } });
    assert.equal(b.json.bookings.length, 1);
    assert.equal((await t.call('/api/public/stays/sign-in/start', { method: 'POST', body: { contact: '9876543210', channel: 'whatsapp' } })).status, 400);
  } finally { t.stop(); }
});

test('team sign-in, roles and writes from other addresses', async () => {
  const t = await start();
  try {
    assert.equal((await t.call('/api/staff/me', { origin: null })).status, 401);
    assert.equal((await t.call('/api/staff/login', { method: 'POST', body: { username: 'owner', password: 'wrong password!' }, origin: null })).status, 401);
    const cookie = await t.login();
    assert.match(cookie, /^gm_staff=/);
    assert.equal((await t.call('/api/staff/me', { cookie, origin: null })).json.me.role, 'admin');
    assert.equal((await t.call('/api/staff/settings', { method: 'PATCH', body: { live_chat_on: '1' }, cookie, origin: 'https://evil.example' })).status, 403);
    const desk = await t.login('desk', 'another long password');
    assert.equal((await t.call('/api/staff/team', { cookie: desk, origin: null })).status, 403);
    assert.equal((await t.call('/api/staff/team', { method: 'POST', body: { username: 'new.person', name: 'New', password: 'short' }, cookie, origin: null })).status, 400);
    assert.equal((await t.call('/api/staff/team', { method: 'POST', body: { username: 'new.person', name: 'New', password: 'long enough pw' }, cookie, origin: null })).status, 201);
    // The last administrator cannot be switched off.
    const me = (await t.call('/api/staff/me', { cookie, origin: null })).json.me;
    assert.equal((await t.call(`/api/staff/team/${me.id}`, { method: 'PATCH', body: { active: false }, cookie, origin: null })).status, 409);
    await t.call('/api/staff/logout', { method: 'POST', body: {}, cookie, origin: null });
    assert.equal((await t.call('/api/staff/me', { cookie, origin: null })).status, 401);
  } finally { t.stop(); }
});

test('visitor places: counted per new visitor from a lookup, address never stored', async () => {
  const seen = [];
  const geo = { ready: true, lookup: ip => { seen.push(ip); return { country: 'India', region: 'Uttar Pradesh', city: 'Varanasi' }; } };
  const t = await start({ geo });
  try {
    const ua = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome' };
    await t.call('/api/public/page-view', { method: 'POST', body: { page: '/' }, headers: ua });
    await t.call('/api/public/page-view', { method: 'POST', body: { page: '/guides' }, headers: ua });
    const cookie = await t.login();
    const v = await t.call('/api/staff/visitors', { cookie, origin: null });
    assert.deepEqual(v.json.countries, [{ country: 'India', visitors: 1 }]);
    assert.deepEqual(v.json.places, [{ city: 'Varanasi', region: 'Uttar Pradesh', country: 'India', visitors: 1 }]);
    assert.equal(v.json.locations_on, true);
    assert.equal(seen.length, 1, 'looked up once, for the new visitor only');
    const dump = JSON.stringify(t.db.prepare("SELECT * FROM visitor_places").all()) + JSON.stringify(t.db.prepare("SELECT * FROM visitor_days").all());
    assert.ok(!dump.includes(seen[0]), 'no address in stored rows');
  } finally { t.stop(); }
});

test('geo: DB-IP style records become a place', async () => {
  const { placeFrom } = await import('../src/geo.js');
  assert.deepEqual(placeFrom({ city: { names: { en: 'Varanasi' } }, subdivisions: [{ names: { en: 'Uttar Pradesh' } }], country: { names: { en: 'India' } } }),
    { country: 'India', region: 'Uttar Pradesh', city: 'Varanasi' });
  assert.equal(placeFrom(null), null);
  assert.equal(placeFrom({}), null);
});

test('a team member can change their own password', async () => {
  const t = await start();
  try {
    const cookie = await t.login();
    assert.equal((await t.call('/api/staff/me/password', { method: 'POST', body: { current: 'wrong one!!', password: 'brand new password' }, cookie, origin: null })).status, 400);
    assert.equal((await t.call('/api/staff/me/password', { method: 'POST', body: { current: 'correct horse battery', password: 'brand new password' }, cookie, origin: null })).status, 200);
    assert.equal(await t.login('owner', 'correct horse battery'), '');
    assert.match(await t.login('owner', 'brand new password'), /^gm_staff=/);
  } finally { t.stop(); }
});
