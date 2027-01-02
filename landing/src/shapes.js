// Basic shapes the furniture is made of. All sizes in metres.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const clamp = THREE.MathUtils.clamp;

// Box between two corners. Textures keep their real size, so a plank is as wide on a shelf as on a wall.
export function box(material, x0, x1, y0, y1, z0, z1) {
  const geometry = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0);
  const [x, y, z] = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
  const { position, normal, uv } = geometry.attributes;
  const [w, h] = material.userData.size ?? [1, 1];
  for (let i = 0; i < position.count; i++) {
    const p = [position.getX(i) + x, position.getY(i) + y, position.getZ(i) + z];
    const flat = Math.abs(normal.getY(i)) > 0.5;
    const side = Math.abs(normal.getX(i)) > 0.5;
    uv.setXY(i, (side ? p[2] : p[0]) / w, (flat ? p[2] : p[1]) / h);
  }
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  return mesh;
}

// Corners that share a place get the same normal, so the surface looks smooth across the faces it was made from.
function smooth(geometry) {
  geometry.computeVertexNormals();
  const { position, normal } = geometry.attributes;
  const sums = new Map();
  const key = (i) => `${Math.round(position.getX(i) * 2e3)},${Math.round(position.getY(i) * 2e3)},${Math.round(position.getZ(i) * 2e3)}`;
  for (let i = 0; i < position.count; i++) {
    const k = key(i);
    const sum = sums.get(k) ?? sums.set(k, new THREE.Vector3()).get(k);
    sum.x += normal.getX(i);
    sum.y += normal.getY(i);
    sum.z += normal.getZ(i);
  }
  for (const sum of sums.values()) sum.normalize();
  for (let i = 0; i < position.count; i++) normal.setXYZ(i, ...sums.get(key(i)));
  return geometry;
}

// Upholstered block with round edges. swell(u, v, w, n) pushes the surface out by that many metres;
// u, v, w run from -1 to 1 across the block and n is the direction the surface faces there.
export function puff(material, x0, x1, y0, y1, z0, z1, { r = 0.05, step = 0.06, swell } = {}) {
  const size = [x1 - x0, y1 - y0, z1 - z0];
  const round = Math.min(r, ...size.map((s) => s / 2.02));
  // Three narrow rows at each rounded edge, wider ones between.
  const rows = size.map((s) => {
    const inner = s / 2 - round;
    const n = swell ? clamp(Math.ceil((inner * 2) / step), 1, 30) : 1;
    return [
      ...[0, 0.42, 0.75].map((t) => -s / 2 + round * t),
      ...Array.from({ length: n + 1 }, (_, i) => -inner + (i * inner * 2) / n),
      ...[0.75, 0.42, 0].map((t) => s / 2 - round * t),
    ];
  });
  const geometry = new THREE.BoxGeometry(...size, ...rows.map((row) => row.length - 1));
  const { position, normal, uv } = geometry.attributes;
  const [tw, th] = material.userData.size ?? [1, 1];
  const n = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    const p = [0, 1, 2].map((k) => rows[k][Math.round((position.getComponent(i, k) / size[k] + 0.5) * (rows[k].length - 1))]);
    const core = p.map((value, k) => clamp(value, -size[k] / 2 + round, size[k] / 2 - round));
    n.set(p[0] - core[0], p[1] - core[1], p[2] - core[2]).normalize();
    const out = round + (swell ? swell(...p.map((value, k) => value / (size[k] / 2)), n) : 0);
    const at = [core[0] + n.x * out, core[1] + n.y * out, core[2] + n.z * out];
    position.setXYZ(i, ...at);
    const flat = Math.abs(normal.getY(i)) > 0.5;
    const side = Math.abs(normal.getX(i)) > 0.5;
    uv.setXY(i, (side ? at[2] : at[0]) / tw, (flat ? at[2] : at[1]) / th);
  }
  const mesh = new THREE.Mesh(smooth(geometry), material);
  mesh.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  return mesh;
}

// Dome on the top of a seat.
export const crown = (height) => (u, v, w, n) => Math.max(0, n.y) * height * (1 - u * u) * (1 - w * w);

export function cylinder(material, x, z, y0, y1, r, top = r, sides = 32) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(top, r, y1 - y0, sides), material);
  mesh.position.set(x, (y0 + y1) / 2, z);
  return mesh;
}

