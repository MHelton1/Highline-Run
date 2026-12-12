// Rival smuggling crews (build 44, Michael asked 2026-12-12 to "lean a bit harder into the smuggling side": rival groups
// and team capture the flag with allies). No rendering (runs in node for tests).
//   Runner:   a computer driver that heads for a point anywhere on the map: a planned cross-country line when the point
//             is far and stays put, straight at it when it is close or moving.
//   CrewRun:  free roam. Two cars of a rival crew haul a crate between two pickups. Ram the crate car to knock the crate
//             loose, drive over it to take it, then deliver it like any load while the crew tries to ram you.
//   Clash:    a team game. Your crew (you and two computer allies) against a rival crew of three, each with a crate at
//             its own pickup. Take theirs home while yours is at home to score; a hard knock makes a carrier drop it.
import { Vehicle, collideCars } from './vehicle.js';
import { buildSpec } from './cars.js';
import { route } from './route.js';
import { HALF } from './terrain.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const angTo = (car, x, z) => { const dx = x - car.pos.x, dz = z - car.pos.z; return Math.atan2(dx * car.fwd.z - dz * car.fwd.x, dx * car.fwd.x + dz * car.fwd.z); };
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

// the crews (original names); paint and trim colours for their cars, a CSS colour for the map
export const CREWS = [
  { id: 'ash', name: 'Ash Hollow crew', paint: 0x2b2f35, trim: 0xe0662a, css: '#e0662a' },
  { id: 'tin', name: 'Tin Kettle gang', paint: 0x6b7c86, trim: 0x62dcea, css: '#62dcea' },
  { id: 'owl', name: 'Night Owl runners', paint: 0x3b2a4a, trim: 0xc58cff, css: '#c58cff' },
];
export const MY_CREW = { id: 'you', name: 'Your crew', paint: 0x2f6fb5, trim: 0xf3efe4, css: '#4d9bff' };
// the computer crews' cars by difficulty (Easy, Moderate, Hard, kid): car, parts, and top cruising speed (m/s)
export const CREW_CARS = [
  { car: 'buggy', up: [0, 0, 0, 0], vmax: 22 },
  { car: 'buggy', up: [1, 1, 1, 0], vmax: 29 },
  { car: 'trophy', up: [2, 2, 2, 1], vmax: 36 },
  { car: 'buggy', up: [0, 0, 0, 0], vmax: 16 },
];
export const crewSpec = (level) => { const c = CREW_CARS[clamp(level ?? 1, 0, 3)]; const s = buildSpec(c.car, c.up); s.name = 'Crew'; return s; };

// the route grid's cells a car cannot drive through: town buildings and pickup huts (built once per world)
export function routeBlock(world) {
  if (world.routeBlock) return world.routeBlock;
  const n = world.reachN, C = 2 * HALF / n, B = new Uint8Array(n * n);
  const mark = (x, z, r) => { const R = r + C * 0.5; for (let j = Math.floor((z - R + HALF) / C); j <= Math.ceil((z + R + HALF) / C); j++) for (let i = Math.floor((x - R + HALF) / C); i <= Math.ceil((x + R + HALF) / C); i++) { if (i < 0 || j < 0 || i >= n || j >= n) continue; if (Math.hypot(i * C - HALF - x, j * C - HALF - z) < R) B[j * n + i] = 1; } };
  for (const t of world.towns || []) for (const o of t.buildings) mark(o.x, o.z, Math.max(o.w, o.d) * 0.5 + 2);
  for (const s of world.places.sites) if (s.hutX !== undefined) mark(s.hutX, s.hutZ, 3);
  if (world.sea != null) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {   // water (a bridge deck over it is fine)
    const x = i * C - HALF, z = j * C - HALF; if (world.sample(x, z) < world.waterAt(x, z) + 0.2) B[j * n + i] = 1;
  }
  return (world.routeBlock = B);
}

