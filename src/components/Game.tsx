"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { io, Socket } from "socket.io-client";
import { Engine, W, H } from "@/game/engine";

interface Props { user: { nickname: string; email: string; best: number; kills: number } }
interface Row { nickname: string; best: number; kills: number }

const hueOf = (s: string) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
const STICK_R = 56; // px of drag for full stick

export default function Game({ user }: Props) {
  const router = useRouter();
  const cvRef = useRef<HTMLCanvasElement>(null);
  const engine = useRef<Engine | null>(null);
  const socket = useRef<Socket | null>(null);
  const padRef = useRef<HTMLDivElement>(null);
  const nubRef = useRef<HTMLDivElement>(null);
  const ringRef = useRef<HTMLDivElement>(null);
  const stickId = useRef<number | null>(null);
  const origin = useRef({ x: 0, y: 0 });
  const [playing, setPlaying] = useState(false);
  const [starting, setStarting] = useState(false);
  const [code, setCode] = useState("arena1");
  const [msg, setMsg] = useState("");
  const [board, setBoard] = useState<Row[]>([]);

  const loadBoard = useCallback(() => {
    fetch("/api/stats").then((r) => r.json()).then(setBoard).catch(() => {});
  }, []);
  useEffect(loadBoard, [loadBoard]);

  const stop = useCallback(() => {
    engine.current?.stop(); engine.current = null;
    socket.current?.disconnect(); socket.current = null;
    setPlaying(false); loadBoard();
  }, [loadBoard]);
  useEffect(() => stop, [stop]);

  async function begin(online: boolean) {
    if (!cvRef.current || starting) return;
    setStarting(true);
    let s: Socket | null = null;
    if (online) {
      setMsg("Connecting…");
      // The site gives us a short-lived token and (if the realtime server is hosted
      // separately, e.g. when the site is on Vercel) that server's address.
      const cfg: { token: string; url: string | null } | null = await fetch("/api/auth/socket-token").then((r) => (r.ok ? r.json() : null)).catch(() => null);
      if (!cfg) { setMsg("Your session expired. Please log in again."); setStarting(false); return; }
      let first = cfg.token;
      s = io(cfg.url || undefined, {
        transports: ["websocket", "polling"],
        // called on every (re)connect so the token never goes stale
        auth: (cb) => {
          if (first) { const t = first; first = ""; cb({ token: t }); return; }
          fetch("/api/auth/socket-token").then((r) => r.json()).then((j) => cb({ token: j.token })).catch(() => cb({}));
        },
        reconnectionDelayMax: 4000,
      });
      socket.current = s;
    }
    engine.current = new Engine(cvRef.current, {
      name: user.nickname,
      hue: hueOf(user.nickname),
      socket: s,
      code: code.toLowerCase().replace(/[^a-z0-9_.-]/g, "").slice(0, 16) || "arena1",
      onStats: (best, kills) => {
        if (best <= 0 && kills <= 0) return;
        fetch("/api/stats", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ best, kills }), keepalive: true }).catch(() => {});
      },
    });
    engine.current.start();
    setPlaying(true); setMsg(""); setStarting(false);
  }

  // ---- touch controls: floating joystick on the pad, plus buttons ----
  const setNub = (dx: number, dy: number, show: boolean) => {
    const r = ringRef.current, n = nubRef.current;
    if (!r || !n) return;
    r.style.display = show ? "block" : "none";
    r.style.left = `${origin.current.x}px`; r.style.top = `${origin.current.y}px`;
    n.style.transform = `translate(${dx}px, ${dy}px)`;
  };
  const padDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (stickId.current !== null) return;
    e.preventDefault();
    stickId.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    const b = e.currentTarget.getBoundingClientRect();
    origin.current = { x: e.clientX - b.left, y: e.clientY - b.top };
    setNub(0, 0, true);
  };
  const padMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (stickId.current !== e.pointerId || !engine.current) return;
    const b = e.currentTarget.getBoundingClientRect();
    let dx = e.clientX - b.left - origin.current.x, dy = e.clientY - b.top - origin.current.y;
    const d = Math.hypot(dx, dy);
    if (d > STICK_R) { dx = (dx / d) * STICK_R; dy = (dy / d) * STICK_R; }
    engine.current.stick = { x: dx / STICK_R, y: dy / STICK_R };
    setNub(dx, dy, true);
  };
  const padUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (stickId.current !== e.pointerId) return;
    stickId.current = null;
    if (engine.current) engine.current.stick = null;
    setNub(0, 0, false);
  };

  const key = (k: string, v: boolean) => () => { if (engine.current) engine.current.keys[k] = v; };
  const btn = (k: string) => ({
    onPointerDown: (e: React.PointerEvent) => { e.preventDefault(); (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); key(k, true)(); if (k === "B0") engine.current?.tap(); },
    onPointerUp: key(k, false), onPointerCancel: key(k, false), onLostPointerCapture: key(k, false),
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  });

  async function logout() {
    stop();
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login"); router.refresh();
  }

  return (
    <div className="wrap">
      <canvas ref={cvRef} width={W} height={H} />
      {playing && (
        <>
          <button className="alt menu" onClick={stop}>Menu</button>
          <div className="deck">
            <div className="pad" ref={padRef} onPointerDown={padDown} onPointerMove={padMove} onPointerUp={padUp} onPointerCancel={padUp} onContextMenu={(e) => e.preventDefault()}>
              <span className="padhint">MOVE</span>
              <div className="ring" ref={ringRef}><div className="nub" ref={nubRef} /></div>
            </div>
            <div className="tb">
              <div className="r">
                <button style={{ background: "#ff7a1a" }} {...btn("B1")}>FIRE</button>
                <button className="alt" {...btn("B2")}>WATER</button>
                <button style={{ background: "#8fd3ff", color: "#012" }} {...btn("B3")}>BOLT</button>
              </div>
              <button className="big" {...btn("B0")}>CABLE</button>
            </div>
          </div>
        </>
      )}
      {!playing && (
        <div className="ov">
          <h1>GLINT ELEMENTS</h1>
          <div className="help">
            Signed in as <b>{user.nickname}</b> · {user.email}<br />
            Best score <b>{Math.round(user.best)}</b> · Kills <b>{user.kills}</b>
          </div>
          <div className="help">
            <b>Cable</b> is unlimited: it fires <b>dead straight</b> where you aim and zips you to the first enemy, pillar or wall it hits. Fire it again mid-zip to chain.<br />
            <b>Fire</b> burns • <b>Water</b> pushes, soaks &amp; extinguishes • <b>Bolt</b> hits wet targets double.<br />
            <b>Desktop:</b> WASD move • Mouse aim • Space/Click cable • Q fire • E water • R bolt<br />
            <b>Phone:</b> drag the MOVE pad to move &amp; aim the cable • buttons on the right
          </div>
          <div className="help rot">Tip: turn your phone sideways for a bigger arena.</div>
          <div className="row">
            <input value={code} maxLength={16} onChange={(e) => setCode(e.target.value)} placeholder="Room code" />
            <button onClick={() => begin(true)} disabled={starting}>Join Online Room</button>
            <button className="alt" onClick={() => begin(false)} disabled={starting}>Solo vs Bots</button>
          </div>
          <div className="help" style={{ opacity: 0.7 }}>{msg || "Everyone who joins the same room code plays together."}</div>
          {board.length > 0 && (
            <div className="lb">
              <b>Leaderboard</b>
              {board.map((r, i) => (<div key={i}><span>{i + 1}. {r.nickname}</span><span>{Math.round(r.best)}</span></div>))}
            </div>
          )}
          <button className="link" style={{ color: "#fff" }} onClick={logout}>Log out</button>
        </div>
      )}
    </div>
  );
}