// Round bar through the given points.
export function tube(material, points, r, sides = 8) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  return new THREE.Mesh(new THREE.TubeGeometry(curve, points.length * 6, r, sides), material);
}

// Stuffed pillow: thick in the middle, pinched at the seams, corners pulled out. Prints fill the front.
export function pillow(material, w, h, thick, x, y, z, rx = 0, ry = 0, rz = 0) {
  const sides = [1, -1].map((side) => {
    const g = new THREE.PlaneGeometry(2, 2, 14, 14);
    const { position } = g.attributes;
    for (let i = 0; i < position.count; i++) {
      const [u, v] = [position.getX(i), position.getY(i)];
      const full = ((1 - u ** 4) * (1 - v ** 4)) ** 0.55;
      const crease = 0.006 * Math.sin(u * 9 + v * 5) * full * (u * u + v * v);
      position.setXYZ(i, ((u * w) / 2) * (1 - 0.07 * (1 - v * v)), ((v * h) / 2) * (1 - 0.07 * (1 - u * u)), side * ((thick / 2) * full + crease));
    }
    if (side < 0) g.index.array.reverse();
    return g;
  });
  const mesh = new THREE.Mesh(smooth(mergeGeometries(sides)), material);
  mesh.position.set(x, y, z);
  mesh.rotation.set(rx, ry, rz, 'YXZ');
  return mesh;
}

// Bedspread lying on a block: flat on top, hanging over the sides and the foot in soft folds.
// It covers x from -half to half and z from z0 to z1.
export function bedspread(material, half, z0, z1, top, drop) {
  const nx = 72;
  const nz = 64;
  const g = new THREE.PlaneGeometry(1, 1, nx, nz);
  const { position, uv } = g.attributes;
  const bend = 0.07;
  // How far over an edge: out is sideways, down is the fall.
  const over = (d) => {
    if (d <= 0) return [0, 0];
    const a = Math.min(d / bend, Math.PI / 2);
    return [bend * Math.sin(a), bend * (1 - Math.cos(a)) + Math.max(0, d - (bend * Math.PI) / 2)];
  };
  for (let i = 0; i < position.count; i++) {
    const s = (position.getX(i)) * 2 * (half + drop);
    const t = z0 + (0.5 - position.getY(i)) * (z1 + drop - z0);
    const side = Math.sign(s);
    const [ox, dx] = over(Math.abs(s) - half + bend);
    const [oz, dz] = over(t - z1 + bend);
    const fall = Math.max(dx, dz);
    const hang = clamp(fall / drop, 0, 1);
    const fold = hang * 0.022 * (Math.sin((dx > dz ? t : s) * 17 + Math.sin(s * 5 + t * 3) * 1.6) + 0.5 * Math.sin((dx > dz ? t : s) * 37 + 1));
    const wrinkle = (1 - hang) * 0.006 * (Math.sin(s * 9 + t * 4 + Math.sin(t * 7)) + Math.sin(t * 13 - s * 6) * 0.7);
    position.setXYZ(
      i,
      side * (Math.min(Math.abs(s), half - bend) + ox + (dx >= dz ? fold + hang * 0.015 : 0)),
      top - fall + wrinkle + 0.018 * (1 - Math.min(1, (s / half) ** 2)) * (1 - hang),
      Math.min(t, z1 - bend) + oz + (dz > dx ? fold + hang * 0.015 : 0),
    );
    uv.setXY(i, s, t);
  }
  return new THREE.Mesh(smooth(g), material);
}

// Hollow bowl with a soft rectangular outline.
export function basin(material, w, d, h) {
  const profile = [[0.72, 0], [0.86, 0.05], [0.95, 0.4], [1, 0.97], [0.985, 1], [0.955, 0.97], [0.89, 0.45], [0.74, 0.16], [0.3, 0.1], [0, 0.1]];
  const around = 64;
  const positions = [];
  const index = [];
  const square = (v) => Math.sign(v) * Math.abs(v) ** 0.62;
  for (const [scale, y] of profile)
    for (let i = 0; i <= around; i++) {
      const a = (i / around) * Math.PI * 2;
      positions.push(square(Math.cos(a)) * (w / 2) * scale, y * h, square(Math.sin(a)) * (d / 2) * scale);
    }
  for (let j = 0; j < profile.length - 1; j++)
    for (let i = 0; i < around; i++) {
      const a = j * (around + 1) + i;
      index.push(a, a + around + 1, a + 1, a + 1, a + around + 1, a + around + 2);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((positions.length / 3) * 2), 2));
  g.setIndex(index);
  return new THREE.Mesh(smooth(g), material);
}

