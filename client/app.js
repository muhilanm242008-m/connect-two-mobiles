import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';
import { io } from 'https://cdn.socket.io/4.7.5/socket.io.esm.min.js';
import QRCode from 'https://cdn.jsdelivr.net/npm/qrcode@1.5.3/+esm';
import jsQR from 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/+esm';

const C = window.CFG, sb = createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY, { auth: { lock: async (_name, _timeout, fn) => await fn() } });
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (b) => b < 1024 ? b + ' B' : b < 1048576 ? (b / 1024).toFixed(1) + ' KB' : b < 1073741824 ? (b / 1048576).toFixed(1) + ' MB' : (b / 1073741824).toFixed(2) + ' GB';
const fmtT = (s) => !isFinite(s) ? '--' : s < 60 ? Math.ceil(s) + 's' : Math.floor(s / 60) + 'm ' + Math.ceil(s % 60) + 's';
const ERR = { invalid_code: 'That code is not valid.', expired_code: 'That code has expired.', room_busy: 'That code is already in use.', host_offline: 'The other phone is not online.', rate_limited: 'Too many attempts. Wait a minute.', plan_limit: 'This transfer is over your plan limit.', peer_offline: 'The other phone disconnected.' };
const S = { user: null, profile: null, session: null, socket: null, pc: null, dc: null, files: [], peer: null, role: null, tx: null, pending: [], plans: null };
let cleanups = [];
const toast = (m) => { const d = document.createElement('div'); d.textContent = m; $('#toast').append(d); setTimeout(() => d.remove(), 3500); };
const isGuest = () => !S.user || S.user.is_anonymous;
const devName = () => S.profile?.device_name || localStorage.getItem('dev') || (localStorage.setItem('dev', 'Phone-' + Math.floor(100 + Math.random() * 900)), localStorage.getItem('dev'));
const myName = () => S.profile?.display_name || 'Guest';
const modal = (html) => new Promise((res) => { const o = document.createElement('div'); o.className = 'ov'; o.innerHTML = `<div class="modal">${html}</div>`; document.body.append(o); o.addEventListener('click', (e) => { const b = e.target.closest('[data-r]'); if (b) { o.remove(); res(b.dataset.r === '1'); } }); o._close = () => { o.remove(); res(false); }; });
const closeModals = () => $$('.ov').forEach((o) => o._close());
const confirmBox = (t, m, ok = 'Confirm') => modal(`<h2>${esc(t)}</h2><p>${esc(m)}</p><button class="btn danger" data-r="1">${esc(ok)}</button><button class="btn alt" data-r="0">Cancel</button>`);
const api = async (path, opt = {}) => fetch(C.API_URL + path, { ...opt, headers: { ...(opt.headers || {}), ...(S.session ? { Authorization: 'Bearer ' + S.session.access_token } : {}), 'Content-Type': 'application/json' } });

// ---------- theme / profile ----------
function applyTheme(t) { document.documentElement.classList.toggle('dark', t === 'dark'); localStorage.setItem('theme', t); }
applyTheme(localStorage.getItem('theme') || 'light');
async function loadUser() {
  const { data } = await sb.auth.getSession(); S.session = data.session; S.user = data.session?.user || null; S.profile = null;
  if (S.user) {
    const { data: p } = await sb.from('profiles').select('*').eq('id', S.user.id).maybeSingle();
    S.profile = p || {};
    if (isGuest()) S.profile = { ...S.profile, ...JSON.parse(localStorage.getItem('gprof') || '{}') };
    applyTheme(S.profile.theme || localStorage.getItem('theme') || 'light');
  }
  if (!S.plans) try { S.plans = await (await api('/api/plans')).json(); } catch { S.plans = null; }
}
const plan = () => (isGuest() ? 'free' : S.profile?.plan || 'free');

