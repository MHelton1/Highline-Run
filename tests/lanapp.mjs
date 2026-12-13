// The Windows and Linux app's WiFi layer (offline/app/lan.js) for real, on this computer: one copy hosts, another
// finds it by its UDP call-out, joins over TCP, and the two pass lines both ways; then src/lan.js sessions on top.
// usage: node tests/lanapp.mjs
import { createRequire } from 'module';
import { LanSession } from '../src/lan.js';
import { copyFileSync, mkdtempSync } from 'fs';
import { tmpdir } from 'os';
const require = createRequire(import.meta.url), tmp = mkdtempSync(tmpdir() + '/lanapp-') + '/lan.cjs';
copyFileSync(new URL('../offline/app/lan.js', import.meta.url), tmp);   // the app's folder is CommonJS; this one is not
const { setup } = require(tmp);
let bad = 0; const check = (name, ok, v) => { if (!ok) bad++; console.log(name.padEnd(10), ok ? 'ok  ' : 'BAD ', JSON.stringify(v)); };
// a stand-in for Electron's ipcMain and the page's window.desktop, per app copy
function app() {
  const h = {}, o = {}, ev = [], wc = { isDestroyed: () => false }; let fn = null;
  const ipc = { handle: (n, f) => { h[n] = f; }, on: (n, f) => { o[n] = f; } };
  setup(ipc, (w, e) => { ev.push(e); if (fn) fn(e); });
  const e = { sender: wc };
  const desk = { name: (() => { const r = {}; o.netName(r); return r.returnValue; })(), host: (i) => h.netHost(e, i), find: (on) => h.netFind(e, on), join: (a, p) => h.netJoin(e, a, p), send: (to, t) => o.netSend(e, to, t), leave: () => h.netLeave(e) };
  return { ev, desk, on: (f) => { fn = f; } };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const A = app(), B = app();
const tr = (x) => ({ kind: 'desktop', name: x.desk.name, on: x.on, host: (i) => x.desk.host(JSON.stringify(i)), find: (on) => x.desk.find(on), join: (a, p) => x.desk.join(a, p), send: (to, t) => x.desk.send(to, t), leave: () => x.desk.leave() });
const SA = new LanSession(tr(A), { name: 'Host', region: 'coast', build: 46, n: 2, cars: [{ id: 'hatch' }, { id: 'coupe' }] });
const SB = new LanSession(tr(B), { name: 'Joiner', region: 'coast', build: 46, n: 1, cars: [{ id: 'truck' }] });
const r = await SA.host();
check('host', r.port >= 47800 && Array.isArray(r.addrs), r);
SB.find(true); await wait(2500);
const games = [...SB.games.values()];
check('found', games.length >= 1 && games[0].name === 'Host', games);
const g = games[0] || { addr: '127.0.0.1', port: r.port };
await SB.join(g.addr, g.port); await wait(400);
check('joined', SA.players === 3 && SB.members.length === 2, { players: SA.players, members: SB.members.map((m) => m.name) });
let got = 0; SB.on.car = () => got++; SA.on.car = () => got++;
SA.start('free', { x: 1, z: 2, yaw: 0 }); await wait(200);
check('start', SB.race && SB.mine().length === 1 && SB.mine()[0].slot === 2, SB.race && SB.race.slots);
for (let i = 0; i < 20; i++) { SA.sendCars([{ s: 0, p: [i, 0, 0], g: 0 }]); SB.sendCars([{ s: 2, p: [0, 0, i], g: 0 }]); }
await wait(400);
check('cars', got === 40, got);
let gone = null; SB.on.left = (w) => { gone = w; }; SA.leave(); await wait(400);
check('host gone', /host left/.test(gone || ''), gone);
SB.leave(); SB.find(false);
console.log(bad ? `lanapp: ${bad} check(s) failed` : 'lanapp: all checks passed');
process.exit(bad ? 1 : 0);
