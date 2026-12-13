// Up to four players over the same WiFi (build 46, Michael asked 2026-12-12 for "up to 4 player local multiplayer (same
// WiFi connection)", at most 2 players per device, Windows, Linux and Android playing together).
//
// Only the apps can do it: a web page may not open network connections to other devices on the WiFi, so the Windows
// and Linux app (offline/app/main.js) and the Android app (MainActivity / HrNative in offline/build-android.mjs) do the
// networking and pass messages to the page. One device hosts: it listens on TCP port NET.port and calls out its game
// on UDP port NET.find about once a second; the others hear that (or type the host's address) and connect. Messages are
// one JSON object per line, and every message goes through the host (a star), which passes on what the others need.
//
// Each device drives its own players' cars and sends where they are 20 times a second; the other devices draw those
// cars a tenth of a second behind, smoothly, and bump into them. Each device times its own players; the host decides
// when a race is over and sends everyone the results.
//
// No rendering here: LanSession runs in node for tests over a pretend network (tests/lan.mjs).

export const NET = { port: 47800, find: 47801, proto: 1, max: 4, perDevice: 2, rate: 20, delay: 0.1, grace: 25, quiet: 6 };
export const NET_NAMES = ['Player 1', 'Player 2', 'Player 3', 'Player 4'];
export const NET_COLOURS = ['#62dcea', '#ff9a3c', '#a3e05a', '#e07ad8'];

// The app's network layer, whichever app this is; null in a browser.
//   host(info) -> Promise<{ addrs: [ip], port }>; find(on); join(addr, port) -> Promise; send(to, text) where to is a
//   peer id (the host is 0 to everyone else) or -1 for every peer; leave(); events come to on(fn) as
//   { type: 'found', addr, port, info } | { type: 'peer', id, on, addr } | { type: 'msg', from, data } | { type: 'closed', why }
export function lanTransport(win = typeof window !== 'undefined' ? window : null) {
  if (!win) return null;
  let fn = null; const emit = (e) => { if (fn) try { fn(typeof e === 'string' ? JSON.parse(e) : e); } catch (_) {} };
  const d = win.desktop && win.desktop.net;
  if (d) {
    if (win.desktop.onNet) win.desktop.onNet(emit);
    return { kind: 'desktop', name: d.name || 'Computer', on: (f) => { fn = f; }, host: (info) => d.host(JSON.stringify(info)), find: (on) => d.find(!!on), join: (addr, port) => d.join(addr, port), send: (to, text) => d.send(to, text), leave: () => d.leave() };
  }
  const cap = win.Capacitor;
  if (cap && typeof cap.getPlatform === 'function' && cap.getPlatform() === 'android' && typeof cap.nativePromise === 'function') {
    win.__hrNet = emit;
    const call = (m, o) => cap.nativePromise('HrNative', m, o || {});
    const t = { kind: 'android', name: 'Phone', on: (f) => { fn = f; }, host: (info) => call('netHost', { info: JSON.stringify(info) }), find: (on) => call('netFind', { on: !!on }), join: (addr, port) => call('netJoin', { addr, port }), send: (to, text) => { call('netSend', { to, text }).catch(() => {}); }, leave: () => call('netLeave').catch(() => {}) };
    try { call('netName').then((r) => { if (r && r.name) t.name = String(r.name).slice(0, 24); }).catch(() => {}); } catch (_) {}
    return t;
  }
  return null;
}

