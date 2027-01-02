// Furniture for each item type in layout.json.
// Pieces are built facing +z, w wide and d deep around their own centre, then turned to face the right way.
import * as THREE from 'three';
import { box, cushion, cylinder, palm, pottedPlant, soft } from './shapes.js';

const TURN = { S: 0, E: Math.PI / 2, N: Math.PI, W: -Math.PI / 2 };
const NORMAL = { S: [0, 1], E: [1, 0], N: [0, -1], W: [-1, 0] };

const pieces = {
  sofaBed(add, w, d, m) {
    add(soft(m.sofaBed, -w / 2, w / 2, 0.16, 0.34, -d / 2 + 0.12, d / 2));
    add(soft(m.sofaBed, -w / 2 - 0.02, w / 2 + 0.02, 0.32, 0.45, -d / 2 + 0.14, d / 2 + 0.03));
    const back = soft(m.sofaBed, -w / 2, w / 2, 0, 0.62, -0.08, 0.08);
    back.position.set(0, 0.68, -d / 2 + 0.16);
    back.rotation.x = -0.3;
    add(back);
    for (const x of [-w / 2 + 0.15, w / 2 - 0.15]) for (const z of [-d / 2 + 0.2, d / 2 - 0.12]) add(cylinder(m.chrome, x, z, 0, 0.18, 0.02));
    [[m.teal, -0.55, 0.3], [m.salmon, 0, 0.05], [m.teal, 0.5, -0.3]].forEach(([c, x, r]) => add(cushion(c, 0.36, x, 0.63, -d / 2 + 0.38, -0.35, 0, r)));
  },

  coffeeTable(add, w, d, m) {
    add(box(m.walnut, -w / 2, w / 2, 0.3, 0.4, -d / 2, d / 2));
    add(box(m.blackGlass, -w / 2 + 0.04, w / 2 - 0.04, 0.4, 0.412, -d / 2 + 0.04, d / 2 - 0.04));
    for (const x of [-w / 2 + 0.07, w / 2 - 0.07]) for (const z of [-d / 2 + 0.07, d / 2 - 0.07]) add(box(m.walnut, x - 0.055, x + 0.055, 0, 0.3, z - 0.055, z + 0.055));
    add(cylinder(m.brass, 0.02, 0.15, 0.412, 0.42, 0.17));
    add(cylinder(m.brass, -0.03, -0.2, 0.412, 0.42, 0.15));
    add(pottedPlant(m, 0, 0.42, -0.05, 0.26));
  },

  cabinet(add, w, d, m) {
    add(box(m.gloss, -w / 2, w / 2, 0.05, 0.78, -d / 2, d / 2 - 0.02));
    add(box(m.quartz, -w / 2 - 0.01, w / 2 + 0.01, 0.78, 0.82, -d / 2, d / 2 + 0.01));
    for (const x of [-w / 4 - 0.1, -w / 4 + 0.1, w / 4 - 0.1, w / 4 + 0.1]) add(box(m.bronze, x - 0.012, x + 0.012, 0.52, 0.68, d / 2 - 0.02, d / 2 + 0.005));
    add(pottedPlant(m, 0, 0.82, 0, 0.3));
  },

  console(add, w, d, m) {
    const rounded = (r, y0, y1, material) => {
      const s = new THREE.Shape();
      s.moveTo(-w / 2, -d / 2);
      s.lineTo(w / 2, -d / 2);
      s.lineTo(w / 2, d / 2 - r);
      s.quadraticCurveTo(w / 2, d / 2, w / 2 - r, d / 2);
      s.lineTo(-w / 2 + r, d / 2);
      s.quadraticCurveTo(-w / 2, d / 2, -w / 2, d / 2 - r);
      const mesh = new THREE.Mesh(new THREE.ExtrudeGeometry(s, { depth: y1 - y0, bevelEnabled: false, curveSegments: 10 }), material);
      mesh.rotation.x = Math.PI / 2;
      mesh.position.y = y1;
      return mesh;
    };
    const body = rounded(0.22, 0.03, 0.7, m.greyRibs);
    body.scale.set(0.95, 0.95, 1);
    add(body);
    add(rounded(0.22, 0.7, 0.74, m.quartz));
    for (const [x, z] of [[-0.1, 0], [0, 0.06], [0.1, 0], [0, -0.07]]) {
      add(cylinder(m.brass, x, z, 0.74, 0.84, 0.03, 0.045));
      add(cylinder(m.brass, x, z, 0.84, 0.96, 0.03));
    }
  },

  shelf(add, w, d, m) {
    add(box(m.gloss, -w / 2, w / 2, 0, 0.9, -d / 2, d / 2));
    for (const y of [1.3, 1.7]) add(box(m.gloss, -w / 2, w / 2, y, y + 0.05, -d / 2, d / 2));
    add(pottedPlant(m, 0, 0.9, 0, 0.34));
  },

  bed(add, w, d, m) {
    add(soft(m.leather, -w / 2, w / 2, 0.04, 0.36, -d / 2 + 0.08, d / 2, 0.03));
    add(soft(m.white, -w / 2 + 0.03, w / 2 - 0.03, 0.34, 0.52, -d / 2 + 0.1, d / 2 - 0.03));
    // Duvet hangs over the sides and foot.
    add(soft(m.linen, -w / 2 - 0.03, w / 2 + 0.03, 0.26, 0.6, -d / 2 + 0.62, d / 2 + 0.03, 0.09));
    add(soft(m.linen, -w / 2 - 0.02, w / 2 + 0.02, 0.56, 0.645, -d / 2 + 0.58, -d / 2 + 0.95, 0.04));
    // Headboard with stitched lines at angles.
    add(soft(m.leather, -w / 2, w / 2, 0.3, 1.3, -d / 2, -d / 2 + 0.1, 0.03));
    const seams = [[-0.88, 1.28, -0.3, 0.55], [-0.5, 0.9, -0.2, 1.28], [-0.35, 1.28, 0.3, 0.55], [0.05, 0.93, 0.87, 1.15], [0.35, 1.28, 0.55, 0.55]];
    for (const [x0, y0, x1, y1] of seams) {
      const seam = new THREE.Mesh(new THREE.BoxGeometry(Math.hypot(x1 - x0, y1 - y0), 0.01, 0.008), m.seam);
      seam.position.set((x0 + x1) / 2, (y0 + y1) / 2, -d / 2 + 0.1);
      seam.rotation.z = Math.atan2(y1 - y0, x1 - x0);
      add(seam);
    }
    for (const x of [-0.43, 0.43]) {
      const pillow = soft(m.linen, -0.34, 0.34, 0, 0.17, -0.22, 0.22, 0.08);
      pillow.position.set(x, 0.66, -d / 2 + 0.36);
      pillow.rotation.x = 0.45;
      add(pillow);
    }
    add(cushion(m.sage, 0.36, -0.12, 0.76, -d / 2 + 0.55, -0.5, 0.1, 0.5));
    add(cushion(m.sage, 0.34, 0.2, 0.75, -d / 2 + 0.58, -0.5, -0.1, 0.25));
  },

  nightstand(add, w, d, m) {
    for (const x of [-w / 2, w / 2 - 0.025]) add(box(m.redWood, x, x + 0.025, 0, 0.58, -d / 2, d / 2));
    for (const y of [0.06, 0.28, 0.5]) add(box(m.redWood, -w / 2, w / 2, y, y + 0.025, -d / 2, d / 2));
    add(box(m.redWood, -w / 2, w / 2, 0.06, 0.58, -d / 2, -d / 2 + 0.015));
    add(pottedPlant(m, 0, 0.525, 0, 0.36));
  },

  wardrobe(add, w, d, m) {
    // Seen from the front: lit shelves on the window side, two doors on the other.
    const s = w / 2 - 0.32;
    add(box(m.mahogany, -w / 2, s, 0, 2.5, -d / 2, d / 2));
    add(box(m.warmGlow, (s - w / 2) / 2 - 0.004, (s - w / 2) / 2 + 0.004, 0.75, 2.45, d / 2, d / 2 + 0.003));
    add(box(m.mahogany, s, w / 2, 0, 0.75, -d / 2, d / 2));
    add(box(m.gloss, s, w / 2, 0.75, 2.5, -d / 2, -d / 2 + 0.03));
    add(box(m.mahogany, w / 2 - 0.02, w / 2, 0.75, 2.5, -d / 2, d / 2));
    for (const y of [0.75, 1.18, 1.61, 2.04, 2.47]) {
      add(box(m.mahogany, s, w / 2, y, y + 0.025, -d / 2, d / 2));
      if (y > 0.8) add(box(m.warmGlow, s + 0.02, w / 2 - 0.03, y - 0.012, y, -d / 2 + 0.04, -d / 2 + 0.08));
    }
  },

  tvUnit(add, w, d, m) {
    add(box(m.redWood, -w / 2, w / 2, 0.12, 0.5, -d / 2, d / 2));
    add(box(m.redWood, -w / 2 - 0.01, w / 2 + 0.01, 0.5, 0.53, -d / 2, d / 2 + 0.015));
    for (const x of [-w / 6, w / 6]) add(box(m.black, x - 0.004, x + 0.004, 0.13, 0.49, d / 2, d / 2 + 0.003));
    for (const x of [-w / 2 + 0.25, w / 2 - 0.25]) add(pottedPlant(m, x, 0.53, 0, 0.36));
  },

  vanity(add, w, d, m) {
    add(box(m.walnut, -w / 2 + 0.03, w / 2 - 0.03, 0.22, 0.78, -d / 2, d / 2 - 0.03));
    add(box(m.quartz, -w / 2, w / 2, 0.78, 0.83, -d / 2, d / 2));
    const basin = new THREE.Mesh(
      new THREE.LatheGeometry([[0, 0.02], [0.17, 0.02], [0.2, 0.15], [0.215, 0.15], [0.19, 0], [0, 0]].map((p) => new THREE.Vector2(...p)).reverse(), 40),
      m.ceramic,
    );
    basin.scale.x = 1.35;
    basin.position.set(0, 0.83, 0.02);
    add(basin);
    add(cylinder(m.black, -w / 2 + 0.14, -0.1, 0.83, 1.02, 0.03));
    add(cylinder(m.white, -w / 2 + 0.24, -0.06, 0.83, 0.98, 0.03));
  },

  cupboards(add, w, d, m) {
    add(box(m.walnut, -w / 2, w / 2, 0.05, 2.4, -d / 2, d / 2));
    const n = Math.round(w / 0.4);
    for (let i = 1; i < n; i++) add(box(m.black, -w / 2 + (i * w) / n - 0.003, -w / 2 + (i * w) / n + 0.003, 0.06, 2.4, d / 2, d / 2 + 0.003));
    add(box(m.black, -w / 2, w / 2, 1.97, 1.976, d / 2, d / 2 + 0.003));
    for (let i = 1; i <= n; i += 2) for (const side of i === n ? [-0.05] : [-0.05, 0.05]) {
      const x = -w / 2 + (i * w) / n + side;
      add(box(m.black, x - 0.01, x + 0.01, 0.95, 1.35, d / 2, d / 2 + 0.03));
    }
  },

  wc(add, w, d, m) {
    add(soft(m.ceramic, -0.18, 0.18, 0.1, 0.4, -d / 2, d / 2, 0.04));
    add(soft(m.ceramic, -0.185, 0.185, 0.4, 0.435, -d / 2 + 0.03, d / 2 + 0.01, 0.015));
  },

  chair(add, w, d, m) {
    add(soft(m.blueVelvet, -0.24, 0.24, 0.42, 0.52, -0.22, 0.24, 0.05));
    const back = soft(m.blueVelvet, -0.23, 0.23, 0, 0.46, -0.04, 0.04, 0.04);
    back.position.set(0, 0.7, -0.24);
    back.rotation.x = -0.18;
    add(back);
    for (const side of [-1, 1]) {
      const arm = soft(m.blueVelvet, -0.03, 0.03, 0, 0.18, -0.18, 0.14, 0.03);
      arm.position.set(side * 0.23, 0.56, -0.08);
      arm.rotation.z = side * -0.15;
      add(arm);
      for (const z of [-1, 1]) {
        const leg = cylinder(m.black, 0, 0, 0, 0.46, 0.011, 0.016);
        leg.position.set(side * 0.12, 0.215, z * 0.12);
        leg.rotation.set(z * -0.42, 0, side * 0.42);
        add(leg);
      }
    }
  },

  roundTable(add, w, d, m) {
    add(cylinder(m.bronze, 0, 0, 0, 0.42, w * 0.34));
    add(cylinder(m.marbleTop, 0, 0, 0.42, 0.45, w / 2));
  },

  planter(add, w, d, m) {
    add(box(m.granite, -w / 2, w / 2, 0, 0.45, d / 2 - 0.08, d / 2));
    add(box(m.soil, -w / 2, w / 2, 0, 0.4, -d / 2 + 0.05, d / 2 - 0.08));
    for (const [i, x] of [-0.42, -0.14, 0.15, 0.43].entries()) add(palm(m, x, 0.4, (i % 2) * 0.1 - 0.05, 0.95 + (i % 3) * 0.14, i * 1.3));
  },
};

