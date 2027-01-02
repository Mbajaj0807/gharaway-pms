// Surfaces drawn on canvases to match the photos. Each texture covers `size` metres and repeats.
import * as THREE from 'three';

// Same pattern on every load.
function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const READ = { willReadFrequently: true }; // Keeps drawings off the graphics card: reading them back from there is slow.
const sheet = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });

function dataTexture(canvas, repeat = 1) {
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.setScalar(repeat);
  texture.anisotropy = 4;
  return texture;
}

// Blotchy grey that repeats without a seam.
function clouds(w, h, cells, rnd) {
  const tiny = sheet(cells + 2, cells + 2);
  const t = tiny.getContext('2d');
  const grid = Array.from({ length: cells * cells }, () => Math.floor(rnd() * 256));
  for (let y = 0; y < cells + 2; y++)
    for (let x = 0; x < cells + 2; x++) {
      const v = grid[(y % cells) * cells + (x % cells)];
      t.fillStyle = `rgb(${v},${v},${v})`;
      t.fillRect(x, y, 1, 1);
    }
  const out = sheet(w, h);
  const c = out.getContext('2d', READ);
  c.imageSmoothingQuality = 'high';
  c.drawImage(tiny, 0.5, 0.5, cells, cells, 0, 0, w, h);
  return c.getImageData(0, 0, w, h).data;
}

// Surface detail read from the drawing: light parts stand out (normal map), and how polished each spot is (roughness map).
function surfaceMaps(source, { relief, dark, smudge }, rnd) {
  const w = Math.min(512, source.width);
  const h = Math.max(4, Math.round((source.height * w) / source.width));
  const small = sheet(w, h).getContext('2d', READ);
  small.drawImage(source, 0, 0, w, h);
  const pixels = small.getImageData(0, 0, w, h);
  const high = new Float32Array(w * h);
  for (let i = 0; i < high.length; i++) high[i] = (pixels.data[i * 4] * 0.3 + pixels.data[i * 4 + 1] * 0.59 + pixels.data[i * 4 + 2] * 0.11) / 255;
  const maps = {};
  if (relief) {
    const normal = sheet(w, h);
    const out = new ImageData(w, h);
    const to = out.data;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const dx = (high[y * w + ((x + w - 1) % w)] - high[y * w + ((x + 1) % w)]) * relief;
        const dy = (high[((y + 1) % h) * w + x] - high[((y + h - 1) % h) * w + x]) * relief;
        const k = 127.5 / Math.sqrt(dx * dx + dy * dy + 1);
        const i = (y * w + x) * 4;
        to[i] = 127.5 + dx * k;
        to[i + 1] = 127.5 + dy * k;
        to[i + 2] = 127.5 + k;
        to[i + 3] = 255;
      }
    normal.getContext('2d').putImageData(out, 0, 0);
    maps.normalMap = dataTexture(normal);
  }
  if (dark || smudge) {
    const rough = sheet(w, h);
    const out = new ImageData(w, h);
    const to = out.data;
    const blotch = clouds(w, h, 9, rnd);
    for (let i = 0; i < high.length; i++) {
      to[i * 4] = to[i * 4 + 3] = 255;
      to[i * 4 + 1] = 255 * (1 - dark * high[i] - (smudge * blotch[i * 4]) / 255);
    }
    rough.getContext('2d').putImageData(out, 0, 0);
    maps.roughnessMap = dataTexture(rough);
  }
  return maps;
}

// relief: depth of the surface. dark: extra roughness of dark parts such as grout and grain. smudge: uneven polish.
function drawn(size, px, draw, { relief = 0, dark = 0, smudge = 0, ...options } = {}) {
  const canvas = sheet(px[0], px[1]);
  const rnd = random(px[0] + px[1] + draw.length + Math.round(size[0] * 100));
  draw(canvas.getContext('2d', READ), px[0], px[1], rnd);
  const map = dataTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const material = physical({ map, roughness: 0.6, ...options, ...surfaceMaps(canvas, { relief, dark, smudge }, rnd) });
  material.userData.size = size;
  return material;
}

