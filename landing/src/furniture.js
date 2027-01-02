// Furniture for each item type in layout.json, shaped after the photos of the flat.
// Pieces are built facing +z, w wide and d deep around their own centre, then turned to face the right way.
import * as THREE from 'three';
import { basin, bedspread, box, crown, cylinder, flowers, palm, pillow, plate, pottedPlant, puff, tube } from './shapes.js';

const TURN = { S: 0, E: Math.PI / 2, N: Math.PI, W: -Math.PI / 2 };

const bump = (x, at, width) => Math.exp(-(((x - at) / width) ** 2));
// Buttons pulled into a cushion: a dimple at each, with faint creases running between them.
const tufted = (us, vs, deep) => (a, b) => {
  let pull = 0;
  for (const u of us) for (const v of vs) pull += bump(a, u, 0.1) * bump(b, v, 0.16);
  for (const u of us) pull += 0.28 * bump(a, u, 0.03);
  for (const v of vs) pull += 0.28 * bump(b, v, 0.05);
  return -deep * Math.min(pull, 1);
};

const pieces = {
  sofaBed(add, w, d, m) {
    // Frame, thick lower cushion, then the quilted mattress on top of it.
    add(puff(m.sofaBed, -w / 2 + 0.06, w / 2 - 0.06, 0.15, 0.24, -d / 2 + 0.02, d / 2 - 0.16, { r: 0.02 }));
    add(puff(m.sofaBed, -w / 2, w / 2, 0.2, 0.37, -d / 2 + 0.2, d / 2 - 0.01, { r: 0.08, swell: (u, v, s, n) => (n.z > 0.5 ? -0.006 * Math.max(bump(v, 0.35, 0.12), bump(v, -0.25, 0.12)) : 0) }));
    const quilt = tufted([-0.42, 0.02, 0.46], [-0.3, 0.3], 0.035);
    add(puff(m.sofaBed, -w / 2 - 0.015, w / 2 + 0.015, 0.35, 0.48, -d / 2 + 0.2, d / 2 + 0.03, { r: 0.055, step: 0.045, swell: (u, v, s, n) => Math.max(0, n.y) * (0.02 * (1 - u ** 6) * (1 - s ** 6) + quilt(u, s)) }));
    const back = new THREE.Group();
    back.add(puff(m.sofaBed, -w / 2, w / 2, 0, 0.64, -0.13, -0.02, { r: 0.05 }));
    back.add(puff(m.sofaBed, -w / 2 - 0.015, w / 2 + 0.015, 0, 0.7, -0.05, 0.08, { r: 0.055, step: 0.045, swell: (u, v, s, n) => Math.max(0, n.z) * (0.02 * (1 - u ** 6) * (1 - v ** 6) + quilt(u, v)) }));
    back.position.set(0, 0.42, -d / 2 + 0.25);
    back.rotation.x = -0.36;
    add(back);
    for (const x of [-w / 2 + 0.26, w / 2 - 0.26])
      for (const [z, lean] of [[-d / 2 + 0.16, 0.35], [d / 2 - 0.26, -0.35]]) {
        const leg = puff(m.chrome, -0.035, 0.035, -0.1, 0.09, -0.008, 0.008, { r: 0.006 });
        leg.position.set(x, 0.1, z);
        leg.rotation.x = lean;
        add(leg);
      }
    for (const [c, s, x, r] of [[m.tealFeather, 0.31, -0.5, -0.5], [m.salmonFeather, 0.38, 0.03, 0.12], [m.tealFeather, 0.31, 0.5, -0.25]])
      add(pillow(c, s, s, 0.15, x, 0.475 + s / 2, -d / 2 + 0.39, -0.45, x * -0.5, r));
  },

  coffeeTable(add, w, d, m) {
    for (const [x0, x1, z0, z1] of [[-w / 2, w / 2, -d / 2, -d / 2 + 0.05], [-w / 2, w / 2, d / 2 - 0.05, d / 2], [-w / 2, -w / 2 + 0.05, -d / 2, d / 2], [w / 2 - 0.05, w / 2, -d / 2, d / 2]])
      add(box(m.wenge, x0, x1, 0.29, 0.42, z0, z1));
    add(box(m.blackGlass, -w / 2 + 0.02, w / 2 - 0.02, 0.41, 0.426, -d / 2 + 0.02, d / 2 - 0.02));
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        const leg = puff(m.wenge, -0.065, 0.065, -0.15, 0.15, -0.065, 0.065, { r: 0.008, swell: (u, v, s, n) => -0.012 * (0.5 - v / 2) * Math.hypot(n.x, n.z) });
        leg.position.set(sx * (w / 2 - 0.085), 0.15, sz * (d / 2 - 0.085));
        add(leg);
      }
    // Golden flower mats.
    for (const [x, z, r] of [[0.02, 0.28, 0.19], [-0.06, -0.02, 0.17], [0.08, -0.3, 0.19]]) {
      const petals = Array.from({ length: 64 }, (_, i) => {
        const a = (i / 64) * Math.PI * 2;
        const k = r * (0.86 + 0.14 * Math.abs(Math.cos(a * 5)));
        return [Math.cos(a) * k, Math.sin(a) * k];
      });
      const mat = plate(m.goldMat, petals, 0.003);
      mat.rotation.x = -Math.PI / 2;
      mat.position.set(x, 0.427 + z * 0.002, z);
      add(mat);
    }
    add(pottedPlant(m, -0.04, 0.43, 0.06, 0.25, { pot: m.creamPot, count: 20, upright: 0.8, tints: ['#e9a05c', '#f0c070', '#9fb357', '#d98a55', '#7f9c46'] }));
    const remote = puff(m.white, -0.024, 0.024, 0, 0.018, -0.075, 0.075, { r: 0.007 });
    remote.position.set(0.17, 0.44, 0.13);
    remote.rotation.y = 0.9;
    add(remote);
    // Bunch of flowers in paper.
    const bouquet = new THREE.Group();
    const paper = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.3, 9, 4, true), m.paper);
    paper.rotation.x = Math.PI;
    bouquet.add(paper);
    bouquet.add(cylinder(m.ribbon, 0, 0, -0.08, -0.05, 0.036, 0.045, 12));
    const heads = flowers(m, 0, -0.06, 0, 0.2, ['#c76a94', '#e9c84f', '#f3e5da', '#b85a86', '#f0b9c6'], m.paper);
    bouquet.add(heads);
    bouquet.position.set(0.05, 0.51, -0.27);
    bouquet.rotation.set(1.3, 0, 0.9);
    add(bouquet);
  },

  cabinet(add, w, d, m, item) {
    add(box(m.black, -w / 2 + 0.02, w / 2 - 0.02, 0, 0.06, -d / 2, d / 2 - 0.05));
    add(box(m.gloss, -w / 2, w / 2, 0.06, 0.78, -d / 2, d / 2 - 0.02));
    add(puff(m.quartz, -w / 2 - 0.02, w / 2 + 0.02, 0.78, 0.82, -d / 2, d / 2 + 0.02, { r: 0.008 }));
    for (const x of [-w / 4, 0, w / 4]) add(box(m.gap, x - 0.002, x + 0.002, 0.07, 0.77, d / 2 - 0.021, d / 2 - 0.018));
    for (const x of [-w / 4 - 0.045, -w / 4 + 0.045, w / 4 - 0.045, w / 4 + 0.045]) {
      add(puff(m.bronze, x - 0.008, x + 0.008, 0.5, 0.68, d / 2, d / 2 + 0.012, { r: 0.004 }));
      for (const y of [0.52, 0.66]) add(box(m.bronze, x - 0.006, x + 0.006, y - 0.006, y + 0.006, d / 2 - 0.02, d / 2 + 0.004));
    }
    add(item.face === 'E' ? flowers(m, 0, 0.82, 0, 0.27, ['#f0705f', '#f59a86', '#f7cdbd', '#ee8a78']) : pottedPlant(m, 0, 0.82, 0, 0.22));
  },

  console(add, w, d, m) {
    const rounded = (r, y0, y1, material, grow = 0) => {
      const [hw, hd] = [w / 2 + grow, d / 2 + grow];
      const s = new THREE.Shape();
      s.moveTo(-hw, -d / 2);
      s.lineTo(hw, -d / 2);
      s.lineTo(hw, hd - r);
      s.quadraticCurveTo(hw, hd, hw - r, hd);
      s.lineTo(-hw + r, hd);
      s.quadraticCurveTo(-hw, hd, -hw, hd - r);
      const mesh = new THREE.Mesh(new THREE.ExtrudeGeometry(s, { depth: y1 - y0, bevelEnabled: false, curveSegments: 14 }), material);
      mesh.rotation.x = Math.PI / 2;
      mesh.position.y = y1;
      return mesh;
    };
    add(rounded(0.22, 0, 0.05, m.black, -0.06));
    add(rounded(0.22, 0.05, 0.72, m.consoleRibs, -0.03));
    add(rounded(0.22, 0.72, 0.76, m.quartz));
    for (const x of [-0.27, 0, 0.27]) add(box(m.gap, x - 0.003, x + 0.003, 0.06, 0.71, d / 2 - 0.031, d / 2 - 0.027));
    // Golden candle holder with five glasses on curved arms.
    for (const [x, z] of [[-0.11, 0.02], [0, 0.07], [0.11, 0.02], [-0.05, -0.08], [0.06, -0.08]]) {
      add(tube(m.brass, [[0, 0.765, 0], [x * 0.5, 0.768, z * 0.5], [x * 1.05, 0.79, z * 1.05], [x, 0.83, z]], 0.005, 6));
      add(cylinder(m.brass, x, z, 0.83, 0.855, 0.016, 0.03, 16));
      add(cylinder(m.brass, x, z, 0.855, 0.868, 0.03, 0.022, 16));
      add(cylinder(m.amber, x, z, 0.868, 0.965, 0.02, 0.023, 16));
    }
  },

  shelf(add, w, d, m) {
    add(box(m.gloss, -w / 2, w / 2, 0, 0.92, -d / 2, d / 2));
    add(box(m.cream, -w / 2 - 0.01, w / 2 + 0.01, 0.92, 0.945, -d / 2, d / 2 + 0.01));
    add(box(m.gap, -w / 2, w / 2, 0.45, 0.453, d / 2, d / 2 + 0.002));
    for (const y of [1.32, 1.72]) add(box(m.cream, -w / 2, w / 2, y, y + 0.05, -d / 2, d / 2));
    add(pottedPlant(m, 0, 0.945, 0, 0.3, { pot: m.vase, count: 46 }));
  },

  bed(add, w, d, m) {
    add(box(m.black, -w / 2 + 0.05, w / 2 - 0.05, 0, 0.04, -d / 2 + 0.1, d / 2 - 0.05));
    add(puff(m.leather, -w / 2, w / 2, 0.04, 0.38, -d / 2 + 0.06, d / 2, { r: 0.025 }));
    add(puff(m.linen, -w / 2 + 0.03, w / 2 - 0.03, 0.36, 0.56, -d / 2 + 0.1, d / 2 - 0.03, { r: 0.06 }));
    add(bedspread(m.linen, w / 2 + 0.025, -d / 2 + 0.72, d / 2 + 0.025, 0.605, 0.3));
    // The top of the duvet is folded back.
    const fold = bedspread(m.linen, w / 2 + 0.035, 0, 0.44, 0.628, 0.24);
    fold.geometry.computeBoundingBox();
    const { position } = fold.geometry.attributes;
    for (let i = 0; i < position.count; i++) if (position.getZ(i) > 0.36) position.setXYZ(i, position.getX(i), Math.max(position.getY(i), 0.6 - Math.max(0, Math.abs(position.getX(i)) - w / 2 + 0.05) * 3.2), Math.min(position.getZ(i), 0.42));
    fold.geometry.computeVertexNormals();
    fold.position.z = -d / 2 + 0.56;
    add(fold);

    // Headboard: padded cream panels that meet at angles.
    const [low, high] = [0.34, 1.32];
    const panels = [
      [[0, 0], [0.21, 0], [0.23, 1], [0, 1]],
      [[0.21, 0], [0.34, 0], [0.42, 0.835], [0.23, 1]],
      [[0.34, 0], [1, 0], [1, 0.33], [0.42, 0.835]],
      [[0.23, 1], [0.42, 0.835], [0.46, 1]],
      [[0.46, 1], [0.42, 0.835], [0.7, 0.59], [0.71, 1]],
      [[0.71, 1], [0.7, 0.59], [1, 0.33], [1, 1]],
    ];
    add(box(m.seam, -w / 2 + 0.01, w / 2 - 0.01, 0.1, high - 0.01, -d / 2, -d / 2 + 0.05));
    for (const panel of panels) {
      const pad = plate(m.leather, panel.map(([u, v]) => [(u - 0.5) * w, low + v * (high - low)]), 0.06, { corner: 0.012, bevel: 0.02 });
      pad.position.z = -d / 2 + 0.04;
      add(pad);
    }
    add(pillow(m.linen, 0.7, 0.46, 0.2, -0.43, 0.76, -d / 2 + 0.3, -0.75, 0, 0.03));
    add(pillow(m.linen, 0.7, 0.46, 0.2, 0.43, 0.76, -d / 2 + 0.3, -0.75, 0, -0.03));
    add(pillow(m.teal, 0.42, 0.42, 0.14, 0.06, 0.82, -d / 2 + 0.47, -0.6, 0.1, 0.32));
    add(pillow(m.leafPrint, 0.42, 0.34, 0.14, -0.09, 0.77, -d / 2 + 0.58, -0.75, -0.1, 0.42));
  },

  nightstand(add, w, d, m) {
    for (const x of [-w / 2, w / 2 - 0.02]) add(puff(m.redWood, x, x + 0.02, 0, 0.58, -d / 2, d / 2, { r: 0.006 }));
    for (const y of [0.07, 0.29, 0.5]) add(box(m.redWood, -w / 2 + 0.02, w / 2 - 0.02, y, y + 0.02, -d / 2, d / 2 - 0.01));
    add(box(m.redWood, -w / 2 + 0.02, w / 2 - 0.02, 0, 0.07, d / 2 - 0.04, d / 2 - 0.02));
    add(box(m.redWood, -w / 2, w / 2, 0.02, 0.62, -d / 2, -d / 2 + 0.015));
    add(pottedPlant(m, 0.03, 0.52, -0.03, 0.3, { tints: ['#ffffff', '#d9f3a8', '#b7e07e'] }));
    add(puff(m.black, -0.15, -0.11, 0.52, 0.535, -0.02, 0.13, { r: 0.006 }));
    add(cylinder(m.steel, -0.05, 0.02, 0.31, 0.35, 0.05));
  },

  wardrobe(add, w, d, m) {
    // Seen from the front: lit shelves on the window side, two doors on the other.
    const s = w / 2 - 0.32;
    add(box(m.mahogany, -w / 2, s, 0, 2.5, -d / 2, d / 2));
    for (const y of [0.9]) add(box(m.gap, -w / 2, s, y, y + 0.004, d / 2, d / 2 + 0.001));
    add(box(m.gap, (s - w / 2) / 2 - 0.003, (s - w / 2) / 2 + 0.003, 0.02, 2.48, d / 2, d / 2 + 0.001));
    add(box(m.mahogany, s, w / 2, 0, 0.75, -d / 2, d / 2));
    add(box(m.gloss, s, w / 2, 0.75, 2.5, -d / 2, -d / 2 + 0.03));
    add(box(m.mahogany, w / 2 - 0.02, w / 2, 0.75, 2.5, -d / 2, d / 2));
    for (const y of [0.75, 1.18, 1.61, 2.04, 2.47]) {
      add(box(m.mahogany, s, w / 2, y, y + 0.025, -d / 2, d / 2));
      if (y > 0.8) add(box(m.warmGlow, s + 0.02, w / 2 - 0.03, y - 0.012, y, -d / 2 + 0.04, -d / 2 + 0.08));
    }
  },

  tvUnit(add, w, d, m) {
    add(box(m.black, -w / 2 + 0.03, w / 2 - 0.03, 0, 0.08, -d / 2, d / 2 - 0.05));
    add(box(m.redWood, -w / 2, w / 2, 0.08, 0.49, -d / 2, d / 2 - 0.005));
    add(puff(m.redWood, -w / 2 - 0.015, w / 2 + 0.015, 0.495, 0.525, -d / 2, d / 2 + 0.02, { r: 0.005 }));
    for (const x of [-w / 6, w / 6]) add(box(m.gap, x - 0.003, x + 0.003, 0.08, 0.49, d / 2 - 0.006, d / 2 - 0.003));
    add(pottedPlant(m, -w / 2 + 0.24, 0.525, 0, 0.32, { tints: ['#e7f2dc', '#9dbb93', '#f6f9ee', '#6d9a68'] }));
    add(pottedPlant(m, w / 2 - 0.24, 0.525, 0, 0.32, { tints: ['#ffffff', '#d5f59a', '#a9dd6a'] }));
  },

  vanity(add, w, d, m) {
    add(box(m.walnut, -w / 2 + 0.03, w / 2 - 0.03, 0.24, 0.76, -d / 2, d / 2 - 0.03));
    add(box(m.gap, -0.003, 0.003, 0.24, 0.76, d / 2 - 0.031, d / 2 - 0.028));
    add(box(m.gap, -w / 2 + 0.05, w / 2 - 0.05, 0.76, 0.785, -d / 2, d / 2 - 0.06));
    add(puff(m.quartz, -w / 2, w / 2, 0.785, 0.835, -d / 2, d / 2, { r: 0.006 }));
    const bowl = basin(m.ceramic, 0.56, 0.37, 0.15);
    bowl.position.set(0, 0.835, 0.03);
    add(bowl);
    add(cylinder(m.chrome, 0, 0.03, 0.85, 0.853, 0.02));
    // Shampoo and soap.
    add(cylinder(m.black, 0.33, -0.12, 0.835, 0.99, 0.03, 0.027));
    add(cylinder(m.black, 0.33, -0.12, 0.99, 1.03, 0.008));
    add(box(m.ribbon, 0.305, 0.355, 0.9, 0.95, -0.092, -0.089));
    add(cylinder(m.ceramic, 0.41, -0.05, 0.835, 0.95, 0.03, 0.028));
    add(cylinder(m.redWood, 0.41, -0.05, 0.95, 0.965, 0.016));
    add(cylinder(m.white, 0.41, -0.05, 0.965, 1.0, 0.007));
  },

  cupboards(add, w, d, m) {
    add(box(m.black, -w / 2, w / 2, 0, 0.07, -d / 2, d / 2 - 0.03));
    add(box(m.walnut, -w / 2, w / 2, 0.07, 2.4, -d / 2, d / 2));
    const n = Math.round(w / 0.42);
    for (let i = 1; i < n; i++) add(box(m.gap, -w / 2 + (i * w) / n - 0.0025, -w / 2 + (i * w) / n + 0.0025, 0.07, 2.4, d / 2, d / 2 + 0.002));
    add(box(m.gap, -w / 2, w / 2, 1.97, 1.975, d / 2, d / 2 + 0.002));
    for (let i = 1; i <= n; i += 2)
      for (const side of i === n ? [-0.05] : [-0.05, 0.05]) {
        const x = -w / 2 + (i * w) / n + side;
        add(puff(m.black, x - 0.011, x + 0.011, 0.95, 1.45, d / 2 + 0.018, d / 2 + 0.032, { r: 0.006 }));
        for (const y of [0.99, 1.41]) add(box(m.black, x - 0.008, x + 0.008, y - 0.01, y + 0.01, d / 2, d / 2 + 0.02));
      }
  },

  wc(add, w, d, m) {
    add(puff(m.ceramic, -0.18, 0.18, 0.1, 0.4, -d / 2, d / 2, { r: 0.03, step: 0.05, swell: (u, v, s, n) => -0.05 * (0.5 - v / 2) ** 1.5 * Math.max(0, n.z) - 0.015 * (0.5 - v / 2) * Math.abs(n.x) }));
    add(puff(m.ceramic, -0.185, 0.185, 0.402, 0.418, -d / 2 + 0.07, d / 2 + 0.008, { r: 0.007 }));
    add(puff(m.ceramic, -0.188, 0.188, 0.421, 0.44, -d / 2 + 0.05, d / 2 + 0.012, { r: 0.009 }));
    add(puff(m.ceramic, -0.188, 0.188, 0.415, 0.475, -d / 2 + 0.02, -d / 2 + 0.09, { r: 0.028 }));
  },

  chair(add, w, d, m) {
    // Moulded shell: high at the back, sweeping down into the arms.
    const around = 44;
    const up = 12;
    const positions = [];
    const uvs = [];
    const index = [];
    const rows = up * 2 + 3;
    for (let i = 0; i <= around; i++) {
      const f = (i / around) * 2 - 1;
      const a = f * 2.25;
      const back = THREE.MathUtils.smoothstep(Math.cos(a), 0.05, 0.72);
      const high = 0.075 + 0.36 * back + 0.03 * (1 - Math.abs(f));
      for (let j = 0; j < rows; j++) {
        const inside = j > up + 1;
        const t = j <= up ? j / up : inside ? (rows - 1 - j) / up : 1.045;
        const v = Math.min(t, 1);
        const thick = t > 1 ? 0 : inside ? -0.018 : 0.018;
        const r = 0.17 + 0.085 * Math.sqrt(v) + thick;
        const narrow = 1 - 0.1 * back * v * v;
        positions.push(Math.sin(a) * r * 1.05 * narrow, 0.42 + high * t, -Math.cos(a) * r - 0.1 * back * v * v);
        uvs.push(f, t);
      }
    }
    for (let i = 0; i < around; i++)
      for (let j = 0; j < rows - 1; j++) {
        const q = i * rows + j;
        index.push(q, q + 1, q + rows, q + 1, q + rows + 1, q + rows);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setIndex(index);
    g.computeVertexNormals();
    add(new THREE.Mesh(g, m.blueVelvet));
    const under = cylinder(m.blueVelvet, 0, 0.01, 0.37, 0.44, 0.11, 0.195, 36);
    add(under);
    const seat = new THREE.Mesh(new THREE.SphereGeometry(0.215, 36, 14), m.blueVelvet);
    seat.scale.set(1.02, 0.24, 1.04);
    seat.position.set(0, 0.455, 0.035);
    add(seat);
    add(cylinder(m.black, 0, 0, 0.3, 0.38, 0.028));
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) add(tube(m.black, [[sx * 0.01, 0.34, sz * 0.01], [sx * 0.09, 0.24, sz * 0.09], [sx * 0.21, 0.008, sz * 0.21]], 0.012, 6));
  },

  roundTable(add, w, d, m) {
    // Two curved metal sheets around a dark core, open between them.
    const r = w * 0.35;
    for (const start of [0.25, Math.PI + 0.25]) {
      for (const k of [1, 0.965]) {
        const sheet = new THREE.Mesh(new THREE.CylinderGeometry(r * k, r * k, 0.42, 30, 1, true, start, Math.PI - 0.5), m.bronzeSheet);
        sheet.position.y = 0.21;
        add(sheet);
      }
    }
    add(cylinder(m.black, 0, 0, 0, 0.42, r * 0.55));
    add(cylinder(m.black, 0, 0, 0, 0.012, r * 1.02));
    add(cylinder(m.marbleTop, 0, 0, 0.42, 0.438, w / 2, w / 2, 48));
    const remote = puff(m.black, -0.022, 0.022, 0.438, 0.455, -0.075, 0.075, { r: 0.007 });
    remote.rotation.y = 1.1;
    add(remote);
  },

  planter(add, w, d, m) {
    add(box(m.graniteJoints, -w / 2, w / 2, 0, 0.47, d / 2 - 0.08, d / 2));
    add(box(m.granite, -w / 2, w / 2, 0.47, 0.5, d / 2 - 0.1, d / 2 + 0.015));
    add(box(m.granite, -w / 2, w / 2, 0, 0.36, -d / 2 + 0.05, d / 2 - 0.08));
    add(box(m.soil, -w / 2, w / 2, 0.36, 0.42, -d / 2 + 0.05, d / 2 - 0.08));
    for (const [i, x] of [-0.42, -0.14, 0.15, 0.43].entries()) add(palm(m, x, 0.42, (i % 2) * 0.1 - 0.05, 0.95 + (i % 3) * 0.14, i * 1.3));
  },
};

