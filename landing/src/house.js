// Builds the flat from layout.json: floors, walls with open doors, ceilings, and what hangs on the walls.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createMaterials } from './materials.js';
import { box, cylinder, plate, puff, switches, tube, wallFan } from './shapes.js';
import { addCeilings } from './ceilings.js';
import { addFurniture } from './furniture.js';
import { createWaterWall } from './water.js';

const HALF = 0.07; // Each room owns its half of a shared wall.
const DOOR = 2.1;
const SHINE = { living: 0.6, bedroom: 0.38, bathroom: 0.7, lounge: 0.85 }; // How strongly each floor mirrors the room

const near = (a, b, d = 0.01) => Math.abs(a - b) <= d;

// One straight wall. Parts are given in plan metres along the wall, height, and distance into the room.
class Wall {
  constructor(room, a, b, normal, grow) {
    Object.assign(this, { room: room.id, a, b, normal });
    this.horizontal = a[1] === b[1];
    const along = this.horizontal ? 0 : 1;
    this.line = a[1 - along];
    this.from = Math.min(a[along], b[along]);
    this.to = Math.max(a[along], b[along]);
    this.grow = a[along] < b[along] ? grow : [grow[1], grow[0]];
    this.sign = this.horizontal ? normal[1] : normal[0];
    this.group = new THREE.Group();
  }

  matches(room, horizontal, line, at, tolerance = 0.01) {
    return (!room || this.room === room) && this.horizontal === horizontal && near(this.line, line, tolerance) && at > this.from - 0.01 && at < this.to + 0.01;
  }

  add(material, u0, u1, y0, y1, d0, d1) {
    const d = [this.line + this.sign * d0, this.line + this.sign * d1].sort((p, q) => p - q);
    this.group.add(this.horizontal ? box(material, u0, u1, y0, y1, d[0], d[1]) : box(material, d[0], d[1], y0, y1, u0, u1));
  }

  // Hangs an object that was built facing +z: u metres along the wall, its origin at height y and d from the surface.
  hang(object, u, y, d = 0) {
    object.rotation.y = this.horizontal ? (this.sign > 0 ? 0 : Math.PI) : (this.sign * Math.PI) / 2;
    const at = this.line + this.sign * d;
    object.position.set(this.horizontal ? u : at, y, this.horizontal ? at : u);
    this.group.add(object);
  }
}

function signedArea(ps) {
  return ps.reduce((sum, [x, y], i) => {
    const [nx, ny] = ps[(i + 1) % ps.length];
    return sum + x * ny - nx * y;
  }, 0);
}

function createWalls(layout) {
  const walls = [];
  for (const room of layout.rooms) {
    const ps = signedArea(room.outline) > 0 ? room.outline : [...room.outline].reverse();
    const n = ps.length;
    const turn = (i) => {
      const [p, q, r] = [ps[(i + n - 1) % n], ps[i % n], ps[(i + 1) % n]];
      return (q[0] - p[0]) * (r[1] - q[1]) - (q[1] - p[1]) * (r[0] - q[0]);
    };
    ps.forEach((a, i) => {
      const b = ps[(i + 1) % n];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const normal = [-(b[1] - a[1]) / length, (b[0] - a[0]) / length].map((v) => Math.round(v));
      walls.push(new Wall(room, a, b, normal, [turn(i) > 0 ? HALF : 0, turn(i + 1) > 0 ? HALF : 0]));
    });
  }
  return walls;
}

// What each wall is covered with, from the photos.
function surface(wall, m) {
  const { room, normal, line, from, to } = wall;
  const [nx, nz] = normal;
  if (room === 'bathroom') return m.blackMarble;
  if (room === 'bedroom') {
    // The deep doorway to the lounge is lined with wood.
    if (nx === 1 || from >= 8.1) return m.mahogany;
    if (nz === -1) return m.wallpaper;
    if (nx === -1 && to - from > 1) return m.cream;
    return m.bayRibs;
  }
  if (room === 'lounge') {
    if (nx === 1 && to - from > 1) return m.teakRibs;
    return m.cream;
  }
  if (nz === 1 && line === 0) return m.oakRibs;
  if (nx === 1 && to - from > 2) return m.greyRibs;
  if (nz === 1) return m.greyRibs;
  if (line < 1.2 || (line === 3.75 && to <= 1.2)) return m.beige;
  return m.cream;
}

