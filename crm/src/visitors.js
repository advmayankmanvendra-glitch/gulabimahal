// Cookie-free visitor count for the Gulabi Mahal website. A visitor is counted once per India-time day from
// a scrambled mark (HMAC of network + browser with a random secret for that day). The secret and marks are
// kept for today and yesterday only, so a mark can never be traced back or matched across days.
import crypto from 'node:crypto';
import { indiaDay, text } from './util.js';

const BOTS = /bot|crawl|spider|slurp|preview|monitor|headless|lighthouse|curl|wget|python|java\/|httpclient|facebookexternalhit|whatsapp/i;
const PHONE = /Mobi|Android|iPhone|iPod|Windows Phone/i;
const ACTIVE_MINUTES = 5;

export function cleanPage(p) {
  let page = text(p, 200).split(/[?#]/)[0] || '/';
  if (!/^\/[\w\-./]*$/.test(page)) return '(other pages)';
  page = page.replace(/\/index\.html$/, '/').replace(/\.html$/, '').replace(/(.)\/$/, '$1');
  return page || '/';
}

export function sourceOf(body, ownHosts) {
  const tag = text(body.utm_source, 60).toLowerCase().replace(/[^a-z0-9._-]/g, '');
  if (tag) return `tag:${tag}`;
  const host = text(body.referrer_host, 120).toLowerCase().replace(/^www\./, '');
  if (!host || !/^[a-z0-9.-]+$/.test(host) || ownHosts.some(h => host === h || host.endsWith('.' + h))) return 'direct';
  return host;
}

export function createVisitorCounter(db, { ownHosts = [], geo = null } = {}) {
  const saltFor = day => {
    const row = db.prepare('SELECT salt FROM visitor_salt WHERE day = ?').get(day);
    if (row) return row.salt;
    db.prepare('INSERT OR IGNORE INTO visitor_salt (day, salt) VALUES (?, ?)').run(day, crypto.randomBytes(32).toString('hex'));
    return db.prepare('SELECT salt FROM visitor_salt WHERE day = ?').get(day).salt;
  };
  const mark = (day, ip, ua, extra = '') => crypto.createHmac('sha256', saltFor(day)).update(`${ip}\n${extra}${ua}`).digest('hex');

  const record = db.transaction(({ ip, userAgent, body }) => {
    const day = indiaDay();
    const page = cleanPage(body.page);
    const seen = mark(day, ip, userAgent);
    const isNew = db.prepare('INSERT OR IGNORE INTO visitor_seen (day, mark) VALUES (?, ?)').run(day, seen).changes === 1;
    const phone = PHONE.test(userAgent) ? 1 : 0;
    db.prepare(`INSERT INTO visitor_days (day, page_views, visitors, phone, computer) VALUES (?, 1, ?, ?, ?)
      ON CONFLICT(day) DO UPDATE SET page_views = page_views + 1, visitors = visitors + excluded.visitors,
      phone = phone + excluded.phone, computer = computer + excluded.computer`)
      .run(day, isNew ? 1 : 0, isNew ? phone : 0, isNew ? 1 - phone : 0);
    const pages = db.prepare('SELECT COUNT(*) n FROM visitor_pages WHERE day = ?').get(day).n;
    const known = db.prepare('SELECT 1 FROM visitor_pages WHERE day = ? AND page = ?').get(day, page);
    db.prepare(`INSERT INTO visitor_pages (day, page, views) VALUES (?, ?, 1) ON CONFLICT(day, page) DO UPDATE SET views = views + 1`)
      .run(day, known || pages < 300 ? page : '(other pages)');
    if (isNew) {
      // Place from the address, looked up in memory only; the address itself is never kept.
      const place = geo?.lookup(ip);
      const pc = db.prepare('SELECT COUNT(*) n FROM visitor_places WHERE day = ?').get(day).n;
      const p = place ? [text(place.country, 60), text(place.region, 80), text(place.city, 80)] : ['Unknown', '', ''];
      const knownPlace = db.prepare('SELECT 1 FROM visitor_places WHERE day = ? AND country = ? AND region = ? AND city = ?').get(day, ...p);
      db.prepare(`INSERT INTO visitor_places (day, country, region, city, visitors) VALUES (?, ?, ?, ?, 1)
        ON CONFLICT(day, country, region, city) DO UPDATE SET visitors = visitors + 1`).run(day, ...(knownPlace || pc < 500 ? p : ['Other places', '', '']));
      db.prepare(`INSERT INTO visitor_sources (day, source, visitors) VALUES (?, ?, 1) ON CONFLICT(day, source) DO UPDATE SET visitors = visitors + 1`)
        .run(day, sourceOf(body, ownHosts));
    }
  });

  const markActive = ({ ip, userAgent }) => {
    const day = indiaDay();
    db.prepare('INSERT INTO visitor_active (mark, seen_at) VALUES (?, ?) ON CONFLICT(mark) DO UPDATE SET seen_at = excluded.seen_at')
      .run(mark(day, ip, userAgent, 'active\n'), Date.now());
  };

  const tidy = () => {
    const today = indiaDay(), yesterday = indiaDay(Date.now() - 864e5);
    db.prepare('DELETE FROM visitor_seen WHERE day NOT IN (?, ?)').run(today, yesterday);
    db.prepare('DELETE FROM visitor_salt WHERE day NOT IN (?, ?)').run(today, yesterday);
    db.prepare('DELETE FROM visitor_active WHERE seen_at < ?').run(Date.now() - 10 * 60e3);
  };

  return {
    isBot: ua => !ua || BOTS.test(ua),
    record: input => { record(input); },
    markActive,
    tidy,
    activeNow: () => db.prepare('SELECT COUNT(*) n FROM visitor_active WHERE seen_at >= ?').get(Date.now() - ACTIVE_MINUTES * 60e3).n,
  };
}

export function visitorSummary(db, days = 30) {
  const today = indiaDay();
  const from = indiaDay(Date.now() - (days - 1) * 864e5);
  const daily = db.prepare('SELECT * FROM visitor_days WHERE day >= ? ORDER BY day').all(from);
  const sum = (rows, k) => rows.reduce((a, r) => a + r[k], 0);
  const within = n => daily.filter(r => r.day >= indiaDay(Date.now() - (n - 1) * 864e5));
  const t = daily.find(r => r.day === today) || { page_views: 0, visitors: 0 };
  const y = daily.find(r => r.day === indiaDay(Date.now() - 864e5)) || { page_views: 0, visitors: 0 };
  return {
    today: { visitors: t.visitors, page_views: t.page_views },
    yesterday: { visitors: y.visitors, page_views: y.page_views },
    last_7: { visitors: sum(within(7), 'visitors'), page_views: sum(within(7), 'page_views') },
    last_30: { visitors: sum(daily, 'visitors'), page_views: sum(daily, 'page_views'), phone: sum(daily, 'phone'), computer: sum(daily, 'computer') },
    daily,
    top_pages: db.prepare('SELECT page, SUM(views) views FROM visitor_pages WHERE day >= ? GROUP BY page ORDER BY views DESC LIMIT 15').all(from),
    countries: db.prepare('SELECT country, SUM(visitors) visitors FROM visitor_places WHERE day >= ? GROUP BY country ORDER BY visitors DESC LIMIT 20').all(from),
    places: db.prepare(`SELECT city, region, country, SUM(visitors) visitors FROM visitor_places WHERE day >= ? AND city <> ''
      GROUP BY country, region, city ORDER BY visitors DESC LIMIT 25`).all(from),
    sources: db.prepare('SELECT source, SUM(visitors) visitors FROM visitor_sources WHERE day >= ? GROUP BY source ORDER BY visitors DESC LIMIT 15').all(from),
  };
}
