// Visitor locations (city, state, country) from a free IP-to-place file kept on our own server:
// DB-IP "IP to City Lite" (CC BY 4.0, https://db-ip.com). The visitor's address is looked up in memory
// and never stored or sent anywhere; only per-day counts of places are kept. The file is fetched once a
// month (no account needed). Set GEO_LOOKUP=off to switch locations off.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import maxmind from 'maxmind';

const FILE = 'dbip-city-lite.mmdb';
const monthTag = (d = new Date()) => d.toISOString().slice(0, 7);
const urlFor = tag => `https://download.db-ip.com/free/dbip-city-lite-${tag}.mmdb.gz`;

export function placeFrom(rec) {
  if (!rec) return null;
  const name = x => x?.names?.en || '';
  const country = name(rec.country) || name(rec.registered_country);
  if (!country) return null;
  return { country, region: name(rec.subdivisions?.[0]), city: name(rec.city) };
}

export function createGeo({ dir, enabled = true, log = console, fetchImpl = globalThis.fetch } = {}) {
  let reader = null;
  const file = path.join(dir, FILE);

  const open = async () => {
    if (!fs.existsSync(file)) return false;
    reader = await maxmind.open(file, { watchForUpdates: false });
    return true;
  };

  const download = async () => {
    fs.mkdirSync(dir, { recursive: true });
    // This month's file appears early in the month; fall back to last month's.
    const now = new Date();
    const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 15));
    for (const tag of [monthTag(now), monthTag(prev)]) {
      try {
        const res = await fetchImpl(urlFor(tag));
        if (!res.ok || !res.body) continue;
        const tmp = `${file}.download`;
        await pipeline(Readable.fromWeb(res.body), zlib.createGunzip(), fs.createWriteStream(tmp));
        await maxmind.open(tmp); // check it reads before replacing the old file
        fs.renameSync(tmp, file);
        log.log(`[geo] Location file updated (${tag}).`);
        return true;
      } catch (err) {
        log.error(`[geo] Could not fetch the ${tag} location file:`, err?.message || err);
      }
    }
    return false;
  };

  const refresh = async () => {
    if (!enabled) return;
    const age = fs.existsSync(file) ? Date.now() - fs.statSync(file).mtimeMs : Infinity;
    if (age > 32 * 864e5) await download();
    try { await open(); } catch (err) { log.error('[geo] Could not open the location file:', err?.message || err); }
  };

  return {
    get ready() { return !!reader; },
    start() {
      if (!enabled) return;
      refresh();
      setInterval(refresh, 24 * 3600e3).unref();
    },
    lookup(ip) {
      if (!reader || !ip) return null;
      const clean = String(ip).replace(/^::ffff:/, '');
      if (!maxmind.validate(clean)) return null;
      try { return placeFrom(reader.get(clean)); } catch { return null; }
    },
    _setReader(r) { reader = r; },
  };
}