// A lobby and the races in it, for one device. me.n is how many players sit at this device (1 or 2).
//   s = new LanSession(transport, { name, region, build, n, cars: [{ id, paint }] })
//   await s.host() or await s.join(addr, port); s.start(eventId) (host only); s.sendCars(list) while racing; s.tick(dt)
// Listeners (s.on.x = fn): lobby(), start(spec), car(slot, state), prog(), done(results), left(why), found(list), error(text)
export class LanSession {
  constructor(tr, me) {
    this.tr = tr; this.me = { ...me }; this.role = null; this.id = null; this.members = []; this.on = {};
    this.games = new Map(); this.race = null; this.prog = new Map(); this.firstAt = null; this.raceT = 0; this.heard = new Map();
    tr.on((e) => this.event(e));
  }
  get isHost() { return this.role === 'host'; }
  get players() { return this.members.reduce((a, m) => a + m.n, 0); }
  fire(name, ...a) { const f = this.on[name]; if (f) f(...a); }
  // look for games on the WiFi
  find(on) { if (on) this.games.clear(); this.tr.find(on); }
  async host() {
    this.role = 'host'; this.id = 0; this.members = [{ ...this.me, id: 0 }];
    const r = await this.tr.host(this.announce()); this.addrs = (r && r.addrs) || []; this.port = (r && r.port) || NET.port;
    this.fire('lobby');
    return r;
  }
  announce() { return { game: 'highline', proto: NET.proto, name: this.me.name, region: this.me.region, players: this.players, max: NET.max }; }
  async join(addr, port = NET.port) {
    this.role = 'client'; this.members = [];
    await this.tr.join(addr, port);
    this.out({ t: 'hello', proto: NET.proto, name: this.me.name, region: this.me.region, build: this.me.build, n: this.me.n, cars: this.me.cars });
  }
  leave() { try { this.tr.leave(); } catch (_) {} this.role = null; this.members = []; this.race = null; }
  // a message to the host (from a client) or to one peer / everyone (from the host)
  out(m, to = this.isHost ? -1 : 0) { this.tr.send(to, JSON.stringify(m)); }
  member(id) { return this.members.find((m) => m.id === id); }
  // this device's own settings changed (players here, cars): tell the host, or the room if this is the host
  setMe(ch) {
    Object.assign(this.me, ch);
    if (this.isHost) { Object.assign(this.members[0], ch); this.lobby(); }
    else if (this.role) this.out({ t: 'me', n: this.me.n, cars: this.me.cars });
  }
  lobby() {    // host: everyone's view of the room
    if (!this.isHost) return;
    if (this.players > NET.max) this.fit();
    this.out({ t: 'lobby', region: this.me.region, members: this.members, race: this.race ? this.race.ev : null });
    try { this.tr.host(this.announce()); } catch (_) {}
    this.fire('lobby');
  }
  fit() {      // never more than NET.max players: the last ones in get one player each, then are refused
    let over = this.players - NET.max;
    for (let i = this.members.length - 1; i > 0 && over > 0; i--) { const m = this.members[i]; if (m.n > 1) { m.n = 1; m.cars = m.cars.slice(0, 1); over--; } }
  }
  event(e) {
    if (e.type === 'found') {
      const i = e.info || {}; if (i.game !== 'highline') return;
      this.games.set(e.addr + ':' + e.port, { addr: e.addr, port: e.port, name: i.name, region: i.region, players: i.players, max: i.max, proto: i.proto, at: Date.now() });
      this.fire('found', [...this.games.values()]);
    } else if (e.type === 'peer') {
      if (this.isHost && !e.on) { const m = this.member(e.id); if (m) { this.members = this.members.filter((q) => q !== m); this.dropSlots(m.id); this.lobby(); } }
      if (!this.isHost && !e.on) this.gone('The host left the game');
    } else if (e.type === 'closed') { if (this.role) this.gone(e.why || 'Lost the connection'); }
    else if (e.type === 'msg') { let m; try { m = JSON.parse(e.data); } catch (_) { return; } this.msg(e.from, m); }
  }
  gone(why) { const was = this.role; this.role = null; this.members = []; this.race = null; if (was) this.fire('left', why); }
  msg(from, m) {
    this.heard.set(from, 0);
    if (this.isHost) {
      if (m.t === 'hello') {
        if (m.proto !== NET.proto) { this.tr.send(from, JSON.stringify({ t: 'no', why: 'That device has a different version of the game. Update both to the latest build.' })); return; }
        if (this.players >= NET.max) { this.tr.send(from, JSON.stringify({ t: 'no', why: 'That game is full (4 players).' })); return; }
        const n = Math.max(1, Math.min(NET.perDevice, m.n | 0, NET.max - this.players));
        this.members.push({ id: from, name: String(m.name || 'Player').slice(0, 24), n, cars: (m.cars || []).slice(0, n), region: m.region });
        this.tr.send(from, JSON.stringify({ t: 'welcome', id: from, region: this.me.region }));
        this.lobby();
      } else if (m.t === 'me') {
        const mm = this.member(from); if (!mm) return;
        const room = NET.max - (this.players - mm.n);
        mm.n = Math.max(1, Math.min(NET.perDevice, m.n | 0, room)); mm.cars = (m.cars || []).slice(0, mm.n); this.lobby();
      } else if (m.t === 'car') { this.relay(from, m); this.fire('car', m.s, m); this.track(m); }
      else if (m.t === 'bye') { this.members = this.members.filter((q) => q.id !== from); this.dropSlots(from); this.lobby(); }
      return;
    }
    if (m.t === 'welcome') { this.id = m.id; this.region = m.region; this.fire('welcome', m); }
    else if (m.t === 'no') { this.role = null; this.fire('error', m.why); }
    else if (m.t === 'lobby') { this.members = m.members; this.region = m.region; this.fire('lobby'); }
    else if (m.t === 'start') { this.race = m; this.prog.clear(); this.fire('start', m); }
    else if (m.t === 'car') { this.fire('car', m.s, m); this.track(m); }
    else if (m.t === 'done') { if (this.race) this.race.over = true; this.fire('done', m.results); }
    else if (m.t === 'end') { this.race = null; this.fire('end'); }
  }
  relay(from, m) { const s = JSON.stringify(m); for (const q of this.members) if (q.id !== 0 && q.id !== from) this.tr.send(q.id, s); }
  dropSlots(id) { if (!this.race) return; for (const sl of this.race.slots) if (sl.member === id) { sl.gone = true; this.prog.set(sl.slot, { p: -1e12, time: null, gone: true }); } this.fire('prog'); }
  // ---- races ----
  // host: everyone on the grid, slots in the order people joined. ev is the event id ('free' for the open map), at the
  // open map's start spot.
  start(ev, at) {
    if (!this.isHost) return;
    const slots = []; let k = 0;
    for (const m of this.members) for (let j = 0; j < m.n; j++) slots.push({ slot: k, member: m.id, j, name: NET_NAMES[k], car: (m.cars[j] || m.cars[0] || {}).id, paint: (m.cars[j] || m.cars[0] || {}).paint, device: m.name }), k++;
    this.race = { t: 'start', ev, at: at || null, slots };
    this.prog.clear(); this.firstAt = null; this.raceT = 0;
    this.out(this.race); this.fire('start', this.race);
  }
  mine() { return this.race ? this.race.slots.filter((s) => s.member === this.id) : []; }
  // what this device's cars are doing, sent 20 times a second: s slot, p position, q rotation, v velocity, st steer,
  // b braking, g progress (higher is further on), time when finished
  sendCars(list) { for (const c of list) { const m = { t: 'car', ...c }; this.track(m); this.out(m); } }
  track(m) { const was = this.prog.get(m.s); this.prog.set(m.s, { p: m.g, time: m.time ?? null }); if ((m.time != null) !== (was && was.time != null)) this.fire('prog'); }
  // every slot's place, 1 first
  places() {
    const all = this.race ? this.race.slots.map((s) => ({ slot: s.slot, ...(this.prog.get(s.slot) || { p: -1e11, time: null }) })) : [];
    all.sort((a, b) => (a.time != null && b.time != null ? a.time - b.time : a.time != null ? -1 : b.time != null ? 1 : b.p - a.p));
    const out = {}; all.forEach((a, i) => { out[a.slot] = i + 1; }); return out;
  }
  // once a frame: the host ends a race when everyone is home, or NET.grace seconds after the first one, and drops
  // devices it has not heard from for NET.quiet seconds while racing
  tick(dt) {
    if (!this.isHost || !this.race || this.race.over) return;
    this.raceT += dt;
    for (const m of this.members) if (m.id !== 0) { const h = (this.heard.get(m.id) || 0) + dt; this.heard.set(m.id, h); if (h > NET.quiet && this.race.slots.some((s) => s.member === m.id && !s.gone)) this.dropSlots(m.id); }
    if (this.race.ev === 'free') return;
    const live = this.race.slots.filter((s) => !s.gone), times = live.map((s) => (this.prog.get(s.slot) || {}).time);
    if (times.some((t) => t != null) && this.firstAt == null) this.firstAt = this.raceT;
    if (live.length && (times.every((t) => t != null) || (this.firstAt != null && this.raceT - this.firstAt > NET.grace))) this.finish();
  }
  finish() {
    if (!this.isHost || !this.race || this.race.over) return;
    this.race.over = true;
    const pl = this.places(), results = this.race.slots.map((s) => ({ slot: s.slot, name: s.name, device: s.device, car: s.car, time: (this.prog.get(s.slot) || {}).time ?? null, place: pl[s.slot], gone: !!s.gone })).sort((a, b) => a.place - b.place);
    this.out({ t: 'done', results }); this.fire('done', results);
  }
  // host: back to the lobby for everyone
  end() { if (!this.isHost) return; this.race = null; this.out({ t: 'end' }); this.fire('end'); }
}

