// Menus drawn over the 3D view: the garage, race offers and results, and the pause menu.
import { REGIONS, REGION_IDS, BONUS_IDS } from './regions.js';
import { NITRO } from './stunts.js';
import { CARS, CAR_IDS, FIND_IDS, PRIZE_IDS, PAINTS, UPGRADES, TUNING, upgradeCost, stockTune, buildSpec, measure, rate, ratingFrom, classOf, classText, CLASSES } from './cars.js';
import { MEDALS, PLACES, LEVELS, KID_LEVEL, rankKey, prizes, medals, fitsClass, limitText } from './race.js';
import { regionGoals, garageGoals, isDone, paintLocked, regionComplete, REGION_PAINT } from './goals.js';
import { CUP_ROUNDS, POINTS, TROPHY, purse, cupTable } from './cup.js';
import { ACTIONS, P2_ACTIONS, PAD_ACTIONS, STYLES, STYLE_NAME, actionName, keyName, buttonName, menuButtons } from './binds.js';

const $ = (id) => document.getElementById(id);
// el('button', { class: 'btn', onclick: fn }, 'Text', child...)
function el(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const k in attrs || {}) { const v = attrs[k]; if (v == null || v === false) continue; if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'class') e.className = v; else if (k === 'style') e.style.cssText = v; else e.setAttribute(k, v === true ? '' : v); }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) e.append(kid);
  return e;
}
export const money = (n) => '$' + Math.round(n).toLocaleString('en-US');
export const clock = (t) => { const m = Math.floor(t / 60), s = t - m * 60; return m + ':' + (s < 10 ? '0' : '') + s.toFixed(1); };

