/* Gulabi Mahal CRM: the team's screens. Plain JavaScript, no build step. Every value from the
   database is put on screen as text (never as HTML). */
'use strict';
const $ = id => document.getElementById(id);
const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat(Infinity)) if (k != null && k !== false) el.append(k instanceof Node ? k : String(k));
  return el;
};
const api = async (path, { method = 'GET', body } = {}) => {
  const r = await fetch('/api/staff' + path, { method, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== '/login') { showSignIn(); throw new Error(j.error || 'Please sign in.'); }
  if (!r.ok) throw new Error(j.error || 'Something went wrong.');
  return j;
};
const rupees = n => n == null ? '-' : '₹' + Number(n).toLocaleString('en-IN');
const nice = d => { if (!d) return '-'; const [y, m, dd] = d.split('-').map(Number); return new Date(y, m - 1, dd).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }); };
const when = s => s ? new Date(/Z|[+-]\d\d:?\d\d$/.test(s) ? s : s.replace(' ', 'T') + 'Z').toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '-';
const today = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const addDays = (s, n) => new Date(Date.parse(s + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const STATUS = { new: 'New', contacted: 'Contacted', confirmed: 'Confirmed', checked_in: 'Checked in', checked_out: 'Checked out', cancelled: 'Cancelled', closed: 'Closed' };
const pill = s => h('span', { class: 'pill ' + s }, STATUS[s] || s);
const msgLine = () => h('p', { class: 'msg', role: 'status' });
const fail = (el, e) => { el.className = 'msg'; el.textContent = e.message; };
const done = (el, t) => { el.className = 'msg ok'; el.textContent = t; };
const field = (label, input) => h('label', {}, label, input);
const formData = f => Object.fromEntries(new FormData(f).entries());

let ME = null, ROOMS = [], timers = [];
const roomName = id => (ROOMS.find(r => r.id === id) || {}).name || (id === 'any' || !id ? 'Any room' : id);
const clearTimers = () => { timers.forEach(clearInterval); timers = []; };

/* ---------- Sign in ---------- */
function showSignIn() { clearTimers(); $('shell').hidden = true; $('signin').hidden = false; }
$('signinForm').addEventListener('submit', async e => {
  e.preventDefault();
  try { const r = await api('/login', { method: 'POST', body: formData(e.target) }); ME = r.me; e.target.reset(); await boot(); }
  catch (err) { $('signinMsg').textContent = err.message; }
});
$('signOut').onclick = async () => { try { await api('/logout', { method: 'POST', body: {} }); } catch (_) {} ME = null; showSignIn(); };

/* ---------- Change my own password ---------- */
$('myPassword').onclick = () => {
  const dlg = h('dialog'), m = msgLine();
  const f = h('form', {},
    h('button', { class: 'btn ghost small close', type: 'button', onclick: () => dlg.close() }, 'Close'),
    h('h2', {}, 'Change your password'),
    field('Current password', h('input', { type: 'password', name: 'current', required: true, autocomplete: 'current-password' })),
    field('New password (10+ characters)', h('input', { type: 'password', name: 'password', required: true, minlength: 10, autocomplete: 'new-password' })),
    h('button', { class: 'btn', type: 'submit' }, 'Change password'), m);
  f.addEventListener('submit', async ev => {
    ev.preventDefault();
    try { await api('/me/password', { method: 'POST', body: formData(f) }); f.reset(); done(m, 'Password changed. Other devices are signed out.'); } catch (err) { fail(m, err); }
  });
  dlg.append(f); document.body.append(dlg); dlg.addEventListener('close', () => dlg.remove()); dlg.showModal();
};

/* ---------- Available for chat (heartbeat every minute while ticked) ---------- */
let beat = null;
const setAvailable = async on => {
  clearInterval(beat); beat = null;
  try { await api('/available', { method: 'POST', body: { on } }); } catch (_) {}
  if (on) beat = setInterval(() => api('/available', { method: 'POST', body: { on: true } }).catch(() => {}), 60e3);
};
$('availableBox').onchange = e => setAvailable(e.target.checked);

/* ---------- Screens ---------- */
const screens = {};
async function route() {
  clearTimers();
  const name = (location.hash.slice(1).split('/')[0]) || 'home';
  const fn = screens[name] || screens.home;
  document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('on', a.getAttribute('href') === '#' + name));
  const view = $('view'); view.replaceChildren(h('p', { class: 'muted' }, 'Loading...'));
  try { await fn(view); } catch (err) { view.replaceChildren(h('p', { class: 'msg' }, err.message)); }
}
window.addEventListener('hashchange', route);

screens.home = async view => {
  const d = await api('/dashboard');
  const tile = (n, t, href) => h('a', { class: 'tile', href }, h('b', {}, n), t);
  const list = (title, rows) => h('div', { class: 'card' }, h('h3', {}, title), rows.length
    ? h('ul', {}, rows.map(r => h('li', {}, h('a', { href: '#enquiries/' + r.id }, r.name), ` · ${r.reference || ''} · ${roomName(r.assigned_room_id)}`)))
    : h('p', { class: 'muted' }, 'None.'));
  view.replaceChildren(
    h('h1', {}, `Namaste, ${ME.name.split(' ')[0]}`),
    h('div', { class: 'tiles' },
      tile(d.new_enquiries, 'new enquiries', '#enquiries'),
      tile(d.open_guest_requests, 'guest change or cancel requests', '#enquiries'),
      tile(d.waiting_chats, 'waiting on live chat', '#chats'),
      tile(d.arrivals_next_7, 'arrivals in the next 7 days', '#calendar'),
      tile(d.in_house, 'guests in house', '#enquiries'),
      tile(d.visitors_today, `website visitors today (${d.browsing_now} browsing now)`, '#visitors')),
    h('div', { class: 'grid2' }, list('Arriving today', d.arrivals_today), list('Leaving today', d.departures_today)),
    h('p', { class: 'muted' }, d.live_chat_offered ? 'Live chat is being offered on the website.' : 'Live chat is not offered on the website right now (switched off, or nobody is available).',
      d.email_set_up ? '' : ' Email is not set up yet, so no alert emails are sent.'));
};

/* Enquiries and bookings */
screens.enquiries = async view => {
  const id = location.hash.split('/')[1];
  if (id) return enquiryDetail(view, id);
  const p = new URLSearchParams(sessionStorage.getItem('gmEnqFilter') || 'view=open');
  const f = h('form', { class: 'row card' },
    field('Show', h('select', { name: 'view' }, [['open', 'Open (new and contacted)'], ['upcoming', 'Upcoming confirmed stays'], ['', 'Everything']].map(([v, t]) => h('option', { value: v, selected: p.get('view') === v }, t)))),
    field('Status', h('select', { name: 'status' }, h('option', { value: '' }, 'Any'), Object.entries(STATUS).map(([v, t]) => h('option', { value: v, selected: p.get('status') === v }, t)))),
    field('Search', h('input', { name: 'q', value: p.get('q') || '', placeholder: 'Name, phone, email or GM- reference' })),
    h('button', { class: 'btn', type: 'submit' }, 'Show'),
    h('button', { class: 'btn ghost', type: 'button', onclick: () => newBooking() }, 'Add a booking'));
  const out = h('div');
  const load = async (page = 1) => {
    const q = new URLSearchParams(formData(f)); q.set('page', page);
    sessionStorage.setItem('gmEnqFilter', q.toString());
    const r = await api('/enquiries?' + q);
    out.replaceChildren(h('div', { class: 'scroll' }, h('table', {},
      h('thead', {}, h('tr', {}, ['Received', 'Guest', 'Stay', 'Room', 'Guests', 'Status', 'From'].map(t => h('th', {}, t)))),
      h('tbody', {}, r.enquiries.map(e => h('tr', { class: 'click', tabindex: 0, onclick: () => { location.hash = 'enquiries/' + e.id; }, onkeydown: ev => { if (ev.key === 'Enter') location.hash = 'enquiries/' + e.id; } },
        h('td', {}, when(e.created_at)), h('td', {}, h('b', {}, e.name), h('br'), e.reference || '', e.open_requests ? h('span', { class: 'badge' }, ` ${e.open_requests} request`) : ''),
        h('td', {}, e.check_in ? `${nice(e.check_in)} to ${nice(e.check_out)}` : '-'), h('td', {}, roomName(e.assigned_room_id || e.room_id)),
        h('td', {}, e.guests || '-'), h('td', {}, pill(e.status)), h('td', {}, e.kind === 'booking' ? 'Booking' : 'Enquiry', h('br'), h('span', { class: 'muted' }, e.source_channel || e.source || '')))))),
      !r.enquiries.length ? h('p', { class: 'muted' }, 'Nothing here.') : ''),
    h('div', { class: 'row' }, h('span', { class: 'muted' }, `${r.total} in all`),
      page > 1 ? h('button', { class: 'btn ghost small', onclick: () => load(page - 1) }, 'Previous') : '',
      page * r.per_page < r.total ? h('button', { class: 'btn ghost small', onclick: () => load(page + 1) }, 'Next') : ''));
  };
  f.addEventListener('submit', e => { e.preventDefault(); load(); });
  view.replaceChildren(h('h1', {}, 'Enquiries & bookings'), f, out);
  await load();
};

function roomSelect(name, value, withAny) {
  return h('select', { name }, withAny ? h('option', { value: '' }, 'Not chosen yet') : '', ROOMS.map(r => h('option', { value: r.id, selected: r.id === value }, r.name)));
}

async function enquiryDetail(view, id) {
  const d = await api('/enquiries/' + id);
  const e = d.enquiry;
  let meta = {}; try { meta = JSON.parse(e.metadata || '{}'); } catch (_) {}
  const m = msgLine();
  const form = h('form', { class: 'card' },
    h('h3', {}, 'Stay'),
    h('div', { class: 'grid2' },
      field('Status', h('select', { name: 'status' }, Object.entries(STATUS).map(([v, t]) => h('option', { value: v, selected: e.status === v }, t)))),
      field('Room confirmed', roomSelect('assigned_room_id', e.assigned_room_id || (e.room_id !== 'any' ? e.room_id : ''), true)),
      field('Check-in', h('input', { type: 'date', name: 'check_in', value: e.check_in || '' })),
      field('Check-out', h('input', { type: 'date', name: 'check_out', value: e.check_out || '' })),
      field('Guests', h('input', { name: 'guests', value: e.guests || '' })),
      field('Agreed nightly rate (₹)', h('input', { name: 'nightly_rate', inputmode: 'numeric', value: e.nightly_rate || '' }))),
    h('div', { class: 'row' }, h('button', { class: 'btn', type: 'submit' }, 'Save'),
      h('button', { class: 'btn ghost', type: 'button', onclick: async () => {
        const v = formData(form); if (!v.assigned_room_id || !v.check_in || !v.check_out) return fail(m, new Error('Choose a room and dates first.'));
        try { const q = await api(`/quote?room=${v.assigned_room_id}&check_in=${v.check_in}&check_out=${v.check_out}`);
          done(m, `${q.nights} nights: ${rupees(q.total)} at current prices${q.taken ? '. This room is NOT free on these dates.' : '.'}`); } catch (err) { fail(m, err); }
      } }, 'Price these dates')),
    m);
  form.addEventListener('submit', async ev => {
    ev.preventDefault();
    try { await api('/enquiries/' + id, { method: 'PATCH', body: formData(form) }); done(m, 'Saved.'); setTimeout(route, 600); } catch (err) { fail(m, err); }
  });
  const wa = e.phone ? 'https://wa.me/' + (e.phone_digits && e.phone_digits.length === 10 ? '91' + e.phone_digits : String(e.phone).replace(/\D/g, '')) : '';
  const contact = h('div', { class: 'card' },
    h('h3', {}, e.name, ' ', pill(e.status)),
    h('p', {}, e.reference ? h('b', {}, e.reference) : '', e.reference ? ' · ' : '', e.kind === 'booking' ? 'Booking request' : 'Enquiry', ` · received ${when(e.created_at)}`),
    h('p', {}, e.phone ? h('a', { href: 'tel:' + e.phone }, e.phone) : '', e.phone ? ' · ' : '', wa ? h('a', { href: wa, target: '_blank', rel: 'noopener' }, 'WhatsApp') : '', e.email ? ' · ' : '', e.email ? h('a', { href: 'mailto:' + e.email }, e.email) : ''),
    h('p', {}, `Asked for: ${roomName(e.room_id)} · ${e.check_in ? nice(e.check_in) + ' to ' + nice(e.check_out) : 'no dates'} · ${e.guests || '?'} guests`),
    e.message ? h('p', {}, h('b', {}, 'Message: '), e.message) : '',
    h('p', { class: 'muted' }, `Came from: ${e.source || '-'}${e.source_channel ? ' / ' + e.source_channel : ''}${e.source_page ? ' on ' + e.source_page : ''}${meta.rate_shown ? ' · rate shown ' + rupees(meta.rate_shown) : ''}${meta.arrival ? ' · arrival ' + meta.arrival : ''}`),
    d.earlier.length ? h('p', {}, 'Earlier with the same phone or email: ', d.earlier.map((x, i) => [i ? ', ' : '', h('a', { href: '#enquiries/' + x.id }, x.reference || '#' + x.id)])) : '');
  const reqs = d.guest_requests.length ? h('div', { class: 'card' }, h('h3', {}, 'Requests from the guest (My booking)'),
    h('ul', {}, d.guest_requests.map(g => h('li', {}, `${when(g.created_at)}: ${g.kind === 'cancel' ? 'Cancel the booking' : `Change dates to ${nice(g.check_in)} - ${nice(g.check_out)}`}${g.note ? ' · "' + g.note + '"' : ''} `,
      g.status === 'open' ? [h('button', { class: 'btn small', onclick: () => api('/guest-requests/' + g.id, { method: 'POST', body: { status: 'done' } }).then(route) }, 'Done'), ' ',
        h('button', { class: 'btn ghost small', onclick: () => api('/guest-requests/' + g.id, { method: 'POST', body: { status: 'declined' } }).then(route) }, 'Declined')] : h('span', { class: 'pill' }, g.status))))) : '';
  const nf = h('form', { class: 'row' }, h('label', {}, 'Add a note', h('textarea', { name: 'text', rows: 2 })), h('button', { class: 'btn', type: 'submit' }, 'Add note'));
  nf.addEventListener('submit', async ev => { ev.preventDefault(); try { await api(`/enquiries/${id}/notes`, { method: 'POST', body: formData(nf) }); route(); } catch (err) { alertLine(nf, err); } });
  const notes = h('div', { class: 'card' }, h('h3', {}, 'Notes and history'), nf,
    h('ul', { class: 'notes' }, d.notes.map(n => h('li', {}, h('span', { class: 'muted' }, `${when(n.created_at)} · ${n.staff_name || 'System'}: `), n.text))));
  view.replaceChildren(h('p', {}, h('a', { href: '#enquiries' }, '← All enquiries')), contact, reqs, form, notes);
}
const alertLine = (el, err) => { const m = el.querySelector('.msg') || el.appendChild(msgLine()); fail(m, err); };

function newBooking() {
  const dlg = h('dialog');
  const m = msgLine();
  const f = h('form', {},
    h('button', { class: 'btn ghost small close', type: 'button', onclick: () => dlg.close() }, 'Close'),
    h('h2', {}, 'Add a booking'),
    h('p', { class: 'muted' }, 'For bookings that came by phone, WhatsApp, walk-in or a booking site.'),
    h('div', { class: 'grid2' },
      field('Guest name', h('input', { name: 'name', required: true })), field('Phone', h('input', { name: 'phone' })), field('Email', h('input', { name: 'email', type: 'email' })),
      field('Came by', h('select', { name: 'source_channel' }, [['whatsapp', 'WhatsApp'], ['phone', 'Phone'], ['walk_in', 'Walk-in'], ['email', 'Email'], ['booking_site', 'Booking site'], ['other', 'Other']].map(([v, t]) => h('option', { value: v }, t)))),
      field('Check-in', h('input', { type: 'date', name: 'check_in' })), field('Check-out', h('input', { type: 'date', name: 'check_out' })),
      field('Room', roomSelect('assigned_room_id', '', true)), field('Guests', h('input', { name: 'guests' })),
      field('Status', h('select', { name: 'status' }, h('option', { value: 'new' }, 'New (not yet confirmed)'), h('option', { value: 'confirmed' }, 'Confirmed'))),
      field('Agreed nightly rate (₹)', h('input', { name: 'nightly_rate', inputmode: 'numeric' }))),
    field('Note', h('textarea', { name: 'message' })),
    h('button', { class: 'btn', type: 'submit' }, 'Save booking'), m);
  f.addEventListener('submit', async ev => {
    ev.preventDefault();
    try { const r = await api('/enquiries', { method: 'POST', body: formData(f) }); dlg.close(); location.hash = 'enquiries/' + r.enquiry.id; } catch (err) { fail(m, err); }
  });
  dlg.append(f); document.body.append(dlg); dlg.addEventListener('close', () => dlg.remove()); dlg.showModal();
}

/* Calendar */
screens.calendar = async view => {
  const from = sessionStorage.getItem('gmCalFrom') || today();
  const d = await api(`/calendar?from=${from}&days=21`);
  const days = Array.from({ length: d.days }, (_, i) => addDays(d.from, i));
  const cell = (room, dayStr) => {
    const b = d.bookings.find(x => x.assigned_room_id === room.id && x.check_in <= dayStr && x.check_out > dayStr);
    if (b) return h('td', { class: 'b' + (dayStr === today() ? ' today' : ''), title: `${b.name} ${b.reference || ''}` }, h('a', { href: '#enquiries/' + b.id }, b.check_in === dayStr || dayStr === d.from ? b.name.split(' ')[0] : '•'));
    const k = d.blocks.find(x => x.room_id === room.id && x.start_date <= dayStr && x.end_date >= dayStr);
    if (k) return h('td', { class: 'k', title: k.reason || 'Blocked' }, '×');
    return h('td', { class: dayStr === today() ? 'today' : '' }, '');
  };
  const move = n => { sessionStorage.setItem('gmCalFrom', addDays(d.from, n)); route(); };
  view.replaceChildren(h('h1', {}, 'Calendar'),
    h('div', { class: 'row' }, h('button', { class: 'btn ghost small', onclick: () => move(-7) }, '← Week'), h('button', { class: 'btn ghost small', onclick: () => { sessionStorage.removeItem('gmCalFrom'); route(); } }, 'Today'), h('button', { class: 'btn ghost small', onclick: () => move(7) }, 'Week →'),
      h('span', { class: 'muted' }, 'Pink: confirmed stay (click to open). Grey ×: blocked. Only confirmed and checked-in stays hold a room.')),
    h('div', { class: 'scroll card' }, h('table', { class: 'cal' },
      h('thead', {}, h('tr', {}, h('th', { class: 'room' }, 'Room'), days.map(x => h('th', {}, x.slice(8), h('br'), new Date(x + 'T00:00:00Z').toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'UTC' }))))),
      h('tbody', {}, d.rooms.filter(r => r.active).map(r => h('tr', {}, h('td', { class: 'room' }, r.name), days.map(x => cell(r, x))))))));
};

