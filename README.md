# Glint Elements (Next.js + TypeScript + Mongoose + Socket.IO)

Online elemental arena. **Fanny-style steel cable**: unlimited, fires dead straight where you aim, zips you to the first enemy / pillar / wall it hits, and can be re-fired mid-zip to chain. Plus fire / water / bolt, ring multiplier, bombs. Real multiplayer rooms; bots fill in when the server can't be reached.

## Controls
| | Desktop | Phone |
|---|---|---|
| Move | WASD | drag the MOVE pad |
| Aim | mouse | direction of the pad (or nearest enemy when idle) |
| **Cable** (unlimited) | Space / click | CABLE button |
| Fire / Water / Bolt | Q / E / R | FIRE / WATER / BOLT |

Portrait phones get the controls *below* the arena; landscape phones get them overlaid.

## Run everything locally (one process)
```bash
cp .env.example .env     # set MONGODB_URI and a long random JWT_SECRET
npm install
npm run dev              # http://localhost:3000  (Next + Socket.IO together)
```
Production on one host: `npm run build && npm start`. Leave `REALTIME_URL` empty.

## Deploy: website on Vercel + multiplayer server elsewhere
Vercel can't hold WebSocket connections, so the site on Vercel can never connect to `server.ts`. That is what caused the endless `RECONNECTING…`. Run the realtime server (`realtime-server.ts`, no database needed) on any always-on Node host. The easiest is Render's free tier:

1. **Render** → New → *Blueprint* → pick this repo (it reads `render.yaml`), or New → Web Service with build `npm install` and start `npm run realtime`. Set:
   - `JWT_SECRET` = **the same value as on Vercel**
   - `CLIENT_ORIGIN` = your site, e.g. `https://glint-elements-jkms.vercel.app`
2. Copy the Render URL (e.g. `https://glint-elements-realtime.onrender.com`).
3. **Vercel** → Project → Settings → Environment Variables → add `REALTIME_URL` = that URL → **Redeploy**.
4. Open the site on two devices, log in as different users, and *Join Online Room* with the same room code. The bottom-right of the arena should read `ROOM ARENA1 · 2 online`.

Notes
- Render's free tier sleeps after ~15 min idle; the first connection can take ~30–60 s ("CONNECTING…"). After 5 s without a server the game puts bots in the arena, and it joins the real room automatically as soon as the server answers.
- Browser ↔ realtime server auth is a short-lived token from `/api/auth/socket-token`, not the login cookie, so it works across domains.
- Rooms hold 16 players. Only whitelisted event types with small numeric payloads are relayed.
- Email + password auth (bcrypt, JWT in httpOnly cookie). Mongoose stores users: email, passwordHash, nickname, best score, kills.
- Gameplay is client-authoritative (each player reports their own hits/hp); the server validates ranges and rate-limits. Fine for friends; add server-side simulation before any competitive/public use.