export class Runner {
  constructor(world, spec, vmax = 28) {
    this.world = world; this.car = new Vehicle(world, spec); this.vmax = vmax; this.q = {};
    this.input = { steer: 0, throttle: 0, brake: 0, handbrake: false, analog: true };
    this.path = null; this.k = 1; this.planT = 0; this.stuck = 0; this.slowT = 0; this.bestD = Infinity; this.resets = 0;
  }
  place(x, z, yaw) { this.car.place(x, z, yaw); this.path = null; }
  // drive toward (x, z). opt.stop: slow down and stop there; opt.ram: keep the speed up into a car (lead its motion by vel)
  go(dt, x, z, opt = {}) {
    const c = this.car, inp = this.input, d = Math.hypot(x - c.pos.x, z - c.pos.z);
    this.planT -= dt;
    let tx = x, tz = z;
    if (d > 45 && !opt.vel) {
      const P = this.path, end = P && P[P.length - 1];
      if ((!P || Math.hypot(end.x - x, end.z - z) > 60) && this.planT <= 0) {
        this.planT = 2; this.bestD = Infinity; this.path = route(this.world, { x: c.pos.x, z: c.pos.z }, { x, z }, 0.42, routeBlock(this.world)) || route(this.world, { x: c.pos.x, z: c.pos.z }, { x, z }); this.k = 1;
        const Q = this.path; if (Q) { Q.rest = new Float32Array(Q.length); for (let i = Q.length - 2; i >= 0; i--) Q.rest[i] = Q.rest[i + 1] + Math.hypot(Q[i + 1].x - Q[i].x, Q[i + 1].z - Q[i].z); }
      }
      if (this.path) {
        const Q = this.path; let bd = Infinity, best = this.k;
        for (let i = Math.max(1, this.k - 3); i < Math.min(Q.length, this.k + 30); i++) { const e = (Q[i].x - c.pos.x) ** 2 + (Q[i].z - c.pos.z) ** 2; if (e < bd) { bd = e; best = i; } }
        this.k = best; let j = best; const look = Math.max(14, c.speed * 0.9);
        while (j < Q.length - 1 && Math.hypot(Q[j].x - c.pos.x, Q[j].z - c.pos.z) < look) j++;
        tx = Q[j].x; tz = Q[j].z;
      }
    } else {
      this.path = null;
      if (opt.vel) { const lead = clamp(d / 40, 0, 1); tx += opt.vel.x * lead; tz += opt.vel.z * lead; }
    }
    // a pickup's hut in the way: go round it on the near side (huts stand 9-10 m from the pickup's middle)
    for (const s of this.world.places.sites) {
      if (s.hutX === undefined || Math.abs(s.hutX - c.pos.x) > 70 || Math.abs(s.hutZ - c.pos.z) > 70) continue;
      const ax = c.pos.x, az = c.pos.z, dx = tx - ax, dz = tz - az, L2 = dx * dx + dz * dz || 1;
      const u = clamp(((s.hutX - ax) * dx + (s.hutZ - az) * dz) / L2, 0, 1), px = ax + dx * u - s.hutX, pz = az + dz * u - s.hutZ;
      if (u > 0 && u < 1 && px * px + pz * pz < 36) { const L = Math.sqrt(L2), nx = -dz / L, nz = dx / L, side = px * nx + pz * nz >= 0 ? 1 : -1; tx = s.hutX + nx * side * 8; tz = s.hutZ + nz * side * 8; break; }
    }
    const ang = angTo(c, tx, tz);
    this.world.sample(c.pos.x + c.fwd.x * 8, c.pos.z + c.fwd.z * 8, this.q, c.pos.y);
    let vT = Math.max(7, this.vmax * (1 - (1 - this.q.ny) * 4)) * (Math.abs(ang) > 0.6 ? 0.45 : Math.abs(ang) > 0.3 ? 0.75 : 1);
    if (opt.stop) vT = Math.min(vT, d < 6 ? 0 : Math.max(4, d * 0.45));
    if (opt.ram && d < 30) vT = Math.max(vT, 18);
    // a target behind: turn round in reverse-steer if it is close, otherwise swing round at low speed
    inp.steer = clamp(ang * 2.2, -1, 1); inp.handbrake = false;
    const e = vT - c.speed; inp.throttle = e > 0 ? clamp(e * 0.5, 0.3, 1) : 0; inp.brake = e < -2 ? clamp(-e * 0.3, 0, 1) : 0;
    if (opt.stop && d < 6 && c.speed < 1) { inp.throttle = 0; inp.brake = 0; inp.handbrake = true; }
    // stuck (pinned, circling with no headway, or on its side): put it back down a little further on
    if (!this.gx || Math.hypot(this.gx - x, this.gz - z) > 30) { this.gx = x; this.gz = z; this.bestD = Infinity; }   // a new goal: headway counts afresh
    const P2 = this.path, left = P2 ? P2.rest[this.k] + Math.hypot(P2[this.k].x - c.pos.x, P2[this.k].z - c.pos.z) : d;   // headway: along the planned line when there is one
    if (left < this.bestD - 4) { this.bestD = left; this.slowT = 0; } else this.slowT += dt;
    this.stuck = c.speed < 1.5 && inp.throttle > 0.2 && !(opt.stop && d < 15) && !(opt.vel && d < 9) ? this.stuck + dt : 0;
    if (c.up.y < 0.3) this.upT = (this.upT || 0) + dt; else this.upT = 0;
    const why = this.stuck > 3 ? 'stuck' : this.upT > 1.2 ? 'over' : this.slowT > 9 && d > 25 && !opt.vel ? 'slow' : null;
    if (why) { (this.why = this.why || {})[why] = (this.why[why] || 0) + 1; if (this.log) this.log.push([why, Math.round(c.pos.x), Math.round(c.pos.z), Math.round(d)]); this.unstick(tx, tz); }
    return d;
  }
  unstick(tx, tz) {
    const c = this.car, h = Math.atan2(tx - c.pos.x, tz - c.pos.z), P = this.path;
    if (P && this.k + 2 < P.length) { this.k += 2; const a = P[this.k - 1], b = P[this.k]; c.place(a.x, a.z, Math.atan2(b.x - a.x, b.z - a.z)); }
    else c.place(c.pos.x + Math.sin(h) * 5, c.pos.z + Math.cos(h) * 5, h);
    this.stuck = 0; this.slowT = 0; this.bestD = Infinity; this.resets++;
  }
}

