// Start the Gulabi Mahal CRM. On Hostinger this file is the Node.js app's entry file.
import { loadConfig } from './src/config.js';
import { openDatabase } from './src/db.js';
import { ensureInitialAdmin } from './src/auth.js';
import { createApp } from './src/app.js';
import { scheduleBackups } from './src/backup.js';
import { createGeo } from './src/geo.js';
import path from 'node:path';

const config = loadConfig();
if (config.production && !process.env.GM_DATA_DIR && !process.env.GM_DB_PATH) {
  console.warn('[data] GM_DATA_DIR is not set: the database is inside the app folder and may be lost on a redeploy. Set it to a private folder outside the app.');
}
const db = openDatabase(config.dbPath);
ensureInitialAdmin(db, config.initialAdmin);
if (!db.prepare('SELECT COUNT(*) n FROM staff').get().n) {
  console.warn('[auth] No team members yet. Set INITIAL_ADMIN_USERNAME and INITIAL_ADMIN_PASSWORD, or run npm run admin:create.');
}
scheduleBackups(db, config.backupDir, config.backupKeep);

const geo = createGeo({ dir: path.join(config.dataDir, 'geo'), enabled: config.geoLookup });
geo.start();
const app = createApp({ db, config, geo });
const server = app.listen(config.port, () => {
  console.log(`[gulabimahal-crm] Listening on port ${config.port}. Allowed websites: ${config.allowedOrigins.join(', ')}`);
  if (!config.smtp) console.warn('[mail] SMTP is not set: no alert emails or guest sign-in codes will be sent.');
});
const stop = () => { server.close(() => { db.close(); process.exit(0); }); setTimeout(() => process.exit(0), 5000).unref(); };
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