// ---------- history ----------
async function saveHistory(h) {
  const rec = { direction: h.direction, device_name: h.device_name, file_count: h.file_count, total_bytes: h.total_bytes, status: h.status };
  if (isGuest()) { const a = JSON.parse(localStorage.getItem('hist') || '[]'); a.unshift({ ...rec, id: crypto.randomUUID(), created_at: new Date().toISOString() }); localStorage.setItem('hist', JSON.stringify(a.slice(0, 20))); }
  else await sb.from('transfers').insert({ ...rec, user_id: S.user.id });
}
async function loadHistory() {
  if (isGuest()) return JSON.parse(localStorage.getItem('hist') || '[]');
  const lim = S.plans?.[plan()]?.historyLimit || 20;
  const { data, error } = await sb.from('transfers').select('*').order('created_at', { ascending: false }).limit(lim);
  if (error) throw error; return data;
}

// ---------- routing ----------
const NAV = [['home', '🏠', 'Home'], ['history', '🕘', 'History'], ['profile', '👤', 'Profile']];
const shell = (route, inner, nav = true) => `<main>${inner}</main>${nav ? `<nav>${NAV.map(([r, i, l]) => `<a href="#/${r}" class="${route === r ? 'on' : ''}"><b>${i}</b>${l}</a>`).join('')}</nav>` : ''}`;
async function route() {
  cleanups.forEach((f) => f()); cleanups = [];
  const [path, qs] = (location.hash.slice(2) || '').split('?'); const q = new URLSearchParams(qs || '');
  const app = $('#app'); app.innerHTML = '<div class="spin"></div>';
  try {
    await loadUser();
    if (q.get('join')) sessionStorage.setItem('pj', q.get('join'));
    if (!S.user && path !== 'welcome') return (location.hash = '#/welcome');
    if (S.user && (path === 'welcome' || path === '')) return (location.hash = sessionStorage.getItem('pj') ? '#/connect?tab=receive' : '#/home');
    const screens = { welcome, home, connect, transfer, history, profile, premium };
    await (screens[path] || home)(app, q);
  } catch (e) { console.error(e); app.innerHTML = shell('', `<div class="center"><h2>Something went wrong</h2><p>${esc(e.message || e)}</p><button class="btn" onclick="location.reload()">Try again</button></div>`, false); }
}
window.addEventListener('hashchange', route);

// ---------- welcome / auth ----------
async function welcome(app) {
  app.innerHTML = shell('', `<div class="center"><div style="font-size:56px">📲</div><h1>Connect Two Mobiles</h1><p>Share photos, videos and files between two phones. No app, no cable.</p></div>
  <button class="btn teal" id="g">Continue as Guest</button><button class="btn alt" id="go">Continue with Google</button>
  <h2>Email</h2><input type="email" id="em" placeholder="you@example.com" autocomplete="email"><input type="password" id="pw" placeholder="Password (min 6)" autocomplete="current-password"><div id="er" class="err"></div><button class="btn" id="e">Sign in / Sign up</button>`, false);
  const run = async (fn) => { const { error } = await fn(); if (error) $('#er').textContent = error.message; else route(); };
  $('#g').onclick = () => run(() => sb.auth.signInAnonymously());
  $('#go').onclick = () => run(() => sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname } }));
  $('#e').onclick = async () => {
    const email = $('#em').value.trim(), password = $('#pw').value;
    if (!/^\S+@\S+\.\S+$/.test(email) || password.length < 6) return ($('#er').textContent = 'Enter a valid email and a password of 6+ characters.');
    let r = await sb.auth.signInWithPassword({ email, password });
    if (r.error?.message.includes('Invalid login')) { r = await sb.auth.signUp({ email, password }); if (!r.error && !r.data.session) return ($('#er').textContent = 'Check your email to confirm your account, then sign in.'); }
    if (r.error) $('#er').textContent = r.error.message; else route();
  };
}

// ---------- home ----------
async function home(app) {
  let list = []; try { list = (await loadHistory()).slice(0, 3); } catch {}
  app.innerHTML = shell('home', `<h1>Hi, ${esc(myName())} 👋</h1><p>This phone: ${esc(devName())}</p>
  <button class="btn" onclick="location.hash='#/connect?tab=send'">Send files</button><button class="btn teal" onclick="location.hash='#/connect?tab=receive'">Receive files</button>
  <h2>Recent transfers</h2>${list.length ? list.map(histCard).join('') : '<div class="card center"><p>No transfers yet. Send your first file!</p></div>'}
  <button class="btn alt" onclick="location.hash='#/premium'">⭐ Premium</button>`);
}

