// Builds the flat from layout.json: floors, walls that open up for the camera, and what hangs on them.
import * as THREE from 'three';
import { createMaterials } from './materials.js';
import { box } from './shapes.js';
import { addFurniture } from './furniture.js';
import { createWaterWall } from './water.js';

const HALF = 0.07; // Each room owns its half of a shared wall.
const CUT = 1.15; // Walls between rooms drop to this height in the overview.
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
    this.centre = new THREE.Vector3((a[0] + b[0]) / 2, 0, (a[1] + b[1]) / 2);
    this.group = new THREE.Group();
    this.low = new THREE.Group();
    this.details = new THREE.Group();
    this.high = new THREE.Group();
    this.low.add(this.details);
    this.high.position.y = CUT;
    this.group.add(this.low, this.high);
    this.scale = { low: 1, high: 1 };
  }

  matches(room, horizontal, line, at, tolerance = 0.01) {
    return (!room || this.room === room) && this.horizontal === horizontal && near(this.line, line, tolerance) && at > this.from - 0.01 && at < this.to + 0.01;
  }

  // Splits at CUT so the top half can be lowered on its own.
  add(material, u0, u1, y0, y1, d0, d1, { detail = true, whole = false } = {}) {
    const ranges = whole || y1 <= CUT || y0 >= CUT ? [[y0, y1]] : [[y0, CUT], [CUT, y1]];
    for (const [low, high] of ranges) {
      const d = [this.line + this.sign * d0, this.line + this.sign * d1].sort((p, q) => p - q);
      const mesh = this.horizontal ? box(material, u0, u1, low, high, d[0], d[1]) : box(material, d[0], d[1], low, high, u0, u1);
      this.place(mesh, low >= CUT && !whole, detail);
    }
  }

  place(mesh, isHigh, detail = true) {
    if (isHigh) {
      mesh.position.y -= CUT;
      this.high.add(mesh);
    } else (detail ? this.details : this.low).add(mesh);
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
    const made = [];
    ps.forEach((a, i) => {
      const b = ps[(i + 1) % n];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const normal = [-(b[1] - a[1]) / length, (b[0] - a[0]) / length].map((v) => Math.round(v));
      made.push(new Wall(room, a, b, normal, [turn(i) > 0 ? HALF : 0, turn(i + 1) > 0 ? HALF : 0]));
    });
    made.forEach((wall, i) => {
      wall.stub = wall.to - wall.from < 0.7;
      wall.beside = [made[(i + n - 1) % n], made[(i + 1) % n]];
    });
    walls.push(...made);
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
    if (nx === -1 && to - from > 1) return m.beige;
    return m.oakRibs;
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

function buildWall(wall, doors, height, m) {
  const material = surface(wall, m);
  const body = { detail: false };
  const depth = wall.depth ?? HALF;
  const openings = doors
    .map((d) => {
      const horizontal = d.hinge[1] === d.latch[1];
      const k = horizontal ? 0 : 1;
      const range = [d.hinge[k], d.latch[k]].sort((p, q) => p - q);
      return { range, line: d.hinge[1 - k], horizontal, hinge: d.hinge[k] };
    })
    .filter((d) => wall.matches(null, d.horizontal, d.line, (d.range[0] + d.range[1]) / 2, 0.16))
    .sort((p, q) => p.range[0] - q.range[0]);

  let at = wall.from - wall.grow[0];
  for (const { range, hinge } of openings) {
    const [u0, u1] = range;
    wall.add(material, at, u0, 0, height, -depth, 0, body);
    wall.add(material, u0, u1, DOOR, height, -depth, 0, body);
    const toLounge = wall.room === 'lounge' || (wall.room === 'bedroom' && wall.normal[0] === -1);
    wall.add(toLounge ? m.darkRibs : m.door, u0, u1, 0, DOOR, -HALF, -0.02);
    for (const [a, b] of [[u0 - 0.06, u0 + 0.02], [u1 - 0.02, u1 + 0.06]]) wall.add(m.mahogany, a, b, 0, DOOR, -0.02, 0.025);
    wall.add(m.mahogany, u0 - 0.06, u1 + 0.06, DOOR - 0.02, DOOR + 0.06, -0.02, 0.025);
    const handle = hinge === u0 ? u1 - 0.13 : u0 + 0.13;
    wall.add(m.brass, handle - 0.06, handle + 0.06, 1.0, 1.03, 0, 0.05);
    at = u1;
  }
  wall.add(material, at, wall.to + wall.grow[1], 0, height, -depth, 0, body);
}

function dressWalls(layout, find, m, height) {
  const blinds = { living: [m.livingBlind, 0.95, 2.35], bedroom: [m.bedroomBlind, 1.0, 2.3], lounge: [m.loungeBlind, 1.05, 2.5] };
  for (const w of layout.windows) {
    const horizontal = w.from[1] === w.to[1];
    const k = horizontal ? 0 : 1;
    const [u0, u1] = [w.from[k], w.to[k]].sort((p, q) => p - q);
    const wall = find(w.room, horizontal, w.from[1 - k], (u0 + u1) / 2);
    const [material, y0, y1] = blinds[w.room];
    wall.add(material, u0, u1, y0, y1, 0.02, 0.045);
    wall.add(m.white, u0 - 0.02, u1 + 0.02, y1, y1 + 0.08, 0, 0.09);
    wall.add(m.white, u0, u1, y0 - 0.03, y0, 0.01, 0.06);
  }

  // Lounge: stone below the blinds, lit wood wall opposite.
  for (const wall of layout.walls.filter((w) => w.room === 'lounge' && !(w.normal[0] === 1 && w.to - w.from > 1) && w.normal[1] !== -1)) {
    wall.add(m.stone, wall.from, wall.to, 0, 0.95, 0, 0.03);
    wall.add(m.granite, wall.from, wall.to, 0.95, 0.99, 0, 0.05);
  }
  const blindsWall = find('lounge', false, 12.95, 2.7);
  blindsWall.add(m.teakRibs, 2.98, 4.15, 0, height - 0.1, 0, 0.07);
  const wood = find('lounge', false, 8.45, 3);
  wood.add(m.whiteGlow, wood.from, wood.to, height - 0.1, height - 0.06, 0, 0.03);

  // Living room: stepped taupe panel with a lit edge above the sofa, portal around the window bay.
  const sofa = find('living', false, 4.1, 3);
  for (const [u0, u1, y0, y1] of [[1.75, 4.02, 1.55, 2.05], [2.45, 4.02, 1.15, 1.55], [2.1, 4.02, 2.05, 2.6]]) {
    sofa.add(m.warmGlow, u0 - 0.03, u1, y0 - 0.03, y1 + 0.03, 0, 0.012);
    sofa.add(m.taupe, u0, u1, y0, y1, 0, 0.03);
  }
  // Wall fan beside the bedroom door.
  sofa.add(m.white, 3.75, 3.87, 2.05, 2.3, 0.03, 0.1);
  const fan = new THREE.Group();
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.012, 8, 32), m.teal);
  const blades = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.02, 24), m.white);
  blades.rotation.x = Math.PI / 2;
  fan.add(ring, blades);
  fan.rotation.y = -Math.PI / 2;
  fan.position.set(3.85, 2.15, 3.81);
  sofa.place(fan, true);

  // Bedroom: grey panels, copper strip and light line behind the bed; wood posts at the window bay; TV panel.
  const bed = find('bedroom', false, 4.25, 3);
  bed.add(m.greyWood, 1.82, 2.59, 0, height - 0.12, 0, 0.05);
  bed.add(m.greyWood, 2.8, 3.57, 0, height - 0.12, 0, 0.05);
  bed.add(m.copper, 2.59, 2.8, 0, height - 0.12, 0, 0.03);
  bed.add(m.warmGlow, 1.77, 1.81, 0, height - 0.12, 0.01, 0.045);
  bed.add(m.warmGlow, 3.58, 3.62, 0, height - 0.12, 0.01, 0.045);
  bed.add(m.mahogany, 1.32, 1.41, 0, height - 0.1, 0, 0.24);
  const tv = find('bedroom', false, 8.15, 3);
  tv.add(m.mahogany, 1.4, 1.56, 0, height - 0.1, 0, 0.24);
  tv.add(m.greyWood, 2.15, 3.85, 0.5, 2.5, 0, 0.03);
  for (const u of [1.85, 1.92, 4.06, 4.13]) tv.add(m.copper, u, u + 0.015, 0, height - 0.1, 0, 0.012);
  tv.add(m.screen, 2.52, 3.48, 1.2, 1.76, 0.05, 0.1);

  // Bathroom: mirror over the basin, taps and WC plate.
  const basin = find('bathroom', false, 6.9, 7);
  basin.add(m.chrome, 6.62, 7.43, 1.2, 2.05, 0, 0.03);
  basin.add(m.chrome, 6.97, 7.09, 1.0, 1.04, 0, 0.16);
  for (const u of [8.35, 8.52]) basin.add(m.chrome, u, u + 0.06, 0.95, 1.01, 0, 0.07);
  // The WC hangs on a half-height ledge inside a cavity, set back from the cupboards' wall.
  const cavity = find('bathroom', false, 13.25, 10);
  cavity.add(m.blackMarble, cavity.from, cavity.to, 0, CUT, 0, 0.12);
  cavity.add(m.chrome, 10.28, 10.52, 0.9, 1.05, 0.12, 0.14);
  const shower = find('bathroom', true, 10.9, 10);
  shower.add(m.chrome, 12.28, 12.32, 0.75, 1.1, 0, 0.05);
  shower.add(m.chrome, 12.15, 12.45, 0.72, 0.77, 0, 0.09);
}

