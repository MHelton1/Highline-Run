// The Android app's extras, in a browser that pretends to be the app (build 45): Exit game on the start screen and in
// the menu, the phone's back button (window.__hrBack) stepping through menus, and a controller that the app's
// MainActivity reports through window.__hrPad driving the car and working the menus.
// usage: node tests/androidui.cjs
const { chromium } = require('playwright');
const path = require('path');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const ctx = await b.newContext({ viewport: { width: 1280, height: 720 } });
  await ctx.addInitScript(() => { window.__exits = 0; window.Capacitor = { getPlatform: () => 'android', isNativePlatform: () => true, nativePromise: (pl, m) => { if (pl === 'HrNative' && m === 'exit') window.__exits++; return Promise.resolve({}); } }; });
  const p = await ctx.newPage(), errs = []; let bad = 0; p.setDefaultTimeout(90000);
  p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  const check = (name, ok, v) => { if (!ok) bad++; console.log(name.padEnd(10), ok ? 'ok  ' : 'BAD ', JSON.stringify(v)); };
  await p.goto('file://' + path.join(__dirname, '..', 'dist', 'local.html'));
  await p.waitForSelector('#go:not([hidden])', { timeout: 240000 });
  check('title', await p.evaluate(() => ({ quit: !document.getElementById('quitbtn').hidden, back: window.__hrBack() })).then((v) => (check.v = v, v.quit && v.back === 'exit')), check.v);
  await p.click('#go'); await p.evaluate(() => { const g = window.__game; g.pinQuality(1); g.traffic.on = false; });
  const kind = () => p.evaluate(() => ({ kind: window.__game.ui.kind, mode: window.__game.mode }));
  await p.evaluate(() => window.__hrBack()); await p.waitForTimeout(300);
  const menu = await p.evaluate(() => ({ kind: window.__game.ui.kind, exit: !!document.getElementById('dlg-exit'), full: !!document.getElementById('dlg-full'), settings: !!document.getElementById('dlg-settings'), law: !!document.getElementById('dlg-law') }));
  check('menu', menu.kind === 'pause' && menu.exit && !menu.full && menu.settings && !menu.law, menu);
  await p.click('#dlg-settings'); await p.waitForTimeout(300);
  const set = await p.evaluate(() => ({ kind: window.__game.ui.kind, law: !!document.getElementById('dlg-law'), groups: [...document.querySelectorAll('#dialog .lbl.grp')].map((e) => e.textContent) }));
  check('settings', set.kind === 'settings' && set.law && set.groups.join('|') === 'Driving|World|Sound and screen|Testing and saves', set);
  await p.evaluate(() => window.__hrBack()); await p.waitForTimeout(200);
  const up = await kind();
  await p.evaluate(() => window.__hrBack()); await p.waitForTimeout(200);
  const out = await kind();
  check('back', up.kind === 'pause' && out.kind === null && out.mode === 'roam', { up, out });
  // a controller from the app
  const pad = (btn = {}, axes = [0, 0, 0, 0]) => p.evaluate(([btn, axes]) => { const b = new Array(17).fill(0); for (const k in btn) b[k] = btn[k]; window.__hrPad([{ id: 'Xbox Wireless Controller (Vendor: 045e Product: 0b13)', axes, buttons: b }]); }, [btn, axes]);
  await pad(); await p.waitForTimeout(300);
  check('connect', await p.evaluate(() => ({ name: window.__game.input.padName(), kind: window.__game.input.padKind(), pads: window.__game.input.pads })).then((v) => (check.v = v, v.kind === 'xbox' && v.pads === 1 && /Xbox/.test(v.name))), check.v);
  await pad({ 7: 1 });
  const moved = await p.waitForFunction(() => window.__game.car.speed > 1, null, { timeout: 60000 }).then(() => true).catch(() => false);
  check('trigger', moved, await p.evaluate(() => +window.__game.car.speed.toFixed(2)));
  await pad({ 6: 1 }); await p.waitForFunction(() => Math.abs(window.__game.car.speed) < 0.5, null, { timeout: 60000 }).catch(() => {});
  await pad({ 9: 1 }); await p.waitForFunction(() => window.__game.ui.kind === 'pause', null, { timeout: 30000 }).catch(() => {});
  const paused = await kind(); await pad(); await p.waitForTimeout(400);
  await pad({ 13: 1 }); await p.waitForTimeout(600); await pad(); await p.waitForTimeout(400);
  const focus = await p.evaluate(() => document.activeElement && document.activeElement.id);
  await pad({ 1: 1 }); await p.waitForFunction(() => window.__game.ui.kind === null, null, { timeout: 30000 }).catch(() => {});
  const resumed = await kind(); await pad();
  check('pad menu', paused.kind === 'pause' && !!focus && resumed.kind === null, { paused, focus, resumed });
  await p.evaluate(() => window.__hrPad([])); await p.waitForTimeout(300);
  check('unplug', await p.evaluate(() => window.__game.input.pads) === 0, null);
  await p.evaluate(() => window.__game.pause()); await p.waitForTimeout(300);
  await p.click('#dlg-exit'); await p.waitForTimeout(300);
  check('exit', await p.evaluate(() => window.__exits) === 1, await p.evaluate(() => window.__exits));
  check('errors', errs.length === 0, errs.slice(0, 5));
  console.log(bad ? `android: ${bad} check(s) failed` : 'android: all checks passed');
  await b.close(); process.exit(bad ? 1 : 0);
})();
