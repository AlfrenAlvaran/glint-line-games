import { loadEnvConfig } from "@next/env";
loadEnvConfig(process.cwd());

import { createServer } from "http";
import next from "next";
import { Server } from "socket.io";
import { attachRealtime } from "./src/realtime/attach";

// All-in-one server: Next.js + Socket.IO on one host (local dev, or Render/Railway/VPS).
// On Vercel use realtime-server.ts on a separate host instead.
const dev = process.env.NODE_ENV !== "production";
const port = Number(process.env.PORT) || 3000;
const app = next({ dev });
const handle = app.getRequestHandler();

app.prepare().then(() => {
  const http = createServer((req, res) => handle(req, res));
  const io = new Server(http);
  attachRealtime(io);
  http.listen(port, () => console.log(`> Glint Elements on http://localhost:${port}`));
});