const LEAF = 0.83;
// A door leaf from its hinge at x = 0, handles on both sides.
function doorLeaf(material, m) {
  const leaf = new THREE.Group().add(box(material, 0, LEAF, 0.005, DOOR - 0.02, -0.02, 0.02));
  for (const side of [-1, 1]) {
    const handle = puff(m.brass, LEAF - 0.19, LEAF - 0.05, 1.0, 1.025, 0.045, 0.06, { r: 0.006 });
    const plate = puff(m.brass, LEAF - 0.075, LEAF - 0.035, 0.93, 1.1, 0.018, 0.028, { r: 0.004 });
    const stem = box(m.brass, LEAF - 0.065, LEAF - 0.045, 1.003, 1.022, 0.02, 0.055);
    for (const part of [handle, plate, stem]) part.position.z *= side;
    leaf.add(handle, plate, stem);
  }
  return leaf;
}

function buildWall(wall, doors, height, m) {
  const material = surface(wall, m);
  const depth = wall.depth ?? HALF;
  const openings = doors
    .map((d) => {
      const horizontal = d.hinge[1] === d.latch[1];
      const k = horizontal ? 0 : 1;
      const range = [d.hinge[k], d.latch[k]].sort((p, q) => p - q);
      return { range, line: d.hinge[1 - k], horizontal, hinge: d.hinge[k], closed: d.name === 'Main door' };
    })
    .filter((d) => wall.matches(null, d.horizontal, d.line, (d.range[0] + d.range[1]) / 2, 0.16))
    .sort((p, q) => p.range[0] - q.range[0]);

  let at = wall.from - wall.grow[0];
  for (const { range, hinge, closed } of openings) {
    const [u0, u1] = range;
    wall.add(material, at, u0, 0, height, -depth, 0);
    wall.add(material, u0, u1, DOOR, height, -depth, 0);
    for (const [a, b] of [[u0 - 0.06, u0 + 0.02], [u1 - 0.02, u1 + 0.06]]) wall.add(m.mahogany, a, b, 0, DOOR, 0, 0.025);
    wall.add(m.mahogany, u0 - 0.06, u1 + 0.06, DOOR - 0.02, DOOR + 0.06, 0, 0.025);
    for (const a of [u0, u1 - 0.02]) wall.add(m.mahogany, a, a + 0.02, 0, DOOR, -depth, 0);
    wall.add(m.mahogany, u0, u1, DOOR - 0.02, DOOR, -depth, 0);
    if (closed) {
      const leaf = doorLeaf(m.door, m);
      leaf.position.x = -LEAF / 2;
      wall.hang(new THREE.Group().add(leaf), (u0 + u1) / 2, 0, -0.045);
    }
    at = u1;
  }
  wall.add(material, at, wall.to + wall.grow[1], 0, height, -depth, 0);
}

// Soft light around a shape on a wall, like the hidden strips behind the panels.
function halo(points, spread) {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs) - spread, Math.max(...xs) + spread, Math.min(...ys) - spread, Math.max(...ys) + spread];
  const k = 200;
  const canvas = Object.assign(document.createElement('canvas'), { width: (x1 - x0) * k, height: (y1 - y0) * k });
  const c = canvas.getContext('2d');
  c.filter = `blur(${spread * k * 0.38}px)`;
  c.fillStyle = '#ffb765';
  c.beginPath();
  for (const [x, y] of points) c.lineTo((x - x0) * k, (y1 - y) * k);
  c.fill();
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, y1 - y0), new THREE.MeshBasicMaterial({ map, transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false }));
  mesh.position.set((x0 + x1) / 2, (y0 + y1) / 2, 0);
  mesh.userData.light = true;
  return mesh;
}

