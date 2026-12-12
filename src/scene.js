// Turns world data into Three.js meshes.
import * as THREE from 'three';
import { N, V, CELL, HALF, SURF, SIZE as SIZE_ } from './terrain.js';
import { parts, lam, signTexture, banner, FONT } from './kit.js';

const lin = (c) => Math.pow(c, 2.2);
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const sm = (t) => { t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); };

// A small repeatable random source for textures and scatter, so every visit looks the same.
const rng = (a) => () => { a |= 0; a = a + 0x6d2b79f5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };

// Grain for the ground: blotches at several sizes plus fine speckle, in a square that repeats without a seam.
// The ground shader lays it down twice (a tile of a few metres and one of about thirty) and multiplies both in.
function grainTexture() {
  const S = 256, c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d'), img = g.createImageData(S, S), d = img.data, rnd = rng(4711);
  const octs = [4, 8, 16, 32, 64, 128].map((n) => { const a = new Float32Array(n * n); for (let i = 0; i < a.length; i++) a[i] = rnd(); return { n, a }; });
  const val = (o, x, y) => {
    const fx = x * o.n, fy = y * o.n, x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0, sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
    const i0 = x0 % o.n, i1 = (x0 + 1) % o.n, j0 = y0 % o.n, j1 = (y0 + 1) % o.n;
    return (o.a[j0 * o.n + i0] * (1 - sx) + o.a[j0 * o.n + i1] * sx) * (1 - sy) + (o.a[j1 * o.n + i0] * (1 - sx) + o.a[j1 * o.n + i1] * sx) * sy;
  };
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S; let n = 0, amp = 1, tot = 0;
    for (let k = 1; k < octs.length; k++) { n += amp * val(octs[k], u, v); tot += amp; amp *= 0.72; }
    n = n / tot - 0.5;
    const l = Math.min(1, Math.max(0.42, 0.8 + n * 1.5 + (rnd() - 0.5) * 0.2)), tint = val(octs[0], u, v) + val(octs[2], u, v) - 1, o = (y * S + x) * 4;
    d[o] = 255 * Math.min(1, l * (1 + tint * 0.1)); d[o + 1] = 255 * l; d[o + 2] = 255 * Math.min(1, l * (1 - tint * 0.14)); d[o + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
  return t;
}

// weather on the ground: how white the open ground is under fresh snow (set by the weather each frame)
export const GROUND_FX = { snow: { value: 0 } };
// the speedway's desert valley (build 40): pale gravel and sand, dark varnished fans higher up, brown and purple-grey rock
const VALLEY = [[0.76, 0.66, 0.50], [0.84, 0.75, 0.59], [0.55, 0.43, 0.33], [0.47, 0.37, 0.32], [0.62, 0.50, 0.43], [0.93, 0.95, 0.98], [0.66, 0.59, 0.48], 70];
const PRAIRIE = [[0.42, 0.45, 0.21], [0.58, 0.54, 0.30], [0.52, 0.47, 0.30], [0.50, 0.44, 0.36], [0.62, 0.56, 0.47], [0.93, 0.95, 0.98], [0.52, 0.46, 0.38], 400];
export function buildTerrain(world, scene) {
  const { heights, normals, snowT, rockT, roadDist, noise } = world;
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), grain = grainTexture();   // (both sides, for the skirts)
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.grain = { value: grain }; sh.uniforms.snowAmt = GROUND_FX.snow;
    // build 40: also the world height (rock strata), and a small bump from the grain so the ground catches the sun
    sh.vertexShader = 'attribute vec2 gpos;\nvarying vec2 vGround;\nvarying float vUpN;\nvarying float vWY;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vGround = gpos; vUpN = objectNormal.y; vWY = position.y;');
    sh.fragmentShader = 'uniform sampler2D grain;\nuniform float snowAmt;\nvarying vec2 vGround;\nvarying float vUpN;\nvarying float vWY;\n' + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
  float steep = 1.0 - smoothstep(0.62, 0.9, vUpN);
  { vec3 gA = texture2D(grain, vGround * ${(75 / 256).toFixed(6)}).rgb, gB = texture2D(grain, vGround.yx * ${(8 / 256).toFixed(6)}).rgb;
    vec3 gC = texture2D(grain, vGround * ${(1 / 256).toFixed(6)} + 0.37).rgb, gD = texture2D(grain, vec2(vGround.x + vGround.y, vWY * 2.4) * ${(3 / 256).toFixed(6)}).rgb;
    float clean = smoothstep(0.42, 0.8, dot(diffuseColor.rgb, vec3(0.3333)));          // snow keeps its own colour
    diffuseColor.rgb *= mix(gA * gB * 1.6, vec3(1.0), clean * 0.75);
    diffuseColor.rgb *= 0.86 + 0.28 * gC.g;                                               // broad light and dark patches
    diffuseColor.rgb *= mix(1.0, 0.72 + 0.5 * gD.r, steep * (1.0 - clean));               // streaks and layers down rock faces
    if (snowAmt > 0.0) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.89, 0.93) * (0.9 + 0.2 * gA.r), snowAmt * smoothstep(0.55, 0.85, vUpN)); }`).replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
  { vec2 q = vGround * ${(20 / 256).toFixed(6)}; float e = 1.0 / 256.0, h0 = texture2D(grain, q).g, hx = texture2D(grain, q + vec2(e, 0.0)).g, hz = texture2D(grain, q + vec2(0.0, e)).g;
    float k = 0.55 + 1.6 * steep;
    normal = normalize(normal + (viewMatrix * vec4((h0 - hx) * k, 0.0, (h0 - hz) * k, 0.0)).xyz); }`);
  };
  const CH = 64, per = CH + 1, group = new THREE.Group();
  // where each point sits inside its own block of ground, in metres: the same for every block, and the grain's two
  // tile sizes divide a block exactly, so the pattern carries on unbroken from one block to the next
  // Each block also has a skirt: its edge points again, a few metres lower, so a block drawn coarse (every other
  // point, far away) shows no gaps against a fine neighbour.
  const rim = []; for (let i = 0; i < CH; i++) rim.push(i); for (let j = 0; j < CH; j++) rim.push(j * per + CH); for (let i = CH; i > 0; i--) rim.push(CH * per + i); for (let j = CH; j > 0; j--) rim.push(j * per);
  const NV = per * per + rim.length;
  const gpos = new Float32Array(NV * 2);
  for (let j = 0; j < per; j++) for (let i = 0; i < per; i++) { gpos[(j * per + i) * 2] = i * CELL; gpos[(j * per + i) * 2 + 1] = j * CELL; }
  rim.forEach((v, k) => { gpos[(per * per + k) * 2] = gpos[v * 2]; gpos[(per * per + k) * 2 + 1] = gpos[v * 2 + 1]; });
  const gposAttr = new THREE.BufferAttribute(gpos, 2);
  const grid = (step) => {
    const out = [];
    for (let j = 0; j < CH; j += step) for (let i = 0; i < CH; i += step) {
      const a = j * per + i, b = a + step, c = a + per * step, d = c + step;
      out.push(a, c, b, b, c, d);
    }
    // the skirt, round the edge (on the rim points this step keeps)
    const keep = rim.map((v, k) => k).filter((k) => { const v = rim[k], i = v % per, j = (v / per) | 0; return i % step === 0 && j % step === 0; });
    for (let q = 0; q < keep.length; q++) { const k0 = keep[q], k1 = keep[(q + 1) % keep.length], a = rim[k0], b = rim[k1], A = per * per + k0, B = per * per + k1; out.push(a, A, b, b, A, B); }
    return new THREE.BufferAttribute(new Uint16Array(out), 1);
  };
  const indexAttr = grid(1), levels = [indexAttr, grid(2), grid(4)];
  const valley = world.regionDef && world.regionDef.ground === 'valley', dry = world.regionDef && (world.regionDef.ground === 'desert' || valley), sea = world.sea, prairie = world.regionDef && world.regionDef.ground === 'plains';
  const infield = world.infieldMask;
  // mountain: grass, tundra up high, grey rock, snow. desert: sand, desert varnish up high, red rock in bands, no snow.
  const [gA, gB, tundra, rA, rB, snow, gravel, tH] = valley ? VALLEY : prairie ? PRAIRIE : dry
    ? [[0.70, 0.52, 0.35], [0.80, 0.63, 0.44], [0.62, 0.42, 0.29], [0.56, 0.27, 0.16], [0.74, 0.44, 0.28], [0.93, 0.95, 0.98], [0.64, 0.53, 0.41], 120]
    : sea != null ? [[0.30, 0.45, 0.18], [0.45, 0.51, 0.24], [0.44, 0.46, 0.28], [0.44, 0.42, 0.38], [0.58, 0.55, 0.50], [0.93, 0.95, 0.98], [0.45, 0.40, 0.33], 150]
    : [[0.27, 0.40, 0.17], [0.40, 0.46, 0.20], [0.47, 0.44, 0.29], [0.40, 0.38, 0.36], [0.52, 0.48, 0.43], [0.93, 0.95, 0.98], [0.45, 0.40, 0.33], 215];
  for (let cj = 0; cj < N / CH; cj++) for (let ci = 0; ci < N / CH; ci++) {
    const pos = new Float32Array(NV * 3), nor = new Float32Array(NV * 3), col = new Float32Array(NV * 3);
    for (let j = 0; j < per; j++) for (let i = 0; i < per; i++) {
      const gi = ci * CH + i, gj = cj * CH + j, v = gj * V + gi, o = (j * per + i) * 3;
      const x = gi * CELL - HALF, z = gj * CELL - HALF, h = heights[v];
      pos[o] = x; pos[o + 1] = h; pos[o + 2] = z;
      nor[o] = normals[v * 3]; nor[o + 1] = normals[v * 3 + 1]; nor[o + 2] = normals[v * 3 + 2];
      const n1 = noise(x / 55, z / 55) * 0.5 + 0.5, n2 = noise(x / 13 + 9, z / 13) * 0.5 + 0.5;
      let c = mix(gA, gB, n1 * 0.7 + n2 * 0.3);
      c = mix(c, tundra, sm((h - tH) / 60));
      c = mix(c, valley ? mix(mix(rA, rB, 0.5 + 0.5 * Math.sin(h / 6.5 + n1 * 2.6)), [0.52, 0.42, 0.50], sm((Math.sin(h / 17 + 0.4) - 0.7) / 0.15) * 0.6)
        : dry ? mix(mix(rA, rB, 0.5 + 0.5 * Math.sin(h / 4.2 + n1 * 2.2)), [0.86, 0.72, 0.56], sm((Math.sin(h / 11 + 1.3) - 0.82) / 0.1) * 0.7) : mix(rA, rB, n2), rockT[v]);
      if (valley) {
        const salt = world.saltAt(x, z) * (1 - rockT[v]);   // the salt pan: crusted white
        c = mix(c, [0.93, 0.91, 0.86], salt * (0.85 + 0.15 * n2));
        c = mix(c, [0.40, 0.31, 0.24], sm((h - 95) / 80) * 0.5 * (1 - rockT[v]));                     // desert varnish on the fans
      }
      if (sea != null) { const wl = world.waterAt(x, z); c = mix(c, [0.82, 0.74, 0.56], 1 - sm((h - wl - 1.5) / 2.5)); c = mix(c, [0.36, 0.42, 0.40], 1 - sm((h - wl + 2) / 3)); }   // beach sand (or a river's gravel), then the floor under the water
      c = mix(c, gravel, 1 - sm((roadDist[v] - 7) / 7));
      c = mix(c, snow, snowT[v]);
      if (infield && infield[v]) c = ((Math.floor((x + 2000) / 16) + Math.floor((z + 2000) / 48)) % 2) ? [0.23, 0.39, 0.15] : [0.19, 0.33, 0.12];   // the infield: watered grass, mown in stripes
      const shade = 0.9 + 0.2 * n2;
      col[o] = lin(c[0] * shade); col[o + 1] = lin(c[1] * shade); col[o + 2] = lin(c[2] * shade);
    }
    rim.forEach((v, k) => { const o = (per * per + k) * 3; for (let c = 0; c < 3; c++) { pos[o + c] = pos[v * 3 + c]; nor[o + c] = nor[v * 3 + c]; col[o + c] = col[v * 3 + c]; } pos[o + 1] -= 3; });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('gpos', gposAttr); g.setIndex(indexAttr); g.computeBoundingSphere();
    const m = new THREE.Mesh(g, mat); m.receiveShadow = true; m.userData.lvl = 0; group.add(m);
  }
  scene.add(group);
  // blocks further than `far` metres from the camera are drawn with every other point (a quarter of the triangles),
  // and past 2.5 times that with every fourth point (one sixteenth): far off in the haze nobody can tell
  group.userData.lod = (cam, far = 650) => {
    for (const m of group.children) {
      const c = m.geometry.boundingSphere.center, d = Math.hypot(c.x - cam.x, c.z - cam.z) - m.geometry.boundingSphere.radius;
      const lvl = d > far * 2.5 ? 2 : d > far ? 1 : 0;
      if (lvl !== m.userData.lvl) { m.userData.lvl = lvl; m.geometry.setIndex(levels[lvl]); }
    }
  };
  return group;
}