// ---------- socket + pairing ----------
function getSocket() {
  if (S.socket?.connected) return S.socket;
  S.socket?.disconnect();
  const s = (S.socket = io(C.API_URL, { auth: { token: S.session?.access_token }, reconnection: false }));
  s.on('room:join-request', async ({ deviceName }) => {
    const ok = await modal(`<h2>Pair devices?</h2><p><b>${esc(deviceName)}</b> wants to connect to <b>${esc(devName())}</b>.</p><button class="btn" data-r="1">Confirm</button><button class="btn alt" data-r="0">Decline</button>`);
    s.emit('room:confirm', { accept: ok });
  });
  s.on('room:paired', async ({ host, guest }) => { closeModals(); S.peer = S.role === 'host' ? guest : host; sessionStorage.removeItem('pj'); await startPeer(S.role === 'host'); location.hash = '#/transfer'; });
  s.on('room:rejected', () => { toast('The other phone declined.'); route(); });
  s.on('room:closed', ({ reason }) => { if (!S.dc || S.dc.readyState !== 'open') toast(reason === 'expired' ? 'Code expired.' : 'Room closed.'); });
  s.on('signal', onSignal);
  s.on('peer:left', () => onLost('The other phone disconnected.'));
  s.on('disconnect', () => { if (S.tx && !S.tx.done) onLost('Connection to server lost.'); });
  s.on('transfer:incoming', async ({ fileCount, totalBytes, from }) => {
    const ok = await modal(`<h2>Incoming files</h2><p><b>${esc(from)}</b> wants to send ${fileCount} file${fileCount > 1 ? 's' : ''} (${fmt(totalBytes)}).</p><button class="btn" data-r="1">Accept</button><button class="btn alt" data-r="0">Decline</button>`);
    s.emit('transfer:response', { accepted: ok });
    if (ok) { S.tx = { dir: 'received', total: totalBytes, count: fileCount, got: 0, start: Date.now(), files: [], done: false }; draw(); }
  });
  s.on('transfer:response', ({ accepted }) => { if (accepted) sendAll(); else { toast('Receiver declined.'); S.tx = null; draw(); } });
  s.on('transfer:cancel', () => finish('cancelled', true));
  return s;
}
const emit = (ev, p) => new Promise((res) => getSocket().timeout(8000).emit(ev, p, (err, r) => res(err ? { ok: false, error: 'peer_offline' } : r)));
const onConnectError = (s) => s.on('connect_error', () => toast('Cannot reach the server.'));