// Drawn from its outline: back and arms along the right-hand wall, chaise at the window end.
function cornerSofa(outline, m) {
  const xs = outline.map((p) => p[0]);
  const zs = outline.map((p) => p[1]);
  const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  const front = x1 - 0.95;
  const sofa = new THREE.Group();
  const add = (o) => (sofa.add(o), o);
  add(puff(m.sofa, front + 0.05, x1 - 0.05, 0.06, 0.34, z0 + 0.1, z1 - 0.1, { r: 0.03 }));
  for (const z of [z0 + 0.12, z1 - 0.16]) for (const x of [front + 0.1, x1 - 0.14]) add(box(m.black, x, x + 0.08, 0, 0.06, z, z + 0.05));
  // Chaise: a block in front of the first seat, with its own cushion.
  add(puff(m.sofa, x0 + 0.03, front + 0.06, 0.06, 0.33, z0 + 0.1, z0 + 0.92, { r: 0.03 }));
  for (const z of [z0 + 0.14, z0 + 0.82]) add(box(m.black, x0 + 0.08, x0 + 0.16, 0, 0.06, z, z + 0.05));
  add(puff(m.sofa, x0, front + 0.02, 0.31, 0.475, z0 + 0.08, z0 + 0.94, { r: 0.055, swell: crown(0.022) }));

  const start = z0 + 0.25;
  const step = (z1 - 0.25 - start) / 4;
  for (let i = 0; i < 4; i++) {
    const [a, b] = [start + i * step, start + (i + 1) * step];
    add(puff(m.sofa, front, x1 - 0.28, 0.31, 0.475, a + 0.002, b - 0.002, { r: 0.05, swell: crown(0.022) }));
    // Back cushion: a fold below the headrest, both parts full.
    const back = puff(m.sofa, -0.13, 0.13, 0, 0.6, -step / 2 + 0.002, step / 2 - 0.002, {
      r: 0.07,
      step: 0.035,
      swell: (u, v, w, n) => {
        const side = 1 - w ** 4;
        if (n.x > -0.3) return 0.015 * Math.max(0, n.y) * (1 - w * w);
        const lower = 0.035 * Math.max(0, 1 - ((v + 0.3) / 0.6) ** 2);
        const upper = 0.05 * Math.max(0, 1 - ((v - 0.66) / 0.36) ** 2);
        const pleat = 0.006 * bump(v, 0.3, 0.1) * Math.sin(w * 14);
        return (lower + upper - 0.035 * bump(v, 0.3, 0.07) * (1 - w ** 8) + pleat) * side;
      },
    });
    back.position.set(x1 - 0.22, 0.4, (a + b) / 2);
    back.rotation.z = -0.15;
    add(back);
    const twist = [0.03, 0.26, -0.05, 0.04][i];
    add(pillow(m.salmonFeather, 0.4, 0.4, 0.16, x1 - 0.47, 0.675, (a + b) / 2 + 0.01, -0.3, -Math.PI / 2, twist));
  }
  add(puff(m.sofa, x1 - 0.14, x1 - 0.03, 0.1, 0.8, z0 + 0.1, z1 - 0.1, { r: 0.05 }));
  // Arms: a side panel and a big roll that droops over the front.
  for (const [z, out] of [[z0 + 0.13, -1], [z1 - 0.13, 1]]) {
    add(puff(m.sofa, front + 0.04, x1 - 0.05, 0.07, 0.54, z - 0.11, z + 0.11, { r: 0.04, swell: (u, v, w, n) => (n.z * out > 0 ? 0.012 * (v + 1) : 0) }));
    const roll = puff(m.sofa, -0.47, 0.47, -0.105, 0.105, -0.145, 0.145, { r: 0.1, step: 0.05, swell: (u, v, w, n) => 0.012 * (1 - u * u) - 0.02 * bump(u, 0.95, 0.3) });
    const { position } = roll.geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      const t = Math.max(0, -position.getX(i) - 0.1) / 0.37;
      position.setY(i, position.getY(i) - 0.06 * t * t);
    }
    roll.geometry.computeVertexNormals();
    roll.position.set(front + 0.43, 0.6, z + out * 0.005);
    roll.rotation.z = 0.07;
    add(roll);
  }
  return sofa;
}

