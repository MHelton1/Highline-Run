// Crash damage (build 39; menu switch saved as `damage`, on by default; never in kid mode or for the second player).
// A hard knock dents the body where it landed, a bad one at the front breaks the headlights. Garages repair it for a
// fee. The amount (0..1) is kept per car in the save (cars[id].dmg); dents are redrawn from it when the model is built.
// Build 40: damage is also kept by side (cars[id].dz: front, back, left, right), and each side hurts differently: a
// bent front makes the steering heavy and costs top speed, a bent back costs power, a bent side pulls the car toward
// that side, and a wreck misfires and smokes. How hard a knock lands depends on the car (trucks are tough, the
// hypercar fragile) and on its Body upgrade (spec.tough, see cars.js).
import * as THREE from 'three';

export const DMG = { min: 7, per: 1 / 45, depth: 0.012, maxDepth: 0.15, radius: 0.8, lights: 0.4, power: 0.18, pull: 0.06, cost: 1800 };
export const repairCost = (dmg) => Math.max(50, Math.round(dmg * DMG.cost / 50) * 50);

// how much a knock (closing speed, m/s) adds
export const knock = (impact, tough = 1) => Math.max(0, Math.min(0.5, (impact - DMG.min * Math.sqrt(tough)) * DMG.per / tough));

// which side a knock landed on (the hit point in the car's own frame: +x left, +z front; box: the body's half sizes),
// as shares that add up to one
export function sides(hx, hz, box) {
  const fx = Math.abs(hx) / box.x, fz = Math.abs(hz) / box.z, w = { f: 0, b: 0, l: 0, r: 0 };
  const along = fz * fz, across = fx * fx, sum = along + across || 1;
  w[hz >= 0 ? 'f' : 'b'] = along / sum; w[hx >= 0 ? 'l' : 'r'] = across / sum; return w;
}
// add a knock's share to each side (a side's damage runs past the total, since a knock is concentrated on it)
export function addSides(own, add, w) {
  const z = own.dz || (own.dz = { f: 0, b: 0, l: 0, r: 0 });
  for (const k of ['f', 'b', 'l', 'r']) z[k] = Math.min(1, Math.round((z[k] + add * w[k] * 2) * 100) / 100);
  return z;
}
// what the worst side means for the driver, for the message after a knock
export function sideNote(z) {
  const k = ['f', 'b', 'l', 'r'].reduce((a, b) => (z[b] > z[a] ? b : a), 'f');
  return { f: 'front damage: heavier steering and less top speed', b: 'rear damage: down on power', l: 'left side damage: the car pulls left', r: 'right side damage: the car pulls right' }[k];
}

// push the body's vertices near a point (in the car's own frame) in toward the middle of the car
export function dent(vis, lx, ly, lz, depth) {
  const p = new THREE.Vector3(), q = new THREE.Vector3(), inv = new THREE.Matrix4(), R = DMG.radius;
  vis.body.updateMatrixWorld(true);
  const toBody = new THREE.Matrix4().copy(vis.body.matrixWorld).invert();
  vis.body.traverse((m) => {
    if (!m.isMesh || !m.geometry || !m.geometry.attributes.position) return;
    const pos = m.geometry.attributes.position, M = new THREE.Matrix4().multiplyMatrices(toBody, m.matrixWorld); inv.copy(M).invert();
    q.set(lx, ly, lz).applyMatrix4(inv);              // the knock in this mesh's own frame
    const c = new THREE.Vector3(0, ly, 0).applyMatrix4(inv);   // the car's middle at that height
    let moved = false;
    for (let i = 0; i < pos.count; i++) {
      p.fromBufferAttribute(pos, i);
      const d = p.distanceTo(q); if (d > R) continue;
      const k = depth * (1 - d / R) ** 2, dx = c.x - p.x, dz = c.z - p.z, l = Math.hypot(dx, dz) || 1;
      pos.setXYZ(i, p.x + dx / l * k, p.y - k * 0.35, p.z + dz / l * k); moved = true;
    }
    if (moved) { pos.needsUpdate = true; m.geometry.computeVertexNormals(); m.geometry.computeBoundingSphere(); }
  });
}

// broken headlights: the car's lamp glass goes dark (a copy of the shared material, so other cars keep theirs)
export function breakLights(vis) {
  if (vis.lightsOut) return; vis.lightsOut = true;
  vis.body.traverse((m) => { if (m.isMesh && m.material && m.material.isMeshBasicMaterial && m.material.color && m.material.color.r > 1.5) { m.material = m.material.clone(); m.material.color.setRGB(0.18, 0.18, 0.2); } });
}

// a freshly built model for a damaged car: dents spread round it in proportion to the damage, the same every time
export function redent(vis, dmg, box) {
  if (!(dmg > 0.02)) return;
  const spots = [[1, 0.9], [-1, 0.95], [0.6, -0.95], [-0.7, -0.9], [1, 0.1], [-1, -0.2]];
  const n = Math.min(spots.length, Math.ceil(dmg * 8));
  for (let i = 0; i < n; i++) { const [sx, sz] = spots[i]; dent(vis, sx * box.x, 0.45, sz * box.z, Math.min(DMG.maxDepth, 0.04 + dmg * 0.12)); }
  if (dmg > DMG.lights) breakLights(vis);
}

// what the driver's input becomes in a damaged car (own: the saved car, with dmg and dz; t: game time, for misfires)
export function damagedInput(inp, own, speed, t = 0) {
  const dmg = own.dmg || 0; if (!(dmg > 0.02)) return inp;
  const z = own.dz || { f: dmg * 0.5, b: dmg * 0.5, l: 0, r: 0 }, moving = Math.min(1, speed / 12);
  let steer = inp.steer * (1 - 0.3 * z.f) + DMG.pull * 1.6 * (z.l - z.r) * moving;          // + steers left
  let throttle = inp.throttle * (1 - DMG.power * (0.35 * dmg + 0.9 * z.b)) * (1 - 0.35 * z.f * Math.min(1, speed / 45));
  if (dmg > 0.6 && Math.sin(t * 23) + Math.sin(t * 37.3) > 2.6 - dmg * 1.5) throttle *= 0.25;   // a wreck misfires
  steer = Math.max(-1, Math.min(1, steer));
  return { ...inp, throttle, steer };
}
