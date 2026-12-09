# Connect Two Mobiles
Phone-to-phone file sharing in the browser. WebRTC data channels carry the files; the server only relays offers, answers and ICE candidates. Files are never stored.

```
connect-two-mobiles/
├── client/            static site, no build step (HTML + ES modules)
│   ├── index.html  style.css  app.js  config.js
├── server/            Node + Express + Socket.IO
│   ├── .env.example  package.json
│   └── src/ index.js  signaling.js  rooms.js  plans.js  db.js  config.js
└── supabase/schema.sql
```

## 1. Supabase
1. Create a project at supabase.com.
2. SQL Editor: run `supabase/schema.sql`.
3. Authentication > Providers: enable **Anonymous**, **Email** and **Google** (add your Google OAuth client ID/secret).
4. Authentication > URL Configuration: add your local and deployed frontend URLs to Site URL / Redirect URLs.
5. Project Settings > API: copy the URL, `anon` key and `service_role` key.

## 2. Run locally
```bash
cd server && cp .env.example .env     # fill SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
npm install && npm run dev            # http://localhost:4000

# new terminal: edit client/config.js (API_URL, SUPABASE_URL, SUPABASE_ANON_KEY)
npx serve client -l 5173              # http://localhost:5173
```
Camera (QR scan) needs HTTPS except on localhost. To test with real phones, expose both ports with HTTPS tunnels (e.g. `cloudflared tunnel --url http://localhost:5173` and one for port 4000), then set `CORS_ORIGINS` and `API_URL` to those https URLs.

## 3. Deploy
**Backend (Render or Railway)**: root dir `server`, build `npm install`, start `npm start`. Set env vars from `.env.example`; `CORS_ORIGINS` = your frontend URL. Both give you HTTPS automatically. Health check path: `/api/health`.

**Frontend (Netlify or Vercel)**: publish directory `client`, no build command. Edit `client/config.js` with the deployed backend URL first. Add the frontend URL to Supabase redirect URLs.

**TURN (needed on mobile data/carrier NAT)**: use a provider (Metered, Twilio, Cloudflare) or self-host coturn, then set `TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL` on the backend.

## 4. Premium / Razorpay later
Plan limits live in `server/src/plans.js` and are enforced in `signaling.js`. Add Razorpay order creation in the client's `data-p` handler and verify payment in `POST /api/billing/webhook`, then set `profiles.plan` and `plan_expires_at` with the service role.

## 5. Two-phone test checklist
- [ ] Phone A: Continue as Guest. Phone B: sign in with email. Google sign-in works.
- [ ] A > Send shows QR, 6-digit code and a live countdown.
- [ ] B > Receive: scan the QR (camera stops afterwards). Also test typing the code and pasting it.
- [ ] Wrong code, expired code (wait 5 min) and reused code each show a clear error and "Try again".
- [ ] "Generate new code" invalidates the old one.
- [ ] A's confirmation modal shows both device names; Decline returns B to the form.
- [ ] A picks photos, videos and documents; thumbnails, sizes, remove (x) and total are right.
- [ ] B sees "wants to send N files (size)"; Decline works; Accept starts the transfer.
- [ ] Progress, speed, time left update; Cancel on either side stops cleanly.
- [ ] Received files download individually and with Download all; contents match (compare checksums).
- [ ] Test a 100 MB+ file: Free plan is refused with the limit message.
- [ ] Turn off Wi-Fi on one phone mid-transfer: shows Failed and logs history.
- [ ] Test on different networks (Wi-Fi vs mobile data) with TURN configured.
- [ ] History: filters, search, expand, Clear confirm. Guest history shows the banner and lives in localStorage.
- [ ] Profile: name, device nickname and dark theme persist after reload. Log out; delete account removes data.
- [ ] Server logs and Supabase tables contain no file content.