async function connect(app, q) {
  let tab = q.get('tab') === 'receive' || sessionStorage.getItem('pj') ? 'receive' : 'send';
  app.innerHTML = shell('home', `<h1>Connect devices</h1><div class="tabs"><button data-t="send" class="${tab === 'send' ? 'on' : ''}">Send</button><button data-t="receive" class="${tab === 'receive' ? 'on' : ''}">Receive</button></div><div id="pane"></div>`);
  $$('.tabs button').forEach((b) => (b.onclick = () => (location.hash = '#/connect?tab=' + b.dataset.t)));
  const pane = $('#pane'); S.role = tab === 'send' ? 'host' : 'guest'; S.socket?.disconnect(); S.socket = null; teardownPeer();
  if (tab === 'send') {
    let timer;
    const gen = async () => {
      clearInterval(timer); pane.innerHTML = '<div class="spin"></div>';
      try {
        const r = await api('/api/rooms', { method: 'POST' }); if (!r.ok) throw new Error(r.status === 429 ? ERR.rate_limited : 'Could not create a code.');
        const room = await r.json(); const s = getSocket(); onConnectError(s);
        const ack = await emit('room:host', { code: room.code, hostSecret: room.hostSecret, deviceName: devName() }); if (!ack.ok) throw new Error(ERR[ack.error] || 'Could not start.');
        const link = `${location.origin}${location.pathname}#/connect?join=${room.code}`; const qr = await QRCode.toDataURL(link, { width: 220, margin: 1 });
        pane.innerHTML = `<div class="card"><img class="qr" src="${qr}" width="220" height="220" alt="QR"><div class="code">${room.code}</div><p class="center" id="cd"></p><p class="center">On the other phone, scan this QR or enter the code.</p><button class="btn alt" id="ng">Generate new code</button></div>`;
        $('#ng').onclick = gen;
        const tick = () => { const left = Math.max(0, Math.round((room.expiresAt - Date.now()) / 1000)); const el = $('#cd'); if (!el) return clearInterval(timer); el.innerHTML = left ? `Expires in <b>${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}</b>` : '<span class="err">Code expired.</span> Tap “Generate new code”.'; if (!left) clearInterval(timer); };
        tick(); timer = setInterval(tick, 1000);
      } catch (e) { pane.innerHTML = `<div class="card center"><p class="err">${esc(e.message)}</p><button class="btn" id="rt">Try again</button></div>`; $('#rt').onclick = gen; }
    };
    cleanups.push(() => clearInterval(timer)); gen();
  } else {
    pane.innerHTML = `<div class="card"><p class="center">Enter the 6-digit code</p><div class="boxes">${[0, 1, 2, 3, 4, 5].map(() => '<input inputmode="numeric" maxlength="1">').join('')}</div><div id="er" class="err center"></div><button class="btn" id="j">Connect</button><button class="btn alt" id="sc">📷 Scan QR code</button><video id="v" playsinline muted hidden></video></div>`;
    const bx = $$('.boxes input');
    bx.forEach((b, i) => { b.oninput = () => { b.value = b.value.replace(/\D/g, ''); if (b.value && bx[i + 1]) bx[i + 1].focus(); }; b.onkeydown = (e) => { if (e.key === 'Backspace' && !b.value && bx[i - 1]) bx[i - 1].focus(); }; b.onpaste = (e) => { const d = (e.clipboardData.getData('text').match(/\d/g) || []).slice(0, 6); d.forEach((c, k) => (bx[k].value = c)); e.preventDefault(); }; });
    const join = async (code) => {
      $('#er').textContent = ''; $('#j').disabled = true;
      try {
        if (!/^\d{6}$/.test(code)) throw new Error('Enter all 6 digits.');
        const chk = await api('/api/rooms/' + code); if (chk.status === 429) throw new Error(ERR.rate_limited);
        const { status } = await chk.json(); if (status !== 'open') throw new Error(status === 'expired' ? ERR.expired_code : status === 'busy' ? ERR.room_busy : ERR.invalid_code);
        onConnectError(getSocket()); const ack = await emit('room:join', { code, deviceName: devName() }); if (!ack.ok) throw new Error(ERR[ack.error] || 'Could not join.');
        sessionStorage.removeItem('pj'); pane.innerHTML = `<div class="card center"><div class="spin"></div><p>Waiting for <b>${esc(ack.hostDeviceName)}</b> to confirm…</p></div>`;
      } catch (e) { $('#er') ? ($('#er').textContent = e.message + ' Try again.') : toast(e.message); $('#j') && ($('#j').disabled = false); }
    };
    $('#j').onclick = () => join(bx.map((b) => b.value).join(''));
    $('#sc').onclick = async () => {
      const v = $('#v'); v.hidden = false;
      try {
        const st = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }); v.srcObject = st; await v.play();
        const cv = document.createElement('canvas'), cx = cv.getContext('2d', { willReadFrequently: true }); let on = true;
        const stop = () => { on = false; st.getTracks().forEach((t) => t.stop()); }; cleanups.push(stop);
        const tick = () => { if (!on) return; if (v.videoWidth) { cv.width = v.videoWidth; cv.height = v.videoHeight; cx.drawImage(v, 0, 0); const r = jsQR(cx.getImageData(0, 0, cv.width, cv.height).data, cv.width, cv.height); const m = r?.data.match(/join=(\d{6})/); if (m) { stop(); v.hidden = true; join(m[1]); return; } } requestAnimationFrame(tick); }; tick();
      } catch { v.hidden = true; $('#er').textContent = 'Camera unavailable. Enter the code instead.'; }
    };
    const pj = sessionStorage.getItem('pj'); if (pj) join(pj);
  }
}