// g: what the game lends the menus (see main.js)
export function createUI(g) {
  const garage = $('garage'), modal = $('modal'), dlg = $('dialog'), body = $('g-body'), start = $('start');
  let tab = 'cars', sel = 'hatch', place = null, kind = null, onBack = null, statT = 0, armed = false;
  const S = () => g.store.data;
  const top = () => (!modal.hidden ? dlg : !garage.hidden ? garage : !start.hidden ? start : null);
  const focusables = () => { const t = top(); return t ? [...t.querySelectorAll('button:not([disabled]), input:not([disabled])')].filter((e) => e.offsetParent !== null) : []; };
  const focusOn = (e) => { if (e) { e.focus({ preventScroll: true }); if (e.scrollIntoView) e.scrollIntoView({ block: 'nearest' }); } };

  // ---------- garage ----------
  const cache = new Map();
  function numbers(id) {       // measured on a test strip, so the bars always tell the truth about the car as built
    const own = S().cars[id], up = own ? own.up : [0, 0, 0, 0, 0, 0], tune = own ? own.tune : stockTune(id), key = id + up.join('') + TUNING.map((t) => tune[t.key]).join(',');
    let v = cache.get(key);
    if (!v) { const spec = buildSpec(id, up, tune), m = measure(spec, 120); v = { m, bars: rate(spec, m), mass: spec.mass, pr: ratingFrom(spec, m), tough: spec.tough ?? 1 }; cache.set(key, v); if (cache.size > 80) cache.delete(cache.keys().next().value); }
    return v;
  }
  function drawStats(id) {
    const n = numbers(id), metric = g.metric(), top = n.m.top * (metric ? 3.6 : 2.23694);
    const row = (name, f, val) => [el('dt', null, name), el('dd', { class: 'bar' }, el('i', { style: `transform:scaleX(${f.toFixed(3)})` })), el('dd', { class: 'val' }, val)];
    $('g-stats').replaceChildren(...row('Rating', (n.pr - 100) / 899, classText(n.pr)), ...row('Top speed', n.bars.speed, Math.round(top) + (metric ? ' km/h' : ' mph')), ...row('0–60 mph', n.bars.accel, n.m.t60.toFixed(1) + ' s'), ...row('Grip', n.bars.grip, ''), ...row('Off-road', n.bars.offroad, ''), ...row('Toughness', Math.min(1, n.tough / 2.2), n.tough < 0.75 ? 'Fragile' : n.tough < 0.95 ? 'Light' : n.tough < 1.2 ? 'Average' : n.tough < 1.6 ? 'Strong' : 'Very strong'));
    $('g-sub').textContent = CARS[id].drive + ' · ' + (metric ? Math.round(n.mass).toLocaleString('en-US') + ' kg' : (Math.round(n.mass * 2.20462 / 10) * 10).toLocaleString('en-US') + ' lb');
  }
  const buyCar = (id) => {
    const s = S(), c = CARS[id];
    if (s.cash < c.price) return g.audio.deny();
    s.cash -= c.price; s.cars[id] = { up: [0, 0, 0, 0, 0, 0], has: [0, 0, 0, 0, 0, 0], tune: stockTune(id), paint: c.paint }; s.car = id; g.store.commit(); g.audio.buy(); g.showCar(id, true); draw();
  };
  const driveCar = (id) => { S().car = id; g.store.commit(); g.audio.click(); g.showCar(id, true); draw(); };
  // parts you have bought stay yours: take a stage off to fit a lower class, and refit it later for nothing (build 39)
  const buyUpgrade = (t) => {
    const s = S(), own = s.cars[s.car], lv = own.up[t]; if (lv >= 3) return;
    if (!own.has) own.has = own.up.slice();
    if (lv < own.has[t]) { own.up[t] = lv + 1; g.store.commit(); g.audio.click(); g.showCar(s.car, true); draw(); return; }
    const cost = upgradeCost(s.car, t, lv); if (s.cash < cost) return g.audio.deny();
    s.cash -= cost; own.up[t] = lv + 1; own.has[t] = lv + 1; g.store.commit(); g.audio.buy(); g.showCar(s.car, true); draw();
  };
  const removeUpgrade = (t) => {
    const s = S(), own = s.cars[s.car]; if (own.up[t] <= 0) return;
    own.up[t]--; g.store.commit(); g.audio.click(); g.showCar(s.car, true); draw();
  };
  const tuneText = (t, v) => (t.min < 0 ? (Math.abs(v) < 0.005 ? 'Stock' : (v > 0 ? '+' : '−') + Math.round(Math.abs(v) * 100) + '%') : v < 0.005 ? 'Off' : Math.round(v * 100) + '%');
  function tuned(t, input, done) {
    const s = S(), v = Math.round(+input.value * 100) / 100; s.cars[s.car].tune[t.key] = v;
    $('g-tune-' + t.key + '-out').textContent = tuneText(t, v);
    g.showCar(s.car, true);
    clearTimeout(statT); statT = setTimeout(() => drawStats(s.car), done ? 0 : 180);
    if (done) g.store.commit();
  }

  function draw() {
    const s = S(), keep = document.activeElement && garage.contains(document.activeElement) ? document.activeElement.id : null;
    if (tab !== 'cars') sel = s.car;
    const c = CARS[sel], own = s.cars[sel];
    $('g-car').textContent = c.base.name; $('g-cash').textContent = money(s.cash);
    for (const [id, name] of [['g-tab-cars', 'cars'], ['g-tab-up', 'up'], ['g-tab-tune', 'tune']]) $(id).setAttribute('aria-selected', String(tab === name));
    drawStats(sel);
    const carActions = () => {
      const out = [];
      if (own) {
        out.push(el('div', { class: 'swatches', role: 'group', 'aria-label': 'Paint' }, el('span', { class: 'lbl' }, 'Paint'), PAINTS.map((p, i) => { const locked = paintLocked(S(), i), tip = locked ? `${p.name}: finish every goal in ${REGIONS[p.prize].name} to unlock` : p.name;
          return el('button', { id: 'g-paint-' + i, type: 'button', class: 'sw' + (locked ? ' locked' : ''), style: `--c:#${p.hex.toString(16).padStart(6, '0')}`, 'aria-label': tip, title: tip, 'aria-pressed': String(own.paint === i), 'aria-disabled': locked ? 'true' : null,
          onclick: () => { if (locked) { g.audio.deny(); return; } own.paint = i; g.store.commit(); g.audio.click(); g.showCar(sel); draw(); } }); })));
        out.push(sel === s.car ? el('p', { class: 'note' }, 'This is the car you are driving. Parts and tuning for it are on the other two tabs.')
          : el('button', { id: 'g-act', type: 'button', class: 'btn primary', onclick: () => driveCar(sel) }, 'Drive the ' + c.base.name));
      } else {
        const short = c.price - s.cash;
        out.push(el('button', { id: 'g-act', type: 'button', class: 'btn primary', disabled: short > 0, onclick: () => buyCar(sel) }, 'Buy for ' + money(c.price)));
        if (short > 0) out.push(el('p', { class: 'note' }, `You need ${money(short)} more. Cargo runs and race prizes pay cash.`));
      }
      return out;
    };
    const out = [];
    if (tab === 'cars') {
      const hidden = FIND_IDS.filter((id) => !s.cars[id] && (CARS[id].find !== 'speedway' || g.region === 'speedway')).length;
      for (const id of [...CAR_IDS, ...FIND_IDS.filter((f) => s.cars[f]), ...PRIZE_IDS.filter((f) => s.cars[f])]) {
        const cc = CARS[id], mine = s.cars[id], now = id === s.car;
        out.push(el('button', { id: 'g-car-' + id, type: 'button', class: 'caritem', 'aria-pressed': String(id === sel), onclick: () => { sel = id; g.audio.click(); g.showCar(id); draw(); } },
          el('span', { class: 'ci-name' }, cc.base.name),
          el('span', { class: 'ci-state ' + (now ? 'now' : mine ? 'own' : s.cash >= cc.price ? 'buy' : 'short') }, now ? 'Driving' : mine ? 'Owned' : money(cc.price)),
          id === sel && el('span', { class: 'ci-drive' }, cc.blurb)));
        if (id === sel) out.push(...carActions());          // paint and buy or drive sit right under the chosen car
      }
      if (hidden) out.push(el('p', { class: 'note', id: 'g-hidden' }, `${hidden === 3 ? 'Three' : hidden === 4 ? 'Four' : hidden === 1 ? 'One more' : hidden === 2 ? 'Two more' : hidden} ${hidden === 1 ? 'car is' : 'cars are'} hidden out in the wild, one in each region. They are not for sale: find them. Goals in the menu has a hint.`));
      // the other regions, reached from any garage
      for (const rid of [...REGION_IDS, ...(g.bonusOpen() ? BONUS_IDS : [])]) if (rid !== g.region) {
        out.push(el('div', { class: 'travel' }, el('span', { class: 'lbl' }, 'Travel'),
          el('p', { class: 'note' }, `${REGIONS[rid].name}: ${REGIONS[rid].blurb} Your cash, cars and parts come with you.`),
          el('button', { id: 'g-travel-' + rid, type: 'button', class: 'btn', onclick: () => { g.audio.click(); g.travel(rid); } }, 'Drive to ' + REGIONS[rid].name)));
      }
    } else if (tab === 'up') {
      UPGRADES.forEach((u, t) => {
        if (!own.has) own.has = own.up.slice();
        const lv = own.up[t], refit = lv < own.has[t], cost = lv < 3 && !refit ? upgradeCost(sel, t, lv) : 0;
        out.push(el('div', { class: 'uprow' },
          el('span', { class: 'up-name' }, u.name, el('span', { class: 'pips', role: 'img', 'aria-label': `Stage ${lv} of 3` }, [0, 1, 2].map((k) => el('i', { class: k < lv ? 'on' : k < own.has[t] ? 'off' : '' })))),
          el('span', { class: 'up-btns' },
            lv > 0 && el('button', { id: 'g-down-' + u.key, type: 'button', class: 'btn small', 'aria-label': `Take off ${u.name} stage ${lv}`, onclick: () => removeUpgrade(t) }, 'Take off'),
            el('button', { id: 'g-up-' + u.key, type: 'button', class: 'btn', disabled: lv >= 3 || s.cash < cost, onclick: () => buyUpgrade(t) }, lv >= 3 ? 'Fully fitted' : refit ? `Refit stage ${lv + 1} · free` : `Stage ${lv + 1} · ${money(cost)}`)),
          el('p', { class: 'up-what' }, u.what)));
      });
      const nos = !!s.nitro;      // the nitro kit: bought once, fits every car
      out.push(el('div', { class: 'uprow' },
        el('span', { class: 'up-name' }, 'Nitro kit'),
        el('button', { id: 'g-nitro', type: 'button', class: 'btn', disabled: nos || s.cash < NITRO.price, onclick: () => { const t = S(); if (t.nitro || t.cash < NITRO.price) return g.audio.deny(); t.cash -= NITRO.price; t.nitro = true; g.store.commit(); g.audio.buy(); g.showNitro(); draw(); } }, nos ? 'Fitted to every car' : `Buy · ${money(NITRO.price)}`),
        el('p', { class: 'up-what' }, `Fits every car you own. Hold NOS (${g.keyLabel('nitro')}, or ${g.padLabel('nitro')} on a controller) for a hard push. Drifts, jumps and steady driving refill it. Free driving only, not in races.`)));
    } else {
      for (const t of TUNING) {
        const v = own.tune[t.key], id = 'g-tune-' + t.key;
        const input = el('input', { id, type: 'range', min: t.min, max: t.max, step: t.step, value: v, 'aria-describedby': id + '-ends' });
        input.addEventListener('input', () => tuned(t, input, false)); input.addEventListener('change', () => tuned(t, input, true));
        out.push(el('div', { class: 'tunerow' }, el('label', { for: id }, t.name), el('output', { id: id + '-out', for: id }, tuneText(t, v)), input, el('div', { class: 'ends', id: id + '-ends' }, el('span', null, t.lo), el('span', null, t.hi))));
      }
      out.push(el('button', { id: 'g-stock', type: 'button', class: 'btn', onclick: () => { own.tune = stockTune(sel); g.store.commit(); g.audio.click(); g.showCar(sel, true); draw(); } }, 'Back to stock settings'));
      out.push(el('p', { class: 'note' }, 'Changes apply to the car straight away. Take it out, feel the difference, and come back to adjust.'));
    }
    body.replaceChildren(...out);
    if (tab === 'cars' && $('g-car-' + sel)) {                 // keep the chosen car and its button in view
      const top = (e) => e.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop, it = $('g-car-' + sel), last = $('g-act') || it;
      const a = top(it), z = top(last) + last.offsetHeight;
      if (a < body.scrollTop || z > body.scrollTop + body.clientHeight) body.scrollTop = Math.max(0, Math.min(a - 8, z + 12 - body.clientHeight));
    }
    focusOn((keep && $(keep) && !$(keep).disabled && $(keep)) || (keep ? focusables().find((e) => body.contains(e)) || $('g-leave') : null));
  }
  const setTab = (name) => { if (tab === name) return; tab = name; g.audio.click(); if (name !== 'cars' && sel !== S().car) { sel = S().car; g.showCar(sel); } draw(); body.scrollTop = 0; };
  $('g-tab-cars').addEventListener('click', () => setTab('cars')); $('g-tab-up').addEventListener('click', () => setTab('up')); $('g-tab-tune').addEventListener('click', () => setTab('tune'));
  $('g-leave').addEventListener('click', () => g.leaveGarage());

  // ---------- cards ----------
  function card(k, parts, back) {
    kind = k; onBack = back; dlg.className = 'dialog card ' + k; dlg.replaceChildren(...parts.flat().filter(Boolean)); modal.hidden = false; modal.scrollTop = 0;
    focusOn(dlg.querySelector('.btn.primary') || dlg.querySelector('button'));
  }
  const fact = (label, value, cls) => el('span', { class: cls || null }, el('span', { class: 'lbl' }, label), value);
  const dist = (m) => (g.metric() ? (m / 1000).toFixed(1) + ' km' : (m / 1609.34).toFixed(1) + ' mi');
  const rivalName = (r) => `#${r.num} ${CARS[r.car] ? CARS[r.car].base.name : r.name}`;

  // a row of choices where one is on
  const seg = (label, list) => el('div', { class: 'pick' }, el('span', { class: 'lbl' }, label), el('div', { class: 'seg', role: 'group', 'aria-label': label },
    list.map((o) => el('button', { id: o.id, type: 'button', 'aria-pressed': o.on ? 'true' : 'false', onclick: () => { if (!o.on) { g.audio.click(); o.pick(); focusOn($(o.id)); } } }, o.text))));

  // the events at this light, plus the cup at the light where its first round starts
  const hasCup = (group) => group.some((d) => d.base === CUP_ROUNDS[0]);
  const eventSeg = (def, group) => (group.length > 1 || hasCup(group)) && seg('Event', [...group.map((d) => ({ id: 'dlg-ev-' + d.id, text: d.short, on: d === def, pick: () => g.pickRace(d) })),
    ...(hasCup(group) ? [{ id: 'dlg-ev-cup', text: 'Cup', on: def === 'cup', pick: () => g.pickCup() }] : [])]);
  const teamName = (num) => `Team #${num}`;   // each team drives the event's own car, so the cup table names only the team
  // the cup table: place, driver, points (and this round's points)
  const cupRows = (cup, got) => cupTable(cup).flatMap((r, i) => [el('dt', { class: 'n' + (r.you ? ' you' : '') }, PLACES[i]), el('dd', { class: r.you ? 'you' : null }, r.you ? 'You' : teamName(r.num)),
    el('dd', { class: 't' + (r.you ? ' you' : '') }, `${r.pts} ${r.pts === 1 ? 'pt' : 'pts'}` + (got ? ` (+${got[r.you ? 'you' : String(r.num)] || 0})` : ''))]);

  // the championship card: its three rounds, points, purse, and the standings if one is under way
  function cupOffer(group) {
    const s = S(), info = g.cupInfo(), cup = info.cup, lv = cup ? cup.lv : s.kid ? KID_LEVEL : s.level;
    card('offer', [
      el('span', { class: 'lbl' }, 'Championship · 3 rounds'), el('h2', { id: 'dlg-title' }, info.name),
      eventSeg('cup', group),
      el('p', null, `Three races back to back against the same three teams: ${info.rounds.map((d, i) => `round ${i + 1}, the ${d.name}` + (d.laps > 1 ? ' (2 laps)' : '')).join('; ')}. Every finish scores points. The most points after round 3 takes the cup.`),
      el('div', { class: 'facts' }, fact('Points', POINTS.join(' · ')), fact('Your best', info.best ? (info.best === 1 ? 'Champion' : PLACES[info.best - 1]) : 'None yet'), fact('Teams', info.teams.map((t) => '#' + t.num).join(', '))),
      cup ? el('p', { class: 'note', id: 'dlg-cupnote' }, `${LEVELS[cup.lv].name} cup under way. Round ${cup.round + 1} of 3 is next: the ${info.rounds[cup.round].name}.`)
        : s.kid ? el('p', { class: 'note' }, 'Kid mode is on: the rivals take it easy and the car drives itself.') : seg('Difficulty', LEVELS.slice(0, 3).map((L, i) => ({ id: 'dlg-lv-' + i, text: L.name, on: i === lv, pick: () => { g.setLevel(i); cupOffer(group); } }))),
      cup ? el('dl', { class: 'rows', id: 'dlg-cuptable' }, cupRows(cup)) : el('dl', { class: 'rows' }, [1, 2, 3].map((p) => [el('dt', { class: 'n' }, PLACES[p - 1]), el('dd', null, TROPHY[p - 1] + ' trophy'), el('dd', { class: 'pay' }, money(purse(p, lv)))])),
      classNote(info.rounds[cup ? cup.round : 0], s),
      el('p', { class: 'note' }, info.carWon ? `You won the ${info.carName}.` : `Win the cup in all three regions to earn the ${info.carName}, a car that is not for sale. Race prize money is paid as well.`),
      el('div', { class: 'actions' },
        el('button', { id: 'dlg-go', type: 'button', class: 'btn primary', disabled: !s.kid && !fitsClass(info.rounds[cup ? cup.round : 0], numbers(s.car).pr), onclick: () => g.startCup() }, cup ? `Start round ${cup.round + 1}` : 'Start round 1'),
        cup && el('button', { id: 'dlg-restart', type: 'button', class: 'btn', onclick: () => { g.dropCup(); cupOffer(group); } }, 'Start the cup over'),
        el('button', { id: 'dlg-no', type: 'button', class: 'btn', onclick: () => g.declineRace() }, 'Not now')),
    ], () => g.declineRace());
  }

  // the class line on a race card: what the race takes, and whether the car you are driving fits (kid mode: any car)
  function classNote(def, s) {
    if (def.cls == null) return null;
    const pr = numbers(s.car).pr, name = CARS[s.car].base.name;
    if (s.kid) return el('p', { class: 'note', id: 'dlg-class' }, `${limitText(def.cls)}. Kid mode takes any car.`);
    if (fitsClass(def, pr)) return el('p', { class: 'note', id: 'dlg-class' }, `${limitText(def.cls)}. Your ${name} is ${classText(pr)}: good to go.`);
    return el('p', { class: 'note warn', id: 'dlg-class' }, `${limitText(def.cls)}. Your ${name} is ${classText(pr)}, too quick for this one. Drive a slower car, or take some parts off in the garage (you can refit them later for free).`);
  }

  // def: the event shown; group: every event that starts from this light
  function offer(def, group = [def]) {
    const s = S(), lv = s.kid ? KID_LEVEL : s.level, best = s.best[def.id], rank = s.rank[rankKey(def.id, lv)], road = def.kind !== 'trial', pay = prizes(def, lv);
    const rows = road ? pay.map((p, i) => [el('dt', { class: 'n' }, PLACES[i]), el('dd', null, 'place'), el('dd', { class: 'pay' }, money(p))])
      : medals(def, lv).map((t, i) => [el('dt', { class: 'n' }, MEDALS[i]), el('dd', null, 'Under ' + clock(t)), el('dd', { class: 'pay' }, money(pay[i]))]);
    card('offer', [
      el('span', { class: 'lbl' }, def.tag), el('h2', { id: 'dlg-title' }, def.name),
      eventSeg(def, group),
      el('p', null, def.blurb),
      el('div', { class: 'facts' }, fact('Distance', dist(def.dist)), def.kind === 'circuit' && fact('Laps', String(def.laps)), fact('Checkpoints', String(def.gates.length)),
        fact('Your best', best ? clock(best) : 'Not set'), fact(LEVELS[lv].name + ' result', rank ? (road ? PLACES[rank - 1] : MEDALS[rank - 1]) : 'None yet')),
      s.kid ? el('p', { class: 'note' }, 'Kid mode is on: the rivals take it easy and the car drives itself. Turn it off in the menu for Easy, Moderate or Hard.') : seg('Difficulty', LEVELS.slice(0, 3).map((L, i) => ({ id: 'dlg-lv-' + i, text: L.name, on: i === lv, pick: () => { g.setLevel(i); offer(def, group); } }))),
      g.ghostTime(def) != null && seg('Ghost', [{ id: 'dlg-gh-1', text: 'Race my ghost', on: s.ghost !== false, pick: () => { g.setGhost(true); offer(def, group); } }, { id: 'dlg-gh-0', text: 'No ghost', on: s.ghost === false, pick: () => { g.setGhost(false); offer(def, group); } }]),
      road && el('p', { class: 'note' }, 'On the grid: ' + def.rivals.map(rivalName).join(', ') + '. You start at the back.'),
      road && !s.kid && lv === 2 && el('p', { class: 'note', id: 'dlg-hardnote' }, 'Hard: any rival in a slower car than yours drives your car instead, with your parts. A real challenge.'),
      classNote(def, s),
      el('dl', { class: 'rows' }, rows),
      el('div', { class: 'actions' }, el('button', { id: 'dlg-go', type: 'button', class: 'btn primary', disabled: !s.kid && !fitsClass(def, numbers(s.car).pr), onclick: () => g.startRace(def) }, road ? 'Start race' : 'Start the clock'), el('button', { id: 'dlg-no', type: 'button', class: 'btn', onclick: () => g.declineRace() }, 'Not now')),
    ], () => g.declineRace());
  }

  // res: the race's result; note: { best: true } when this beat the saved best
  function results(race, note) {
    const def = race.def, res = race.result, road = def.kind !== 'trial', lv = race.level, pay = prizes(def, lv), times = road ? null : medals(def, lv);
    const head = road ? PLACES[res.pos - 1] + ' place' : res.medal >= 0 ? MEDALS[res.medal] + ' medal' : 'No medal this time';
    const table = road ? el('dl', { class: 'rows', id: 'dlg-table' }) : el('dl', { class: 'rows' }, times.map((t, i) => [el('dt', { class: 'n' + (i === res.medal ? ' you' : '') }, MEDALS[i]), el('dd', { class: i === res.medal ? 'you' : null }, 'Under ' + clock(t)), el('dd', { class: 'pay' }, money(pay[i]))]));
    card('results', [
      el('span', { class: 'lbl' }, def.name + ' · ' + (def.school ? 'Driving test' : LEVELS[lv].name)), el('h2', { id: 'dlg-title', class: (road ? res.pos === 1 : res.medal === 0) ? 'win' : null }, head),
      el('div', { class: 'facts' }, fact('Your time', clock(res.time)), note.best ? fact('Best', 'New best time', 'good') : note.prev ? fact('Best', clock(note.prev)) : null, fact('Prize', res.prize ? '+' + money(res.prize) : def.school && res.medal >= 0 ? 'Paid before' : 'None', res.prize ? 'good' : null)),
      table,
      note.ghost && el('p', { class: 'note', id: 'dlg-ghostnote' }, note.ghost),
      !road && res.medal < 0 && el('p', { class: 'note' }, def.school ? `Bronze needs ${clock(times[2])} or better. Everyone takes the tests in the same school car, so it is all in the driving.` : `Bronze needs ${clock(times[2])} or better. A car with more ground clearance and a tidier line between checkpoints both help.`),
      note.cup && cupResult(note.cup),
      note.cup && !note.cup.over ? el('div', { class: 'actions' }, el('button', { id: 'dlg-go', type: 'button', class: 'btn primary', onclick: () => g.nextCupRound() }, `Round ${note.cup.round + 1}: ${note.cup.next}`), el('button', { id: 'dlg-later', type: 'button', class: 'btn', onclick: () => g.raceDone() }, 'Later'))
        : note.cup ? el('div', { class: 'actions' }, el('button', { id: 'dlg-go', type: 'button', class: 'btn primary', onclick: () => g.raceDone() }, 'Continue'))
        : el('div', { class: 'actions' }, el('button', { id: 'dlg-go', type: 'button', class: 'btn primary', onclick: () => g.raceDone() }, 'Continue'), el('button', { id: 'dlg-again', type: 'button', class: 'btn', onclick: () => g.raceAgain() }, road ? 'Race again' : 'Try again')),
    ], () => g.raceDone());
    if (road) standings(race);
  }
  // the cup after a round: the table with this round's points, and at the end the trophy and the purse
  function cupResult(c) {
    return el('section', { class: 'cupres', id: 'dlg-cup' },
      el('h3', null, c.over ? (c.place === 1 ? `${c.name} champion!` : `${c.name}: ${PLACES[c.place - 1]} overall`) : `${c.name} after round ${c.round} of 3`),
      el('dl', { class: 'rows' }, cupRows(c.cup, c.got)),
      c.over && el('p', { class: 'note' + (c.place === 1 ? ' good' : '') }, (c.place <= 3 ? `${TROPHY[c.place - 1]} trophy. ` : '') + (c.prize ? `Cup purse +${money(c.prize)}.` : '') + (c.car ? ` You won the ${c.car}! It is waiting in your garage.` : '')),
      !c.over && el('p', { class: 'note' }, 'The cup is saved. You can stop here and pick it up again at the start light.'));
  }
  // the finishing order, redrawn as the other cars come in
  function standings(race) {
    const t = $('dlg-table'); if (!t || kind !== 'results') return;
    t.replaceChildren(...race.table().flatMap((r, i) => [el('dt', { class: 'n' + (r.you ? ' you' : '') }, PLACES[i]), el('dd', { class: r.you ? 'you' : null }, r.you ? 'You' : `#${r.num} ${r.name}`), el('dd', { class: 't' + (r.you ? ' you' : '') }, r.time != null ? clock(r.time) : 'Still racing')]));
  }

  // the menu (build 45): the things to do on the first card, every switch on a Settings card in groups, key help on its own card
  function pause() {
    const racing = g.racing(), opt = g.options(), clash = g.clashing();
    armed = false;
    const btn = (id, text, fn, extra) => el('button', { id, type: 'button', class: 'btn', onclick: fn, ...(extra || {}) }, text);
    card('pause', [
      el('span', { class: 'lbl' }, racing && !g.duoFree() ? 'Race paused' : 'Paused'), el('h2', { id: 'dlg-title' }, 'Menu'),
      el('p', { class: 'note', id: 'dlg-save' }, g.store.status()),
      (() => { const d = g.dailyInfo(); return el('div', { class: 'daily' + (d.done ? ' done' : ''), id: 'dlg-daily' }, el('span', { class: 'lbl' }, d.done ? 'Daily challenge · done' : `Daily challenge · ${money(d.pay)}`), el('span', { class: 'dtext' }, d.text), el('span', { class: 'dprog' }, d.done ? (d.streak > 1 ? `Done. ${d.streak} days in a row. A new one tomorrow` : 'Done. A new one tomorrow') : d.progress + (d.streak > 0 ? ` · streak ${d.streak}` : ''))); })(),
      el('div', { class: 'actions' },
        el('button', { id: 'dlg-go', type: 'button', class: 'btn primary', onclick: () => g.resume() }, 'Back to driving'),
        racing && !g.duoFree() && (!g.lanRace() || g.lanHosting()) && btn('dlg-restart', g.lanRace() ? 'Restart race (everyone)' : 'Restart race', () => g.restartRace()),
        racing && btn('dlg-quit', g.lanRace() ? (g.lanHosting() ? 'Back to the lobby (everyone)' : 'Back to the lobby') : g.duoFree() ? 'Back to one player' : 'Leave race', () => g.quitRace()),
        clash && btn('dlg-clash-quit', 'Leave the crate clash', () => g.quitClash()),
        btn('dlg-map', 'Map', () => g.map()),
        btn('dlg-goals', `Goals ${opt.goals.done}/${opt.goals.all}`, () => goals())),
      !racing && !clash && el('span', { class: 'lbl grp' }, 'Play'),
      !racing && !clash && el('div', { class: 'actions' },
        btn('dlg-clash', 'Crate clash (team)', () => g.startClash()),
        btn('dlg-duo', g.lanInfo().role ? 'WiFi game (lobby)' : 'Multiplayer', () => (g.lanInfo().role ? lan() : duelSetup())),
        btn('dlg-school', 'Driving tests', () => school())),
      el('span', { class: 'lbl grp' }, 'Options'),
      el('div', { class: 'actions' },
        btn('dlg-settings', 'Settings', () => settings()),
        btn('dlg-controls', 'Controls', () => controls()),
        btn('dlg-photo', 'Photo mode', () => g.photo()),
        btn('dlg-help', 'How to play', () => help()),
        g.fullInfo().exit && el('button', { id: 'dlg-exit', type: 'button', class: 'btn danger', onclick: () => g.quit() }, 'Exit game')),
    ], () => g.resume());
  }
  // every switch, in groups; a switch redraws this card and keeps the highlight on itself
  function settings(focus) {
    const opt = g.options(), s = S();
    armed = false;
    const flip = (id, text, fn, on) => el('button', { id, type: 'button', class: 'btn' + (on ? ' on' : ''), 'aria-pressed': on == null ? null : String(!!on), onclick: () => { const r = fn(); if (r && r.then) r.then(() => settings(id)); else settings(id); } }, text);
    const group = (name, ...kids) => [el('span', { class: 'lbl grp' }, name), el('div', { class: 'actions' }, ...kids)];
    card('settings', [
      el('span', { class: 'lbl' }, 'Menu'), el('h2', { id: 'dlg-title' }, 'Settings'),
      el('div', { class: 'actions' }, el('button', { id: 'dlg-go', type: 'button', class: 'btn primary', onclick: () => g.resume() }, 'Back to driving'), el('button', { id: 'dlg-back', type: 'button', class: 'btn', onclick: () => pause() }, 'Back to the menu')),
      group('Driving',
        flip('dlg-cruise', 'Auto throttle ' + (g.cruiseOn() ? (g.metric() ? 'on (130 km/h)' : 'on (80 mph)') : 'off'), () => g.toggleCruise(), g.cruiseOn()),
        flip('dlg-kid', 'Kid mode ' + (opt.kid ? 'on' : 'off'), () => g.toggleKid(), opt.kid),
        flip('dlg-damage', 'Crash damage ' + (s.damage ? 'on' : 'off'), () => g.toggleSetting('damage'), s.damage),
        flip('dlg-units', 'Speed in ' + (opt.metric ? 'km/h' : 'mph'), () => g.toggleUnits()),
        opt.touch && flip('dlg-tilt', 'Steering: ' + (opt.tilt ? 'tilt' : 'buttons'), () => g.toggleTilt(), opt.tilt),
        opt.canBuzz && flip('dlg-buzz', 'Vibration ' + (opt.buzz ? 'on' : 'off'), () => g.toggleBuzz(), opt.buzz)),
      group('World',
        flip('dlg-traffic', 'Traffic ' + (g.trafficOn() ? 'on' : 'off'), () => g.toggleTraffic(), g.trafficOn()),
        flip('dlg-law', 'Traffic law ' + (s.law ? 'on' : 'off'), () => g.toggleSetting('law'), s.law),
        flip('dlg-crews', 'Rival crews ' + (s.crews !== false ? 'on' : 'off'), () => g.toggleSetting('crews'), s.crews !== false),
        flip('dlg-extras', 'Interstate extras ' + (s.extras ? 'on' : 'off'), () => g.toggleSetting('extras'), s.extras),
        flip('dlg-easyoval', 'Speedway rivals: ' + (s.easyOval ? 'easier' : 'standard'), () => g.toggleSetting('easyOval'), s.easyOval),
        flip('dlg-weather', 'Weather: ' + opt.weather, () => g.nextWeather()),
        flip('dlg-time', 'Time: ' + opt.tod, () => g.nextTime())),
      group('Sound and screen',
        flip('dlg-sound', 'Sound ' + (opt.muted ? 'off' : 'on'), () => g.toggleMute(), !opt.muted),
        flip('dlg-music', 'Music ' + (opt.music ? 'on' : 'off'), () => g.toggleMusic(), opt.music),
        flip('dlg-tips', 'Tips ' + (g.tipsOn() ? 'on' : 'off'), () => g.toggleTips(), g.tipsOn()),
        flip('dlg-fps', 'Frame rate ' + (opt.fps ? 'shown' : 'hidden'), () => g.toggleFps(), opt.fps),
        g.fullInfo().can && el('button', { id: 'dlg-full', type: 'button', class: 'btn', 'aria-pressed': String(g.fullInfo().on), onclick: () => { g.toggleFull(); focusOn($('dlg-full')); } }, 'Full screen ' + (g.fullInfo().on ? 'on' : 'off'))),
      group('Testing and saves',
        flip('dlg-cash', 'Add $10,000 test cash', () => g.testCash()),
        !g.bonusOpen() && el('button', { id: 'dlg-bonus', type: 'button', class: 'btn', onclick: () => { g.testBonus(); settings('dlg-cash'); } }, 'Open the speedway and hypercar (test)'),
        el('button', { id: 'dlg-wipe', type: 'button', class: 'btn danger', onclick: () => { if (!armed) { armed = true; $('dlg-wipe').textContent = 'Press again to erase everything'; } else g.resetProgress(); } }, 'Erase saved progress')),
      el('p', { class: 'note' }, `Cash ${money(S().cash)}. The test buttons are here so the garage can be tried without grinding; they will go before release.`),
    ], () => pause());
    if (focus) focusOn($(focus));
  }
  // how to play: what used to sit under the menu buttons
  function help() {
    card('help', [
      el('span', { class: 'lbl' }, 'Menu'), el('h2', { id: 'dlg-title' }, 'How to play'),
      el('div', { class: 'actions' }, el('button', { id: 'dlg-back', type: 'button', class: 'btn primary', onclick: () => pause() }, 'Back to the menu')),
      el('dl', { class: 'keys' },
        el('dt', null, 'Drive'), el('dd', null, `${['gas', 'left', 'brake', 'right'].map((id) => g.keyLabel(id)).join(' ')} to drive, ${g.keyLabel('hand')} is the handbrake. Hold brake at a stop to reverse.`),
        el('dt', null, 'Controller'), el('dd', null, ['gas', 'brake', 'hand', 'nitro', 'reset', 'flip', 'camera', 'action', 'map', 'pause'].map((id) => `${g.padLabel(id)} ${actionName(id).toLowerCase()}`).join(', ') + ', left stick to steer.'),
        el('dt', null, 'Keys'), el('dd', null, ['action', 'reset', 'flip', 'camera', 'map', 'units', 'mute', 'music', 'time'].map((id) => `${g.keyLabel(id)} ${actionName(id).toLowerCase()}`).join(', ') + '. Change them in Controls.'),
        el('dt', null, 'Lights'), el('dd', null, 'Stop in amber to load cargo and green to deliver. Blue is a garage, violet a race, cyan the next checkpoint.'),
        el('dt', null, 'Crews'), el('dd', null, 'Rival crews haul crates between pickups. Ram the car carrying one to knock it loose, then drive over it and deliver it. In a crate clash, take the other crew\'s crate to your own pickup while your crate is at home; a hard knock makes a carrier drop it.'),
        el('dt', null, 'Traffic law'), el('dd', null, 'When it is on (Settings), patrols chase you for speeding past them (over 70 mph on roads, 45 in towns, 85 on the interstate), for crashes they see and for ramming them. Stop beside one and it is a fine; lose them and they forget.'),
        el('dt', null, 'Kid mode'), el('dd', null, 'The car drives forward by itself at a gentle speed, so only steering is needed. Hold brake to stop. Cargo jobs give more time, patrols are slower to catch you, and races get easy rivals.')),
    ], () => pause());
  }

  // ---------- goals: this region first, then the others, then the garage ----------
  // driving tests: five per region, each with its medal times, your best and medal, and a button to take it
  function school() {
    const s = S(), list = g.schoolTests(), got = list.filter((d) => s.rank[d.id] === 1).length;
    card('school', [
      el('span', { class: 'lbl' }, 'Menu'), el('h2', { id: 'dlg-title' }, 'Driving tests'),
      el('p', { class: 'note' }, `Five short tests on this map's roads, all in the same yellow school car. A better medal pays the difference once: bronze ${money(500)}, silver ${money(1000)}, gold ${money(2000)} in all. Gold here: ${got} of ${list.length}.`),
      el('ul', { class: 'goals school' }, list.map((d) => { const r = s.rank[d.id], best = s.best[d.id], md = medals(d, 1);
        return el('li', { class: r === 1 ? 'done' : null, id: 'test-' + d.key },
          el('span', { class: 'gname' }, d.name + (r ? ' · ' + MEDALS[r - 1] : '')),
          el('button', { id: 'test-go-' + d.key, type: 'button', class: 'btn' + (r ? '' : ' primary'), onclick: () => g.startTest(d.id) }, r ? 'Again' : 'Take it'),
          el('span', { class: 'ghint' }, d.blurb + ` Gold ${clock(md[0])}, silver ${clock(md[1])}, bronze ${clock(md[2])}.` + (best ? ` Your best ${clock(best)}.` : ''))); })),
      el('div', { class: 'actions' }, el('button', { id: 'dlg-back', type: 'button', class: 'btn primary', onclick: () => pause() }, 'Back to the menu')),
    ], () => pause());
  }
  function goals() {
    const s = S(), here = g.region, order = [here, ...REGION_IDS.filter((r) => r !== here)];
    const row = (q) => { const done = isDone(s, q.id);
      return el('li', { class: done ? 'done' : null, id: 'goal-' + q.id.replace('.', '-') },
        el('span', { class: 'gname' }, q.name),
        el('span', { class: 'gpay' }, done ? 'Done' : money(q.pay)),
        q.hint && !done ? el('span', { class: 'ghint' }, q.hint) : null,
        q.need > 1 && !done ? el('span', { class: 'gbar' }, el('span', { class: 'track' }, el('i', { style: `transform:scaleX(${(q.have / q.need).toFixed(3)})` })), el('b', null, `${q.have} / ${q.need}`)) : null); };
    const group = (title, sub, list) => el('section', { class: 'goalset' }, el('h3', null, title, el('span', null, `${list.filter((q) => isDone(s, q.id)).length} of ${list.length}`)), sub && el('p', { class: 'note' }, sub), el('ul', { class: 'goals' }, list.map(row)));
    card('goals', [
      el('span', { class: 'lbl' }, 'Menu'), el('h2', { id: 'dlg-title' }, 'Goals'),
      el('p', { class: 'note' }, 'Each goal pays once. Finish every goal in a region to unlock its own paint in the garage.'),
      el('div', { class: 'actions' }, el('button', { id: 'dlg-back', type: 'button', class: 'btn primary', onclick: () => pause() }, 'Back to the menu')),
      order.map((r) => group(REGIONS[r].name + (r === here ? ' (here)' : ''), regionComplete(s, r) ? `${regionGoals(s, r).every((q) => isDone(s, q.id)) ? 'All done. ' : ''}${PAINTS[REGION_PAINT[r]].name} paint unlocked.` : `Prize: ${PAINTS[REGION_PAINT[r]].name} paint.`,
        regionGoals(s, r).map((q) => { const k = q.id.split('.')[1], h = r === here ? g.findHints() : null; return h && h[k] ? { ...q, hint: h[k] } : q; }))),
      group('Garage', null, garageGoals(s)),
    ], () => pause());
  }

  // ---------- controls: every key and controller button can be changed ----------
  let ctlTab = 'keys', ctlWait = null, ctlMsg = '';
  const CTL_LISTS = { keys: ACTIONS.map((a) => a.id), p2: P2_ACTIONS, pad: PAD_ACTIONS };
  const padShort = (name) => (name || '').replace(/\s*\(.*$/, '').trim() || 'A controller';
  function controls(t) {
    if (t && t !== ctlTab) { ctlTab = t; ctlMsg = ''; }
    const b = g.binds(), pad = g.padInfo(), set = ctlTab, mb = menuButtons(pad.kind);
    const label = (v) => (set === 'pad' ? buttonName(v, pad.kind) : keyName(v));
    const slot = (id, k) => { const v = b[set][id][k], waiting = !!ctlWait && ctlWait.id === id && ctlWait.slot === k;
      return el('button', { id: `ctl-${id}-${k}`, type: 'button', class: 'slot' + (waiting ? ' wait' : '') + (v == null ? ' empty' : ''), 'aria-label': `${actionName(id)}, ${k ? 'second' : 'first'} ${set === 'pad' ? 'button' : 'key'}: ${v == null ? 'none' : label(v)}`, onclick: () => bindSlot(id, k) },
        waiting ? (set === 'pad' ? 'Press a button' : 'Press a key') : v == null ? '—' : label(v)); };
    const note = set === 'keys' ? 'Pick a box, then press the key you want. Each action can have two keys. Escape always opens the menu.'
      : set === 'p2' ? "Player 2's keys in a two-player race. Player 1 keeps every keyboard key that player 2 does not use."
        : (pad.name ? `Found: ${padShort(pad.name)} (${STYLE_NAME[pad.kind]} buttons).` : 'No controller found yet. Connect one and press any button on it.') +
          ` Pick a box, then press the button you want. Steer with the left stick or the buttons below. In menus ${buttonName(mb.accept, pad.kind)} picks and ${buttonName(mb.back, pad.kind)} goes back.`;
    card('controls', [
      el('span', { class: 'lbl' }, 'Menu'), el('h2', { id: 'dlg-title' }, 'Controls'),
      seg('Set up', [{ id: 'ctl-tab-keys', text: 'Keyboard', on: set === 'keys', pick: () => controls('keys') }, { id: 'ctl-tab-p2', text: 'Player 2', on: set === 'p2', pick: () => controls('p2') }, { id: 'ctl-tab-pad', text: 'Controller', on: set === 'pad', pick: () => controls('pad') }]),
      el('p', { class: 'note', id: 'ctl-note' }, note),
      set === 'pad' && seg('Button names', STYLES.map((st) => ({ id: 'ctl-style-' + st, text: STYLE_NAME[st], on: b.style === st, pick: () => { g.setPadStyle(st); controls(); } }))),
      el('div', { class: 'binds', id: 'ctl-list' }, CTL_LISTS[set].map((id) => [el('span', { class: 'bname' }, actionName(id)), slot(id, 0), slot(id, 1)])),
      el('p', { class: 'note', id: 'ctl-msg', 'aria-live': 'polite' }, ctlMsg || ' '),
      el('div', { class: 'actions' },
        el('button', { id: 'ctl-back', type: 'button', class: 'btn primary', onclick: () => { g.cancelCapture(); pause(); } }, 'Back to the menu'),
        el('button', { id: 'ctl-reset', type: 'button', class: 'btn', onclick: () => { g.cancelCapture(); g.resetBinds(set); ctlMsg = 'Back to the standard ' + (set === 'pad' ? 'buttons.' : 'keys.'); controls(); focusOn($('ctl-reset')); } }, 'Reset to standard')),
    ], () => { if (ctlWait) g.cancelCapture(); else pause(); });
  }
  function bindSlot(id, k) {
    const set = ctlTab, kind0 = g.padInfo().kind, label = (v) => (set === 'pad' ? buttonName(v, kind0) : keyName(v));
    ctlWait = { id, slot: k };
    ctlMsg = set === 'pad' ? `Press the controller button for ${actionName(id)}. Waiting 6 seconds.` : `Press the key for ${actionName(id)}. Escape cancels, Delete clears the box.`;
    controls(); focusOn($(`ctl-${id}-${k}`));
    g.capture(set === 'pad' ? 'pad' : 'key', (v) => {
      ctlWait = null;
      if (v === undefined) ctlMsg = 'No change.';
      else { const from = g.setBind(set, id, k, v); ctlMsg = v == null ? `${actionName(id)}: box cleared.` : `${actionName(id)}: ${label(v)}` + (from ? `, taken off ${actionName(from)}.` : '.'); }
      if (kind === 'controls') { controls(); focusOn($(`ctl-${id}-${k}`)); }
    });
  }
  // ---------- big countdown numbers ----------
  const count = $('count');
  // two players: pick the event and player 2's car, then race head to head on a split screen
  let duoPick = null;
  function duelSetup(sel) {
    const info = g.duelInfo(); duoPick = duoPick || { ev: info.events[0].id, car: info.cars.includes('hatch') ? 'hatch' : info.cars[0] };
    if (sel) Object.assign(duoPick, sel);
    if (!info.events.some((e) => e.id === duoPick.ev)) duoPick.ev = info.events[0].id;
    if (!info.cars.includes(duoPick.car)) duoPick.car = info.cars[0];
    const ev = info.events.find((e) => e.id === duoPick.ev), ci = info.cars.indexOf(duoPick.car);
    card('duel', [
      el('span', { class: 'lbl' }, 'Multiplayer'), el('h2', { id: 'dlg-title' }, 'Two players'),
      el('p', { class: 'note' }, info.touch && !info.pads ? 'Two players need a keyboard or game controllers (a computer, a TV browser, or a tablet with controllers).' : (() => { const b = g.binds(), K = (set, id) => (b[set][id] || []).map(keyName)[0] || '?', four = (set) => ['gas', 'left', 'brake', 'right'].map((id) => K(set, id)).join(' ');
        return `Player 1: ${four('keys')}, ${K('keys', 'hand')} to slide. Player 2: ${four('p2')}, ${K('p2', 'hand')} to slide. With controllers: two, one each; one, it goes to player 2. Change keys in the menu, Controls.`; })()),
      seg('Event', info.events.map((e) => ({ id: 'dlg-duo-' + e.id, text: e.short || e.name, on: e.id === duoPick.ev, pick: () => duelSetup({ ev: e.id }) }))),
      el('p', { class: 'note' }, ev.free ? 'Open map: drive anywhere together, side by side from the nearest road. No race and no clock; an arrow points to the other car. Leave from the menu.' : ev.name + (ev.laps > 1 ? ` · ${ev.laps} laps` : '')),
      el('div', { class: 'pick' }, el('span', { class: 'lbl' }, 'Player 2 drives'), el('div', { class: 'seg' },
        el('button', { id: 'dlg-duo-prev', type: 'button', 'aria-label': 'Previous car', onclick: () => { g.audio.click(); duelSetup({ car: info.cars[(ci - 1 + info.cars.length) % info.cars.length] }); focusOn($('dlg-duo-prev')); } }, '◀'),
        el('button', { id: 'dlg-duo-car', type: 'button', 'aria-pressed': 'true' }, CARS[duoPick.car].base.name),
        el('button', { id: 'dlg-duo-next', type: 'button', 'aria-label': 'Next car', onclick: () => { g.audio.click(); duelSetup({ car: info.cars[(ci + 1) % info.cars.length] }); focusOn($('dlg-duo-next')); } }, '▶'))),
      el('p', { class: 'note' }, `Player 1 drives the ${CARS[info.p1].base.name}. No prize money; just bragging rights.`),
      el('div', { class: 'actions' },
        el('button', { id: 'dlg-duo-go', type: 'button', class: 'btn primary', onclick: () => g.startDuel(duoPick.ev, duoPick.car) }, ev.free ? 'Start driving' : 'Start the race'),
        el('button', { id: 'dlg-duo-back', type: 'button', class: 'btn', onclick: () => g.duelBack() }, 'Back')),
      el('span', { class: 'lbl grp' }, 'More players'),
      el('div', { class: 'actions' }, el('button', { id: 'dlg-lan', type: 'button', class: 'btn', onclick: () => lan() }, 'WiFi game: up to 4 players on 2+ devices')),
    ], () => g.duelBack());
  }
  function duelResults(res, set) {
    const t = res.times, name = ['Player 1', 'Player 2'];
    card('duelres', [
      el('span', { class: 'lbl' }, 'Two players'), el('h2', { id: 'dlg-title' }, `${name[res.winner]} wins!`),
      el('dl', { class: 'rows', id: 'dlg-duo-table' }, [res.winner, 1 - res.winner].map((w, k) => [el('dt', { class: 'n' }, k ? '2nd' : '1st'), el('dd', null, name[w]), el('dd', { class: 't' }, t[w] != null ? clock(t[w]) : 'Did not finish')])),
      res.gap != null ? el('p', { class: 'note' }, `Won by ${res.gap.toFixed(2)} s.`) : null,
      el('div', { class: 'actions' },
        el('button', { id: 'dlg-duo-again', type: 'button', class: 'btn primary', onclick: () => g.startDuel(set.def.id, set.p2) }, 'Race again'),
        el('button', { id: 'dlg-duo-other', type: 'button', class: 'btn', onclick: () => duelSetup() }, 'Other race'),
        el('button', { id: 'dlg-duo-done', type: 'button', class: 'btn', onclick: () => g.endDuel() }, 'Back to driving')),
    ], () => g.endDuel());
  }
  // ---------- WiFi games (build 46): find, host or join, the lobby, and the results ----------
  let lanEv = 'free', lanAddr = '';
  function lan(sel) {
    const L = g.lanInfo(), ci = L.cars.indexOf(L.p2), keep = document.activeElement && document.activeElement.id;
    if (sel && sel.ev) lanEv = sel.ev;
    if (!L.events.some((e) => e.id === lanEv)) lanEv = 'free';
    if (L.can && !L.role) g.lanFind(true);
    const here = el('div', { class: 'pick' }, el('span', { class: 'lbl' }, 'Players on this device'), el('div', { class: 'seg', role: 'group' },
      ...[1, 2].map((n) => el('button', { id: 'lan-n' + n, type: 'button', 'aria-pressed': String(L.n === n), onclick: () => { g.lanSet({ n }); lan(); focusOn($('lan-n' + n)); } }, n === 1 ? 'One' : 'Two, split screen'))));
    const p2 = L.n === 2 && el('div', { class: 'pick' }, el('span', { class: 'lbl' }, 'Second player here drives'), el('div', { class: 'seg' },
      el('button', { id: 'lan-prev', type: 'button', 'aria-label': 'Previous car', onclick: () => { g.lanSet({ p2: L.cars[(ci - 1 + L.cars.length) % L.cars.length] }); lan(); focusOn($('lan-prev')); } }, '◀'),
      el('button', { id: 'lan-car', type: 'button', 'aria-pressed': 'true' }, CARS[L.p2] ? CARS[L.p2].base.name : L.p2),
      el('button', { id: 'lan-next', type: 'button', 'aria-label': 'Next car', onclick: () => { g.lanSet({ p2: L.cars[(ci + 1) % L.cars.length] }); lan(); focusOn($('lan-next')); } }, '▶')));
    const msg = L.msg && el('p', { class: 'note warn', id: 'lan-msg' }, L.msg);
    let parts;
    if (!L.can) parts = [
      el('p', { class: 'note' }, 'Games over WiFi need the Highline Run app on each device: Windows, Linux or Android. A web browser is not allowed to talk to other devices on the WiFi, so the browser version can only play two on one screen.'),
      el('div', { class: 'actions' }, el('button', { id: 'dlg-back', type: 'button', class: 'btn primary', onclick: () => duelSetup() }, 'Back'))];
    else if (!L.role) parts = [
      el('p', { class: 'note' }, `Up to four players on the same WiFi, one or two on each device (two share a split screen; plug in or pair controllers). Windows, Linux and Android play together. One device hosts and picks the race; the others join. You play on ${L.region}.`),
      here, p2, msg,
      el('div', { class: 'actions' }, el('button', { id: 'lan-host', type: 'button', class: 'btn primary', onclick: () => g.lanHost() }, 'Host a game')),
      el('span', { class: 'lbl grp' }, 'Games on this WiFi'),
      L.games.length ? el('div', { class: 'actions lan-games' }, L.games.map((q, i) => el('button', { id: 'lan-game-' + i, type: 'button', class: 'btn', onclick: () => g.lanJoin(q.addr, q.port) }, `Join ${q.name} · ${q.players}/${q.max}`)))
        : el('p', { class: 'note', id: 'lan-none' }, 'Looking... A game shows here a second or two after another device starts hosting.'),
      el('div', { class: 'pick lan-addr' }, el('span', { class: 'lbl' }, 'Or join by address (shown on the host)'),
        el('div', { class: 'seg' }, el('input', { id: 'lan-ip', type: 'text', inputmode: 'decimal', placeholder: '192.168.1.20', value: lanAddr, 'aria-label': 'Host address', oninput: (e) => { lanAddr = e.target.value.trim(); } }),
          el('button', { id: 'lan-join', type: 'button', onclick: () => { const [a, pt] = lanAddr.split(':'); if (a) g.lanJoin(a, +pt || 47800); } }, 'Join'))),
      el('div', { class: 'actions' }, el('button', { id: 'dlg-back', type: 'button', class: 'btn', onclick: () => { g.lanFind(false); duelSetup(); } }, 'Back'))];
    else {
      const rows = L.members.map((m, i) => [el('dt', { class: 'n' }, i ? 'Joined' : 'Host'), el('dd', { class: m.me ? 'you' : null }, m.name + (m.me ? ' (this device)' : '')), el('dd', { class: 't' }, m.n === 2 ? '2 players' : '1 player')]);
      const ev = L.events.find((e) => e.id === lanEv);
      parts = [
        el('p', { class: 'note', id: 'lan-where' }, L.host ? `You are hosting on ${L.region}. Others on the WiFi see it under Multiplayer, WiFi game` + (L.addrs.length ? `, or can type ${L.addrs.join(' or ')}` + (L.port !== 47800 ? ':' + L.port : '') : '') + '.' : `In ${L.members[0] ? L.members[0].name : 'the host'}'s game. Waiting for the host to start.`),
        el('dl', { class: 'rows', id: 'lan-members' }, rows),
        el('p', { class: 'note' }, `${L.players} of ${L.max} players.`),
        here, p2, msg,
        L.host && seg('Event', L.events.map((e) => ({ id: 'lan-ev-' + e.id, text: e.short || e.name, on: e.id === lanEv, pick: () => lan({ ev: e.id }) }))),
        L.host && el('p', { class: 'note' }, ev.free ? 'Open map: everyone drives anywhere together from the nearest road to you. No race and no clock.' : ev.name + (ev.laps > 1 ? ` · ${ev.laps} laps` : '') + '. No prize money, just bragging rights.'),
        el('div', { class: 'actions' },
          L.host && el('button', { id: 'lan-go', type: 'button', class: 'btn primary', onclick: () => g.lanStart(lanEv) }, ev.free ? 'Start driving' : 'Start the race'),
          !L.host && L.racing && el('p', { class: 'note' }, 'A race is on. You join the next one.'),
          el('button', { id: 'lan-leave', type: 'button', class: 'btn', onclick: () => { g.lanLeave(); lan(); } }, L.host ? 'Stop hosting' : 'Leave the game'),
          el('button', { id: 'dlg-go', type: 'button', class: 'btn', onclick: () => g.resume() }, 'Drive while waiting')),
      ];
    }
    card('lan', [el('span', { class: 'lbl' }, 'Multiplayer'), el('h2', { id: 'dlg-title' }, 'WiFi game'), ...parts], () => { g.lanFind(false); duelSetup(); });
    if (keep && $(keep)) focusOn($(keep));
  }
  function lanResults(res) {
    const host = g.lanHosting(), mine = res.filter((r) => r.mine);
    card('duelres', [
      el('span', { class: 'lbl' }, 'WiFi game'), el('h2', { id: 'dlg-title' }, res.length && res[0].time != null ? `${res[0].name} wins!` : 'Race over'),
      el('dl', { class: 'rows', id: 'dlg-duo-table' }, res.map((r) => [el('dt', { class: 'n' }, PLACES[r.place - 1] || r.place + 'th'), el('dd', null, `${r.name} · ${r.device}`), el('dd', { class: 't' }, r.time != null ? clock(r.time) : r.gone ? 'Left' : 'Did not finish')])),
      el('div', { class: 'actions' },
        host && el('button', { id: 'dlg-duo-again', type: 'button', class: 'btn primary', onclick: () => g.restartRace() }, 'Race again'),
        el('button', { id: 'lan-lobby', type: 'button', class: 'btn' + (host ? '' : ' primary'), onclick: () => g.lanQuit() }, host ? 'Back to the lobby (everyone)' : 'Back to the lobby')),
    ], () => g.lanQuit());
  }
  function showCount(text, go) { count.textContent = text; count.classList.toggle('go', !!go); count.classList.remove('show'); void count.offsetWidth; count.classList.add('show'); }

  return {
    offer, cupOffer, results, standings, pause, settings, help, goals, showCount, duelSetup, duelResults, controls, lan, lanResults,
    padChanged() { if (kind === 'controls' && !modal.hidden && !ctlWait) { const f = document.activeElement && document.activeElement.id; controls(); if (f && $(f)) focusOn($(f)); } },
    openGarage(p) { place = p; tab = 'cars'; sel = S().car; $('g-place').textContent = p.name; garage.hidden = false; draw(); body.scrollTop = 0; focusOn($('g-leave')); },
    closeGarage() { garage.hidden = true; clearTimeout(statT); },
    close() { modal.hidden = true; kind = null; onBack = null; },
    redraw() { if (modal.hidden) return; const f = document.activeElement && document.activeElement.id; if (kind === 'pause') pause(); else if (kind === 'settings') settings(); else return; if (f && $(f)) focusOn($(f)); },
    refresh() { if (!garage.hidden) draw(); const s = $('dlg-save'); if (s && kind === 'pause') s.textContent = g.store.status(); },
    get kind() { return modal.hidden ? (garage.hidden ? null : 'garage') : kind; },
    get shown() { return sel; },
    // keyboard and controller: move the highlight, pick, go back, switch garage tab
    nav(dx, dy) {
      const list = focusables(); if (!list.length) return;
      const cur = document.activeElement, i = list.indexOf(cur);
      if (dx && i >= 0 && cur.type === 'range') { cur.value = +cur.value + dx * +cur.step * 2; cur.dispatchEvent(new Event('input', { bubbles: true })); cur.dispatchEvent(new Event('change', { bubbles: true })); return; }
      focusOn(list[i < 0 ? 0 : (i + (dy || dx) + list.length) % list.length]);
    },
    accept() { const list = focusables(), cur = document.activeElement; if (list.includes(cur)) cur.click(); else focusOn(list.find((e) => e.classList.contains('primary')) || list[0]); },
    back() { if (!modal.hidden) { if (onBack) onBack(); } else if (!garage.hidden) g.leaveGarage(); },
    tab(d) { if (kind === 'controls' && !modal.hidden && !ctlWait) { const t = ['keys', 'p2', 'pad']; controls(t[(t.indexOf(ctlTab) + d + 3) % 3]); focusOn($('ctl-tab-' + ctlTab)); return; }
      if (garage.hidden || !modal.hidden) return; const names = ['cars', 'up', 'tune']; setTab(names[(names.indexOf(tab) + d + 3) % 3]); focusOn($('g-tab-' + tab)); },
  };
}
