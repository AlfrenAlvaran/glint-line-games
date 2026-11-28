import type { Socket } from "socket.io-client";

export const W = 960;
export const H = 600;

const PIL = [
  { x: 300, y: 200, r: 38 }, { x: 660, y: 200, r: 38 },
  { x: 300, y: 400, r: 38 }, { x: 660, y: 400, r: 38 },
  { x: 480, y: 300, r: 54 },
];
// Cable tuning (Fanny-style: unlimited, straight, chainable)
const CABLE_RANGE = 540;   // how far the straight cable shoots
const CABLE_SPEED = 1500;  // px/s while riding the cable
const CABLE_GAP = 0.1;     // seconds between cables (anti-spam only; there is no energy cost)
const CABLE_HIT_R = 34;    // how fat the cable is when it checks for an enemy
const BODY_R = 15;
const R = (a: number, b: number) => a + Math.random() * (b - a);
const hash = (n: number) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
const fold = (v: number, lo: number, hi: number) => { const L = hi - lo, m = ((v - lo) % (2 * L) + 2 * L) % (2 * L); return lo + (m > L ? 2 * L - m : m); };
const col = (h: number) => `hsl(${h},95%,62%)`;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

interface Part { x: number; y: number; vx: number; vy: number; l: number; m: number; c: string; s: number }
interface Fire { id: string; x: number; y: number; vx: number; vy: number; l: number; o: string }
interface Wave { id: string; x: number; y: number; r: number; o: string; hit: boolean; hd: Record<string, boolean> }
interface Arc { x1: number; y1: number; x2: number; y2: number; l: number }
interface Trail { x: number; y: number; t: number }
/** A visible cable: starts at (x1,y1), the player rides it to (x2,y2), it is hooked at (hx,hy). */
interface Cable { x1: number; y1: number; x2: number; y2: number; hx: number; hy: number; age: number; dur: number; mine: boolean }
interface Dummy { peer: string; x: number; y: number; hp: number; vx: number; vy: number; wet: number; burn: number; slow: number; rt: number; dead: number; tx: number; ty: number; fc: number; dx: number; dy: number }
interface Me {
  x: number; y: number; vx: number; vy: number; hp: number; burn: number; wet: number; slow: number;
  mult: number; multT: number; score: number; cd: number[]; cc: number; zip: null | { x: number; y: number; t: number };
  dead: number; rt: number; flash: number; dx: number; dy: number; trail: Trail[];
}
export interface PState { x: number; y: number; hp: number; b: number; w: number; s: number; m: number; n: string; h: number; d: number; z: number; dx: number; dy: number }
interface Other { peer: string; presence: PState }
interface Msg { peer: string; isMe: boolean }
type Ev = { k: string; [key: string]: any };

export interface EngineOpts {
  name: string;
  hue: number;
  socket: Socket | null;
  code: string;
  onStats: (best: number, newKills: number) => void;
}

export class Engine {
  cv: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  keys: Record<string, boolean> = {};
  /** Virtual joystick from the on-screen pad: x/y in -1..1, or null when not touched. */
  stick: null | { x: number; y: number } = null;
  private o: EngineOpts;
  private me!: Me;
  private myId = "me";
  private clock = 0; // server time offset
  private fire: Fire[] = [];
  private waves: Wave[] = [];
  private parts: Part[] = [];
  private arcs: Arc[] = [];
  private cables: Cable[] = [];
  private dum: Dummy[] = [];
  private peers = new Map<string, PState>();
  private sm = new Map<string, { x: number; y: number; tr: Trail[] }>();
  private ringsGot = new Set<number>();
  private bombsDead = new Set<number>();
  private cnt = 0; private t = 0; private shake = 0; private pp = 0; private saveT = 10;
  private lastHit: string | null = null;
  private killsPending = 0;
  private mouse = { x: W / 2, y: H / 2, t: -9 };
  private latch0 = false; // a cable press that happened between two frames
  private offT = 0; private everUp = false; private netMsg = "";
  private was = [false, false, false, false];
  private raf = 0; private last = 0; private running = false;
  private cleanup: Array<() => void> = [];

  constructor(cv: HTMLCanvasElement, o: EngineOpts) {
    this.cv = cv;
    this.ctx = cv.getContext("2d")!;
    this.o = o;
    this.me = this.mkMe();
  }

  // ---------- lifecycle ----------
  /** Fire the cable on the next frame (used by the on-screen CABLE button). */
  tap() { this.latch0 = true; }

