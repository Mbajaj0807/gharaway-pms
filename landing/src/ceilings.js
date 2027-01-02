// Ceilings as in the photos: lit trays, the bedroom's wooden frame with its fan, and the lounge's wood panels with light lines.
import * as THREE from 'three';
import { box, cylinder, puff } from './shapes.js';

const TOP = 2.85;

// Lowered frame around a raised middle, with a line of light in it and hidden light around the middle.
function tray(add, m, [x0, x1, z0, z1], [left, right, back, front], low, frame) {
  const [a, b, c, d] = [x0 + left, x1 - right, z0 + back, z1 - front];
  add(box(frame, x0, a, low, TOP, z0, z1));
  add(box(frame, b, x1, low, TOP, z0, z1));
  add(box(frame, a, b, low, TOP, z0, c));
  add(box(frame, a, b, low, TOP, d, z1));
  add(box(m.ceiling, a, b, TOP, TOP + 0.02, c, d));
  const line = (material, gap, y0, y1, w) => {
    const [p, q, r, s] = [a + gap, b - gap, c + gap, d - gap];
    add(box(material, p, p + w, y0, y1, r, s));
    add(box(material, q - w, q, y0, y1, r, s));
    add(box(material, p, q, y0, y1, r, r + w));
    add(box(material, p, q, y0, y1, s - w, s));
  };
  line(m.coolGlow, -0.1, low - 0.003, low + 0.01, 0.022);
  line(m.whiteGlow, 0, TOP - 0.04, TOP - 0.015, 0.02);
  return [a, b, c, d];
}

function spot(add, m, x, z, y) {
  add(cylinder(m.white, x, z, y - 0.008, y, 0.045, 0.045, 20));
  add(cylinder(m.coolGlow, x, z, y - 0.011, y - 0.007, 0.03, 0.03, 20));
}

const build = {
  living(add, m, height) {
    const [a, b, c, d] = tray(add, m, [-0.05, 4.15, 1.2, 5.1], [0.5, 0.5, 0.45, 0.5], 2.6, m.ceiling);
    // A second, smaller step inside the first.
    tray(add, m, [a, b, c, d], [0.4, 0.4, 0.4, 0.4], 2.74, m.ceiling);
    for (const x of [0.2, 2.05, 3.9]) for (const z of [1.42, 4.85]) spot(add, m, x, z, 2.6);
    for (const x of [0.2, 3.9]) spot(add, m, x, 3.1, 2.6);
    // Ribbed beam over the window bay, and the lower ceiling behind it.
    add(box(m.greyRibs, 0, 4.1, 2.38, height, 1.04, 1.215));
    add(box(m.ceiling, 0.3, 3.8, 2.56, 2.6, -0.05, 1.05));
    for (const x of [0.9, 2.05, 3.2]) spot(add, m, x, 0.6, 2.56);
    // Entrance.
    add(box(m.ceiling, -0.05, 1.65, 2.5, 2.6, 5.05, 6.3));
    spot(add, m, 0.8, 5.65, 2.5);
  },

  bedroom(add, m, height) {
    tray(add, m, [4.2, 8.2, 1.45, 4.35], [0.45, 0.6, 0.35, 0.3], 2.6, m.mahogany);
    add(box(m.ceiling, 4.2, 8.2, 2.62, TOP, 4.35, 5.1));
    add(box(m.whiteGlow, 4.25, 8.15, 2.6, 2.62, 4.34, 4.36));
    for (const x of [4.9, 6.2, 7.5]) spot(add, m, x, 4.7, 2.62);
    for (const x of [5.2, 6.4, 7.6]) spot(add, m, x, 1.62, 2.6);
    // Beam that closes the wooden portal in front of the windows.
    add(box(m.mahogany, 4.25, 8.15, 2.36, height, 1.4, 1.56));
    add(box(m.ceiling, 4.2, 8.35, 2.56, 2.6, -0.05, 1.42));
    for (const x of [5.3, 7.1]) spot(add, m, x, 0.85, 2.56);
    // Ceiling fan.
    const fan = new THREE.Group();
    fan.add(cylinder(m.brass, 0, 0, 0.1, 0.5, 0.012), cylinder(m.brass, 0, 0, 0.44, 0.5, 0.05, 0.065), cylinder(m.brass, 0, 0, 0, 0.1, 0.085, 0.06), cylinder(m.brass, 0, 0, -0.03, 0, 0.05, 0.085));
    for (let i = 0; i < 3; i++) {
      const arm = new THREE.Group();
      const blade = puff(m.wenge, -0.065, 0.065, -0.005, 0.005, 0.16, 0.62, { r: 0.005 });
      blade.rotation.z = 0.16;
      arm.add(blade, box(m.brass, -0.02, 0.02, -0.004, 0.006, 0.05, 0.2));
      arm.position.y = 0.03;
      arm.rotation.y = (i * Math.PI * 2) / 3 + 0.5;
      fan.add(arm);
    }
    fan.position.set(6.0, 2.35, 2.85);
    add(fan);
  },

  bathroom(add, m) {
    // Narrow white panels.
    add(box(m.ceiling, 6.85, 13.3, 2.66, 2.7, 5.15, 10.95));
    for (let z = 5.35; z < 10.9; z += 0.25) add(box(m.seam, 6.85, 13.3, 2.657, 2.661, z, z + 0.006));
    for (const [x, z] of [[7.5, 6.2], [7.7, 8.3], [9.2, 9.4], [10.8, 9.4], [12.3, 9.9], [9.2, 8.2], [11, 8.2]]) spot(add, m, x, z, 2.657);
  },

  lounge(add, m) {
    // Ribbed wood in strips across the room, with white grooves and staggered light lines between them.
    const strips = [-0.75, 0.15, 1.05, 1.95, 2.85, 3.75, 4.65, 5.55, 7.05];
    for (let i = 0; i < strips.length - 1; i++) {
      const panel = box(m.teakCeiling, 8.4, 13, 2.68, 2.72, strips[i], strips[i + 1]);
      const { position, uv } = panel.geometry.attributes;
      const [w, h] = m.teakCeiling.userData.size;
      for (let k = 0; k < uv.count; k++) uv.setXY(k, (position.getZ(k) + panel.position.z) / w, (position.getX(k) + panel.position.x) / h);
      add(panel);
      const z = strips[i + 1];
      if (z > 6) continue;
      add(box(m.white, 8.45, 12.95, 2.672, 2.681, z - 0.025, z + 0.025));
      const from = i % 2 ? 8.7 : 10.1;
      add(box(m.coolGlow, from, from + 2.6, 2.667, 2.673, z - 0.014, z + 0.014));
      const middle = strips[i] + 0.45;
      add(box(m.coolGlow, i % 2 ? 10.4 : 8.8, i % 2 ? 12.6 : 10.9, 2.672, 2.681, middle - 0.012, middle + 0.012));
    }
    for (const x of [8.9, 12.4]) add(cylinder(m.copper, x, 3.3, 2.58, 2.68, 0.035));
  },
};

export function addCeilings(rooms, m, height) {
  for (const [room, make] of Object.entries(build)) {
    // Daylight and lamps come from above, so ceilings throw no shadows.
    make((o) => {
      o.traverse((part) => (part.userData.noShadow = true));
      rooms[room].add(o);
    }, m, height);
  }
}