// Flat shape cut from a sheet, standing up and facing +z, with rounded corners and a soft edge.
export function plate(material, points, thick, { corner = 0, bevel = 0 } = {}) {
  const shape = new THREE.Shape();
  const n = points.length;
  points.forEach((p, i) => {
    const towards = (q) => {
      const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const k = Math.min(corner, length / 2) / length;
      return [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k];
    };
    const from = towards(points[(i + n - 1) % n]);
    if (i) shape.lineTo(...from);
    else shape.moveTo(...from);
    if (corner) shape.quadraticCurveTo(...p, ...towards(points[(i + 1) % n]));
  });
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: thick - bevel,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelSegments: 3,
    curveSegments: 6,
  });
  const [w, h] = material.userData.size ?? [1, 1];
  const { uv } = geometry.attributes;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / w, uv.getY(i) / h);
  return new THREE.Mesh(geometry, material);
}

const LEAF = (() => {
  const g = new THREE.PlaneGeometry(1, 1, 2, 5);
  const { position } = g.attributes;
  for (let i = 0; i < position.count; i++) {
    const t = position.getY(i) + 0.5;
    const wide = 0.62 * Math.sin(Math.PI * Math.min(1, t * 0.97 + 0.02)) ** 0.8 * (1 - t * 0.35);
    // Folded along the middle and drooping at the tip.
    position.setXYZ(i, position.getX(i) * wide, t, Math.abs(position.getX(i)) * wide * 0.35 - t * t * 0.22);
  }
  g.computeVertexNormals();
  return g;
})();

function leafCloud(material, count, place, tints) {
  const mesh = new THREE.InstancedMesh(LEAF, material, count);
  const o = new THREE.Object3D();
  const tint = new THREE.Color();
  for (let i = 0; i < count; i++) {
    place(o, i);
    o.updateMatrix();
    mesh.setMatrixAt(i, o.matrix);
    if (tints) mesh.setColorAt(i, tint.set(tints[(i * 7) % tints.length]));
  }
  return mesh;
}

// Leafy plant in a pot. tints vary the leaves; pot is its material.
export function pottedPlant(m, x, y, z, size = 0.3, { tints = ['#ffffff', '#d5efb0', '#a8cf86'], pot = m.white, count = 40, upright = 0 } = {}) {
  const plant = new THREE.Group();
  plant.add(cylinder(pot, 0, 0, 0, size * 0.36, size * 0.15, size * 0.21));
  plant.add(cylinder(pot, 0, 0, size * 0.34, size * 0.38, size * 0.225, size * 0.225));
  plant.add(cylinder(m.soil, 0, 0, size * 0.36, size * 0.385, size * 0.19));
  plant.add(
    leafCloud(
      m.leaf,
      count,
      (o, i) => {
        const a = i * 2.4;
        const ring = (i % 8) / 8;
        const out = (0.06 + ring * 0.34) * size * (1 - upright * 0.6);
        o.position.set(Math.cos(a) * out, size * (0.95 - ring * 0.45 + (i % 3) * 0.05), Math.sin(a) * out);
        o.rotation.set(0.35 + ring * 1.15 * (1 - upright * 0.5), Math.PI / 2 - a, 0, 'YXZ');
        o.scale.setScalar(size * (0.34 + (i % 3) * 0.05));
      },
      tints,
    ),
  );
  plant.position.set(x, y, z);
  return plant;
}

// Bunch of round flowers above some leaves.
export function flowers(m, x, y, z, size, colours, pot = m.vase) {
  const bunch = pottedPlant(m, 0, 0, 0, size, { pot, count: 18, upright: 0.6 });
  const ball = new THREE.IcosahedronGeometry(size * 0.12, 1);
  const mesh = new THREE.InstancedMesh(ball, m.petal, 22);
  const o = new THREE.Object3D();
  for (let i = 0; i < 22; i++) {
    const t = (i + 0.5) / 22;
    const a = i * 2.4;
    const out = Math.sqrt(t) * size * 0.34;
    o.position.set(Math.cos(a) * out, size * (1.28 - t * 0.38), Math.sin(a) * out);
    o.scale.set(1, 0.7, 1);
    o.rotation.set(Math.sin(a) * t, 0, -Math.cos(a) * t);
    o.updateMatrix();
    mesh.setMatrixAt(i, o.matrix);
    mesh.setColorAt(i, new THREE.Color(colours[i % colours.length]));
  }
  bunch.add(mesh);
  bunch.position.set(x, y, z);
  return bunch;
}

