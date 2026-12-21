// Daily copy of the database in GM_BACKUP_DIR, keeping the newest GM_BACKUP_KEEP copies.
// Download one now and then (or copy the folder off the server): a backup on the same server
// does not survive losing the server.
import fs from 'node:fs';
import path from 'node:path';
import { indiaDay } from './util.js';

export async function backupNow(db, dir, keep) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `gulabimahal-crm-${indiaDay()}.db`);
  await db.backup(file);
  const old = fs.readdirSync(dir).filter(f => /^gulabimahal-crm-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort().reverse().slice(keep);
  for (const f of old) fs.rmSync(path.join(dir, f), { force: true });
  return file;
}

export function scheduleBackups(db, dir, keep, log = console) {
  let lastDay = '';
  const tick = async () => {
    const day = indiaDay();
    if (day === lastDay) return;
    try { await backupNow(db, dir, keep); lastDay = day; log.log(`[backup] Saved the ${day} copy.`); }
    catch (err) { log.error('[backup] Failed:', err?.message || err); }
  };
  setTimeout(tick, 30e3).unref();
  setInterval(tick, 60 * 60e3).unref();
}