const LAYERS = ['clearcoat', 'clearcoatRoughness', 'sheen', 'sheenColor', 'sheenRoughness', 'specularIntensity'];
let layered = true;
function physical(options) {
  const extra = LAYERS.some((key) => key in options);
  if (extra && layered) return new THREE.MeshPhysicalMaterial(options);
  return new THREE.MeshStandardMaterial(Object.fromEntries(Object.entries(options).filter(([key]) => !LAYERS.includes(key))));
}

const plain = (color, roughness = 0.7, options = {}) => physical({ color, roughness, ...options });
const glow = (color, intensity = 1.6) =>
  new THREE.MeshStandardMaterial({ color: '#000', emissive: color, emissiveIntensity: intensity });

function weave(c, w, h, rnd) {
  const n = 32;
  const s = w / n;
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const g = (x + y) % 2 ? c.createLinearGradient(x * s, 0, (x + 1) * s, 0) : c.createLinearGradient(0, y * s, 0, (y + 1) * s);
      const v = 150 + rnd() * 70;
      g.addColorStop(0, '#333');
      g.addColorStop(0.5, `rgb(${v},${v},${v})`);
      g.addColorStop(1, '#333');
      c.fillStyle = g;
      c.fillRect(x * s, y * s, s, s);
    }
}

function speckle(c, w, h, rnd) {
  const data = clouds(w, h, 48, rnd);
  c.putImageData(new ImageData(new Uint8ClampedArray(data), w, h), 0, 0);
}

function normalFrom(draw, relief, repeat, seed) {
  const canvas = sheet(256, 256);
  draw(canvas.getContext('2d', READ), 256, 256, random(seed));
  const { normalMap } = surfaceMaps(canvas, { relief, dark: 0, smudge: 0 });
  normalMap.repeat.setScalar(repeat);
  return normalMap;
}

function grain(c, x, y, w, h, base, dark, rnd, lines = 26) {
  c.save();
  c.beginPath();
  c.rect(x, y, w, h);
  c.clip();
  c.fillStyle = base;
  c.fillRect(x, y, w, h);
  c.strokeStyle = dark;
  for (let i = 0; i < lines; i++) {
    const gx = x + rnd() * w;
    const bend = (rnd() - 0.5) * w * 0.12;
    c.globalAlpha = 0.08 + rnd() * 0.22;
    c.lineWidth = 0.6 + rnd() * 2.4;
    c.beginPath();
    c.moveTo(gx, y);
    c.bezierCurveTo(gx + bend, y + h * 0.3, gx - bend, y + h * 0.7, gx, y + h);
    c.stroke();
  }
  c.restore();
}

const wood = (base, dark) => (c, w, h, rnd) => grain(c, 0, 0, w, h, base, dark, rnd, 60);

// Ribs with a dark gap between them.
const ribs = (face, edge, gap, n, gapShare) => (c, w, h) => {
  c.fillStyle = gap;
  c.fillRect(0, 0, w, h);
  const step = w / n;
  for (let i = 0; i < n; i++) {
    const g = c.createLinearGradient(i * step, 0, (i + 1 - gapShare) * step, 0);
    g.addColorStop(0, edge);
    g.addColorStop(0.45, face);
    g.addColorStop(1, edge);
    c.fillStyle = g;
    c.fillRect(i * step, 0, step * (1 - gapShare), h);
  }
};

const stripes = (light, dark, share) => (c, w, h) => {
  c.fillStyle = light;
  c.fillRect(0, 0, w, h);
  c.fillStyle = dark;
  c.fillRect(0, 0, w, h * share);
};

// Washroom floor: squares with two half-dark, half-grey diamonds between dark bars, every other square turned.
function starTiles(c, w, h, rnd) {
  c.fillStyle = '#d6d3ca';
  c.fillRect(0, 0, w, h);
  const s = w / 2;
  const poly = (fill, pts) => {
    c.fillStyle = fill;
    c.beginPath();
    pts.forEach(([x, y]) => c.lineTo((x - 0.5) * s, (y - 0.5) * s));
    c.fill();
  };
  for (let j = 0; j < 2; j++)
    for (let i = 0; i < 2; i++) {
      c.save();
      c.translate(i * s + s / 2, j * s + s / 2);
      if ((i + j) % 2) c.rotate(Math.PI / 2);
      for (const y of [0, 1]) poly('#232427', [[0.02, y], [0.98, y], [0.8, Math.abs(y - 0.2)], [0.2, Math.abs(y - 0.2)]]);
      for (const x of [0.25, 0.75]) {
        poly('#232427', [[x - 0.23, 0.5], [x, 0.27], [x, 0.73]]);
        poly('#85898b', [[x + 0.23, 0.5], [x, 0.27], [x, 0.73]]);
      }
      c.restore();
    }
  for (let i = 0; i < 900; i++) {
    c.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,.035)' : 'rgba(0,0,0,.04)';
    c.fillRect(rnd() * w, rnd() * h, 4 + rnd() * 26, 2 + rnd() * 9);
  }
}

