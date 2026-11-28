/**
 * Standalone realtime (Socket.IO) server.
 *
 * Vercel can't hold WebSocket connections, so host THIS file on a long-running Node
 * service (Render / Railway / Fly / a VPS) and keep the website on Vercel.
 *
 *   JWT_SECRET     must be identical to the one on Vercel
 *   CLIENT_ORIGIN  your site, e.g. https://glint-elements-jkms.vercel.app (comma-separate several)
 *   PORT           provided by the host
 */
import { loadEnvConfig } from "@next/env";
loadEnvConfig(process.cwd());

import { createServer } from "http";
import { Server } from "socket.io";
import { attachRealtime } from "./src/realtime/attach";

if (!process.env.JWT_SECRET) {
  console.error("JWT_SECRET is not set (it must match the website's JWT_SECRET).");
  process.exit(1);
}

const port = Number(process.env.PORT) || 4000;
const origins = (process.env.CLIENT_ORIGIN || "").split(",").map((s) => s.trim().replace(/\/$/, "")).filter(Boolean);

const http = createServer((req, res) => {
  if (req.url === "/health" || req.url === "/") {
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end("glint-elements realtime: ok");
    return;
  }
  res.writeHead(404);
  res.end();
});

const io = new Server(http, {
  // Auth is a signed token in the handshake, not cookies, so reflecting any origin is safe;
  // set CLIENT_ORIGIN to lock it to your site anyway.
  cors: { origin: origins.length ? origins : true },
  transports: ["websocket", "polling"],
});
attachRealtime(io);

http.listen(port, () => console.log(`> Glint Elements realtime on :${port}`));
