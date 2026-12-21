import { openDatabase } from '../src/db.js';
import { createApp } from '../src/app.js';
import { createStaff } from '../src/auth.js';
import { loadConfig } from '../src/config.js';

export const SITE = 'https://gi24x7.in';

export async function start(overrides = {}) {
  const db = openDatabase(':memory:');
  const config = { ...loadConfig({ NODE_ENV: 'test' }), publicUrl: 'http://127.0.0.1', backupDir: '/tmp/gm-crm-test-backups', ...overrides };
  const sent = [];
  const mailer = { configured: true, send: async m => { sent.push(m); return true; } };
  const geo = overrides.geo || null;
  const app = createApp({ db, config: { ...config, alertEmails: ['team@example.com'] }, mailer, geo, log: { log() {}, error() {}, warn() {} } });
  const server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  createStaff(db, { username: 'owner', name: 'Owner Person', role: 'admin', password: 'correct horse battery' });
  createStaff(db, { username: 'desk', name: 'Desk Team', role: 'team', password: 'another long password' });
  const call = async (path, { method = 'GET', body, origin = SITE, headers = {}, cookie } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { ...(origin ? { Origin: origin } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const txt = await res.text();
    let json = {}; try { json = txt ? JSON.parse(txt) : {}; } catch { json = { raw: txt }; }
    return { status: res.status, json, headers: res.headers };
  };
  const login = async (username = 'owner', password = 'correct horse battery') => {
    const r = await call('/api/staff/login', { method: 'POST', body: { username, password }, origin: null });
    const c = r.headers.get('set-cookie');
    return c ? c.split(';')[0] : '';
  };
  const stop = () => { app.locals.stop(); server.close(); db.close(); };
  return { db, base, call, login, stop, sent };
}

export const day = n => new Date(Date.now() + 5.5 * 3600e3 + n * 864e5).toISOString().slice(0, 10);
