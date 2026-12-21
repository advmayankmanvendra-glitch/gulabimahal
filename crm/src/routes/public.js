// Routes the Gulabi Mahal website calls (contract in the website repo's README). Answers are JSON;
// a browser from a website not in ALLOWED_ORIGINS is refused before it gets here.
import crypto from 'node:crypto';
import express from 'express';
import { getSetting } from '../db.js';
import { availability } from '../stays.js';
import { addMessage, chatView, expireChats, MAX_MESSAGES, messageCount, teamAvailable } from '../livechat.js';
import {
  REFERENCE_RE, indiaDay, isDate, isEmail, maskEmail, newReference, newToken, nightsBetween, now, phoneKey,
  rateLimit, sha256, text, timingSafeEqualHex, digits,
} from '../util.js';

const PROPERTY = 'gulabimahal';
const GUEST_SESSION_MS = 2 * 3600e3;
const OPEN_STATUSES = ['new', 'contacted', 'confirmed'];
export const STATUS_LABELS = {
  new: 'Request received', contacted: 'We are in touch', confirmed: 'Confirmed', checked_in: 'Checked in',
  checked_out: 'Stay completed', cancelled: 'Cancelled', closed: 'Closed',
};

const bad = (res, error, status = 400) => res.status(status).json({ error });