function roadTexture(kind) {
  const W = 256, H = 512, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'), rnd = rng(kind * 77 + 5);
  const speck = (n, a, b, s) => { for (let i = 0; i < n; i++) { g.fillStyle = rnd() > 0.5 ? a : b; const r = 1 + rnd() * s; g.fillRect(rnd() * W, rnd() * H, r, r); } };
  const band = (x, w, col) => { const gr = g.createLinearGradient(x - w, 0, x + w, 0); gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(0.5, col); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(x - w, 0, 2 * w, H); };
  if (kind === 'track') {          // the oval: dark, worn racing groove, a white line at the inside edge of the racing surface and a blue apron edge
    g.fillStyle = '#4a4c51'; g.fillRect(0, 0, W, H);
    speck(12000, 'rgba(255,255,255,0.06)', 'rgba(0,0,0,0.12)', 1.6);
    for (const x of [96, 150]) band(x, 30, 'rgba(14,14,16,0.25)');
    g.fillStyle = '#e8e6de'; g.fillRect(48, 0, 5, H); g.fillStyle = '#2f5fae'; g.fillRect(4, 0, 8, H); g.fillStyle = '#e8e6de'; g.fillRect(W - 8, 0, 6, H);
  } else if (kind === 'interstate') {   // six lanes: white edge lines, dashed lane lines, a double yellow down the middle
    g.fillStyle = '#5e6065'; g.fillRect(0, 0, W, H);
    speck(9000, 'rgba(255,255,255,0.07)', 'rgba(0,0,0,0.1)', 1.6);
    g.fillStyle = '#e8e4d6'; g.fillRect(8, 0, 4, H); g.fillRect(W - 12, 0, 4, H);
    g.fillStyle = '#e3b23a'; g.fillRect(122, 0, 4, H); g.fillRect(130, 0, 4, H);
    g.fillStyle = '#e8e4d6'; for (const x of [47, 86, 168, 207]) g.fillRect(x, 0, 3, 200);
    for (const x of [30, 70, 108, 148, 188, 226]) band(x, 9, 'rgba(18,18,20,0.16)');
  } else if (kind === SURF.ASPHALT) {
    g.fillStyle = '#5b5d62'; g.fillRect(0, 0, W, H);
    speck(9000, 'rgba(255,255,255,0.07)', 'rgba(0,0,0,0.1)', 1.6); speck(260, 'rgba(255,255,255,0.05)', 'rgba(0,0,0,0.07)', 7);
    for (const x of [70, 106, 150, 186]) band(x, 16, 'rgba(18,18,20,0.2)');                             // where the wheels run
    g.fillStyle = '#e4e1d5'; g.fillRect(13, 0, 8, H); g.fillRect(W - 21, 0, 8, H);
    g.fillStyle = '#e3b23a'; g.fillRect(124, 0, 8, 240);
    speck(1500, 'rgba(91,93,98,0.5)', 'rgba(60,62,66,0.4)', 2.2);                                        // wear on the paint
  } else {
    g.fillStyle = '#7d6347'; g.fillRect(0, 0, W, H);
    speck(9000, 'rgba(255,235,200,0.08)', 'rgba(40,25,10,0.1)', 3); speck(500, 'rgba(120,112,100,0.5)', 'rgba(60,44,28,0.3)', 5);
    for (const x of [74, 182]) band(x, 26, 'rgba(48,32,18,0.36)');                                        // ruts
    band(128, 22, 'rgba(120,128,70,0.2)');                                                              // a little growth down the middle
  }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

export function buildRoads(world, scene) {
  for (const road of world.roads) {
    const a0 = road.from, a1 = road.to, cnt = a1 - a0 + 1 + (road.closed ? 1 : 0);
    const pos = [], uv = [], nor = [], idx = [];
    for (let k = 0; k < cnt; k++) {
      const i = road.closed ? (a0 + k) % road.n : a0 + k;
      const p = road.closed ? (i - 1 + road.n) % road.n : Math.max(a0, i - 1), q = road.closed ? (i + 1) % road.n : Math.min(a1, i + 1);
      let tx = road.x[q] - road.x[p], tz = road.z[q] - road.z[p]; const l = Math.hypot(tx, tz); tx /= l; tz /= l;
      const lx = tz, lz = -tx, y = road.h[i] + 0.03 + (road.fig8 && k > cnt / 2 ? 0.04 : 0),   // (the figure 8's second lobe a hair higher where it crosses the first)
        vv = k * road.ds / 12, hw = road.hw, tilt = road.bank ? road.bank[i] * hw : 0;
      // skirtL, edgeL, edgeR, skirtR (a banked road: the left edge higher by bank x hw, the right lower)
      // (the banked dirt tracks, build 42: the skirts are their dirt berms, out to the prairie either side)
      const so = road.rampW ? hw + road.rampW[i] : hw + 1.2, sl = road.rampW ? road.ground + 0.02 : y + tilt - 0.9, sr = road.rampW ? road.ground + 0.02 : y - tilt - 0.9;
      pos.push(road.x[i] + lx * so, sl, road.z[i] + lz * so, road.x[i] + lx * hw, y + tilt, road.z[i] + lz * hw,
        road.x[i] - lx * hw, y - tilt, road.z[i] - lz * hw, road.x[i] - lx * so, sr, road.z[i] - lz * so);
      uv.push(0.02, vv, 0, vv, 1, vv, 0.98, vv); nor.push(0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0);
      if (k < cnt - 1) { const b = k * 4; for (let s = 0; s < 3; s++) idx.push(b + s, b + s + 1, b + s + 4, b + s + 1, b + s + 5, b + s + 4); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setIndex(idx);
    const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: roadTexture(road.tex || road.surf), side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: road.surf === SURF.ASPHALT ? -2 : -1, polygonOffsetUnits: -2 }));
    m.receiveShadow = true; m.frustumCulled = false; scene.add(m); road.mesh = m;
  }
}

// The mud bog (build 42): a wet, rutted skin over the figure 8 while its mud race is on, its heights taken from
// world.sample (which has the ruts while road.mud is set), shiny so it reads as wet. Made the first time it is needed.
export function buildMud(world, road) {
  const N = 13, pos = [], uv = [], idx = [], cnt = road.n + 1;
  for (let k = 0; k < cnt; k++) {
    const i = k % road.n, p = (i - 1 + road.n) % road.n, q = (i + 1) % road.n;
    let tx = road.x[q] - road.x[p], tz = road.z[q] - road.z[p]; const l = Math.hypot(tx, tz); tx /= l; tz /= l;
    for (let j = 0; j < N; j++) {
      const lat = -road.hw + 2 * road.hw * j / (N - 1), x = road.x[i] + tz * lat, z = road.z[i] - tx * lat;
      pos.push(x, world.sample(x, z) + 0.05, z); uv.push(j / (N - 1), k * road.ds / 12);
    }
    if (k < cnt - 1) { const b = k * N; for (let j = 0; j < N - 1; j++) idx.push(b + j, b + j + 1, b + j + N, b + j + 1, b + j + N + 1, b + j + N); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshPhongMaterial({ map: roadTexture(road.surf), color: 0xc09e86, specular: 0x4a443a, shininess: 55, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }));
  m.receiveShadow = true; m.frustumCulled = false;
  return m;
}

// A shape made of fans: tiers of a fir, a boulder, a bush. Each vertex carries a shade (and an optional tint) that
// the instance colour multiplies, so one mesh gives lit tips, dark undersides and trees of different greens.
function shaded() {
  const pos = [], col = [], idx = [];
  const v = (x, y, z, k, t = [1, 1, 1]) => { pos.push(x, y, z); col.push(k * t[0], k * t[1], k * t[2]); return pos.length / 3 - 1; };
  return {
    v, tri: (a, b, c) => idx.push(a, b, c),
    done() { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx); g.computeVertexNormals(); return g; },
  };
}
const TAU = Math.PI * 2;

export function buildTrees(world, scene, shadows) {
  if (!world.trees.length) return [];
  if (world.regionDef && world.regionDef.trees === 'cactus') return buildCacti(world, scene, shadows);
  // a fir: three ragged tiers that droop at the tips, darker where the tier above shades them, a closed underside
  const f = shaded(), rnd = rng(31), TIP = [1.1, 1.12, 0.86];
  const tier = (y0, y1, r, seg, base, top, cap) => {
    const apex = f.v(0, y1, 0, top, top > 1 ? TIP : undefined), ring = [], ph = rnd();
    for (let i = 0; i < seg; i++) { const a = (i + ph) / seg * TAU, rr = r * (i % 2 ? 0.8 : 1.08) * (0.94 + rnd() * 0.12); ring.push(f.v(Math.sin(a) * rr, y0 - (i % 2 ? 0 : 0.28) * r * 0.5, Math.cos(a) * rr, base * (i % 2 ? 0.86 : 1.05))); }
    for (let i = 0; i < seg; i++) f.tri(apex, ring[i], ring[(i + 1) % seg]);
    if (cap) { const c = f.v(0, y0 + 0.35, 0, 0.3), under = ring.map((k, i) => { const a = (i + ph) / seg * TAU, rr = r * (i % 2 ? 0.8 : 1.08) * 0.97; return f.v(Math.sin(a) * rr, y0 - (i % 2 ? 0 : 0.28) * r * 0.5 + 0.02, Math.cos(a) * rr, 0.42); }); for (let i = 0; i < seg; i++) f.tri(c, under[(i + 1) % seg], under[i]); }
  };
  tier(1.75, 6.1, 2.4, 9, 0.98, 0.5, true); tier(4.0, 7.9, 1.8, 8, 0.98, 0.56, false); tier(6.05, 9.5, 1.15, 7, 0.95, 1.12, false);
  // the trunk is part of the same mesh, in its own brown. The shader keeps each tree's green off it: trunk points are
  // the ones low down and close to the middle.
  { const BARK = [0.085, 0.048, 0.027], low = [], high = []; for (let i = 0; i < 5; i++) { const a = i / 5 * TAU; low.push(f.v(Math.sin(a) * 0.34, -0.2, Math.cos(a) * 0.34, 1, BARK)); high.push(f.v(Math.sin(a) * 0.2, 2.4, Math.cos(a) * 0.2, 0.65, BARK)); }
    for (let i = 0; i < 5; i++) { const j = (i + 1) % 5; f.tri(low[i], low[j], high[i]); f.tri(high[i], low[j], high[j]); } }
  const leafG = f.done(), leafM = new THREE.MeshLambertMaterial({ vertexColors: true });
  leafM.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <color_vertex>', `vColor = vec4(1.0); vColor.rgb *= color;
#ifdef USE_INSTANCING_COLOR
  vColor.rgb *= mix(vec3(1.0), instanceColor.rgb, max(step(2.5, position.y), step(0.16, dot(position.xz, position.xz))));
#endif`);
  };
  // one instanced mesh per map region, so trees off screen (and outside the shadow area) are skipped
  const R = Math.round(8 * HALF / 1536), cells = new Map(), meshes = [];
  for (const t of world.trees) { const k = Math.min(R - 1, ((t.x + HALF) / (2 * HALF) * R) | 0) * R + Math.min(R - 1, ((t.z + HALF) / (2 * HALF) * R) | 0); if (!cells.has(k)) cells.set(k, []); cells.get(k).push(t); }
  const d = new THREE.Object3D(), col = new THREE.Color();
  for (const list of cells.values()) {
    const leaves = new THREE.InstancedMesh(leafG, leafM, list.length);
    list.forEach((t, i) => {
      const u = (t.r * 7.31) % 1, w = (t.r * 3.77) % 1;       // two more steady numbers from the tree's own
      d.position.set(t.x, t.y - 0.25, t.z); d.rotation.set(0, t.r, 0); d.scale.set(t.s * (0.88 + w * 0.3), t.s * (0.85 + u * 0.5), t.s * (0.88 + w * 0.3)); d.updateMatrix();
      leaves.setMatrixAt(i, d.matrix);
      col.setHSL(0.27 + u * 0.12, 0.44 + w * 0.12, 0.2 + ((t.s * 5.3) % 1) * 0.1); leaves.setColorAt(i, col);
    });
    leaves.castShadow = shadows; leaves.computeBoundingSphere(); leaves.userData.full = list.length;
    scene.add(leaves); meshes.push(leaves);
  }
  return meshes;
}

