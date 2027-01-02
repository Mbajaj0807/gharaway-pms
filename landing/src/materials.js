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
  const c = out.getContext('2d');
  c.imageSmoothingQuality = 'high';
  c.drawImage(tiny, 0.5, 0.5, cells, cells, 0, 0, w, h);
  return c.getImageData(0, 0, w, h).data;
}

// Surface detail read from the drawing: light parts stand out (normal map), and how polished each spot is (roughness map).
function surfaceMaps(source, { relief, dark, smudge }, rnd) {
  const w = Math.min(512, source.width);
  const h = Math.max(4, Math.round((source.height * w) / source.width));
  const small = sheet(w, h);
  small.getContext('2d').drawImage(source, 0, 0, w, h);
  const pixels = small.getContext('2d').getImageData(0, 0, w, h);
  const high = new Float32Array(w * h);
  for (let i = 0; i < high.length; i++) high[i] = (pixels.data[i * 4] * 0.3 + pixels.data[i * 4 + 1] * 0.59 + pixels.data[i * 4 + 2] * 0.11) / 255;
  const maps = {};
  if (relief) {
    const normal = sheet(w, h);
    const out = new ImageData(w, h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const dx = (high[y * w + ((x + w - 1) % w)] - high[y * w + ((x + 1) % w)]) * relief;
        const dy = (high[((y + 1) % h) * w + x] - high[((y + h - 1) % h) * w + x]) * relief;
        const k = 127.5 / Math.hypot(dx, dy, 1);
        out.data.set([127.5 + dx * k, 127.5 + dy * k, 127.5 + k, 255], (y * w + x) * 4);
      }
    normal.getContext('2d').putImageData(out, 0, 0);
    maps.normalMap = dataTexture(normal);
  }
  if (dark || smudge) {
    const rough = sheet(w, h);
    const out = new ImageData(w, h);
    const blotch = clouds(w, h, 9, rnd);
    for (let i = 0; i < high.length; i++) {
      const v = 255 * (1 - dark * high[i] - (smudge * blotch[i * 4]) / 255);
      out.data.set([255, v, 0, 255], i * 4);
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
  draw(canvas.getContext('2d', { willReadFrequently: true }), px[0], px[1], rnd);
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
  draw(canvas.getContext('2d', { willReadFrequently: true }), 256, 256, random(seed));
  const { normalMap } = surfaceMaps(canvas, { relief, dark: 0, smudge: 0 });
  normalMap.repeat.setScalar(repeat);
  return normalMap;
}

function marble(base, vein, count, width, grout) {
  return (c, w, h, rnd) => {
    c.fillStyle = base;
    c.fillRect(0, 0, w, h);
    c.strokeStyle = vein;
    for (let i = 0; i < count; i++) {
      let x = rnd() * w;
      let y = rnd() * h;
      let angle = rnd() * Math.PI * 2;
      for (let s = 0; s < 14; s++) {
        c.globalAlpha = 0.15 + rnd() * 0.6;
        c.lineWidth = width * (0.3 + rnd());
        c.beginPath();
        c.moveTo(x, y);
        angle += (rnd() - 0.5) * 1.1;
        x += Math.cos(angle) * w * 0.035;
        y += Math.sin(angle) * w * 0.035;
        c.lineTo(x, y);
        c.stroke();
      }
    }
    c.globalAlpha = 1;
    c.strokeStyle = grout;
    c.lineWidth = 2;
    c.strokeRect(0, 0, w, h);
  };
}

// Large cracked-cell veins, like the lounge floor.
function cells(c, w, h, rnd) {
  c.fillStyle = '#d8d1c4';
  c.fillRect(0, 0, w, h);
  const n = 5;
  const at = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) at.push([(i + 0.15 + rnd() * 0.7) / n, (j + 0.15 + rnd() * 0.7) / n]);
  const p = (i, j) => {
    const [x, y] = at[((j + n) % n) * n + ((i + n) % n)];
    return [(x + Math.floor(i / n)) * w, (y + Math.floor(j / n)) * h];
  };
  c.strokeStyle = '#5f574b';
  for (let j = -1; j <= n; j++)
    for (let i = -1; i <= n; i++)
      for (const [di, dj] of (i + j) % 2 ? [[1, 0], [0, 1]] : [[1, 0], [1, 1]]) {
        const a = p(i, j);
        const b = p(i + di, j + dj);
        c.globalAlpha = 0.7;
        c.lineWidth = 4;
        c.beginPath();
        c.moveTo(...a);
        c.quadraticCurveTo((a[0] + b[0]) / 2 + 14, (a[1] + b[1]) / 2 - 12, ...b);
        c.stroke();
      }
  c.globalAlpha = 1;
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

function planks(c, w, h, rnd) {
  const tones = ['#b9773a', '#c58646', '#ad6b31', '#cf9454', '#b67238'];
  const n = 6;
  for (let i = 0; i < n; i++) {
    const cut = Math.floor(rnd() * h);
    for (const y of [cut - h, cut]) grain(c, (i * w) / n, y, w / n - 1.5, h - 2, tones[(i * 3 + (y < 0 ? 0 : 2)) % 5], '#5d3212', rnd, 22);
  }
}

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

function stone(c, w, h, rnd) {
  const rows = 14;
  c.fillStyle = '#6b655c';
  c.fillRect(0, 0, w, h);
  for (let r = 0; r < rows; r++) {
    let x = 0;
    while (x < w) {
      const len = Math.min(w - x, w * (0.1 + rnd() * 0.24));
      const v = 148 + rnd() * 78;
      c.fillStyle = `rgb(${v},${v * 0.965},${v * 0.9})`;
      c.fillRect(x, (r * h) / rows, len - 2, h / rows - 2);
      c.fillStyle = 'rgba(40,36,30,.28)';
      c.fillRect(x, ((r + 0.72) * h) / rows, len * (0.3 + rnd() * 0.6), (h / rows) * 0.16);
      x += len;
    }
  }
}

// Black, white and grey star tiles from the bathroom floor.
function starTiles(c, w, h) {
  c.fillStyle = '#d3d0c8';
  c.fillRect(0, 0, w, h);
  const n = 2;
  const s = w / n;
  const poly = (fill, pts) => {
    c.fillStyle = fill;
    c.beginPath();
    pts.forEach(([x, y]) => c.lineTo(x * s, y * s));
    c.fill();
  };
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      c.save();
      c.translate(i * s + s / 2, j * s + s / 2);
      for (let q = 0; q < 4; q++) {
        poly('#17171a', [[0, 0], [0.5, 0.18], [0.5, 0.5]]);
        poly('#8f9297', [[0, 0], [0.18, 0.5], [0.34, 0.34]]);
        poly('#17171a', [[0.18, 0.5], [0.5, 0.5], [0.34, 0.34]]);
        c.rotate(Math.PI / 2);
      }
      c.restore();
    }
}

function leaves(c, w, h, rnd) {
  c.fillStyle = '#e6c983';
  c.fillRect(0, 0, w, h);
  c.strokeStyle = '#c9a457';
  c.lineWidth = 2;
  for (let i = 0; i < 4; i++) {
    const x = ((i + 0.5) * w) / 4;
    c.beginPath();
    for (let y = 0; y <= h; y += 8) c.lineTo(x + Math.sin((y / h) * Math.PI * 4) * 7, y);
    c.stroke();
    for (let y = 12; y < h; y += 26) {
      const side = rnd() > 0.5 ? 1 : -1;
      c.beginPath();
      c.ellipse(x + side * 11, y, 9, 4, side * -0.6, 0, 7);
      c.stroke();
    }
  }
}

function granite(c, w, h, rnd) {
  c.fillStyle = '#77736c';
  c.fillRect(0, 0, w, h);
  for (let i = 0; i < 5000; i++) {
    c.fillStyle = ['#3b3935', '#a5a098', '#5a5751'][i % 3];
    c.fillRect(rnd() * w, rnd() * h, 2.5, 2.5);
  }
}

function chevronDoor(c, w, h, rnd) {
  grain(c, 0, 0, w, h, '#7a4a2b', '#3a1e10', rnd, 60);
  c.strokeStyle = '#3a1a09';
  c.lineWidth = 2;
  for (let i = 0; i < 6; i++) {
    c.beginPath();
    c.moveTo(w, h * (0.42 + i * 0.045));
    c.lineTo(w * (0.25 + i * 0.1), h * 0.66);
    c.lineTo(w, h * (0.9 - i * 0.045));
    c.stroke();
  }
}

export function createMaterials(fine = true) {
  layered = fine;
  const threads = normalFrom(weave, 1.6, 7, 3);
  const nap = normalFrom(speckle, 1.2, 5, 5);
  const plaster = normalFrom(speckle, 0.16, 2, 9);
  const lacquer = { clearcoat: 0.55, clearcoatRoughness: 0.16 };
  const cloth = (color, glimmer, roughness = 0.95) =>
    plain(color, roughness, { normalMap: threads, sheen: 0.5, sheenRoughness: 0.55, sheenColor: new THREE.Color(glimmer) });
  return {
    // Floors
    livingFloor: drawn([2.4, 2.4], [1024, 1024], marble('#d9d2c6', '#7d6238', 30, 4, '#b5ab9b'), { roughness: 0.34, dark: -0.1, smudge: 0.45 }),
    loungeFloor: drawn([3, 3], [1024, 1024], cells, { roughness: 0.32, smudge: 0.5 }),
    bedroomFloor: drawn([1.2, 1.8], [768, 1024], planks, { roughness: 0.62, relief: 0.9, dark: 0.35, smudge: 0.25 }),
    bathroomFloor: drawn([0.9, 0.9], [512, 512], starTiles, { roughness: 0.42, smudge: 0.3, relief: 0.06, specularIntensity: 0.2 }),
    // Walls
    cream: plain('#eadfc6', 0.85, { normalMap: plaster }),
    beige: plain('#c9b28e', 0.4, { normalMap: plaster }),
    taupe: plain('#9c8768', 0.35),
    wallpaper: drawn([0.8, 0.8], [512, 512], leaves, { roughness: 0.85, relief: 1.2 }),
    greyRibs: drawn([0.6, 1], [512, 8], ribs('#a3988a', '#7c7265', '#564e44', 16, 0.12), { roughness: 0.42, relief: 2.5 }),
    oakRibs: drawn([0.6, 1], [512, 8], ribs('#d9b077', '#bf935b', '#4a331b', 14, 0.24), { roughness: 0.6, relief: 4 }),
    teakRibs: drawn([0.9, 1], [768, 8], ribs('#c07a30', '#94561c', '#5b3010', 18, 0.14), { roughness: 0.48, relief: 3.5 }),
    darkRibs: drawn([0.5, 1], [512, 8], ribs('#64371f', '#4a2715', '#20100a', 16, 0.2), { roughness: 0.45, relief: 4 }),
    stone: drawn([1.5, 0.95], [1024, 640], stone, { roughness: 1, relief: 2.6, dark: 0.25 }),
    blackMarble: drawn([1.6, 1.2], [1024, 768], marble('#1f1f23', '#f0f0f2', 8, 2.2, '#a59f92'), { roughness: 0.22, smudge: 0.5 }),
    // Joinery
    mahogany: drawn([0.9, 1.8], [512, 1024], wood('#63381f', '#26110a'), { roughness: 0.55, relief: 0.6, dark: 0.3, ...lacquer }),
    walnut: drawn([0.9, 1.8], [512, 1024], wood('#4f3123', '#1c0e08'), { roughness: 0.58, relief: 0.6, dark: 0.3 }),
    greyWood: drawn([0.7, 1.8], [512, 1024], wood('#8b8178', '#4a433d'), { roughness: 0.75, relief: 0.9, dark: 0.25 }),
    redWood: drawn([0.9, 0.9], [512, 512], wood('#79452a', '#33180c'), { roughness: 0.55, relief: 0.6, dark: 0.3, ...lacquer }),
    door: drawn([0.9, 2.1], [512, 1194], chevronDoor, { roughness: 0.55, relief: 1.2, dark: 0.3, ...lacquer }),
    // Blinds
    loungeBlind: drawn([1, 0.2], [8, 64], stripes('#efe6cf', '#2c2823', 0.45), { roughness: 0.9, emissive: '#3a2d18' }),
    livingBlind: drawn([1, 0.17], [8, 64], stripes('#d8bf8d', '#7c6647', 0.5), { roughness: 0.9, emissive: '#3a2a12' }),
    bedroomBlind: drawn([1, 0.2], [8, 64], stripes('#dcb983', '#5e331a', 0.5), { roughness: 0.9, emissive: '#3a2510' }),
    // Fabrics
    sofa: plain('#57443e', 0.9, { normalMap: nap, sheen: 0.7, sheenRoughness: 0.4, sheenColor: new THREE.Color('#a98a7c') }),
    sofaBed: cloth('#70604a', '#b09a78'),
    salmon: cloth('#d57a63', '#ffb9a6'),
    teal: cloth('#2f8290', '#8fd6e0'),
    sage: cloth('#4c6a60', '#9fc0b2'),
    linen: cloth('#f1ebe0', '#ffffff'),
    leather: plain('#d3c2a2', 0.5, { normalMap: nap }),
    blueVelvet: plain('#1f4f86', 0.8, { normalMap: nap, sheen: 1, sheenRoughness: 0.3, sheenColor: new THREE.Color('#6fa8ec') }),
    // Fittings
    curb: plain('#3a302a', 0.9),
    frame: plain('#35353a', 0.5),
    white: plain('#f2efe8', 0.3),
    ceramic: plain('#ffffff', 0.3, { clearcoat: 1, clearcoatRoughness: 0.04 }),
    marbleTop: drawn([1, 1], [512, 512], marble('#d9d2c6', '#7d6238', 12, 3, '#d9d2c6'), { roughness: 0.3, smudge: 0.3 }),
    quartz: plain('#f0e9da', 0.25),
    gloss: plain('#cfb890', 0.4, { clearcoat: 0.8, clearcoatRoughness: 0.08 }),
    black: plain('#121212', 0.25),
    screen: plain('#08090b', 0.08),
    blackGlass: plain('#14100d', 0.05),
    chrome: plain('#d9d9d9', 0.15, { metalness: 1 }),
    brass: plain('#d8a54a', 0.25, { metalness: 1 }),
    copper: plain('#c77c4a', 0.15, { metalness: 1 }),
    seam: plain('#8f7f66', 0.8),
    bronze: plain('#5d4636', 0.3, { metalness: 0.8 }),
    granite: drawn([0.6, 0.6], [512, 512], granite, { roughness: 0.6, relief: 0.5, smudge: 0.3 }),
    soil: plain('#3b2618', 1),
    leaf: plain('#5f9a35', 0.6, { side: THREE.DoubleSide }),
    palm: plain('#3f7a2c', 0.6, { side: THREE.DoubleSide }),
    // Lights
    warmGlow: glow('#ffc672', 1.8),
    whiteGlow: glow('#ffe6b8', 1.5),
    fridgeGlow: glow('#2f7dff', 1.7),
  };
}
