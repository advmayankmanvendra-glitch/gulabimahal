// Everything secret or address-specific comes from environment variables (Hostinger hPanel > Node.js > Environment variables).
import path from 'node:path';

// "crm.gi24x7.in" and "https://crm.gi24x7.in/" both mean https://crm.gi24x7.in
const withScheme = v => { const t = String(v || '').trim().replace(/\/+$/, ''); return !t ? '' : /^https?:\/\//.test(t) ? t : `https://${t}`; };
const list = v => String(v || '').split(',').map(s => s.trim()).filter(Boolean);

export function loadConfig(env = process.env) {
  const production = env.NODE_ENV === 'production';
  const dataDir = env.GM_DATA_DIR || path.resolve('data');
  const config = {
    production,
    port: Number(env.PORT) || 3200,
    dataDir,
    dbPath: env.GM_DB_PATH || path.join(dataDir, 'gulabimahal-crm.db'),
    backupDir: env.GM_BACKUP_DIR || path.join(dataDir, 'backups'),
    backupKeep: Number(env.GM_BACKUP_KEEP) || 14,
    allowedOrigins: list(env.ALLOWED_ORIGINS || (production ? 'https://gi24x7.in,https://www.gi24x7.in'
      : 'https://gi24x7.in,https://www.gi24x7.in,http://localhost:8080,http://127.0.0.1:8080')),
    publicUrl: withScheme(env.CRM_PUBLIC_URL) || (production ? 'https://crm.gi24x7.in' : 'http://localhost:3200'),
    trustProxy: env.TRUST_PROXY ?? (production ? '1' : ''),
    smtp: env.SMTP_HOST ? {
      host: env.SMTP_HOST,
      port: Number(env.SMTP_PORT) || 465,
      secure: (env.SMTP_SECURE ?? 'true') !== 'false',
      user: env.SMTP_USER || '',
      pass: env.SMTP_PASS || '',
      from: env.MAIL_FROM || env.SMTP_USER || '',
    } : null,
    alertEmails: list(env.ALERT_EMAILS),
    geoLookup: String(env.GEO_LOOKUP || 'on').toLowerCase() !== 'off',
    initialAdmin: env.INITIAL_ADMIN_USERNAME && env.INITIAL_ADMIN_PASSWORD
      ? { username: env.INITIAL_ADMIN_USERNAME, password: env.INITIAL_ADMIN_PASSWORD, name: env.INITIAL_ADMIN_NAME || 'Administrator' }
      : null,
  };
  if (production && config.allowedOrigins.some(o => !o.startsWith('https://'))) {
    throw new Error('ALLOWED_ORIGINS must only list https:// addresses in production.');
  }
  return config;
}