// Desert: tall ribbed cacti with one to three arms, in a few fixed shapes, tinted per plant.
function buildCacti(world, scene, shadows) {
  const rnd = rng(77), shapes = [];
  const prism = (f, ax, ay, az, bx, by, bz, r, seg, cap) => {          // a ribbed column from a to b, rounded at b when cap
    const dx = bx - ax, dy = by - ay, dz = bz - az, l = Math.hypot(dx, dy, dz), ux = dx / l, uy = dy / l, uz = dz / l;
    let px = Math.abs(uy) < 0.9 ? 0 : 1, py = Math.abs(uy) < 0.9 ? 1 : 0, pz = 0;
    let qx = uy * pz - uz * py, qy = uz * px - ux * pz, qz = ux * py - uy * px; const ql = Math.hypot(qx, qy, qz); qx /= ql; qy /= ql; qz /= ql;
    px = qy * uz - qz * uy; py = qz * ux - qx * uz; pz = qx * uy - qy * ux;
    const ring = (cx, cy, cz, rr, k) => { const out = []; for (let i = 0; i < seg; i++) { const a = i / seg * TAU, w = rr * (i % 2 ? 0.86 : 1); out.push(f.v(cx + (Math.cos(a) * px + Math.sin(a) * qx) * w, cy + (Math.cos(a) * py + Math.sin(a) * qy) * w, cz + (Math.cos(a) * pz + Math.sin(a) * qz) * w, k * (i % 2 ? 0.82 : 1))); } return out; };
    const A = ring(ax, ay, az, r, 0.85), B = ring(bx, by, bz, r, 1);
    for (let i = 0; i < seg; i++) { const j = (i + 1) % seg; f.tri(A[i], B[i], A[j]); f.tri(A[j], B[i], B[j]); }
    if (cap) { const C = ring(bx + ux * r * 0.55, by + uy * r * 0.55, bz + uz * r * 0.55, r * 0.7, 1.05), top = f.v(bx + ux * r, by + uy * r, bz + uz * r, 1.1);
      for (let i = 0; i < seg; i++) { const j = (i + 1) % seg; f.tri(B[i], C[i], B[j]); f.tri(B[j], C[i], C[j]); f.tri(C[i], top, C[j]); } }
  };
  for (let k = 0; k < 4; k++) {
    const f = shaded(), H = 4.6 + rnd() * 2.4, R = 0.36 + rnd() * 0.08, arms = k === 3 ? 0 : 1 + (k % 3);
    prism(f, 0, -0.3, 0, 0, H, 0, R, 12, true);
    for (let a = 0; a < arms; a++) {
      const ang = (a / Math.max(1, arms)) * TAU + rnd() * 0.8, cx = Math.sin(ang), cz = Math.cos(ang), y0 = 1.6 + rnd() * 1.6, out = 0.85 + rnd() * 0.35, up = 1.3 + rnd() * 1.6, r = R * 0.72;
      prism(f, cx * R * 0.5, y0, cz * R * 0.5, cx * out, y0 + 0.25, cz * out, r, 10, false);
      prism(f, cx * out, y0 + 0.1, cz * out, cx * out, y0 + up, cz * out, r, 10, true);
    }
    shapes.push(f.done());
  }
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true }), d = new THREE.Object3D(), col = new THREE.Color(), meshes = [];
  const R = Math.round(8 * HALF / 1536), cells = new Map();
  for (const t of world.trees) { const k = (Math.min(R - 1, ((t.x + HALF) / (2 * HALF) * R) | 0) * R + Math.min(R - 1, ((t.z + HALF) / (2 * HALF) * R) | 0)) * 4 + (((t.r * 5.17) % 1) * 4 | 0); if (!cells.has(k)) cells.set(k, []); cells.get(k).push(t); }
  for (const [k, list] of cells) {
    const m = new THREE.InstancedMesh(shapes[k % 4], mat, list.length);
    list.forEach((t, i) => {
      const u = (t.r * 7.31) % 1, w = (t.r * 3.77) % 1, sc = 0.7 + t.s * 0.35;
      d.position.set(t.x, t.y - 0.2, t.z); d.rotation.set(0, t.r, 0); d.scale.set(sc, sc * (0.8 + u * 0.4), sc); d.updateMatrix(); m.setMatrixAt(i, d.matrix);
      col.setHSL(0.24 + u * 0.06, 0.32 + w * 0.12, 0.26 + w * 0.07); m.setColorAt(i, col);
    });
    m.castShadow = shadows; m.computeBoundingSphere(); m.userData.full = list.length; scene.add(m); meshes.push(m);
  }
  return meshes;
}

// Small things that break up the open ground and mark the roads: bushes, stones, and marker posts along the verges.
// None of them stop a car. Bushes and stones are grouped by map block and only drawn near the camera (see `near`).
export function buildProps(world, scene, amount = 1) {
  const { heights, normals, surf, rockT, snowT, roadDist, noise } = world, rnd = rng(world.seed * 53 + 9), q = {}, dry = world.regionDef && (world.regionDef.ground === 'desert' || world.regionDef.ground === 'valley');
  // a bush: two lumps, dark underneath
  const bush = (() => {
    const f = shaded(), lump = (cx, cy, cz, r, h) => {
      const top = f.v(cx, cy + h, cz, 1.12), n = 7, ph = rnd(), rings = [[0.62, 0.86, 1.05], [1, 0.48, 0.9], [0.8, -0.1, 0.5]].map(([rk, hk, shade], lv) => {
        const ring = []; for (let i = 0; i < n; i++) { const a = (i + ph + lv * 0.5) / n * TAU, k = rk * (0.9 + rnd() * 0.2); ring.push(f.v(cx + Math.sin(a) * r * k, cy + h * hk, cz + Math.cos(a) * r * k, shade)); } return ring; });
      for (let i = 0; i < n; i++) { const j = (i + 1) % n; f.tri(top, rings[0][i], rings[0][j]); for (let lv = 0; lv < 2; lv++) { const A = rings[lv], B = rings[lv + 1]; f.tri(A[i], B[i], A[j]); f.tri(A[j], B[i], B[j]); } }
    };
    lump(0, 0, 0, 0.8, 0.95); lump(0.62, 0, 0.3, 0.55, 0.62);
    return f.done();
  })();
  // a stone: a squashed, knocked-about ball
  const stone = (() => {
    const g = new THREE.IcosahedronGeometry(0.5, 0), p = g.attributes.position, seen = new Map();
    for (let i = 0; i < p.count; i++) { const key = [p.getX(i), p.getY(i), p.getZ(i)].map((n) => n.toFixed(3)).join(); if (!seen.has(key)) seen.set(key, 0.8 + rnd() * 0.45); const k = seen.get(key); p.setXYZ(i, p.getX(i) * k, Math.max(-0.12, p.getY(i) * k * 0.62), p.getZ(i) * k); }
    g.computeVertexNormals(); return g;
  })();
  const bushM = new THREE.MeshLambertMaterial({ vertexColors: true }), stoneM = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
  const R = 12, cell = SIZE_ / R, bins = new Map(), bin = (kind, x, z) => { const k = kind + ':' + Math.min(R - 1, ((x + HALF) / cell) | 0) + ':' + Math.min(R - 1, ((z + HALF) / cell) | 0); let l = bins.get(k); if (!l) bins.set(k, l = []); return l; };
  const at = (x, z) => { const i = Math.round((x + HALF) / CELL), j = Math.round((z + HALF) / CELL); return j * V + i; };
  const span = 2 * HALF - 60, fill = (HALF / 1536) ** 2, nBush = Math.round((dry ? 30000 : 46000) * amount * fill), nStone = Math.round((dry ? 34000 : 26000) * amount * fill);   // fill: the same density on a bigger map
  for (let n = 0; n < nBush; n++) {
    const x = (rnd() - 0.5) * span, z = (rnd() - 0.5) * span, v = at(x, z), keep = rnd(), size = rnd(), turn = rnd(), hue = rnd();
    if (surf[v] !== 2 || roadDist[v] < 8.5 || normals[v * 3 + 1] < 0.8 || snowT[v] > 0.05 || world.inTown(x, z) || (world.keepClear && world.keepClear[v]) || (world.saltAt && world.saltAt(x, z) > 0.2)) continue;
    if (noise(x / 90 + 7, z / 90 - 3) + noise(x / 23, z / 23 + 11) * 0.5 < 0.18 + keep * 0.35) continue;      // grows in patches
    bin('b', x, z).push({ x, z, y: world.sample(x, z, q), s: 0.55 + size * 0.95, r: turn * TAU, hue, nx: q.nx, nz: q.nz });
  }
  for (let n = 0; n < nStone; n++) {
    const x = (rnd() - 0.5) * span, z = (rnd() - 0.5) * span, v = at(x, z), keep = rnd(), size = rnd(), turn = rnd(), hue = rnd();
    if (roadDist[v] < 6.5 || (world.keepClear && world.keepClear[v]) || snowT[v] > 0.6 || (world.sea != null && heights[v] < world.waterAt(x, z) + 0.5) || world.inTown(x, z)) continue;
    if (keep > 0.1 + rockT[v] * 0.9 + (roadDist[v] < 16 ? 0.25 : 0) + Math.max(0, noise(x / 60 - 9, z / 60 + 4)) * 0.5) continue;   // mostly on rocky ground and verges
    bin('s', x, z).push({ x, z, y: world.sample(x, z, q), s: 0.3 + size * size * 1.1, r: turn * TAU, hue, nx: q.nx, nz: q.nz });
  }
  const d = new THREE.Object3D(), col = new THREE.Color(), near = [];
  for (const [key, list] of bins) {
    const isBush = key[0] === 'b', m = new THREE.InstancedMesh(isBush ? bush : stone, isBush ? bushM : stoneM, list.length);
    list.forEach((t, i) => {
      d.position.set(t.x, t.y - (isBush ? 0.05 : 0.04 * t.s), t.z); d.rotation.set(t.nz * 0.8, t.r, -t.nx * 0.8, 'XZY'); d.scale.set(t.s, t.s * (isBush ? 0.8 + t.hue * 0.5 : 1), t.s); d.updateMatrix(); m.setMatrixAt(i, d.matrix);
      if (dry) { if (isBush) col.setHSL(0.14 + t.hue * 0.08, 0.2 + t.hue * 0.1, 0.36 + ((t.s * 3.1) % 1) * 0.1); else col.setHSL(0.03 + t.hue * 0.04, 0.3 + t.hue * 0.15, 0.36 + ((t.s * 7.7) % 1) * 0.16); }
      else if (isBush) col.setHSL(0.2 + t.hue * 0.1, 0.5, 0.27 + ((t.s * 3.1) % 1) * 0.09); else col.setHSL(0.08 + t.hue * 0.04, 0.06 + t.hue * 0.06, 0.34 + ((t.s * 7.7) % 1) * 0.2);
      m.setColorAt(i, col);
    });
    m.computeBoundingSphere(); m.receiveShadow = true; scene.add(m); near.push(m);
  }
  // marker posts down both verges of the paved road, stakes along the trail
  const b = parts(), white = lam(0xe9e6da), band = lam(0x16181b), red = new THREE.MeshBasicMaterial({ color: 0xd8402a }), stake = lam(0x6d5038);
  // (build 43) a post that would stand on another road, or on this one where it loops back past itself, is left out:
  // at junctions the verge posts of one road used to stand in the mouth of the other
  const G = 32, grid = new Map(), gk = (x, z) => Math.floor(x / G) + ':' + Math.floor(z / G);
  world.roads.forEach((road, r) => { for (let i = road.from; i <= road.to; i++) { const k = gk(road.x[i], road.z[i]); let l = grid.get(k); if (!l) grid.set(k, l = []); l.push(r, i); } });
  const onRoad = (x, z, own, at) => {
    const cx = Math.floor(x / G), cz = Math.floor(z / G);
    for (let a = -1; a <= 1; a++) for (let c = -1; c <= 1; c++) {
      const l = grid.get((cx + a) + ':' + (cz + c)); if (!l) continue;
      for (let n = 0; n < l.length; n += 2) {
        const r = l[n], i = l[n + 1], road = world.roads[r];
        if (r === own) { const di = Math.abs(i - at); if (Math.min(di, road.closed ? road.n - di : di) * road.ds < 60) continue; }
        const j = i < road.to ? i + 1 : road.closed ? (i + 1) % road.n : i - 1, ex = road.x[j] - road.x[i], ez = road.z[j] - road.z[i], L2 = ex * ex + ez * ez || 1;
        const t = Math.max(0, Math.min(1, ((x - road.x[i]) * ex + (z - road.z[i]) * ez) / L2)), dx = x - road.x[i] - ex * t, dz = z - road.z[i] - ez * t;
        if (dx * dx + dz * dz < (road.hw + 2.5) ** 2) return true;
      }
    }
    return false;
  };
  world.roads.forEach((road, r) => {
    const paved = road.surf === SURF.ASPHALT, every = Math.round((paved ? 36 : 60) / road.ds);
    for (let i = road.from + (every >> 1); i <= road.to - 2; i += every) {
      const j = Math.min(road.to, i + 1), tx = road.x[j] - road.x[i], tz = road.z[j] - road.z[i], l = Math.hypot(tx, tz) || 1, lx = tz / l, lz = -tx / l, yaw = Math.atan2(tx, tz);
      for (const side of paved ? [1, -1] : [(i / every) & 1 ? 1 : -1]) {
        const off = road.hw + (paved ? 1.5 : 1.1), x = road.x[i] + lx * side * off, z = road.z[i] + lz * side * off;
        if (onRoad(x, z, r, i) || (world.shoulderAt && world.shoulderAt(r, road, i, x, z) > 0.5)) continue;
        b.origin(x, world.sample(x, z), z, yaw);
        if (paved) { b.box(0.12, 1.05, 0.05, white, 0, 0.5, 0); b.box(0.125, 0.2, 0.055, band, 0, 0.82, 0); b.box(0.07, 0.11, 0.06, red, 0, 0.82, 0); }
        else b.box(0.1, 0.8, 0.1, stake, 0, 0.36, 0, [0.6, 0.6]);
      }
    }
  });
  b.origin(0, 0, 0, 0); b.into(scene, false, false);
  return near;
}