// options: room in focus (or null), camera position. Returns true while walls are still moving.
function updateWalls(walls, tall, focus, camera, ease) {
  let moving = false;
  const step = (object, key, target) => {
    const gap = target - object[key];
    if (Math.abs(gap) < 0.002) object[key] = target;
    else {
      object[key] += gap * ease;
      moving = true;
    }
    return object[key];
  };
  const faces = (w) => (camera.x - w.centre.x) * w.normal[0] + (camera.z - w.centre.z) * w.normal[1] > 0;
  for (const wall of walls) {
    // A short return wall only makes sense between two walls that are standing.
    const standing = wall.stub ? focus && wall.beside.every(faces) : focus || !wall.corner;
    const shown = faces(wall) && standing && (!focus || focus === wall.room);
    const low = step(wall.scale, 'low', shown ? 1 : 0.05);
    const high = step(wall.scale, 'high', shown && (focus || !wall.partition) ? 1 : 0.001);
    wall.low.scale.y = low;
    wall.details.visible = low > 0.2;
    wall.high.scale.y = high;
    wall.high.visible = high > 0.01 && low > 0.9;
  }
  for (const item of tall) {
    const facing = (camera.x - item.x) * item.normal[0] + (camera.z - item.z) * item.normal[1] > 0;
    const target = !facing || (focus && focus !== item.room) ? item.low : focus ? 1 : 0.5;
    item.group.scale.y = step(item, 'scale', target);
  }
  return moving;
}

