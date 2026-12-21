// The CRM's own database (SQLite). One file, its own data only: nothing is shared with any other CRM.
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

// Rooms as published on the website (room ids are what the site sends). Rates are the owner's "from" rates.
export const DEFAULT_ROOMS = [
  { id: 'banaras', name: 'Banaras Heritage Chamber', base_rate: 7500, sort: 1 },
  { id: 'ganga', name: 'Ganga Heritage Chamber', base_rate: 10000, sort: 2 },
  { id: 'court', name: 'Royal Courtyard Suite', base_rate: 13750, sort: 3 },
  { id: 'deluxe', name: 'Deluxe Heritage Suite', base_rate: 16250, sort: 4 },
  { id: 'family', name: 'Traditional Family Chamber', base_rate: 20000, sort: 5 },
];

export const DEFAULT_SETTINGS = {
  live_chat_on: '0',             // Live chat offered on the website only when switched on and a team member is available
  live_chat_missed_minutes: '5', // A waiting chat nobody takes ends as "missed"
  guest_sign_in_on: '0',         // My booking page sign-in
  guest_code_minutes: '10',
};

const SCHEMA = `
CREATE TABLE IF NOT EXISTS staff (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  email TEXT,
  role TEXT NOT NULL CHECK (role IN ('admin','team')),
  password_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  available_until INTEGER,             -- live chat: ms time this person stops counting as available
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS staff_sessions (
  token_hash TEXT PRIMARY KEY,
  staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  base_rate INTEGER NOT NULL,
  max_guests INTEGER,
  active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0
);
-- Higher prices for festival dates and seasons: applies to nights from start_date up to and including end_date.
CREATE TABLE IF NOT EXISTS rate_periods (
  id INTEGER PRIMARY KEY,
  room_id TEXT REFERENCES rooms(id) ON DELETE CASCADE, -- NULL = every room
  label TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  nightly_rate INTEGER,
  percent_extra INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Dates a room cannot be sold (repairs, family use, booked elsewhere). Nights start_date .. end_date inclusive.
CREATE TABLE IF NOT EXISTS room_blocks (
  id INTEGER PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  reason TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Every enquiry and booking request from the website, and bookings the team adds.
CREATE TABLE IF NOT EXISTS enquiries (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('enquiry','booking')),
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','contacted','confirmed','checked_in','checked_out','cancelled','closed')),
  reference TEXT UNIQUE,
  name TEXT NOT NULL,
  phone TEXT,
  phone_digits TEXT,
  email TEXT,
  check_in TEXT,
  check_out TEXT,
  guests TEXT,
  room_id TEXT,             -- room asked for ('any' = no preference)
  assigned_room_id TEXT,    -- room the team confirmed
  nightly_rate INTEGER,     -- rate agreed with the guest
  message TEXT,
  source TEXT,
  source_channel TEXT,
  source_page TEXT,
  utm TEXT,
  metadata TEXT,
  added_by INTEGER REFERENCES staff(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS enquiries_status ON enquiries(status, created_at);
CREATE INDEX IF NOT EXISTS enquiries_stay ON enquiries(assigned_room_id, check_in, check_out);
CREATE INDEX IF NOT EXISTS enquiries_phone ON enquiries(phone_digits);
CREATE INDEX IF NOT EXISTS enquiries_email ON enquiries(email);

CREATE TABLE IF NOT EXISTS enquiry_notes (
  id INTEGER PRIMARY KEY,
  enquiry_id INTEGER NOT NULL REFERENCES enquiries(id) ON DELETE CASCADE,
  staff_id INTEGER REFERENCES staff(id),
  kind TEXT NOT NULL DEFAULT 'note', -- note | status | guest_request
  text TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Change and cancel requests guests send from My booking. The team confirms them; nothing changes by itself.
CREATE TABLE IF NOT EXISTS guest_requests (
  id INTEGER PRIMARY KEY,
  enquiry_id INTEGER NOT NULL REFERENCES enquiries(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('change','cancel')),
  check_in TEXT,
  check_out TEXT,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','done','declined')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS guest_codes (
  token_hash TEXT PRIMARY KEY,
  contact TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS guest_sessions (
  token_hash TEXT PRIMARY KEY,
  contact_kind TEXT NOT NULL CHECK (contact_kind IN ('email','phone','reference')),
  contact TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS live_chats (
  id INTEGER PRIMARY KEY,
  key_hash TEXT NOT NULL UNIQUE,
  visitor_name TEXT,
  page TEXT,
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','taken','ended','missed')),
  staff_id INTEGER REFERENCES staff(id),
  staff_typing_until INTEGER,
  enquiry_id INTEGER REFERENCES enquiries(id),
  started_at INTEGER NOT NULL,
  last_visitor_at INTEGER NOT NULL,
  ended_at INTEGER
);
CREATE TABLE IF NOT EXISTS live_chat_messages (
  id INTEGER PRIMARY KEY,
  chat_id INTEGER NOT NULL REFERENCES live_chats(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  sender TEXT NOT NULL CHECK (sender IN ('visitor','team','system')),
  staff_id INTEGER REFERENCES staff(id),
  ref TEXT,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (chat_id, seq)
);

-- Cookie-free visitor count for the Gulabi Mahal website only. Nothing stored names a person or an address.
CREATE TABLE IF NOT EXISTS visitor_days (day TEXT PRIMARY KEY, page_views INTEGER NOT NULL DEFAULT 0, visitors INTEGER NOT NULL DEFAULT 0, phone INTEGER NOT NULL DEFAULT 0, computer INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS visitor_pages (day TEXT NOT NULL, page TEXT NOT NULL, views INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, page));
CREATE TABLE IF NOT EXISTS visitor_sources (day TEXT NOT NULL, source TEXT NOT NULL, visitors INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, source));
CREATE TABLE IF NOT EXISTS visitor_places (day TEXT NOT NULL, country TEXT NOT NULL, region TEXT NOT NULL DEFAULT '', city TEXT NOT NULL DEFAULT '', visitors INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, country, region, city));
CREATE TABLE IF NOT EXISTS visitor_seen (day TEXT NOT NULL, mark TEXT NOT NULL, PRIMARY KEY (day, mark));
CREATE TABLE IF NOT EXISTS visitor_salt (day TEXT PRIMARY KEY, salt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS visitor_active (mark TEXT PRIMARY KEY, seen_at INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY,
  staff_id INTEGER,
  action TEXT NOT NULL,
  detail TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`;

export function openDatabase(dbPath) {
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.exec(SCHEMA);
  const addRoom = db.prepare('INSERT OR IGNORE INTO rooms (id, name, base_rate, sort) VALUES (@id, @name, @base_rate, @sort)');
  const addSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  db.transaction(() => {
    for (const r of DEFAULT_ROOMS) addRoom.run(r);
    for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) addSetting.run(k, v);
  })();
  return db;
}

export function getSetting(db, key) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : DEFAULT_SETTINGS[key];
}

export function audit(db, staffId, action, detail) {
  db.prepare('INSERT INTO audit_log (staff_id, action, detail) VALUES (?, ?, ?)').run(staffId ?? null, action, detail ? String(detail).slice(0, 500) : null);
}