// Black marble slabs, 1.2 by 0.6 m, with thin broken white veins and pale joints.
function blackSlabs(c, w, h, rnd) {
  c.fillStyle = '#1d1d21';
  c.fillRect(0, 0, w, h);
  c.lineCap = 'round';
  const vein = (x, y, angle, length, width) => {
    while (length > 0) {
      const step = 8 + rnd() * 16;
      const turn = angle + (rnd() - 0.5) * 0.6;
      const [nx, ny] = [x + Math.cos(turn) * step, y + Math.sin(turn) * step];
      c.globalAlpha = 0.25 + rnd() * 0.7;
      c.lineWidth = width * (0.35 + rnd() * 1.1);
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(nx, ny);
      c.stroke();
      if (width > 1 && rnd() < 0.12) vein(nx, ny, angle + (rnd() > 0.5 ? 0.7 : -0.7), length * 0.35, width * 0.5);
      [x, y] = [nx, ny];
      length -= step;
    }
  };
  c.strokeStyle = '#d9d9dc';
  for (let i = 0; i < 16; i++) vein(rnd() * w, rnd() * h, -0.95 + (rnd() - 0.5) * 0.6, 200 + rnd() * 520, 0.9 + rnd() * 1.4);
  c.globalAlpha = 1;
  c.strokeStyle = '#a59c84';
  c.lineWidth = 3;
  for (const y of [0, h / 2, h]) {
    c.beginPath();
    c.moveTo(0, y);
    c.lineTo(w, y);
    c.stroke();
  }
  c.strokeStyle = '#6d6858';
  c.beginPath();
  c.moveTo(0, 0);
  c.lineTo(0, h);
  c.stroke();
}

// White marble with brown and red streaks, the round table's top.
function streaks(c, w, h, rnd) {
  c.fillStyle = '#ece6dc';
  c.fillRect(0, 0, w, h);
  for (let i = 0; i < 34; i++) {
    c.strokeStyle = ['#8c3b2b', '#a8794f', '#6f6a66', '#c29a6b'][i % 4];
    c.globalAlpha = 0.12 + rnd() * 0.4;
    c.lineWidth = 1 + rnd() * 7;
    const y = h * (0.1 + 0.8 * rnd());
    c.beginPath();
    c.moveTo(0, y);
    c.bezierCurveTo(w * 0.3, y + (rnd() - 0.5) * 90, w * 0.6, y + (rnd() - 0.5) * 120, w, y + (rnd() - 0.5) * 90);
    c.stroke();
  }
  c.globalAlpha = 1;
}

// Velvet cushion with an embroidered golden feather.
const feather = (base) => (c, w, h, rnd) => {
  c.fillStyle = base;
  c.fillRect(0, 0, w, h);
  c.strokeStyle = '#d8ab62';
  c.lineCap = 'round';
  c.translate(w / 2, h / 2);
  c.rotate(0.75);
  c.lineWidth = 3;
  c.beginPath();
  c.moveTo(0, h * 0.42);
  c.quadraticCurveTo(-w * 0.07, 0, w * 0.03, -h * 0.4);
  c.stroke();
  for (let i = 0; i < 26; i++) {
    const t = i / 25;
    const y = h * (0.3 - t * 0.68);
    const x = -w * 0.035 + w * 0.065 * t * t;
    const long = w * 0.17 * Math.sin(Math.PI * (0.12 + t * 0.82));
    for (const side of [-1, 1]) {
      c.globalAlpha = 0.65 + rnd() * 0.35;
      c.lineWidth = 1.6;
      c.beginPath();
      c.moveTo(x, y);
      c.quadraticCurveTo(x + side * long * 0.6, y - h * 0.02, x + side * long, y - h * 0.085);
      c.stroke();
    }
  }
  c.globalAlpha = 1;
};

