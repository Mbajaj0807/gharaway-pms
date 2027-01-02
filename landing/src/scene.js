// Camera, lights and movement. The page says how far along the walk the visitor is; the camera follows at eye height.
import * as THREE from 'three';
import { createEffects, createFloorMirror } from './effects.js';
import { createEnvironment } from './environment.js';
import { createHouse } from './house.js';
import { loadPictures } from './materials.js';
import { LAST, walk } from './route.js';

// Lamps under the ceilings: x, height, z, power.
const LAMPS = [
  [2.05, 2.25, 3.9, 3.4],
  [2.05, 2.25, 1.6, 3.0],
  [6.2, 2.2, 3.9, 3.2],
  [6.4, 2.2, 1.9, 3.0],
  [7.35, 2.2, 6.1, 3.6], // The washroom's narrow entrance
  [8.3, 2.3, 8.4, 6],
  [11.0, 2.3, 9.6, 6],
  [10.7, 2.3, 1.6, 4.2],
  [10.7, 2.3, 4.4, 3.8],
];

// view(): where the middle of the view belongs in the container, and its focal length, in pixels.
export async function mountHouse(container, layout, view) {
  const pictures = await loadPictures();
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
  scene.environmentIntensity = 0.62;

  const house = createHouse(layout, !small, pictures);
  scene.add(house.group);

  // Stands for all the small ceiling lights: comes from above and gives the furniture its shadows.
  const sun = new THREE.DirectionalLight('#fff3e4', 1.1);
  sun.position.set(7.4, 14, 4.2);
  sun.target.position.set(6.6, 0, 5.1);
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(small ? 1024 : 2048);
  sun.shadow.radius = small ? 9 : 18; // About 18 cm at its softest
  Object.assign(sun.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8, near: 1, far: 30 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);
  const lamps = [house.water.lamp];
  for (const [x, y, z, power] of LAMPS) {
    const lamp = new THREE.PointLight('#fff5e9', power * 1.25, 5.5, 1.8);
    lamp.position.set(x, y, z);
    scene.add(lamp);
    lamps.push(lamp);
  }

  const camera = new THREE.PerspectiveCamera(65, 1, 0.06, 40);
  // Up and down swipes scroll the page; sideways swipes look around.
  renderer.domElement.style.touchAction = 'pan-y';

  const bounds = new THREE.Box3();
  for (const room of layout.rooms) for (const [x, z] of room.outline) bounds.expandByPoint(new THREE.Vector3(x, 0, z));

  scene.updateMatrixWorld(true);
  const mirror = createFloorMirror(renderer, scene, camera, house.floors);
  for (const { material, shine } of house.floorMaterials) mirror.apply(material, shine);
  const effects = createEffects(renderer, scene, camera, { bounds, sun, lamps, steps: small ? 10 : 18, samples: 4 });

  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let place = 0; // Where on the walk: 2.5 is halfway from stop 2 to stop 3.
  let shownPlace = 0;
  // Where the visitor looked by dragging, in degrees, and how fast the head still turns.
  const spin = { turn: 0, tilt: 0, speed: 0 };
  const lean = { turn: 0, tilt: 0, toTurn: 0, toTilt: 0 }; // Small sway towards the cursor.

  const target = new THREE.Vector3();
  function aim(dt) {
    const step = Math.abs(place - shownPlace);
    if (step) {
      // Walking on lets go of the visitor's own look around.
      spin.turn -= Math.round(spin.turn / 360) * 360;
      const keep = Math.exp(-step * 12);
      spin.turn *= keep;
      spin.tilt *= keep;
      spin.speed = 0;
      shownPlace = place;
    }
    if (!dragging && Math.abs(spin.speed) > 0.5) {
      spin.turn += spin.speed * dt;
      spin.speed *= Math.exp(-dt * 3.5);
    }
    const sway = 1 - Math.exp(-dt * 4);
    lean.turn += (lean.toTurn - lean.turn) * sway;
    lean.tilt += (lean.toTilt - lean.tilt) * sway;
    if (Math.abs(lean.toTurn - lean.turn) < 0.01) lean.turn = lean.toTurn;
    if (Math.abs(lean.toTilt - lean.tilt) < 0.01) lean.tilt = lean.toTilt;

    const look = walk(place, camera.position);
    const yaw = THREE.MathUtils.degToRad(look.yaw + spin.turn + lean.turn);
    const pitch = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(look.pitch + spin.tilt + lean.tilt, -60, 60));
    target.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)).add(camera.position);
    camera.lookAt(target);
  }

  // Only the room the visitor is in and the ones its open doors lead to are drawn.
  const inside = (outline, x, z) => outline.reduce((odd, [x1, z1], i) => {
    const [x2, z2] = outline[(i + 1) % outline.length];
    return z1 > z !== z2 > z && x < ((x2 - x1) * (z - z1)) / (z2 - z1) + x1 ? !odd : odd;
  }, false);
  const NEXT = { living: ['bedroom'], bedroom: ['living', 'bathroom', 'lounge'], bathroom: ['bedroom'], lounge: ['bedroom'] };
  let current = null;
  function openRooms() {
    const { x, z } = camera.position;
    current = layout.rooms.find((r) => inside(r.outline, x, z))?.id ?? current ?? 'living';
    for (const [id, room] of Object.entries(house.rooms)) room.visible = id === current || NEXT[current].includes(id);
  }

  let dragging = null;
  const surface = renderer.domElement;
  surface.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    dragging = { id: e.pointerId, x: e.clientX, y: e.clientY, at: e.timeStamp };
    spin.speed = 0;
    surface.setPointerCapture(e.pointerId);
  });
  surface.addEventListener('pointermove', (e) => {
    if (dragging?.id === e.pointerId) {
      const by = ((e.clientX - dragging.x) / Math.min(container.clientWidth, 900)) * -90;
      spin.turn += by;
      if (e.pointerType === 'mouse') spin.tilt = THREE.MathUtils.clamp(spin.tilt + (e.clientY - dragging.y) * 0.1, -50, 50);
      const time = Math.max(1, e.timeStamp - dragging.at) / 1000;
      if (!calm) spin.speed = THREE.MathUtils.clamp(mixSpeed(spin.speed, by / time), -220, 220);
      Object.assign(dragging, { x: e.clientX, y: e.clientY, at: e.timeStamp });
    }
  });
  const mixSpeed = (old, now) => old * 0.6 + now * 0.4;
  const release = (e) => {
    if (dragging?.id !== e.pointerId) return;
    if (e.timeStamp - dragging.at > 80) spin.speed = 0;
    dragging = null;
  };
  surface.addEventListener('pointerup', release);
  surface.addEventListener('pointercancel', release);
  if (!calm && matchMedia('(hover: hover)').matches)
    addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return;
      lean.toTurn = (e.clientX / innerWidth - 0.5) * 5;
      lean.toTilt = (e.clientY / innerHeight - 0.5) * -3;
    });

  const timer = new THREE.Timer();
  let seconds = 0;
  let settled = false;
  let turn = 0;
  const here = new THREE.Matrix4();

  // On slower devices the picture is drawn with fewer pixels while it moves, when nobody can tell,
  // and sharp again as soon as it stands still.
  let inMotion = 1; // Share of the full sharpness used while moving.
  let share = 1; // The share in use now.
  function sizePictures() {
    const k = sharpness * share;
    const [w, h] = [container.clientWidth * k, container.clientHeight * k];
    effects.setSize(w, h);
    mirror.setSize(w * (small ? 0.3 : 0.4), h * (small ? 0.3 : 0.4));
  }
  function sizeCanvas() {
    renderer.setPixelRatio(sharpness);
    renderer.setSize(container.clientWidth, container.clientHeight);
    sizePictures();
  }

  const slow = { moving: 0, still: 0 };
  let stillFor = 0;
  let drawn = 0;
  function keepUp(dt, still) {
    stillFor = still ? stillFor + 1 : 0;
    const wanted = stillFor > 8 ? 1 : inMotion;
    if (wanted !== share) {
      share = wanted;
      sizePictures();
      return;
    }
    if (++drawn < 20) return;
    const kind = still ? 'still' : 'moving';
    slow[kind] = dt > 1 / 45 ? slow[kind] + 1 : Math.max(0, slow[kind] - 0.5);
    if (slow[kind] < (still ? 40 : 12)) return;
    slow[kind] = drawn = 0;
    if (!still) inMotion = Math.max(0.5, inMotion * 0.8);
    else if (sharpness > 0.75) {
      sharpness = Math.max(0.75, sharpness * 0.8);
      sizeCanvas();
    }
  }

  function resize() {
    const { clientWidth: w, clientHeight: h } = container;
    if (!w || !h) return;
    sizeCanvas();
    if (settled) frame();
  }

  // Fits the lens to the free part of the screen; true if that changed since the last picture.
  let lens = '';
  function fitLens() {
    const { clientWidth: w, clientHeight: h } = container;
    const { x, y, focal } = view();
    const now = [w, h, x, y, focal].join();
    if (now === lens) return false;
    lens = now;
    camera.aspect = w / h;
    camera.fov = 2 * THREE.MathUtils.radToDeg(Math.atan(h / 2 / focal));
    camera.setViewOffset(w, h, w / 2 - x, h / 2 - y, w, h);
    return true;
  }

  function frame() {
    timer.update();
    const passed = timer.getDelta();
    const dt = Math.min(passed, 0.1);
    seconds += dt;
    aim(dt);
    const refitted = fitLens();
    camera.updateMatrixWorld();
    if (!calm) house.water.update(seconds);
    openRooms();
    if (!settled) renderer.shadowMap.needsUpdate = true;
    settled = true;
    // While the view stands still, reflections and fog change slowly: redraw them every third frame, in turn.
    const still = !refitted && here.equals(camera.matrixWorld);
    here.copy(camera.matrixWorld);
    if (passed < 0.25) keepUp(passed, still); // Longer gaps mean the tab was in the background.
    turn = (turn + 1) % 3;
    if (!still || turn === 0) mirror.render();
    effects.render(calm ? 0 : seconds, !still || turn === 1);
  }

  let running = false;
  new ResizeObserver(resize).observe(container);
  resize();

  return {
    async prepare() {
      for (const room of Object.values(house.rooms)) room.visible = true;
      await effects.prepare();
      // The mirrors show the room around them, pictured once from where they hang.
      for (const { material, at } of house.mirrors) {
        const probe = new THREE.CubeCamera(0.1, 30, new THREE.WebGLCubeRenderTarget(512, { type: THREE.HalfFloatType }));
        probe.position.set(...at);
        scene.add(probe);
        probe.update(renderer, scene);
        scene.remove(probe);
        material.envMap = probe.renderTarget.texture;
        material.needsUpdate = true;
      }
      await effects.prepare();
    },
    show: (at) => (place = THREE.MathUtils.clamp(at, 0, LAST)),
    // Turns the head by about this many degrees.
    turn: (degrees) => (calm ? (spin.turn += degrees) : (spin.speed = degrees * 3.5)),
    // Stops drawing while other content covers the model.
    run(on) {
      if (on === running) return;
      running = on;
      renderer.setAnimationLoop(on ? frame : null);
    },
    frame,
    renderer,
  };
}