// Drawn from its outline: back and arms along the right-hand wall, chaise at the window end.
function cornerSofa(outline, m) {
  const xs = outline.map((p) => p[0]);
  const zs = outline.map((p) => p[1]);
  const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  const front = x1 - 0.93;
  const sofa = new THREE.Group();
  const add = (o) => sofa.add(o);
  add(soft(m.sofa, front, x1 - 0.04, 0.06, 0.32, z0, z1));
  add(soft(m.sofa, x0, front + 0.1, 0.06, 0.32, z0 + 0.05, z0 + 0.85));
  add(soft(m.sofa, x0, x1 - 0.3, 0.3, 0.46, z0 + 0.24, z0 + 0.86));
  const n = 4;
  const start = z0 + 0.24;
  const step = (z1 - 0.26 - start) / n;
  for (let i = 0; i < n; i++) {
    const [a, b] = [start + i * step, start + (i + 1) * step];
    if (i) add(soft(m.sofa, front - 0.02, x1 - 0.3, 0.3, 0.46, a, b));
    const back = soft(m.sofa, x1 - 0.34, x1 - 0.06, 0.4, 0.95, a + 0.01, b - 0.01, 0.1);
    back.rotation.z = -0.1;
    add(back);
    add(cushion(m.salmon, 0.38, x1 - 0.46, 0.63, (a + b) / 2, -0.3, -Math.PI / 2, i % 2 ? 0.12 : -0.1));
  }
  add(soft(m.sofa, front, x1 - 0.06, 0.1, 0.62, z1 - 0.27, z1, 0.1));
  add(soft(m.sofa, front, x1 - 0.06, 0.1, 0.62, z0, z0 + 0.25, 0.1));
  return sofa;
}