/* Rooms and prices */
screens.rooms = async view => {
  const d = await api('/rooms');
  const admin = ME.role === 'admin';
  const m = msgLine();
  const roomRows = d.rooms.map(r => {
    const f = h('form', { class: 'row' },
      h('b', {}, r.name), field('From rate per night (₹)', h('input', { name: 'base_rate', value: r.base_rate, inputmode: 'numeric', disabled: !admin })),
      field('Most guests', h('input', { name: 'max_guests', value: r.max_guests || '', inputmode: 'numeric', placeholder: 'no limit', disabled: !admin })),
      h('label', { class: 'switch' }, h('input', { type: 'checkbox', name: 'active', checked: !!r.active, disabled: !admin }), 'Offered'),
      admin ? h('button', { class: 'btn small', type: 'submit' }, 'Save') : '');
    f.addEventListener('submit', async ev => { ev.preventDefault(); const v = formData(f);
      try { await api('/rooms/' + r.id, { method: 'PATCH', body: { base_rate: v.base_rate, max_guests: v.max_guests, active: !!v.active } }); done(m, `${r.name} saved.`); } catch (err) { fail(m, err); } });
    return h('div', { class: 'card' }, f);
  });
  const pf = h('form', { class: 'card' }, h('h3', {}, 'Festival and season prices'),
    h('p', { class: 'muted' }, 'For nights from the first date to the last date (both included). The higher price wins when periods overlap.'),
    h('div', { class: 'row' }, field('Name', h('input', { name: 'label', placeholder: 'Dev Deepawali' })), field('Room', h('select', { name: 'room_id' }, h('option', { value: '' }, 'Every room'), ROOMS.map(r => h('option', { value: r.id }, r.name)))),
      field('First night', h('input', { type: 'date', name: 'start_date', required: true })), field('Last night', h('input', { type: 'date', name: 'end_date', required: true })),
      field('% extra', h('input', { name: 'percent_extra', inputmode: 'numeric', placeholder: 'e.g. 40' })), field('or rate (₹)', h('input', { name: 'nightly_rate', inputmode: 'numeric' })),
      admin ? h('button', { class: 'btn', type: 'submit' }, 'Add') : ''),
    h('ul', {}, d.rate_periods.map(p => h('li', {}, `${p.label}: ${nice(p.start_date)} to ${nice(p.end_date)}, ${p.room_id ? roomName(p.room_id) : 'every room'}, ${p.nightly_rate ? rupees(p.nightly_rate) : '+' + p.percent_extra + '%'} `,
      admin ? h('button', { class: 'btn ghost small', type: 'button', onclick: () => api('/rate-periods/' + p.id, { method: 'DELETE' }).then(route) }, 'Remove') : ''))));
  pf.addEventListener('submit', async ev => { ev.preventDefault(); try { await api('/rate-periods', { method: 'POST', body: formData(pf) }); route(); } catch (err) { fail(m, err); } });
  const bf = h('form', { class: 'card' }, h('h3', {}, 'Blocked dates'),
    h('p', { class: 'muted' }, 'A blocked room is shown as not available on the website for those nights.'),
    h('div', { class: 'row' }, field('Room', roomSelect('room_id', '', false)), field('First night', h('input', { type: 'date', name: 'start_date', required: true })),
      field('Last night', h('input', { type: 'date', name: 'end_date', required: true })), field('Reason', h('input', { name: 'reason', placeholder: 'repairs, family use...' })), h('button', { class: 'btn', type: 'submit' }, 'Block')),
    h('ul', {}, d.blocks.map(b => h('li', {}, `${roomName(b.room_id)}: ${nice(b.start_date)} to ${nice(b.end_date)}${b.reason ? ' (' + b.reason + ')' : ''} `,
      h('button', { class: 'btn ghost small', type: 'button', onclick: () => api('/blocks/' + b.id, { method: 'DELETE' }).then(route) }, 'Unblock')))));
  bf.addEventListener('submit', async ev => { ev.preventDefault(); try { await api('/blocks', { method: 'POST', body: formData(bf) }); route(); } catch (err) { fail(m, err); } });
  view.replaceChildren(h('h1', {}, 'Rooms & prices'), admin ? '' : h('p', { class: 'muted' }, 'Only an administrator can change prices.'), m, ...roomRows, pf, bf);
};