function dressWalls(layout, find, m, height) {
  const blinds = { living: [m.livingBlind, 1.0, 2.38], bedroom: [m.bedroomBlind, 1.0, 2.3], lounge: [m.loungeBlind, 1.05, 2.5] };
  for (const w of layout.windows) {
    const horizontal = w.from[1] === w.to[1];
    const k = horizontal ? 0 : 1;
    const [u0, u1] = [w.from[k], w.to[k]].sort((p, q) => p - q);
    const wall = find(w.room, horizontal, w.from[1 - k], (u0 + u1) / 2);
    const [material, y0, y1] = blinds[w.room];
    wall.add(material, u0, u1, y0, y1, 0.02, 0.04);
    wall.add(m.white, u0 - 0.02, u1 + 0.02, y1, y1 + 0.08, 0, 0.09);
    wall.add(m.white, u0, u1, y0 - 0.04, y0, 0.01, 0.055);
    wall.add(m.granite, u0 - 0.03, u1 + 0.03, y0 - 0.07, y0 - 0.045, 0, 0.05);
    wall.hang(tube(m.white, [[0, 0.9, 0], [0.005, 0.45, 0], [0.02, 0, 0], [0.035, 0.45, 0], [0.04, 0.9, 0]], 0.003, 4), u1 - 0.06, 1.4, 0.07);
  }
  const sockets = (wall, u, y, count) => wall.hang(switches(m, count), u, y, 0.001);

  // Low marble edge along the plain walls.
  for (const wall of layout.walls) {
    const plainWall = (wall.room === 'living' && !(wall.normal[1] === 1 && wall.line === 0)) || (wall.room === 'bedroom' && wall.normal[1] === -1);
    if (!plainWall || wall.to - wall.from < 0.3) continue;
    const gaps = layout.doors.filter((d) => (d.hinge[1] === d.latch[1]) === wall.horizontal && near(d.hinge[wall.horizontal ? 1 : 0], wall.line, 0.16)).map((d) => [d.hinge[wall.horizontal ? 0 : 1], d.latch[wall.horizontal ? 0 : 1]].sort((p, q) => p - q));
    let at = wall.from;
    for (const [g0, g1] of [...gaps.filter((g) => g[0] >= wall.from && g[1] <= wall.to).sort((p, q) => p[0] - q[0]), [wall.to + 0.06, 0]]) {
      if (g0 - 0.06 > at) wall.add(wall.room === 'living' ? m.quartz : m.redWood, at, g0 - 0.06, 0, 0.1, 0, 0.012);
      at = g1 + 0.06;
    }
  }

  // Lounge: stone below the blinds, lit wood wall opposite.
  for (const wall of layout.walls.filter((w) => w.room === 'lounge' && !(w.normal[0] === 1 && w.to - w.from > 1) && w.normal[1] !== -1)) {
    wall.add(m.stone, wall.from, wall.to, 0, 0.92, 0, 0.035);
    wall.add(m.granite, wall.from, wall.to, 0.92, 0.96, 0, 0.055);
  }
  const blindsWall = find('lounge', false, 12.95, 2.7);
  blindsWall.add(m.teakRibs, 2.98, 4.15, 0, height - 0.1, 0, 0.08);
  for (const u of [2.965, 4.15]) blindsWall.add(m.mahogany, u, u + 0.015, 0, height - 0.1, 0, 0.09);
  blindsWall.hang(switches(m, 4), 3.55, 1.0, 0.081);
  sockets(blindsWall, 0.05, 1.3, 2);
  blindsWall.hang(wallFan(m), -0.03, 2.1, 0);
  // Wire globe lamp over the chair.
  const pendant = new THREE.Group();
  for (let i = 0; i < 9; i++) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.0022, 5, 36), m.brass);
    ring.rotation.y = (i * Math.PI) / 9;
    pendant.add(ring);
  }
  pendant.add(cylinder(m.whiteGlow, 0, 0, -0.055, 0.055, 0.028), cylinder(m.black, 0, 0, 0.1, 0.55, 0.003), cylinder(m.brass, 0, 0, 0.55, 0.575, 0.045));
  blindsWall.hang(pendant, 5.95, 2.12, 0.5);
  const wood = find('lounge', false, 8.45, 3);
  wood.add(m.white, wood.from, wood.to, height - 0.14, height, 0, 0.035);
  wood.add(m.whiteGlow, wood.from, wood.to, height - 0.155, height - 0.14, 0, 0.03);
  sockets(wood, 4.9, 1.32, 2);
  sockets(wood, 2.6, 1.3, 4);

  // Living room: the glossy stepped panel above the sofa with light behind it.
  const sofa = find('living', false, 4.1, 3);
  // Facing the wall, plan y grows to the right.
  const shape = [[4.02, 1.17], [4.02, 2.64], [2.56, 2.64], [2.56, 1.89], [2.03, 1.89], [2.03, 1.3], [2.96, 1.3], [2.96, 1.17]];
  const centred = shape.map(([u, y]) => [u - 3, y - 1.15]);
  const grown = shape.map(([u, y]) => [u - 3 + (u > 3.9 ? 0 : -0.018), y - 1.15 + (y > 1.5 ? 0.018 : -0.018)]);
  sofa.hang(halo(centred, 0.16), 3, 1.15, 0.01);
  sofa.hang(plate(m.warmGlow, grown, 0.01, { corner: 0.09 }), 3, 1.15, 0.016);
  sofa.hang(plate(m.taupe, centred, 0.03, { corner: 0.08, bevel: 0.006 }), 3, 1.15, 0.03);
  sofa.hang(switches(m, 4), 3.55, 1.3, 0.05);
  sofa.hang(wallFan(m), 3.72, 2.12, 0.05);
  // Ribbed frame around the window bay: a deep beam on two posts.
  const bay = find('living', true, 1.2, 0.2);
  bay.add(m.greyRibs, bay.from, bay.to, 0, height, 0, 0.03);
  for (const wall of layout.walls.filter((w) => w.room === 'living' && !w.horizontal && w.to <= 1.2 && w.to - w.from > 1)) {
    for (const u of [0.35, 0.7]) wall.add(m.gap, u, u + 0.004, 0.82, height, 0, 0.002);
    wall.add(m.greyRibs, 1.06, 1.2, 0, height, 0, 0.02);
  }
  const acWall = find('living', true, 5.05, 2.5);
  sockets(acWall, 1.95, 1.42, 4);
  sockets(find('living', false, 0, 3), 3.05, 1.45, 2);

  // Bedroom: grey panels, copper mirror strip and light lines behind the bed, red wood beside them.
  const bed = find('bedroom', false, 4.25, 3);
  for (const [u0, u1] of [[1.82, 2.59], [2.8, 3.57]]) {
    bed.add(m.greyWood, u0, u1, 0, height - 0.12, 0, 0.05);
    bed.add(m.gap, (u0 + u1) / 2, (u0 + u1) / 2 + 0.003, 0, height - 0.12, 0.05, 0.051);
  }
  bed.add(m.copper, 2.59, 2.8, 0, height - 0.12, 0, 0.035);
  for (const [u0, u1] of [[1.41, 1.76], [3.63, 3.98]]) bed.add(m.mahogany, u0, u1, 0, height - 0.1, 0, 0.09);
  bed.add(m.warmGlow, 1.77, 1.8, 0, height - 0.12, 0.01, 0.05);
  bed.add(m.warmGlow, 3.59, 3.62, 0, height - 0.12, 0.01, 0.05);
  bed.hang(switches(m, 4), 3.8, 0.78, 0.091);
  bed.hang(switches(m, 4), 1.55, 0.78, 0.091);
  const entry = find('bedroom', true, 5.05, 5);
  entry.add(m.cream, entry.from, entry.to, 2.24, height, 0, 0.006);
  entry.add(m.mahogany, entry.from, entry.to, 2.19, 2.24, 0, 0.02);

  // TV wall: a niche lined with grey boards, copper lines on both sides.
  const tv = find('bedroom', false, 8.15, 3);
  tv.add(m.mahogany, 1.4, 1.56, 0, height - 0.1, 0, 0.24);
  tv.add(m.greyWood, 2.17, 3.83, 0.5, 2.5, 0, 0.02);
  for (let u = 2.5; u < 3.8; u += 0.33) tv.add(m.gap, u, u + 0.004, 0.5, 2.5, 0.02, 0.0205);
  for (const [u0, u1, y0, y1] of [[2.14, 2.17, 0.5, 2.53], [3.83, 3.86, 0.5, 2.53], [2.14, 3.86, 2.5, 2.53]]) tv.add(m.greyWood, u0, u1, y0, y1, 0, 0.07);
  for (const u of [1.84, 1.93, 4.05, 4.14]) tv.add(m.copper, u, u + 0.012, 0, height - 0.1, 0, 0.008);
  tv.add(m.black, 2.63, 3.37, 0.93, 1.36, 0.045, 0.085);
  tv.add(m.screen, 2.645, 3.355, 0.95, 1.345, 0.085, 0.087);
  tv.hang(switches(m, 3), 3, 0.72, 0.021);
  // Pedal bin in the window bay.
  const window = find('bedroom', true, 0, 7);
  window.hang(new THREE.Group().add(cylinder(m.steel, 0, 0, 0.02, 0.25, 0.09), cylinder(m.black, 0, 0, 0.25, 0.28, 0.092, 0.08), cylinder(m.black, 0, 0, 0, 0.02, 0.092)), 7.45, 0, 0.14);

  // Bathroom: mirror over the basin, taps and WC plate.
  const wash = find('bathroom', false, 6.9, 7);
  wash.add(m.mirror, 6.62, 7.43, 1.2, 2.05, 0, 0.025);
  const tap = new THREE.Group();
  tap.add(puff(m.chrome, -0.1, 0.1, -0.035, 0.035, 0, 0.015, { r: 0.007 }), puff(m.chrome, -0.075, -0.035, -0.015, 0.015, 0, 0.19, { r: 0.008 }), puff(m.chrome, 0.03, 0.075, -0.06, 0.02, 0.01, 0.05, { r: 0.008 }));
  wash.hang(tap, 7.02, 1.09, 0);
  for (const u of [8.35, 8.52]) wash.hang(new THREE.Group().add(puff(m.chrome, -0.03, 0.03, -0.03, 0.03, 0, 0.02, { r: 0.008 }), puff(m.chrome, -0.018, 0.018, -0.05, 0.02, 0.02, 0.06, { r: 0.008 })), u, 0.95, 0);
  // Cupboard above the door.
  const loft = new THREE.Group().add(box(m.walnut, -0.625, 0.625, 0, 0.45, 0, 0.55), box(m.gap, -0.002, 0.002, 0, 0.45, 0.55, 0.552));
  find('bathroom', true, 5.2, 7.5).hang(loft, 7.525, 2.18, 0.03);
  // The WC hangs on a half-height ledge inside a cavity, set back from the cupboards' wall.
  const cavity = find('bathroom', false, 13.25, 10);
  cavity.add(m.blackMarble, cavity.from, cavity.to, 0, 1.15, 0, 0.12);
  const flush = new THREE.Group().add(puff(m.mirror, -0.12, 0.12, -0.08, 0.08, 0, 0.01, { r: 0.004 }));
  for (const x of [-0.025, 0.025]) {
    const knob = cylinder(m.chrome, 0, 0, 0, 0.008, 0.019);
    knob.rotation.x = Math.PI / 2;
    knob.position.set(x, 0, 0.014);
    flush.add(knob);
  }
  cavity.hang(flush, 10.4, 0.97, 0.12);
  const spray = new THREE.Group().add(
    puff(m.chrome, -0.025, 0.025, -0.03, 0.03, 0, 0.03, { r: 0.006 }),
    puff(m.chrome, -0.02, 0.02, -0.08, 0.02, 0.03, 0.06, { r: 0.008 }),
    tube(m.steel, [[0, -0.08, 0.045], [-0.02, -0.3, 0.05], [0.03, -0.4, 0.04], [0.06, -0.22, 0.02]], 0.007),
  );
  cavity.hang(spray, 10.02, 0.55, 0.12);
  const shower = find('bathroom', true, 10.9, 10);
  const mixer = new THREE.Group().add(
    puff(m.chrome, -0.13, 0.13, -0.025, 0.025, 0.03, 0.08, { r: 0.015 }),
    puff(m.chrome, -0.02, 0.02, -0.03, 0.07, 0.08, 0.11, { r: 0.01 }),
    tube(m.chrome, [[0, 0.02, 0.05], [0, 0.25, 0.05], [0, 0.42, 0.05]], 0.009),
    puff(m.chrome, -0.07, 0.07, 0.4, 0.43, 0.03, 0.06, { r: 0.008 }),
    tube(m.steel, [[0.06, 0.4, 0.06], [0.16, 0.1, 0.09], [0.1, -0.22, 0.08], [0, -0.1, 0.06]], 0.007),
  );
  shower.hang(mixer, 12.3, 0.7, 0);
}

