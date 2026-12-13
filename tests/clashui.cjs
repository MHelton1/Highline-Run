// Build 44 in the page: the menu switches, a rival crew run, the crate clash from the menu, and traffic law.
// usage: node tests/clashui.cjs [outdir]
const { chromium } = require('playwright'); const path = require('path'); const fs = require('fs');
const OUT = process.argv[2] || path.join(__dirname, 'shots'); fs.mkdirSync(OUT, { recursive: true });
let bad = 0; const check = (name, ok, info) => { console.log(name.padEnd(12), ok ? 'ok  ' : 'FAIL', JSON.stringify(info ?? '')); if (!ok) bad++; };
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await (await b.newContext({ viewport: { width: 1280, height: 720 } })).newPage(); p.setDefaultTimeout(120000); const errs = [];
  p.on('pageerror', (e) => errs.push('PAGEERR ' + e.message)); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto('file://' + path.join(__dirname, '..', 'dist', 'local.html') + (process.env.REGION ? '#r=' + process.env.REGION : ''));
  await p.waitForSelector('#go:not([hidden])', { timeout: 120000 });
  await p.evaluate(() => window.__game.pinQuality(1));
  await p.click('#go');
  // menu switches
  await p.keyboard.press('Escape'); await p.waitForSelector('#dlg-clash'); await p.click('#dlg-settings'); await p.waitForSelector('#dlg-law');
  check('switches', await p.evaluate(() => [document.querySelector('#dlg-law').textContent, document.querySelector('#dlg-crews').textContent].join('|')) === 'Traffic law off|Rival crews on');
  await p.click('#dlg-law'); check('law on', await p.evaluate(() => window.__game.store.data.law === true));
  await p.click('#dlg-go');
  // a crew run, started now
  await p.evaluate(() => { const g = window.__game; g.game.crewT = 0; g.advance(0.5); });
  const cr = await p.evaluate(() => { const g = window.__game, r = g.game.crewRun; return r && { crew: r.crew.name, from: r.from.name, to: r.to.name, state: r.state }; });
  check('crew run', !!cr, cr);
  if (cr) {
    await p.evaluate(() => { const g = window.__game, r = g.game.crewRun.cars[0].car, f = r.fwd; g.car.place(r.pos.x - f.x * 14, r.pos.z - f.z * 14, Math.atan2(f.x, f.z)); g.advance(0.3); });
    await p.waitForTimeout(2500); await p.screenshot({ path: `${OUT}/crew-run.png` });
    check('crew drawn', await p.evaluate(() => window.__game.crewVis) === 2);
    // knock the crate loose and take it
    await p.evaluate(() => { const g = window.__game, run = g.game.crewRun; run.drop(run.carrier); g.car.place(run.crate.x, run.crate.z + 0.5, 0); g.advance(0.6); });
    const j = await p.evaluate(() => { const g = window.__game; return g.game.job && { kind: g.game.job.kind, to: g.game.job.to.name, pay: g.game.job.pay }; });
    check('hijacked', j && j.kind === 'hijack', j);
    await p.evaluate(() => { const g = window.__game; g.game.job = null; g.game.crewRun = null; g.game.refill(null); g.advance(0.3); });
  }
  // traffic law: speeding on the ring road past a patrol
  const law = await p.evaluate(() => {
    const g = window.__game, G = g.game, pt = G.patrols[0], r = pt.ring, i = (pt.idx + 25) % r.n, j = (i + 1) % r.n;
    g.car.place(r.x[i], r.z[i], Math.atan2(r.x[j] - r.x[i], r.z[j] - r.z[i])); g.advance(0.3);
    for (let k = 0; k < 20 && !G.wanted; k++) { g.car.vel.copy(g.car.fwd).multiplyScalar(38); g.advance(0.15, { steer: 0, throttle: 1, brake: 0, handbrake: false, analog: true }); }
    return { wanted: G.wanted, limit: G.limit };
  });
  check('law', law.wanted, law);
  await p.waitForTimeout(1500); await p.screenshot({ path: `${OUT}/law.png` });
  await p.evaluate(() => { const g = window.__game; g.game.scatter(); g.advance(0.3); });
  // the crate clash from the menu
  await p.keyboard.press('Escape'); await p.waitForSelector('#dlg-clash'); await p.click('#dlg-clash');
  const c0 = await p.evaluate(() => { const g = window.__game, c = g.clash; return c && { state: c.state, cars: c.members.length, bases: c.teams.map((t) => t.base.name) }; });
  check('clash on', c0 && c0.cars === 6, c0);
  await p.evaluate(() => window.__game.advance(4));
  await p.waitForTimeout(2500); await p.screenshot({ path: `${OUT}/clash-start.png` });
  check('clash hud', await p.evaluate(() => !document.querySelector('#racecard').hidden && document.querySelector('#rposlbl').textContent === 'Score'));
  // drive the player onto the enemy crate: it is taken
  await p.evaluate(() => { const g = window.__game, f = g.clash.flags[1]; g.car.place(f.x + 1, f.z + 1, 0); g.advance(0.4); });
  check('take', await p.evaluate(() => { const c = window.__game.clash; return !!c.flags[1].carrier && c.flags[1].carrier.role === 'player'; }));
  await p.waitForTimeout(2000); await p.screenshot({ path: `${OUT}/clash-carry.png` });
  // home: score
  await p.evaluate(() => { const g = window.__game, b = g.clash.teams[0].base; g.car.place(b.x + 2, b.z + 2, 0); g.advance(0.4); });
  check('score', await p.evaluate(() => window.__game.clash.teams[0].score) === 1);
  await p.evaluate(() => window.__game.advance(20));
  await p.waitForTimeout(2000); await p.screenshot({ path: `${OUT}/clash-play.png` });
  await p.keyboard.press('Escape'); await p.waitForSelector('#dlg-clash-quit'); await p.click('#dlg-clash-quit');
  check('left', await p.evaluate(() => !window.__game.clash && window.__game.mode === 'roam'));
  check('errors', errs.length === 0, errs);
  console.log(bad ? `clashui: ${bad} failed` : 'clashui: all checks passed'); await b.close(); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