// A pretend network for tests: lanHub() makes a WiFi, hub.device(name) a transport on it.
export function lanHub() {
  const hosts = new Map(), queue = []; let nextId = 1;
  const hub = {
    flush() { while (queue.length) queue.shift()(); },
    device(name) {
      let fn = null, host = null, conn = null; const peers = new Map();
      const deliver = (e) => queue.push(() => fn && fn(e));
      const t = {
        kind: 'fake', name, on: (f) => { fn = f; }, deliver,
        async host(info) { host = { info, t, addr: name, port: 47800 }; hosts.set(name, host); return { addrs: [name], port: 47800 }; },
        find(on) { if (on) for (const h of hosts.values()) deliver({ type: 'found', addr: h.addr, port: h.port, info: h.info }); },
        async join(addr) {
          const h = hosts.get(addr); if (!h) throw new Error('No game there');
          const id = nextId++; conn = { h, id }; h.t.peers.set(id, t); h.t.deliver({ type: 'peer', id, on: true, addr: name });
        },
        send(to, text) {
          if (conn) { const c = conn; c.h.t.deliver({ type: 'msg', from: c.id, data: text }); return; }
          if (to === -1) for (const p of peers.values()) p.deliver({ type: 'msg', from: 0, data: text });
          else { const p = peers.get(to); if (p) p.deliver({ type: 'msg', from: 0, data: text }); }
        },
        leave() {
          if (conn) { conn.h.t.peers.delete(conn.id); conn.h.t.deliver({ type: 'peer', id: conn.id, on: false }); conn = null; }
          if (host) { hosts.delete(name); for (const p of peers.values()) p.deliver({ type: 'closed', why: 'The host left the game' }); peers.clear(); host = null; }
        },
        peers,
      };
      return t;
    },
  };
  return hub;
}
