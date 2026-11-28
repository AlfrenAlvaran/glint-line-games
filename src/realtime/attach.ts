import type { Server } from "socket.io";
import { verifyToken } from "../lib/jwt";

type State = Record<string, number | string>;

const MAX_PER_ROOM = 16;
// Event kinds the clients are allowed to broadcast.
const KINDS = new Set(["fire", "x", "wave", "bolt", "zip", "hit", "kill", "ring", "bomb"]);

const num = (v: unknown, lo: number, hi: number) => Math.max(lo, Math.min(hi, Number(v) || 0));

/** Keep only small primitive values so a client can't flood the room with junk. */
function cleanEvent(data: Record<string, unknown>): Record<string, number | string> | null {
  if (typeof data.k !== "string" || !KINDS.has(data.k)) return null;
  const out: Record<string, number | string> = {};
  let n = 0;
  for (const key of Object.keys(data)) {
    if (++n > 16) break;
    const v = data[key];
    if (typeof v === "number" && Number.isFinite(v)) out[key] = Math.max(-5000, Math.min(5000, v));
    else if (typeof v === "string") out[key] = v.slice(0, 48);
  }
  if (out.k === "hit") out.d = num(out.d, 0, 30);
  return out;
}

function tokenFrom(socket: { handshake: { auth?: Record<string, unknown>; headers: Record<string, unknown> } }) {
  const a = socket.handshake.auth?.token;
  if (typeof a === "string" && a) return a;
  // Same-origin deployments (custom server on one host) can still use the cookie.
  const m = /(?:^|;\s*)token=([^;]+)/.exec(String(socket.handshake.headers.cookie || ""));
  return m ? decodeURIComponent(m[1]) : "";
}

export function attachRealtime(io: Server) {
  // Only signed-in players can connect (token from /api/auth/socket-token, or the login cookie)
  io.use((socket, next) => {
    const user = verifyToken(tokenFrom(socket as never));
    if (!user) return next(new Error("unauthorized"));
    socket.data.user = user;
    next();
  });

  const rooms = new Map<string, Map<string, State>>();

  io.on("connection", (socket) => {
    let room = "";
    let tokens = 60;
    let last = Date.now();
    const allow = () => {
      const n = Date.now();
      tokens = Math.min(60, tokens + ((n - last) / 1000) * 40);
      last = n;
      return tokens-- >= 1;
    };

    const leave = () => {
      if (!room) return;
      const r = rooms.get(room);
      r?.delete(socket.id);
      if (r && r.size === 0) rooms.delete(room);
      socket.leave(room);
      io.to(room).emit("left", socket.id);
      room = "";
    };

    socket.on("join", (p: { code?: string }) => {
      const code = String(p?.code ?? "arena1").toLowerCase().replace(/[^a-z0-9_.-]/g, "").slice(0, 16) || "arena1";
      const next = "gl-" + code;
      if (next === room) { // re-join after a reconnect hiccup: just resend the roster
        socket.emit("welcome", { id: socket.id, time: Date.now() });
        socket.emit("peers", Object.fromEntries(rooms.get(room)!));
        return;
      }
      if ((rooms.get(next)?.size ?? 0) >= MAX_PER_ROOM) { socket.emit("full", code); return; }
      leave();
      room = next;
      socket.join(room);
      if (!rooms.has(room)) rooms.set(room, new Map());
      socket.emit("welcome", { id: socket.id, time: Date.now() });
      socket.emit("peers", Object.fromEntries(rooms.get(room)!));
    });

    socket.on("pres", (s: State) => {
      if (!room || !s || !allow()) return;
      const state: State = {
        x: num(s.x, 0, 960), y: num(s.y, 0, 600), hp: num(s.hp, -50, 100),
        b: num(s.b, 0, 1), w: num(s.w, 0, 1), s: num(s.s, 0, 1_000_000),
        m: num(s.m, 1, 8), h: num(s.h, 0, 360), d: num(s.d, 0, 1), z: num(s.z, 0, 1),
        dx: num(s.dx, -1, 1), dy: num(s.dy, -1, 1),
        n: String(socket.data.user.nickname).slice(0, 12), // server decides the name
      };
      rooms.get(room)!.set(socket.id, state);
      socket.to(room).volatile.emit("pres", { id: socket.id, state });
    });

    socket.on("ev", (data: Record<string, unknown>) => {
      if (!room || !data || !allow()) return;
      const clean = cleanEvent(data);
      if (clean) io.to(room).emit("ev", { from: socket.id, data: clean });
    });

    socket.on("disconnect", leave);
  });
}