// Corner unit with an angled front: small fridge at the bottom, open shelves, closed top.
// The outline runs back left, back right, front right, front left; the last two points are the angled front.
function cornerFridge(outline, m) {
  const [[x0, z0], [x1], right, left] = outline;
  const unit = new THREE.Group();
  const shape = new THREE.Shape(outline.map(([x, z]) => new THREE.Vector2(x, z)));
  const slab = (y0, y1, material = m.walnut) => {
    const mesh = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: y1 - y0, bevelEnabled: false }), material);
    mesh.rotation.x = Math.PI / 2;
    mesh.position.y = y1;
    unit.add(mesh);
  };
  slab(0, 0.13);
  for (const y of [0.74, 1.05, 1.36, 1.67]) slab(y, y + 0.03);
  slab(1.98, 2.4);
  unit.add(box(m.walnut, x0, x1, 0.1, 1.98, z0, z0 + 0.02));
  unit.add(box(m.walnut, x1 - 0.02, x1, 0.1, 1.98, z0, right[1]));
  unit.add(box(m.walnut, x0, x0 + 0.02, 0.1, 1.98, z0, left[1]));
  // Things on the shelves: a can and a rolled towel.
  unit.add(cylinder(m.violet, x0 + 0.42, z0 + 0.2, 1.08, 1.26, 0.025));
  const towel = cylinder(m.teal, 0, 0, -0.11, 0.11, 0.055);
  towel.rotation.z = Math.PI / 2;
  towel.position.set(x0 + 0.4, 0.825, z0 + 0.18);
  unit.add(towel);

  const fridge = new THREE.Group();
  fridge.add(puff(m.black, -0.24, 0.24, 0.13, 0.68, -0.28, 0, { r: 0.012 }));
  fridge.add(box(m.fridgeGlow, -0.195, 0.195, 0.18, 0.62, 0, 0.004));
  for (const y of [0.3, 0.42]) for (let i = 0; i < 2; i++) fridge.add(box(m.steel, -0.18, 0.18, y + i * 0.03, y + i * 0.03 + 0.004, 0.004, 0.008));
  fridge.position.set((left[0] + right[0]) / 2, 0, (left[1] + right[1]) / 2);
  fridge.rotation.y = -Math.atan2(right[1] - left[1], right[0] - left[0]);
  unit.add(fridge);
  return unit;
}

