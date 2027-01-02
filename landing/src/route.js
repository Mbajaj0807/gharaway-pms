// The guest's walk through the flat: where they stand at each stop, what they look at, and the steps between.
// Positions are plan metres [x, z]; looks are points [x, height, z].
import * as THREE from 'three';

export const EYES = 1.55;

// One entry per stop of the page. via: the way there from the stop before, around the furniture and through the doors.
const STOPS = [
  { at: [1.2, 4.95], look: [2.35, 1.2, 1.0] }, // A few steps inside the front door
  { via: [[2.1, 4.55]], at: [3.35, 4.55], look: [0.9, 0.95, 1.5] },
  { via: [[2.4, 4.6]], at: [1.3, 4.45], look: [3.1, 0.95, 1.6] },
  { via: [[2.4, 4.5], [3.5, 4.5], [4.5, 4.5], [6.0, 4.35]], at: [7.2, 4.3], look: [4.9, 1.05, 2.5] },
  { via: [[7.45, 4.5], [7.6, 5.1], [7.65, 6.2], [7.9, 7.6], [8.5, 8.6]], at: [9.4, 8.8], look: [7.5, 1.1, 7.0] },
  { via: [[8.5, 8.3], [7.85, 7.4], [7.65, 6.2], [7.6, 5.1], [7.2, 4.2], [7.1, 2.6], [7.3, 1.2], [7.9, 0.68], [8.6, 0.64]], at: [10.0, 0.85], look: [10.9, 1.2, 6.6] },
  { via: [[9.6, 3.0]], at: [9.1, 5.2], look: [12.0, 1.3, 0.4] },
];

const DEG = 180 / Math.PI;
const yawTo = ([x, z], [tx, tz]) => Math.atan2(tx - x, z - tz) * DEG;
const near = (yaw, to) => yaw - Math.round((yaw - to) / 360) * 360;

function leg(from, to) {
  const points = [from.at, ...to.via, to.at];
  const curve = new THREE.CatmullRomCurve3(points.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, 'centripetal');
  curve.arcLengthDivisions = 300;
  const length = curve.getLength();
  // Turns from the last view into the walking direction, and near the end towards the next view.
  const yaws = [];
  const n = 120;
  const t = new THREE.Vector3();
  for (let i = 0; i <= n; i++) {
    const k = i / n;
    curve.getTangentAt(Math.min(k + 0.35 / length, 1), t);
    const ahead = Math.atan2(t.x, -t.z) * DEG;
    yaws.push(near(ahead, yaws.at(-1) ?? from.yaw));
  }
  const last = near(to.yaw, yaws.at(-1));
  const turn = Math.min(0.45, 1.3 / length);
  const mixed = yaws.map((yaw, i) => {
    const k = i / n;
    const start = 1 - THREE.MathUtils.smoothstep(k, 0, turn);
    const end = THREE.MathUtils.smoothstep(k, 1 - turn * 1.3, 1);
    return yaw + (from.yaw - yaw) * start + (last - yaw) * end;
  });
  // Averaged over about a step, as heads turn smoothly.
  const wide = Math.round((n * 0.45) / length);
  const smooth = mixed.map((_, i) => {
    const reach = Math.min(wide, i, n - i);
    let sum = 0;
    for (let j = -reach; j <= reach; j++) sum += mixed[i + j];
    return sum / (reach * 2 + 1);
  });
  return { curve, length, yaws: smooth, last };
}

const stops = STOPS.map((s) => ({ ...s, yaw: yawTo(s.at, [s.look[0], s.look[2]]), pitch: Math.atan2(s.look[1] - EYES, Math.hypot(s.look[0] - s.at[0], s.look[2] - s.at[1])) * DEG }));
// Each leg starts with the turn the one before ended with, so the head never spins round between them.
const legs = [];
for (let i = 1; i < stops.length; i++) {
  const from = { ...stops[i - 1], yaw: legs.at(-1)?.last ?? stops[0].yaw };
  legs.push(leg(from, stops[i]));
}

// place: 2.5 is halfway from stop 2 to stop 3. Fills position and returns the look in degrees.
export function walk(place, position) {
  const i = Math.min(Math.floor(place), legs.length - 1);
  const k = place - i;
  const { curve, length, yaws } = legs[i];
  curve.getPointAt(k, position);
  const at = k * (yaws.length - 1);
  const j = Math.min(Math.floor(at), yaws.length - 2);
  // A hint of footsteps.
  const moving = Math.min(1, Math.min(k, 1 - k) * 8);
  position.y = EYES + Math.sin((k * length * Math.PI * 2) / 1.4) * 0.008 * moving;
  const level = THREE.MathUtils.lerp(stops[i].pitch, stops[i + 1].pitch, k) * (1 - moving) - 5 * moving;
  return { yaw: THREE.MathUtils.lerp(yaws[j], yaws[j + 1], at - j), pitch: level };
}

export const LAST = legs.length;