// Teal cushion with golden palm leaves.
function leafPrint(c, w, h, rnd) {
  c.fillStyle = '#47666a';
  c.fillRect(0, 0, w, h);
  for (let i = 0; i < 26; i++) {
    c.save();
    c.translate(rnd() * w, rnd() * h);
    c.rotate(rnd() * 6.3);
    c.strokeStyle = ['#b08d5b', '#c9ab78', '#8f774f'][i % 3];
    c.lineWidth = 5;
    for (let k = -4; k <= 4; k++) {
      c.beginPath();
      c.moveTo(0, 0);
      c.quadraticCurveTo(k * 7, -26, k * 13, -48 + Math.abs(k) * 6);
      c.stroke();
    }
    c.restore();
  }
}

// Granite cut into narrow upright pieces with pale joints.
function graniteJoints(c, w, h, rnd) {
  granite(c, w, h, rnd);
  c.fillStyle = '#b9b2a2';
  for (let i = 0; i < 5; i++) c.fillRect((i * w) / 5, 0, 5, h);
}

function granite(c, w, h, rnd) {
  c.fillStyle = '#77736c';
  c.fillRect(0, 0, w, h);
  for (let i = 0; i < 5000; i++) {
    c.fillStyle = ['#3b3935', '#a5a098', '#5a5751'][i % 3];
    c.fillRect(rnd() * w, rnd() * h, 2.5, 2.5);
  }
}

// Door veneer with its carved chevrons.
const carvedDoor = (veneer) => (c, w, h) => {
  c.drawImage(veneer, 0, 0, w, h);
  c.strokeStyle = 'rgba(38,16,6,.85)';
  c.lineWidth = 3;
  for (let i = 0; i < 6; i++) {
    c.beginPath();
    c.moveTo(w, h * (0.3 + i * 0.045));
    c.lineTo(w * (0.16 + i * 0.13), h * 0.57);
    c.lineTo(w, h * (0.84 - i * 0.045));
    c.stroke();
  }
};

// Zebra blind: cloth bands with the sheer, darker bands between them.
const zebra = (cloth, sheer, trim) => (c, w, h, rnd) => {
  c.fillStyle = sheer;
  c.fillRect(0, 0, w, h);
  c.fillStyle = cloth;
  c.fillRect(0, h * 0.42, w, h * 0.58);
  if (trim) {
    c.fillStyle = trim;
    c.fillRect(0, h * 0.1, w, h * 0.07);
    c.fillRect(0, h * 0.26, w, h * 0.05);
  }
  for (let i = 0; i < 500; i++) {
    c.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,.05)' : 'rgba(0,0,0,.06)';
    c.fillRect(rnd() * w, rnd() * h, 10 + rnd() * 40, 1);
  }
};

// Surfaces cut from photos of the flat, straightened and evened out.
const FILES = import.meta.glob('./images/tex-*.webp', { eager: true, import: 'default', query: '?url' });
export async function loadPictures() {
  const names = Object.keys(FILES);
  const pictures = await Promise.all(
    names.map(async (name) => {
      const picture = new Image();
      picture.src = FILES[name];
      await picture.decode();
      return picture;
    }),
  );
  return Object.fromEntries(names.map((name, i) => [name.match(/tex-(.+)\.webp/)[1], pictures[i]]));
}