/* Live chats */
screens.chats = async view => {
  const list = h('div'), pane = h('div');
  let current = null, after = -1;
  const loadList = async () => {
    const d = await api('/chats');
    list.replaceChildren(h('h3', {}, 'Chats'), d.chats.length ? h('ul', {}, d.chats.map(c => h('li', {},
      h('a', { href: '#chats', onclick: ev => { ev.preventDefault(); open(c.id); } }, c.visitor_name || 'Visitor'), ' ', pill(c.status), h('br'),
      h('span', { class: 'muted' }, `${new Date(c.started_at).toLocaleTimeString('en-IN', { timeStyle: 'short' })} · ${c.page}${c.staff_name ? ' · ' + c.staff_name : ''}`)))) : h('p', { class: 'muted' }, 'No chats in the last 7 days.'));
    $('chatBadge').hidden = !d.chats.some(c => c.status === 'waiting');
    $('chatBadge').textContent = d.chats.filter(c => c.status === 'waiting').length;
  };
  const box = h('div', { class: 'msgs', 'aria-live': 'polite' });
  const open = async id => {
    current = id; after = -1; box.replaceChildren();
    const m = msgLine();
    const input = h('textarea', { rows: 2, placeholder: 'Type a reply', oninput: () => api(`/chats/${id}/typing`, { method: 'POST', body: {} }).catch(() => {}) });
    const actions = h('div', { class: 'row' });
    const f = h('form', {}, input, actions, m);
    f.addEventListener('submit', async ev => { ev.preventDefault(); const t = input.value.trim(); if (!t) return;
      try { await api(`/chats/${id}/send`, { method: 'POST', body: { text: t } }); input.value = ''; await poll(); } catch (err) { fail(m, err); } });
    pane.replaceChildren(h('h3', {}, 'Conversation'), box, f);
    const poll = async () => {
      if (current !== id) return;
      const d = await api(`/chats/${id}?after=${after}`);
      for (const x of d.messages) { after = x.seq; box.append(h('div', { class: 'm ' + x.from }, x.from === 'team' ? `${x.name}: ${x.text}` : x.text)); }
      if (d.messages.length) box.scrollTop = box.scrollHeight;
      const mine = d.chat.staff_id === ME.id;
      actions.replaceChildren(
        d.status === 'waiting' ? h('button', { class: 'btn', type: 'button', onclick: async () => { try { await api(`/chats/${id}/take`, { method: 'POST', body: {} }); await poll(); loadList(); } catch (err) { fail(m, err); } } }, 'Take this chat') : '',
        d.status === 'taken' && mine ? h('button', { class: 'btn', type: 'submit' }, 'Send') : '',
        ['waiting', 'taken'].includes(d.status) ? h('button', { class: 'btn ghost', type: 'button', onclick: async () => { await api(`/chats/${id}/end`, { method: 'POST', body: {} }).catch(() => {}); await poll(); loadList(); } }, 'End chat') : h('span', { class: 'muted' }, 'This chat has ended.'),
        d.status === 'taken' && !mine ? h('span', { class: 'muted' }, 'Another team member has this chat.') : '');
      input.disabled = !(d.status === 'taken' && mine);
    };
    await poll();
    timers.push(setInterval(() => poll().catch(() => {}), 3000));
  };
  view.replaceChildren(h('h1', {}, 'Live chats'),
    h('p', { class: 'muted' }, 'Visitors can start a chat only while live chat is switched on (Team & settings) and someone has ticked "Available for chat" with this page open. A chat nobody takes ends as missed after a few minutes.'),
    h('div', { class: 'chatbox' }, h('div', { class: 'card' }, list), h('div', {}, pane)));
  await loadList();
  timers.push(setInterval(() => loadList().catch(() => {}), 8000));
};