  start() {
    const s = this.o.socket;
    if (s) {
      const join = () => { this.everUp = true; this.offT = 0; this.dum = []; s.emit("join", { code: this.o.code }); };
      s.on("welcome", (p: { id: string; time: number }) => { this.myId = p.id; this.clock = p.time - Date.now(); });
      s.on("peers", (all: Record<string, PState>) => { this.peers.clear(); for (const id in all) this.peers.set(id, all[id]); });
      s.on("pres", (p: { id: string; state: PState }) => this.peers.set(p.id, p.state));
      s.on("left", (id: string) => { this.peers.delete(id); this.sm.delete(id); });
      s.on("ev", (p: { from: string; data: Ev }) => this.handle(p.data, { peer: p.from, isMe: p.from === this.myId }));
      s.on("full", () => { this.netMsg = "ROOM FULL"; });
      s.on("connect_error", (e: Error) => { this.netMsg = e.message === "unauthorized" ? "SESSION EXPIRED · RELOAD" : ""; });
      s.on("disconnect", () => { this.peers.clear(); this.sm.clear(); });
      s.on("connect", join); // also re-joins the room after a dropped connection
      if (s.connected) join();
    } else {
      for (let i = 0; i < 3; i++) this.dum.push(this.mkDum(i));
    }
    this.bind();
    this.running = true;
    this.last = performance.now();
    const loop = (n: number) => {
      if (!this.running) return;
      const dt = Math.min(0.033, (n - this.last) / 1000);
      this.last = n;
      this.step(dt);
      this.draw();
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
    this.flushStats();
    this.cleanup.forEach((f) => f());
    this.cleanup = [];
    const s = this.o.socket;
    if (s) { for (const e of ["welcome", "peers", "pres", "left", "ev", "full", "disconnect", "connect", "connect_error"]) s.off(e); }
  }

  private flushStats() {
    this.o.onStats(Math.round(this.me.score), this.killsPending);
    this.killsPending = 0;
  }

  private bind() {
    const add = <K extends keyof WindowEventMap>(t: K, f: (e: WindowEventMap[K]) => void) => {
      window.addEventListener(t, f as EventListener);
      this.cleanup.push(() => window.removeEventListener(t, f as EventListener));
    };
    const ptr = (e: PointerEvent) => {
      const b = this.cv.getBoundingClientRect();
      return { x: ((e.clientX - b.left) * W) / b.width, y: ((e.clientY - b.top) * H) / b.height };
    };
    add("keydown", (e) => {
      if (["Space", "ArrowUp", "ArrowDown"].includes(e.code) && (e.target as HTMLElement).tagName !== "INPUT") e.preventDefault();
      if (e.code === "Space" && !e.repeat && (e.target as HTMLElement).tagName !== "INPUT") this.latch0 = true;
      this.keys[e.code] = true;
    });
    add("keyup", (e) => { this.keys[e.code] = false; });
    // Mouse only: touch is handled by the on-screen pad + buttons (see Game.tsx).
    const mv = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      const p = ptr(e);
      this.mouse = { x: p.x, y: p.y, t: this.t };
    };
    const dn = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      const p = ptr(e);
      this.mouse = { x: p.x, y: p.y, t: this.t }; this.keys.Click = true; this.latch0 = true;
    };
    const up = (e: PointerEvent) => { if (e.pointerType === "mouse") this.keys.Click = false; };
    this.cv.addEventListener("pointermove", mv);
    this.cv.addEventListener("pointerdown", dn);
    this.cleanup.push(() => { this.cv.removeEventListener("pointermove", mv); this.cv.removeEventListener("pointerdown", dn); });
    add("pointerup", up);
    add("pointercancel", up);
  }

  // ---------- helpers ----------
  private now() { return Date.now() + this.clock; }
  private mkMe(): Me {
    return { x: R(80, W - 80), y: R(60, H - 60), vx: 0, vy: 0, hp: 100, burn: 0, wet: 0, slow: 0, mult: 1, multT: 0, score: 0, cd: [0, 0, 0], cc: 0, zip: null, dead: 0, rt: 0, flash: 0, dx: 1, dy: 0, trail: [] };
  }
  private mkDum(i: number): Dummy {
    return { peer: "bot:" + i, x: R(80, W - 80), y: R(60, H - 60), hp: 60, vx: 0, vy: 0, wet: 0, burn: 0, slow: 0, rt: 0, dead: 0, tx: R(60, W - 60), ty: R(60, H - 60), fc: R(1, 3), dx: 1, dy: 0 };
  }
  private burst(x: number, y: number, c: string, n: number, sp: number, l: number) {
    for (let i = 0; i < n; i++) {
      const a = R(0, 6.28), s = R(0.2, 1) * sp;
      this.parts.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, l: R(0.4, 1) * l, m: l, c, s: R(1.5, 4) });
    }
  }
  private send(ev: Ev) {
    const s = this.o.socket;
    if (s && s.connected) s.emit("ev", ev);
    else this.handle(ev, { peer: "me", isMe: true });
  }
  private others(): Other[] {
    const list: Other[] = [];
    this.peers.forEach((p, id) => { if (id !== this.myId && !p.d) list.push({ peer: id, presence: p }); });
    for (const d of this.dum) if (!d.dead) list.push({ peer: d.peer, presence: { x: d.x, y: d.y, hp: d.hp, n: "Bot", h: 350, b: d.burn > 0 ? 1 : 0, w: d.wet > 0 ? 1 : 0, dx: d.dx, dy: d.dy, s: 0, m: 1, d: 0, z: 0 } });
    return list;
  }
  private nearest(): { x: number; y: number; peer: string } | null {
    let b: { x: number; y: number; peer: string } | null = null, bd = 1e9;
    for (const p of this.others()) {
      const s = this.sm.get(p.peer) || p.presence, d = Math.hypot(s.x - this.me.x, s.y - this.me.y);
      if (d < bd) { bd = d; b = { x: s.x, y: s.y, peer: p.peer }; }
    }
    return b;
  }
  private aimDir(): [number, number] {
    const me = this.me, en = this.nearest();
    if (this.t - this.mouse.t < 4) { const d = Math.hypot(this.mouse.x - me.x, this.mouse.y - me.y) || 1; return [(this.mouse.x - me.x) / d, (this.mouse.y - me.y) / d]; }
    const st = this.stick;
    if (st && Math.hypot(st.x, st.y) > 0.25) { const d = Math.hypot(st.x, st.y); return [st.x / d, st.y / d]; }
    if (en) { const d = Math.hypot(en.x - me.x, en.y - me.y) || 1; return [(en.x - me.x) / d, (en.y - me.y) / d]; }
    return [me.dx, me.dy];
  }

  // ---------- combat ----------
  private hurt(d: number, from: string | null) {
    const me = this.me;
    if (me.dead) return;
    me.hp -= d; me.flash = 0.15; this.lastHit = from; this.shake = Math.max(this.shake, 6);
    this.send({ k: "hit", to: from, d });
    if (me.hp <= 0) {
      me.dead = 1; me.rt = 3; me.burn = 0;
      this.burst(me.x, me.y, col(this.o.hue), 70, 400, 1.1); this.shake = 16;
      this.send({ k: "kill", to: from });
    }
  }
  private hitD(d: Dummy, n: number) {
    const me = this.me;
    d.hp -= n; me.score += n * me.mult; me.multT = 6;
    this.burst(d.x, d.y, "#fff", 10, 200, 0.4);
    if (d.hp <= 0 && !d.dead) {
      d.dead = 1; d.rt = 3; d.burn = 0;
      this.burst(d.x, d.y, "#ff8fb0", 60, 380, 1);
      me.score += 50; this.killsPending++; me.hp = Math.min(100, me.hp + 20);
    }
  }
  private handle(ev: Ev, m: Msg) {
    const o = m.peer, me = this.me;
    switch (ev.k) {
      case "fire": this.fire.push({ id: o + ev.i, x: ev.x, y: ev.y, vx: ev.vx, vy: ev.vy, l: 2, o }); break;
      case "x": this.fire = this.fire.filter((f) => f.id !== ev.id); break;
      case "wave": this.waves.push({ id: o + ev.i, x: ev.x, y: ev.y, r: 10, o, hit: false, hd: {} }); break;
      case "bolt":
        this.arcs.push({ x1: ev.x1, y1: ev.y1, x2: ev.x2, y2: ev.y2, l: 0.25 });
        this.burst(ev.x2, ev.y2, "#bfe9ff", 16, 200, 0.5);
        if (ev.tp === this.myId && !me.dead) this.hurt(me.wet > 0 ? 22 : 11, o);
        else if (m.isMe) { const d = this.dum.find((q) => q.peer === ev.tp); if (d) this.hitD(d, d.wet > 0 ? 22 : 11); }
        break;
      case "zip": {
        // someone (maybe me) shot a cable: draw it, and apply the hit if it found a player/bot
        if (!m.isMe) this.addCable(ev.x1, ev.y1, ev.x2, ev.y2, ev.hx ?? ev.x2, ev.hy ?? ev.y2, false); // mine was drawn when I fired
        if (ev.tp) {
          if (ev.tp === this.myId && !me.dead) { this.hurt(20, o); this.burst(me.x, me.y, "#fff", 20, 300, 0.5); me.vx += (ev.x2 - ev.x1) * 2; me.vy += (ev.y2 - ev.y1) * 2; }
          else if (m.isMe) { const d = this.dum.find((q) => q.peer === ev.tp); if (d) { this.hitD(d, 20); d.vx += (d.x - ev.x1) * 3; d.vy += (d.y - ev.y1) * 3; } }
        }
        break;
      }
      case "hit": if (ev.to === this.myId) { me.score += ev.d * me.mult; me.multT = 6; } break;
      case "kill": if (ev.to === this.myId) { me.score += 50; me.hp = Math.min(100, me.hp + 20); this.killsPending++; } break;
      case "ring": this.ringsGot.add(ev.s); break;
      case "bomb": this.bombsDead.add(ev.b); if (ev.x != null) this.burst(ev.x, ev.y, "#ff9a3d", 30, 300, 0.7); break;
    }
  }
  private addCable(x1: number, y1: number, x2: number, y2: number, hx: number, hy: number, mine: boolean) {
    this.cables.push({ x1, y1, x2, y2, hx, hy, age: 0, dur: Math.max(0.08, Math.hypot(x2 - x1, y2 - y1) / CABLE_SPEED), mine });
    if (this.cables.length > 40) this.cables.shift();
  }
  /** First point along the ray (ox,oy)+u*t that enters a circle of radius r, or null. */
  private rayCircle(ox: number, oy: number, ux: number, uy: number, cx: number, cy: number, r: number): number | null {
    const fx = ox - cx, fy = oy - cy, b = fx * ux + fy * uy, c = fx * fx + fy * fy - r * r;
    if (c <= 0) return 0; // already inside
    const disc = b * b - c;
    if (disc < 0) return null;
    const t = -b - Math.sqrt(disc);
    return t >= 0 ? t : null;
  }
  /**
   * Fanny-style steel cable: fires dead straight along the aim direction and pulls you to
   * whatever it hits first (enemy, pillar or wall), or to full length if it hits nothing.
   * Unlimited: no energy, no cooldown beyond a tiny anti-spam gap, and it can be re-fired
   * while you are still riding the previous cable to chain zips.
   */
  private cable() {
    const me = this.me, [ux, uy] = this.aimDir();
    me.dx = ux; me.dy = uy;
    let t = CABLE_RANGE, kind: "free" | "wall" | "pillar" | "enemy" = "free", tp = "";
    // walls: the player's centre may go as far as 16px from the edge
    const wx = ux > 0 ? (W - 16 - me.x) / ux : ux < 0 ? (16 - me.x) / ux : Infinity;
    const wy = uy > 0 ? (H - 16 - me.y) / uy : uy < 0 ? (16 - me.y) / uy : Infinity;
    const tw = Math.max(0, Math.min(wx, wy));
    if (tw < t) { t = tw; kind = "wall"; }
    for (const p of PIL) { const h = this.rayCircle(me.x, me.y, ux, uy, p.x, p.y, p.r + BODY_R); if (h !== null && h < t) { t = h; kind = "pillar"; } }
    let ex = 0, ey = 0;
    for (const o of this.others()) {
      const s = this.sm.get(o.peer) || o.presence;
      const h = this.rayCircle(me.x, me.y, ux, uy, s.x, s.y, CABLE_HIT_R);
      if (h !== null && h < t) { t = h; kind = "enemy"; tp = o.peer; ex = s.x; ey = s.y; }
    }
    const x2 = me.x + ux * t, y2 = me.y + uy * t;
    // where the hook visibly bites: the enemy's centre, or just past the stop point on terrain
    const hx = kind === "enemy" ? ex : kind === "free" ? x2 : x2 + ux * BODY_R;
    const hy = kind === "enemy" ? ey : kind === "free" ? y2 : y2 + uy * BODY_R;
    const dist = Math.hypot(x2 - me.x, y2 - me.y);
    me.cc = CABLE_GAP;
    this.addCable(me.x, me.y, x2, y2, hx, hy, true);
    if (dist > 6) me.zip = { x: x2, y: y2, t: dist / CABLE_SPEED + 0.15 };
    if (kind === "enemy") this.burst(ex, ey, "#ff4d6a", 14, 220, 0.5);
    else if (kind !== "free") this.burst(hx, hy, "#fff3a0", 8, 160, 0.35);
    this.send({ k: "zip", x1: Math.round(me.x), y1: Math.round(me.y), x2: Math.round(x2), y2: Math.round(y2), hx: Math.round(hx), hy: Math.round(hy), tp });
  }
  private skill(i: number) {
    const me = this.me;
    if (me.dead) return;
    const [ux, uy] = this.aimDir();
    me.dx = ux; me.dy = uy;
    if (i === 0) { if (me.cc > 0) return; this.cable(); }
    if (i === 1) { if (me.cd[0] > 0) return; me.cd[0] = 0.5; this.send({ k: "fire", i: ++this.cnt, x: me.x + ux * 20, y: me.y + uy * 20, vx: ux * 540, vy: uy * 540 }); }
    if (i === 2) { if (me.cd[1] > 0) return; me.cd[1] = 1.8; this.send({ k: "wave", i: ++this.cnt, x: me.x, y: me.y }); }
    if (i === 3) {
      if (me.cd[2] > 0) return;
      const e = this.nearest();
      if (e && Math.hypot(e.x - me.x, e.y - me.y) < 340) { me.cd[2] = 2.4; this.send({ k: "bolt", tp: e.peer, x1: me.x, y1: me.y, x2: e.x, y2: e.y }); }
      else me.cd[2] = 0.4;
    }
  }

  // ---------- simulation ----------
  private bombAt(b: number, now: number) {
    const a = (now - b * 2200) / 1000, e = hash(b * 3) < 0.5;
    return { x: (e ? -20 : W + 20) + (e ? 1 : -1) * (60 + hash(b * 5) * 60) * a, y: fold(40 + hash(b * 7) * (H - 80) + (hash(b * 11) - 0.5) * 60 * a, 24, H - 24) };
  }
  private stepDum(dt: number) {
    const me = this.me;
    for (const d of this.dum) {
      if (d.dead) { d.rt -= dt; if (d.rt <= 0) Object.assign(d, this.mkDum(+d.peer.slice(4))); continue; }
      const ex = d.tx - d.x, ey = d.ty - d.y, ed = Math.hypot(ex, ey);
      if (ed < 24) { d.tx = R(60, W - 60); d.ty = R(60, H - 60); }
      const sp = d.slow > 0 ? 60 : 130;
      d.x += ((ex / (ed || 1)) * sp + d.vx) * dt; d.y += ((ey / (ed || 1)) * sp + d.vy) * dt;
      d.vx -= d.vx * Math.min(1, dt * 5); d.vy -= d.vy * Math.min(1, dt * 5);
      for (const p of PIL) { const ax = d.x - p.x, ay = d.y - p.y, ad = Math.hypot(ax, ay), mn = p.r + 15; if (ad < mn) { d.x = p.x + (ax / (ad || 1)) * mn; d.y = p.y + (ay / (ad || 1)) * mn; } }
      d.x = clamp(d.x, 16, W - 16); d.y = clamp(d.y, 16, H - 16);
      d.wet = Math.max(0, d.wet - dt); d.slow = Math.max(0, d.slow - dt);
      if (d.burn > 0) { d.burn -= dt; this.hitD(d, 4 * dt); if (Math.random() < 0.5) this.parts.push({ x: d.x + R(-8, 8), y: d.y + R(-8, 8), vx: 0, vy: R(-90, -30), l: 0.5, m: 0.5, c: "#ff9a3d", s: R(2, 5) }); }
      d.fc -= dt;
      const md = Math.hypot(me.x - d.x, me.y - d.y) || 1;
      d.dx = (me.x - d.x) / md; d.dy = (me.y - d.y) / md;
      if (d.fc <= 0 && !me.dead && md < 520) { d.fc = R(1.6, 3.2); this.fire.push({ id: d.peer + ++this.cnt, x: d.x + d.dx * 20, y: d.y + d.dy * 20, vx: d.dx * 420, vy: d.dy * 420, l: 2, o: d.peer }); }
    }
  }
  private step(dt: number) {
    const me = this.me, k = this.keys, now = this.now();
    this.t += dt; this.shake *= 0.85;
    if (me.dead) { me.rt -= dt; if (me.rt <= 0) { const n = this.mkMe(); Object.assign(me, { x: n.x, y: n.y, hp: 100, dead: 0, wet: 0, burn: 0, mult: 1, vx: 0, vy: 0, zip: null }); } }
    let mx = (k.KeyD ? 1 : 0) - (k.KeyA ? 1 : 0), my = (k.KeyS ? 1 : 0) - (k.KeyW ? 1 : 0);
    const st = this.stick;
    if (st) { const d = Math.hypot(st.x, st.y); if (d > 0.2) { mx = st.x / d; my = st.y / d; } }
    const inp = [k.Space || k.Click || k.B0, k.KeyQ || k.B1, k.KeyE || k.B2, k.KeyR || k.B3].map(Boolean);
    if ((inp[0] && !this.was[0]) || this.latch0) this.skill(0);
    this.latch0 = false;
    for (let i = 1; i < 4; i++) if (inp[i]) this.skill(i);
    this.was = inp;
    if (!me.dead) {
      if (me.zip) {
        const z = me.zip, dx = z.x - me.x, dy = z.y - me.y, d = Math.hypot(dx, dy);
        z.t -= dt;
        if (d < 6 || z.t <= 0) { me.zip = null; me.vx = (dx / (d || 1)) * 260; me.vy = (dy / (d || 1)) * 260; this.burst(me.x, me.y, "#ffe96b", 12, 180, 0.4); }
        else { const s = Math.min(d, CABLE_SPEED * dt); me.x += (dx / d) * s; me.y += (dy / d) * s; me.vx = 0; me.vy = 0; }
      } else {
        const m = Math.hypot(mx, my) || 1, sp = me.slow > 0 ? 150 : 290;
        const tvx = mx || my ? (mx / m) * sp : 0, tvy = mx || my ? (my / m) * sp : 0;
        me.vx += (tvx - me.vx) * Math.min(1, dt * 9); me.vy += (tvy - me.vy) * Math.min(1, dt * 9);
        me.x += me.vx * dt; me.y += me.vy * dt;
        if (mx || my) { me.dx = mx / m; me.dy = my / m; }
        for (const p of PIL) { const dx = me.x - p.x, dy = me.y - p.y, d = Math.hypot(dx, dy), mn = p.r + 15; if (d < mn) { me.x = p.x + (dx / (d || 1)) * mn; me.y = p.y + (dy / (d || 1)) * mn; } }
        me.x = clamp(me.x, 16, W - 16); me.y = clamp(me.y, 16, H - 16);
      }
      me.cc = Math.max(0, me.cc - dt);
      me.cd = me.cd.map((v) => Math.max(0, v - dt));
      me.wet = Math.max(0, me.wet - dt); me.slow = Math.max(0, me.slow - dt); me.flash = Math.max(0, me.flash - dt);
      if (me.multT > 0) { me.multT -= dt; if (me.multT <= 0) me.mult = 1; }
      if (me.burn > 0) {
        me.burn -= dt; me.hp -= 4 * dt;
        if (Math.random() < 0.6) this.parts.push({ x: me.x + R(-8, 8), y: me.y + R(-8, 8), vx: R(-20, 20), vy: R(-90, -30), l: 0.5, m: 0.5, c: Math.random() < 0.5 ? "#ff7a1a" : "#ffd24a", s: R(2, 5) });
        if (me.hp <= 0) this.hurt(0.01, this.lastHit);
      }
      me.trail.push({ x: me.x, y: me.y, t: 0 });
    }
    me.trail.forEach((q) => (q.t += dt));
    while (me.trail.length && me.trail[0].t > 1) me.trail.shift();

    // rings & bombs (deterministic from the shared server clock)
    const cs = Math.floor(now / 1400), cb = Math.floor(now / 2200);
    if (!me.dead) {
      for (let s = cs - 6; s <= cs; s++) {
        if (this.ringsGot.has(s)) continue;
        const rx = 60 + hash(s) * (W - 120), ry = 60 + hash(s + 0.5) * (H - 120);
        if (Math.hypot(rx - me.x, ry - me.y) < 30) { this.ringsGot.add(s); this.send({ k: "ring", s }); me.mult = Math.min(8, me.mult + 1); me.multT = 6; me.score += 10 * me.mult; me.hp = Math.min(100, me.hp + 4); this.burst(rx, ry, col(this.o.hue), 24, 200, 0.7); }
      }
      for (let b = cb - 8; b <= cb; b++) {
        if (this.bombsDead.has(b)) continue;
        const p = this.bombAt(b, now);
        if (p.x < -40 || p.x > W + 40) continue;
        if (Math.hypot(p.x - me.x, p.y - me.y) < 28) { this.bombsDead.add(b); this.send({ k: "bomb", b, x: p.x, y: p.y }); this.hurt(14, null); me.mult = 1; me.multT = 0; me.vx += (me.x - p.x) * 6; me.vy += (me.y - p.y) * 6; }
      }
    }
    // fireballs
    for (let i = this.fire.length - 1; i >= 0; i--) {
      const f = this.fire[i];
      f.x += f.vx * dt; f.y += f.vy * dt; f.l -= dt;
      this.parts.push({ x: f.x, y: f.y, vx: R(-30, 30), vy: R(-30, 30), l: 0.35, m: 0.35, c: Math.random() < 0.5 ? "#ff5a1a" : "#ffd24a", s: R(3, 7) });
      let dead = f.l <= 0 || f.x < 0 || f.x > W || f.y < 0 || f.y > H;
      if (!dead) for (const p of PIL) if (Math.hypot(f.x - p.x, f.y - p.y) < p.r) { dead = true; this.burst(f.x, f.y, "#ff7a1a", 8, 150, 0.4); }
      if (!dead && f.o !== this.myId && !me.dead && Math.hypot(me.x - f.x, me.y - f.y) < 22) {
        if (me.wet > 0) { me.wet = 0; this.burst(me.x, me.y, "#e6eef5", 24, 150, 0.8); this.hurt(6, f.o); } else { this.hurt(12, f.o); me.burn = 3; }
        this.burst(f.x, f.y, "#ff7a1a", 24, 240, 0.6); this.send({ k: "x", id: f.id }); dead = true;
      }
      if (!dead && f.o === this.myId) {
        for (const d of this.dum) if (!d.dead && Math.hypot(d.x - f.x, d.y - f.y) < 22) { if (d.wet > 0) { d.wet = 0; this.hitD(d, 6); } else { this.hitD(d, 12); d.burn = 3; } this.burst(f.x, f.y, "#ff7a1a", 24, 240, 0.6); dead = true; break; }
      }
      if (!dead && f.o === this.myId) {
        for (let b = cb - 8; b <= cb; b++) { if (this.bombsDead.has(b)) continue; const p = this.bombAt(b, now); if (Math.hypot(p.x - f.x, p.y - f.y) < 24) { this.bombsDead.add(b); this.send({ k: "bomb", b, x: p.x, y: p.y }); dead = true; break; } }
      }
      if (dead) this.fire.splice(i, 1);
    }
    // waves
    for (let i = this.waves.length - 1; i >= 0; i--) {
      const w = this.waves[i];
      w.r += 380 * dt;
      for (let q = 0; q < 3; q++) { const a = R(0, 6.28); this.parts.push({ x: w.x + Math.cos(a) * w.r, y: w.y + Math.sin(a) * w.r, vx: Math.cos(a) * 40, vy: Math.sin(a) * 40, l: 0.3, m: 0.3, c: "#4db8ff", s: 3 }); }
      for (let j = this.fire.length - 1; j >= 0; j--) { const f = this.fire[j]; if (f.o !== w.o && Math.abs(Math.hypot(f.x - w.x, f.y - w.y) - w.r) < 18) { this.burst(f.x, f.y, "#e6eef5", 18, 140, 0.6); this.fire.splice(j, 1); } }
      const ring = Math.abs(Math.hypot(me.x - w.x, me.y - w.y) - w.r);
      if (!me.dead && ring < 22) {
        if (w.o === this.myId) { if (me.burn > 0) { me.burn = 0; this.burst(me.x, me.y, "#e6eef5", 14, 100, 0.6); } }
        else if (!w.hit) { w.hit = true; const d = Math.hypot(me.x - w.x, me.y - w.y) || 1; me.vx += ((me.x - w.x) / d) * 700; me.vy += ((me.y - w.y) / d) * 700; me.wet = 5; me.slow = 2.5; if (me.burn > 0) { me.burn = 0; this.burst(me.x, me.y, "#e6eef5", 20, 150, 0.7); } this.hurt(6, w.o); }
      }
      if (w.o === this.myId) for (const d of this.dum) {
        if (!d.dead && !w.hd[d.peer] && Math.abs(Math.hypot(d.x - w.x, d.y - w.y) - w.r) < 22) {
          w.hd[d.peer] = true; const q = Math.hypot(d.x - w.x, d.y - w.y) || 1;
          d.vx = ((d.x - w.x) / q) * 700; d.vy = ((d.y - w.y) / q) * 700; d.wet = 5; d.slow = 2.5; d.burn = 0; this.hitD(d, 6);
        }
      }
      if (w.r > 360) this.waves.splice(i, 1);
    }
    for (let i = this.cables.length - 1; i >= 0; i--) { this.cables[i].age += dt; if (this.cables[i].age > this.cables[i].dur + 0.45) this.cables.splice(i, 1); }
    for (let i = this.arcs.length - 1; i >= 0; i--) { this.arcs[i].l -= dt; if (this.arcs[i].l <= 0) this.arcs.splice(i, 1); }
    for (let i = this.parts.length - 1; i >= 0; i--) { const q = this.parts[i]; q.x += q.vx * dt; q.y += q.vy * dt; q.vx *= 0.98; q.vy *= 0.98; q.l -= dt; if (q.l <= 0) this.parts.splice(i, 1); }

    {
      const sk = this.o.socket;
      if (sk && !sk.connected) { this.offT += dt; if (this.offT > 5 && !this.dum.length) for (let i = 0; i < 3; i++) this.dum.push(this.mkDum(i)); }
      else if (sk) this.offT = 0;
    }
    this.stepDum(dt);
    this.saveT -= dt;
    if (this.saveT <= 0) { this.saveT = 10; this.flushStats(); }

    // presence → server
    this.pp -= dt;
    const s = this.o.socket;
    if (s && s.connected && this.pp <= 0) {
      this.pp = 0.05;
      s.volatile.emit("pres", { x: Math.round(me.x), y: Math.round(me.y), hp: Math.round(me.hp), b: me.burn > 0 ? 1 : 0, w: me.wet > 0 ? 1 : 0, s: Math.round(me.score), m: me.mult, h: this.o.hue, d: me.dead ? 1 : 0, z: me.zip ? 1 : 0, dx: +me.dx.toFixed(2), dy: +me.dy.toFixed(2) });
    }
    // smooth remote players + trails
    const seen = new Set<string>();
    for (const p of this.others()) {
      seen.add(p.peer);
      let sm = this.sm.get(p.peer);
      if (!sm) { sm = { x: p.presence.x, y: p.presence.y, tr: [] }; this.sm.set(p.peer, sm); }
      sm.x += (p.presence.x - sm.x) * Math.min(1, dt * 14); sm.y += (p.presence.y - sm.y) * Math.min(1, dt * 14);
      sm.tr.push({ x: sm.x, y: sm.y, t: 0 }); sm.tr.forEach((q) => (q.t += dt));
      while (sm.tr.length && sm.tr[0].t > 1) sm.tr.shift();
    }
    this.sm.forEach((_, id) => { if (!seen.has(id)) this.sm.delete(id); });
  }

  // ---------- drawing ----------
  private glow(tr: Trail[], c: string) {
    const ctx = this.ctx;
    if (tr.length < 2) return;
    ctx.shadowColor = c; ctx.shadowBlur = 14;
    for (let i = 1; i < tr.length; i++) {
      const a = tr[i - 1], b = tr[i], al = Math.max(0, 1 - b.t);
      ctx.strokeStyle = c; ctx.globalAlpha = al * 0.9; ctx.lineWidth = 2 + al * 5;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
  private orb(x: number, y: number, c: string, flash: boolean, burn: number, wet: number, dx: number, dy: number, nm: string) {
    const ctx = this.ctx;
    ctx.save(); ctx.shadowColor = burn ? "#ff7a1a" : wet ? "#4db8ff" : c; ctx.shadowBlur = 24;
    ctx.fillStyle = flash ? "#ffd0d0" : "#fff"; ctx.beginPath(); ctx.arc(x, y, 15, 0, 6.28); ctx.fill(); ctx.restore();
    const d = Math.hypot(dx, dy) || 1;
    ctx.strokeStyle = "rgba(255,255,255,.6)"; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x + (dx / d) * 20, y + (dy / d) * 20); ctx.lineTo(x + (dx / d) * 30, y + (dy / d) * 30); ctx.stroke();
    if (wet) { ctx.strokeStyle = "#4db8ff"; ctx.beginPath(); ctx.arc(x, y, 21, 0, 6.28); ctx.stroke(); }
    if (nm) { ctx.strokeStyle = "#ff4d6a"; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, 25, 0, 6.28); ctx.stroke(); }
    ctx.fillStyle = "#fff"; ctx.font = "bold 12px system-ui"; ctx.textAlign = "center"; ctx.fillText(nm, x, y - 30);
  }
  private draw() {
    const ctx = this.ctx, me = this.me, now = this.now();
    ctx.save(); ctx.fillStyle = "#000"; ctx.fillRect(0, 0, W, H);
    if (this.shake > 0.5) ctx.translate(R(-this.shake, this.shake), R(-this.shake, this.shake));
    ctx.strokeStyle = "rgba(120,140,200,.07)"; ctx.lineWidth = 1;
    for (let x = 0; x <= W; x += 40) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
    for (let y = 0; y <= H; y += 40) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
    ctx.strokeStyle = "rgba(140,160,255,.35)"; ctx.lineWidth = 3; ctx.strokeRect(2, 2, W - 4, H - 4);
    for (const p of PIL) {
      const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r * 1.9);
      g.addColorStop(0, "rgba(255,255,255,0)"); g.addColorStop(0.45, "rgba(255,255,255,.3)"); g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, p.r * 1.9, 0, 6.28); ctx.fill();
      ctx.strokeStyle = "#fff"; ctx.lineWidth = 3.5; ctx.beginPath();
      for (let k = 0; k < 8; k++) { const a = (k * Math.PI) / 4, px = p.x + Math.cos(a) * p.r * 1.05, py = p.y + Math.sin(a) * p.r * 1.05; k ? ctx.lineTo(px, py) : ctx.moveTo(px, py); }
      ctx.closePath(); ctx.stroke();
    }
    ctx.globalCompositeOperation = "lighter";
    const cs = Math.floor(now / 1400);
    for (let s = cs - 6; s <= cs; s++) {
      if (this.ringsGot.has(s)) continue;
      const age = (now - s * 1400) / 1000, a = Math.min(1, (9 - age) / 2);
      if (a <= 0) continue;
      ctx.strokeStyle = `rgba(255,230,120,${a})`; ctx.lineWidth = 4; ctx.shadowColor = "#ffd24a"; ctx.shadowBlur = 16;
      ctx.beginPath(); ctx.arc(60 + hash(s) * (W - 120), 60 + hash(s + 0.5) * (H - 120), 18 * (1 + Math.sin(age * 6) * 0.12), 0, 6.28); ctx.stroke();
    }
    for (const w of this.waves) { ctx.strokeStyle = `rgba(77,184,255,${Math.max(0, 1 - w.r / 360)})`; ctx.lineWidth = 8; ctx.shadowColor = "#4db8ff"; ctx.shadowBlur = 22; ctx.beginPath(); ctx.arc(w.x, w.y, w.r, 0, 6.28); ctx.stroke(); }
    for (const a of this.arcs) {
      ctx.strokeStyle = `rgba(214,242,255,${a.l * 4})`; ctx.lineWidth = 3; ctx.shadowColor = "#8fd3ff"; ctx.shadowBlur = 18;
      ctx.beginPath(); ctx.moveTo(a.x1, a.y1);
      for (let s = 1; s < 8; s++) ctx.lineTo(a.x1 + ((a.x2 - a.x1) * s) / 8 + R(-12, 12), a.y1 + ((a.y2 - a.y1) * s) / 8 + R(-12, 12));
      ctx.lineTo(a.x2, a.y2); ctx.stroke();
    }
    // cables: yellow steel lines that retract as the owner rides them, then fade (chains leave a fan of lines)
    for (const c of this.cables) {
      const p = Math.min(1, c.age / c.dur), fade = c.age <= c.dur ? 1 : Math.max(0, 1 - (c.age - c.dur) / 0.3);
      const sx = c.x1 + (c.x2 - c.x1) * p, sy = c.y1 + (c.y2 - c.y1) * p;
      // ghost of the whole line fades slowly, so a chain leaves a fan of cables behind you
      ctx.globalAlpha = 0.4 * Math.max(0, 1 - c.age / (c.dur + 0.45)); ctx.strokeStyle = "#ffe96b"; ctx.lineWidth = 2; ctx.shadowColor = "#ffe96b"; ctx.shadowBlur = 10;
      ctx.beginPath(); ctx.moveTo(c.x1, c.y1); ctx.lineTo(c.hx, c.hy); ctx.stroke();
      ctx.globalAlpha = fade; ctx.strokeStyle = c.mine ? "#fff6b0" : "#ffd95a"; ctx.lineWidth = c.mine ? 3 : 2.5;
      ctx.shadowColor = "#ffe96b"; ctx.shadowBlur = 14;
      ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(c.hx, c.hy); ctx.stroke();
      ctx.shadowBlur = 0; ctx.fillStyle = "#fff6b0"; ctx.beginPath(); ctx.arc(c.hx, c.hy, 4, 0, 6.28); ctx.fill();
    }
    ctx.globalAlpha = 1;
    this.glow(me.trail, col(this.o.hue));
    this.sm.forEach((s) => this.glow(s.tr, "#ff8fb0"));
    ctx.shadowBlur = 0;
    for (const q of this.parts) { ctx.globalAlpha = Math.max(0, q.l / q.m); ctx.fillStyle = q.c; ctx.beginPath(); ctx.arc(q.x, q.y, q.s * (0.4 + (q.l / q.m) * 0.6), 0, 6.28); ctx.fill(); }
    ctx.globalAlpha = 1;
    for (const f of this.fire) {
      const g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, 18);
      g.addColorStop(0, "#fff6c0"); g.addColorStop(0.4, "#ff9a1a"); g.addColorStop(1, "rgba(255,60,0,0)");
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(f.x, f.y, 18, 0, 6.28); ctx.fill();
    }
    ctx.globalCompositeOperation = "source-over";
    const cb = Math.floor(now / 2200);
    for (let b = cb - 8; b <= cb; b++) {
      if (this.bombsDead.has(b)) continue;
      const p = this.bombAt(b, now);
      if (p.x < -40 || p.x > W + 40) continue;
      ctx.fillStyle = "#1b1f2c"; ctx.strokeStyle = "#ff4d4d"; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(p.x, p.y, 14, 0, 6.28); ctx.fill(); ctx.stroke();
      ctx.fillStyle = "#ff4d4d"; ctx.globalAlpha = 0.5 + 0.5 * Math.sin(this.t * 10); ctx.beginPath(); ctx.arc(p.x, p.y, 4, 0, 6.28); ctx.fill(); ctx.globalAlpha = 1;
    }
    for (const p of this.others()) {
      const s = this.sm.get(p.peer) || p.presence, q = p.presence;
      this.orb(s.x, s.y, col(q.h || 200), false, q.b, q.w, q.dx || 1, q.dy || 0, `${q.n || "Player"} ${Math.max(0, q.hp | 0)}`);
    }
    if (!me.dead) this.orb(me.x, me.y, col(this.o.hue), me.flash > 0, me.burn > 0 ? 1 : 0, me.wet > 0 ? 1 : 0, me.dx, me.dy, "");
    ctx.restore();

    // HUD (scaled up when the canvas is shown small, e.g. on a phone, so it stays readable)
    const k = clamp((W / (this.cv.clientWidth || W)) * 0.8, 1, 2);
    ctx.save(); ctx.translate(0, H); ctx.scale(k, k); ctx.textAlign = "left";
    ctx.fillStyle = "rgba(255,255,255,.12)"; ctx.fillRect(16, -56, 220, 12); ctx.fillStyle = col(this.o.hue); ctx.fillRect(16, -56, (220 * Math.max(0, me.hp)) / 100, 12);
    ctx.font = "bold 14px system-ui"; ctx.fillStyle = "#fff";
    ctx.fillText(`${this.o.name}  ${Math.round(me.score)}  x${me.mult}${me.burn > 0 ? " 🔥" : ""}${me.wet > 0 ? " 💧" : ""}`, 16, -66);
    // cable is unlimited, so it gets a badge instead of an energy bar
    ctx.fillStyle = "#ffe96b"; ctx.fillRect(16, -38, 62, 22); ctx.fillStyle = "#000"; ctx.font = "bold 12px system-ui"; ctx.fillText("CABLE ∞", 21, -23);
    const mxs = [0.5, 1.8, 2.4];
    ["Q", "E", "R"].forEach((l, i) => {
      const bx = 86 + i * 30, c = ["#ff7a1a", "#4db8ff", "#d6f2ff"][i], r = me.cd[i] / mxs[i];
      ctx.fillStyle = "rgba(255,255,255,.1)"; ctx.fillRect(bx, -38, 24, 22); ctx.fillStyle = c; ctx.fillRect(bx, -38 + 22 * r, 24, 22 - 22 * r);
      ctx.fillStyle = "#000"; ctx.font = "bold 12px system-ui"; ctx.fillText(l, bx + 8, -22);
    });
    ctx.restore();
    const list = [{ n: this.o.name + " (you)", s: me.score, h: this.o.hue }]
      .concat(this.others().filter((p) => !p.peer.startsWith("bot:")).map((p) => ({ n: p.presence.n || "Player", s: p.presence.s || 0, h: p.presence.h || 200 })))
      .sort((a, b) => b.s - a.s).slice(0, 6);
    ctx.save(); ctx.translate(W, 0); ctx.scale(k, k); ctx.textAlign = "right"; ctx.font = "bold 13px system-ui";
    list.forEach((e, i) => { ctx.fillStyle = col(e.h); ctx.fillText(`${e.n}  ${Math.round(e.s)}`, -14, 24 + i * 18); });
    ctx.restore();
    ctx.save(); ctx.translate(W, H); ctx.scale(k, k); ctx.textAlign = "right"; ctx.font = "12px system-ui";
    const s = this.o.socket, up = !!s && s.connected;
    const status = !s ? "SOLO VS BOTS"
      : up ? `ROOM ${this.o.code.toUpperCase()} · ${this.peers.size + 1} online`
      : this.netMsg ? this.netMsg
      : this.dum.length ? "SERVER OFFLINE · PLAYING VS BOTS" : this.everUp ? "RECONNECTING…" : "CONNECTING…";
    ctx.fillStyle = up ? "rgba(140,255,170,.75)" : "rgba(255,200,120,.85)";
    ctx.fillText(status, -14, -10);
    ctx.restore();
    if (me.dead) { ctx.textAlign = "center"; ctx.fillStyle = "#fff"; ctx.font = "bold 28px system-ui"; ctx.fillText(`Respawning ${Math.ceil(me.rt)}`, W / 2, H / 2); }
  }
}