export function addFurniture({ layout, rooms, m, find }) {
  for (const item of layout.items) {
    if (item.type === 'sofaL') {
      rooms[item.room].add(cornerSofa(item.outline, m));
      continue;
    }
    if (item.type === 'cornerFridge') {
      rooms[item.room].add(cornerFridge(item.outline, m));
      continue;
    }
    const [x, y, rw, rh] = item.rect ?? [item.circle[0] - item.circle[2], item.circle[1] - item.circle[2], item.circle[2] * 2, item.circle[2] * 2];
    const horizontal = item.face === 'N' || item.face === 'S';

    if (item.type === 'ac') {
      const wall = horizontal ? find(item.room, true, y + rh, x + rw / 2) : find(item.room, false, x + rw, y + rh / 2);
      const w = horizontal ? rw : rh;
      const ac = new THREE.Group();
      ac.add(puff(m.white, -w / 2, w / 2, 0, 0.28, 0.01, 0.215, { r: 0.035, step: 0.05, swell: (u, v, s, n) => -0.05 * Math.max(0, n.z) * Math.max(0, -v) ** 2 }));
      ac.add(box(m.black, -w / 2 + 0.05, w / 2 - 0.05, 0.012, 0.04, 0.12, 0.178));
      ac.add(box(m.steel, -w / 2 + 0.04, w / 2 - 0.04, 0.075, 0.078, 0.2, 0.213));
      ac.add(box(m.leaf, w / 2 - 0.09, w / 2 - 0.05, 0.16, 0.22, 0.214, 0.217));
      wall.hang(ac, (horizontal ? x : y) + w / 2, 2.16, 0);
      continue;
    }
    const build = pieces[item.type];
    if (!build) continue; // The water wall is built separately; the shower is fittings on the walls.

    const group = new THREE.Group();
    build((o) => group.add(o), horizontal ? rw : rh, horizontal ? rh : rw, m, item);
    group.position.set(x + rw / 2, 0, y + rh / 2);
    group.rotation.y = TURN[item.face];
    rooms[item.room].add(group);
  }
}
