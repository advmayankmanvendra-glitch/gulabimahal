// Rooms, prices and availability. A room is taken for a night when a confirmed (or checked-in) booking
// holds it, or the team has blocked it. Website requests never block a room until the team confirms them.
import { addDays, nightsBetween } from './util.js';

export const HOLDING_STATUSES = ['confirmed', 'checked_in'];

export function nightlyRates(db, room, checkIn, checkOut) {
  const nights = nightsBetween(checkIn, checkOut);
  const periods = db.prepare(`SELECT room_id, nightly_rate, percent_extra, start_date, end_date FROM rate_periods
    WHERE (room_id = ? OR room_id IS NULL) AND start_date <= ? AND end_date >= ?`).all(room.id, addDays(checkOut, -1), checkIn);
  const out = [];
  for (let i = 0; i < nights; i++) {
    const night = addDays(checkIn, i);
    let rate = room.base_rate;
    for (const p of periods) {
      if (p.start_date > night || p.end_date < night) continue;
      const r = p.nightly_rate ?? Math.round(room.base_rate * (1 + (p.percent_extra || 0) / 100));
      if (r > rate) rate = r;
    }
    out.push(rate);
  }
  return out;
}

export function roomTaken(db, roomId, checkIn, checkOut, { ignoreEnquiryId = 0 } = {}) {
  const booked = db.prepare(`SELECT id FROM enquiries WHERE assigned_room_id = ? AND status IN (${HOLDING_STATUSES.map(() => '?').join(',')})
    AND check_in < ? AND check_out > ? AND id <> ? LIMIT 1`).get(roomId, ...HOLDING_STATUSES, checkOut, checkIn, ignoreEnquiryId);
  if (booked) return { taken: true, why: 'booked', enquiry_id: booked.id };
  const block = db.prepare('SELECT id FROM room_blocks WHERE room_id = ? AND start_date <= ? AND end_date >= ? LIMIT 1')
    .get(roomId, addDays(checkOut, -1), checkIn);
  if (block) return { taken: true, why: 'blocked', block_id: block.id };
  return { taken: false };
}

export function availability(db, checkIn, checkOut, guests) {
  const rooms = db.prepare('SELECT * FROM rooms WHERE active = 1 ORDER BY sort, id').all();
  return rooms.map(room => {
    const tooMany = room.max_guests && guests && guests > room.max_guests;
    const { taken } = roomTaken(db, room.id, checkIn, checkOut);
    if (taken || tooMany) return { id: room.id, available: false };
    const rates = nightlyRates(db, room, checkIn, checkOut);
    const total = rates.reduce((a, b) => a + b, 0);
    return { id: room.id, available: true, nightly_rate: Math.round(total / rates.length), total, nights: rates.length, currency: 'INR' };
  });
}