// Feathery palm: curved fronds with narrow leaflets on both sides.
export function palm(m, x, y, z, height, seed = 0) {
  const fronds = 9;
  const pairs = 13;
  const mesh = leafCloud(m.palm, fronds * pairs * 2, (o, i) => {
    const frond = Math.floor(i / (pairs * 2));
    const t = (Math.floor((i % (pairs * 2)) / 2) + 2) / (pairs + 2);
    const side = i % 2 ? 1 : -1;
    const a = frond * 2.4 + seed;
    const reach = height * (0.3 + (frond % 3) * 0.1);
    const out = reach * t * t;
    o.position.set(Math.cos(a) * out, height * (1 - frond * 0.05) * Math.sin(t * 1.75), Math.sin(a) * out);
    o.rotation.set(0.9 + t * 0.5, Math.PI / 2 - a + side * 0.95, 0, 'YXZ');
    o.scale.set(0.07, height * 0.27 * (1.15 - t * 0.5), height * 0.2);
  });
  mesh.position.set(x, y, z);
  return mesh;
}

// Wall fan with a wire cage, facing +z, the bracket behind it.
export function wallFan(m) {
  const fan = new THREE.Group();
  const head = new THREE.Group();
  for (const [r, z] of [[0.205, 0.02], [0.2, 0.05], [0.15, 0.075], [0.09, 0.088]]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(r, r > 0.2 ? 0.008 : 0.003, 6, 40), r > 0.2 ? m.fanBlue : m.white);
    ring.position.z = z;
    head.add(ring);
  }
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    head.add(tube(m.white, [[c * 0.05, s * 0.05, 0.092], [c * 0.13, s * 0.13, 0.082], [c * 0.203, s * 0.203, 0.03]], 0.0016, 4));
  }
  for (let i = 0; i < 3; i++) {
    const blade = puff(m.fanBlade, -0.055, 0.055, 0.03, 0.18, -0.004, 0.004, { r: 0.004 });
    const arm = new THREE.Group();
    blade.rotation.y = 0.45;
    arm.add(blade);
    arm.position.z = 0.04;
    arm.rotation.z = (i * Math.PI * 2) / 3;
    head.add(arm);
  }
  const hub = cylinder(m.fanBlue, 0, 0, 0, 0.02, 0.055);
  hub.rotation.x = Math.PI / 2;
  hub.position.z = 0.095;
  const motor = puff(m.white, -0.06, 0.06, -0.06, 0.07, -0.16, 0, { r: 0.045 });
  head.add(hub, motor);
  head.rotation.x = 0.22;
  head.position.set(0, 0, 0.3);
  fan.add(head, puff(m.white, -0.06, 0.06, -0.17, 0.06, 0, 0.05, { r: 0.02 }), box(m.white, -0.025, 0.025, -0.06, -0.01, 0.04, 0.24));
  for (const x of [-0.03, 0.03]) {
    fan.add(tube(m.white, [[x, -0.17, 0.03], [x, -0.26, 0.03], [x, -0.33 - x, 0.03]], 0.002, 4));
    fan.add(cylinder(m.fanBlue, x, 0.03, -0.36 - x, -0.33 - x, 0.009));
  }
  return fan;
}

// Brown switch plate, facing +z.
export function switches(m, count = 3) {
  const w = 0.05 * count + 0.03;
  const group = new THREE.Group();
  group.add(puff(m.switchPlate, -w / 2, w / 2, -0.045, 0.045, 0, 0.012, { r: 0.006 }));
  for (let i = 0; i < count; i++) {
    const x = -w / 2 + 0.04 + i * 0.05;
    group.add(box(i % 3 ? m.switchKey : m.black, x - 0.02, x + 0.02, -0.026, 0.026, 0.012, 0.016));
  }
  return group;
}
