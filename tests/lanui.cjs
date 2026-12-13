// WiFi games in the page (build 46), two copies of the game in one browser joined by a pretend network run from this
// script (standing in for the apps' network layer, offline/app/lan.js and HrNative): host, find, join with two
// players on the second device (split screen), race, see each other's cars, results, back to the lobby, leave.
// usage: node tests/lanui.cjs
const { chromium } = require('playwright');
const path = require('path');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  let bad = 0; const check = (name, ok, v) => { if (!ok) bad++; console.log(name.padEnd(10), ok ? 'ok  ' : 'BAD ', JSON.stringify(v)); };
  // the pretend WiFi: page 0 or 1; the host's peers are numbered from 1
  const pages = [], errs = []; let hostAt = null, nextId = 1; const peers = new Map(), connOf = new Map(), finding = new Set();
  const ev = (i, e) => pages[i].evaluate((e) => window.__netEv && window.__netEv(e), e).catch(() => {});
  const call = async (i, m, a) => {
    if (m === 'host') { hostAt = i; for (const f of finding) if (f !== i) ev(f, { type: 'found', addr: '10.0.0.' + (i + 1), port: 47800, info: JSON.parse(a[0]) }); return { addrs: ['10.0.0.' + (i + 1)], port: 47800 }; }
    if (m === 'find') { if (a[0]) { finding.add(i); if (hostAt != null && hostAt !== i) ev(i, { type: 'found', addr: '10.0.0.' + (hostAt + 1), port: 47800, info: { game: 'highline', proto: 1, name: 'Dev' + hostAt, players: 1, max: 4 } }); } else finding.delete(i); return true; }
    if (m === 'join') { if (hostAt == null) throw new Error('No game answered'); const id = nextId++; peers.set(id, i); connOf.set(i, id); ev(hostAt, { type: 'peer', id, on: true, addr: 'x' }); return true; }
    if (m === 'send') { const [to, text] = a; if (connOf.has(i)) ev(hostAt, { type: 'msg', from: connOf.get(i), data: text }); else if (to === -1) for (const p of peers.values()) ev(p, { type: 'msg', from: 0, data: text }); else if (peers.has(to)) ev(peers.get(to), { type: 'msg', from: 0, data: text }); return true; }
    if (m === 'leave') { if (connOf.has(i)) { const id = connOf.get(i); connOf.delete(i); peers.delete(id); ev(hostAt, { type: 'peer', id, on: false }); } if (hostAt === i) { for (const p of peers.values()) ev(p, { type: 'closed', why: 'The host left the game' }); peers.clear(); hostAt = null; } return true; }
  };
  for (let i = 0; i < 2; i++) {
    const ctx = await b.newContext({ viewport: { width: 1000, height: 600 } });
    await ctx.exposeFunction('__netCall', (m, a) => call(i, m, a));
    await ctx.addInitScript((i) => { window.desktop = { fullscreen: () => Promise.resolve(false), isFullscreen: () => Promise.resolve(false), quit: () => {}, net: { name: 'Dev' + i, host: (x) => window.__netCall('host', [x]), find: (on) => window.__netCall('find', [on]), join: (a, p) => window.__netCall('join', [a, p]), send: (to, t) => { window.__netCall('send', [to, t]); }, leave: () => window.__netCall('leave', []) }, onNet: (fn) => { window.__netEv = fn; } }; }, i);
    const p = await ctx.newPage(); p.setDefaultTimeout(120000); pages.push(p);
    p.on('pageerror', (e) => errs.push(i + ': ' + e.message)); p.on('console', (m) => { if (m.type() === 'error') errs.push(i + ': ' + m.text()); });
    await p.goto('file://' + path.join(__dirname, '..', 'dist', 'local.html') + '#r=desert');
  }
  const [A, B] = pages;
  for (const p of pages) { await p.waitForSelector('#go:not([hidden])', { timeout: 300000 }); await p.click('#go'); await p.evaluate(() => { const g = window.__game; g.pinQuality(1); g.traffic.on = false; g.store.data.traffic = false; }); }
  // A hosts from the menu
  await A.keyboard.press('Escape'); await A.click('#dlg-duo'); await A.click('#dlg-lan');
  await A.waitForSelector('#lan-host'); await A.click('#lan-host'); await A.waitForSelector('#lan-members');
  check('hosting', await A.evaluate(() => document.getElementById('lan-where').textContent.includes('10.0.0.1')), await A.evaluate(() => document.getElementById('lan-where').textContent));
  // B finds it, picks two players here, joins
  await B.keyboard.press('Escape'); await B.click('#dlg-duo'); await B.click('#dlg-lan');
  await B.click('#lan-n2'); await B.waitForSelector('#lan-game-0'); await B.click('#lan-game-0'); await B.waitForSelector('#lan-members');
  await A.waitForFunction(() => window.__game.lanInfo().players === 3);
  const lobby = await A.evaluate(() => [...document.querySelectorAll('#lan-members dd')].map((e) => e.textContent).join('|'));
  check('lobby', /Dev0 \(this device\)\|1 player\|Dev1\|2 players/.test(lobby), lobby);
  // the race
  const ev0 = await A.evaluate(() => window.__game.lanInfo().events[1].id);
  await A.click('#lan-ev-' + ev0); await A.click('#lan-go');
  await B.waitForFunction(() => window.__game.mode === 'duel');
  const st = await B.evaluate(() => { const g = window.__game; return { mode: g.mode, car2: !!g.car2, split: document.body.classList.contains('duo'), others: g.lanCars.length, slots: g.duel.lanSlots.map((s) => s.slot) }; });
  check('start B', st.mode === 'duel' && st.car2 && st.split && st.others === 1 && st.slots.join() === '1,2', st);
  const sa = await A.evaluate(() => { const g = window.__game; return { mode: g.mode, car2: !!g.car2, one: document.body.classList.contains('lan1'), others: g.lanCars.length }; });
  check('start A', sa.mode === 'duel' && !sa.car2 && sa.one && sa.others === 2, sa);
  // each sees the others where they are
  await B.waitForFunction(() => window.__game.lanCars.every((r) => r.vis.car.visible), null, { timeout: 120000 }).catch(() => {});
  await A.waitForFunction(() => window.__game.lanCars.every((r) => r.vis.car.visible), null, { timeout: 120000 }).catch(() => {});
  const gap = await Promise.all([A.evaluate(() => { const c = window.__game.car.pos; return [c.x, c.z]; }), B.evaluate(() => { const r = window.__game.lanCars[0].veh.pos; return [r.x, r.z]; })]);
  check('seen', Math.hypot(gap[0][0] - gap[1][0], gap[0][1] - gap[1][1]) < 3, gap);
  const hud = await A.evaluate(() => document.getElementById('duo-n0').textContent + ' | ' + document.querySelector('#duo-p0 .who').textContent);
  check('hud', / of 3 \| Player 1$/.test(hud), hud);
  // the host ends it: everyone gets the results
  await A.evaluate(() => window.__game.lan.finish());
  await B.waitForSelector('#dlg-duo-table', { timeout: 120000 }); await A.waitForSelector('#dlg-duo-table', { timeout: 120000 });
  const rows = await B.evaluate(() => document.querySelectorAll('#dlg-duo-table dt').length);
  check('results', rows === 3 && await B.evaluate(() => !document.getElementById('dlg-duo-again')) && await A.evaluate(() => !!document.getElementById('dlg-duo-again')), rows);
  await A.click('#lan-lobby');
  await B.waitForFunction(() => window.__game.ui.kind === 'lan' && window.__game.mode === 'roam');
  check('lobby 2', await A.evaluate(() => window.__game.ui.kind === 'lan' && !window.__game.car2), null);
  // open map, then B leaves
  await A.click('#lan-ev-free'); await A.click('#lan-go'); await B.waitForFunction(() => window.__game.mode === 'duel' && window.__game.duel.free);
  await B.evaluate(() => { window.__game.pause(); }); await B.click('#dlg-quit'); await B.waitForSelector('#lan-leave'); await B.click('#lan-leave');
  await A.waitForFunction(() => window.__game.lanInfo().players === 1, null, { timeout: 120000 });
  check('left', await A.evaluate(() => window.__game.lan.race.slots.filter((s) => s.gone).length === 2), null);
  check('errors', errs.length === 0, errs.slice(0, 5));
  console.log(bad ? `lanui: ${bad} check(s) failed` : 'lanui: all checks passed');
  await b.close(); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