// The sky: a gradient, the sun with its glow, and slow clouds. A plain copy of it (ground below the horizon, no
// drift) is baked once into the reflection map that car paint, glass and chrome pick up.
const SKY_VERT = 'varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
const mixHex = (a, b, t) => { const f = (s) => Math.round(((a >> s) & 255) * (1 - t) + ((b >> s) & 255) * t); return (f(16) << 16) | (f(8) << 8) | f(0); };
const SKY_FRAG = `
precision highp float;
varying vec3 d;
uniform vec3 top; uniform vec3 mid; uniform vec3 hor; uniform vec3 sun; uniform vec3 ground;
uniform float time; uniform float clouds; uniform float env;
uniform vec3 disc0; uniform vec3 cLit; uniform vec3 cShade; uniform float stars; uniform float cover;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y); }
float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * noise(p); p = p * 2.03 + vec2(17.0, 9.0); a *= 0.5; } return s; }
void main() {
  vec3 n = normalize(d);
  float h = max(n.y, 0.0);
  vec3 c = mix(hor, mid, smoothstep(0.0, 0.24, h)); c = mix(c, top, smoothstep(0.16, 0.85, h));
  float s = max(dot(n, sun), 0.0);
  c += disc0 * vec3(1.0, 0.88, 0.7) * (pow(s, 6.0) * 0.16 + pow(s, 48.0) * 0.3);
  float disc = smoothstep(0.99945, 0.9998, s);
  if (stars > 0.0 && n.y > 0.0) {   // stars: a fixed scatter of points, fading toward the horizon
    vec2 g = n.xz / (n.y + 0.35) * 160.0; vec2 cell = floor(g); float r = hash(cell);
    float st = step(0.985, r) * smoothstep(0.42, 0.0, length(fract(g) - 0.5 - (vec2(hash(cell + 3.1), hash(cell + 7.7)) - 0.5) * 0.5));
    c += vec3(0.85, 0.9, 1.0) * st * stars * smoothstep(0.03, 0.3, n.y) * (0.5 + 0.5 * fract(r * 91.7));
  }
  if (clouds > 0.0 && n.y > 0.012) {
    vec2 uv = n.xz / (n.y + 0.14) * 1.25 + vec2(time * 0.005, time * 0.0017);
    float dns = fbm(uv);
    float cov = smoothstep(0.47 - 0.42 * cover, 0.74 - 0.3 * cover, dns) * smoothstep(0.012, 0.17, n.y) * clouds;
    float lit = clamp((dns - fbm(uv + sun.xz * 0.14)) * 3.2 + 0.62, 0.0, 1.0);
    c = mix(c, mix(cShade, cLit, lit), cov * 0.93);
    disc *= 1.0 - cov;
  }
  c += disc0 * disc * 4.0;
  if (env > 0.5) c = mix(ground, c, smoothstep(-0.05, 0.03, n.y));
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
export const SKY = { top: 0x2a6fd6, mid: 0x7db4ee, hor: 0xd7e6f2, fog: 0xcfdfec, ground: 0x4f5a3a, envTop: 0x6a9be0, envMid: 0xa3caf0, light: [0xcfe2ff, 0x5a5340], dust: [0xbfbfbf, 0xb89468, 0x9a9a72, 0xa39a8e, 0xffffff] };
export const SKIES = { mountain: SKY,
  coast: { top: 0x2a72d8, mid: 0x80b8ee, hor: 0xdbe9f3, fog: 0xd3e3ee, ground: 0x4f5a3a, envTop: 0x6a9be0, envMid: 0xa3caf0, light: [0xd2e6ff, 0x55603f], dust: [0xbfbfbf, 0xcdb88e, 0x9a9a72, 0xa39a8e, 0xffffff] },
  speedway: { top: 0x2a6fd6, mid: 0x8cbdea, hor: 0xeee3cf, fog: 0xe8dcc6, ground: 0x9a8466, envTop: 0x72a2e0, envMid: 0xbccfe4, light: [0xdde6f6, 0x86705a], dust: [0xc8bcaa, 0xc6a272, 0xd8bb8c, 0xb48c6c, 0xffffff] },
  desert: { top: 0x2e6fcf, mid: 0x86b8e6, hor: 0xeadcc6, fog: 0xe3d2b8, ground: 0x8a6446, envTop: 0x6f9fde, envMid: 0xb4cbe2, light: [0xd8e4f6, 0x7d5a40], dust: [0xc4b8a8, 0xc29a6a, 0xd2b07e, 0xb07a5a, 0xffffff] } };
// The sea: one wide sheet of water at the region's sea level, out past the horizon.
export function buildSea(world, scene) {
  if (world.sea == null) return null;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(16000, 16000).rotateX(-Math.PI / 2), new THREE.MeshPhongMaterial({ color: 0x1d6a86, specular: 0x8fb4c8, shininess: 70, transparent: true, opacity: 0.88, depthWrite: false }));
  m.position.y = world.sea; m.renderOrder = 1; scene.add(m);
  return m;
}
// Rivers: a ribbon of water along each river where it runs above the sea (lower down the sea sheet fills the channel),
// with faint streaks drifting downstream.
export function buildRivers(world, scene) {
  if (!world.rivers || !world.rivers.length) return null;
  const c = document.createElement('canvas'); c.width = 64; c.height = 256;
  const g = c.getContext('2d'), rnd = rng(911);
  g.fillStyle = '#2b7c8e'; g.fillRect(0, 0, 64, 256);
  for (let i = 0; i < 70; i++) { g.fillStyle = `rgba(220,240,245,${0.05 + rnd() * 0.12})`; g.fillRect(rnd() * 64, rnd() * 256, 1 + rnd() * 2, 10 + rnd() * 40); }
  const tex = new THREE.CanvasTexture(c); tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshPhongMaterial({ map: tex, specular: 0x8fb4c8, shininess: 70, transparent: true, opacity: 0.9, depthWrite: false });
  const group = new THREE.Group();
  for (const rv of world.rivers) {
    let a = 0; while (a < rv.n - 2 && rv.wl[a + 1] <= world.sea + 0.02) a++;
    const pos = [], uv = [], idx = [];
    for (let i = a, k = 0; i < rv.n; i++, k++) {
      const p = Math.max(0, i - 1), q = Math.min(rv.n - 1, i + 1); let tx = rv.x[q] - rv.x[p], tz = rv.z[q] - rv.z[p]; const l = Math.hypot(tx, tz); tx /= l; tz /= l;
      const w = rv.hw[i] + 6, y = Math.max(rv.wl[i], world.sea + 0.03), v = i * rv.ds / 18;
      pos.push(rv.x[i] + tz * w, y, rv.z[i] - tx * w, rv.x[i] - tz * w, y, rv.z[i] + tx * w); uv.push(0, v, (2 * w) / 18, v);
      if (i < rv.n - 1) { const b = k * 2; idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2); }
    }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx); geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, mat); m.renderOrder = 1; m.material.side = THREE.DoubleSide; group.add(m);
  }
  let last = performance.now();
  group.children[0].onBeforeRender = () => { const t = performance.now(); tex.offset.y += (t - last) / 1000 * 0.12; last = t; };   // drift towards the sea
  scene.add(group);
  return group;
}

// Bridges: a concrete deck under the road, a low wall along each edge and piers down to the valley floor.
export function buildBridges(world, scene) {
  if (!world.bridges || !world.bridges.length) return null;
  const group = new THREE.Group(), concrete = new THREE.MeshLambertMaterial({ color: 0xa8a49a, side: THREE.DoubleSide }), wallMat = new THREE.MeshLambertMaterial({ color: 0xc9c5ba, side: THREE.DoubleSide });
  const piers = [];
  for (const b of world.bridges) {
    const road = world.roads[b.road], hw = road.hw, deck = [], dIdx = [], wall = [], wIdx = [];
    for (let i = b.i0, k = 0; i <= b.i1; i++, k++) {
      const f = world.frame(road, i), y = f.h + 0.03, bk = road.bank ? road.bank[i] : 0, L = (d, h) => [f.x + f.lx * d, y + h + Math.max(-hw, Math.min(hw, d)) * bk, f.z + f.lz * d];
      // deck body: left side, bottom, right side
      deck.push(...L(hw + 1.25, -0.85), ...L(hw + 1.25, -1.7), ...L(-hw - 1.25, -1.7), ...L(-hw - 1.25, -0.85));
      // walls: outer face, top, inner face, for each side
      // (where another road joins, that side's wall drops into the deck)
      [1, -1].forEach((sg, side) => { const top = b.open && b.open[side][k] ? -0.95 : 0.85; wall.push(...L(sg * (hw + 1.25), -0.9), ...L(sg * (hw + 1.25), top), ...L(sg * (hw + 0.85), top), ...L(sg * (hw + 0.85), Math.min(top, -0.1))); });
      if (i < b.i1) {
        const d0 = k * 4; for (let s = 0; s < 3; s++) dIdx.push(d0 + s, d0 + s + 1, d0 + s + 4, d0 + s + 1, d0 + s + 5, d0 + s + 4);
        const w0 = k * 8; for (const o of [0, 4]) for (let s = 0; s < 3; s++) wIdx.push(w0 + o + s, w0 + o + s + 1, w0 + o + s + 8, w0 + o + s + 1, w0 + o + s + 9, w0 + o + s + 8);
      }
    }
    for (const [arr, ix, mat] of b.tunnel ? [[deck, dIdx, concrete]] : [[deck, dIdx, concrete], [wall, wIdx, wallMat]]) {
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3)); geo.setIndex(ix); geo.computeVertexNormals();
      const m = new THREE.Mesh(geo, mat); m.castShadow = true; m.receiveShadow = true; group.add(m);
    }
  }
  piers.push(...(world.piers || []));   // a pier every 26 m where the ground is well below (solid: see terrain.js)
  if (piers.length) {
    const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), inst = new THREE.InstancedMesh(box, concrete, piers.length), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    piers.forEach((p, k) => { q.setFromAxisAngle(up, p.yaw); m4.compose(new THREE.Vector3(p.x, p.bottom, p.z), q, new THREE.Vector3(p.w, p.top - p.bottom, 1.8)); inst.setMatrixAt(k, m4); });
    inst.castShadow = true; inst.receiveShadow = true; group.add(inst);
  }
  scene.add(group);
  return group;
}
// Towns: each building on a stone plinth that meets the slope, walls and roof in the region's style, windows that
// light up after dark, plus street lamps and a sign at each end. Returns glow(night 0..1) for the windows.
const TOWN_STYLE = {
  mountain: { walls: [0x8a6a4a, 0xa88a62, 0xcbbca4, 0x76583c, 0xb9a88a], roofs: [0x3b3f45, 0x5a2e24, 0x34402f], pitch: 0.75, plinth: 0x77736b },
  desert: { walls: [0xc9a27a, 0xd8b48c, 0xb88a62, 0xe2cba6, 0xc79070], roofs: [0x9a7556, 0xb08a64, 0x7d5f48], pitch: 0, plinth: 0x9a7a5c },
  coast: { walls: [0xefebe2, 0xd9e4ea, 0xf0d9c4, 0xcfe0d2, 0xece2b8], roofs: [0x9b3a2a, 0x2f4f6f, 0x5a5f66], pitch: 0.5, plinth: 0x8c8a84 },
  valley: { walls: [0xd9c7a4, 0xe8e2d4, 0xc98f62, 0xb5a78f, 0xe2d2b0], roofs: [0x6b6f74, 0x9a5236, 0x7b6a58], pitch: 0.18, plinth: 0x9a8a72 },
  plains: { walls: [0xa8553a, 0xe8e2d4, 0xc9a77c, 0x8f4a34, 0xd8cfb8], roofs: [0x6b6f74, 0x8a4a32, 0x4b5560], pitch: 0.35, plinth: 0x8e8577 },
};
function gable(w, d, rh, over = 0.35, hip = false) {   // a roof: ridge along x, eaves overhanging by `over`; hip: sloped ends too
  const x = w / 2 + over, z = d / 2 + over, p = [], rx = hip ? Math.max(0, x - z) : x;
  const tri = (a, b, c) => p.push(...a, ...b, ...c), quad = (a, b, c, e) => { tri(a, b, c); tri(a, c, e); };
  const A = [-x, 0, z], B = [x, 0, z], C = [rx, rh, 0], D = [-rx, rh, 0], E = [-x, 0, -z], F = [x, 0, -z];
  quad(A, B, C, D); quad(F, E, D, C); tri(E, A, D); tri(B, F, C); quad(E, F, B, A);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.computeVertexNormals(); return g;
}
export function buildTowns(world, scene) {
  if (!world.towns || !world.towns.length) return null;
  const st = TOWN_STYLE[world.regionDef.ground] || TOWN_STYLE.mountain, b = parts(), mats = new Map();
  const M = (hex) => { let m = mats.get(hex); if (!m) mats.set(hex, m = lam(hex)); return m; };
  const win = new THREE.MeshLambertMaterial({ color: 0x26313b, emissive: 0xffc870, emissiveIntensity: 0 }), door = M(0x4a3426), glass = win;
  const awnings = [0xb3261e, 0x2f6fb5, 0x2f7a4a, 0xd9a02a], pole = M(0x4a5057), lampM = new THREE.MeshBasicMaterial({ color: 0xfff3c4 });
  for (const t of world.towns) {
    for (const o of t.buildings) {
      const wall = M(st.walls[Math.floor(o.wall * st.walls.length)]), roof = M(st.roofs[Math.floor(o.roof * st.roofs.length)]), y0 = o.hi;
      b.origin(o.x, 0, o.z, o.yaw);
      b.box(o.w + 0.3, y0 - o.lo + 0.8, o.d + 0.3, M(st.plinth), 0, (y0 + o.lo - 0.8) / 2 + 0.05, 0);
      b.box(o.w, o.h, o.d, wall, 0, y0 + o.h / 2, 0);
      // every building shows a roof from the street (build 43: flat tops read as roofless): houses and sheds a gable,
      // shops a low gable behind a cornice, tall blocks a hipped roof above theirs; flat-roofed regions get a low pitch
      const pitch = Math.max(st.pitch, 0.32), rh = Math.min(o.d, 9) * 0.5;
      if (o.kind === 'shop') { b.box(o.w + 0.25, 0.4, o.d + 0.25, roof, 0, y0 + o.h + 0.15, 0); b.add(gable(o.w, o.d, rh * Math.min(pitch, 0.4), 0.2), roof, 0, y0 + o.h + 0.35, 0); }
      else if (o.kind === 'tall') b.add(gable(o.w + 0.4, o.d + 0.4, rh * Math.min(pitch, 0.6), 0.3, true), roof, 0, y0 + o.h + 0.7, 0);
      else b.add(gable(o.w, o.d, rh * pitch), roof, 0, y0 + o.h, 0);
      const front = o.d / 2 + 0.04, floors = Math.max(1, Math.round(o.h / 3)), cols = Math.max(1, Math.floor(o.w / 2.8));
      for (let f = 0; f < floors; f++) for (let c = 0; c < cols; c++) {
        const x = (c + 0.5) / cols * o.w - o.w / 2, yy = y0 + 1.6 + f * 2.9;
        if (f === 0 && o.kind === 'shop') continue;
        if (f === 0 && c === Math.floor(cols / 2) && o.kind !== 'shed') { b.box(1.1, 2.1, 0.1, door, x, y0 + 1.05, front); continue; }
        if (o.kind === 'shed' && f === 0) { if (c === 0) b.box(Math.min(3.4, o.w * 0.5), 2.6, 0.1, door, 0, y0 + 1.3, front); continue; }
        b.box(1.1, 1.25, 0.1, win, x, yy, front); b.box(1.1, 1.25, 0.1, win, x, yy, -front);
      }
      if (o.kind === 'shop') {
        b.box(o.w * 0.8, 2.2, 0.1, glass, 0, y0 + 1.4, front);
        b.box(o.w * 0.9, 0.12, 1.6, M(awnings[Math.floor(o.seed * awnings.length)]), 0, y0 + 2.9, front + 0.8, null, 0.18, 0, 0);
        b.box(o.w * 0.7, 0.7, 0.12, M(awnings[Math.floor(o.seed * 7) % awnings.length]), 0, y0 + o.h - 0.5, front + 0.02);
      }
      if (o.kind === 'tall') b.box(o.w + 0.4, 0.75, o.d + 0.4, roof, 0, y0 + o.h + 0.33, 0);
    }
    for (const l of t.lamps) {
      b.origin(l.x, l.y, l.z, l.yaw);
      b.cyl(0.1, 0.13, 6.2, 6, pole, 0, 3.1, 0); b.box(0.12, 0.12, 1.6, pole, 0, 6.1, 0.75); b.box(0.42, 0.14, 0.7, lampM, 0, 6.0, 1.45);
    }
    const tex = signTexture(512, 256, (g, w, h) => {
      g.fillStyle = '#2d5f3e'; g.fillRect(0, 0, w, h); g.strokeStyle = '#f3efe4'; g.lineWidth = 10; g.strokeRect(14, 14, w - 28, h - 28);
      g.fillStyle = '#f3efe4'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `600 44px ${FONT}`; g.fillText('WELCOME TO', w / 2, 78);
      let size = 92; g.font = `700 ${size}px ${FONT}`; const tw = g.measureText(t.name.toUpperCase()).width; if (tw > w - 70) { size *= (w - 70) / tw; g.font = `700 ${size}px ${FONT}`; }
      g.fillText(t.name.toUpperCase(), w / 2, 165);
    });
    const face = new THREE.MeshBasicMaterial({ map: tex }), back = M(0x2d5f3e);
    for (const sg of t.signs) {
      b.origin(sg.x, sg.y, sg.z, sg.yaw);
      for (const x of [-1.5, 1.5]) b.box(0.14, 2.6, 0.14, pole, x, 1.3, -0.05);
      b.box(3.7, 1.9, 0.1, back, 0, 2.4, -0.06); b.plane(3.6, 1.8, face, 0, 2.4, 0.01);
    }
  }
  const made = b.into(scene, true, true);
  return { meshes: made, glow: (night) => { win.emissiveIntensity = night > 0.25 ? Math.min(0.9, (night - 0.25) * 1.6) : 0; } };
}
export function buildSky(scene, renderer, sunDir, SKY = SKIES.mountain) {
  const uni = (env) => ({ top: { value: new THREE.Color(env ? SKY.envTop : SKY.top) }, mid: { value: new THREE.Color(env ? SKY.envMid : SKY.mid) }, hor: { value: new THREE.Color(SKY.hor) }, ground: { value: new THREE.Color(SKY.ground) },
    sun: { value: sunDir.clone() }, time: { value: 0 }, clouds: { value: 1 }, env: { value: env },
    disc0: { value: new THREE.Color().setRGB(1.0, 0.93, 0.78, THREE.LinearSRGBColorSpace) }, cLit: { value: new THREE.Color().setRGB(1.0, 0.985, 0.95, THREE.LinearSRGBColorSpace) },
    cShade: { value: new THREE.Color().setRGB(0.56, 0.63, 0.74, THREE.LinearSRGBColorSpace) }, stars: { value: 0 }, cover: { value: 0 } });
  const mat = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false, uniforms: uni(0), vertexShader: SKY_VERT, fragmentShader: SKY_FRAG });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(4500, 32, 16), mat); dome.frustumCulled = false; dome.renderOrder = -1; scene.add(dome);
  // The reflection map is handed to the car materials only. Set on the whole scene it would also light the ground
  // and trees a second time, in blue.
  const envMat = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false, toneMapped: false, uniforms: uni(1), vertexShader: SKY_VERT, fragmentShader: SKY_FRAG });
  const envScene = new THREE.Scene(), ball = new THREE.Mesh(new THREE.SphereGeometry(20, 32, 16), envMat); envScene.add(ball);
  const pm = new THREE.PMREMGenerator(renderer); let envRT = pm.fromScene(envScene, 0, 0.1, 100);
  // glass gets a plain mirror picture of the same sky: no sun glare smeared across a window, just the reflection
  const mirror = new THREE.WebGLCubeRenderTarget(128, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter }), cubeCam = new THREE.CubeCamera(0.1, 100, mirror);
  cubeCam.update(renderer, envScene);
  const sky = { dome, env: envRT.texture, mirror: mirror.texture, time: mat.uniforms.time };
  // a new look (time of day): set both skies' colours, then call bake() to redraw the reflections
  sky.set = (L) => {
    for (const m of [mat, envMat]) {
      const u = m.uniforms, e = u.env.value > 0.5;
      u.top.value.setHex(e ? (L.envTop ?? L.top) : L.top); u.mid.value.setHex(e ? (L.envMid ?? L.mid) : L.mid); u.hor.value.setHex(L.hor);
      u.sun.value.set(L.dir[0], L.dir[1], L.dir[2]); u.disc0.value.setHex(L.disc, THREE.LinearSRGBColorSpace); u.cLit.value.setHex(L.cl, THREE.LinearSRGBColorSpace); u.cShade.value.setHex(L.cs, THREE.LinearSRGBColorSpace);
      u.stars.value = e ? 0 : L.stars * (1 - (L.cover || 0)); u.cover.value = L.cover || 0; u.ground.value.setHex(mixHex(SKY.ground, 0x000000, L.night * 0.7));
    }
  };
  // redraw the car reflections; returns the new reflection map (the old one is thrown away)
  sky.bake = () => { const old = envRT; envRT = pm.fromScene(envScene, 0, 0.1, 100); cubeCam.update(renderer, envScene); sky.env = envRT.texture; return { old: old.texture, dispose: () => old.dispose() }; };
  return sky;
}

// Falling weather: rain streaks, snowflakes or blowing dust in a box that moves with the camera. One draw call; the
// points wrap round inside the box in the vertex shader, so nothing is updated on the CPU but a few numbers.
const FALL_VERT = `
uniform float time; uniform vec3 cam; uniform vec3 vel; uniform float size; uniform float box; uniform float wobble;
varying float vA;
void main() {
  vec3 p = position * box + vel * time * (0.75 + 0.5 * fract(position.x * 37.0));
  p.x += sin(time * 1.3 + position.z * 40.0) * wobble; p.z += cos(time * 1.1 + position.x * 40.0) * wobble;
  p = mod(p - cam + 0.5 * box, box) - 0.5 * box + cam;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float d = -mv.z; gl_PointSize = clamp(size * 300.0 / max(d, 0.5), 1.0, 64.0);
  vA = smoothstep(0.5 * box, 0.25 * box, d) * smoothstep(0.6, 2.0, d);
}`;
const FALL_FRAG = `
uniform vec3 color; uniform float opacity; uniform float kind;
varying float vA;
void main() {
  vec2 c = gl_PointCoord - 0.5; float a;
  if (kind < 0.5) a = (1.0 - smoothstep(0.012, 0.035, abs(c.x))) * (1.0 - smoothstep(0.3, 0.5, abs(c.y)));   // rain: a thin streak
  else if (kind < 1.5) a = 1.0 - smoothstep(0.22, 0.5, length(c));                                          // snow: a soft flake
  else a = (1.0 - smoothstep(0.0, 0.5, length(c))) * 0.6;                                                  // dust: a faint puff
  a *= opacity * vA; if (a < 0.01) discard;
  gl_FragColor = vec4(color, a);
}`;
export const FALL_KINDS = {
  rain: { kind: 0, vel: [1.5, -22, 0.8], size: 1.2, box: 40, wobble: 0, color: 0xd8e0ea, opacity: 0.42 },
  snow: { kind: 1, vel: [1.2, -2.2, 0.6], size: 0.3, box: 34, wobble: 0.7, color: 0xffffff, opacity: 0.95 },
  dust: { kind: 2, vel: [14, -0.4, 6], size: 2.2, box: 50, wobble: 1.5, color: 0xe0bd8c, opacity: 0.3 },
};
export function buildFall(scene, count) {
  const pos = new Float32Array(count * 3); for (let i = 0; i < pos.length; i++) pos[i] = Math.random();
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const u = { time: { value: 0 }, cam: { value: new THREE.Vector3() }, vel: { value: new THREE.Vector3() }, size: { value: 1 }, box: { value: 50 }, wobble: { value: 0 }, color: { value: new THREE.Color() }, opacity: { value: 0 }, kind: { value: 0 } };
  const pts = new THREE.Points(geo, new THREE.ShaderMaterial({ uniforms: u, vertexShader: FALL_VERT, fragmentShader: FALL_FRAG, transparent: true, depthWrite: false, fog: false }));
  pts.frustumCulled = false; pts.visible = false; pts.renderOrder = 3; scene.add(pts);
  let shown = null;
  return {
    // every frame: which kind (or null), how strong 0..1, the camera, the time, the scene light (to darken at night)
    update(kind, amt, cam, t, light) {
      const K = FALL_KINDS[kind]; pts.visible = !!K && amt > 0.01; if (!pts.visible) return;
      if (shown !== kind) { shown = kind; u.kind.value = K.kind; u.vel.value.set(...K.vel); u.size.value = K.size; u.box.value = K.box; u.wobble.value = K.wobble; }
      u.color.value.setHex(K.color).multiplyScalar(0.35 + 0.65 * light); u.opacity.value = K.opacity * amt; u.cam.value.copy(cam); u.time.value = t;
    },
    get count() { return count; },
  };
}

// Shack, crates and lamp at each smuggling site (all sites share four meshes).
export function buildSites(sites, scene) {
  const wood = lam(0x6d5038), roof = lam(0x8c3a2b), crate = lam(0xb48a4e), dark = lam(0x2a2520), b = parts();
  for (const s of sites) {
    b.origin(s.hutX, s.hutY - 0.25, s.hutZ, s.yaw);
    b.box(3.6, 2.6, 3.0, wood, 0, 1.3, 0);
    b.add(new THREE.ConeGeometry(3.3, 1.5, 4), roof, 0, 3.35, 0, 0, Math.PI / 4);
    b.box(0.9, 1.7, 0.08, dark, 0.6, 0.85, 1.52);
    b.box(0.9, 0.9, 0.9, crate, -2.7, 0.45, 0.6, null, 0, 0.3); b.box(0.9, 0.9, 0.9, crate, -2.9, 0.45, -0.6, null, 0, -0.2); b.box(0.8, 0.8, 0.8, crate, -2.8, 1.3, 0.05, null, 0, 0.6);
  }
  b.into(scene, true, true);
}

// Workshop building at each garage. Its front (local +z) faces the road and the parking spot.
export function buildGarages(garages, scene) {
  const wall = lam(0xb9b2a4), roof = lam(0x3a3f45), door = lam(0x8d949b), dark = lam(0x14171a), blue = lam(0x2f6fb5), tyre = lam(0x1b1c1e), drum = lam(0xb3261e), pole = lam(0x4a5057), lampM = new THREE.MeshBasicMaterial({ color: 0xfff3c4 });
  const b = parts();
  for (const g of garages) {
    b.origin(g.bx, g.by - 0.3, g.bz, g.byaw);
    b.box(20, 4.6, 9, wall, 0, 2.3, 0);
    b.box(21, 0.35, 10.2, roof, 0, 4.78, 0.2);
    b.add(gable(20.6, 9.8, 1.5, 0.2), roof, 0, 4.95, 0.2);                       // (build 43) a low pitched roof on top
    b.box(20.1, 1.25, 0.25, blue, 0, 4.0, 4.5);                                   // sign band
    for (const [x, open] of [[-6.4, false], [0, true], [6.4, false]]) {
      b.box(4.9, 3.25, 0.2, dark, x, 1.62, 4.46);
      if (!open) { b.box(4.5, 3.0, 0.12, door, x, 1.5, 4.56); for (let k = 0; k < 5; k++) b.box(4.5, 0.05, 0.05, dark, x, 0.5 + k * 0.55, 4.64); }
      else b.box(4.5, 0.7, 0.12, door, x, 2.75, 4.56);                            // half-raised shutter
    }
    for (const [x, z, n] of [[-9.2, 5.6, 4], [-8.2, 5.9, 2], [9.3, 5.5, 3]]) for (let k = 0; k < n; k++) b.cyl(0.42, 0.42, 0.28, 12, tyre, x, 0.14 + k * 0.28, z);   // tyre stacks
    b.cyl(0.32, 0.32, 0.95, 10, drum, 8.2, 0.47, 5.7); b.cyl(0.32, 0.32, 0.95, 10, blue, 7.5, 0.47, 5.9);
    for (const x of [-11.5, 11.5]) { b.box(0.22, 6, 0.22, pole, x, 3, 6.5); b.box(0.22, 0.22, 1.6, pole, x, 5.9, 7.2); b.box(0.5, 0.12, 0.7, lampM, x, 5.76, 7.75); }   // yard lamps
    b.plane(13, 1.0, new THREE.MeshBasicMaterial({ map: banner(g.name.toUpperCase(), '#2f6fb5', '#f3efe4') }), 0, 4.0, 4.64);
  }
  b.into(scene, true, true);
}

// Start and finish arches over the road, a chequered line on the ground, and the sign at the time trial start.
export function buildLines(world, scene, races) {
  const post = lam(0x30353b), truss = lam(0x4a5057), b = parts(), L = world.places.lines, T = world.places.trial;
  const cheq = signTexture(256, 32, (g, w, h) => { for (let i = 0; i < 16; i++) for (let j = 0; j < 2; j++) { g.fillStyle = (i + j) % 2 ? '#f3efe4' : '#101214'; g.fillRect(i * 16, j * 16, 16, 16); } });
  const cheqM = new THREE.MeshBasicMaterial({ map: cheq, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  const name = (id) => races.find((r) => r.base === id).name.toUpperCase();
  const arch = (x, y, z, yaw, span, text, colour, line) => {
    b.origin(x, y, z, yaw);
    for (const sx of [1, -1]) { b.box(0.5, 6.4, 0.5, post, sx * span, 3.2, 0); b.box(1.1, 0.3, 1.1, post, sx * span, 0.15, 0); }
    b.box(2 * span + 0.5, 0.16, 0.5, truss, 0, 6.3, 0); b.box(2 * span + 0.5, 0.16, 0.5, truss, 0, 5.1, 0);
    const m = new THREE.MeshBasicMaterial({ map: banner(text, colour, '#f3efe4') });
    b.plane(2 * span - 0.6, 1.04, m, 0, 5.7, 0.27); b.plane(2 * span - 0.6, 1.04, m, 0, 5.7, -0.27, 0, Math.PI);
    if (line) b.add(new THREE.PlaneGeometry(2 * line, 1.5).rotateX(-Math.PI / 2), cheqM, 0, 0.07, 0);
  };
  arch(L.ring.x, L.ring.y, L.ring.z, L.ring.yaw, L.ring.hw + 1.7, name('ring'), '#5b3fa8', L.ring.hw);
  arch(L.dashStart.x, L.dashStart.y, L.dashStart.z, L.dashStart.yaw, L.dashStart.hw + 1.7, name('dash') + ' START · ' + name('descent') + ' FINISH', '#5b3fa8', L.dashStart.hw);
  arch(L.dashEnd.x, L.dashEnd.y, L.dashEnd.z, L.dashEnd.yaw, L.dashEnd.hw + 1.7, name('dash') + ' FINISH · ' + name('descent') + ' START', '#5b3fa8', L.dashEnd.hw);
  if (L.outer && races.some((r) => r.base === 'outer')) arch(L.outer.x, L.outer.y, L.outer.z, L.outer.yaw, L.outer.hw + 1.7, name('outer'), '#5b3fa8', L.outer.hw);
  // the time trial's board stands at the back of its pull-in, clear of where the car waits
  b.origin(T.x - Math.sin(T.yaw) * 9, T.y, T.z - Math.cos(T.yaw) * 9, T.yaw);
  for (const sx of [1, -1]) b.box(0.3, 4.2, 0.3, post, sx * 3.6, 2.1, 0);
  const tm = new THREE.MeshBasicMaterial({ map: banner(name('scramble'), '#5b3fa8', '#f3efe4') });
  b.box(7.5, 1.3, 0.14, truss, 0, 3.5, 0); b.plane(7.2, 1.0, tm, 0, 3.5, 0.08); b.plane(7.2, 1.0, tm, 0, 3.5, -0.08, 0, Math.PI);
  b.into(scene, true, true);
}

// Tall light column + ground ring that marks a place to stop (or a checkpoint) from far away.
let beamTex = null;
export function makeBeam(color, r = 9) {
  if (!beamTex) {
    const c = document.createElement('canvas'); c.width = 4; c.height = 128; const x = c.getContext('2d'), gr = x.createLinearGradient(0, 0, 0, 128);
    gr.addColorStop(0, '#000'); gr.addColorStop(0.75, '#555'); gr.addColorStop(1, '#fff'); x.fillStyle = gr; x.fillRect(0, 0, 4, 128);
    beamTex = new THREE.CanvasTexture(c);
  }
  const g = new THREE.Group(), col = new THREE.CylinderGeometry(r, r, 120, 28, 1, true); col.translate(0, 60, 0);
  const beam = new THREE.Mesh(col, new THREE.MeshBasicMaterial({ color, alphaMap: beamTex, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false, fog: false }));
  const ringG = new THREE.TorusGeometry(r, 0.2, 6, 48); ringG.rotateX(Math.PI / 2);
  const ring = new THREE.Mesh(ringG, new THREE.MeshBasicMaterial({ color, fog: false })); ring.position.y = 0.35;
  beam.frustumCulled = false; beam.renderOrder = 5; g.add(beam, ring); g.visible = false; g.userData.beam = beam; g.userData.ring = ring;
  return g;
}

// ---- hidden finds (see finds.js) ----
// A crate with a little flag on a pole, one group per crate so a found one can be taken away.
export function buildCrates(crates, scene) {
  const wood = lam(0xb48a4e), slat = lam(0x7a5530), pole = lam(0x4a5057), flag = new THREE.MeshBasicMaterial({ color: 0xf2b33d, side: THREE.DoubleSide });
  return crates.map((c) => {
    const b = parts(), g = new THREE.Group();
    b.origin(0, 0, 0, 0);
    b.box(1.2, 1.2, 1.2, wood, 0, 0.6, 0);
    for (const y of [0.15, 1.05]) { b.box(1.24, 0.12, 1.24, slat, 0, y, 0); }
    b.box(0.12, 1.24, 1.24, slat, 0, 0.6, 0); b.box(1.24, 1.24, 0.12, slat, 0, 0.6, 0);
    b.cyl(0.04, 0.04, 3.2, 6, pole, 0.45, 1.6, 0.45);
    b.add(new THREE.PlaneGeometry(0.9, 0.55), flag, 0.92, 2.9, 0.45);
    b.into(g, true, false);
    g.position.set(c.x, c.y - 0.05, c.z); g.rotation.y = c.i * 1.3; scene.add(g);
    return g;
  });
}

// The old shed the hidden car waits in: three plank walls, a sagging tin roof, open toward the way in (local +z).
export function buildBarn(barn, scene) {
  const plank = lam(0x6b5640), dark = lam(0x3d3127), tin = lam(0x8a8f8c), rust = lam(0x8c5a3a), hay = lam(0xc9b06a), b = parts();
  b.origin(barn.x, barn.y - 0.2, barn.z, barn.yaw);
  const W = 3.1, D = 3.8, H = 3.0;
  b.box(0.18, H, 2 * D, plank, -W, H / 2, 0); b.box(0.18, H, 2 * D, plank, W, H / 2, 0); b.box(2 * W + 0.18, H, 0.18, plank, 0, H / 2, -D);
  for (const x of [-W, W]) for (const z of [-D, 0, D]) b.box(0.3, H + 0.3, 0.3, dark, x, (H + 0.3) / 2, z);
  b.box(2 * W + 1.2, 0.08, 2 * D + 1.4, tin, 0, H + 0.45, 0.3, null, 0.06, 0, 0);
  b.box(1.6, 0.06, 2.2, rust, 1.2, H + 0.52, -1.2, null, 0.06, 0, 0);
  b.box(1.1, 0.8, 1.6, hay, -W + 0.8, 0.4, -D + 1.1); b.box(1.1, 0.8, 1.6, hay, -W + 0.8, 1.2, -D + 1.1, null, 0, 0.2, 0);
  b.box(0.08, 2.4, 3.2, plank, W + 1.1, 1.2, D + 0.9, null, 0, 0.5, 0.06);       // a door that came off and leans outside
  b.into(scene, true, true);
}

// A wooden kicker ramp laid over the ground (its height comes from the world's own ground query), with orange posts at the lip.
export function buildRamps(world, ramps, scene, RAMP) {
  const tex = signTexture(64, 256, (g, w, h) => { g.fillStyle = '#9b7a50'; g.fillRect(0, 0, w, h); for (let i = 0; i < 16; i++) { g.fillStyle = i % 2 ? '#8a6a44' : '#a8865a'; g.fillRect(0, i * 16, w, 15); g.fillStyle = '#5a4430'; g.fillRect(0, i * 16 + 15, w, 1); } });
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  const face = new THREE.MeshLambertMaterial({ map: tex }), post = lam(0xe0662a), white = lam(0xf3efe4), b = parts();
  const L = RAMP.len + RAMP.top + RAMP.back, Wd = RAMP.half + RAMP.bevel, nu = Math.ceil(L / 0.5), nv = 12;
  for (const r of ramps) {
    const pos = [], uv = [], idx = [];
    for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) {
      const u = (i / nu) * L, v = (j / nv - 0.5) * 2 * Wd, x = r.x + r.fx * u + r.fz * v, z = r.z + r.fz * u - r.fx * v;
      pos.push(x, world.sample(x, z) + 0.04, z); uv.push(v / 4, u / 4);
    }
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) { const a = i * (nv + 1) + j, c = a + nv + 1; idx.push(a, a + 1, c, a + 1, c + 1, c); }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setIndex(idx); geo.computeVertexNormals();
    // make sure the face is front-facing from above
    const n = geo.attributes.normal; if (n.getY(Math.floor(n.count / 2)) < 0) { idx.reverse(); geo.setIndex(idx); geo.computeVertexNormals(); }
    const m = new THREE.Mesh(geo, face); m.receiveShadow = true; m.castShadow = true; scene.add(m);
    for (const s of [-1, 1]) {
      const x = r.x + r.fx * RAMP.len + r.fz * s * (RAMP.half + 0.6), z = r.z + r.fz * RAMP.len - r.fx * s * (RAMP.half + 0.6), y = world.sample(x, z);
      b.origin(x, y, z, r.yaw); b.box(0.22, 1.6, 0.22, post, 0, 0.8, 0); b.box(0.24, 0.25, 0.24, white, 0, 1.25, 0);
      const fx = r.x - r.fx * 3 + r.fz * s * (RAMP.half + 0.4), fz = r.z - r.fz * 3 - r.fx * s * (RAMP.half + 0.4);
      b.origin(fx, world.sample(fx, fz), fz, r.yaw); b.box(0.16, 1.0, 0.16, post, 0, 0.5, 0); b.box(0.18, 0.18, 0.18, white, 0, 0.8, 0);
    }
  }
  b.into(scene, true, false);
}

// speed trap cameras: a dark post beside the road with a yellow camera box looking along it, and a white line across
export function buildTraps(world, traps, scene) {
  const post = lam(0x2b2f34), yellow = lam(0xf2c230), dark = lam(0x14171a), white = lam(0xf3efe4), b = parts();
  for (const t of traps) {
    const yaw = Math.atan2(t.fx, t.fz), side = 7.2, x = t.x + t.fz * side, z = t.z - t.fx * side;
    b.origin(x, world.sample(x, z), z, yaw); b.box(0.22, 4.4, 0.22, post, 0, 2.2, 0); b.box(0.75, 0.6, 1.0, yellow, -0.3, 4.2, 0); b.box(0.5, 0.36, 0.1, dark, -0.3, 4.2, 0.52); b.box(0.5, 0.36, 0.1, dark, -0.3, 4.2, -0.52);
    for (let k = -4; k <= 4; k++) { const lx = t.x + t.fz * k * 0.9, lz = t.z - t.fx * k * 0.9; b.origin(lx, world.sample(lx, lz) + 0.035, lz, yaw); b.box(0.85, 0.02, 0.32, white, 0, 0, 0); }
  }
  b.into(scene, true, false);
}

// The speedway (build 38): the oval's outside wall and catch fence, the pit wall, railings along the tunnel cuts,
// grandstands, the prairie that runs on past the map beside the interstate, the overhead sign at the on-ramp and a
// mile sign every mile.
export function buildSpeedway(world, scene) {
  const W = world.speedway; if (!W) return null;
  const group = new THREE.Group(), concrete = lam(0xd2cfc6), b = parts();
  // wall: a continuous strip (inner face, top, outer face) round the oval, with a see-through fence above it
  const strip = (pts, closed, h, t, mat) => {
    const pos = [], idx = [], n = pts.length, cnt = closed ? n + 1 : n;
    for (let k = 0; k < cnt; k++) {
      const p = pts[k % n], cx = Math.cos(p.yaw), sz = Math.sin(p.yaw), lx = cx, lz = -sz;   // left of travel: (tz, -tx) with t = (sin yaw, cos yaw)
      for (const [d, y] of [[t, -0.6], [t, h], [-t, h], [-t, -0.6]]) pos.push(p.x + lx * d, p.y + y, p.z + lz * d);
      if (k < cnt - 1) { const a = k * 4; for (let s = 0; s < 3; s++) idx.push(a + s, a + s + 1, a + s + 4, a + s + 1, a + s + 5, a + s + 4); }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat); m.castShadow = true; m.receiveShadow = true; group.add(m); return m;
  };
  const wallMat = new THREE.MeshLambertMaterial({ color: 0xe6e3da, side: THREE.DoubleSide });
  strip(W.walls, true, 1.25, 0.3, wallMat);
  const fence = strip(W.walls.map((p) => ({ ...p, y: p.y + 1.25 })), true, 4.2, 0.02, new THREE.MeshLambertMaterial({ color: 0x9aa0a6, transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false }));
  fence.castShadow = false;
  W.walls.forEach((p, k) => { if (k % 5) return; b.origin(p.x, p.y, p.z, p.yaw); b.box(0.12, 5.5, 0.12, lam(0x80868c), 0, 2.75, 0); });
  strip(W.pitWall, false, 1.05, 0.3, wallMat);
  for (const p of W.lips) { b.origin(p.x, p.y, p.z, p.yaw); b.box(0.12, 0.9, 2.2, lam(0xbfc3c7), 0, 0.45, 0); }
  // the tunnel cut: concrete walls from the floor to ground level each side of the road, and a concrete deck at ground
  // level from each wall's top out to the railing (where the track's decks are not overhead)
  if (W.cut && W.cut.length > 1) {
    const top = W.H0 + 0.35, hw = world.roads.find((r) => r.access).hw, pos = [], idx = [], dpos = [], didx = [];
    const quad = (P, I, a, b, c, d) => { const k = P.length / 3; P.push(...a, ...b, ...c, ...d); I.push(k, k + 1, k + 2, k + 2, k + 1, k + 3); };
    for (let q = 0; q < W.cut.length - 1; q++) {
      const A = W.cut[q], B = W.cut[q + 1]; if (B.s !== A.s + 1) continue;
      for (const sg of [1, -1]) {
        const at = (P, o, y) => [P.x + P.lx * sg * o, y, P.z + P.lz * sg * o];
        const fa = hw + 1.6, ba = hw + 2.1;
        quad(pos, idx, at(A, fa, A.floor - 0.4), at(B, fa, B.floor - 0.4), at(A, fa, top), at(B, fa, top));      // the face
        quad(dpos, didx, at(A, hw - 0.1, A.floor + 0.035), at(B, hw - 0.1, B.floor + 0.035), at(A, fa, A.floor + 0.035), at(B, fa, B.floor + 0.035));   // the gutter at its foot
        quad(pos, idx, at(A, fa, top), at(B, fa, top), at(A, ba, top), at(B, ba, top));                          // the top
        if (A.open && B.open) quad(dpos, didx, at(A, ba, top - 0.03), at(B, ba, top - 0.03), at(A, hw + 11.6, top - 0.03), at(B, hw + 11.6, top - 0.03));
      }
    }
    const mk = (P, I, mat) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setIndex(I); g.computeVertexNormals(); const m = new THREE.Mesh(g, mat); m.receiveShadow = true; group.add(m); };
    mk(pos, idx, new THREE.MeshLambertMaterial({ color: 0xc9c5bb, side: THREE.DoubleSide }));
    mk(dpos, didx, new THREE.MeshLambertMaterial({ color: 0xa9a59b, side: THREE.DoubleSide }));
  }
  // ---- the infield (build 40) ----
  const oval = world.roads[0], I = W.infield;
  // the apron: a flat paved strip inside the track's inside edge all the way round (not over the tunnel cut), so
  // the pit lane runs off it and onto the track like a real one
  {
    const nearCut = (x, z) => (W.cut || []).some((c) => (c.x - x) ** 2 + (c.z - z) ** 2 < 15 * 15);
    const pos = [], idx = [], uv = [], y = W.H0 + 0.3 + 0.025;
    let prev = null;
    for (let i = 0; i <= oval.n; i++) {
      const f = world.frame(oval, i % oval.n), a = [f.x + f.lx * (oval.hw - 0.2), f.z + f.lz * (oval.hw - 0.2)], c = [f.x + f.lx * (oval.hw + 9), f.z + f.lz * (oval.hw + 9)];
      const skip = nearCut(a[0], a[1]) || nearCut(c[0], c[1]);
      const k = pos.length / 3; pos.push(a[0], y, a[1], c[0], y, c[1]); uv.push(0, i * 0.15, 1, i * 0.15);
      if (prev !== null && !skip && !prev) idx.push(k - 2, k, k - 1, k - 1, k, k + 1);
      prev = skip;
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
    const t = signTexture(64, 256, (c, w, h) => { c.fillStyle = '#6a6c70'; c.fillRect(0, 0, w, h); for (let k = 0; k < 900; k++) { c.fillStyle = Math.random() > 0.5 ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.1)'; c.fillRect(Math.random() * w, Math.random() * h, 1.5, 1.5); } c.fillStyle = '#e8e6de'; c.fillRect(w - 3, 0, 3, h); });
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: t, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 2 })); m.receiveShadow = true; group.add(m);
  }
  if (I) {
    const P = I.paddock, pad = new THREE.Mesh(new THREE.PlaneGeometry(P.x1 - P.x0, P.z1 - P.z0).rotateX(-Math.PI / 2), lam(0x707276));
    pad.position.set((P.x0 + P.x1) / 2, W.H0 + 0.04, (P.z0 + P.z1) / 2); pad.receiveShadow = true; group.add(pad);
    const white = lam(0xe9e6dc), grey = lam(0x8c9096), dark = lam(0x2b2e33), glass = new THREE.MeshLambertMaterial({ color: 0x2c4a66, emissive: 0x0a1622 }), red = lam(0xb3261e), blue = lam(0x2f5fae);
    for (const o of I.boxes) {
      b.origin(o.x, o.y, o.z, o.yaw);
      if (o.kind === 'garages') {         // team garages: a long low block, a roll-up door every 6 m on the pit lane side
        b.box(o.w, o.h, o.d, white, 0, o.h / 2, 0); b.box(o.w + 0.6, 0.5, o.d + 1.4, grey, 0, o.h + 0.25, 0.3);
        for (let x = -o.w / 2 + 3.5; x < o.w / 2 - 2; x += 6) { b.box(4.4, 3.6, 0.1, dark, x, 1.8, o.d / 2 + 0.03); b.box(4.6, 0.25, 0.14, red, x, 3.75, o.d / 2 + 0.05); }
      } else if (o.kind === 'media') {    // the media centre: a concrete base and three floors of glass
        b.box(o.w, 4, o.d, white, 0, 2, 0); b.box(o.w - 1, o.h - 4, o.d - 1, glass, 0, 4 + (o.h - 4) / 2, 0);
        for (let y = 7; y < o.h; y += 3.4) b.box(o.w - 0.6, 0.3, o.d - 0.6, white, 0, y, 0);
        b.box(o.w + 1, 0.6, o.d + 1, grey, 0, o.h + 0.3, 0);
      } else if (o.kind === 'victory') {  // victory lane: a raised checkered stage under an arch
        b.box(o.w, o.h, o.d, lam(0x26282c), 0, o.h / 2, 0);
        for (let i = 0; i < 6; i++) for (let j = 0; j < 5; j++) if ((i + j) % 2) b.box(o.w / 6, 0.04, o.d / 5, white, -o.w / 2 + o.w / 12 + i * o.w / 6, o.h + 0.02, -o.d / 2 + o.d / 10 + j * o.d / 5);
        for (const x of [-o.w / 2 + 0.6, o.w / 2 - 0.6]) b.box(0.6, 6, 0.6, red, x, 3, o.d / 2 - 0.6);
        b.box(o.w, 1.6, 0.4, red, 0, 6.4, o.d / 2 - 0.6);
        const vt = signTexture(512, 64, (c, w, h) => { c.fillStyle = '#b3261e'; c.fillRect(0, 0, w, h); c.fillStyle = '#f3efe4'; c.font = `700 46px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('VICTORY LANE', w / 2, h / 2 + 2); });
        b.plane(o.w - 0.4, 1.4, new THREE.MeshBasicMaterial({ map: vt }), 0, 6.4, o.d / 2 - 0.38);
      } else if (o.kind === 'pylon') {    // the scoring pylon: a tall dark tower with the running order lit down it
        b.box(o.w, o.h, o.d, dark, 0, o.h / 2, 0);
        const pt = signTexture(64, 512, (c, w, h) => { c.fillStyle = '#121418'; c.fillRect(0, 0, w, h); c.font = `700 40px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
          for (let k = 0; k < 10; k++) { c.fillStyle = k ? '#f2c14e' : '#ffffff'; c.fillText(String([7, 23, 31, 4, 88, 16, 42, 12, 9, 64][k]), w / 2, 26 + k * 48); } });
        const pm = new THREE.MeshBasicMaterial({ map: pt });
        for (const r of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) b.plane(o.w - 0.6, o.h - 6, pm, Math.sin(r) * (o.w / 2 + 0.02), (o.h - 6) / 2 + 2, Math.cos(r) * (o.d / 2 + 0.02), 0, r);
        b.box(o.w + 1.2, 3, o.d + 1.2, red, 0, o.h + 1.5, 0);
      }
    }
    // motorhomes: white bodies, a coloured stripe, a dark windscreen, an awning on some
    const stripe = [red, blue, lam(0x2e7d4f), lam(0xd08a2a), lam(0x5a5f66)];
    for (const v of I.rvs) {
      b.origin(v.x, W.H0, v.z, v.yaw);
      b.box(2.5, 3.1, 10.5, white, 0, 1.85, 0); b.box(2.54, 0.35, 10.2, stripe[v.hue], 0, 1.5, 0); b.box(2.3, 0.9, 0.1, dark, 0, 2.4, 5.26);
      for (const z of [-3.6, 3.4]) for (const x of [-1.05, 1.05]) b.cyl(0.45, 0.45, 0.35, 10, dark, x, 0.45, z, 0, 0, Math.PI / 2);
      if (v.hue % 2) b.box(2.6, 0.08, 4.5, stripe[(v.hue + 2) % 5], 2.5, 2.9, -1.5);
    }
    // the track's name mown into the infield grass, readable from the grandstands
    const L = I.logo, lt = signTexture(1024, 214, (c, w, h) => { c.clearRect(0, 0, w, h); c.fillStyle = 'rgba(236,240,226,0.92)'; c.font = `800 190px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(world.regionDef.name.split(' ')[0].toUpperCase(), w / 2, h / 2 + 8); });
    const logo = new THREE.Mesh(new THREE.PlaneGeometry(L.w, L.d).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ map: lt, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
    logo.position.set(L.x, W.H0 + 0.08, L.z); group.add(logo);
  }
  // start and finish: a checkered band across the track at the dogleg, and a flag stand over the outside edge
  {
    const k = W.kApex, f = world.frame(oval, k), bk = oval.bank[k], hw = oval.hw, pos = [], uv = [];
    for (const [d, u] of [[-hw, 0], [hw, 1]]) for (const [a, v] of [[-0.9, 0], [0.9, 1]]) { pos.push(f.x + f.lx * d + f.tx * a, oval.h[k] + d * bk + 0.06, f.z + f.lz * d + f.tz * a); uv.push(u * 16, v * 2); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex([0, 2, 1, 1, 2, 3]); g.computeVertexNormals();
    const ct = signTexture(32, 32, (c, w, h) => { c.fillStyle = '#f3f1ea'; c.fillRect(0, 0, w, h); c.fillStyle = '#16181c'; c.fillRect(0, 0, w / 2, h / 2); c.fillRect(w / 2, h / 2, w / 2, h / 2); });
    ct.wrapS = ct.wrapT = THREE.RepeatWrapping; ct.magFilter = THREE.NearestFilter;
    const fin = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: ct, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 })); fin.receiveShadow = true; group.add(fin);
    const top = oval.h[k] - hw * bk, sx = f.x - f.lx * (hw + 2.2), sz = f.z - f.lz * (hw + 2.2);
    b.origin(sx, top, sz, Math.atan2(f.lx, f.lz));
    for (const a of [-2.2, 2.2]) b.box(0.4, 8, 0.4, lam(0x7d848c), a, 4, 0);
    b.box(5.4, 2.4, 4.2, lam(0xe9e6dc), 0, 8.6, 2.6); b.box(5.0, 1.2, 0.1, lam(0x2c4a66), 0, 8.9, 4.72); b.box(5.8, 0.3, 4.6, lam(0xb3261e), 0, 9.95, 2.6);
  }
  // pit stalls: a white line across the pit lane every 9 m where it runs at full width
  {
    const pit = world.roads.find((r) => r.pit), lines = [];
    if (pit) for (let i = 30; i < pit.n - 30; i += 4.5) {
      const j = Math.floor(i), f = world.frame(pit, j); lines.push(f);
    }
    const lm = new THREE.MeshLambertMaterial({ color: 0xe9e6dc, polygonOffset: true, polygonOffsetFactor: -2 });
    for (const f of lines) { b.origin(f.x, f.h + 0.035, f.z, f.yaw); b.box(2 * pit.hw * 0.42, 0.01, 0.25, lm, -pit.hw * 0.5, 0, 0); }
  }
  // light towers round the outside of the track
  for (let i = 0; i < oval.n; i += 61) {
    const f = world.frame(oval, i), top = oval.h[i] - oval.hw * oval.bank[i], x = f.x - f.lx * (oval.hw + 16), z = f.z - f.lz * (oval.hw + 16);
    b.origin(x, top - 0.5, z, Math.atan2(f.lx, f.lz)); b.box(0.7, 34, 0.7, lam(0x9aa0a6), 0, 17, 0); b.box(6, 2.6, 0.6, lam(0x50555c), 0, 34.5, 0.6); b.box(5.6, 2.2, 0.1, new THREE.MeshBasicMaterial({ color: 0xfff6dc }), 0, 34.5, 0.92);
  }
  // grandstands: stepped tiers of seats, a roof on posts
  const seat = [lam(0x2f5fae), lam(0xb3261e), lam(0xd9d6cf)], steel = lam(0x7d848c);
  for (const o of W.grand) {
    b.origin(o.x, o.y, o.z, o.yaw);
    for (let k = 0; k < 7; k++) b.box(o.w, 1.6 + k * 1.9, 3.1, k % 2 ? seat[(k >> 1) % 3] : concrete, 0, (1.6 + k * 1.9) / 2, o.d / 2 - 1.55 - k * 3.05);
    for (const x of [-o.w / 2 + 1, 0, o.w / 2 - 1]) b.box(0.4, o.h + 2, 0.4, steel, x, (o.h + 2) / 2, -o.d / 2 + 1);
    b.box(o.w + 2, 0.4, o.d * 0.8, steel, 0, o.h + 2.2, -o.d * 0.1);
  }
  // on-ramp sign over the interstate's start, and the mile signs
  const isl = world.roads.find((r) => r.interstate), F = world.frame(isl, 30), green = lam(0x1f6b3d), post = lam(0x8a9096);
  b.origin(F.x, F.h, F.z, F.yaw);
  for (const x of [-isl.hw - 1.5, isl.hw + 1.5]) b.box(0.4, 7.4, 0.4, post, x, 3.7, 0);
  b.box(2 * isl.hw + 3.4, 0.4, 0.4, post, 0, 7.2, 0);
  const ramp = signTexture(1024, 256, (g, w, h) => { g.fillStyle = '#1f6b3d'; g.fillRect(0, 0, w, h); g.strokeStyle = '#f3efe4'; g.lineWidth = 8; g.strokeRect(10, 10, w - 20, h - 20);
    g.fillStyle = '#f3efe4'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `700 70px ${FONT}`; g.fillText(world.regionDef.interstate.toUpperCase() + '  EAST', w / 2, 82); g.font = `600 64px ${FONT}`; g.fillText(world.regionDef.farTown + '  ' + (W.miles.length / 2 + 1) + ' mi', w / 2, 178); });
  b.plane(12, 3, new THREE.MeshBasicMaterial({ map: ramp }), 0, 9, -0.25, 0, Math.PI); b.box(12.3, 3.3, 0.15, green, 0, 9, 0);
  const signs = new Map();
  for (const m of W.miles) {
    const key = m.to + m.left; let mat = signs.get(key);
    if (!mat) { const tx = signTexture(256, 160, (g, w, h) => { g.fillStyle = '#1f6b3d'; g.fillRect(0, 0, w, h); g.strokeStyle = '#f3efe4'; g.lineWidth = 6; g.strokeRect(7, 7, w - 14, h - 14);
      g.fillStyle = '#f3efe4'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `600 34px ${FONT}`; g.fillText(m.to.toUpperCase(), w / 2, 52); g.font = `700 64px ${FONT}`; g.fillText(m.left + (m.left === 1 ? ' MILE' : ' MILES'), w / 2, 112); });
      signs.set(key, mat = new THREE.MeshBasicMaterial({ map: tx })); }
    b.origin(m.x, W.H0, m.z, m.yaw);
    for (const x of [-1.2, 1.2]) b.box(0.12, 2.6, 0.12, post, x, 1.3, -0.05);
    b.box(3.3, 2.1, 0.08, green, 0, 2.6, -0.06); b.plane(3.2, 2.0, mat, 0, 2.6, 0.01);
  }
  if (W.canopy) {   // the truck stop: a fuel canopy on four posts over two pump islands, and a tall sign by the road
    const c = W.canopy, T = world.places.truckStop, red = lam(0xb3261e), white = lam(0xe9e6da), dark = lam(0x2a2d31);
    b.origin(c.x, W.H0, c.z, c.yaw);
    b.box(c.d, 0.7, c.w, white, 0, c.h, 0); b.box(c.d + 0.1, 0.25, c.w + 0.1, red, 0, c.h - 0.3, 0);
    for (const a of [-11, 11]) for (const l of [-5, 5]) b.box(0.35, c.h, 0.35, post, l, c.h / 2, a);
    for (const a of [-6, 6]) { b.box(1.4, 0.2, 5, lam(0xbfc3c7), 0, 0.1, a); for (const k of [-1.4, 1.4]) { b.box(0.8, 1.6, 0.5, red, 0, 1, a + k); b.box(0.6, 0.4, 0.52, dark, 0, 1.3, a + k); } }
    const tall = signTexture(256, 320, (g, w, h) => { g.fillStyle = '#b3261e'; g.fillRect(0, 0, w, h); g.fillStyle = '#f3efe4'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = `700 64px ${FONT}`; g.fillText('MILE 10', w / 2, 70); g.font = `700 50px ${FONT}`; g.fillText('TRUCK', w / 2, 150); g.fillText('STOP', w / 2, 205); g.font = `600 30px ${FONT}`; g.fillText('DIESEL · DINER', w / 2, 275); });
    const sx = T.x - T.lx * 52 - Math.sin(T.yaw) * 45, sz = T.z - T.lz * 52 - Math.cos(T.yaw) * 45;
    b.origin(sx, W.H0, sz, Math.atan2(-T.lx, -T.lz));
    b.box(0.5, 12, 0.5, post, 0, 6, 0); b.box(4.3, 5.3, 0.3, red, 0, 12.5, 0);
    const tm = new THREE.MeshBasicMaterial({ map: tall }); b.plane(4, 5, tm, 0, 12.5, 0.17); b.plane(4, 5, tm, 0, 12.5, -0.17, 0, Math.PI);
  }
  b.into(group, true, true);
  if (W.canopy) {   // the truck stop's paved apron, from the interstate's edge out past the canopy and diner
    const T = world.places.truckStop, ap = new THREE.Mesh(new THREE.PlaneGeometry(90, 170, 1, 1).rotateX(-Math.PI / 2), lam(0x6f7175));
    ap.position.set(T.x - T.lx * 32, W.H0 + 0.02, T.z - T.lz * 32); ap.rotation.y = T.yaw; ap.receiveShadow = true; group.add(ap);
  }
  // the prairie past the map's east edge, and a gravel verge beside the interstate out there
  const C = world.corridor, len = C.x1 + 1500 - world.half, grain = new THREE.MeshLambertMaterial({ color: 0xc9b08a });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(len, 5000, 1, 1).rotateX(-Math.PI / 2), grain);
  ground.position.set(world.half + len / 2, W.H0 - 0.02, W.zI); ground.receiveShadow = true; group.add(ground);
  const verge = new THREE.Mesh(new THREE.PlaneGeometry(len - 1500, 2 * isl.hw + 12, 1, 1).rotateX(-Math.PI / 2), lam(0x8a7d68));
  verge.position.set(world.half + (len - 1500) / 2, W.H0 + 0.01, W.zI); verge.receiveShadow = true; group.add(verge);
  // far mountain ranges all round the horizon, hazy with distance; main.js keeps the ring centred on the camera
  {
    const R = 5200, n = 360, pos = [], col = [], idx = [], rnd = rng(911), hor = new THREE.Color(SKIES.speedway.hor), mt = new THREE.Color(0x9c8a86), mt2 = new THREE.Color(0xb7a49a);
    let hA = 0, hB = 0;
    for (let i = 0; i <= n; i++) {
      const a = i / n * TAU; if (i % 9 === 0) { hA = hB; hB = 120 + rnd() * 420; }
      const t = (i % 9) / 9, top = hA + (hB - hA) * (t * t * (3 - 2 * t)) + 25 * Math.sin(i * 1.7) + 14 * Math.sin(i * 4.3);
      const x = Math.cos(a) * R, z = Math.sin(a) * R, c = (i % 18 < 9 ? mt : mt2);
      pos.push(x, W.H0 - 60, z, x, W.H0 + top, z); col.push(hor.r, hor.g, hor.b, c.r, c.g, c.b);
      if (i < n) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 2, k + 1, k + 3); }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
    const back = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, side: THREE.DoubleSide, depthWrite: false }));
    back.renderOrder = -1; back.frustumCulled = false; scene.add(back); group.userData.backdrop = back;
  }
  scene.add(group);
  return group;
}
