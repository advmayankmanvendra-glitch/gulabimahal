import crypto from 'node:crypto';

export const sha256 = s => crypto.createHash('sha256').update(String(s)).digest('hex');
export const newToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
export const now = () => Date.now();

// Plain text from the public, trimmed and cut to size. Control characters are removed.
export function text(v, max = 200) {
  if (v === undefined || v === null) return '';
  return String(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, max);
}

export const digits = v => String(v || '').replace(/\D/g, '');
// Indian numbers are compared on their last 10 digits, so +91 98..., 098... and 98... are the same phone.
export const phoneKey = v => { const d = digits(v); return d.length >= 10 ? d.slice(-10) : d; };

const EMAIL_RE = /^[^\s@<>()",;:]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$/;
export const isEmail = v => EMAIL_RE.test(String(v || ''));

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export function isDate(v) {
  if (!DATE_RE.test(String(v || ''))) return false;
  const [y, m, d] = v.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}
export const dateValue = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
export const nightsBetween = (a, b) => Math.round((dateValue(b) - dateValue(a)) / 864e5);
export function addDays(s, n) {
  const t = new Date(dateValue(s) + n * 864e5);
  return t.toISOString().slice(0, 10);
}

// The hotel works on India time.
export function indiaDay(ms = Date.now()) {
  return new Date(ms + 5.5 * 3600e3).toISOString().slice(0, 10);
}

// Small in-memory rate limiter (one app copy). Keyed by the caller's network address.
export function rateLimit({ windowMs, max, keyOf = req => req.ip }) {
  const buckets = new Map();
  setInterval(() => { const t = now(); for (const [k, b] of buckets) if (t > b.resetAt) buckets.delete(k); }, 60e3).unref();
  return (req, res, next) => {
    const key = keyOf(req) || 'unknown';
    const t = now();
    let b = buckets.get(key);
    if (!b || t > b.resetAt) { b = { count: 0, resetAt: t + windowMs }; buckets.set(key, b); }
    b.count += 1;
    if (b.count > max) {
      res.set('Retry-After', String(Math.ceil((b.resetAt - t) / 1000)));
      return res.status(429).json({ error: 'Too many requests. Please wait a little and try again.' });
    }
    next();
  };
}

// Booking references look like GM-270210-ABCD: check-in date and four letters (no I, O, 0 or 1 to avoid misreading).
const REF_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
export const REFERENCE_RE = /^GM-\d{6}-[A-Z]{4}$/;
export function newReference(checkIn) {
  const ymd = isDate(checkIn) ? checkIn.slice(2).replace(/-/g, '') : indiaDay().slice(2).replace(/-/g, '');
  let s = '';
  for (const b of crypto.randomBytes(4)) s += REF_LETTERS[b % REF_LETTERS.length];
  return `GM-${ymd}-${s}`;
}

export function maskEmail(e) {
  const [u, d] = String(e).split('@');
  return `${u.slice(0, 2)}${'*'.repeat(Math.max(1, u.length - 2))}@${d}`;
}

export function timingSafeEqualHex(a, b) {
  const x = Buffer.from(String(a), 'hex'), y = Buffer.from(String(b), 'hex');
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}