// fine: layered materials (lacquer, velvet) for devices that can afford them. pictures: from loadPictures().
export function createMaterials(fine, pictures) {
  layered = fine;
  const threads = normalFrom(weave, 1.6, 7, 3);
  const nap = normalFrom(speckle, 0.9, 5, 5);
  const plaster = normalFrom(speckle, 0.16, 2, 9);
  const lacquer = { clearcoat: 0.55, clearcoatRoughness: 0.16 };
  const cloth = (color, glimmer, roughness = 0.95, coarse = 1) =>
    plain(color, roughness, { normalMap: threads, normalScale: new THREE.Vector2(coarse, coarse), sheen: 0.5, sheenRoughness: 0.55, sheenColor: new THREE.Color(glimmer) });
  // size: what the picture measures in the flat, in metres.
  const real = (name, size, options) => {
    const picture = pictures[name];
    return drawn(size, [picture.width, picture.height], (c, w, h) => c.drawImage(picture, 0, 0, w, h), options);
  };
  const print = (draw, px, glimmer) => drawn([1, 1], px, draw, { roughness: 0.92, sheen: 0.6, sheenRoughness: 0.45, sheenColor: new THREE.Color(glimmer) });
  const materials = {
    // Floors
    livingFloor: real('living-floor', [2.4, 2.4], { color: '#dfe2ec', roughness: 0.3, smudge: 0.35 }),
    loungeFloor: real('lounge-floor', [2.5, 2.2], { color: '#d6dcee', roughness: 0.3, smudge: 0.4 }),
    bedroomFloor: real('planks', [1.15, 2.2], { color: '#f3f2f0', roughness: 0.6, relief: 0.5, dark: 0.25, smudge: 0.2 }),
    bathroomFloor: drawn([0.62, 0.62], [512, 512], starTiles, { roughness: 0.42, smudge: 0.3, relief: 0.06, specularIntensity: 0.2 }),
    // Walls
    cream: plain('#eee2c8', 0.85, { normalMap: plaster }),
    ceiling: plain('#f6eee0', 0.9, { emissive: '#5a4e3c' }),
    beige: plain('#cdb896', 0.4, { normalMap: plaster }),
    taupe: plain('#94805f', 0.22, { clearcoat: 0.8, clearcoatRoughness: 0.06 }),
    wallpaper: real('wallpaper', [1.0, 2.15], { color: '#fff0f4', roughness: 0.85, relief: 0.4 }),
    greyRibs: drawn([0.64, 1], [512, 8], ribs('#96897a', '#85786a', '#4b4137', 13, 0.07), { roughness: 0.32, relief: 2.2 }),
    consoleRibs: drawn([0.64, 1], [512, 8], ribs('#8f8375', '#7e7264', '#40372f', 16, 0.1), { roughness: 0.4, relief: 2.5 }),
    oakRibs: real('oak', [0.44, 2.75], { color: '#eef0ff', roughness: 0.6, relief: 2 }),
    bayRibs: drawn([0.6, 1], [512, 8], ribs('#d8b27c', '#cda56f', '#7d5a34', 17, 0.14), { roughness: 0.6, relief: 2.5 }),
    teakRibs: real('teak', [1.0, 2.75], { color: '#fff6e0', roughness: 0.4, relief: 1.6, ...lacquer }),
    teakCeiling: real('teak', [1.0, 2.75], { color: '#fff6e0', roughness: 0.55, relief: 1.2 }),
    darkRibs: drawn([0.5, 1], [512, 8], ribs('#64371f', '#4a2715', '#20100a', 16, 0.2), { roughness: 0.45, relief: 4 }),
    stone: real('stone', [1.9, 0.92], { color: '#e9efff', roughness: 0.95, relief: 2.4, dark: 0.1 }),
    blackMarble: drawn([1.2, 1.2], [1024, 1024], blackSlabs, { roughness: 0.16, smudge: 0.35 }),
    // Joinery
    mahogany: real('mahogany', [0.5, 1.35], { roughness: 0.42, relief: 0.3, dark: 0.15, ...lacquer }),
    walnut: real('walnut', [0.42, 2.0], { roughness: 0.55, relief: 0.4, dark: 0.2 }),
    greyWood: real('grey-wood', [0.32, 1.1], { roughness: 0.7, relief: 0.7, dark: 0.2 }),
    redWood: real('red-wood', [0.62, 0.27], { roughness: 0.42, relief: 0.3, dark: 0.1, ...lacquer }),
    wenge: drawn([0.5, 0.5], [512, 512], wood('#3a2a20', '#0f0a07'), { roughness: 0.6, relief: 1.6, dark: 0.3 }),
    door: drawn([0.9, 2.1], [512, 1194], carvedDoor(pictures.mahogany), { color: '#ffd9b0', roughness: 0.45, relief: 1, dark: 0.1, ...lacquer }),
    gap: plain('#1a1310', 0.9),
    // Blinds
    loungeBlind: drawn([1, 0.17], [256, 64], zebra('#e6dcc4', '#3a352d'), { roughness: 0.9, emissive: '#2a2010' }),
    livingBlind: drawn([1, 0.13], [256, 64], zebra('#7d7263', '#a89470', '#e2cf9f'), { roughness: 0.75, emissive: '#1d1509' }),
    bedroomBlind: drawn([1, 0.17], [256, 64], zebra('#7a4322', '#c9a05f', '#e4c387'), { roughness: 0.8, emissive: '#2a1a0a' }),
    // Fabrics
    sofa: plain('#4f3d3b', 0.92, { normalMap: nap, sheen: 0.75, sheenRoughness: 0.4, sheenColor: new THREE.Color('#a58a84') }),
    sofaBed: cloth('#675b49', '#b0a085'),
    salmonFeather: print(feather('#b97869'), [384, 384], '#ffb9a6'),
    tealFeather: print(feather('#2e7f8e'), [384, 384], '#8fd6e0'),
    leafPrint: print(leafPrint, [384, 384], '#b9cfc8'),
    teal: cloth('#2c6168', '#86b9b8'),
    linen: cloth('#efe9df', '#ffffff', 0.95, 0.3),
    leather: plain('#d2c4a8', 0.42, { normalMap: nap }),
    blueVelvet: plain('#1b4379', 0.8, { normalMap: nap, sheen: 1, sheenRoughness: 0.3, sheenColor: new THREE.Color('#6fa8ec'), side: THREE.DoubleSide }),
    // Fittings
    frame: plain('#3a3a3d', 0.5),
    white: plain('#f2efe8', 0.3),
    ceramic: plain('#ffffff', 0.3, { clearcoat: 1, clearcoatRoughness: 0.04, side: THREE.DoubleSide }),
    marbleTop: drawn([0.6, 0.6], [512, 512], streaks, { roughness: 0.25 }),
    quartz: plain('#f1ead9', 0.25),
    gloss: plain('#c9b08b', 0.35, { clearcoat: 0.9, clearcoatRoughness: 0.06 }),
    black: plain('#121212', 0.3),
    screen: plain('#08090b', 0.08),
    blackGlass: plain('#0d0a09', 0.04),
    mirror: plain('#c9ced2', 0.04, { metalness: 1 }),
    chrome: plain('#d9d9d9', 0.15, { metalness: 1 }),
    steel: plain('#a9abad', 0.35, { metalness: 0.9 }),
    brass: plain('#dba94e', 0.2, { metalness: 1 }),
    goldMat: plain('#e3cfa6', 0.42, { metalness: 0.45 }),
    amber: plain('#d79a3c', 0.08, { transparent: true, opacity: 0.45 }),
    copper: plain('#a96a42', 0.12, { metalness: 1 }),
    seam: plain('#8f7f66', 0.8),
    bronze: plain('#4a382c', 0.35, { metalness: 0.7 }),
    bronzeSheet: plain('#7d6552', 0.3, { metalness: 0.85, side: THREE.DoubleSide }),
    switchPlate: plain('#6b5b49', 0.35, { metalness: 0.4 }),
    switchKey: plain('#94826b', 0.4),
    fanBlue: plain('#1f9fc4', 0.35),
    fanBlade: plain('#7fc4dc', 0.3, { transparent: true, opacity: 0.8 }),
    granite: drawn([0.6, 0.6], [512, 512], granite, { roughness: 0.45, relief: 0.4, smudge: 0.3 }),
    graniteJoints: drawn([0.7, 0.6], [512, 440], graniteJoints, { roughness: 0.5, relief: 0.5 }),
    soil: plain('#3b2618', 1),
    leaf: plain('#6fae3f', 0.5, { side: THREE.DoubleSide }),
    palm: plain('#3f7a2c', 0.6, { side: THREE.DoubleSide }),
    petal: plain('#ffffff', 0.85),
    creamPot: plain('#eadfae', 0.4),
    vase: plain('#77766b', 0.6),
    paper: plain('#efdcc4', 0.8, { side: THREE.DoubleSide }),
    ribbon: plain('#d98aa0', 0.6),
    violet: plain('#5a3aa0', 0.4),
    // Lights
    warmGlow: glow('#ffc672', 1.8),
    coolGlow: glow('#fff6e8', 2.2),
    whiteGlow: glow('#ffe6b8', 1.5),
    fridgeGlow: glow('#2f7dff', 1.3),
  };
  // The light lines brighten the wood around them.
  Object.assign(materials.teakCeiling, { emissiveMap: materials.teakCeiling.map, emissive: new THREE.Color('#ffffff'), emissiveIntensity: 0.3 });
  return materials;
}
