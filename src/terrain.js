// World data: heightfield, roads, surface types. Pure math, no rendering (runs in node for tests).
export const SIZE = 4608, N = 1152, CELL = SIZE / N, HALF = SIZE / 2, V = N + 1;
import { REGIONS } from './regions.js';
export const SNOWLINE = 250, TREELINE = 222;
export const MUD_RUT = 0.2;   // the mud bog's ruts: how deep (m)
export const SURF = { ASPHALT: 0, DIRT: 1, GRASS: 2, ROCK: 3, SNOW: 4 };
export const SURF_NAME = ['Asphalt', 'Dirt', 'Grass', 'Rock', 'Snow'];
// grip, rolling resistance, slip angle (tan) where grip peaks
export const SURF_PHYS = [
  { mu: 1.05, rr: 0.013, peak: 0.14 },
  { mu: 0.80, rr: 0.030, peak: 0.20 },
  { mu: 0.66, rr: 0.055, peak: 0.22 },
  { mu: 0.74, rr: 0.040, peak: 0.18 },
  { mu: 0.42, rr: 0.075, peak: 0.26 },
];

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Gradient sets. The even one (12 directions, none square to the noise grid's own lines) is used for anything that
// gets folded into ridges; with the classic set, ridge crests come out as ruler-straight diagonal lines.
const GRAD8 = [[1, 1], [-1, 1], [1, -1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]];
const GRAD12 = Array.from({ length: 12 }, (_, k) => [Math.cos(k * Math.PI / 6) * 1.2, Math.sin(k * Math.PI / 6) * 1.2]);

function makeNoise(seed, G = GRAD8) {
  const rnd = mulberry32(seed), p = new Uint8Array(512), GN = G.length;
  const perm = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) { const j = (rnd() * (i + 1)) | 0; [perm[i], perm[j]] = [perm[j], perm[i]]; }
  for (let i = 0; i < 512; i++) p[i] = perm[i & 255];
  const F2 = 0.5 * (Math.sqrt(3) - 1), G2 = (3 - Math.sqrt(3)) / 6;
  return function (x, y) {
    const s = (x + y) * F2, i = Math.floor(x + s), j = Math.floor(y + s);
    const t = (i + j) * G2, x0 = x - (i - t), y0 = y - (j - t);
    const i1 = x0 > y0 ? 1 : 0, j1 = 1 - i1;
    const x1 = x0 - i1 + G2, y1 = y0 - j1 + G2, x2 = x0 - 1 + 2 * G2, y2 = y0 - 1 + 2 * G2;
    const ii = i & 255, jj = j & 255;
    let n = 0, tt, g;
    tt = 0.5 - x0 * x0 - y0 * y0; if (tt > 0) { g = G[p[ii + p[jj]] % GN]; tt *= tt; n += tt * tt * (g[0] * x0 + g[1] * y0); }
    tt = 0.5 - x1 * x1 - y1 * y1; if (tt > 0) { g = G[p[ii + i1 + p[jj + j1]] % GN]; tt *= tt; n += tt * tt * (g[0] * x1 + g[1] * y1); }
    tt = 0.5 - x2 * x2 - y2 * y2; if (tt > 0) { g = G[p[ii + 1 + p[jj + 1]] % GN]; tt *= tt; n += tt * tt * (g[0] * x2 + g[1] * y2); }
    return 70 * n;
  };
}

const smooth = (t) => { t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); };

function catmull(pts, closed, per) {
  const out = [], n = pts.length, segs = closed ? n : n - 1;
  const P = (i) => closed ? pts[(i + n) % n] : pts[Math.max(0, Math.min(n - 1, i))];
  for (let s = 0; s < segs; s++) {
    const a = P(s - 1), b = P(s), c = P(s + 1), d = P(s + 2);
    for (let k = 0; k < per; k++) {
      const t = k / per, t2 = t * t, t3 = t2 * t;
      out.push([
        0.5 * (2 * b[0] + (c[0] - a[0]) * t + (2 * a[0] - 5 * b[0] + 4 * c[0] - d[0]) * t2 + (3 * b[0] - a[0] - 3 * c[0] + d[0]) * t3),
        0.5 * (2 * b[1] + (c[1] - a[1]) * t + (2 * a[1] - 5 * b[1] + 4 * c[1] - d[1]) * t2 + (3 * b[1] - a[1] - 3 * c[1] + d[1]) * t3)]);
    }
  }
  if (!closed) out.push(pts[n - 1].slice());
  return out;
}

function resample(dense, closed, step) {
  const pts = closed ? dense.concat([dense[0]]) : dense, cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const total = cum[cum.length - 1], count = Math.round(total / step), ds = total / count;
  const xs = [], zs = [];
  let j = 0;
  const m = closed ? count : count + 1;
  for (let i = 0; i < m; i++) {
    const d = Math.min(i * ds, total);
    while (j < cum.length - 2 && cum[j + 1] < d) j++;
    const f = (d - cum[j]) / Math.max(1e-9, cum[j + 1] - cum[j]);
    xs.push(pts[j][0] + (pts[j + 1][0] - pts[j][0]) * f); zs.push(pts[j][1] + (pts[j + 1][1] - pts[j][1]) * f);
  }
  return { x: Float32Array.from(xs), z: Float32Array.from(zs), ds, n: m };
}

