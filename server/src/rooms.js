import crypto from 'node:crypto';
import { config } from './config.js';
// Rooms live only in memory and are deleted on expiry, pairing end, or disconnect.
const rooms = new Map(); // code -> { hostSecret, expiresAt, host, guest, state, timer }

export function createRoom() {
  let code;
  do { code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0'); } while (rooms.has(code));
  const room = { hostSecret: crypto.randomBytes(16).toString('hex'), expiresAt: Date.now() + config.roomTtlMs, host: null, guest: null, state: 'open' };
  room.timer = setTimeout(() => deleteRoom(code, 'expired'), config.roomTtlMs);
  rooms.set(code, room);
  return { code, hostSecret: room.hostSecret, expiresAt: room.expiresAt };
}
export const getRoom = (code) => rooms.get(code);
export function roomStatus(code) {
  const r = rooms.get(code);
  if (!r) return 'invalid';
  if (Date.now() > r.expiresAt) { deleteRoom(code, 'expired'); return 'expired'; }
  return r.state === 'open' ? 'open' : 'busy';
}
export const onRoomDeleted = { fn: () => {} };
export function deleteRoom(code, reason) {
  const r = rooms.get(code);
  if (!r) return;
  clearTimeout(r.timer);
  rooms.delete(code);
  onRoomDeleted.fn(r, reason);
}
