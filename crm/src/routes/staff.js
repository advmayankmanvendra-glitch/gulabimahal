// Team routes behind sign-in. Used by the CRM screens served from the same address (public/).
import express from 'express';
import bcrypt from 'bcryptjs';
import { audit, DEFAULT_SETTINGS } from '../db.js';
import { clearSessionCookie, createStaff, hashPassword, passwordProblem, requireAdmin, requireStaff, setSessionCookie, signIn, signOut } from '../auth.js';
import { roomTaken, nightlyRates } from '../stays.js';
import { addMessage, chatView, expireChats, teamAvailable } from '../livechat.js';
import { visitorSummary } from '../visitors.js';
import { backupNow } from '../backup.js';
import { STATUS_LABELS } from './public.js';
import { addDays, digits, indiaDay, isDate, isEmail, newReference, nightsBetween, now, phoneKey, rateLimit, sha256, text } from '../util.js';

const STATUSES = Object.keys(STATUS_LABELS);
const bad = (res, error, status = 400) => res.status(status).json({ error });
const PAGE = 20;

export function staffRoutes({ db, config, counter, geo }) {
  const r = express.Router();
  const secure = config.production;
  const auth = requireStaff(db);
  const allowedOrigin = new URL(config.publicUrl).origin;

  // Writes must come from the CRM's own page (the cookie is SameSite=Strict as well).
  r.use('/api/staff', (req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD') return next();
    const origin = req.headers.origin;
    if (origin && origin !== allowedOrigin) return bad(res, 'Not allowed from this address.', 403);
    next();
  });

  r.post('/api/staff/login', rateLimit({ windowMs: 15 * 60e3, max: 10 }), (req, res) => {
    const s = signIn(db, req.body?.username, req.body?.password);
    if (!s) return bad(res, 'Wrong username or password.', 401);
    setSessionCookie(res, s.token, secure);
    audit(db, s.user.id, 'sign_in');
    res.json({ me: { id: s.user.id, name: s.user.name, username: s.user.username, role: s.user.role } });
  });
  r.post('/api/staff/logout', auth, (req, res) => {
    db.prepare('UPDATE staff SET available_until = NULL WHERE id = ?').run(req.staff.id);
    signOut(db, req.staffToken); clearSessionCookie(res, secure); res.json({ ok: true });
  });
  r.get('/api/staff/me', auth, (req, res) => {
    const a = db.prepare('SELECT available_until FROM staff WHERE id = ?').get(req.staff.id);
    res.json({ me: req.staff, available: !!(a.available_until && a.available_until > now()) });
  });
  r.post('/api/staff/me/password', auth, (req, res) => {
    const row = db.prepare('SELECT password_hash FROM staff WHERE id = ?').get(req.staff.id);
    if (!bcrypt.compareSync(String(req.body?.current || ''), row.password_hash)) return bad(res, 'Your current password is not right.');
    const p = passwordProblem(req.body?.password); if (p) return bad(res, p);
    db.prepare('UPDATE staff SET password_hash = ? WHERE id = ?').run(hashPassword(req.body.password), req.staff.id);
    db.prepare('DELETE FROM staff_sessions WHERE staff_id = ? AND token_hash <> ?').run(req.staff.id, sha256(req.staffToken));
    audit(db, req.staff.id, 'password_changed');
    res.json({ ok: true });
  });

  // ---------- Home ----------
  r.get('/api/staff/dashboard', auth, (req, res) => {
    expireChats(db);
    const today = indiaDay(), week = addDays(today, 7);
    res.json({
      new_enquiries: db.prepare("SELECT COUNT(*) n FROM enquiries WHERE status = 'new'").get().n,
      open_guest_requests: db.prepare("SELECT COUNT(*) n FROM guest_requests WHERE status = 'open'").get().n,
      waiting_chats: db.prepare("SELECT COUNT(*) n FROM live_chats WHERE status = 'waiting'").get().n,
      arrivals_today: db.prepare("SELECT id, reference, name, assigned_room_id, check_out FROM enquiries WHERE status = 'confirmed' AND check_in = ? ORDER BY name").all(today),
      departures_today: db.prepare("SELECT id, reference, name, assigned_room_id FROM enquiries WHERE status IN ('confirmed','checked_in') AND check_out = ? ORDER BY name").all(today),
      arrivals_next_7: db.prepare("SELECT COUNT(*) n FROM enquiries WHERE status = 'confirmed' AND check_in > ? AND check_in <= ?").get(today, week).n,
      in_house: db.prepare("SELECT COUNT(*) n FROM enquiries WHERE status = 'checked_in'").get().n,
      visitors_today: db.prepare('SELECT visitors FROM visitor_days WHERE day = ?').get(today)?.visitors || 0,
      browsing_now: counter.activeNow(),
      live_chat_offered: teamAvailable(db),
      email_set_up: !!config.smtp,
    });
  });

  // ---------- Enquiries and bookings ----------
  const enquiryRow = id => db.prepare('SELECT * FROM enquiries WHERE id = ?').get(id);
  r.get('/api/staff/enquiries', auth, (req, res) => {
    const where = [], args = [];
    const { status, kind, q, view } = req.query;
    if (STATUSES.includes(status)) { where.push('status = ?'); args.push(status); }
    if (view === 'open') where.push("status IN ('new','contacted')");
    if (view === 'upcoming') { where.push("status = 'confirmed' AND check_in >= ?"); args.push(indiaDay()); }
    if (kind === 'booking' || kind === 'enquiry') { where.push('kind = ?'); args.push(kind); }
    if (q) {
      const s = `%${text(q, 60).replace(/[%_]/g, '')}%`;
      where.push('(name LIKE ? OR email LIKE ? OR reference LIKE ? OR phone_digits LIKE ?)');
      args.push(s, s, s, `%${digits(q) || '~'}%`);
    }
    const sql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const order = view === 'upcoming' ? 'check_in ASC' : 'created_at DESC, id DESC';
    const total = db.prepare(`SELECT COUNT(*) n FROM enquiries ${sql}`).get(...args).n;
    const rows = db.prepare(`SELECT e.*, (SELECT COUNT(*) FROM guest_requests g WHERE g.enquiry_id = e.id AND g.status = 'open') open_requests
      FROM enquiries e ${sql} ORDER BY ${order} LIMIT ? OFFSET ?`).all(...args, PAGE, (page - 1) * PAGE);
    res.json({ total, page, per_page: PAGE, enquiries: rows });
  });

  r.get('/api/staff/enquiries/:id', auth, (req, res) => {
    const e = enquiryRow(req.params.id);
    if (!e) return bad(res, 'Not found.', 404);
    res.json({
      enquiry: e,
      notes: db.prepare('SELECT n.*, s.name staff_name FROM enquiry_notes n LEFT JOIN staff s ON s.id = n.staff_id WHERE enquiry_id = ? ORDER BY n.id DESC').all(e.id),
      guest_requests: db.prepare('SELECT * FROM guest_requests WHERE enquiry_id = ? ORDER BY id DESC').all(e.id),
      earlier: e.phone_digits || e.email ? db.prepare('SELECT id, reference, status, check_in, created_at FROM enquiries WHERE id <> ? AND ((phone_digits = ? AND phone_digits IS NOT NULL) OR (email = ? AND email IS NOT NULL)) ORDER BY id DESC LIMIT 10').all(e.id, e.phone_digits, e.email) : [],
    });
  });

  const stayProblem = (fields, ignoreId = 0) => {
    const { check_in: a, check_out: z, assigned_room_id: room, status } = fields;
    if ((a || z) && (!isDate(a) || !isDate(z) || nightsBetween(a, z) < 1 || nightsBetween(a, z) > 90)) return 'Check-out must be 1 to 90 nights after check-in.';
    if (['confirmed', 'checked_in'].includes(status)) {
      if (!a || !z || !room) return 'To confirm, set the dates and the room.';
      if (!db.prepare('SELECT 1 FROM rooms WHERE id = ?').get(room)) return 'Unknown room.';
      const t = roomTaken(db, room, a, z, { ignoreEnquiryId: ignoreId });
      if (t.taken) return t.why === 'booked' ? 'That room is already booked for some of these nights.' : 'That room is blocked for some of these nights.';
    }
    return '';
  };

  r.post('/api/staff/enquiries', auth, (req, res) => {
    const b = req.body || {};
    const name = text(b.name, 80);
    if (!name) return bad(res, 'A name is needed.');
    if (b.email && !isEmail(b.email)) return bad(res, 'Please check the email address.');
    const fields = {
      kind: 'booking', status: STATUSES.includes(b.status) ? b.status : 'new', name, phone: text(b.phone, 30) || null,
      phone_digits: b.phone ? phoneKey(b.phone) : null, email: b.email ? text(b.email, 190).toLowerCase() : null,
      check_in: isDate(b.check_in) ? b.check_in : null, check_out: isDate(b.check_out) ? b.check_out : null, guests: text(b.guests, 10) || null,
      room_id: text(b.assigned_room_id, 20) || 'any', assigned_room_id: text(b.assigned_room_id, 20) || null,
      nightly_rate: parseInt(b.nightly_rate, 10) || null, message: text(b.message, 2000) || null,
      source: 'added-by-team', source_channel: ['whatsapp', 'phone', 'walk_in', 'email', 'booking_site', 'other'].includes(b.source_channel) ? b.source_channel : 'other',
      added_by: req.staff.id,
    };
    const p = stayProblem(fields); if (p) return bad(res, p, 409);
    fields.reference = fields.check_in ? newReference(fields.check_in) : null;
    const cols = Object.keys(fields);
    const info = db.prepare(`INSERT INTO enquiries (${cols.join(',')}) VALUES (${cols.map(c => '@' + c).join(',')})`).run(fields);
    audit(db, req.staff.id, 'enquiry_added', info.lastInsertRowid);
    res.status(201).json({ enquiry: enquiryRow(info.lastInsertRowid) });
  });

  r.patch('/api/staff/enquiries/:id', auth, (req, res) => {
    const e = enquiryRow(req.params.id);
    if (!e) return bad(res, 'Not found.', 404);
    const b = req.body || {};
    const next = { ...e };
    if (b.status !== undefined) { if (!STATUSES.includes(b.status)) return bad(res, 'Unknown status.'); next.status = b.status; }
    for (const k of ['check_in', 'check_out']) if (b[k] !== undefined) next[k] = b[k] || null;
    if (b.assigned_room_id !== undefined) next.assigned_room_id = b.assigned_room_id || null;
    if (b.nightly_rate !== undefined) next.nightly_rate = parseInt(b.nightly_rate, 10) || null;
    if (b.guests !== undefined) next.guests = text(b.guests, 10) || null;
    if (b.name !== undefined) { next.name = text(b.name, 80); if (!next.name) return bad(res, 'A name is needed.'); }
    if (b.phone !== undefined) { next.phone = text(b.phone, 30) || null; next.phone_digits = next.phone ? phoneKey(next.phone) : null; }
    if (b.email !== undefined) { if (b.email && !isEmail(b.email)) return bad(res, 'Please check the email address.'); next.email = b.email ? text(b.email, 190).toLowerCase() : null; }
    const p = stayProblem(next, e.id); if (p) return bad(res, p, 409);
    if (!next.reference && next.check_in) next.reference = newReference(next.check_in);
    if (next.status === 'confirmed' && e.kind === 'enquiry') next.kind = 'booking';
    db.transaction(() => {
      db.prepare(`UPDATE enquiries SET kind=@kind, status=@status, check_in=@check_in, check_out=@check_out, assigned_room_id=@assigned_room_id,
        nightly_rate=@nightly_rate, guests=@guests, name=@name, phone=@phone, phone_digits=@phone_digits, email=@email, reference=@reference,
        updated_at=datetime('now') WHERE id=@id`).run(next);
      if (next.status !== e.status) {
        db.prepare("INSERT INTO enquiry_notes (enquiry_id, staff_id, kind, text) VALUES (?, ?, 'status', ?)").run(e.id, req.staff.id, `${STATUS_LABELS[e.status]} -> ${STATUS_LABELS[next.status]}`);
      }
    })();
    audit(db, req.staff.id, 'enquiry_updated', e.id);
    res.json({ enquiry: enquiryRow(e.id) });
  });

  r.post('/api/staff/enquiries/:id/notes', auth, (req, res) => {
    const e = enquiryRow(req.params.id);
    if (!e) return bad(res, 'Not found.', 404);
    const t = text(req.body?.text, 2000);
    if (!t) return bad(res, 'Please write the note.');
    db.prepare('INSERT INTO enquiry_notes (enquiry_id, staff_id, text) VALUES (?, ?, ?)').run(e.id, req.staff.id, t);
    res.status(201).json({ ok: true });
  });

  r.post('/api/staff/guest-requests/:id', auth, (req, res) => {
    if (!['done', 'declined'].includes(req.body?.status)) return bad(res, 'Choose done or declined.');
    const info = db.prepare("UPDATE guest_requests SET status = ? WHERE id = ? AND status = 'open'").run(req.body.status, req.params.id);
    if (!info.changes) return bad(res, 'Not found or already handled.', 404);
    audit(db, req.staff.id, 'guest_request_' + req.body.status, req.params.id);
    res.json({ ok: true });
  });

  r.get('/api/staff/guest-requests', auth, (req, res) => {
    res.json({ requests: db.prepare(`SELECT g.*, e.reference, e.name, e.check_in cur_check_in, e.check_out cur_check_out FROM guest_requests g
      JOIN enquiries e ON e.id = g.enquiry_id WHERE g.status = 'open' ORDER BY g.id`).all() });
  });

  // ---------- Calendar ----------
  r.get('/api/staff/calendar', auth, (req, res) => {
    const from = isDate(req.query.from) ? req.query.from : indiaDay();
    const days = Math.min(62, Math.max(7, parseInt(req.query.days, 10) || 14));
    const to = addDays(from, days);
    res.json({
      from, days,
      rooms: db.prepare('SELECT id, name, active FROM rooms ORDER BY sort, id').all(),
      bookings: db.prepare(`SELECT id, reference, name, status, assigned_room_id, check_in, check_out FROM enquiries
        WHERE status IN ('confirmed','checked_in','checked_out') AND assigned_room_id IS NOT NULL AND check_in < ? AND check_out > ?`).all(to, from),
      blocks: db.prepare('SELECT * FROM room_blocks WHERE start_date < ? AND end_date >= ?').all(to, from),
    });
  });

  // ---------- Rooms, prices, blocked dates ----------
  r.get('/api/staff/rooms', auth, (req, res) => {
    res.json({
      rooms: db.prepare('SELECT * FROM rooms ORDER BY sort, id').all(),
      rate_periods: db.prepare('SELECT * FROM rate_periods WHERE end_date >= ? ORDER BY start_date').all(indiaDay()),
      blocks: db.prepare('SELECT * FROM room_blocks WHERE end_date >= ? ORDER BY start_date').all(indiaDay()),
    });
  });
  r.patch('/api/staff/rooms/:id', auth, requireAdmin, (req, res) => {
    const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(req.params.id);
    if (!room) return bad(res, 'Not found.', 404);
    const b = req.body || {};
    const next = {
      ...room,
      name: b.name !== undefined ? text(b.name, 80) || room.name : room.name,
      base_rate: b.base_rate !== undefined ? parseInt(b.base_rate, 10) : room.base_rate,
      max_guests: b.max_guests !== undefined ? parseInt(b.max_guests, 10) || null : room.max_guests,
      active: b.active !== undefined ? (b.active ? 1 : 0) : room.active,
    };
    if (!(next.base_rate >= 100 && next.base_rate <= 1e6)) return bad(res, 'Please give a nightly rate in rupees.');
    db.prepare('UPDATE rooms SET name=@name, base_rate=@base_rate, max_guests=@max_guests, active=@active WHERE id=@id').run(next);
    audit(db, req.staff.id, 'room_updated', `${room.id}: ${room.base_rate} -> ${next.base_rate}`);
    res.json({ room: next });
  });
  r.post('/api/staff/rate-periods', auth, requireAdmin, (req, res) => {
    const b = req.body || {};
    if (!isDate(b.start_date) || !isDate(b.end_date) || b.end_date < b.start_date) return bad(res, 'Please check the dates.');
    const rate = parseInt(b.nightly_rate, 10) || null, pct = parseInt(b.percent_extra, 10) || null;
    if (!rate === !pct) return bad(res, 'Give either a nightly rate or a percentage extra.');
    const room = b.room_id ? db.prepare('SELECT id FROM rooms WHERE id = ?').get(b.room_id)?.id : null;
    if (b.room_id && !room) return bad(res, 'Unknown room.');
    const info = db.prepare('INSERT INTO rate_periods (room_id, label, start_date, end_date, nightly_rate, percent_extra) VALUES (?, ?, ?, ?, ?, ?)')
      .run(room, text(b.label, 80) || 'Festival dates', b.start_date, b.end_date, rate, pct);
    audit(db, req.staff.id, 'rate_period_added', info.lastInsertRowid);
    res.status(201).json({ id: info.lastInsertRowid });
  });
  r.delete('/api/staff/rate-periods/:id', auth, requireAdmin, (req, res) => {
    db.prepare('DELETE FROM rate_periods WHERE id = ?').run(req.params.id);
    audit(db, req.staff.id, 'rate_period_removed', req.params.id);
    res.json({ ok: true });
  });
  r.post('/api/staff/blocks', auth, (req, res) => {
    const b = req.body || {};
    if (!db.prepare('SELECT 1 FROM rooms WHERE id = ?').get(b.room_id)) return bad(res, 'Unknown room.');
    if (!isDate(b.start_date) || !isDate(b.end_date) || b.end_date < b.start_date) return bad(res, 'Please check the dates (last night included).');
    const t = roomTaken(db, b.room_id, b.start_date, addDays(b.end_date, 1));
    if (t.taken && t.why === 'booked') return bad(res, 'A confirmed booking holds this room on some of these nights.', 409);
    const info = db.prepare('INSERT INTO room_blocks (room_id, start_date, end_date, reason) VALUES (?, ?, ?, ?)').run(b.room_id, b.start_date, b.end_date, text(b.reason, 200) || null);
    audit(db, req.staff.id, 'block_added', info.lastInsertRowid);
    res.status(201).json({ id: info.lastInsertRowid });
  });
  r.delete('/api/staff/blocks/:id', auth, (req, res) => {
    db.prepare('DELETE FROM room_blocks WHERE id = ?').run(req.params.id);
    audit(db, req.staff.id, 'block_removed', req.params.id);
    res.json({ ok: true });
  });
  r.get('/api/staff/quote', auth, (req, res) => {
    const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(req.query.room);
    const { check_in: a, check_out: z } = req.query;
    if (!room || !isDate(a) || !isDate(z) || nightsBetween(a, z) < 1 || nightsBetween(a, z) > 90) return bad(res, 'Choose a room and dates.');
    const rates = nightlyRates(db, room, a, z);
    res.json({ nights: rates.length, rates, total: rates.reduce((x, y) => x + y, 0), taken: roomTaken(db, room.id, a, z).taken });
  });

  // ---------- Live chats ----------
  r.post('/api/staff/available', auth, (req, res) => {
    const on = !!req.body?.on;
    db.prepare('UPDATE staff SET available_until = ? WHERE id = ?').run(on ? now() + 3 * 60e3 : null, req.staff.id);
    res.json({ available: on, offered: teamAvailable(db) });
  });
  r.get('/api/staff/chats', auth, (req, res) => {
    expireChats(db);
    res.json({
      chats: db.prepare(`SELECT c.id, c.visitor_name, c.page, c.status, c.staff_id, s.name staff_name, c.started_at, c.ended_at,
        (SELECT text FROM live_chat_messages m WHERE m.chat_id = c.id AND m.sender = 'visitor' ORDER BY seq DESC LIMIT 1) last_visitor_text
        FROM live_chats c LEFT JOIN staff s ON s.id = c.staff_id
        WHERE c.status IN ('waiting','taken') OR c.started_at > ? ORDER BY (c.status IN ('waiting','taken')) DESC, c.started_at DESC LIMIT 50`).all(now() - 7 * 864e5),
    });
  });
  const chatRow = id => db.prepare('SELECT * FROM live_chats WHERE id = ?').get(id);
  r.get('/api/staff/chats/:id', auth, (req, res) => {
    const c = chatRow(req.params.id);
    if (!c) return bad(res, 'Not found.', 404);
    res.json({ chat: { id: c.id, visitor_name: c.visitor_name, page: c.page, staff_id: c.staff_id, enquiry_id: c.enquiry_id }, ...chatView(db, c, Number(req.query.after ?? -1)) });
  });
  r.post('/api/staff/chats/:id/take', auth, (req, res) => {
    const info = db.prepare("UPDATE live_chats SET status = 'taken', staff_id = ? WHERE id = ? AND status = 'waiting'").run(req.staff.id, req.params.id);
    if (!info.changes) return bad(res, 'Someone else has this chat, or it has ended.', 409);
    addMessage(db, Number(req.params.id), 'system', `${req.staff.name.split(' ')[0]} from Gulabi Mahal has joined.`);
    res.json({ ok: true });
  });
  r.post('/api/staff/chats/:id/send', auth, (req, res) => {
    const c = chatRow(req.params.id);
    if (!c || c.status !== 'taken' || c.staff_id !== req.staff.id) return bad(res, 'Take the chat first.', 409);
    const t = text(req.body?.text, 1000);
    if (!t) return bad(res, 'Please type a message.');
    addMessage(db, c.id, 'team', t, { staffId: req.staff.id });
    db.prepare('UPDATE live_chats SET staff_typing_until = NULL WHERE id = ?').run(c.id);
    res.json({ ok: true });
  });
  r.post('/api/staff/chats/:id/typing', auth, (req, res) => {
    db.prepare("UPDATE live_chats SET staff_typing_until = ? WHERE id = ? AND staff_id = ? AND status = 'taken'").run(now() + 6000, req.params.id, req.staff.id);
    res.json({ ok: true });
  });
  r.post('/api/staff/chats/:id/end', auth, (req, res) => {
    const c = chatRow(req.params.id);
    if (!c || !['waiting', 'taken'].includes(c.status)) return bad(res, 'This chat has already ended.', 409);
    db.prepare("UPDATE live_chats SET status = 'ended', ended_at = ? WHERE id = ?").run(now(), c.id);
    addMessage(db, c.id, 'system', 'The chat has ended. Thank you for talking with us.');
    res.json({ ok: true });
  });

  // ---------- Website visitors ----------
  r.get('/api/staff/visitors', auth, (req, res) => res.json({ ...visitorSummary(db, 30), active_now: counter.activeNow(), locations_on: !!geo?.ready }));

  // ---------- Settings and team (administrators) ----------
  r.get('/api/staff/settings', auth, requireAdmin, (req, res) => {
    const rows = db.prepare('SELECT key, value FROM settings').all();
    res.json({ settings: Object.fromEntries(rows.filter(x => x.key in DEFAULT_SETTINGS).map(x => [x.key, x.value])), email_set_up: !!config.smtp, alert_emails: config.alertEmails.length });
  });
  r.patch('/api/staff/settings', auth, requireAdmin, (req, res) => {
    const b = req.body || {};
    const set = db.prepare('UPDATE settings SET value = ? WHERE key = ?');
    for (const [k, v] of Object.entries(b)) {
      if (!(k in DEFAULT_SETTINGS)) continue;
      const val = String(v);
      if (/_on$/.test(k) && !['0', '1'].includes(val)) return bad(res, `${k} is 0 or 1.`);
      if (/_minutes$/.test(k) && !(Number(val) >= 1 && Number(val) <= 60)) return bad(res, `${k} is 1 to 60.`);
      set.run(val, k);
      audit(db, req.staff.id, 'setting', `${k}=${val}`);
    }
    res.json({ ok: true });
  });
  r.get('/api/staff/team', auth, requireAdmin, (req, res) => {
    res.json({ team: db.prepare('SELECT id, username, name, email, role, active, created_at FROM staff ORDER BY active DESC, name').all() });
  });
  r.post('/api/staff/team', auth, requireAdmin, (req, res) => {
    try {
      const id = createStaff(db, req.body || {});
      audit(db, req.staff.id, 'team_added', id);
      res.status(201).json({ id });
    } catch (err) {
      if (/UNIQUE/.test(err.message)) return bad(res, 'That username is taken.', 409);
      return bad(res, err.message, err.status || 400);
    }
  });
  r.patch('/api/staff/team/:id', auth, requireAdmin, (req, res) => {
    const m = db.prepare('SELECT * FROM staff WHERE id = ?').get(req.params.id);
    if (!m) return bad(res, 'Not found.', 404);
    const b = req.body || {};
    const role = b.role === 'admin' || b.role === 'team' ? b.role : m.role;
    const active = b.active !== undefined ? (b.active ? 1 : 0) : m.active;
    if ((role !== 'admin' || !active) && m.role === 'admin' && db.prepare("SELECT COUNT(*) n FROM staff WHERE role = 'admin' AND active = 1").get().n <= 1) {
      return bad(res, 'Keep at least one active administrator.', 409);
    }
    if (b.password) { const p = passwordProblem(b.password); if (p) return bad(res, p); }
    db.transaction(() => {
      db.prepare('UPDATE staff SET role = ?, active = ?, name = ? WHERE id = ?').run(role, active, text(b.name, 80) || m.name, m.id);
      if (b.password) db.prepare('UPDATE staff SET password_hash = ? WHERE id = ?').run(hashPassword(b.password), m.id);
      if (b.password || !active) db.prepare('DELETE FROM staff_sessions WHERE staff_id = ?').run(m.id);
    })();
    audit(db, req.staff.id, 'team_updated', m.id);
    res.json({ ok: true });
  });
  r.get('/api/staff/backup', auth, requireAdmin, async (req, res, next) => {
    try {
      const file = await backupNow(db, config.backupDir, config.backupKeep);
      audit(db, req.staff.id, 'backup_downloaded');
      res.download(file);
    } catch (err) { next(err); }
  });

  return r;
}