// fine: layered materials (lacquer, velvet) for devices that can afford them.
export function createHouse(layout, fine = true) {
  const m = createMaterials(fine);
  const house = new THREE.Group();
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
    house.add(floor);

    const slab = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 0.16, bevelEnabled: false }), m.curb);
    slab.rotation.x = Math.PI / 2;
    slab.position.y = -0.005;
    house.add(slab);
    floors.push(floor, slab);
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
    // A wall is a partition when another room's wall runs just behind it. The water wall always stays whole.
    wall.partition = walls.some(
      (w) => w.room !== wall.room && w.horizontal === wall.horizontal && near(w.line, wall.line, 0.65) && Math.min(w.to, wall.to) - Math.max(w.from, wall.from) > 0.5,
    );
    // The sides of the living room's window bay would stand alone in the overview.
    wall.corner = !wall.horizontal && wall.to - wall.from < 1.3 && wall.to < 1.3;
    house.add(wall.group);
  }
  dressWalls({ ...layout, walls }, find, m, height);

  const tall = [];
  addFurniture({ layout, house, m, find, tall });

  const waterItem = layout.items.find((i) => i.type === 'waterWall');
  const water = createWaterWall(waterItem, m, height);
  const waterWall = find('lounge', true, 7.0, 9);
  waterWall.partition = false;
  waterWall.details.add(water.group);

  house.traverse((o) => {
    if (o.isMesh && !o.material.isShaderMaterial) {
      o.castShadow = o.castShadow || !o.receiveShadow;
      o.receiveShadow = true;
    }
  });

  return { group: house, water, floors, floorMaterials, updateWalls: (...args) => updateWalls(walls, tall, ...args) };
}
