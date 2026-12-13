// The WiFi game's rules over a pretend network: hosting, finding, joining, the 4-player cap with 2 per device, slots,
// passing car states on, places, the host ending a race when all are home or after the grace time, and people leaving.
// usage: node tests/lan.mjs
import { LanSession, lanHub, NET } from '../src/lan.js';
let bad = 0; const check = (name, ok, v) => { if (!ok) bad++; console.log(name.padEnd(12), ok ? 'ok  ' : 'BAD ', JSON.stringify(v)); };
const hub = lanHub(), car = (id) => ({ id, paint: '#fff' });
const mk = (name, n) => new LanSession(hub.device(name), { name, region: 'mountain', build: 46, n, cars: Array.from({ length: n }, (_, i) => car(i ? 'coupe' : 'hatch')) });
const A = mk('PC', 2), B = mk('Phone', 2), C = mk('Laptop', 1);
await A.host(); hub.flush();
B.find(true); hub.flush();
check('found', B.games.size === 1 && [...B.games.values()][0].name === 'PC', [...B.games.values()]);
await B.join('PC'); hub.flush();
check('joined', A.players === 4 && B.members.length === 2 && B.id > 0, { players: A.players, bm: B.members.length, id: B.id });
let why = null; C.on.error = (w) => { why = w; };
await C.join('PC'); hub.flush();
check('full', /full/.test(why || '') && A.players === 4, why);
B.setMe({ n: 1, cars: [car('hatch')] }); hub.flush();
check('one here', A.players === 3 && B.members.find((m) => m.id === B.id).n === 1, A.members.map((m) => m.n));
const C2 = mk('Laptop2', 2); await C2.join('PC'); hub.flush();
check('cap fits', A.players === 4 && A.members[2].n === 1, A.members.map((m) => m.n));
let started = 0; for (const s of [A, B, C2]) s.on.start = () => started++;
A.start('m-sprint'); hub.flush();
check('start', started === 3 && A.race.slots.length === 4 && B.mine().length === 1 && A.mine().length === 2 && C2.mine().length === 1, A.race.slots.map((s) => [s.slot, s.member, s.name]));
const seen = []; C2.on.car = (slot) => seen.push(slot);
A.sendCars([{ s: 0, p: [1, 2, 3], g: 100 }, { s: 1, p: [0, 0, 0], g: 50 }]); B.sendCars([{ s: 2, p: [0, 0, 0], g: 300 }]); hub.flush();
check('relay', seen.sort().join() === '0,1,2', seen);
check('places', JSON.stringify(A.places()) === JSON.stringify({ 2: 1, 0: 2, 1: 3, 3: 4 }) || A.places()[2] === 1, A.places());
let res = null; B.on.done = (r) => { res = r; };
B.sendCars([{ s: 2, p: [0, 0, 0], g: 1e9, time: 61.2 }]); A.sendCars([{ s: 0, g: 1e9, time: 62 }, { s: 1, g: 1e9, time: 70 }]); hub.flush();
for (let i = 0; i < 10; i++) A.tick(0.1);
hub.flush(); check('waits', res === null, null);
for (let i = 0; i < 20; i++) { C2.sendCars([{ s: 3, g: 5 }]); B.sendCars([{ s: 2, g: 1e9, time: 61.2 }]); hub.flush(); for (let k = 0; k < 15; k++) A.tick(0.1); }
hub.flush();
check('grace', res && res.length === 4 && res[0].slot === 2 && res[0].time === 61.2 && res[3].time === null, res && res.map((r) => [r.slot, r.place, r.time]));
let back = 0; B.on.end = () => back++; A.end(); hub.flush();
check('end', back === 1 && !B.race, back);
// someone drops out of a race: their car goes, the race can still end
A.start('m-sprint'); hub.flush();
C2.tr.leave(); hub.flush();
check('left', A.members.length === 2 && A.race.slots.filter((s) => s.gone).length === 1, A.members.map((m) => m.name));
res = null; A.sendCars([{ s: 0, g: 1e9, time: 50 }, { s: 1, g: 1e9, time: 51 }]); B.sendCars([{ s: 2, g: 1e9, time: 52 }]); hub.flush(); A.tick(0.1); hub.flush();
check('ends', res && res.filter((r) => !r.gone).length === 3, res && res.map((r) => [r.slot, r.place, r.gone]));
// a device that goes quiet in a race is dropped
A.start('m-sprint'); hub.flush();
for (let i = 0; i < 80; i++) { A.sendCars([{ s: 0, g: i }, { s: 1, g: i }]); hub.flush(); A.tick(0.1); }
check('quiet', A.race.slots.find((s) => s.member === B.id).gone === true, A.race.slots.map((s) => s.gone));
// host leaves
let gone = null; B.on.left = (w) => { gone = w; }; A.leave(); hub.flush();
check('host gone', /host left/.test(gone || '') && B.role === null, gone);
check('cap', NET.max === 4 && NET.perDevice === 2, NET);
console.log(bad ? `lan: ${bad} check(s) failed` : 'lan: all checks passed');
process.exit(bad ? 1 : 0);
