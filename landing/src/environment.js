// High dynamic range surroundings (HDRI) drawn in code: warm ceiling lights, a faint glow from the closed blinds, dark floor.
import * as THREE from 'three';

const W = 256;
const H = 128;

// Soft-edged rectangle in degrees: heading (0 = window side, 90 = right of the plan) and height above the horizon.
const PANELS = [
  { at: [0, 18], size: [52, 20], colour: [0.7, 0.62, 0.5] }, // Window bay
  { at: [88, 20], size: [40, 15], colour: [0.5, 0.45, 0.37] }, // Lounge windows
  { at: [180, 62], size: [70, 7], colour: [12, 10, 7.6] }, // Ceiling coves
  { at: [0, 66], size: [70, 6], colour: [12, 10, 7.6] },
  { at: [270, 58], size: [34, 7], colour: [10, 8.4, 6.4] },
  { at: [120, 74], size: [16, 5], colour: [19, 16, 12] }, // Spots
  { at: [230, 76], size: [16, 5], colour: [19, 16, 12] },
];

export function createEnvironment(renderer) {
  const data = new Uint16Array(W * H * 4);
  const edge = (distance, half) => 1 - THREE.MathUtils.smoothstep(distance, half * 0.8, half * 1.25);
  for (let j = 0; j < H; j++) {
    const height = ((j + 0.5) / H - 0.5) * 180;
    for (let i = 0; i < W; i++) {
      const heading = ((i + 0.5) / W) * 360 - 90;
      const up = THREE.MathUtils.smoothstep(height, -25, 45);
      const colour = [0.1 + 0.42 * up, 0.075 + 0.36 * up, 0.055 + 0.28 * up];
      for (const p of PANELS) {
        const across = Math.abs(((heading - p.at[0] + 540) % 360) - 180);
        const k = edge(across, p.size[0]) * edge(Math.abs(height - p.at[1]), p.size[1]);
        for (let c = 0; c < 3; c++) colour[c] += p.colour[c] * k;
      }
      const o = (j * W + i) * 4;
      for (let c = 0; c < 3; c++) data[o + c] = THREE.DataUtils.toHalfFloat(colour[c]);
      data[o + 3] = THREE.DataUtils.toHalfFloat(1);
    }
  }
  const sky = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.HalfFloatType);
  sky.mapping = THREE.EquirectangularReflectionMapping;
  sky.minFilter = sky.magFilter = THREE.LinearFilter;
  sky.wrapS = THREE.RepeatWrapping;
  sky.needsUpdate = true;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const { texture } = pmrem.fromEquirectangular(sky);
  pmrem.dispose();
  sky.dispose();
  return texture;
}
