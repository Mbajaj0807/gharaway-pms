// Camera, lights and movement. mountHouse(element, layout) is all a landing page needs.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { createEffects, createFloorMirror } from './effects.js';
import { createEnvironment } from './environment.js';
import { createHouse } from './house.js';

// Where the camera stands: degrees clockwise from the window side of the plan, and degrees above the floor.
const VIEWS = {
  all: { turn: 28, tilt: 55 },
  living: { turn: 222, tilt: 38 },
  bedroom: { turn: 52, tilt: 36 },
  bathroom: { turn: 202, tilt: 46 },
  lounge: { turn: 32, tilt: 34 },
};

const LAMPS = [
  [2.05, 2.3, 3.2, 3.6],
  [2.05, 2.0, 0.9, 1.8],
  [6.1, 2.3, 3.0, 3.6],
  [6.3, 2.1, 0.9, 1.8],
  [8.3, 2.2, 8.6, 5.5],
  [10.8, 2.2, 9.2, 5.5],
  [10.7, 2.4, 2.0, 2.6],
  [10.7, 2.4, 4.6, 2.2],
];

// padding: pixels at the top and bottom that the page covers with its own text and buttons.
export function mountHouse(container, layout, padding = () => [0, 0]) {
  // Phones get simpler materials, smaller shadows and fewer fog steps.
  const small = matchMedia('(pointer: coarse)').matches || innerWidth < 700;
  const renderer = new THREE.WebGLRenderer({ powerPreference: 'high-performance' });
  renderer.setClearColor('#000', 0);
  // Smooth edges, tone mapping and colour all happen in effects.js.
  let sharpness = Math.min(devicePixelRatio, 1.5);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  container.append(renderer.domElement);

  const scene = new THREE.Scene();
  scene.environment = createEnvironment(renderer);
  scene.environmentIntensity = 0.14;

  const house = createHouse(layout, !small);
  scene.add(house.group);

  const sun = new THREE.DirectionalLight('#fff3e4', 1.6);
  sun.position.set(10.5, 13, -4.2);
  sun.target.position.set(6.6, 0, 4.8);
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(small ? 1024 : 2048);
  sun.shadow.radius = small ? 9 : 18; // About 18 cm at its softest
  Object.assign(sun.shadow.camera, { left: -10, right: 10, top: 10, bottom: -10, near: 1, far: 30 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);
  const lamps = [house.water.lamp];
  for (const [x, y, z, power] of LAMPS) {
    const lamp = new THREE.PointLight('#ffe2c0', power, 5.5, 1.8);
    lamp.position.set(x, y, z);
    scene.add(lamp);
    lamps.push(lamp);
  }

  const camera = new THREE.PerspectiveCamera(28, 1, 0.5, 120);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enablePan = false;
  controls.enableZoom = false; // Keep the wheel for scrolling the page.
  controls.enableDamping = true;
  controls.minPolarAngle = 0.15;
  controls.maxPolarAngle = 1.15;
  // Up and down swipes scroll the page; sideways swipes turn the model.
  renderer.domElement.style.touchAction = 'pan-y';

  const boxes = { all: new THREE.Box3() };
  for (const room of layout.rooms) {
    boxes[room.id] = new THREE.Box3();
    for (const [x, z] of room.outline) for (const y of [0, room.id === 'bathroom' ? 2 : 2.4]) boxes[room.id].expandByPoint(new THREE.Vector3(x, y, z));
    boxes.all.union(boxes[room.id]);
  }
  boxes.all.max.y = 1.6;

  scene.updateMatrixWorld(true);
  const mirror = createFloorMirror(renderer, scene, camera, house.floors);
  for (const { material, shine } of house.floorMaterials) mirror.apply(material, shine);
  const effects = createEffects(renderer, scene, camera, { bounds: boxes.all, sun, lamps, steps: small ? 10 : 18, samples: 4 });

  const direction = (turn, tilt) => {
    const [a, b] = [THREE.MathUtils.degToRad(turn), THREE.MathUtils.degToRad(tilt)];
    return new THREE.Vector3(Math.sin(a) * Math.cos(b), Math.sin(b), -Math.cos(a) * Math.cos(b));
  };

  // Distance at which every corner of the box stays in frame.
  function distance(box, target, toCamera) {
    const right = new THREE.Vector3(0, 1, 0).cross(toCamera).normalize();
    const up = toCamera.clone().cross(right);
    const v = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * clear;
    const h = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect;
    let far = 0;
    for (let i = 0; i < 8; i++) {
      const p = new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(target);
      far = Math.max(far, Math.abs(p.dot(right)) / h + p.dot(toCamera), Math.abs(p.dot(up)) / v + p.dot(toCamera));
    }
    return far * 1.06;
  }

  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let focus = null;
  let flight = null;
  let clear = 1; // Share of the height that is free of page content.

  function goTo(id, instantly) {
    focus = id === 'all' ? null : id;
    const view = VIEWS[id];
    const target = boxes[id].getCenter(new THREE.Vector3());
    const end = new THREE.Spherical().setFromVector3(direction(view.turn, view.tilt));
    end.radius = distance(boxes[id], target, direction(view.turn, view.tilt));
    const start = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
    // Take the shorter way round.
    while (end.theta - start.theta > Math.PI) end.theta -= Math.PI * 2;
    while (end.theta - start.theta < -Math.PI) end.theta += Math.PI * 2;
    flight = { start, end, from: controls.target.clone(), target, t: instantly || calm ? 1 : 0 };
  }

  function sizePictures(w, h) {
    renderer.setPixelRatio(sharpness);
    renderer.setSize(w, h);
    effects.setSize(w * sharpness, h * sharpness);
    const share = small ? 0.3 : 0.4;
    mirror.setSize(w * sharpness * share, h * sharpness * share);
  }

  // Draws fewer pixels if this device cannot keep up.
  let slow = 0;
  let drawn = 0;
  function keepUp(dt) {
    if (++drawn < 30 || sharpness <= 0.75) return;
    slow = dt > 1 / 40 ? slow + 1 : Math.max(0, slow - 1);
    if (slow < 30) return;
    slow = drawn = 0;
    sharpness = Math.max(0.75, sharpness * 0.8);
    sizePictures(container.clientWidth, container.clientHeight);
  }

  function resize() {
    const { clientWidth: w, clientHeight: h } = container;
    if (!w || !h) return;
    sizePictures(w, h);
    camera.aspect = w / h;
    const [top, bottom] = padding();
    clear = Math.max(0.3, (h - top - bottom) / h);
    camera.setViewOffset(w, h, 0, (bottom - top) / 2, w, h);
    goTo(focus ?? 'all', true);
  }

  const timer = new THREE.Timer();
  let seconds = 0;
  let settled = false;
  let turn = 0;
  const here = new THREE.Matrix4();
  function frame() {
    timer.update();
    const passed = timer.getDelta();
    const dt = Math.min(passed, 0.1);
    seconds += dt;
    if (passed < 0.25) keepUp(passed); // Longer gaps mean the tab was in the background.
    if (flight) {
      flight.t = Math.min(1, flight.t + dt / 1.5);
      const k = flight.t * flight.t * (3 - 2 * flight.t);
      const s = new THREE.Spherical(
        THREE.MathUtils.lerp(flight.start.radius, flight.end.radius, k),
        THREE.MathUtils.lerp(flight.start.phi, flight.end.phi, k),
        THREE.MathUtils.lerp(flight.start.theta, flight.end.theta, k),
      );
      controls.target.lerpVectors(flight.from, flight.target, k);
      camera.position.setFromSpherical(s).add(controls.target);
      if (flight.t === 1) flight = null;
    }
    controls.update();
    camera.updateMatrixWorld();
    if (!calm) house.water.update(seconds);
    const moving = house.updateWalls(focus, camera.position, settled && !calm ? 1 - Math.exp(-dt * 7) : 1);
    if (moving || !settled) renderer.shadowMap.needsUpdate = true;
    settled = true;
    // While the view stands still, reflections and fog change slowly: redraw them every third frame, in turn.
    const still = !moving && here.equals(camera.matrixWorld);
    here.copy(camera.matrixWorld);
    turn = (turn + 1) % 3;
    if (!still || turn === 0) mirror.render();
    effects.render(calm ? 0 : seconds, !still || turn === 1);
  }

  controls.addEventListener('start', () => (flight = null));
  camera.position.set(5, 20, -12);
  const resizer = new ResizeObserver(resize);
  resizer.observe(container);
  resize();
  // Draw only while the model is on screen.
  const watcher = new IntersectionObserver(([entry]) => renderer.setAnimationLoop(entry.isIntersecting ? frame : null));
  watcher.observe(container);

  return { goTo, renderer, scene, camera, effects, mirror, sun, sharpness: () => sharpness };
}
