// Live chat between a website visitor and a team member. The visitor's browser holds a random chat key;
// only its hash is stored. Messages carry a sequence number so the website asks only for what is new.
import { getSetting } from './db.js';
import { now } from './util.js';

export const MAX_MESSAGES = 300;

export function teamAvailable(db) {
  if (getSetting(db, 'live_chat_on') !== '1') return false;
  return !!db.prepare('SELECT 1 FROM staff WHERE active = 1 AND available_until > ? LIMIT 1').get(now());
}

export function addMessage(db, chatId, sender, msg, { staffId = null, ref = null } = {}) {
  const seq = (db.prepare('SELECT MAX(seq) m FROM live_chat_messages WHERE chat_id = ?').get(chatId).m ?? -1) + 1;
  db.prepare('INSERT INTO live_chat_messages (chat_id, seq, sender, staff_id, ref, text, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(chatId, seq, sender, staffId, ref, msg, now());
  return seq;
}

export function messageCount(db, chatId) {
  return db.prepare('SELECT COUNT(*) n FROM live_chat_messages WHERE chat_id = ?').get(chatId).n;
}

// A chat nobody took within the set minutes ends as missed; one the visitor left (no poll for 10 minutes) ends.
export function expireChats(db) {
  const missedMs = Number(getSetting(db, 'live_chat_missed_minutes')) * 60e3 || 5 * 60e3;
  const t = now();
  const missed = db.prepare("SELECT id FROM live_chats WHERE status = 'waiting' AND started_at < ?").all(t - missedMs);
  for (const c of missed) {
    db.prepare("UPDATE live_chats SET status = 'missed', ended_at = ? WHERE id = ?").run(t, c.id);
    addMessage(db, c.id, 'system', 'Nobody from the team could join just now.');
  }
  const gone = db.prepare("SELECT id FROM live_chats WHERE status IN ('waiting','taken') AND last_visitor_at < ?").all(t - 10 * 60e3);
  for (const c of gone) {
    db.prepare("UPDATE live_chats SET status = 'ended', ended_at = ? WHERE id = ?").run(t, c.id);
    addMessage(db, c.id, 'system', 'The visitor left the chat.');
  }
}

export function chatView(db, chat, after = -1) {
  const rows = db.prepare(`SELECT m.seq, m.sender, m.ref, m.text, m.created_at, s.name staff_name FROM live_chat_messages m
    LEFT JOIN staff s ON s.id = m.staff_id WHERE m.chat_id = ? AND m.seq > ? ORDER BY m.seq LIMIT 200`).all(chat.id, Number.isInteger(after) ? after : -1);
  const team = chat.staff_id ? db.prepare('SELECT name FROM staff WHERE id = ?').get(chat.staff_id) : null;
  return {
    status: chat.status,
    team_name: team ? team.name.split(' ')[0] : undefined,
    typing: !!(chat.staff_typing_until && chat.staff_typing_until > now()),
    messages: rows.map(r => ({
      seq: r.seq, from: r.sender, text: r.text, at: r.created_at,
      ...(r.ref ? { ref: r.ref } : {}),
      ...(r.sender === 'team' ? { name: (r.staff_name || 'Our team').split(' ')[0] } : {}),
    })),
  };
}
