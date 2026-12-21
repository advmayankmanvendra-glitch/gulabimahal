// Team sign-in: username and password, a random session token in an HttpOnly cookie (only its hash is stored).
import bcrypt from 'bcryptjs';
import { newToken, sha256, now } from './util.js';

export const SESSION_HOURS = 12;
const COOKIE = 'gm_staff';

export const hashPassword = pw => bcrypt.hashSync(String(pw), 12);
export const passwordProblem = pw => (String(pw || '').length < 10 ? 'Passwords need at least 10 characters.' : '');

export function createStaff(db, { username, name, email, role = 'team', password }) {
  const problem = passwordProblem(password);
  if (problem) throw Object.assign(new Error(problem), { status: 400 });
  if (!/^[a-z0-9._-]{3,40}$/i.test(String(username || ''))) throw Object.assign(new Error('Usernames are 3 to 40 letters, numbers, dots, dashes or underscores.'), { status: 400 });
  const info = db.prepare('INSERT INTO staff (username, name, email, role, password_hash) VALUES (?, ?, ?, ?, ?)')
    .run(username, String(name || username).slice(0, 80), email || null, role === 'admin' ? 'admin' : 'team', hashPassword(password));
  return info.lastInsertRowid;
}

export function ensureInitialAdmin(db, initial, log = console) {
  const count = db.prepare('SELECT COUNT(*) n FROM staff').get().n;
  if (count || !initial) return false;
  createStaff(db, { ...initial, role: 'admin' });
  log.log(`[auth] Created the first administrator "${initial.username}". It is used only this once; change your password after signing in.`);
  return true;
}

// A failed sign-in costs the same time whether or not the username exists.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 12);

export function signIn(db, username, password) {
  const user = db.prepare('SELECT * FROM staff WHERE username = ? AND active = 1').get(String(username || ''));
  const ok = bcrypt.compareSync(String(password || ''), user ? user.password_hash : DUMMY_HASH);
  if (!user || !ok) return null;
  const token = newToken();
  db.prepare('INSERT INTO staff_sessions (token_hash, staff_id, expires_at) VALUES (?, ?, ?)').run(sha256(token), user.id, now() + SESSION_HOURS * 3600e3);
  db.prepare('DELETE FROM staff_sessions WHERE expires_at < ?').run(now());
  return { token, user };
}

export function setSessionCookie(res, token, secure) {
  res.cookie(COOKIE, token, { httpOnly: true, secure, sameSite: 'strict', path: '/api/staff', maxAge: SESSION_HOURS * 3600e3 });
}
export function clearSessionCookie(res, secure) {
  res.clearCookie(COOKIE, { httpOnly: true, secure, sameSite: 'strict', path: '/api/staff' });
}

function readCookie(req) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === COOKIE) return decodeURIComponent(v.join('='));
  }
  return '';
}

export function requireStaff(db) {
  return (req, res, next) => {
    const token = readCookie(req);
    if (!token) return res.status(401).json({ error: 'Please sign in.' });
    const row = db.prepare(`SELECT s.expires_at, st.id, st.username, st.name, st.email, st.role FROM staff_sessions s
      JOIN staff st ON st.id = s.staff_id WHERE s.token_hash = ? AND st.active = 1`).get(sha256(token));
    if (!row || row.expires_at < now()) return res.status(401).json({ error: 'Your session has ended. Please sign in again.' });
    req.staff = { id: row.id, username: row.username, name: row.name, email: row.email, role: row.role };
    req.staffToken = token;
    next();
  };
}

export const requireAdmin = (req, res, next) =>
  req.staff?.role === 'admin' ? next() : res.status(403).json({ error: 'Only an administrator can do this.' });

export function signOut(db, token) {
  if (token) db.prepare('DELETE FROM staff_sessions WHERE token_hash = ?').run(sha256(token));
}
