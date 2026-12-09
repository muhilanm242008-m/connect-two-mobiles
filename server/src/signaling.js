import { z } from 'zod';
import { getRoom, roomStatus, deleteRoom, onRoomDeleted } from './rooms.js';
import { identify } from './db.js';
import { planFor } from './plans.js';

const name = z.string().trim().min(1).max(40);
const code = z.string().regex(/^\d{6}$/);
const schemas = {
  host: z.object({ code, hostSecret: z.string().length(32), deviceName: name }),
  join: z.object({ code, deviceName: name }),
  confirm: z.object({ accept: z.boolean() }),
  signal: z.object({ type: z.enum(['offer', 'answer', 'ice']), data: z.any() }),
  request: z.object({ fileCount: z.number().int().min(1).max(500), totalBytes: z.number().int().min(1) }),
  response: z.object({ accepted: z.boolean() }),
};
const bad = {}; // ip -> {n, reset} brute-force guard for room:join
function joinAllowed(ip) {
  const now = Date.now(); const b = bad[ip];
  if (!b || now > b.reset) { bad[ip] = { n: 1, reset: now + 60_000 }; return true; }
  return ++b.n <= 10;
}

export function attachSignaling(io) {
  onRoomDeleted.fn = (room, reason) => {
    for (const p of [room.host, room.guest]) if (p) { io.to(p.id).emit('room:closed', { reason }); io.sockets.sockets.get(p.id)?.data && (io.sockets.sockets.get(p.id).data.code = null); }
  };

  io.use(async (socket, next) => {
    const id = await identify(socket.handshake.auth?.token);
    socket.data = { ...id, code: null, role: null, deviceName: null };
    next();
  });

  io.on('connection', (socket) => {
    const peerOf = () => {
      const r = getRoom(socket.data.code); if (!r) return null;
      return socket.data.role === 'host' ? r.guest : r.host;
    };
    const guard = (schema, cb, fn) => (payload) => {
      const ok = schema.safeParse(payload);
      if (!ok.success) return cb?.({ ok: false, error: 'invalid_input' });
      try { fn(ok.data); } catch { cb?.({ ok: false, error: 'server_error' }); }
    };

    socket.on('room:host', (p, cb) => guard(schemas.host, cb, ({ code, hostSecret, deviceName }) => {
      const r = getRoom(code);
      if (roomStatus(code) !== 'open' || r.hostSecret !== hostSecret) return cb({ ok: false, error: 'invalid_code' });
      r.host = { id: socket.id, deviceName };
      Object.assign(socket.data, { code, role: 'host', deviceName });
      socket.join(code); cb({ ok: true, expiresAt: r.expiresAt });
    })(p));

    socket.on('room:join', (p, cb) => guard(schemas.join, cb, ({ code, deviceName }) => {
      if (!joinAllowed(socket.handshake.address)) return cb({ ok: false, error: 'rate_limited' });
      const st = roomStatus(code);
      if (st !== 'open') return cb({ ok: false, error: st === 'busy' ? 'room_busy' : st === 'expired' ? 'expired_code' : 'invalid_code' });
      const r = getRoom(code);
      if (!r.host) return cb({ ok: false, error: 'host_offline' });
      r.guest = { id: socket.id, deviceName }; r.state = 'pending';
      Object.assign(socket.data, { code, role: 'guest', deviceName });
      socket.join(code);
      io.to(r.host.id).emit('room:join-request', { deviceName });
      cb({ ok: true, hostDeviceName: r.host.deviceName });
    })(p));

    // Host confirms the pairing modal ("Rahul's iPhone <-> Priya's Pixel")
    socket.on('room:confirm', (p, cb) => guard(schemas.confirm, cb, ({ accept }) => {
      const r = getRoom(socket.data.code);
      if (!r || socket.data.role !== 'host' || r.state !== 'pending') return cb?.({ ok: false, error: 'invalid_state' });
      if (!accept) { io.to(r.guest.id).emit('room:rejected'); r.guest = null; r.state = 'open'; return cb?.({ ok: true }); }
      r.state = 'paired';
      io.to(socket.data.code).emit('room:paired', { host: r.host.deviceName, guest: r.guest.deviceName });
      cb?.({ ok: true });
    })(p));

    // Relay ONLY offers, answers and ICE candidates. File bytes never touch the server.
    socket.on('signal', (p) => guard(schemas.signal, null, (m) => {
      const peer = peerOf(); if (peer) io.to(peer.id).emit('signal', m);
    })(p));

    // Plan limit enforcement happens here, before the sender opens a data channel.
    socket.on('transfer:request', (p, cb) => guard(schemas.request, cb, async (m) => {
      const peer = peerOf(); if (!peer) return cb({ ok: false, error: 'peer_offline' });
      const limit = planFor(socket.data.plan).maxTransferBytes;
      if (m.totalBytes > limit) return cb({ ok: false, error: 'plan_limit', limitBytes: limit, plan: socket.data.plan });
      io.to(peer.id).emit('transfer:incoming', { ...m, from: socket.data.deviceName });
      cb({ ok: true });
    })(p));
    socket.on('transfer:response', (p) => guard(schemas.response, null, (m) => { const peer = peerOf(); if (peer) io.to(peer.id).emit('transfer:response', m); })(p));
    socket.on('transfer:cancel', () => { const peer = peerOf(); if (peer) io.to(peer.id).emit('transfer:cancel'); });

    socket.on('disconnect', () => {
      const { code, role } = socket.data; if (!code) return;
      const r = getRoom(code); if (!r) return;
      const peer = peerOf();
      if (peer) io.to(peer.id).emit('peer:left');
      if (role === 'host' || r.state !== 'paired') deleteRoom(code, 'disconnect');
      else { r.guest = null; r.state = 'open'; }
    });
  });
}