// Corner unit with an angled front: small fridge at the bottom, open shelves, closed top.
// The outline runs back left, back right, front right, front left; the last two points are the angled front.
function cornerFridge(outline, m) {
  const [[x0, z0], [x1], right, left] = outline;
  const unit = new THREE.Group();
  const shape = new THREE.Shape(outline.map(([x, z]) => new THREE.Vector2(x, z)));
  const slab = (y0, y1) => {
    const mesh = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: y1 - y0, bevelEnabled: false }), m.walnut);
    mesh.rotation.x = Math.PI / 2;
    mesh.position.y = y1;
    unit.add(mesh);
  };
  slab(0, 0.1);
  for (const y of [0.7, 1.02, 1.34, 1.66]) slab(y, y + 0.03);
  slab(1.98, 2.4);
  unit.add(box(m.walnut, x0, x1, 0.1, 1.98, z0, z0 + 0.02));
  unit.add(box(m.walnut, x1 - 0.02, x1, 0.1, 1.98, z0, right[1]));
  unit.add(box(m.walnut, x0, x0 + 0.02, 0.1, 1.98, z0, left[1]));

  const fridge = new THREE.Group();
  fridge.add(box(m.black, -0.24, 0.24, 0.1, 0.66, -0.26, 0));
  fridge.add(box(m.fridgeGlow, -0.19, 0.19, 0.16, 0.6, 0, 0.005));
  fridge.position.set((left[0] + right[0]) / 2, 0, (left[1] + right[1]) / 2);
  fridge.rotation.y = -Math.atan2(right[1] - left[1], right[0] - left[0]);
  unit.add(fridge);
  return unit;
}