/* Website visitors */
screens.visitors = async view => {
  const d = await api('/visitors');
  // Every one of the last 30 days, zero days included.
  const byDay = Object.fromEntries(d.daily.map(x => [x.day, x.visitors]));
  const days30 = Array.from({ length: 30 }, (_, i) => addDays(today(), i - 29)).map(day => ({ day, visitors: byDay[day] || 0 }));
  const max = Math.max(1, ...days30.map(x => x.visitors));
  const t = (n, s) => h('div', { class: 'tile' }, h('b', {}, n), s);
  view.replaceChildren(h('h1', {}, 'Website visitors'),
    h('p', { class: 'muted' }, 'Our own count of the Gulabi Mahal website, with no cookies. A visitor is counted once a day. Nothing here identifies anyone.'),
    h('div', { class: 'tiles' }, t(d.today.visitors, `visitors today (${d.today.page_views} pages)`), t(d.yesterday.visitors, 'yesterday'), t(d.last_7.visitors, 'last 7 days'), t(d.last_30.visitors, 'last 30 days'), t(d.active_now, 'browsing now'),
      t(d.last_30.phone, `on phones (${d.last_30.computer} on computers)`)),
    h('div', { class: 'card' }, h('h3', {}, 'Visitors per day, last 30 days'), h('div', { class: 'bars' }, days30.map(x => h('span', { title: `${nice(x.day)}: ${x.visitors}`, 'data-h': x.visitors }))),
      h('p', { class: 'muted' }, `${nice(days30[0].day)} to ${nice(days30[29].day)}${d.daily.length ? '' : '. No visits counted yet.'}`)),
    h('div', { class: 'grid2' },
      h('div', { class: 'card' }, h('h3', {}, 'Top pages'), h('table', {}, h('tbody', {}, d.top_pages.map(p => h('tr', {}, h('td', {}, p.page), h('td', {}, p.views)))))),
      h('div', { class: 'card' }, h('h3', {}, 'Countries'), d.countries.length ? h('table', {}, h('tbody', {}, d.countries.map(c => h('tr', {}, h('td', {}, c.country), h('td', {}, c.visitors)))))
        : h('p', { class: 'muted' }, d.locations_on ? 'No visitors counted yet.' : 'Locations are starting up (the place file downloads once a month).')),
      h('div', { class: 'card' }, h('h3', {}, 'Cities'), d.places.length ? h('table', {}, h('tbody', {}, d.places.map(c => h('tr', {}, h('td', {}, [c.city, c.region, c.country].filter(Boolean).join(', ')), h('td', {}, c.visitors)))))
        : h('p', { class: 'muted' }, 'No cities yet.'),
        h('p', { class: 'muted' }, 'Places are approximate, worked out from the visitor\'s internet address on our server. The address itself is never kept. IP to City Lite by ', h('a', { href: 'https://db-ip.com', target: '_blank', rel: 'noopener' }, 'DB-IP'), ' (CC BY 4.0).')),
      h('div', { class: 'card' }, h('h3', {}, 'Where visitors came from'), h('table', {}, h('tbody', {}, d.sources.map(s => h('tr', {}, h('td', {}, s.source === 'direct' ? 'Typed the address or a bookmark' : s.source.replace(/^tag:/, 'Campaign tag: ')), h('td', {}, s.visitors))))))));
  // Bar heights are set from script (the page's security policy allows no inline styles).
  view.querySelectorAll('.bars span').forEach(s => { s.style.height = (Number(s.dataset.h) / max * 100) + '%'; });
};