export function publicRoutes({ db, mailer, alertEmails, counter, log = console }) {
  const r = express.Router();
  const roomIds = () => db.prepare('SELECT id FROM rooms').all().map(x => x.id);
  const alert = (subject, body) => { if (alertEmails.length) mailer.send({ to: alertEmails.join(','), subject, text: body }); };

  // ---------- Enquiries and booking requests ----------
  r.post('/api/leads', rateLimit({ windowMs: 15 * 60e3, max: 20 }), (req, res) => {
    const b = req.body || {};
    const meta = b.metadata && typeof b.metadata === 'object' ? b.metadata : {};
    const name = text(b.name, 80);
    const phone = text(b.phone, 30);
    const email = text(b.email, 190).toLowerCase();
    if (!name) return bad(res, 'Please tell us your name.');
    if (!phone && !email) return bad(res, 'Please give a phone number or an email address.');
    if (phone && (digits(phone).length < 10 || digits(phone).length > 15)) return bad(res, 'Please check the phone number.');
    if (email && !isEmail(email)) return bad(res, 'Please check the email address.');

    const checkIn = isDate(meta.check_in) ? meta.check_in : isDate(b.event_date) ? b.event_date : null;
    const checkOut = isDate(meta.check_out) ? meta.check_out : null;
    if (checkIn && checkOut) {
      const n = nightsBetween(checkIn, checkOut);
      if (n < 1 || n > 60) return bad(res, 'Please check the dates: check-out must be 1 to 60 nights after check-in.');
    }
    const kind = meta.intent === 'booking_request' || /booking/i.test(String(b.event_type || '')) ? 'booking' : 'enquiry';
    const room = roomIds().includes(meta.room) ? meta.room : 'any';
    let reference = REFERENCE_RE.test(String(meta.booking_ref || '')) ? meta.booking_ref : '';
    if (reference && db.prepare('SELECT 1 FROM enquiries WHERE reference = ?').get(reference)) reference = '';
    if (!reference && checkIn) reference = newReference(checkIn);

    const utm = {};
    for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term']) if (b[k]) utm[k] = text(b[k], 120);
    const keptMeta = {};
    for (const [k, v] of Object.entries(meta).slice(0, 30)) {
      if (/^[a-z_]{1,40}$/.test(k) && ['string', 'number', 'boolean'].includes(typeof v)) keptMeta[k] = typeof v === 'string' ? text(v, 300) : v;
    }
    const info = db.prepare(`INSERT INTO enquiries (kind, reference, name, phone, phone_digits, email, check_in, check_out, guests, room_id,
      message, source, source_channel, source_page, utm, metadata) VALUES (@kind, @reference, @name, @phone, @phone_digits, @email,
      @check_in, @check_out, @guests, @room_id, @message, @source, @source_channel, @source_page, @utm, @metadata)`).run({
      kind, reference: reference || null, name, phone: phone || null, phone_digits: phone ? phoneKey(phone) : null, email: email || null,
      check_in: checkIn, check_out: checkOut && checkIn ? checkOut : null, guests: text(b.guest_count, 10) || null, room_id: room,
      message: text(b.message, 2000) || null, source: text(b.source, 60) || 'website', source_channel: text(b.source_channel, 60) || null,
      source_page: text(b.source_page, 200) || null, utm: Object.keys(utm).length ? JSON.stringify(utm) : null,
      metadata: JSON.stringify(keptMeta),
    });
    alert(`New ${kind === 'booking' ? 'booking request' : 'enquiry'}: ${name}${checkIn ? ` (${checkIn})` : ''}`,
      `${name}\n${phone || ''} ${email || ''}\nDates: ${checkIn || '-'} to ${checkOut || '-'}\nGuests: ${b.guest_count || '-'}\nRoom: ${room}\n\n${text(b.message, 2000)}\n\nOpen the CRM to reply.`);
    res.status(201).json({ ok: true, id: info.lastInsertRowid, reference: reference || undefined });
  });

  // ---------- Availability ----------
  r.get('/api/public/stays/availability', rateLimit({ windowMs: 5 * 60e3, max: 120 }), (req, res) => {
    res.set('Cache-Control', 'no-store');
    const { property = PROPERTY, check_in: a, check_out: z } = req.query;
    if (property !== PROPERTY) return bad(res, 'Unknown property.', 404);
    if (!isDate(a) || !isDate(z)) return bad(res, 'Please give check_in and check_out as YYYY-MM-DD.');
    const n = nightsBetween(a, z);
    if (n < 1 || n > 60) return bad(res, 'Stays are 1 to 60 nights.');
    if (a < indiaDay(now() - 864e5)) return bad(res, 'Check-in is in the past.');
    const guests = parseInt(String(req.query.guests || ''), 10) || 0;
    res.json({ property: PROPERTY, check_in: a, check_out: z, rooms: availability(db, a, z, guests) });
  });

  // ---------- Live chat ----------
  const chatLimit = rateLimit({ windowMs: 5 * 60e3, max: 200 });
  const findChat = key => (/^[a-f0-9]{64}$/.test(String(key || '')) ? db.prepare('SELECT * FROM live_chats WHERE key_hash = ?').get(sha256(key)) : null);
  const touch = chat => db.prepare('UPDATE live_chats SET last_visitor_at = ? WHERE id = ?').run(now(), chat.id);
  const fresh = id => db.prepare('SELECT * FROM live_chats WHERE id = ?').get(id);

  r.get('/api/public/live-chat/status', chatLimit, (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ available: teamAvailable(db) });
  });

  r.post('/api/public/live-chat/start', rateLimit({ windowMs: 15 * 60e3, max: 10 }), (req, res) => {
    const b = req.body || {};
    if (!/^[a-f0-9]{64}$/.test(String(b.chat_key || ''))) return bad(res, 'Live chat could not start.');
    expireChats(db);
    const open = findChat(b.chat_key);
    if (open && ['waiting', 'taken'].includes(open.status)) { touch(open); return res.json(chatView(db, open)); }
    if (!teamAvailable(db)) return bad(res, 'Nobody from the team is free to chat just now.', 503);
    const t = now();
    const id = db.transaction(() => {
      const info = db.prepare(`INSERT INTO live_chats (key_hash, visitor_name, page, started_at, last_visitor_at) VALUES (?, ?, ?, ?, ?)`)
        .run(sha256(b.chat_key), text(b.name, 40) || null, /^\/[\w\-./]{0,200}$/.test(String(b.page || '')) ? b.page : '/', t, t);
      const first = text(b.text, 1000);
      if (first) addMessage(db, info.lastInsertRowid, 'visitor', first);
      addMessage(db, info.lastInsertRowid, 'system', 'Waiting for a team member to join...');
      return info.lastInsertRowid;
    })();
    alert('Someone is waiting on live chat', `${text(b.name, 40) || 'A visitor'} started a chat on ${b.page || '/'}. Open Live chats in the CRM.`);
    res.status(201).json(chatView(db, fresh(id)));
  });

  r.post('/api/public/live-chat/poll', chatLimit, (req, res) => {
    expireChats(db);
    const chat = findChat(req.body?.chat_key);
    if (!chat) return res.status(404).json({ error: 'This chat has ended.' });
    if (['waiting', 'taken'].includes(chat.status)) touch(chat);
    res.json(chatView(db, chat, Number(req.body?.after)));
  });

  r.post('/api/public/live-chat/send', rateLimit({ windowMs: 5 * 60e3, max: 60 }), (req, res) => {
    const chat = findChat(req.body?.chat_key);
    if (!chat) return res.status(404).json({ error: 'This chat has ended.' });
    if (!['waiting', 'taken'].includes(chat.status)) return res.status(409).json({ error: 'This chat has ended.' });
    const msg = text(req.body?.text, 1000);
    if (!msg) return bad(res, 'Please type a message.');
    if (messageCount(db, chat.id) >= MAX_MESSAGES) return res.status(409).json({ error: 'This chat is full. Please message us on WhatsApp.' });
    const ref = /^[a-z0-9]{1,20}$/i.test(String(req.body?.ref || '')) ? req.body.ref : null;
    addMessage(db, chat.id, 'visitor', msg, { ref });
    touch(chat);
    res.json(chatView(db, fresh(chat.id), Number(req.body?.after)));
  });

  r.post('/api/public/live-chat/end', chatLimit, (req, res) => {
    const chat = findChat(req.body?.chat_key);
    if (!chat) return res.status(404).json({ error: 'This chat has ended.' });
    if (['waiting', 'taken'].includes(chat.status)) {
      db.prepare("UPDATE live_chats SET status = 'ended', ended_at = ? WHERE id = ?").run(now(), chat.id);
      addMessage(db, chat.id, 'system', 'The visitor ended the chat.');
    }
    res.json(chatView(db, fresh(chat.id), Number(req.body?.after)));
  });

  // ---------- Visitor count ----------
  const countable = req => req.headers.origin && !counter.isBot(req.headers['user-agent'] || '');
  r.post('/api/public/page-view', rateLimit({ windowMs: 5 * 60e3, max: 600 }), (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (countable(req) && req.body?.page) {
      try {
        counter.record({ ip: req.ip, userAgent: req.headers['user-agent'], body: req.body });
        counter.markActive({ ip: req.ip, userAgent: req.headers['user-agent'] });
      } catch (err) { log.error('[visitors] Could not count a page view:', err?.message || err); }
    }
    res.status(204).end();
  });
  r.post('/api/public/still-here', rateLimit({ windowMs: 5 * 60e3, max: 150 }), (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (countable(req)) {
      try { counter.markActive({ ip: req.ip, userAgent: req.headers['user-agent'] }); } catch (err) { log.error('[visitors]', err?.message || err); }
    }
    res.status(204).end();
  });

  // ---------- My booking (guest sign-in, no password) ----------
  const signInOpen = () => getSetting(db, 'guest_sign_in_on') === '1';
  const closed = res => bad(res, 'Online sign-in is not open yet. Please message us on WhatsApp.', 503);
  const bearer = req => { const m = /^Bearer ([\w-]{20,100})$/.exec(req.headers.authorization || ''); return m ? m[1] : ''; };
  const newSession = (kind, contact) => {
    const token = newToken();
    db.prepare('INSERT INTO guest_sessions (token_hash, contact_kind, contact, expires_at) VALUES (?, ?, ?, ?)').run(sha256(token), kind, contact, now() + GUEST_SESSION_MS);
    db.prepare('DELETE FROM guest_sessions WHERE expires_at < ?').run(now());
    return token;
  };
  const guestSession = (req, res, next) => {
    if (!signInOpen()) return closed(res);
    const s = db.prepare('SELECT * FROM guest_sessions WHERE token_hash = ?').get(sha256(bearer(req)));
    if (!s || s.expires_at < now()) return res.status(401).json({ error: 'Please sign in again.' });
    req.guest = s;
    next();
  };
  const guestBookings = g => {
    if (g.contact_kind === 'reference') return db.prepare('SELECT * FROM enquiries WHERE reference = ?').all(g.contact);
    if (g.contact_kind === 'email') return db.prepare('SELECT * FROM enquiries WHERE email = ? AND check_in IS NOT NULL ORDER BY check_in DESC LIMIT 50').all(g.contact);
    return [];
  };
  const today = () => indiaDay();
  const canAct = e => OPEN_STATUSES.includes(e.status) && !!e.check_in && e.check_in >= today();
  const roomName = id => db.prepare('SELECT name FROM rooms WHERE id = ?').get(id)?.name;

  r.get('/api/public/stays/sign-in', (req, res) => { res.set('Cache-Control', 'no-store'); res.json({ open: signInOpen() }); });

  const signInLimit = rateLimit({ windowMs: 15 * 60e3, max: 10 });
  r.post('/api/public/stays/sign-in/start', signInLimit, async (req, res) => {
    if (!signInOpen()) return closed(res);
    const contact = text(req.body?.contact, 190).toLowerCase();
    if (req.body?.channel !== 'email' || !isEmail(contact)) {
      return bad(res, 'Codes by WhatsApp are not available yet. Please use your email address, or your booking reference and phone number.');
    }
    if (!mailer.configured) return bad(res, 'Email codes are not set up yet. Please use your booking reference and phone number.', 503);
    const token = newToken();
    const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
    const minutes = Number(getSetting(db, 'guest_code_minutes')) || 10;
    db.prepare('INSERT INTO guest_codes (token_hash, contact, code_hash, expires_at) VALUES (?, ?, ?, ?)').run(sha256(token), contact, sha256(`${token}:${code}`), now() + minutes * 60e3);
    db.prepare('DELETE FROM guest_codes WHERE expires_at < ?').run(now());
    // The code is sent only when we hold a booking for this address, but the answer is the same either way.
    if (db.prepare('SELECT 1 FROM enquiries WHERE email = ? AND check_in IS NOT NULL LIMIT 1').get(contact)) {
      mailer.send({ to: contact, subject: 'Your Gulabi Mahal sign-in code', text: `Your one-time code is ${code}. It works once, for ${minutes} minutes.\n\nIf you did not ask for it, you can ignore this email.\n\nGulabi Mahal Heritage Stay, Assi Ghat, Varanasi` });
    }
    res.json({ token, sent_to: maskEmail(contact) });
  });

  r.post('/api/public/stays/sign-in/verify', signInLimit, (req, res) => {
    if (!signInOpen()) return closed(res);
    const token = bearer(req);
    const row = token && db.prepare('SELECT * FROM guest_codes WHERE token_hash = ?').get(sha256(token));
    const wrong = () => bad(res, 'That code did not work. Check it and try again.', 401);
    if (!row || row.expires_at < now() || row.attempts >= 5) return wrong();
    db.prepare('UPDATE guest_codes SET attempts = attempts + 1 WHERE token_hash = ?').run(row.token_hash);
    const code = digits(req.body?.code).slice(0, 6);
    if (!timingSafeEqualHex(sha256(`${token}:${code}`), row.code_hash)) return wrong();
    db.prepare('DELETE FROM guest_codes WHERE token_hash = ?').run(row.token_hash);
    res.json({ session: newSession('email', row.contact) });
  });

  r.post('/api/public/stays/sign-in/reference', signInLimit, (req, res) => {
    if (!signInOpen()) return closed(res);
    const ref = text(req.body?.reference, 20).toUpperCase();
    const phone = phoneKey(req.body?.phone);
    const e = REFERENCE_RE.test(ref) && phone.length >= 10 ? db.prepare('SELECT reference, phone_digits FROM enquiries WHERE reference = ?').get(ref) : null;
    if (!e || e.phone_digits !== phone) return bad(res, 'We could not find a booking with those details.', 401);
    res.json({ session: newSession('reference', e.reference) });
  });

  r.get('/api/public/stays/bookings', guestSession, (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({
      bookings: guestBookings(req.guest).map(e => ({
        reference: e.reference, status: e.status, status_label: STATUS_LABELS[e.status], check_in: e.check_in, check_out: e.check_out,
        guests: e.guests, room: e.assigned_room_id || e.room_id, room_name: roomName(e.assigned_room_id || e.room_id),
        can_change: canAct(e), can_cancel: canAct(e),
      })),
    });
  });

  const guestRequest = kind => (req, res) => {
    const e = guestBookings(req.guest).find(x => x.reference === req.params.ref);
    if (!e) return bad(res, 'We could not find that booking.', 404);
    if (!canAct(e)) return bad(res, 'This booking can no longer be changed online. Please message us on WhatsApp.', 409);
    let a = null, z = null;
    if (kind === 'change') {
      a = req.body?.check_in; z = req.body?.check_out;
      if (!isDate(a) || !isDate(z) || nightsBetween(a, z) < 1 || nightsBetween(a, z) > 60 || a < today()) return bad(res, 'Please check the new dates.');
    }
    if (db.prepare("SELECT COUNT(*) n FROM guest_requests WHERE enquiry_id = ? AND status = 'open'").get(e.id).n >= 5) {
      return bad(res, 'We already have your requests. Our team will be in touch.', 429);
    }
    const note = text(req.body?.note, 500);
    db.prepare('INSERT INTO guest_requests (enquiry_id, kind, check_in, check_out, note) VALUES (?, ?, ?, ?, ?)').run(e.id, kind, a, z, note || null);
    db.prepare("UPDATE enquiries SET updated_at = datetime('now') WHERE id = ?").run(e.id);
    alert(`Guest ${kind === 'cancel' ? 'asks to cancel' : 'asks for a change'}: ${e.reference}`,
      `${e.name} (${e.reference})\n${kind === 'change' ? `New dates: ${a} to ${z}\n` : ''}${note}\n\nConfirm it with the guest, then update the booking in the CRM.`);
    res.status(201).json({ ok: true });
  };
  r.post('/api/public/stays/bookings/:ref/change', guestSession, rateLimit({ windowMs: 15 * 60e3, max: 10 }), guestRequest('change'));
  r.post('/api/public/stays/bookings/:ref/cancel', guestSession, rateLimit({ windowMs: 15 * 60e3, max: 10 }), guestRequest('cancel'));

  r.post('/api/public/stays/sign-out', (req, res) => {
    const t = bearer(req);
    if (t) db.prepare('DELETE FROM guest_sessions WHERE token_hash = ?').run(sha256(t));
    res.json({ ok: true });
  });

  return r;
}