// ---------- WebRTC ----------
const CH = 32 * 1024;
function teardownPeer() { try { S.dc?.close(); S.pc?.close(); } catch {} S.pc = S.dc = null; S.pending = []; }
function startPeer(initiator) { teardownPeer(); S.ready = _startPeer(initiator); return S.ready; }
async function _startPeer(initiator) {
  let iceServers = [{ urls: 'stun:stun.l.google.com:19302' }]; try { iceServers = (await (await api('/api/ice')).json()).iceServers; } catch {}
  const pc = (S.pc = new RTCPeerConnection({ iceServers }));
  pc.onicecandidate = (e) => e.candidate && S.socket?.emit('signal', { type: 'ice', data: e.candidate });
  pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') onLost('Connection failed. Check your network and try again.'); };
  if (initiator) { setupDC(pc.createDataChannel('files')); await pc.setLocalDescription(await pc.createOffer()); S.socket.emit('signal', { type: 'offer', data: pc.localDescription }); }
  else pc.ondatachannel = (e) => setupDC(e.channel);
}
async function onSignal({ type, data }) {
  if (S.ready) await S.ready;
  const pc = S.pc; if (!pc) return;
  try {
    if (type === 'offer') { await pc.setRemoteDescription(data); await pc.setLocalDescription(await pc.createAnswer()); S.socket.emit('signal', { type: 'answer', data: pc.localDescription }); }
    else if (type === 'answer') await pc.setRemoteDescription(data);
    else if (pc.remoteDescription) await pc.addIceCandidate(data); else S.pending.push(data);
    if (pc.remoteDescription) while (S.pending.length) await pc.addIceCandidate(S.pending.shift());
  } catch (e) { console.warn(e); }
}
function setupDC(dc) {
  S.dc = dc; dc.binaryType = 'arraybuffer'; dc.bufferedAmountLowThreshold = 256 * 1024;
  dc.onopen = draw; dc.onclose = () => onLost('The other phone disconnected.');
  dc.onmessage = (e) => {
    const T = S.tx; if (!T || T.dir !== 'received') return;
    if (typeof e.data === 'string') {
      const m = JSON.parse(e.data);
      if (m.t === 'manifest') T.files = m.files.map((f) => ({ ...f, chunks: [], got: 0, url: null }));
      else if (m.t === 'start') T.cur = m.i;
      else if (m.t === 'end') { const f = T.files[m.i]; f.url = URL.createObjectURL(new Blob(f.chunks, { type: f.type })); f.chunks = []; draw(); }
      else if (m.t === 'done') finish('completed');
      else if (m.t === 'cancel') finish('cancelled', true);
    } else { const f = T.files[T.cur]; if (!f) return; f.chunks.push(e.data); f.got += e.data.byteLength; T.got += e.data.byteLength; draw(); }
  };
}
async function sendAll() {
  const dc = S.dc, files = S.files; if (!dc || dc.readyState !== 'open') return onLost('Not connected.');
  const T = S.tx = { dir: 'sent', total: files.reduce((a, f) => a + f.file.size, 0), count: files.length, got: 0, start: Date.now(), files: files.map((f) => ({ name: f.file.name, size: f.file.size, got: 0 })), done: false };
  dc.send(JSON.stringify({ t: 'manifest', files: files.map((f) => ({ name: f.file.name, size: f.file.size, type: f.file.type })) }));
  try {
    for (let i = 0; i < files.length; i++) {
      dc.send(JSON.stringify({ t: 'start', i })); const f = files[i].file;
      for (let off = 0; off < f.size; off += CH) {
        if (T.done) return;
        while (dc.bufferedAmount > 1024 * 1024) await new Promise((r) => dc.addEventListener('bufferedamountlow', r, { once: true }));
        const buf = await f.slice(off, off + CH).arrayBuffer(); if (T.done || dc.readyState !== 'open') return; dc.send(buf);
        T.files[i].got += buf.byteLength; T.got += buf.byteLength; draw();
      }
      dc.send(JSON.stringify({ t: 'end', i }));
    }
    dc.send(JSON.stringify({ t: 'done' }));
    while (dc.bufferedAmount > 0) await new Promise((r) => setTimeout(r, 50));
    finish('completed');
  } catch { finish('failed'); }
}
function finish(status, remote = false) {
  const T = S.tx; if (!T || T.done) return; T.done = true; T.status = status;
  if (status === 'cancelled' && !remote) { try { S.dc?.send(JSON.stringify({ t: 'cancel' })); } catch {} S.socket?.emit('transfer:cancel'); }
  saveHistory({ direction: T.dir, device_name: S.peer || 'Unknown', file_count: T.count, total_bytes: T.total, status }).catch(() => {}); draw();
}
function onLost(msg) { if (S.tx && !S.tx.done) { toast(msg); finish('failed', true); } else if (location.hash.startsWith('#/transfer')) { toast(msg); S.peer = null; location.hash = '#/home'; } }