// opts.towns === false leaves the towns out (the handling tests measure the cars on open ground, not the buildings)
export function buildWorld(regionId = 'mountain', opts = {}) {
  if (typeof regionId !== 'string' || !REGIONS[regionId]) regionId = 'mountain';
  const RG = REGIONS[regionId], seed = RG.seed, snowline = RG.snow ? SNOWLINE : 1e9, treeline = RG.snow ? TREELINE : 1e9;
  const noise = makeNoise(seed, GRAD12), noise2 = makeNoise(seed + 101);
  const ROT = Array.from({ length: 6 }, (_, o) => [Math.cos(0.35 + o * 0.62), Math.sin(0.35 + o * 0.62)]);
  const mountain = (x0, z0) => {
    // bend the map a little before reading the ridges, so crests wander like real ones instead of running straight
    const x = x0 + 95 * noise2(x0 / 640 + 11.5, z0 / 640 - 4.2) + 26 * noise2(x0 / 190 - 7, z0 / 190 + 23);
    const z = z0 + 95 * noise2(x0 / 640 - 30.1, z0 / 640 + 17.7) + 26 * noise2(x0 / 190 + 41, z0 / 190 - 13);
    let f = 0, amp = 1, freq = 1 / 2100, sum = 0;
    for (let o = 0; o < 6; o++) {
      // big shapes are sharp ridges; the two finest layers are soft bumps, so small crests do not act as launch ramps.
      // Each layer is turned to its own angle so no grid direction repeats across layers.
      const c = ROT[o][0], sn = ROT[o][1];
      const nv = noise((x * c - z * sn) * freq + o * 17.3, (x * sn + z * c) * freq - o * 31.7);
      // (ridge crests are rounded off a little, which leaves far more of the mountain climbable than knife edges do)
      let r = o < 4 ? (1 - Math.sqrt(nv * nv + 0.016)) ** 2 : 0.5 + 0.5 * nv;
      f += r * amp; sum += amp; amp *= 0.34; freq *= 2.07;
    }
    f /= sum;
    const r2 = (x0 * x0 + z0 * z0) / (540 * 540);
    return 40 + Math.pow(f, 1.6) * 310 + 160 * Math.exp(-r2) + 28 * noise2(x0 / 420, z0 / 420);
  };
  // The desert: a wide basin floor with dune fields, broken by flat-topped mesas in two steps with cliffs between,
  // and a big central butte for the trail to cross.
  const desert = (x0, z0) => {
    const x = x0 + 120 * noise2(x0 / 700 + 3.1, z0 / 700 - 8.4) + 30 * noise2(x0 / 170 - 2, z0 / 170 + 6);
    const z = z0 + 120 * noise2(x0 / 700 - 21.7, z0 / 700 + 12.2) + 30 * noise2(x0 / 170 + 33, z0 / 170 - 19);
    const r2 = (x0 * x0 + z0 * z0) / (600 * 600);
    let h = 45 + 30 * noise2(x0 / 1100 + 4, z0 / 1100) + 7 * noise2(x0 / 160, z0 / 160 + 5);
    const field = smooth((noise2(x0 / 800 + 20, z0 / 800 - 6) - 0.05) / 0.3);                      // dunes, in patches
    h += field * 4.5 * (0.5 + 0.5 * Math.sin((x0 * 0.8 + z0 * 0.6) / 34 + 3 * noise2(x0 / 210, z0 / 210)));
    const m = noise(x / 900, z / 900) * 0.72 + noise(x / 330 + 7.7, z / 330 - 2.1) * 0.28 + 0.32 * Math.exp(-r2);
    const step1 = smooth((m - 0.2) / 0.08), step2 = smooth((m - 0.44) / 0.07);
    h += step1 * 48 + step2 * 42 + 70 * Math.exp(-r2 * 1.4);
    h += (2 + 3 * step1) * noise(x0 / 55 + 3, z0 / 55);                                               // weathering
    return h;
  };
  // The coast: green hills on a big headland, a central ridge for the trail, falling to beaches and, in places, cliffs.
  // Beyond the shore the sea floor drops away under the water (world.sea is the water level).
  const SEA = RG.sea ?? null;
  const coast = (x0, z0) => {
    const x = x0 + 110 * noise2(x0 / 650 + 5.3, z0 / 650 - 1.4) + 28 * noise2(x0 / 180 - 9, z0 / 180 + 2);
    const z = z0 + 110 * noise2(x0 / 650 - 14.2, z0 / 650 + 8.8) + 28 * noise2(x0 / 180 + 21, z0 / 180 - 7);
    const r = Math.hypot(x, z), a = Math.atan2(z, x), edge = 1290 + 120 * noise2(Math.cos(a) * 1.7 + 3, Math.sin(a) * 1.7 - 2) + 50 * noise2(Math.cos(a) * 5, Math.sin(a) * 5 + 7);
    const cliff = smooth((noise2(Math.cos(a) * 1.4 - 6, Math.sin(a) * 1.4 + 4) - 0.05) / 0.25);         // stretches of cliff
    const width = 240 - 180 * cliff;
    let land = smooth((edge - r) / width);
    if (HALF > 1600 && RG.outer) {   // bigger maps: a broken ring of islands out past a sea channel, for the outer loop road
      const R2 = HALF * 0.74 + 160 * noise2(Math.cos(a) * 1.6 + 21, Math.sin(a) * 1.6 - 13), w2 = 150 + 120 * noise2(Math.cos(a) * 2.6 + 9, Math.sin(a) * 2.6 - 4) + 40 * noise2(x / 300, z / 300);
      land = Math.max(land, smooth((w2 - Math.abs(r - R2)) / 110));
    }
    let hills = 0, amp = 1, freq = 1 / 900, sum = 0;
    for (let o = 0; o < 4; o++) { hills += (0.5 + 0.5 * noise(x * freq + o * 9.1, z * freq - o * 4.7)) * amp; sum += amp; amp *= 0.42; freq *= 2.1; }
    hills /= sum;
    const r2 = (x0 * x0 + z0 * z0) / (520 * 520);
    const top = 30 + 70 * hills * hills + 120 * Math.exp(-r2) + 30 * cliff * smooth((edge - r) / 120) * (1 - smooth((edge - r - 260) / 260));   // cliffs stand a little higher than beaches
    return SEA - 22 - 26 * (1 - land) + land * (22 + top);
  };
  // The speedway prairie (build 38): low rolling grassland, made dead flat round the oval, along the interstate, at
  // Trackside and all along the east edge, where the land runs on past the map beside the interstate (world.corridor).
  const SPEED = RG.layout === 'speedway';
  const SPW = { H0: 40, C: [-450, -350], LX: 280, R: 210, HW: 11, zM: 44, zI: -26, xI: 1000, miles: 20 };
  SPW.xE = SPW.xI + SPW.miles * 1609.34;
  // build 41: the figure 8 north of the Mile 10 truck stop (its drive 45 m past the mile 10 sign) and the
  // dirt oval north of Sundown Flats' roundabout (its south straight's middle level with the roundabout)
  SPW.fig8 = { R: 55, x: SPW.xI + 10 * 1609.34 + 45 - 55 * Math.SQRT2, z: SPW.zI + 12 + 70 + 55 };
  SPW.dirt = { L: 180, R: 55, x: SPW.xE + 55, z: SPW.zI + 195 };
  // build 42: the prairie trails (north side positive), where they swing, and where the spurs join the interstate
  SPW.spurs = [HALF + 60, SPW.xI + 5 * 1609.34 + 80, SPW.xI + 15 * 1609.34 + 80, SPW.xE - 760];
  const trailZ = (side, x) => SPW.zI + side * ((side > 0 ? 345 : 330) + 60 * Math.sin(x / 900 + (side > 0 ? 0 : 2)) + 8 * Math.sin(x / 240 + 1));   // bends of 4 km and more: open enough for 400 mph
  // Build 40: the speedway sits in a hot desert valley instead (inspired by the big valleys of the American
  // southwest): gently sloping gravel fans, a field of dunes to the north-east, a white salt pan to the south-west,
  // and bare brown mountains rising along the west, north and south edges (the east edge stays flat for the corridor)
  const plains = (x, z) => {
    let h = SPW.H0 + 5 * noise2(x / 1300 + 3, z / 1300 - 7) + 2.5 * noise2(x / 380 - 2, z / 380 + 5) + 0.6 * noise(x / 90, z / 90);
    const dunes = smooth((480 - Math.hypot(x - 900, z - 1250)) / 260);
    h += dunes * 11 * Math.pow(0.5 + 0.5 * Math.sin((x * 0.55 + z * 0.84) / 46 + 2.4 * noise2(x / 260, z / 260)), 1.6);
    h -= 2.5 * smooth((420 - Math.hypot(x + 1050, z + 880)) / 240);                                   // the salt pan lies low
    const edge = Math.max(-x - 1950, Math.abs(z) - 1300) * smooth((HALF - 260 - x) / 500);           // how far into the mountains
    if (edge > 0) {
      const ridge = 1 - Math.abs(noise2(x / 300 + 11, z / 300 - 4)), ridge2 = 1 - Math.abs(noise2(x / 110 - 3, z / 110 + 9));
      h += smooth(edge / 700) * (90 + 260 * ridge * ridge + 40 * ridge2) + 18 * smooth(edge / 160) * noise(x / 60, z / 60);
    }
    const oval = Math.hypot((x - SPW.C[0]) / 1.35, z - SPW.C[1]);
    const flat = Math.max(smooth((950 - oval) / 260), smooth((x - (HALF - 700)) / 450), x > 150 ? smooth((280 - Math.abs(z - SPW.zI)) / 140) : 0,
      x > -500 && x < 1100 ? smooth((230 - Math.abs(z - SPW.zM)) / 120) : 0);
    return h * (1 - flat) + SPW.H0 * flat;
  };
  const natural = SPEED ? plains : RG.ground === 'desert' ? desert : RG.ground === 'coast' ? coast : mountain;

  const heights = new Float32Array(V * V);
  for (let j = 0; j < V; j++) for (let i = 0; i < V; i++) heights[j * V + i] = natural(i * CELL - HALF, j * CELL - HALF);

  // ---- roads ----
  const roads = [];
  const limitSlope = (h, ds, g, closed, pinEnds) => {
    const n = h.length, m = g * ds;
    for (let pass = 0; pass < 3; pass++) {
      const a = Float32Array.from(h), b = Float32Array.from(h);
      const lim = closed ? 2 * n : n;
      for (let k = 1; k < lim; k++) { const i = k % n, p = (k - 1) % n; a[i] = Math.max(a[p] - m, Math.min(a[p] + m, a[i])); }
      for (let k = lim - 2; k >= 0; k--) { const i = k % n, p = (k + 1) % n; b[i] = Math.max(b[p] - m, Math.min(b[p] + m, b[i])); }
      for (let i = 0; i < n; i++) { const t = pinEnds ? i / (n - 1) : 0.5; h[i] = a[i] * (1 - t) + b[i] * t; }
    }
  };
  const blur = (h, w, closed, passes, pinEnds) => {
    const n = h.length;
    for (let p = 0; p < passes; p++) {
      const src = Float32Array.from(h);
      for (let i = 0; i < n; i++) {
        let s = 0, c = 0;
        const ww = closed ? w : Math.min(w, i, n - 1 - i);
        for (let k = -ww; k <= ww; k++) { s += src[closed ? (i + k + n) % n : i + k]; c++; }
        h[i] = s / c;
      }
      if (pinEnds) { h[0] = pinEnds[0]; h[n - 1] = pinEnds[1]; }
    }
  };

  // ---- rivers (only regions that list them): a centre line from the mouth out in the sea up into the hills, a width,
  // and a water level that climbs from the sea inland no faster than a steep stream. The valleys are cut into the
  // ground once the roads are in, so the roads keep their line and cross on bridges.
  const rivers = (RG.rivers || []).map((def, k) => {
    let s = resample(catmull(def.pts, false, 30), false, 4);
    const wig = [];                    // a gentle meander on top of the drawn line
    for (let i = 0; i < s.n; i++) {
      const a = Math.max(0, i - 1), b = Math.min(s.n - 1, i + 1); let tx = s.x[b] - s.x[a], tz = s.z[b] - s.z[a]; const l = Math.hypot(tx, tz); tx /= l; tz /= l;
      const off = 30 * noise2(i * s.ds / 240 + k * 7.3, 3.7 + k) * smooth(i / 15);
      wig.push([s.x[i] + tz * off, s.z[i] - tx * off]);
    }
    s = resample(wig, false, 4);
    const n = s.n, hw = new Float32Array(n), depth = new Float32Array(n), floor = new Float32Array(n), wl = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      hw[i] = (6 + 9 * (1 - t)) * (0.35 + 0.65 * (1 - smooth((t - 0.86) / 0.14))); depth[i] = 1.2 + 1.6 * (1 - t);
      const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1); let tx = s.x[b] - s.x[a], tz = s.z[b] - s.z[a]; const l = Math.hypot(tx, tz); tx /= l; tz /= l;
      let m = 1e9; for (const f of [-1, -0.5, 0, 0.5, 1]) m = Math.min(m, natural(s.x[i] + tz * f * (hw[i] + 14), s.z[i] - tx * f * (hw[i] + 14)));
      floor[i] = m;
    }
    blur(floor, 6, false, 2);
    for (let i = 0; i < n; i++) wl[i] = i === 0 ? SEA : Math.min(wl[i - 1] + s.ds * 0.12, Math.max(wl[i - 1], floor[i] - 3.5));
    blur(wl, 4, false, 2); for (let i = 1; i < n; i++) wl[i] = Math.max(wl[i], wl[i - 1], SEA);
    return { ...s, name: def.name, hw, depth, wl, floor };
  });
  // a road crossing a river stays well clear of the water: lift it there and smooth the lift out along the road
  const clearRivers = (s, h, closed, ends) => {   // (only the lift is smoothed, so the road elsewhere is untouched)
    if (!rivers.length) return;
    const need = new Float32Array(s.n).fill(-1e9);
    for (let i = 0; i < s.n; i++) for (const rv of rivers) for (let j = 0; j < rv.n; j += 2) {
      const d = Math.hypot(rv.x[j] - s.x[i], rv.z[j] - s.z[i]); if (d < rv.hw[j] + 60) need[i] = Math.max(need[i], rv.wl[j] + 6 - Math.max(0, d - rv.hw[j] - 20) * 0.12);
    }
    const lift = new Float32Array(s.n), gap = (i) => Math.max(0, need[i] - h[i]);
    for (let k = 0; k < 4; k++) { for (let i = 0; i < s.n; i++) lift[i] = Math.max(lift[i], gap(i)); blur(lift, 20, closed, 1, ends && [0, 0]); }
    for (let i = 0; i < s.n; i++) h[i] += Math.max(lift[i], gap(i));
  };

  // the speedway's roads: 0 the oval, 1 a dirt ranch road, 2 the pit lane, 3 Speedway Boulevard (pit lane, tunnel, Trackside,
  // on-ramp), 4 the interstate (20 miles, mostly past the map's east edge), 5 the roundabout at Sundown Flats
  const SP = SPEED ? speedwayRoads() : null;
  function speedwayRoads() {
    const { H0, C, LX, R, HW } = SPW, zF = C[1] + R, raw = [];
    const seg = (ax, az, bx, bz) => { const m = Math.ceil(Math.hypot(bx - ax, bz - az)); for (let k = 0; k < m; k++) raw.push([ax + (bx - ax) * k / m, az + (bz - az) * k / m]); };
    const arc = (cx, cz, a0, a1) => { const m = Math.ceil(Math.abs(a1 - a0) * R); for (let k = 0; k < m; k++) { const a = a0 + (a1 - a0) * k / m; raw.push([cx + Math.cos(a) * R, cz + Math.sin(a) * R]); } };
    // counter-clockwise, so every turn is a left: the frontstretch (with its dogleg) runs east, turns 1-2, back west, turns 3-4
    seg(C[0] - LX, zF, C[0], zF + 30); seg(C[0], zF + 30, C[0] + LX, zF); arc(C[0] + LX, C[1], Math.PI / 2, -Math.PI / 2);
    seg(C[0] + LX, C[1] - R, C[0] - LX, C[1] - R); arc(C[0] - LX, C[1], -Math.PI / 2, -1.5 * Math.PI);
    let pts = raw;
    for (let pass = 0; pass < 2; pass++) { const n = pts.length, W = 22, out = []; for (let i = 0; i < n; i++) { let sx = 0, sz = 0; for (let k = -W; k <= W; k++) { const q = pts[(i + k + n) % n]; sx += q[0]; sz += q[1]; } out.push([sx / (2 * W + 1), sz / (2 * W + 1)]); } pts = out; }
    const o = resample(pts, true, 2), n = o.n, h = new Float32Array(n), bank = new Float32Array(n), tanB = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const f = smooth((Math.abs(o.x[i] - C[0]) - (LX - 70)) / 140);              // 24 degrees through the turns, 5 on the straights
      tanB[i] = Math.tan((5 + 19 * f) * Math.PI / 180); bank[i] = -tanB[i];          // (left is the infield: the outside is higher)
      h[i] = H0 + 0.3 + HW * tanB[i];                                                // the inside edge sits on the infield
    }
    roads.push({ ...o, h, bank, closed: true, hw: HW, surf: SURF.ASPHALT, blend: 72, name: RG.ring, track: true, noTraffic: true, tex: 'track' });
    const oval = roads[0];
    const fr = (i) => { i = ((i % n) + n) % n; const a = (i - 1 + n) % n, b = (i + 1) % n; let tx = oval.x[b] - oval.x[a], tz = oval.z[b] - oval.z[a]; const l = Math.hypot(tx, tz); tx /= l; tz /= l; return { i, x: oval.x[i], z: oval.z[i], tx, tz, lx: tz, lz: -tx }; };
    // an open road from points carrying their own height: [x, z, h]
    const lay = (p3, extra) => {
      const r = resample(p3.map((q) => [q[0], q[1]]), false, 2), hh = new Float32Array(r.n); let j = 0;
      for (let i = 0; i < r.n; i++) { let bd = 1e18; for (let k = Math.max(0, j - 4); k < Math.min(p3.length, j + 40); k++) { const d = (p3[k][0] - r.x[i]) ** 2 + (p3[k][1] - r.z[i]) ** 2; if (d < bd) { bd = d; j = k; } } hh[i] = p3[j][2]; }
      const bb = p3[0].length > 3 ? new Float32Array(r.n) : null;   // a 4th value per point: banking (rise per metre to the left)
      if (bb) { let jj = 0; for (let i = 0; i < r.n; i++) { let bd = 1e18; for (let k = Math.max(0, jj - 4); k < Math.min(p3.length, jj + 40); k++) { const d = (p3[k][0] - r.x[i]) ** 2 + (p3[k][1] - r.z[i]) ** 2; if (d < bd) { bd = d; jj = k; } } bb[i] = p3[jj][3]; } }
      roads.push({ ...r, h: hh, closed: false, ...(bb ? { bank: bb } : {}), ...extra }); return roads[roads.length - 1];
    };
    // the frontstretch: from index 0 to its east end; its dogleg apex is the start and finish line
    let kEnd = 0, kApex = 0; for (let k = 0; k < n / 2; k++) { if (oval.x[k] < C[0] + LX) kEnd = k; if (oval.z[k] > oval.z[kApex]) kApex = k; }
    // ranch road (dirt): from Trackside south and round the west side of the prairie
    {
      const cps = [[100, SPW.zM + 6], [60, 300], [-300, 750], [-900, 1000], [-1500, 800], [-1820, 300], [-1760, -300], [-1500, -820]];
      const t = resample(catmull(cps, false, 60), false, 2), th = new Float32Array(t.n);
      for (let i = 0; i < t.n; i++) th[i] = natural(t.x[i], t.z[i]);
      blur(th, 30, false, 3); limitSlope(th, t.ds, 0.16, false); blur(th, 8, false, 2);
      for (let i = 0; i < 25; i++) th[i] += (H0 + 0.3 - th[i]) * (1 - smooth((i - 8) / 16));   // meets the boulevard level
      roads.push({ ...t, h: th, closed: false, hw: 3.5, surf: SURF.DIRT, blend: 95, name: RG.trail });
    }
    // pit lane: inside the frontstretch, 25 m in from the track's centre line, joining the apron at either end
    const k0 = -26, k1 = kEnd + 18, pitO = (k) => HW + 6.5 + (25 - HW - 6.5) * smooth((k - k0) / 45) * smooth((k1 - k) / 45), pit = [];
    // it meets the track at the foot of the banking, where both are level (build 39: it used to run onto the banking and
    // left a drop along its inner edge)
    for (let k = k0; k <= k1; k++) { const f = fr(k), oo = pitO(k); pit.push([f.x + f.lx * oo, f.z + f.lz * oo, H0 + 0.3]); }
    lay(pit, { hw: 6, surf: SURF.ASPHALT, blend: 40, name: RG.pit, pit: true });
    // Speedway Boulevard: off the pit lane into the infield, round, out under the pit lane and the track through the
    // tunnel, north to Trackside's main street, east through town and up the on-ramp onto the interstate
    const kt = kApex + 75, ft = fr(kt), fa = fr(kt + 24), Q = (u) => [ft.x + ft.lx * u, ft.z + ft.lz * u];
    // tunnel floor H0+0.3-DIP from u = 34 (inside the pit lane) to u = -16 (outside the wall); the ramps either side are
    // two matched curves (no kink at the top or the bottom, so nothing throws the car), LI m long on the infield side, LO outside
    const DIP = 5.3, F0 = 34, F1 = -16, LI = 78, LO = 100;
    const ease = (e, L) => { const t = Math.min(1, Math.max(0, e / L)); return DIP * (1 - (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t))); };
    const depth = (u) => u > F0 ? ease(u - F0, LI) : u < F1 ? ease(F1 - u, LO) : DIP;
    const cps = [[fa.x + fa.lx * 25, fa.z + fa.lz * 25], [fa.x + fa.lx * 62, fa.z + fa.lz * 62], [fr(kt + 17).x + ft.lx * 108, fr(kt + 17).z + ft.lz * 108],
      Q(132).map((v, c) => v + [ft.tx, ft.tz][c] * 24), Q(118), Q(96), Q(60), Q(20), Q(-20), Q(-60), Q(-100), Q(-136),
      [ft.x + 70, SPW.zM], [ft.x + 360, SPW.zM], [ft.x + 700, SPW.zM], [ft.x + 1000, SPW.zM], [SPW.xI - 120, SPW.zM - 8], [SPW.xI - 20, SPW.zI + 22], [SPW.xI + 90, SPW.zI + 8], [SPW.xI + 170, SPW.zI + 7]];
    const ac = resample(catmull(cps, false, 40), false, 2), a3 = [];
    for (let i = 0; i < ac.n; i++) {
      const dx = ac.x[i] - ft.x, dz = ac.z[i] - ft.z, u = dx * ft.lx + dz * ft.lz, side = Math.abs(dx * ft.tx + dz * ft.tz);
      a3.push([ac.x[i], ac.z[i], H0 + 0.3 - (side < 6 && u < F0 + LI + 4 && u > F1 - LO - 4 ? depth(u) : 0)]);
    }
    const acc = lay(a3, { hw: 5, surf: SURF.ASPHALT, blend: 60, name: RG.access, access: true });
    // the interstate: three lanes each way, dead flat and dead straight for 20 miles, and the roundabout at the end
    const isl = []; for (let x = SPW.xI; x <= SPW.xE + 0.01; x += 25) isl.push([x, SPW.zI, H0 + 0.3]);
    lay(isl, { hw: 12, surf: SURF.ASPHALT, blend: 90, name: RG.interstate, interstate: true, far: true, tex: 'interstate' });
    { const RR = 55, cx = SPW.xE + RR, rp = []; for (let k = 0; k < 172; k++) { const a = Math.PI + k / 172 * Math.PI * 2; rp.push([cx + Math.cos(a) * RR, SPW.zI - Math.sin(a) * RR]); }
      const r = resample(rp, true, 2); roads.push({ ...r, h: new Float32Array(r.n).fill(H0 + 0.3), closed: true, hw: 6, surf: SURF.ASPHALT, blend: 30, name: RG.farTown + ' roundabout', far: true, noTraffic: true }); }
    // Build 41, both off the interstate on the flat prairie: 6 a dirt figure 8 beside the Mile 10 truck stop (two round
    // lobes crossing at right angles, raced on dirt or as a mud bog), 7 a dirt oval north of Sundown Flats, and 8, 9 the
    // short dirt drives out to them (from the interstate, and from the roundabout)
    const flat = (r, extra) => { roads.push({ ...r, h: new Float32Array(r.n).fill(H0 + 0.3), far: true, noTraffic: true, surf: SURF.DIRT, ...extra }); return roads[roads.length - 1]; };
    const F8 = SPW.fig8, OV = SPW.dirt;
    {
      const R8 = F8.R, d = R8 * Math.SQRT2, t = R8 / Math.SQRT2, pts = [];
      const line = (ax, az, bx, bz) => { const m = Math.ceil(Math.hypot(bx - ax, bz - az)); for (let k = 0; k < m; k++) pts.push([F8.x + ax + (bx - ax) * k / m, F8.z + az + (bz - az) * k / m]); };
      const arc = (cx, a0, a1) => { const m = Math.ceil(Math.abs(a1 - a0) * R8); for (let k = 0; k < m; k++) { const a = a0 + (a1 - a0) * k / m; pts.push([F8.x + cx + Math.cos(a) * R8, F8.z + Math.sin(a) * R8]); } };
      // from the crossing up and right, clockwise round the east lobe, back through the crossing, anticlockwise round the west lobe
      line(0, 0, t, t); arc(d, 0.75 * Math.PI, -0.75 * Math.PI); line(t, -t, -t, t); arc(-d, 0.25 * Math.PI, 1.75 * Math.PI); line(-t, -t, 0, 0);
      flat(resample(pts, true, 2), { closed: true, hw: 6, blend: 30, name: RG.fig8, fig8: true, mudOk: true });
    }
    {
      const pts = [], { x: cx, z: cz, L, R: RO } = OV;
      const line = (ax, az, bx, bz) => { const m = Math.ceil(Math.hypot(bx - ax, bz - az)); for (let k = 0; k < m; k++) pts.push([ax + (bx - ax) * k / m, az + (bz - az) * k / m]); };
      const arc = (ax, a0, a1) => { const m = Math.ceil(Math.abs(a1 - a0) * RO); for (let k = 0; k < m; k++) { const a = a0 + (a1 - a0) * k / m; pts.push([ax + Math.cos(a) * RO, cz + Math.sin(a) * RO]); } };
      // anticlockwise seen from above (left turns): east along the south straight, round, west along the north one
      line(cx - L / 2, cz - RO, cx + L / 2, cz - RO); arc(cx + L / 2, -Math.PI / 2, Math.PI / 2); line(cx + L / 2, cz + RO, cx - L / 2, cz + RO); arc(cx - L / 2, Math.PI / 2, 1.5 * Math.PI);
      flat(resample(pts, true, 2), { closed: true, hw: 8, blend: 30, name: RG.dirtOval, dirtOval: true });
    }
    // Build 42: both tracks are banked like the speedway, outside higher: the figure 8's two lobes at 16 degrees (each
    // tilted into its own turn, level where the track crosses itself), the dirt oval at 20 degrees in the turns and 4 on
    // the straights. The inside edge sits on the ground; the outside is held up by a dirt berm (`rampW`, per sample,
    // wide enough for a gentle slope down to the prairie)
    const bankRoad = (road, deg, deg0, flatR) => {
      const n = road.n, B = 6, raw = new Float32Array(n), bank = new Float32Array(n), Rref = 55;
      let turn = 0; for (let i = 0; i < n; i++) { const a = (i + n - 1) % n, b = (i + 1) % n; const d = Math.atan2(road.x[b] - road.x[i], road.z[b] - road.z[i]) - Math.atan2(road.x[i] - road.x[a], road.z[i] - road.z[a]); turn += Math.atan2(Math.sin(d), Math.cos(d)); }
      const way = Math.abs(turn) > 3 ? Math.sign(turn) : 0;   // a loop turning one way overall (the oval): its straights lean the same way
      for (let i = 0; i < n; i++) {
        const a = (i - B + n) % n, b = (i + B) % n;
        let d = Math.atan2(road.x[b] - road.x[i], road.z[b] - road.z[i]) - Math.atan2(road.x[i] - road.x[a], road.z[i] - road.z[a]); d = Math.atan2(Math.sin(d), Math.cos(d));
        const f = smooth((Math.abs(d) / (B * road.ds) * Rref - 0.25) / 0.55);   // 0 on a straight, 1 round a 55 m turn
        raw[i] = -(way || Math.sign(d)) * Math.tan((deg0 + (deg - deg0) * f) * Math.PI / 180);   // turning left (yaw growing): the left side lower
      }
      blur(raw, 10, true, 2);
      for (let i = 0; i < n; i++) {
        const keep = flatR ? smooth((Math.hypot(road.x[i] - F8.x, road.z[i] - F8.z) - flatR) / 26) : 1;
        bank[i] = raw[i] * keep; road.h[i] = H0 + 0.3 + road.hw * Math.abs(bank[i]);
      }
      road.bank = bank; road.rampW = new Float32Array(n);
      for (let i = 0; i < n; i++) road.rampW[i] = Math.max(1.6, 2 * road.hw * Math.abs(bank[i]) * 2.6);
      road.rampMax = Math.max(...road.rampW); road.banked = true; road.ground = H0;
    };
    bankRoad(roads[6], 16, 0, 14); bankRoad(roads[7], 20, 4, 0);
    // the drives: straight up to the track's outside edge, climbing the last 40 m to meet it (it is up on the berm)
    const drive = (x, z0, track, name) => {
      let i = 0, bd = 1e18; for (let k = 0; k < track.n; k++) { const d = (track.x[k] - x) ** 2 + (track.z[k] - z0) ** 2; if (d < bd) { bd = d; i = k; } }
      const zEnd = track.z[i] - track.hw - 0.4, hEnd = track.h[i] + track.hw * Math.abs(track.bank[i]), a = [];
      for (let z = SPW.zI + 12; z <= zEnd; z += 2) a.push([x, z]);
      const r = flat(resample(a, false, 2), { closed: false, hw: 4, blend: 20, name, drive: true }), L = 40 / r.ds;
      r.rampW = new Float32Array(r.n);
      for (let k = 0; k < r.n; k++) { const u = smooth((k - (r.n - 1 - L)) / L); r.h[k] = H0 + 0.3 + (hEnd - H0 - 0.3) * u; r.rampW[k] = Math.max(1.6, (r.h[k] - H0) * 2.6); }
      r.rampMax = Math.max(...r.rampW); r.ground = H0;
    };
    drive(F8.x + F8.R * Math.SQRT2, F8.z - F8.R, roads[6], RG.fig8 + ' drive'); drive(OV.x, OV.z - OV.R, roads[7], RG.dirtOval + ' drive');
    // Build 42: two dirt trails across the prairie either side of the interstate, from the map's edge to just short of
    // Sundown Flats, swinging gently (long and open enough to go flat out), each joined to the interstate by short
    // spurs at both ends and at miles 5 and 15
    for (const side of [1, -1]) {
      const x0 = HALF + 60, x1 = SPW.xE - 760, pts = [];
      for (let x = x0; x <= x1; x += 6) pts.push([x, trailZ(side, x)]);
      flat(resample(pts, false, 2), { closed: false, hw: 3.5, blend: 20, name: side > 0 ? RG.trailN : RG.trailS, prairie: true });
      for (const x of SPW.spurs) { const a = [], zt = trailZ(side, x); for (let z = SPW.zI + side * 12; side > 0 ? z <= zt : z >= zt; z += side * 2) a.push([x, z]); flat(resample(a, false, 2), { closed: false, hw: 3.5, blend: 20, name: (side > 0 ? RG.trailN : RG.trailS) + ' spur', prairie: true }); }
    }
    return { kApex, kEnd, kt, ft, k0, k1, pitO, tanB, acc, F0, F1, DIP, depth, zF };
  }
  // main loop road (asphalt)
  if (!SPEED) {
    const K = 18, cps = [];
    for (let i = 0; i < K; i++) {
      const a = i / K * Math.PI * 2;
      const r = 960 + 250 * noise2(Math.cos(a) * 1.3 + 5, Math.sin(a) * 1.3 - 3) + 70 * noise2(Math.cos(a) * 4, Math.sin(a) * 4 + 9);
      cps.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
    const s = resample(catmull(cps, true, 60), true, 2);
    const h = new Float32Array(s.n);
    for (let i = 0; i < s.n; i++) h[i] = natural(s.x[i], s.z[i]);
    blur(h, 70, true, 3); limitSlope(h, s.ds, 0.09, true); blur(h, 12, true, 2);
    if (SEA !== null) for (let k = 0; k < 3; k++) { for (let i = 0; i < s.n; i++) h[i] = Math.max(h[i], SEA + 4); blur(h, 25, true, 1); }   // the coast road stays above the water
    clearRivers(s, h, true);
    roads.push({ ...s, h, closed: true, hw: 5, surf: SURF.ASPHALT, blend: 210, name: RG.ring });
  }
  // dirt trail over the central shoulder
  if (!SPEED) {
    const L = roads[0], iA = 0, iB = Math.floor(L.n * (RG.trailEnd ?? 0.52));
    const A = [L.x[iA], L.z[iA]], B = [L.x[iB], L.z[iB]];
    const dx = B[0] - A[0], dz = B[1] - A[1], len = Math.hypot(dx, dz), px = -dz / len, pz = dx / len;
    const cps = [A], M = 9;
    for (let k = 1; k < M; k++) {
      const t = k / M, bow = (RG.trailBow ?? 250) * Math.sin(Math.PI * t), wig = (k % 2 ? 1 : -1) * 85 * Math.sin(Math.PI * t);
      cps.push([A[0] + dx * t + px * (bow + wig), A[1] + dz * t + pz * (bow + wig)]);
    }
    cps.push(B);
    const s = resample(catmull(cps, false, 60), false, 2);
    const h = new Float32Array(s.n);
    // Near each junction the trail lies on the ring road's own surface, so the two never disagree about the ground.
    const ringAt = (x, z) => { let m = 1e18, k = 0; for (let i = 0; i < L.n; i++) { const d = (L.x[i] - x) ** 2 + (L.z[i] - z) ** 2; if (d < m) { m = d; k = i; } } return [Math.sqrt(m), L.h[k]]; };
    let k0 = 0, k1 = s.n - 1;
    for (let i = 0; i < s.n; i++) { const [d, rh] = ringAt(s.x[i], s.z[i]); h[i] = d < 17 ? rh : natural(s.x[i], s.z[i]); if (d < 17) { if (i < s.n / 2) k0 = i; else if (k1 === s.n - 1) k1 = i; } }
    const mid = h.slice(k0, k1 + 1), pin = [h[k0], h[k1]];
    blur(mid, 30, false, 3, pin); limitSlope(mid, s.ds, 0.2, false, pin); blur(mid, 8, false, 2, pin);
    if (rivers.length) { const sub = { x: s.x.subarray(k0, k1 + 1), z: s.z.subarray(k0, k1 + 1), n: mid.length }; clearRivers(sub, mid, false, pin); }
    h.set(mid, k0);
    roads.push({ ...s, h, closed: false, hw: 3.5, surf: SURF.DIRT, blend: 95, name: RG.trail });
  }
  // ---- the outer country (maps bigger than the first 3072 m): a second loop road out past the ring road, joined to
  // it by spokes. Over the sea a new road is lifted well clear of the water (the bridge finder below gives it a deck).
  const OUTER = HALF > 1600 && RG.outer && opts.outer !== false;
  const seaLift = (s, h, pinned) => {
    if (SEA === null) return;
    const need = new Float32Array(s.n); for (let i = 0; i < s.n; i++) need[i] = natural(s.x[i], s.z[i]) < SEA + 2 ? SEA + 7 : SEA + 4;
    const lift = new Float32Array(s.n), gap = (i) => Math.max(0, need[i] - h[i]);
    for (let k = 0; k < 4; k++) { for (let i = 0; i < s.n; i++) lift[i] = Math.max(lift[i], gap(i)); blur(lift, 25, !pinned, 1, pinned && [0, 0]); }
    for (let i = 0; i < s.n; i++) h[i] += Math.max(lift[i], gap(i));
  };
  if (OUTER) {
    const K = 24, cps = [], R2 = HALF * 0.74;
    for (let i = 0; i < K; i++) {
      const a = i / K * Math.PI * 2, r = R2 + 160 * noise2(Math.cos(a) * 1.6 + 21, Math.sin(a) * 1.6 - 13) + 60 * noise2(Math.cos(a) * 4.5 - 3, Math.sin(a) * 4.5 + 8);
      cps.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
    const s = resample(catmull(cps, true, 60), true, 2), h = new Float32Array(s.n);
    for (let i = 0; i < s.n; i++) h[i] = natural(s.x[i], s.z[i]);
    blur(h, 70, true, 3); limitSlope(h, s.ds, 0.09, true); blur(h, 12, true, 2); seaLift(s, h, false); clearRivers(s, h, true);
    roads.push({ ...s, h, closed: true, hw: 4.5, surf: SURF.ASPHALT, blend: 180, name: RG.outer.name, outer: true });
    // spokes: from the ring road out to the loop, each lying on both roads' own surface at its ends
    const ringR = roads[0], loop = roads[roads.length - 1];
    const nearOn = (L, x, z) => { let m = 1e18, k = 0; for (let i = 0; i < L.n; i++) { const d = (L.x[i] - x) ** 2 + (L.z[i] - z) ** 2; if (d < m) { m = d; k = i; } } return [Math.sqrt(m), L.h[k], k]; };
    RG.outer.spokes.forEach(([frac, name, dirt], k) => {
      const iA = Math.floor(ringR.n * frac), A = [ringR.x[iA], ringR.z[iA]], ang = Math.atan2(A[1], A[0]);
      const [, , kB] = nearOn(loop, Math.cos(ang) * R2, Math.sin(ang) * R2), B = [loop.x[kB], loop.z[kB]];
      const dx = B[0] - A[0], dz = B[1] - A[1], len = Math.hypot(dx, dz), px = -dz / len, pz = dx / len, M = Math.max(3, Math.round(len / 120)), c = [A];
      for (let m = 1; m < M; m++) { const t = m / M, wig = 70 * noise2(m * 0.9 + k * 5.1, 2.3 + k) * Math.sin(Math.PI * t); c.push([A[0] + dx * t + px * wig, A[1] + dz * t + pz * wig]); }
      c.push(B);
      const sp = resample(catmull(c, false, 60), false, 2), hh = new Float32Array(sp.n);
      let k0 = 0, k1 = sp.n - 1;
      for (let i = 0; i < sp.n; i++) {
        const [d0, h0] = nearOn(ringR, sp.x[i], sp.z[i]), [d1, h1] = nearOn(loop, sp.x[i], sp.z[i]);
        hh[i] = d0 < 17 ? h0 : d1 < 17 ? h1 : natural(sp.x[i], sp.z[i]);
        if (d0 < 17) k0 = Math.max(k0, i); if (d1 < 17 && k1 === sp.n - 1 && i > sp.n / 2) k1 = i;
      }
      const mid = hh.slice(k0, k1 + 1), pin = [hh[k0], hh[k1]], sub = { x: sp.x.subarray(k0, k1 + 1), z: sp.z.subarray(k0, k1 + 1), n: mid.length };
      blur(mid, 30, false, 3, pin); limitSlope(mid, sp.ds, dirt ? 0.16 : 0.1, false, pin); blur(mid, 8, false, 2, pin); seaLift(sub, mid, true); clearRivers(sub, mid, false, pin);
      hh.set(mid, k0);
      roads.push({ ...sp, h: hh, closed: false, hw: dirt ? 3.5 : 4.5, surf: dirt ? SURF.DIRT : SURF.ASPHALT, blend: dirt ? 95 : 150, name, spoke: true });
    });
  }

  // ---- places: garages and pull-outs beside the roads, camps out in the wild, race start lines ----
  // Chosen before the ground is shaped, so each place gets a flat lot cut into the terrain.
  const ring = roads[0], trail = roads[1];
  const frame = (road, i) => {   // position, unit tangent and unit left vector at sample i
    const a = road.closed ? (i - 1 + road.n) % road.n : Math.max(0, i - 1), b = road.closed ? (i + 1) % road.n : Math.min(road.n - 1, i + 1);
    let tx = road.x[b] - road.x[a], tz = road.z[b] - road.z[a]; const l = Math.hypot(tx, tz); tx /= l; tz /= l;
    return { x: road.x[i], z: road.z[i], h: road.h[i], tx, tz, lx: tz, lz: -tx, yaw: Math.atan2(tx, tz) };
  };
  const flattest = (road, frac, span) => {
    const c = Math.floor(road.n * frac); let best = c, bg = 1e9;
    for (let k = -span; k <= span; k += 2) { const i = (c + k + road.n) % road.n, g = Math.abs(road.h[(i + 10) % road.n] - road.h[(i - 10 + road.n) % road.n]); if (g < bg) { bg = g; best = i; } }
    return best;
  };
  const gentler = (f) => Math.abs(natural(f.x + f.lx * 30, f.z + f.lz * 30) - f.h) <= Math.abs(natural(f.x - f.lx * 30, f.z - f.lz * 30) - f.h) ? 1 : -1;
  const roadGap = (x, z) => { let m = 1e18; for (const road of roads) for (let i = 0; i < road.n; i += 4) { const d = (road.x[i] - x) ** 2 + (road.z[i] - z) ** 2; if (d < m) m = d; } return Math.sqrt(m); };
  const shoulders = [], pads = [], places = { sites: [], garages: [], lines: {} };
  const beside = (f, side, d) => [f.x + f.lx * side * d, f.z + f.lz * side * d];
  if (SPEED) {
    // Trackside Garage on the boulevard's main street, the Infield Garage off the pit lane; pickups in town, at the
    // gravel yard and grain elevator by the interstate, and out on the ranch road
    const near = (road, x, z) => { let b = 0, bd = 1e18; for (let i = 0; i < road.n; i++) { const d = (road.x[i] - x) ** 2 + (road.z[i] - z) ** 2; if (d < bd) { bd = d; b = i; } } return b; };
    [[RG.garages[0], 3, 200, SPW.zM, -1], [RG.garages[1], 2, SPW.C[0] - 130, SPW.C[1] + SPW.R - 25, 1]].forEach(([name, r, tx, tz, side]) => {
      const road = roads[r], idx = near(road, tx, tz), f = frame(road, idx);
      shoulders.push({ r, idx, side, f, len: 17, width: 27 });
      const [x, z] = beside(f, side, road.hw + 11), [bx, bz] = beside(f, side, road.hw + 27);
      places.garages.push({ name, idx, side, x, z, yaw: f.yaw, bx, bz, byaw: Math.atan2(-f.lx * side, -f.lz * side), road: r });
    });
    { // the truck stop halfway along the interstate (build 39): a garage, a diner and fuel canopy, and the drag strip's line
      const road = roads[4], idx = near(road, SPW.xI + 10 * 1609.34, SPW.zI), f = frame(road, idx), side = 1;
      const [x, z] = beside(f, side, road.hw + 11), [bx, bz] = beside(f, side, road.hw + 27);
      places.garages.push({ name: RG.truckStop, idx, side, x, z, yaw: f.yaw, bx, bz, byaw: Math.atan2(-f.lx * side, -f.lz * side), road: 4, far: true });
      places.lines.drag = { road: 4, idx: idx + 70 };
      places.truckStop = { idx, x: f.x + f.lx * side * (road.hw + 70), z: f.z + f.lz * side * (road.hw + 70), yaw: f.yaw, lx: f.lx * side, lz: f.lz * side };
    }
    { // Sundown Flats Garage (build 41): at the west end of town, north side, before the main street starts
      const road = roads[4], idx = near(road, SPW.xE - 700, SPW.zI), f = frame(road, idx), side = -1;
      const [x, z] = beside(f, side, road.hw + 11), [bx, bz] = beside(f, side, road.hw + 27);
      places.garages.push({ name: RG.farGarage, idx, side, x, z, yaw: f.yaw, bx, bz, byaw: Math.atan2(-f.lx * side, -f.lz * side), road: 4, far: true });
      // start lines: the figure 8 on the east lobe's south edge (by the drive in), the dirt oval mid frontstretch
      const r6 = roads[6], r7 = roads[7], i6 = (near(r6, SPW.fig8.x + SPW.fig8.R * Math.SQRT2, SPW.fig8.z - SPW.fig8.R) + 22) % r6.n, i7 = near(r7, SPW.dirt.x, SPW.dirt.z + SPW.dirt.R);
      places.lines.fig8 = { road: 6, idx: i6 }; places.lines.dirtOval = { road: 7, idx: i7 };
    }
    [[3, 680, SPW.zM, 1], [4, 1750, SPW.zI, -1], [4, 1300, SPW.zI, 1], [1, 0.5], [1, 0.14]].forEach(([r, a, b, sd], k) => {
      const road = roads[r], idx = b === undefined ? Math.floor(road.n * a) : near(road, a, b), f = frame(road, idx), side = sd ?? (k % 2 ? 1 : -1);
      shoulders.push({ r, idx, side, f, len: 9, width: 13 });
      const [x, z] = beside(f, side, road.hw + 3), [hutX, hutZ] = beside(f, side, road.hw + 18);
      places.sites.push({ name: RG.sites[k], x, z, wild: r === 1, hutX, hutZ, yaw: f.yaw });
    });
  } else [[RG.garages[0], 0.03], [RG.garages[1], 0.56]].forEach(([name, frac]) => {
    const idx = flattest(ring, frac, 40), f = frame(ring, idx), side = gentler(f);
    shoulders.push({ r: 0, idx, side, f, len: 17, width: 27 });
    const [x, z] = beside(f, side, ring.hw + 11), [bx, bz] = beside(f, side, ring.hw + 27);
    places.garages.push({ name, idx, side, x, z, yaw: f.yaw, bx, bz, byaw: Math.atan2(-f.lx * side, -f.lz * side) });
  });
  if (!SPEED) [0.14, 0.30, 0.44, 0.66, 0.82].map((f, k) => [RG.sites[k], f]).forEach(([name, frac], k) => {
    const idx = Math.floor(ring.n * frac), f = frame(ring, idx), side = k % 2 ? 1 : -1;
    shoulders.push({ r: 0, idx, side, f, len: 9, width: 13 });
    const [x, z] = beside(f, side, ring.hw + 3), [hutX, hutZ] = beside(f, side, ring.hw + 18);
    places.sites.push({ name, x, z, wild: false, hutX, hutZ, yaw: f.yaw });
  });
  [[RG.trailSites[0], 0.33], [RG.trailSites[1], 0.67]].forEach(([name, frac], k) => {
    const idx = Math.floor(trail.n * frac), f = frame(trail, idx), side = k % 2 ? 1 : -1;
    shoulders.push({ r: 1, idx, side, f, len: 7, width: 8 });
    const [hutX, hutZ] = beside(f, side, trail.hw + 9);
    places.sites.push({ name, x: f.x, z: f.z, wild: true, hutX, hutZ, yaw: f.yaw });
  });
  // bigger maps: pickups along the outer loop (listed after the camps, so the camps keep their spots) and its town
  const outerSites = [];
  if (OUTER) {
    const ri = roads.findIndex((q) => q.outer), loop = roads[ri];
    RG.outer.sites.forEach((name, k) => {
      const idx = Math.floor(loop.n * [0.1, 0.43, 0.77][k]), f = frame(loop, idx), side = k % 2 ? 1 : -1;
      shoulders.push({ r: ri, idx, side, f, len: 9, width: 13 });
      const [x, z] = beside(f, side, loop.hw + 3), [hutX, hutZ] = beside(f, side, loop.hw + 18);
      outerSites.push({ name, x, z, wild: false, hutX, hutZ, yaw: f.yaw, outer: true });
    });
    places.outerTown = { idx: flattest(loop, 0.6, 60) };
    places.lines.outer = { road: ri, idx: flattest(loop, 0.32, 30) };   // start and finish of the outer loop's race
  }
  // pull-in where the off-road time trial starts (its checkpoints are chosen further down, once the ground is shaped)
  if (SPEED) {   // beside the ranch road near Trackside
    const idx = Math.floor(trail.n * 0.05), f = frame(trail, idx);
    shoulders.push({ r: 1, idx, side: 1, f, len: 10, width: 16 });
    const [x, z] = beside(f, 1, trail.hw + 13);
    places.trial = { x, z, yaw: Math.atan2(-f.lx, -f.lz), idx, gates: [] };
  } else {
    const idx = flattest(ring, 0.36, 30), f = frame(ring, idx);
    shoulders.push({ r: 0, idx, side: -1, f, len: 10, width: 16 });
    const [x, z] = beside(f, -1, ring.hw + 13);
    places.trial = { x, z, yaw: Math.atan2(-f.lx, -f.lz), idx, gates: [] };
  }
  // start and finish lines
  places.lines.ring = { road: 0, idx: SPEED ? SP.kApex : flattest(ring, 0.07, 30) };
  places.lines.dashStart = { road: 1, idx: 30 };
  places.lines.dashEnd = { road: 1, idx: trail.n - 31 };
  const shoulderAt = (r, road, s, x, z) => {   // extra flat width beside the road at sample s, on the side this point lies on
    let extra = 0;
    for (const sh of shoulders) {
      if (sh.r !== r) continue;
      let da = Math.abs(s - sh.idx); if (road.closed) da = Math.min(da, road.n - da);
      da *= road.ds; if (da >= sh.len + 16) continue;
      if (((x - road.x[s]) * sh.f.lx + (z - road.z[s]) * sh.f.lz) * sh.side <= 0) continue;
      extra = Math.max(extra, sh.width * (1 - smooth((da - sh.len) / 16)));
    }
    return extra;
  };

  // Stamp roads into the heightfield. Each vertex is pulled toward every nearby road's height, weighted so that
  // the closest road wins outright on its own bed and the hand-over between two roads is smooth.
  const pre = OUTER && SEA !== null ? Float32Array.from(heights) : null;   // the ground before the roads, for the sea under new roads
  const roadDist = new Float32Array(V * V).fill(1e9);
  for (const road of roads) road.ref = new Int32Array(V * V).fill(-1);
  for (const road of roads) if (road.bank) {        // unit left vectors, for the banked bed
    road.lx = new Float32Array(road.n); road.lz = new Float32Array(road.n);
    for (let i = 0; i < road.n; i++) { const a = road.closed ? (i - 1 + road.n) % road.n : Math.max(0, i - 1), b = road.closed ? (i + 1) % road.n : Math.min(road.n - 1, i + 1), tx = road.x[b] - road.x[a], tz = road.z[b] - road.z[a], l = Math.hypot(tx, tz); road.lx[i] = tz / l; road.lz[i] = -tx / l; }
  }
  const stamps = roads.map((road) => {
    const D = road.blend, d2 = new Float32Array(V * V).fill(1e12), idx = new Int32Array(V * V).fill(-1);
    const R = Math.ceil(D / CELL);
    for (let s = 0; s < road.n; s++) {
      const px = road.x[s], pz = road.z[s], ci = Math.round((px + HALF) / CELL), cj = Math.round((pz + HALF) / CELL);
      const j0 = Math.max(0, cj - R), j1 = Math.min(N, cj + R), i0 = Math.max(0, ci - R), i1 = Math.min(N, ci + R);
      for (let j = j0; j <= j1; j++) {
        const dz = j * CELL - HALF - pz, dz2 = dz * dz, row = j * V;
        for (let i = i0; i <= i1; i++) {
          const dx = i * CELL - HALF - px, dd = dx * dx + dz2;
          if (dd < d2[row + i]) { d2[row + i] = dd; idx[row + i] = s; }
        }
      }
    }
    return { d2, idx };
  });
  for (let v = 0; v < V * V; v++) {
    let keep = 1, wSum = 0, tSum = 0;
    const x = (v % V) * CELL - HALF, z = ((v / V) | 0) * CELL - HALF;
    for (let r = 0; r < roads.length; r++) {
      const road = roads[r], st = stamps[r];
      if (st.idx[v] < 0) continue;
      const d = Math.sqrt(st.d2[v]); if (d >= road.blend) continue;
      const extra = shoulders.length ? shoulderAt(r, road, st.idx[v], x, z) : 0;
      const inner = road.hw + 6 + extra, a = 1 - smooth((d - inner) / (road.blend - inner));
      const wgt = a / (1 - a + (r === 0 || roads[r].outer ? 1e-5 : 1e-3));          // the ring road has the last word on its own bed
      // the bed sits well under the road ribbon, and only a small step below it beside the road
      const si = st.idx[v];
      let tilt = road.bank ? Math.max(-road.hw, Math.min(road.hw, (x - road.x[si]) * road.lx[si] + (z - road.z[si]) * road.lz[si])) * road.bank[si] : 0;
      // under the low side of a banked track the bed stays level with the low edge for the last 4 m, so the 4 m
      // ground grid, rising from there up the banking, never pokes through the track's inside edge
      if (road.track && tilt < 0 && tilt < -(road.hw - 4) * Math.abs(road.bank[si])) tilt = -road.hw * Math.abs(road.bank[si]);
      wSum += wgt; tSum += wgt * (road.h[si] + tilt - (d < road.hw + 1 ? 0.3 : 0.14)); keep *= 1 - a;
      if (d < road.hw + 8) road.ref[v] = st.idx[v];
      const de = Math.max(0, d - extra); if (de < roadDist[v]) roadDist[v] = de;
    }
    if (wSum > 0) heights[v] = heights[v] * keep + (tSum / wSum) * (1 - keep);
  }

  // The speedway apron: a level strip at track height inside the oval's inner edge, so the oval, the pit lane ends and
  // the infield meet without a gutter between them (the tunnel cut below still goes through it)
  if (SPEED) {
    const oval = roads[0], top = SPW.H0 + 0.3;
    for (let s = 0; s < oval.n; s++) for (let o = oval.hw + 1; o <= oval.hw + 9; o += 1) {
      const x = oval.x[s] + oval.lx[s] * o, z = oval.z[s] + oval.lz[s] * o, v = Math.round((z + HALF) / CELL) * V + Math.round((x + HALF) / CELL);
      if (heights[v] < top) heights[v] = top;
    }
  }
  // The speedway tunnel: cut the boulevard's trench down to its floor under the pit lane and the track (the bridge
  // finder below then leaves both standing on decks over it)
  if (SPEED) {
    const acc = SP.acc, R = Math.ceil((acc.hw + 9) / CELL);
    for (let s = 0; s < acc.n; s++) {
      if (acc.h[s] > SPW.H0 + 0.25) continue;
      const ci = Math.round((acc.x[s] + HALF) / CELL), cj = Math.round((acc.z[s] + HALF) / CELL);
      for (let j = Math.max(0, cj - R); j <= Math.min(N, cj + R); j++) for (let i = Math.max(0, ci - R); i <= Math.min(N, ci + R); i++) {
        const v = j * V + i, d = Math.hypot(i * CELL - HALF - acc.x[s], j * CELL - HALF - acc.z[s]);
        // (out past the concrete walls by more than one grid cell, so no ground triangle reaches in over the road)
        if (d < acc.hw + 7.5 && heights[v] > acc.h[s] - 0.3) heights[v] = acc.h[s] - 0.3;
      }
    }
  }
  // Where an outer road crosses the sea, put the sea floor back under it, so the road stands on a bridge, not a dam.
  if (pre) for (const road of roads) {
    if (!road.outer && !road.spoke) continue;
    const R = Math.ceil((road.hw + 12) / CELL);
    for (let s = 0; s < road.n; s += 2) {
      const ci = Math.round((road.x[s] + HALF) / CELL), cj = Math.round((road.z[s] + HALF) / CELL);
      for (let j = Math.max(0, cj - R); j <= Math.min(N, cj + R); j++) for (let i = Math.max(0, ci - R); i <= Math.min(N, ci + R); i++) {
        const v = j * V + i; if (pre[v] < SEA - 0.5 && pre[v] < heights[v]) heights[v] = pre[v];
      }
    }
  }

  // Cut the river valleys: a channel, a low bank either side, then valley sides of about 22 degrees up to the ground.
  // Where that cuts away the ground under a road, the road is left on a bridge. wetH is each point's water level.
  const wetH = rivers.length ? new Float32Array(V * V).fill(-1e9) : null, under = rivers.length ? new Uint8Array(V * V) : null;
  if (rivers.length) {
    const RR = 240, R = Math.ceil(RR / CELL), d2 = new Float32Array(V * V).fill(RR * RR), near = new Int32Array(V * V).fill(-1), which = new Int8Array(V * V);
    rivers.forEach((rv, k) => {
      for (let s = 0; s < rv.n; s++) {
        const px = rv.x[s], pz = rv.z[s], ci = Math.round((px + HALF) / CELL), cj = Math.round((pz + HALF) / CELL);
        for (let j = Math.max(0, cj - R); j <= Math.min(N, cj + R); j++) {
          const dz = j * CELL - HALF - pz, row = j * V;
          for (let i = Math.max(0, ci - R); i <= Math.min(N, ci + R); i++) {
            const dx = i * CELL - HALF - px, dd = dx * dx + dz * dz;
            if (dd < d2[row + i]) { d2[row + i] = dd; near[row + i] = s; which[row + i] = k; }
          }
        }
      }
    });
    const cut = new Uint8Array(V * V);
    for (let v = 0; v < V * V; v++) {
      if (near[v] < 0) continue;
      // distance to the river's line itself (the two segments either side of the nearest point), with its width,
      // depth and water level taken part way along, so the banks run smoothly instead of in 4 m scallops
      const rv = rivers[which[v]], s0 = near[v], x = (v % V) * CELL - HALF, z = ((v / V) | 0) * CELL - HALF;
      let d = Math.sqrt(d2[v]), w = rv.hw[s0], wl = rv.wl[s0], dep = rv.depth[s0];
      for (const a of [s0 - 1, s0]) {
        const b = a + 1; if (a < 0 || b >= rv.n) continue;
        const ex = rv.x[b] - rv.x[a], ez = rv.z[b] - rv.z[a], l2 = ex * ex + ez * ez || 1;
        const t = Math.max(0, Math.min(1, ((x - rv.x[a]) * ex + (z - rv.z[a]) * ez) / l2)), dd = Math.hypot(x - rv.x[a] - ex * t, z - rv.z[a] - ez * t);
        if (dd < d) { d = dd; w = rv.hw[a] + (rv.hw[b] - rv.hw[a]) * t; wl = rv.wl[a] + (rv.wl[b] - rv.wl[a]) * t; dep = rv.depth[a] + (rv.depth[b] - rv.depth[a]) * t; }
      }
      const e = d - w;
      const tgt = e < 0 ? wl - 0.25 - dep * (1 - (d / w) ** 2) : wl - 0.25 + 2.8 * smooth(e / 9) + Math.max(0, e - 6) * 0.4;
      if (tgt < heights[v]) { if (roadDist[v] < 14 && heights[v] - tgt > 1.5) under[v] = 1; heights[v] = tgt; cut[v] = 1; }
      if (e < 14) wetH[v] = wl;
    }
    // soften what was cut (away from roads): two passes of a 3 x 3 average take out the last steps of the grid
    for (let pass = 0; pass < 2; pass++) {
      const h0 = heights.slice();
      for (let j = 1; j < N; j++) for (let i = 1; i < N; i++) {
        const v = j * V + i; if (!cut[v] || under[v] || roadDist[v] < 12) continue;
        let sum = 0; for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) sum += h0[v + b * V + a];
        heights[v] = Math.min(h0[v] + 0.6, sum / 9);
      }
    }
  }
  const wetV = (v) => wetH && wetH[v] > SEA ? wetH[v] : SEA;

  // ---- which ground can a car get to from the roads without tackling anything steeper than about 25 degrees? ----
  const RC = 3, RN = N / RC, reach = new Uint8Array(RN * RN), steepR = new Float32Array(RN * RN);
  {
    // steepness of each 12 m cell = the steepest spot inside it, so a narrow bank is not averaged away
    const hv = (i, j) => heights[Math.max(0, Math.min(N, j)) * V + Math.max(0, Math.min(N, i))];
    for (let j = 0; j < RN; j++) for (let i = 0; i < RN; i++) {
      let m = 0;
      for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const vi = i * RC + a, vj = j * RC + b; m = Math.max(m, Math.hypot(hv(vi + 1, vj) - hv(vi - 1, vj), hv(vi, vj + 1) - hv(vi, vj - 1)) / (2 * CELL)); }
      steepR[j * RN + i] = SEA !== null && hv(i * RC, j * RC) < wetV(Math.min(N, j * RC) * V + Math.min(N, i * RC)) + 0.6 ? 9 : m;     // the sea (and a river) counts as a wall
    }
    const queue = [];
    for (let j = 0; j < RN; j++) for (let i = 0; i < RN; i++) if (roadDist[j * RC * V + i * RC] < 8 && !(under && under[j * RC * V + i * RC])) { reach[j * RN + i] = 1; queue.push(j * RN + i); }
    for (let q = 0; q < queue.length; q++) {
      const c = queue[q], ci = c % RN, cj = (c / RN) | 0;
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
        const ni = ci + a, nj = cj + b, nc = nj * RN + ni;
        if (ni < 2 || nj < 2 || ni >= RN - 2 || nj >= RN - 2 || reach[nc] || steepR[nc] > 0.47) continue;
        reach[nc] = 1; queue.push(nc);
      }
    }
  }
  const rcell = (x, z) => Math.max(0, Math.min(RN - 1, Math.round((z + HALF) / (RC * CELL)))) * RN + Math.max(0, Math.min(RN - 1, Math.round((x + HALF) / (RC * CELL))));
  // gentle, reachable ground: this spot and everything within 24 m of it
  const easy = (x, z, lim = 0.2) => { if (steepR[rcell(x, z)] > lim) return false; for (let a = -24; a <= 24; a += 12) for (let b = -24; b <= 24; b += 12) { const c = rcell(x + a, z + b); if (!reach[c] || steepR[c] > lim + 0.14) return false; } return true; };
  const gridH = (x, z) => heights[Math.round((z + HALF) / CELL) * V + Math.round((x + HALF) / CELL)];
  {
    let sd = seed * 977 + 13, tries = 0; const rnd = () => { sd = (sd * 1664525 + 1013904223) >>> 0; return sd / 4294967296; };
    for (const name of RG.camps) {
      while (tries++ < 9000) {
        const x = (rnd() - 0.5) * 2300, z = (rnd() - 0.5) * 2300, h = gridH(x, z);
        if (h > snowline - 35 || (SEA !== null && h < SEA + 5) || !easy(x, z)) continue;
        const gap = roadGap(x, z); if (gap < 170 || gap > 520) continue;
        if (places.sites.some((s) => Math.hypot(s.x - x, s.z - z) < 420)) continue;
        pads.push({ x, z, r: 14, blend: 46, h });
        places.sites.push({ name, x, z, wild: true, hutX: x + 9, hutZ: z + 4, yaw: rnd() * 6.28 });
        break;
      }
    }
    places.sites.push(...outerSites);
    // time trial checkpoints: rough waypoints, each moved to the gentlest reachable ground nearby
    const calm = (x0, z0) => {
      let best = null, bs = 1e9;
      for (let a = -96; a <= 96; a += 12) for (let b = -96; b <= 96; b += 12) {
        const x = x0 + a, z = z0 + b; if (!easy(x, z, 0.26)) continue;
        const sc = steepR[rcell(x, z)] + Math.hypot(a, b) * 0.0015; if (sc < bs) { bs = sc; best = { x, z }; }
      }
      return best;
    };
    const via = (n) => { const s = places.sites.find((q) => q.name === n); return s ? { x: s.x, z: s.z, name: n } : null; };
    places.trial.gates = [...RG.trialGates.map(([x, z]) => calm(x, z)), via(RG.trialVia)].filter(Boolean);
  }
  // flat lots for the camps (they sit well away from the roads, so a plain blend into the shaped ground is enough)
  for (const p of pads) {
    const R = p.r + p.blend, i0 = Math.max(0, Math.floor((p.x - R + HALF) / CELL)), i1 = Math.min(N, Math.ceil((p.x + R + HALF) / CELL)), j0 = Math.max(0, Math.floor((p.z - R + HALF) / CELL)), j1 = Math.min(N, Math.ceil((p.z + R + HALF) / CELL));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const d = Math.hypot(i * CELL - HALF - p.x, j * CELL - HALF - p.z); if (d >= R) continue;
      const a = 1 - smooth((d - p.r) / p.blend), v = j * V + i;
      heights[v] += (p.h - heights[v]) * a;
      const de = Math.max(0, d - p.r + 8.5); if (de < roadDist[v]) roadDist[v] = de;
    }
  }

  // normals + surface types
  const normals = new Float32Array(V * V * 3), surf = new Uint8Array(V * V), snowT = new Float32Array(V * V), rockT = new Float32Array(V * V);
  for (let j = 0; j < V; j++) for (let i = 0; i < V; i++) {
    const v = j * V + i;
    const hl = heights[j * V + Math.max(0, i - 1)], hr = heights[j * V + Math.min(N, i + 1)];
    const hd = heights[Math.max(0, j - 1) * V + i], hu = heights[Math.min(N, j + 1) * V + i];
    const nx = -(hr - hl) / (2 * CELL), nz = -(hu - hd) / (2 * CELL), il = 1 / Math.hypot(nx, 1, nz);
    normals[v * 3] = nx * il; normals[v * 3 + 1] = il; normals[v * 3 + 2] = nz * il;
    const x = i * CELL - HALF, z = j * CELL - HALF, h = heights[v];
    rockT[v] = 1 - smooth((il - 0.72) / 0.13);
    snowT[v] = smooth((h + 34 * noise2(x / 90, z / 90) - (snowline - 22)) / 44) * smooth((il - 0.5) / 0.22);
    surf[v] = roadDist[v] < 9 ? SURF.DIRT : SEA !== null && h < wetV(v) + 2.5 ? SURF.DIRT : snowT[v] > 0.5 ? SURF.SNOW : rockT[v] > 0.5 ? SURF.ROCK : SURF.GRASS;
  }

  // trim the trail where it overlaps the ring road
  const nearRing = (x, z) => { let m = 1e9; for (let i = 0; i < ring.n; i += 2) { const d = Math.hypot(ring.x[i] - x, ring.z[i] - z); if (d < m) m = d; } return m; };
  let t0 = 0, t1 = trail.n - 1;
  while (t0 < trail.n - 2 && nearRing(trail.x[t0], trail.z[t0]) < ring.hw - 0.6) t0++;
  while (t1 > 1 && nearRing(trail.x[t1], trail.z[t1]) < ring.hw - 0.6) t1--;
  trail.from = t0; trail.to = t1; ring.from = 0; ring.to = ring.n - 1;
  for (const road of roads) {     // the outer loop and its spokes (trimmed where a spoke runs onto the road at its end)
    if (road === ring || road === trail) continue;
    if (road.closed || SPEED) { road.from = 0; road.to = road.n - 1; continue; }
    const loop = roads.find((q) => q.outer), gap = (L, x, z) => { let m = 1e9; for (let i = 0; i < L.n; i += 2) m = Math.min(m, Math.hypot(L.x[i] - x, L.z[i] - z)); return m; };
    let a = 0, b = road.n - 1;
    while (a < road.n - 2 && gap(ring, road.x[a], road.z[a]) < ring.hw - 0.6) a++;
    while (b > 1 && gap(loop, road.x[b], road.z[b]) < loop.hw - 0.6) b--;
    road.from = a; road.to = b;
  }

  const world = { shoulderAt, region: regionId, regionDef: RG, sea: SEA, heights, normals, surf, snowT, rockT, roadDist, roads, noise: noise2, seed, trees: [], treeHash: new Map(), places, frame, half: HALF, reach, reachN: RN, steepR };
  // On the speedway, ground that trees, bushes and stones keep off: the oval and its apron and verges, and the wide
  // roads (roadDist counts from a road's middle, which is not far enough on roads this wide)
  if (SPEED) {
    const clear = world.keepClear = new Uint8Array(V * V);
    // the infield (build 40): everything inside the oval's inside edge is kept grass, with no desert scrub on it
    const ov = roads[0], poly = []; for (let i = 0; i < ov.n; i += 4) { const f = frame(ov, i); poly.push([f.x + f.lx * (ov.hw + 0.5), f.z + f.lz * (ov.hw + 0.5)]); }
    let bx0 = 1e9, bx1 = -1e9, bz0 = 1e9, bz1 = -1e9; for (const [x, z] of poly) { bx0 = Math.min(bx0, x); bx1 = Math.max(bx1, x); bz0 = Math.min(bz0, z); bz1 = Math.max(bz1, z); }
    world.inInfield = (x, z) => { if (x < bx0 || x > bx1 || z < bz0 || z > bz1) return false; let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, zi] = poly[i], [xj, zj] = poly[j]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c; } return c; };
    const inf = world.infieldMask = new Uint8Array(V * V);
    for (let j = Math.max(0, Math.floor((bz0 + HALF) / CELL)); j <= Math.min(N, Math.ceil((bz1 + HALF) / CELL)); j++) for (let i = Math.max(0, Math.floor((bx0 + HALF) / CELL)); i <= Math.min(N, Math.ceil((bx1 + HALF) / CELL)); i++)
      if (world.inInfield(i * CELL - HALF, j * CELL - HALF)) { inf[j * V + i] = 1; clear[j * V + i] = 1; }
    for (const road of roads) {
      const cut = road.access;           // the boulevard: only where it runs down in the tunnel cut, and its banks
      if (road.hw < 6 && !cut) continue;
      const R = cut ? road.hw + 14 : road.hw + (road.track ? 14 : 4), K = Math.ceil(R / CELL);
      for (let s = 0; s < road.n; s += 2) {
        if (cut && road.h[s] > SPW.H0 + 0.25) continue;
        const ci = Math.round((road.x[s] + HALF) / CELL), cj = Math.round((road.z[s] + HALF) / CELL);
        if (ci < -K || ci > N + K || cj < -K || cj > N + K) continue;
        for (let j = Math.max(0, cj - K); j <= Math.min(N, cj + K); j++) for (let i = Math.max(0, ci - K); i <= Math.min(N, ci + K); i++)
          if (Math.hypot(i * CELL - HALF - road.x[s], j * CELL - HALF - road.z[s]) < R) clear[j * V + i] = 1;
      }
    }
  }

  world.rivers = rivers;
  // the water level here: the sea, or a river's surface where it runs above the sea (null: a region without water)
  world.waterAt = (x, z) => {
    if (SEA === null) return null;
    if (!wetH) return SEA;
    const i = Math.max(0, Math.min(N, Math.round((x + HALF) / CELL))), j = Math.max(0, Math.min(N, Math.round((z + HALF) / CELL)));
    return wetV(j * V + i);
  };
  // ground height from the grid alone (under a bridge this is the valley floor, not the deck)
  const gridAt = (x, z) => {
    let gx = (x + HALF) / CELL, gz = (z + HALF) / CELL; gx = Math.max(0, Math.min(N - 1e-4, gx)); gz = Math.max(0, Math.min(N - 1e-4, gz));
    const i = gx | 0, j = gz | 0, fx = gx - i, fz = gz - j, v = j * V + i;
    return (heights[v] * (1 - fx) + heights[v + 1] * fx) * (1 - fz) + (heights[v + V] * (1 - fx) + heights[v + V + 1] * fx) * fz;
  };
  world.ground = gridAt;
  // bridges: stretches of road standing more than a metre over the ground below
  world.bridges = [];
  if (rivers.length || pre || SPEED) roads.forEach((road, r) => {
    let run = null;
    const flush = () => {
      if (!run) return;
      const b = { road: r, i0: Math.max(road.from, run[0] - 3), i1: Math.min(road.to, run[1] + 3), tunnel: SPEED }; world.bridges.push(b); run = null;
      road.deck = road.deck || new Uint8Array(road.n); for (let i = b.i0; i <= b.i1; i++) road.deck[i] = 1;
    };
    for (let i = road.from; i <= road.to; i++) {
      if (road.h[i] - gridAt(road.x[i], road.z[i]) > 1) { if (run && i - run[1] <= 4) run[1] = i; else { flush(); run = [i, i]; } }
    }
    flush();
  });

  // project a point onto a road near sample s; returns lateral distance, writes height + tangent
  const proj = { h: 0, tx: 0, tz: 1, slope: 0, d: 0, px: 0, pz: 0, i: 0, t: 0 };
  const RAMP = 1.6;   // metres of embankment between the road surface and the ground beside it
  function projectRoad(road, s, x, z) {
    let best = 1e9;
    for (let k = s - 4; k <= s + 3; k++) {
      let a = k, b = k + 1;
      if (road.closed) { a = (a + road.n) % road.n; b = (b + road.n) % road.n; }
      else if (a < road.from || b > road.to) continue;
      const ax = road.x[a], az = road.z[a], ex = road.x[b] - ax, ez = road.z[b] - az, l2 = ex * ex + ez * ez;
      let t = ((x - ax) * ex + (z - az) * ez) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
      const d = Math.hypot(x - ax - ex * t, z - az - ez * t);
      if (d < best) { best = d; const l = Math.sqrt(l2); proj.h = road.h[a] + (road.h[b] - road.h[a]) * t; proj.tx = ex / l; proj.tz = ez / l; proj.slope = (road.h[b] - road.h[a]) / l; proj.px = ax + ex * t; proj.pz = az + ez * t; proj.i = a; proj.t = t; }
    }
    proj.d = best; return best;
  }

  // ground query: returns height, fills out.nx/ny/nz and out.surf
  // y (optional): the height asked from; more than 2 m under a bridge deck, the deck is ignored (driving under it)
  // a road's surface at the point last projected: its centre-line height, tilted where the road is banked (bk: the
  // rise per metre to the left), out to its edges
  let bk = 0;
  const surfaceAt = (road, x, z) => {
    if (!road.bank) { bk = 0; return proj.h; }
    const a = proj.i, b = road.closed ? (a + 1) % road.n : Math.min(road.n - 1, a + 1);
    bk = road.bank[a] + (road.bank[b] - road.bank[a]) * proj.t;
    const lat = (x - proj.px) * proj.tz - (z - proj.pz) * proj.tx;
    return proj.h + Math.max(-road.hw, Math.min(road.hw, lat)) * bk;
  };
  // past the map's east edge (the speedway): flat prairie at H0, with the interstate and the roundabout on it
  const farRoads = roads.filter((q) => q.far), farIdx = new Map(), FB = 16;
  for (const road of farRoads) for (let i = 0; i < road.n; i += 1) {
    if (road.x[i] < HALF - 60) continue;
    const r = Math.ceil((road.hw + (road.rampMax || RAMP)) / FB) + 1, bx = Math.floor(road.x[i] / FB), bz = Math.floor(road.z[i] / FB);
    for (let a = -r; a <= r; a++) for (let c = -r; c <= r; c++) {   // each bucket keeps, per road, the sample nearest its middle
      const key = (bx + a) * 8192 + (bz + c), mx = (bx + a + 0.5) * FB, mz = (bz + c + 0.5) * FB, d = (road.x[i] - mx) ** 2 + (road.z[i] - mz) ** 2;
      let l = farIdx.get(key); if (!l) farIdx.set(key, l = []);
      const near = (q) => q[0] === road && Math.min(Math.abs(q[1] - i), road.n - Math.abs(q[1] - i)) < 30;   // (the figure 8 passes a bucket twice where it crosses itself: one entry per pass)
      const e = l.find(near); if (!e) l.push([road, i, d]); else if (d < e[2]) { e[1] = i; e[2] = d; }
    }
  }
  // the mud bog's surface (build 42): churned ruts along the track (grooves where wheels run, about 0.2 m deep) and
  // lumps across it, as a height below the dry surface. Uses the projection already in proj.
  const mudRut = (road, x, z) => {
    const lat = (x - proj.px) * proj.tz - (z - proj.pz) * proj.tx, along = (proj.i + proj.t) * road.ds;
    let g = 0; for (const c of [-3.8, -1.9, 1.9, 3.8]) g = Math.max(g, Math.exp(-((lat - c) ** 2) / 0.18));
    return -MUD_RUT * (0.55 * g + 0.45 * (0.5 + 0.5 * noise2(x / 1.7, z / 1.7)) + 0.12 * (1 + Math.sin(along / 1.9 + lat * 0.7)));
  };
  const farSample = (x, z, out) => {
    const H = SPW.H0, l = farIdx.get(Math.floor(x / FB) * 8192 + Math.floor(z / FB));
    // the road whose surface is nearest wins (on a road beats on another road's verge): the roundabout over the
    // interstate's edge ramp where they meet
    let best = null, bt = 1;
    if (l) for (const [road, s0] of l) {
      let s = s0;
      if (road.interstate) s = Math.max(road.from, Math.min(road.to - 1, Math.round((x - road.x[0]) / road.ds)));
      let d = projectRoad(road, s, x, z);
      if (!road.interstate) for (let k = 0; k < 4 && proj.i !== s; k++) { s = proj.i; d = projectRoad(road, s, x, z); }   // re-centred: a 16 m bucket's sample can be further off than the search reaches
      const RW = road.rampW ? road.rampW[proj.i] : RAMP;
      if (d >= road.hw + RW) continue;
      const t = d <= road.hw ? 0 : (d - road.hw) / RW;
      if (t < bt || !best) { bt = t; best = [road, s]; }
      if (t === 0) break;
    }
    if (best) {
      const [road, s] = best, d = projectRoad(road, s, x, z), RW = road.rampW ? road.rampW[proj.i] : RAMP, t = d <= road.hw ? 0 : (d - road.hw) / RW;
      const hs = surfaceAt(road, x, z), rut = t === 0 && road.mud ? mudRut(road, x, z) : 0;   // (surfaceAt: the bank, on the banked dirt tracks)
      if (out) {
        let gx = proj.tx * proj.slope, gz = proj.tz * proj.slope;
        if (t > 0) { const k = (H - hs) / RW / d; gx += (x - proj.px) * k; gz += (z - proj.pz) * k; }
        else if (bk) { gx += proj.tz * bk; gz -= proj.tx * bk; }
        if (rut) { const e = 0.35; gx += (mudRut(road, x + e, z) - rut) / e; gz += (mudRut(road, x, z + e) - rut) / e; }
        const il = 1 / Math.hypot(gx, 1, gz); out.nx = -gx * il; out.ny = il; out.nz = -gz * il; out.surf = t < 0.5 ? road.surf : SURF.GRASS; out.mud = t < 0.5 && road.mud ? 1 : 0;
      }
      return hs + rut + (H - hs) * t;
    }
    if (out) { out.nx = 0; out.ny = 1; out.nz = 0; out.surf = SURF.GRASS; }
    return H;
  };
  world.sample = function (x, z, out, y) {
    if (SPEED && x > HALF - 1) return farSample(x, z, out);
    let gx = (x + HALF) / CELL, gz = (z + HALF) / CELL;
    gx = gx < 0 ? 0 : gx > N - 1e-4 ? N - 1e-4 : gx; gz = gz < 0 ? 0 : gz > N - 1e-4 ? N - 1e-4 : gz;
    const i = gx | 0, j = gz | 0, fx = gx - i, fz = gz - j, v = j * V + i;
    const nv = (fz > 0.5 ? j + 1 : j) * V + (fx > 0.5 ? i + 1 : i);
    const h00 = heights[v], h10 = heights[v + 1], h01 = heights[v + V], h11 = heights[v + V + 1];
    const hGrid = (h00 * (1 - fx) + h10 * fx) * (1 - fz) + (h01 * (1 - fx) + h11 * fx) * fz;
    for (let r = 0; r < roads.length; r++) {
      const s = roads[r].ref[nv];
      if (s < 0) continue;
      const hw = roads[r].hw, d = projectRoad(roads[r], s, x, z);
      if (d >= hw + RAMP) continue;
      const hs = surfaceAt(roads[r], x, z);
      if (y !== undefined && roads[r].deck && roads[r].deck[proj.i] && y < hs - 2.0) continue;
      const t = d <= hw || (roads[r].deck && roads[r].deck[proj.i]) ? 0 : (d - hw) / RAMP;   // a bridge deck stays flat out to its walls
      if (out) {
        let gx = proj.tx * proj.slope, gz = proj.tz * proj.slope;
        if (t > 0) { const k = (hGrid - hs) / RAMP / d; gx += (x - proj.px) * k; gz += (z - proj.pz) * k; }
        else if (bk) { gx += proj.tz * bk; gz -= proj.tx * bk; }   // (the bank: rising to the left)
        const il = 1 / Math.hypot(gx, 1, gz);
        out.nx = -gx * il; out.ny = il; out.nz = -gz * il; out.surf = t < 0.5 ? roads[r].surf : surf[nv];
      }
      return hs + (hGrid - hs) * t;
    }
    if (out) {
      const dhx = ((h10 - h00) * (1 - fz) + (h11 - h01) * fz) / CELL, dhz = ((h01 - h00) * (1 - fx) + (h11 - h10) * fx) / CELL;
      const il = 1 / Math.hypot(dhx, 1, dhz);
      out.nx = -dhx * il; out.ny = il; out.nz = -dhz * il; out.surf = surf[nv];
    }
    return hGrid;
  };

  world.nearestRoad = function (x, z) {
    let best = 1e18, res = null;
    for (const road of roads) for (let i = road.from; i <= road.to; i++) {
      const d = (road.x[i] - x) ** 2 + (road.z[i] - z) ** 2;
      if (d < best) { best = d; const k = Math.min(i + 1, road.n - 1) === i ? i - 1 : i; const b = road.closed ? (k + 1) % road.n : k + 1; res = { x: road.x[i], z: road.z[i], h: road.h[i], yaw: Math.atan2(road.x[b] - road.x[k], road.z[b] - road.z[k]), road }; }
    }
    return res;
  };

  // trees
  // Trees: first the original 3072 m square, drawn exactly as before (so the first maps' trees all stay put), then, on
  // a bigger map, more in the new land round it at about the same density.
  world.placeTrees = function (count) {
    const q = {}, S0 = Math.min(SIZE, 3072);
    const plant = (rnd, n, span, outside) => {
      let tries = 0, skipped = 0, placed = 0;
      while (placed + skipped < n && tries++ < n * 12) {
        const x = (rnd() - 0.5) * (span - 80), z = (rnd() - 0.5) * (span - 80);
        if (outside && Math.abs(x) < S0 / 2 - 40 && Math.abs(z) < S0 / 2 - 40) continue;
        const i = Math.round((x + HALF) / CELL), j = Math.round((z + HALF) / CELL), v = j * V + i;
        if (surf[v] !== SURF.GRASS || roadDist[v] < 16 || normals[v * 3 + 1] < 0.86 || (world.keepClear && world.keepClear[v]) || world.saltAt(x, z) > 0.1) continue;
        const h = world.sample(x, z, q);
        if (h > treeline - rnd() * 50 || (SEA !== null && h < world.waterAt(x, z) + 4)) continue;
        if (noise2(x / 260 + 40, z / 260) < -0.25 + rnd() * 0.3) continue;
        const t = { x, z, y: h, s: 0.75 + rnd() * 0.9, r: rnd() * 6.28 };
        if (world.towns && world.towns.length && world.inTown(x, z)) { skipped++; continue; }   // counted, so every other tree stays put
        world.trees.push(t); placed++;
        const key = ((x + HALF) >> 4) * 4096 + ((z + HALF) >> 4);
        if (!world.treeHash.has(key)) world.treeHash.set(key, []);
        world.treeHash.get(key).push(t);
      }
    };
    plant(mulberry32(seed * 31 + 5), count, S0, false);
    if (SIZE > S0) plant(mulberry32(seed * 31 + 77), Math.round(count * (SIZE * SIZE / (S0 * S0) - 1) * 0.8), SIZE, true);
    if (world.farTrees) world.farTrees();
  };
  // solid things the cars can hit, kept in the same 16 m buckets as the trees
  world.addCollider = function (x, z, rad) {
    const t = { x, z, y: world.sample(x, z), rad }, key = ((x + HALF) >> 4) * 4096 + ((z + HALF) >> 4);
    if (!world.treeHash.has(key)) world.treeHash.set(key, []);
    world.treeHash.get(key).push(t);
    return t;
  };
  for (const s of places.sites) { s.y = world.sample(s.x, s.z); s.hutY = world.sample(s.hutX, s.hutZ); world.addCollider(s.hutX, s.hutZ, 3.3); }
  for (const g of places.garages) {
    g.y = world.sample(g.x, g.z); g.by = world.sample(g.bx, g.bz);
    const f = g.f = frame(roads[g.road ?? 0], g.idx);
    for (const k of [-4.6, 0, 4.6]) world.addCollider(g.bx + f.tx * k, g.bz + f.tz * k, 5.6);
  }
  for (const key in places.lines) {
    const L = places.lines[key], road = roads[L.road], f = frame(road, L.idx);
    Object.assign(L, { x: f.x, z: f.z, y: f.h, yaw: f.yaw, hw: road.hw, f });
    for (const sg of [-1, 1]) world.addCollider(f.x + f.lx * sg * (road.hw + 1.7), f.z + f.lz * sg * (road.hw + 1.7), 0.45);
  }
  { const t = places.trial; t.y = world.sample(t.x, t.z); for (const g of t.gates) g.y = world.sample(g.x, g.z); }
  // a bridge deck counts as easy, reachable ground for routes (the water or valley under it is a wall)
  for (const bb of world.bridges) { const road = roads[bb.road]; for (let i = bb.i0; i <= bb.i1; i++) { const c = rcell(road.x[i], road.z[i]); steepR[c] = Math.min(steepR[c], 0.05); reach[c] = 1; } }
  // where another road joins a bridge (a spoke meeting the outer loop out at sea), the railing on that side is left
  // open: b.open[side][i - i0] is 1 there (side 0 is the left edge, 1 the right), for the walls drawn and the stops
  for (const b of world.bridges) {
    const road = roads[b.road]; let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (let i = b.i0; i <= b.i1; i++) { x0 = Math.min(x0, road.x[i]); x1 = Math.max(x1, road.x[i]); z0 = Math.min(z0, road.z[i]); z1 = Math.max(z1, road.z[i]); }
    const near = [];
    roads.forEach((q, r) => { if (r === b.road) return; const a = q.closed ? 0 : q.from ?? 0, e = q.closed ? q.n - 1 : q.to ?? q.n - 1;
      for (let i = a; i <= e; i++) if (q.x[i] > x0 - 25 && q.x[i] < x1 + 25 && q.z[i] > z0 - 25 && q.z[i] < z1 + 25) near.push(q.x[i], q.z[i], q.hw + 1.5); });
    b.open = [new Uint8Array(b.i1 - b.i0 + 1), new Uint8Array(b.i1 - b.i0 + 1)];
    if (!near.length) continue;
    for (let i = b.i0; i <= b.i1; i++) {
      const f = frame(road, i);
      [1, -1].forEach((sg, side) => { const x = f.x + f.lx * sg * (road.hw + 1), z = f.z + f.lz * sg * (road.hw + 1);
        for (let k = 0; k < near.length; k += 3) if (Math.hypot(near[k] - x, near[k + 1] - z) < near[k + 2]) { b.open[side][i - b.i0] = 1; break; } });
    }
    for (const o of b.open) { const c = o.slice(); for (let k = 0; k < o.length; k++) if (c[k]) for (let d = -3; d <= 3; d++) if (k + d >= 0 && k + d < o.length) o[k + d] = 1; }   // a little wider than the road itself
  }
  // bridge railings: a dense row of small round stops whose inner edge is the wall's inner face (hw + 0.85), solid
  // only at deck height; piers (every 26 m where the ground is well below): solid from the ground to under the deck
  world.piers = [];
  for (const b of world.bridges) {
    const road = roads[b.road];
    for (let i = b.i0; i <= b.i1; i++) {
      for (const half of [0, 0.5]) {
        if (half && i === b.i1) continue;
        const f = frame(road, i), g = half ? frame(road, i + 1) : f, fx = (f.x + g.x) / 2, fz = (f.z + g.z) / 2, fh = (f.h + g.h) / 2;
        [1, -1].forEach((sg, side) => { if (b.tunnel || b.open[side][i - b.i0] || (half && b.open[side][i + 1 - b.i0])) return; const t = world.addCollider(fx + f.lx * sg * (road.hw + 1.95), fz + f.lz * sg * (road.hw + 1.95), 1.1); t.y = fh; t.lo = fh - 3; });
      }
      const f = frame(road, i), drop = f.h - gridAt(f.x, f.z);
      // where the deck is too low to drive under (the ends of the bridge), the space under it is solid
      if ((i - b.i0) % 2 === 0 && drop > 0.8 && drop < 3.4) for (let k = -road.hw - 1; k <= road.hw + 1.01; k += 1.5) { const t = world.addCollider(f.x + f.lx * k, f.z + f.lz * k, 0.95); t.y = f.h - drop; t.hi = f.h - 2.0; }
      if ((i - b.i0) % 13 === 6 && drop > 3.5 && !b.tunnel) {
        world.piers.push({ x: f.x, z: f.z, yaw: f.yaw, top: f.h - 1.7, bottom: f.h - drop - 1.5, w: 2 * road.hw + 1 });
        for (let k = -road.hw; k <= road.hw + 0.01; k += 1.5) { const t = world.addCollider(f.x + f.lx * k, f.z + f.lz * k, 0.95); t.y = f.h - drop; t.hi = f.h - 2.4; }
      }
    }
  }
  // solid: small round stops close together just inside each wall of a box (o: x, z, yaw, w, d), so the walls are where they look
  function solidBox(o) {
    const cx = Math.cos(o.yaw), cz = Math.sin(o.yaw), R = 0.9, W = (o.w + 0.3) / 2 - R, D = (o.d + 0.3) / 2 - R;
    const at = (a, b) => world.addCollider(o.x + cx * a + cz * b, o.z - cz * a + cx * b, R);
    for (const [L, fixed, along] of [[W, D, true], [W, -D, true], [D, W, false], [D, -W, false]]) {
      const m = Math.max(1, Math.ceil((2 * L) / 1.2));
      for (let j = 0; j <= m; j++) { const t = -L + (2 * L * j) / m; if (along) at(t, fixed); else at(fixed, t); }
    }
  }
  world.solidBox = solidBox;
  // the speedway's salt pan (0 to 1): white crust, nothing grows on it
  world.saltAt = SPEED ? (x, z) => smooth((420 - Math.hypot(x + 1050, z + 880) + 50 * noise2(x / 90, z / 90)) / 110) : () => 0;
  // ---- towns: houses and shops along the ring road either side of each garage, on whatever ground is there (each
  // building stands on its own plinth, so the ground is not reshaped), plus street lamps and a sign at each end ----
  world.towns = [];
  {
    const rnd = mulberry32(seed * 53 + 11);
    const keep = [...places.sites.flatMap((q) => [[q.hutX, q.hutZ, 12], [q.x, q.z, 12]]), ...places.garages.flatMap((q) => [[q.bx, q.bz, 26], [q.x, q.z, 42]]),
      ...Object.values(places.lines).map((q) => [q.x, q.z, 12]), [places.trial.x, places.trial.z, 22], ...places.trial.gates.map((q) => [q.x, q.z, 30])];
    const rdAt = (x, z) => roadDist[Math.max(0, Math.min(N, Math.round((z + HALF) / CELL))) * V + Math.max(0, Math.min(N, Math.round((x + HALF) / CELL)))];
    (opts.towns === false ? [] : RG.towns || []).forEach((name, k) => {
      // the first two round the garages on the ring road, a third (bigger maps) on the outer loop
      const g = k < 2 ? places.garages[k] : places.outerTown; if (!g) return;
      const road = g.road != null ? roads[g.road] : k < 2 ? ring : roads.find((q) => q.outer), n = road.n, wrap = (i) => ((Math.round(i) % n) + n) % n, f0 = frame(road, g.idx);
      const span = 115, town = { name, x: k < 2 ? g.x : f0.x, z: k < 2 ? g.z : f0.z, road: roads.indexOf(road), from: g.idx - span, to: g.idx + span, buildings: [], lamps: [], signs: [] }, B = town.buildings;
      for (const side of [-1, 1]) for (const row of [0, 1]) {
        let s = g.idx - span + rnd() * 5;
        while (s < g.idx + span - 4) {
          const near = Math.abs(s - g.idx) < span * 0.55, r = rnd();
          const kind = row ? (r < 0.8 ? 'house' : 'shed') : near ? (r < 0.5 ? 'shop' : r < 0.75 ? 'tall' : 'house') : (r < 0.7 ? 'house' : 'shop');
          const w = kind === 'tall' ? 11 + rnd() * 5 : kind === 'shed' ? 7 + rnd() * 4 : 8 + rnd() * 6, d = kind === 'shed' ? 6 + rnd() * 2 : 7 + rnd() * 4;
          const h = kind === 'tall' ? 8.5 + rnd() * 3 : kind === 'shop' ? 3.8 + rnd() * 1.6 : kind === 'shed' ? 3.2 : (rnd() < 0.4 ? 5.8 : 3.1);
          const si = wrap(s + w / 2 / road.ds), f = frame(road, si), lat = road.hw + 14 + (row ? 22 : 0) + d / 2 + rnd() * 2.5;
          // keep the outside of a bend clear (run-off room): turn over 60 m of road, and which way it turns
          const fa = frame(road, wrap(si - 15)), fb = frame(road, wrap(si + 15)), turn = Math.atan2(fa.tx * fb.tz - fa.tz * fb.tx, fa.tx * fb.tx + fa.tz * fb.tz);
          const outside = Math.abs(turn) > 60 / 320 && Math.sign(turn) === side;
          const x = f.x + f.lx * side * lat, z = f.z + f.lz * side * lat, yaw = Math.atan2(-f.lx * side, -f.lz * side);
          const cx = Math.cos(yaw), cz = Math.sin(yaw);   // the building's own x axis (along the road) is (cos yaw, -sin yaw)
          let lo = 1e9, hi = -1e9, ok = true;
          for (const [a, b] of [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5], [0, 0]]) {
            const px = x + cx * a * w + Math.sin(yaw) * b * d, pz = z - cz * a * w + Math.cos(yaw) * b * d, hh = gridAt(px, pz);
            lo = Math.min(lo, hh); hi = Math.max(hi, hh);
            if (rdAt(px, pz) < road.hw + 7 || (SEA !== null && hh < world.waterAt(px, pz) + 1.5)) ok = false;
          }
          if (ok && !outside && hi - lo < 4.5 && keep.every(([qx, qz, r]) => Math.hypot(qx - x, qz - z) > r + Math.max(w, d) / 2) && B.every((o) => Math.hypot(o.x - x, o.z - z) > (Math.max(o.w, o.d) + Math.max(w, d)) / 2 + 1)) {
            B.push({ x, z, yaw, w, d, h, kind, lo, hi, wall: rnd(), roof: rnd(), seed: rnd() });
          }
          s += (w + 3 + rnd() * (row ? 12 : 7)) / road.ds;
        }
      }
      for (let s = g.idx - span + 6; s < g.idx + span; s += 14) for (const side of [-1, 1]) {
        const f = frame(road, wrap(s)), x = f.x + f.lx * side * (road.hw + 4.5), z = f.z + f.lz * side * (road.hw + 4.5);
        if (rdAt(x, z) < road.hw + 3 || keep.some(([qx, qz, r]) => Math.hypot(qx - x, qz - z) < 10)) continue;
        town.lamps.push({ x, z, y: gridAt(x, z), yaw: Math.atan2(-f.lx * side, -f.lz * side) });
      }
      for (const [s, dir] of [[g.idx - span - 8, 1], [g.idx + span + 8, -1]]) {
        const f = frame(road, wrap(s)), side = -dir, x = f.x + f.lx * side * (road.hw + 5), z = f.z + f.lz * side * (road.hw + 5);
        town.signs.push({ x, z, y: gridAt(x, z), yaw: Math.atan2(-f.tx * dir, -f.tz * dir) });
      }
      for (const o of B) solidBox(o);
      world.towns.push(town);
    });
  }
  if (SPEED) speedwayExtras();
  // The speedway's walls and the land past the map: a concrete wall round the outside of the oval (solid only up at
  // track level, so the tunnel runs under it), the pit wall, railings along the tunnel's open cuts, Sundown Flats
  // round the roundabout 20 miles east, mile signs, and world.corridor (the strip of prairie the cars may drive in)
  function speedwayExtras() {
    const H = SPW.H0, oval = roads[0], pitR = roads[2], acc = SP.acc;
    world.beats = [1, 3, 1];   // patrols drive the ranch road and the boulevard, never the oval
    world.speedway = { ...SPW, kApex: SP.kApex, kt: SP.kt, walls: [], pitWall: [], lips: [], grand: [] };
    const W = world.speedway;
    for (let i = 0; i < oval.n; i++) for (const half of [0, 0.5]) {
      const f = frame(oval, i), g = half ? frame(oval, (i + 1) % oval.n) : f, x = (f.x + g.x) / 2, z = (f.z + g.z) / 2;
      const top = (oval.h[i] + (half ? oval.h[(i + 1) % oval.n] : oval.h[i])) / 2 - oval.hw * (oval.bank[i]);   // the outside edge
      if (!half) W.walls.push({ x: x - f.lx * (oval.hw + 0.5), z: z - f.lz * (oval.hw + 0.5), y: top, yaw: f.yaw });
    }
    // The outside wall is one smooth face, not a row of round stops (those snagged a car sliding along the wall and
    // spun it into it): world.wallSide tells the car where it is across the oval, and vehicle.js keeps its corners
    // inside the wall's face (hw + WALL.in) or outside its back (hw + WALL.out). Solid from 3 m under the top edge up.
    const ws = { lat: 0, lx: 0, lz: 0, top: 0, hw: oval.hw, in: oval.hw + 0.2, out: oval.hw + 0.8 };
    world.wallSide = (x, z) => {
      const gi = Math.round((x + HALF) / CELL), gj = Math.round((z + HALF) / CELL);
      if (gi < 0 || gj < 0 || gi > N || gj > N) return null;
      const s0 = oval.ref[gj * V + gi]; if (s0 < 0) return null;
      const d = projectRoad(oval, s0, x, z); if (d > oval.hw + 4) return null;
      const lx = proj.tz, lz = -proj.tx, lat = (x - proj.px) * lx + (z - proj.pz) * lz;
      const a = proj.i, b = (a + 1) % oval.n, bk = oval.bank[a] + (oval.bank[b] - oval.bank[a]) * proj.t;
      ws.lat = lat; ws.lx = lx; ws.lz = lz; ws.top = proj.h - oval.hw * bk; return ws;
    };
    // pit wall: between the track's inside edge and the pit lane, where the lane runs at its full 25 m
    for (let k = SP.k0; k <= SP.k1; k++) {
      if (SP.pitO(k) < 24.3) continue;
      const f = frame(oval, ((k % oval.n) + oval.n) % oval.n), x = f.x + f.lx * 14.8, z = f.z + f.lz * 14.8;
      for (const half of [0, 0.5]) { const t = world.addCollider(x + f.tx * half * oval.ds, z + f.tz * half * oval.ds, 0.55); t.y = H + 0.3; t.lo = H - 2; }
      W.pitWall.push({ x, z, y: H + 0.3, yaw: f.yaw });
    }
    // The tunnel cut (build 40): concrete walls either side of the road from the floor up to ground level (faces at
    // hw + 1.6), a concrete deck at ground level from each wall out over the cut's sides (where no track deck is
    // overhead), and railings along the deck's outer edge, solid at ground level, so nobody drives into the cut
    const ft = SP.ft; W.cut = [];
    for (let s = 0; s < acc.n; s++) {
      if (acc.h[s] > H + 0.25) continue;
      const u = (acc.x[s] - ft.x) * ft.lx + (acc.z[s] - ft.z) * ft.lz, open = !(u < 33 && u > -15 && !(u < 17.5 && u > 12.5));   // not under the decks
      const f = frame(acc, s), g = frame(acc, Math.min(acc.n - 1, s + 1));
      W.cut.push({ s, x: f.x, z: f.z, lx: f.lx, lz: f.lz, floor: acc.h[s], open });
      for (const sg of [1, -1]) {
        for (const half of [0, 0.5]) {
          const cx = f.x + (g.x - f.x) * half, cz = f.z + (g.z - f.z) * half;
          const t = world.addCollider(cx + f.lx * sg * (acc.hw + 2.1), cz + f.lz * sg * (acc.hw + 2.1), 0.5); t.y = H + 0.35; t.lo = acc.h[s] - 1; t.hi = H - 0.3;   // only down in the cut: never the oval or the decks above
        }
        if (!open) continue;
        const x = f.x + f.lx * sg * (acc.hw + 11.5), z = f.z + f.lz * sg * (acc.hw + 11.5), y = H + 0.3; const t = world.addCollider(x, z, 0.6); t.y = y; t.lo = y - 1.4; if (s % 2 === 0) W.lips.push({ x, z, y, yaw: f.yaw });
      }
    }
    // grandstands on the berm outside the frontstretch (solid boxes), clear of the tunnel
    for (let k = 20; k < SP.kEnd - 10; k += 34) {
      const f = frame(oval, k); if (Math.abs(k - SP.kt) < 22) continue;
      const lat = oval.hw + 20, x = f.x - f.lx * lat, z = f.z - f.lz * lat, o = { x, z, yaw: Math.atan2(f.lx, f.lz), w: 60, d: 22, h: 16, y: world.ground(x, z) };
      W.grand.push(o); solidBox(o);
    }
    // build 41: stands at the dirt tracks out east, facing the track (the figure 8's either side of its crossing)
    for (const [x, z, yaw, w] of [[SPW.fig8.x, SPW.fig8.z + 50, Math.PI, 30], [SPW.fig8.x, SPW.fig8.z - 50, 0, 30], [SPW.dirt.x, SPW.dirt.z + SPW.dirt.R + 23, Math.PI, 60]]) {
      const o = { x, z, yaw, w, d: 22, h: 16, y: SPW.H0 }; W.grand.push(o); solidBox(o);
    }
    // The infield (build 40), laid out like a big speedway's: a paved paddock behind the pit lane with two rows of
    // team garages, a media centre, a scoring pylon, victory lane, a motorhome lot in the east end, and the track's
    // name mown into the grass. All solid except the paint.
    {
      const I = W.infield = { boxes: [], rvs: [], paddock: { x0: -748, x1: -348, z0: -240, z1: -176 }, logo: { x: -600, z: -395, w: 230, d: 48 } };
      const box = (kind, x, z, w, d, h) => { const o = { kind, x, z, yaw: 0, w, d, h, y: H }; I.boxes.push(o); solidBox(o); return o; };
      box('garages', -690, -213, 100, 16, 6); box('garages', -482, -213, 106, 16, 6);
      box('media', -372, -214, 30, 22, 14); box('victory', -372, -250, 18, 14, 0.6); box('pylon', -440, -188, 3.6, 3.6, 32);
      const far = (x, z) => { for (let i = 0; i < oval.n; i += 3) if ((oval.x[i] - x) ** 2 + (oval.z[i] - z) ** 2 < 34 * 34) return false; return true; };
      for (let x = -228; x <= -40; x += 13) for (let z = -300; z >= -472; z -= 12) {
        if ((z + 300) % 60 === 48) continue;                  // an aisle every few rows
        if (!world.inInfield(x, z - 6) || !world.inInfield(x, z + 6) || !far(x, z)) continue;
        I.rvs.push({ x, z, yaw: 0, hue: (((x * 7 + z * 3) % 5) + 5) % 5 });
        for (const a of [-3, 3]) { const t = world.addCollider(x, z + a, 1.5); t.y = H; }
      }
    }
    // Sundown Flats: a main street along the last half mile of the interstate and buildings round the roundabout
    const rnd = mulberry32(seed * 71 + 3), xE = SPW.xE, zI = SPW.zI, B = [], town = { name: RG.farTown, x: xE - 150, z: zI, road: 4, from: 0, to: 0, buildings: B, lamps: [], signs: [], far: true };
    const ist = roads[4]; town.from = ist.n - 300; town.to = ist.n - 1;
    const free = (o) => B.every((q) => Math.hypot(q.x - o.x, q.z - o.z) > (Math.max(q.w, q.d) + Math.max(o.w, o.d)) / 2 + 1.5);
    const barn = { x: xE + 55, z: zI - 112, yaw: 0 };
    for (const side of [-1, 1]) for (const row of [0, 1]) {
      let x = xE - 620 + rnd() * 6;
      while (x < xE - 30) {
        const r = rnd(), kind = row ? (r < 0.75 ? 'house' : 'shed') : r < 0.45 ? 'shop' : r < 0.65 ? 'tall' : 'house';
        const w = kind === 'tall' ? 12 + rnd() * 5 : kind === 'shed' ? 7 + rnd() * 4 : 9 + rnd() * 6, d = kind === 'shed' ? 6 + rnd() * 2 : 8 + rnd() * 4;
        const h = kind === 'tall' ? 8.5 + rnd() * 3 : kind === 'shop' ? 3.8 + rnd() * 1.6 : kind === 'shed' ? 3.2 : (rnd() < 0.4 ? 5.8 : 3.1);
        const lat = ist.hw + 16 + (row ? 24 : 0) + d / 2 + rnd() * 2, o = { x: x + w / 2, z: zI + side * lat, yaw: side > 0 ? Math.PI : 0, w, d, h, kind, lo: H, hi: H, wall: rnd(), roof: rnd(), seed: rnd() };
        if (free(o)) B.push(o);
        x += w + 3 + rnd() * (row ? 12 : 6);
      }
    }
    for (let k = 0; k < 14; k++) {
      const a = Math.PI + 0.42 + k / 14 * (Math.PI * 2 - 0.84), rr = 55 + 6 + 16 + rnd() * 6, w = 10 + rnd() * 6, d = 8 + rnd() * 4;
      const o = { x: xE + 55 + Math.cos(a) * (rr + d / 2), z: zI - Math.sin(a) * (rr + d / 2), yaw: Math.atan2(Math.cos(a), -Math.sin(a)) + Math.PI, w, d, h: rnd() < 0.3 ? 8 + rnd() * 3 : 3.8 + rnd() * 2, kind: 'shop', lo: H, hi: H, wall: rnd(), roof: rnd(), seed: rnd() };
      if (Math.hypot(o.x - barn.x, o.z - barn.z) > 26 && !(Math.abs(o.x - barn.x) < 22 && o.z < zI) && !(Math.abs(o.x - (xE + 55)) < 20 && o.z > zI) && free(o)) B.push(o);   // (a gap north for the dirt oval's drive)
    }
    for (const o of B) solidBox(o);
    for (let x = xE - 600; x < xE - 20; x += 16) for (const side of [-1, 1]) town.lamps.push({ x, z: zI + side * (ist.hw + 5), y: H, yaw: side > 0 ? Math.PI : 0 });
    town.signs.push({ x: xE - 640, z: zI + ist.hw + 6, y: H, yaw: -Math.PI / 2 });
    world.towns.push(town);
    places.farBarn = { ...barn, y: H, yaw: Math.atan2(xE + 55 - barn.x, zI - barn.z) };
    // mile signs both ways: eastbound on the right (miles to go), westbound on the left (miles back to Trackside)
    { // the truck stop's diner, shed and fuel canopy, a little way off the interstate past its garage
      const T = places.truckStop, ax = Math.sin(T.yaw), az = Math.cos(T.yaw), at = (a, l) => ({ x: T.x + ax * a + T.lx * l, z: T.z + az * a + T.lz * l });
      const stop = { name: RG.truckStop, x: T.x, z: T.z, road: 4, from: T.idx - 60, to: T.idx + 60, buildings: [], lamps: [], signs: [], far: true, quiet: true };
      const yawB = Math.atan2(-T.lx, -T.lz);
      for (const [a, l, w, d, h, kind] of [[40, 18, 22, 12, 4.6, 'shop'], [72, 22, 14, 10, 5.5, 'shed']]) { const o = { ...at(a, l), yaw: yawB, w, d, h, kind, lo: H, hi: H, wall: 0.3, roof: 0.6, seed: 0.4 }; stop.buildings.push(o); solidBox(o); }
      W.canopy = { ...at(-10, 0), yaw: T.yaw, w: 26, d: 14, h: 5.6 };
      for (const a of [-11, 11]) for (const l of [-5, 5]) { const q = at(-10 + a, l); world.addCollider(q.x, q.z, 0.4); }
      for (const a of [-6, 6]) { const q = at(-10 + a, 0); world.addCollider(q.x, q.z, 0.9); }   // pump islands
      for (let a = -60; a <= 60; a += 20) stop.lamps.push({ ...at(a, -55), y: H, yaw: yawB });
      world.towns.push(stop);
    }
    W.miles = [];
    for (let m = 1; m < SPW.miles; m++) { const x = SPW.xI + m * 1609.34; W.miles.push({ x, z: zI + ist.hw + 4, left: SPW.miles - m, yaw: -Math.PI / 2, to: RG.farTown }, { x: x + 40, z: zI - ist.hw - 4, left: m, yaw: Math.PI / 2, to: RG.towns[0] }); }
    world.corridor = { x0: HALF - 60, x1: xE + 450, z0: zI - 1150, z1: zI + 1150, h: H };
    world.farTrees = () => {     // clumps of trees out along the corridor
      const r2 = mulberry32(seed * 13 + 9);
      for (let k = 0; k < 2600; k++) {
        const x = HALF + 30 + r2() * (xE - HALF - 800), z = zI + (r2() < 0.5 ? -1 : 1) * (45 + r2() * 1050);
        if (noise2(x / 300 + 7, z / 300) < 0.1 + r2() * 0.25) continue;
        if (Math.abs(x - SPW.fig8.x) < 175 && z > SPW.zI && z < SPW.fig8.z + 90) continue;   // clear of the figure 8 and its drive
        if (Math.abs(z - trailZ(1, x)) < 14 || Math.abs(z - trailZ(-1, x)) < 14 || SPW.spurs.some((q) => Math.abs(x - q) < 12)) continue;   // and the prairie trails
        const t = { x, z, y: H, s: 0.75 + r2() * 0.9, r: r2() * 6.28 }, key = ((x + HALF) >> 4) * 4096 + ((z + HALF) >> 4);
        world.trees.push(t); if (!world.treeHash.has(key)) world.treeHash.set(key, []); world.treeHash.get(key).push(t);
      }
    };
  }
  // inside a town's built-up part (a building, or the yard round it): trees, bushes and stones keep out
  world.inTown = (x, z) => world.towns.some((t) => Math.hypot(t.x - x, t.z - z) < 420 && t.buildings.some((o) => Math.hypot(o.x - x, o.z - z) < Math.max(o.w, o.d) * 0.5 + 5));
  world.townAt = (x, z) => world.towns.find((t) => Math.hypot(t.x - x, t.z - z) < 420 && t.buildings.some((o) => Math.hypot(o.x - x, o.z - z) < 45)) || null;
  world.spawn = () => { const g = places.garages[0]; return { x: g.x, z: g.z, h: g.y, yaw: g.yaw }; };
  return world;
}
