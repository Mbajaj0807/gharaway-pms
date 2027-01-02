import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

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

export function soft(material, x0, x1, y0, y1, z0, z1, radius = 0.06) {
  const size = [x1 - x0, y1 - y0, z1 - z0];
  const mesh = new THREE.Mesh(new RoundedBoxGeometry(...size, 3, Math.min(radius, ...size.map((s) => s / 2.05))), material);
  mesh.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  return mesh;
}

export function cylinder(material, x, z, y0, y1, r, top = r) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(top, r, y1 - y0, 32), material);
  mesh.position.set(x, (y0 + y1) / 2, z);
  return mesh;
}

export function cushion(material, size, x, y, z, rx = 0, ry = 0, rz = 0) {
  const mesh = new THREE.Mesh(new RoundedBoxGeometry(size, size, 0.13, 3, 0.06), material);
  mesh.position.set(x, y, z);
  mesh.rotation.set(rx, ry, rz, 'YXZ');
  return mesh;
}

const LEAF = (() => {
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  s.quadraticCurveTo(0.5, 0.35, 0, 1);
  s.quadraticCurveTo(-0.5, 0.35, 0, 0);
  return new THREE.ShapeGeometry(s, 5);
})();

function leafCloud(material, count, place) {
  const mesh = new THREE.InstancedMesh(LEAF, material, count);
  const o = new THREE.Object3D();
  for (let i = 0; i < count; i++) {
    place(o, i);
    o.updateMatrix();
    mesh.setMatrixAt(i, o.matrix);
  }
  return mesh;
}

export function pottedPlant(m, x, y, z, size = 0.3) {
  const plant = new THREE.Group();
  plant.add(cylinder(m.white, 0, 0, 0, size * 0.4, size * 0.17, size * 0.23));
  plant.add(
    leafCloud(m.leaf, 34, (o, i) => {
      const a = i * 2.4;
      const out = (0.1 + (i % 7) * 0.05) * size;
      o.position.set(Math.cos(a) * out, size * (0.4 + (i % 5) * 0.1), Math.sin(a) * out);
      o.rotation.set(0.5 + (i % 4) * 0.25, Math.PI / 2 - a, 0, 'YXZ');
      o.scale.setScalar(size * (0.3 + (i % 3) * 0.06));
    }),
  );
  plant.position.set(x, y, z);
  return plant;
}

// Feathery palm: curved fronds with narrow leaflets on both sides.
export function palm(m, x, y, z, height, seed = 0) {
  const fronds = 8;
  const pairs = 11;
  const mesh = leafCloud(m.palm, fronds * pairs * 2, (o, i) => {
    const frond = Math.floor(i / (pairs * 2));
    const t = (Math.floor((i % (pairs * 2)) / 2) + 2) / (pairs + 2);
    const side = i % 2 ? 1 : -1;
    const a = frond * 2.4 + seed;
    const reach = height * (0.3 + (frond % 3) * 0.1);
    const out = reach * t * t;
    o.position.set(Math.cos(a) * out, height * (1 - frond * 0.05) * Math.sin(t * 1.75), Math.sin(a) * out);
    o.rotation.set(0.9 + t * 0.5, Math.PI / 2 - a + side * 0.95, 0, 'YXZ');
    o.scale.set(0.09, height * 0.27 * (1.15 - t * 0.5), 1);
  });
  mesh.position.set(x, y, z);
  return mesh;
}