// ---- free roam: a rival crew's run ----
export const CREW_RUN = { first: 45, gapMin: 100, gapMax: 170, near: [250, 950], far: [700, 1600], knock: 4.5, grab: 5.5, giveUp: 480, chaseFor: 90 };
export class CrewRun {
  constructor(world, crew, from, to, spec, vmax) {
    this.world = world; this.crew = crew; this.from = from; this.to = to; this.events = [];
    this.cars = [new Runner(world, spec, vmax), new Runner(world, spec, vmax * 1.05)];
    const h = Math.atan2(to.x - from.x, to.z - from.z);
    this.cars[0].place(from.x + Math.sin(h) * 6, from.z + Math.cos(h) * 6, h);
    this.cars[1].place(from.x - Math.sin(h) * 4, from.z - Math.cos(h) * 4, h);
    this.carrier = this.cars[0]; this.crate = null; this.state = 'haul'; this.t = 0; this.farT = 0; this.hurt = 0;
  }
  emit(type, data = {}) { this.events.push({ type, ...data }); }
  // physics rate: the crew's cars move and meet the player; returns the hardest knock the player took from them
  step(dt, player) {
    let hit = 0;
    for (const r of this.cars) r.car.step(dt, r.input);
    collideCars(this.cars[0].car, this.cars[1].car);
    for (const r of this.cars) {
      const h = collideCars(player, r.car); if (!h) continue; hit = Math.max(hit, h);
      if (r === this.carrier && this.state === 'haul' && h > CREW_RUN.knock) this.drop(r);
    }
    return hit;
  }
  drop(r) { this.crate = { x: r.car.pos.x - r.car.fwd.x * 3, z: r.car.pos.z - r.car.fwd.z * 3, y: r.car.pos.y }; this.carrier = null; this.state = 'loose'; this.emit('crewDrop'); }
  // once a frame. playerHas: the player is carrying the crew's crate (a hijacked load)
  think(dt, player, playerHas) {
    this.t += dt; const P = player.pos;
    if (this.state === 'haul') {
      const c = this.carrier;
      c.go(dt, this.to.x, this.to.z, { stop: true });
      const e = this.cars.find((r) => r !== c), dp = dist(P, c.car.pos);
      if (dp < 70) e.go(dt, P.x, P.z, { vel: player.vel, ram: true }); else e.go(dt, c.car.pos.x - c.car.fwd.x * 14, c.car.pos.z - c.car.fwd.z * 14);
      if (dist(c.car.pos, this.to) < 10) { this.state = 'leave'; this.t = 0; this.emit('crewDelivered', { name: this.to.name }); }
    } else if (this.state === 'loose') {
      for (const r of this.cars) r.go(dt, this.crate.x, this.crate.z, { stop: true });
      if (dist(P, this.crate) < CREW_RUN.grab) { this.state = 'chase'; this.t = 0; this.crate = null; this.emit('crewGrab'); return; }
      const back = this.cars.find((r) => dist(r.car.pos, this.crate) < CREW_RUN.grab);
      if (back) { this.carrier = back; this.crate = null; this.state = 'haul'; this.emit('crewRegrab'); }
    } else if (this.state === 'chase') {
      for (const r of this.cars) r.go(dt, P.x, P.z, { vel: player.vel, ram: true });
      const d = Math.min(...this.cars.map((r) => dist(r.car.pos, P)));
      this.farT = d > CREW_RUN.giveUp ? this.farT + dt : 0;
      if (!playerHas || this.farT > 6 || this.t > CREW_RUN.chaseFor) { this.state = 'leave'; this.t = 0; if (playerHas) this.emit('crewGaveUp'); }
    } else if (this.state === 'leave') {
      for (const r of this.cars) { r.input.throttle = 0; r.input.brake = 0.4; r.input.steer = 0; }
      if (this.t > 4) this.state = 'gone';
    }
  }
  // where the crew is going, for the map
  get target() { return this.state === 'haul' ? this.to : this.crate; }
}