// Joins the parts that share a material, so the graphics card gets a few big jobs instead of hundreds of small ones.
function join(group, except) {
  group.updateMatrixWorld(true);
  const toGroup = group.matrixWorld.clone().invert();
  const batches = new Map();
  group.traverse((o) => {
    if (!o.isMesh || except.includes(o) || o.isInstancedMesh || o.material.isShaderMaterial || o.userData.light) return;
    const key = `${o.material.uuid}${o.userData.noShadow ?? ''}`;
    batches.set(key, [...(batches.get(key) ?? []), o]);
  });
  for (const meshes of batches.values()) {
    if (meshes.length < 2) continue;
    const parts = meshes.map((mesh) => {
      const part = mesh.geometry;
      if (!part.index) part.setIndex([...Array(part.attributes.position.count).keys()]);
      for (const name of Object.keys(part.attributes)) if (!['position', 'normal', 'uv'].includes(name)) part.deleteAttribute(name);
      return part.applyMatrix4(new THREE.Matrix4().multiplyMatrices(toGroup, mesh.matrixWorld));
    });
    for (const mesh of meshes) mesh.removeFromParent();
    const joined = new THREE.Mesh(mergeGeometries(parts), meshes[0].material);
    joined.userData.noShadow = meshes[0].userData.noShadow;
    group.add(joined);
  }
}

