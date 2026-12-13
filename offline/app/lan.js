// WiFi games in the Windows and Linux app (build 46; the page's side is src/lan.js, the Android app's is HrNative in
// offline/build-android.mjs, and all three speak the same): the host listens on TCP 47800 (or the next free port) and
// calls out its game on UDP 47801 every second; a TCP message is one line of JSON. Peer ids count up from 1; to a
// device that joined, the host is 0.
const net = require('net'), dgram = require('dgram'), os = require('os');
const PORT = 47800, FIND = 47801;

function setup(ipc, emitTo) {
  let wc = null, server = null, peers = new Map(), nextId = 1, conn = null, beacon = null, beaconMsg = null, ear = null;
  const emit = (ev) => { if (wc) emitTo(wc, ev); };
  // read lines from a socket
  const lines = (sock, fn) => { let buf = ''; sock.setEncoding('utf8'); sock.on('data', (d) => { buf += d; if (buf.length > 1e6) { sock.destroy(); return; } let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); if (l) fn(l); } }); };
  const addrs = () => { const out = []; for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push(a); return out; };
  const bcast = (a) => { const ip = a.address.split('.').map(Number), m = a.netmask.split('.').map(Number); return ip.map((x, i) => (x & m[i]) | (~m[i] & 255)).join('.'); };
  function stopAll() {
    if (beacon) clearInterval(beacon); beacon = null;
    if (server) { for (const s of peers.values()) s.destroy(); peers.clear(); server.close(); server = null; }
    if (conn) { conn.removeAllListeners('close'); conn.destroy(); conn = null; }
  }
  ipc.on('netName', (e) => { e.returnValue = (os.hostname() || 'Computer').replace(/\.local$/, '').slice(0, 24); });
  ipc.handle('netHost', async (e, info) => {
    wc = e.sender;
    beaconMsg = Buffer.from(JSON.stringify({ hr: 1, port: server ? server.address().port : PORT, info: JSON.parse(info || '{}') }));
    if (server) { beaconMsg = Buffer.from(JSON.stringify({ hr: 1, port: server.address().port, info: JSON.parse(info || '{}') })); return { addrs: addrs().map((a) => a.address), port: server.address().port }; }
    stopAll();
    server = net.createServer((sock) => {
      const id = nextId++; peers.set(id, sock); sock.setNoDelay(true);
      emit({ type: 'peer', id, on: true, addr: sock.remoteAddress });
      lines(sock, (l) => emit({ type: 'msg', from: id, data: l }));
      const bye = () => { if (peers.delete(id)) emit({ type: 'peer', id, on: false }); };
      sock.on('close', bye); sock.on('error', bye);
    });
    let port = PORT;
    for (;;) {
      try { await new Promise((ok, no) => { server.once('error', no); server.listen(port, '0.0.0.0', () => { server.off('error', no); ok(); }); }); break; }
      catch (err) { if (port > PORT + 8) throw err; port += 2; }
    }
    beaconMsg = Buffer.from(JSON.stringify({ hr: 1, port, info: JSON.parse(info || '{}') }));
    const udp = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    udp.on('error', () => {});
    udp.bind(() => { try { udp.setBroadcast(true); } catch (_) {} });
    const call = () => { if (!server) { clearInterval(beacon); udp.close(); return; } const to = new Set(['255.255.255.255', ...addrs().map(bcast)]); for (const a of to) udp.send(beaconMsg, FIND, a, () => {}); };
    beacon = setInterval(call, 1000); setTimeout(call, 50);
    return { addrs: addrs().map((a) => a.address), port };
  });
  ipc.handle('netFind', (e, on) => {
    wc = e.sender;
    if (ear) { try { ear.close(); } catch (_) {} ear = null; }
    if (!on) return true;
    ear = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    ear.on('error', () => {});
    ear.on('message', (msg, r) => { try { const m = JSON.parse(msg.toString()); if (m.hr === 1) emit({ type: 'found', addr: r.address, port: m.port, info: m.info }); } catch (_) {} });
    ear.bind(FIND);
    return true;
  });
  ipc.handle('netJoin', (e, addr, port) => new Promise((ok, no) => {
    wc = e.sender; stopAll();
    const s = net.connect({ host: addr, port: port || PORT, timeout: 5000 });
    s.once('connect', () => { s.setTimeout(0); s.setNoDelay(true); conn = s; lines(s, (l) => emit({ type: 'msg', from: 0, data: l })); s.on('close', () => { if (conn === s) { conn = null; emit({ type: 'closed', why: 'The host left the game' }); } }); ok(true); });
    s.once('timeout', () => { s.destroy(); no(new Error('No game answered at ' + addr)); });
    s.once('error', (err) => no(new Error('Could not reach ' + addr + ' (' + err.code + ')')));
  }));
  ipc.on('netSend', (e, to, text) => {
    const line = text.replace(/\n/g, ' ') + '\n';
    if (conn) { conn.write(line); return; }
    if (to === -1) for (const s of peers.values()) s.write(line); else { const s = peers.get(to); if (s) s.write(line); }
  });
  ipc.handle('netLeave', () => { stopAll(); if (ear) { try { ear.close(); } catch (_) {} ear = null; } return true; });
}
module.exports = { setup };
