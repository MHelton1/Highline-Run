// Team crate clash and rival crew runs (build 44): computer crews finish their runs, a clash ends with a result.
// usage: [REGION=desert] node tests/clash.mjs
import assert from 'node:assert/strict';
import { buildWorld } from '../src/terrain.js';
import { Vehicle } from '../src/vehicle.js';
import { buildSpec } from '../src/cars.js';
import { Game, LAW } from '../src/jobs.js';
import { Clash, CrewRun, Runner, planCrewRun, crewSpec, CREW_CARS, CREWS, CLASH } from '../src/crews.js';
const region = process.env.REGION || 'mountain', w = buildWorld(region), sites = w.places.sites, STEP = 1 / 120, FRAME = 1 / 30;
let seed = 7; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
// a crew run with the player parked far away: the crew delivers
{
  const pos = { x: sites[0].x, z: sites[0].z }, plan = planCrewRun(w, sites, pos, rnd); assert.ok(plan, 'a crew run fits');
  const player = new Vehicle(w, buildSpec('hatch')); player.place(sites[0].x, sites[0].z, 0);
  const run = new CrewRun(w, plan.crew, plan.from, plan.to, crewSpec(1), CREW_CARS[1].vmax); let t = 0, t0 = Date.now();
  while (run.state !== 'gone' && t < 400) { for (let k = 0; k < 4; k++) { player.step(STEP, { steer: 0, throttle: 0, brake: 0, handbrake: true }); run.step(STEP, player); } run.think(FRAME, player, false); t += FRAME; }
  const d = Math.hypot(plan.from.x - plan.to.x, plan.from.z - plan.to.z);
  console.log(`crew run ${plan.from.name} -> ${plan.to.name}: ${Math.round(d)} m in ${t.toFixed(0)} s, ${run.events.map((e) => e.type).join(',')}, resets ${run.cars.map((r) => r.resets)}, ${Date.now() - t0} ms`);
  assert.ok(run.events.some((e) => e.type === 'crewDelivered'), 'the crew delivered');
}
// a clash: the player is driven by a computer raider too; it must end with a score
for (const level of [0, 1, 2]) {
  const player = new Vehicle(w, buildSpec('hatch', [1, 1, 1, 0]));
  const near = sites.map((s) => ({ s, d: Math.hypot(s.x - sites[0].x, s.z - sites[0].z) })).filter((o) => o.d > 700 && o.d < 1300).sort((a, b) => a.d - b.d)[0].s;
  const c = new Clash(w, player, [sites[0], near], { level, crew: CREWS[level] }), me = new Runner(w, player.spec, 30); me.car = player;
  let t = 0, t0 = Date.now(), mine = c.members.find((m) => m.role === 'player');
  while (c.state !== 'done' && t < CLASH.time + 10) {
    const pin = { ...me.input }; for (let k = 0; k < 4; k++) { player.step(STEP, c.held(pin)); c.step(STEP); }
    c.update(FRAME); t += FRAME;
    if (c.state === 'run') { const o = c.objective(); me.go(FRAME, o.x, o.z, { stop: o.text.startsWith('Bring') && !c.flags[0].home }); }
  }
  const ev = {}; for (const e of c.events) ev[e.type] = (ev[e.type] || 0) + 1;
  console.log(`clash level ${level} ${sites[0].name} v ${near.name}: ${c.result} ${c.teams.map((x) => x.score).join('-')} in ${c.clock.toFixed(0)} s, prize ${c.prize()}, events ${JSON.stringify(ev)}, resets ${JSON.stringify(c.ai.map((m) => m.ai.why))}, ${Date.now() - t0} ms`);
  assert.equal(c.state, 'done');
  assert.ok(ev.take >= 2, 'crates get taken');
}
// traffic law: speeding past a patrol on a paved road starts a chase; stopping beside the patrol gets a fine
if (region !== 'speedway') {
  const player = new Vehicle(w, buildSpec('coupe')), bank = { cash: 1000, runs: 1 }, g = new Game(w, player, bank); g.law = true;
  const pt = g.patrols[0], r = pt.ring, i = (pt.idx + 25) % r.n, j = (i + 1) % r.n;
  player.place(r.x[i], r.z[i], Math.atan2(r.x[j] - r.x[i], r.z[j] - r.z[i]));
  for (let k = 0; k < 60; k++) player.step(STEP, { steer: 0, throttle: 0, brake: 0, handbrake: false });
  player.vel.copy(player.fwd).multiplyScalar(36);
  let law = null;
  let at = i; const steer = () => { let bd = 1e18; for (let k = -5; k < 40; k++) { const q = (at + k + r.n) % r.n, d = (r.x[q] - player.pos.x) ** 2 + (r.z[q] - player.pos.z) ** 2; if (d < bd) { bd = d; at = q; } } const q = (at + 12) % r.n, dx = r.x[q] - player.pos.x, dz = r.z[q] - player.pos.z; return Math.max(-1, Math.min(1, 2 * Math.atan2(dx * player.fwd.z - dz * player.fwd.x, dx * player.fwd.x + dz * player.fwd.z))); };
  for (let f = 0; f < 120 && !law; f++) { const st = steer(); for (let k = 0; k < 4; k++) { player.step(STEP, { steer: st, throttle: player.speed < 36 ? 1 : 0, brake: 0, handbrake: false, analog: true }); g.step(STEP); } g.update(FRAME); law = g.events.find((e) => e.type === 'law'); }
  console.log('law', JSON.stringify(law), 'wanted', g.wanted, 'limit', g.limit);
  assert.ok(law && law.kind === 'speeding', 'speeding past a patrol is seen');
  for (let f = 0; f < 900 && g.wanted; f++) { for (let k = 0; k < 4; k++) { player.step(STEP, { steer: 0, throttle: 0, brake: 1, handbrake: true }); g.step(STEP); } g.update(FRAME); }
  const tk = g.events.find((e) => e.type === 'ticket' || e.type === 'lawClear');
  console.log('after stopping:', JSON.stringify(tk), 'cash', bank.cash);
  assert.ok(tk && tk.type === 'ticket' && bank.cash === 1000 - LAW.fine, 'stopped by the patrol: fined');
  // switched off: nothing happens
  const g2 = new Game(w, player, { cash: 0, runs: 1 }); g2.offence('ram'); assert.equal(g2.wanted, false);
}
console.log('clash: all checks passed');