// pick a crew run near the player: a start 250-950 m away and an end 700-1600 m from the start; null if none fits
export function planCrewRun(world, sites, pos, rnd = Math.random) {
  const R = CREW_RUN, from = sites.filter((s) => { const d = dist(s, pos); return d > R.near[0] && d < R.near[1]; });
  for (let n = 0; n < 6 && from.length; n++) {
    const a = from.splice((rnd() * from.length) | 0, 1)[0], to = sites.filter((s) => s !== a && dist(s, a) > R.far[0] && dist(s, a) < R.far[1]);
    if (!to.length) continue;
    return { from: a, to: to[(rnd() * to.length) | 0], crew: CREWS[(rnd() * CREWS.length) | 0] };
  }
  return null;
}

// ---- the team game ----
export const CLASH = { caps: 3, time: 360, grab: 5.5, home: 10, knock: 3.5, returnAfter: 25, immune: 1.5, prize: { win: 2500, cap: 500, lose: 300 } };
export class Clash {
  // player: the player's Vehicle (stepped by the caller). bases: [the player's pickup, the rival crew's pickup]
  constructor(world, player, bases, opt = {}) {
    this.world = world; this.player = player; this.events = []; this.level = opt.level ?? 1; this.rival = opt.crew || CREWS[0];
    const spec = crewSpec(this.level), vmax = CREW_CARS[clamp(this.level, 0, 3)].vmax;
    this.state = 'count'; this.count = 3.4; this.clock = 0; this.bump = 0;
    this.teams = bases.map((b, t) => ({ t, base: b, score: 0, name: t ? this.rival.name : MY_CREW.name, crew: t ? this.rival : MY_CREW }));
    this.flags = bases.map((b, t) => ({ t, home: true, x: b.x, z: b.z, carrier: null, loose: 0 }));
    this.members = [];
    const add = (team, car, ai, role) => { const m = { team, car, ai, role, immune: 0 }; this.members.push(m); return m; };
    const line = (b, other, k) => { const h = Math.atan2(other.x - b.x, other.z - b.z), l = (k - 1) * 5; return { x: b.x + Math.sin(h) * 8 + Math.cos(h) * l, z: b.z + Math.cos(h) * 8 - Math.sin(h) * l, h }; };
    for (let t = 0; t < 2; t++) {
      const b = bases[t], o = bases[1 - t];
      for (let k = 0; k < 3; k++) {
        const s = line(b, o, k);
        if (t === 0 && k === 1) { player.place(s.x, s.z, s.h); add(0, player, null, 'player'); continue; }
        const r = new Runner(world, spec, vmax * (t === 0 ? 0.97 : 1)); r.place(s.x, s.z, s.h);
        add(t, r.car, r, k === 2 ? 'guard' : 'raider');
      }
    }
  }
  emit(type, data = {}) { this.events.push({ type, ...data }); }
  get ai() { return this.members.filter((m) => m.ai); }
  held(inp) { return this.state === 'count' || this.state === 'done' ? { steer: 0, throttle: 0, brake: 0, handbrake: true, analog: true } : inp; }
  carrierOf(f) { return f.carrier; }
  flagPos(f) { return f.carrier ? f.carrier.car.pos : f; }
  // physics rate, after the player's car has stepped
  step(dt) {
    for (const m of this.ai) m.ai.car.step(dt, this.state === 'run' ? m.ai.input : this.held(m.ai.input));
    const M = this.members;
    for (let i = 0; i < M.length; i++) for (let j = i + 1; j < M.length; j++) {
      const a = M[i], b = M[j], h = collideCars(a.car, b.car); if (!h) continue;
      if (a.role === 'player' || b.role === 'player') this.bump = Math.max(this.bump, h);
      if (a.team === b.team || h < CLASH.knock || this.state !== 'run') continue;
      for (const [hitBy, x] of [[a, b], [b, a]]) { const f = this.flags.find((g) => g.carrier === x); if (f && hitBy.team !== x.team && x.immune <= 0) this.drop(f, x, hitBy); }
    }
  }
  drop(f, m, by) {
    f.carrier = null; f.home = false; f.x = m.car.pos.x - m.car.fwd.x * 3; f.z = m.car.pos.z - m.car.fwd.z * 3; f.loose = 0; m.immune = CLASH.immune;
    this.emit('drop', { flag: f.t, by: by.team, mine: m.role === 'player', hitter: by.role === 'player' });
  }
  goHome(f) { const b = this.teams[f.t].base; f.home = true; f.carrier = null; f.x = b.x; f.z = b.z; f.loose = 0; }
  // once a frame: the clock, pickups, returns, captures and the computer drivers
  update(dt) {
    if (this.state === 'count') { this.count -= dt; if (this.count <= 0) { this.state = 'run'; this.emit('go'); } return; }
    if (this.state === 'done') return;
    this.clock += dt;
    for (const m of this.members) m.immune = Math.max(0, m.immune - dt);
    for (const f of this.flags) {
      if (f.carrier) continue;
      if (!f.home && (f.loose += dt) > CLASH.returnAfter) { this.goHome(f); this.emit('back', { flag: f.t, auto: true }); continue; }
      for (const m of this.members) {
        if (m.immune > 0 || dist(m.car.pos, f) > CLASH.grab) continue;
        if (m.team !== f.t && !this.flags.some((g) => g.carrier === m)) { f.carrier = m; f.home = false; this.emit('take', { flag: f.t, mine: m.role === 'player' }); break; }
        if (m.team === f.t && !f.home) { this.goHome(f); this.emit('back', { flag: f.t, mine: m.role === 'player' }); break; }
      }
    }
    for (const f of this.flags) {
      const m = f.carrier; if (!m) continue;
      const own = this.flags[m.team], base = this.teams[m.team].base;
      if (own.home && dist(m.car.pos, base) < CLASH.home) {
        this.teams[m.team].score++; this.goHome(f); this.emit('score', { team: m.team, mine: m.role === 'player', score: this.teams.map((t) => t.score) });
        if (this.teams[m.team].score >= CLASH.caps) return this.finish();
      }
    }
    if (this.clock >= CLASH.time) return this.finish();
    for (const m of this.ai) this.drive(m, dt);
  }
  finish() { this.state = 'done'; const [a, b] = this.teams.map((t) => t.score); this.result = a > b ? 'win' : a < b ? 'lose' : 'draw'; this.emit('done', { result: this.result, score: [a, b] }); }
  // what a computer driver does: carry home; win back its own crate; raiders go for the other crate, guards stay by the base
  drive(m, dt) {
    const r = m.ai, own = this.flags[m.team], theirs = this.flags[1 - m.team], base = this.teams[m.team].base, foes = this.members.filter((o) => o.team !== m.team);
    const chase = (o) => r.go(dt, o.car.pos.x, o.car.pos.z, { vel: o.car.vel, ram: true });
    if (theirs.carrier === m) { r.go(dt, base.x, base.z, { stop: !own.home && dist(m.car.pos, base) < 30 }); return; }
    if (own.carrier) { chase(own.carrier); return; }
    if (!own.home && (m.role === 'guard' || dist(m.car.pos, own) < dist(m.car.pos, theirs.carrier ? theirs.carrier.car.pos : theirs))) { r.go(dt, own.x, own.z); return; }
    if (m.role === 'guard') {
      let near = null, nd = 220; for (const o of foes) { const d = dist(o.car.pos, base); if (d < nd) { nd = d; near = o; } }
      if (near) chase(near); else { const hx = (base.hutX ?? base.x + 1) - base.x, hz = (base.hutZ ?? base.z) - base.z, l = Math.hypot(hx, hz) || 1; r.go(dt, base.x - hx / l * 7, base.z - hz / l * 7, { stop: true }); }
      return;
    }
    if (theirs.carrier) {      // a teammate has their crate: knock the nearest chaser off the carrier, or ride along
      const c = theirs.carrier; let near = null, nd = 140; for (const o of foes) { const d = dist(o.car.pos, c.car.pos); if (d < nd) { nd = d; near = o; } }
      if (near) chase(near); else r.go(dt, c.car.pos.x, c.car.pos.z, { vel: c.car.vel });
      return;
    }
    r.go(dt, theirs.x, theirs.z);
  }
  // the player's next job, for the HUD arrow
  objective() {
    const me = this.members.find((m) => m.role === 'player'), own = this.flags[0], theirs = this.flags[1];
    if (theirs.carrier === me) return { text: own.home ? 'Bring their crate home' : 'Your crate is gone. Hold on to theirs', x: this.teams[0].base.x, z: this.teams[0].base.z };
    if (own.carrier) return { text: 'Knock your crate loose', x: own.carrier.car.pos.x, z: own.carrier.car.pos.z };
    if (!own.home) return { text: 'Pick up your crate', x: own.x, z: own.z };
    const p = this.flagPos(theirs);
    return { text: theirs.carrier ? 'Cover your crate carrier' : 'Take their crate', x: p.x, z: p.z };
  }
  prize() { const P = CLASH.prize, k = [0.7, 1, 1.4, 0.7][clamp(this.level, 0, 3)], s = this.teams[0].score; return Math.round((this.result === 'win' ? P.win + P.cap * s : P.lose * s) * k / 50) * 50; }
}