// ---------- transfer screen ----------
let drawFn = null; let raf = 0; const draw = () => { if (drawFn && !raf) raf = requestAnimationFrame(() => { raf = 0; drawFn(); }); };
const KIND = { photos: ['image/*', '🖼️', 'Photos'], videos: ['video/*', '🎬', 'Videos'], docs: ['.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip', '📄', 'Documents'] };
async function transfer(app) {
  if (!S.peer || !S.pc) return (location.hash = '#/connect');
  cleanups.push(() => { drawFn = null; });
  drawFn = () => {
    const T = S.tx, open = S.dc?.readyState === 'open', total = S.files.reduce((a, f) => a + f.file.size, 0);
    let h = `<h1>${S.role === 'host' ? 'Send' : 'Receive'} files</h1><p>Connected to <b>${esc(S.peer)}</b> ${open ? '🟢' : '🟡 connecting…'}</p>`;
    if (T) {
      const pct = T.total ? Math.round((T.got / T.total) * 100) : 0, el = (Date.now() - T.start) / 1000, sp = T.got / Math.max(el, 0.5);
      h += `<div class="card"><div class="between"><b>${T.done ? ({ completed: '✅ Completed', cancelled: 'Cancelled', failed: 'Failed' })[T.status] : T.dir === 'sent' ? 'Sending…' : 'Receiving…'}</b><span>${pct}%</span></div><div class="bar"><i style="width:${pct}%"></i></div><small>${fmt(T.got)} / ${fmt(T.total)}${T.done ? '' : ` · ${fmt(sp)}/s · ${fmtT((T.total - T.got) / Math.max(sp, 1))} left`}</small>`;
      h += T.files.map((f) => `<div class="file"><div class="nm"><div>${esc(f.name)}</div><div class="bar"><i style="width:${f.size ? Math.round((f.got / f.size) * 100) : 100}%"></i></div></div>${f.url ? `<a class="pill completed" href="${f.url}" download="${esc(f.name)}">Download</a>` : ''}</div>`).join('');
      if (!T.done) h += '<button class="btn alt" id="cx" style="margin-top:12px">Cancel</button>';
      else if (T.dir === 'received' && T.files.some((f) => f.url)) h += '<button class="btn teal" id="da" style="margin-top:12px">Download all</button>';
      if (T.done) h += '<button class="btn" id="nw" style="margin-top:12px">Done</button>';
      h += '</div>';
    } else if (S.role === 'host') {
      h += `<div class="tiles">${Object.entries(KIND).map(([k, [, i, l]]) => `<button class="tile" data-k="${k}"><b>${i}</b>${l}</button>`).join('')}</div>`;
      h += S.files.length ? `<div class="card">${S.files.map((f, i) => `<div class="file">${f.thumb ? `<img src="${f.thumb}" alt="">` : '<div class="ic">📄</div>'}<div class="nm"><div>${esc(f.file.name)}</div><small>${fmt(f.file.size)}</small></div><button class="x" data-x="${i}">✕</button></div>`).join('')}<div class="between" style="padding-top:10px"><b>${S.files.length} file${S.files.length > 1 ? 's' : ''}</b><b>${fmt(total)}</b></div></div>` : '<div class="card center"><p>No files selected yet.</p></div>';
      h += `<button class="btn" id="sd" ${open && S.files.length ? '' : 'disabled'}>Send ${S.files.length ? S.files.length + ' file' + (S.files.length > 1 ? 's' : '') : ''}</button>`;
    } else h += '<div class="card center"><div class="spin"></div><p>Waiting for the sender to choose files…</p></div>';
    app.innerHTML = shell('home', h);
    $$('.tile').forEach((t) => (t.onclick = () => pick(t.dataset.k)));
    $$('[data-x]').forEach((b) => (b.onclick = () => { S.files.splice(+b.dataset.x, 1); draw(); }));
    $('#sd') && ($('#sd').onclick = async () => { const r = await emit('transfer:request', { fileCount: S.files.length, totalBytes: total }); if (!r.ok) return toast(r.error === 'plan_limit' ? `Over your ${r.plan} plan limit of ${fmt(r.limitBytes)}.` : ERR[r.error] || 'Failed.'); S.tx = { dir: 'sent', total, count: S.files.length, got: 0, start: Date.now(), files: S.files.map((f) => ({ name: f.file.name, size: f.file.size, got: 0 })), done: false }; toast('Waiting for the other phone to accept…'); draw(); });
    $('#cx') && ($('#cx').onclick = async () => { if (await confirmBox('Cancel transfer?', 'The transfer will stop.', 'Cancel transfer')) finish('cancelled'); });
    $('#da') && ($('#da').onclick = () => S.tx.files.forEach((f, i) => f.url && setTimeout(() => { const a = document.createElement('a'); a.href = f.url; a.download = f.name; a.click(); }, i * 300)));
    $('#nw') && ($('#nw').onclick = () => { S.tx = null; S.files = []; draw(); });
  };
  drawFn();
}
function pick(k) {
  const i = document.createElement('input'); i.type = 'file'; i.multiple = true; i.accept = KIND[k][0];
  i.onchange = () => { for (const file of i.files) S.files.push({ file, thumb: file.type.startsWith('image/') ? URL.createObjectURL(file) : null }); draw(); }; i.click();
}

