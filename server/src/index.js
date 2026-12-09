import express from 'express';
import http from 'node:http';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { Server } from 'socket.io';
import { config, iceServers } from './config.js';
import { createRoom, roomStatus } from './rooms.js';
import { attachSignaling } from './signaling.js';
import { supabase, identify } from './db.js';
import { PLANS, planFor } from './plans.js';

const app = express();
app.set('trust proxy', 1); // Render/Railway terminate HTTPS at the proxy
app.use(helmet());
const corsOpts = { origin: (o, cb) => (!o || config.corsOrigins.includes(o) ? cb(null, true) : cb(new Error('CORS blocked'))) };
app.use(cors(corsOpts));
app.use(express.json({ limit: '10kb' }));

const roomLimiter = rateLimit({ windowMs: 60_000, limit: 20, standardHeaders: true, legacyHeaders: false, message: { error: 'rate_limited' } });
const checkLimiter = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false, message: { error: 'rate_limited' } });

app.get('/api/health', (_q, r) => r.json({ ok: true }));
app.get('/api/ice', (_q, r) => r.json({ iceServers: iceServers() }));
app.get('/api/plans', (_q, r) => r.json(PLANS));
app.post('/api/rooms', roomLimiter, (_q, r) => r.status(201).json(createRoom()));
app.get('/api/rooms/:code', checkLimiter, (q, r) => {
  if (!/^\d{6}$/.test(q.params.code)) return r.status(400).json({ status: 'invalid' });
  r.json({ status: roomStatus(q.params.code) });
});

// Delete account + all data (called after the client confirms). Needs the user's access token.
app.delete('/api/account', roomLimiter, async (q, r) => {
  const { userId } = await identify((q.headers.authorization || '').replace('Bearer ', ''));
  if (!userId || !supabase) return r.status(401).json({ error: 'unauthorized' });
  const { error } = await supabase.auth.admin.deleteUser(userId); // cascades to profiles + transfers
  if (error) return r.status(500).json({ error: 'delete_failed' });
  r.json({ ok: true });
});

// Premium CSV report (plan-gated)
app.get('/api/report.csv', checkLimiter, async (q, r) => {
  const { userId, plan } = await identify((q.headers.authorization || '').replace('Bearer ', ''));
  if (!userId) return r.status(401).json({ error: 'unauthorized' });
  if (!planFor(plan).reports) return r.status(403).json({ error: 'premium_required' });
  const { data, error } = await supabase.from('transfers').select('*').eq('user_id', userId).order('created_at', { ascending: false });
  if (error) return r.status(500).json({ error: 'report_failed' });
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['Date', 'Direction', 'Device', 'Files', 'Total bytes', 'Status'].join(',')]
    .concat(data.map((t) => [t.created_at, t.direction, t.device_name, t.file_count, t.total_bytes, t.status].map(esc).join(',')));
  r.type('text/csv').attachment('transfer-report.csv').send(rows.join('\n'));
});

// Razorpay hook: wire verification + plan update here later.
app.post('/api/billing/webhook', (_q, r) => r.status(501).json({ error: 'not_implemented' }));

const server = http.createServer(app);
const io = new Server(server, { cors: corsOpts, maxHttpBufferSize: 1e5 }); // signaling payloads only
attachSignaling(io);
server.listen(config.port, () => console.log(`Server on :${config.port}`));
