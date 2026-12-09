import 'dotenv/config';
const list = (v) => (v || '').split(',').map((s) => s.trim()).filter(Boolean);
export const config = {
  port: Number(process.env.PORT) || 4000,
 corsOrigins: list(process.env.CORS_ORIGINS).map((s) => s.replace(/^["']|["']$/g, '').replace(/\/+$/, '')),
  supabaseUrl: process.env.SUPABASE_URL,
  supabaseKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
  roomTtlMs: (Number(process.env.ROOM_TTL_SECONDS) || 300) * 1000,
  turn: { urls: list(process.env.TURN_URLS), username: process.env.TURN_USERNAME, credential: process.env.TURN_CREDENTIAL },
};
export function iceServers() {
  const servers = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
  if (config.turn.urls.length && config.turn.username) servers.push({ urls: config.turn.urls, username: config.turn.username, credential: config.turn.credential });
  return servers;
}