// ---------- history screen ----------
const histCard = (t) => `<div class="card hc" data-id="${esc(t.id)}"><div class="between"><b>${t.direction === 'sent' ? '⬆️ Sent to' : '⬇️ Received from'} ${esc(t.device_name)}</b><span class="pill ${t.status}">${esc(t.status)}</span></div><small>${new Date(t.created_at).toLocaleString()}</small><div class="det" hidden><p>${t.file_count} file${t.file_count > 1 ? 's' : ''} · ${fmt(t.total_bytes)}</p></div></div>`;
async function history(app) {
  let all; try { all = await loadHistory(); } catch (e) { throw new Error('Could not load history. ' + e.message); }
  let f = 'all', qy = '';
  const paint = () => {
    const l = all.filter((t) => (f === 'all' || t.direction === f) && t.device_name.toLowerCase().includes(qy.toLowerCase()));
    $('#hl').innerHTML = l.length ? l.map(histCard).join('') : '<div class="card center"><p>No transfers found.</p></div>';
    $$('.hc').forEach((c) => (c.onclick = () => (c.querySelector('.det').hidden = !c.querySelector('.det').hidden)));
  };
  app.innerHTML = shell('history', `<div class="between"><h1>History</h1><button class="pill" id="cl">Clear</button></div>${isGuest() ? '<div class="banner">Guest history is temporary and stays on this phone. <a href="#/profile">Sign in</a> to keep it.</div>' : ''}<input id="sq" placeholder="Search by device name"><div class="tabs">${['all', 'sent', 'received'].map((x) => `<button data-f="${x}" class="${x === 'all' ? 'on' : ''}">${x[0].toUpperCase() + x.slice(1)}</button>`).join('')}</div><div id="hl"></div>`);
  $$('[data-f]').forEach((b) => (b.onclick = () => { f = b.dataset.f; $$('[data-f]').forEach((x) => x.classList.toggle('on', x === b)); paint(); }));
  $('#sq').oninput = (e) => { qy = e.target.value; paint(); };
  $('#cl').onclick = async () => { if (!all.length || !(await confirmBox('Clear history?', 'This removes all transfer records.', 'Clear'))) return; if (isGuest()) localStorage.removeItem('hist'); else await sb.from('transfers').delete().eq('user_id', S.user.id); all = []; paint(); };
  paint();
}