export function createHouse(layout, fine, pictures) {
  const m = createMaterials(fine, pictures);
  const house = new THREE.Group();
  const rooms = Object.fromEntries(layout.rooms.map(({ id }) => [id, new THREE.Group()]));
  house.add(...Object.values(rooms));
  const { height } = layout;
  const floors = [];
  const floorMaterials = [];

  for (const room of layout.rooms) {
    const shape = new THREE.Shape(room.outline.map(([x, y]) => new THREE.Vector2(x, y)));
    const material = m[`${room.id}Floor`];
    const geometry = new THREE.ShapeGeometry(shape);
    const position = geometry.attributes.position;
    const [w, h] = material.userData.size;
    for (let i = 0; i < position.count; i++) geometry.attributes.uv.setXY(i, position.getX(i) / w, position.getY(i) / h);
    geometry.rotateX(Math.PI / 2);
    const floor = new THREE.Mesh(geometry, material);
    // The plan's y becomes z, which turns the face downwards, so flip it back.
    geometry.index.array.reverse();
    geometry.computeVertexNormals();
    floor.receiveShadow = true;
    rooms[room.id].add(floor);
    floors.push(floor);
    floorMaterials.push({ material, shine: SHINE[room.id] });
  }

  const walls = createWalls(layout);
  const find = (room, horizontal, line, at) => {
    const wall = walls.find((w) => w.matches(room, horizontal, line, at));
    if (!wall) throw new Error(`No ${room} wall at ${line}, ${at}`);
    return wall;
  };
  for (const wall of walls) {
    wall.depth = layout.thickWalls.find((t) => wall.matches(t.room, t.from[1] === t.to[1], t.from[0], (t.from[1] + t.to[1]) / 2))?.depth;
    buildWall(wall, layout.doors, height, m);
    rooms[wall.room].add(wall.group);
  }
  // The doors between the rooms stand open.
  for (const { name, hinge, latch } of layout.doors) {
    if (name === 'Main door') continue;
    const sideways = hinge[0] === latch[0];
    const toLounge = name === 'Bedroom to lounge';
    const leaf = doorLeaf(toLounge ? m.darkRibs : m.door, m);
    leaf.position.set(hinge[0] + (toLounge ? 0.03 : sideways ? -0.03 : -0.02), 0, hinge[1] - (sideways ? 0 : 0.03));
    leaf.rotation.y = toLounge ? 0 : sideways ? Math.PI : Math.PI / 2;
    rooms[toLounge ? 'lounge' : sideways ? 'living' : 'bedroom'].add(leaf);
    const [a, b] = sideways ? [hinge[1], latch[1]].sort((p, q) => p - q) : [latch[0], hinge[0]];
    const sill = sideways ? box(m.granite, toLounge ? 8.3 : 4.1, toLounge ? 8.45 : 4.25, -0.02, 0.002, a, b) : box(m.granite, a, b, -0.02, 0.002, 5.05, 5.2);
    rooms.bedroom.add(sill);
  }
  dressWalls({ ...layout, walls }, find, m, height);

  addFurniture({ layout, rooms, m, find });
  addCeilings(rooms, m, height);

  const waterItem = layout.items.find((i) => i.type === 'waterWall');
  const water = createWaterWall(waterItem, m, height);
  rooms.lounge.add(water.group);
  for (const room of Object.values(rooms)) join(room, floors);

  house.traverse((o) => {
    if (o.isMesh && !o.material.isShaderMaterial && !o.userData.light) {
      // The lit panel has light behind it, so it throws no shadow on its wall.
      o.castShadow = o.castShadow || (!o.receiveShadow && !o.userData.noShadow && o.material !== m.taupe && o.material !== m.warmGlow);
      o.receiveShadow = true;
    }
  });

  const mirrors = [{ material: m.mirror, at: [6.98, 1.6, 7.02] }, { material: m.copper, at: [4.7, 1.7, 2.7] }];
  return { group: house, water, floors, floorMaterials, mirrors, rooms };
}
