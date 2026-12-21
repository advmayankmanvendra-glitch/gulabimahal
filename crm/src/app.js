// The Gulabi Mahal CRM web app: public routes for the hotel website, team routes and the team's screens.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { publicRoutes } from './routes/public.js';
import { staffRoutes } from './routes/staff.js';
import { createVisitorCounter } from './visitors.js';
import { expireChats } from './livechat.js';
import { createMailer } from './mail.js';

const here = path.dirname(fileURLToPath(import.meta.url));

export function createApp({ db, config, mailer = createMailer(config.smtp), geo = null, log = console }) {
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', /^\d+$/.test(config.trustProxy) ? Number(config.trustProxy) : config.trustProxy);

  const ownHosts = config.allowedOrigins.map(o => { try { return new URL(o).hostname.replace(/^www\./, ''); } catch { return ''; } }).filter(Boolean);
  const counter = createVisitorCounter(db, { ownHosts, geo });
  const timer = setInterval(() => { try { counter.tidy(); expireChats(db); } catch (err) { log.error('[tidy]', err?.message || err); } }, 60e3);
  timer.unref();
  app.locals.stop = () => clearInterval(timer);

  app.use((req, res, next) => {
    res.set({
      'Strict-Transport-Security': 'max-age=31536000',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'X-Frame-Options': 'DENY',
      'Permissions-Policy': 'geolocation=(), microphone=(), camera=()',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
    });
    next();
  });

  // Website routes: only the hotel website's own addresses (ALLOWED_ORIGINS) may call them from a browser.
  const isPublic = p => p === '/api/leads' || p.startsWith('/api/public/');
  app.use((req, res, next) => {
    if (!isPublic(req.path)) return next();
    const origin = req.headers.origin;
    if (origin) {
      if (!config.allowedOrigins.includes(origin)) return res.status(403).json({ error: 'This website may not use the Gulabi Mahal CRM.' });
      res.set({ 'Access-Control-Allow-Origin': origin, Vary: 'Origin' });
      if (req.method === 'OPTIONS') {
        res.set({
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization',
          'Access-Control-Max-Age': '600',
        });
        return res.status(204).end();
      }
    }
    next();
  });

  // JSON bodies; the visitor count sends text/plain (no preflight) with a JSON body.
  app.use(express.json({ limit: '32kb', type: ['application/json', 'text/plain'] }));

  app.get('/api/health', (req, res) => { db.prepare('SELECT 1').get(); res.json({ ok: true, service: 'gulabimahal-crm' }); });
  app.use(publicRoutes({ db, mailer, alertEmails: config.alertEmails, counter, log }));
  app.use(staffRoutes({ db, config, counter, geo }));
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

  // The team's screens.
  app.use(express.static(path.join(here, '..', 'public'), { index: 'index.html', maxAge: config.production ? '1h' : 0 }));
  app.get('/robots.txt', (req, res) => res.type('text/plain').send('User-agent: *\nDisallow: /\n'));

  app.use((err, req, res, next) => {
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'The request could not be read.' });
    if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'The request is too large.' });
    log.error('[error]', err?.stack || err);
    res.status(500).json({ error: 'Something went wrong. Please try again.' });
  });
  return app;
}