// ---------- profile ----------
async function profile(app) {
  const p = S.profile || {};
  app.innerHTML = shell('profile', `<h1>Profile</h1><p>${isGuest() ? 'Guest account' : esc(S.user.email || 'Signed in')} · Plan: <b>${plan()}</b></p>
  <div class="card"><input id="dn" placeholder="Your name" maxlength="40" value="${esc(p.display_name)}"><input id="dv" placeholder="Device nickname" maxlength="40" value="${esc(p.device_name || devName())}">
  <div class="between"><span>Dark theme</span><input type="checkbox" id="th" ${document.documentElement.classList.contains('dark') ? 'checked' : ''}></div></div>
  <button class="btn" id="sv">Save</button><button class="btn alt" onclick="location.hash='#/premium'">⭐ Premium</button>
  ${isGuest() ? '<button class="btn teal" id="up">Sign in to save your history</button>' : ''}<button class="btn alt" id="lo">Log out</button><button class="btn danger" id="del">Delete account</button>`);
  $('#th').onchange = (e) => applyTheme(e.target.checked ? 'dark' : 'light');
  $('#sv').onclick = async () => {
    const v = { display_name: $('#dn').value.trim().slice(0, 40), device_name: $('#dv').value.trim().slice(0, 40), theme: $('#th').checked ? 'dark' : 'light' }; localStorage.setItem('dev', v.device_name || devName());
    if (isGuest()) localStorage.setItem('gprof', JSON.stringify(v)); const { error } = await sb.from('profiles').update(v).eq('id', S.user.id);
    toast(error ? 'Could not save.' : 'Saved'); await loadUser();
  };
  $('#lo').onclick = async () => { await sb.auth.signOut(); S.socket?.disconnect(); location.hash = '#/welcome'; };
  $('#up') && ($('#up').onclick = async () => { if (await confirmBox('Sign in?', 'You will leave guest mode. Guest history on this phone is not carried over.', 'Continue')) { await sb.auth.signOut(); location.hash = '#/welcome'; } });
  $('#del').onclick = async () => {
    if (!(await confirmBox('Delete account?', 'This permanently deletes your account, profile and history.', 'Delete'))) return;
    const r = await api('/api/account', { method: 'DELETE' }); if (!r.ok) return toast('Could not delete account.');
    ['hist', 'gprof'].forEach((k) => localStorage.removeItem(k)); await sb.auth.signOut(); location.hash = '#/welcome';
  };
}

// ---------- premium ----------
async function premium(app) {
  const P = S.plans || {}, pl = plan(), mb = (n) => (n >= 1073741824 ? n / 1073741824 + ' GB' : n / 1048576 + ' MB');
  const cols = ['free', 'monthly', 'yearly'];
  app.innerHTML = shell('profile', `<h1>Premium</h1><p>Your plan: <b>${pl}</b></p>${cols.map((c) => `<div class="card between"><div><b>${c[0].toUpperCase() + c.slice(1)}</b><br><small>₹ --${c === 'monthly' ? ' / month' : c === 'yearly' ? ' / year' : ''}</small></div><button class="pill" data-p="${c}" ${c === 'free' || c === pl ? 'disabled' : ''}>${c === pl ? 'Current' : c === 'free' ? 'Included' : 'Choose'}</button></div>`).join('')}
  <div class="card"><table><tr><th></th>${cols.map((c) => `<th>${c}</th>`).join('')}</tr>
  <tr><td>Max per transfer</td>${cols.map((c) => `<td>${P[c] ? mb(P[c].maxTransferBytes) : '--'}</td>`).join('')}</tr>
  <tr><td>History kept</td>${cols.map((c) => `<td>${P[c]?.historyLimit ?? '--'}</td>`).join('')}</tr>
  <tr><td>No ads</td>${cols.map((c) => `<td>${P[c] ? (P[c].ads ? '✗' : '✓') : '--'}</td>`).join('')}</tr>
  <tr><td>Transfer report</td>${cols.map((c) => `<td>${P[c] ? (P[c].reports ? '✓' : '✗') : '--'}</td>`).join('')}</tr></table></div>
  <button class="btn teal" id="rp">Download transfer report (CSV)</button>`);
  $$('[data-p]').forEach((b) => (b.onclick = () => toast('Payments are coming soon.'))); // Razorpay hook: create order here later
  $('#rp').onclick = async () => {
    if (isGuest()) return toast('Sign in with email or Google first.');
    const r = await api('/api/report.csv'); if (r.status === 403) return toast('Transfer reports are a Premium feature.'); if (!r.ok) return toast('Could not create report.');
    const a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob()); a.download = 'transfer-report.csv'; a.click();
  };
}
route();