/* Team and settings (administrators) */
screens.admin = async view => {
  if (ME.role !== 'admin') { view.replaceChildren(h('p', {}, 'Only an administrator can open this page.')); return; }
  const [s, t] = await Promise.all([api('/settings'), api('/team')]);
  const m = msgLine();
  const sf = h('form', { class: 'card' }, h('h3', {}, 'Settings'),
    h('label', { class: 'switch' }, h('input', { type: 'checkbox', name: 'live_chat_on', checked: s.settings.live_chat_on === '1' }), 'Offer live chat on the website (when someone is available)'),
    field('A waiting chat nobody takes ends after (minutes)', h('input', { name: 'live_chat_missed_minutes', value: s.settings.live_chat_missed_minutes, inputmode: 'numeric' })),
    h('label', { class: 'switch' }, h('input', { type: 'checkbox', name: 'guest_sign_in_on', checked: s.settings.guest_sign_in_on === '1' }), 'Open "My booking" sign-in for guests'),
    field('Email sign-in codes work for (minutes)', h('input', { name: 'guest_code_minutes', value: s.settings.guest_code_minutes, inputmode: 'numeric' })),
    h('p', { class: 'muted' }, s.email_set_up ? `Email is set up. Alerts go to ${s.alert_emails} address(es) (ALERT_EMAILS).` : 'Email is not set up (SMTP_* settings on the server), so no alerts or sign-in codes are sent.'),
    h('button', { class: 'btn', type: 'submit' }, 'Save settings'), ' ', h('a', { class: 'btn ghost', href: '/api/staff/backup' }, 'Download a backup now'));
  sf.addEventListener('submit', async ev => { ev.preventDefault(); const v = formData(sf);
    try { await api('/settings', { method: 'PATCH', body: { ...v, live_chat_on: v.live_chat_on ? '1' : '0', guest_sign_in_on: v.guest_sign_in_on ? '1' : '0' } }); done(m, 'Settings saved.'); } catch (err) { fail(m, err); } });
  const af = h('form', { class: 'card' }, h('h3', {}, 'Add a team member'),
    h('div', { class: 'row' }, field('Name', h('input', { name: 'name', required: true })), field('Username', h('input', { name: 'username', required: true })), field('Email', h('input', { name: 'email', type: 'email' })),
      field('Role', h('select', { name: 'role' }, h('option', { value: 'team' }, 'Team member'), h('option', { value: 'admin' }, 'Administrator'))), field('First password (10+ characters)', h('input', { name: 'password', type: 'password', required: true, autocomplete: 'new-password' })),
      h('button', { class: 'btn', type: 'submit' }, 'Add')));
  af.addEventListener('submit', async ev => { ev.preventDefault(); try { await api('/team', { method: 'POST', body: formData(af) }); route(); } catch (err) { fail(m, err); } });
  const team = h('div', { class: 'card' }, h('h3', {}, 'Team'), h('table', {}, h('tbody', {}, t.team.map(p => h('tr', {},
    h('td', {}, h('b', {}, p.name), h('br'), h('span', { class: 'muted' }, p.username)), h('td', {}, p.role === 'admin' ? 'Administrator' : 'Team member'), h('td', {}, p.active ? 'Active' : 'Switched off'),
    h('td', {}, p.id === ME.id ? h('span', { class: 'muted' }, 'You') : [
      h('button', { class: 'btn ghost small', onclick: () => api('/team/' + p.id, { method: 'PATCH', body: { active: !p.active } }).then(route).catch(e => fail(m, e)) }, p.active ? 'Switch off' : 'Switch on'), ' ',
      h('button', { class: 'btn ghost small', onclick: () => { const pw = prompt(`New password for ${p.name} (10+ characters)`); if (pw) api('/team/' + p.id, { method: 'PATCH', body: { password: pw } }).then(() => done(m, 'Password changed.')).catch(e => fail(m, e)); } }, 'New password')]))))));
  view.replaceChildren(h('h1', {}, 'Team & settings'), m, sf, af, team);
};

/* ---------- Start ---------- */
async function boot() {
  try { const r = await api('/me'); ME = r.me; $('availableBox').checked = r.available; if (r.available) setAvailable(true); }
  catch (_) { return showSignIn(); }
  ROOMS = (await api('/rooms')).rooms;
  $('signin').hidden = true; $('shell').hidden = false;
  $('meName').textContent = ME.name;
  document.querySelectorAll('[data-admin]').forEach(a => { a.hidden = ME.role !== 'admin'; });
  route();
}
boot();