export function addFurniture({ layout, house, m, find, tall }) {
  for (const item of layout.items) {
    if (item.type === 'sofaL') {
      house.add(cornerSofa(item.outline, m));
      continue;
    }
    if (item.type === 'cornerFridge') {
      const group = cornerFridge(item.outline, m);
      house.add(group);
      tall.push({ group, room: item.room, normal: NORMAL[item.face], x: item.at[0], z: item.at[1], scale: 1, low: 0.3 });
      continue;
    }
    const [x, y, rw, rh] = item.rect ?? [item.circle[0] - item.circle[2], item.circle[1] - item.circle[2], item.circle[2] * 2, item.circle[2] * 2];
    const horizontal = item.face === 'N' || item.face === 'S';

    if (item.type === 'ac') {
      const wall = horizontal ? find(item.room, true, y + rh, x + rw / 2) : find(item.room, false, x + rw, y + rh / 2);
      const from = horizontal ? x : y;
      const to = from + (horizontal ? rw : rh);
      wall.add(m.white, from, to, 2.15, 2.43, 0.01, 0.22);
      wall.add(m.black, from + 0.04, to - 0.04, 2.155, 2.19, 0.18, 0.224);
      continue;
    }
    const build = pieces[item.type];
    if (!build) continue; // The water wall is built separately; the shower is fittings on the walls.

    const group = new THREE.Group();
    build((o) => group.add(o), horizontal ? rw : rh, horizontal ? rh : rw, m);
    group.position.set(x + rw / 2, 0, y + rh / 2);
    group.rotation.y = TURN[item.face];
    house.add(group);
    // Tall pieces sink with their wall, or they would block the view.
    if (['wardrobe', 'cupboards', 'shelf'].includes(item.type))
      tall.push({ group, room: item.room, normal: NORMAL[item.face], x: x + rw / 2, z: y + rh / 2, scale: 1, low: 0.3 });
  }
}
