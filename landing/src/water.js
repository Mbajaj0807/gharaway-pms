// The lounge's water wall: ribbed dark stone with water running down and four coloured lights at its foot.
import * as THREE from 'three';
import { box } from './shapes.js';

const COLOURS = ['#1c4bff', '#10d65a', '#ff2317'].map((c) => new THREE.Color(c));
const HOLD = 6; // Seconds per colour.

export function createWaterWall(item, m, height) {
  const [x, y, w, d] = item.rect;
  const group = new THREE.Group();
  const front = y;
  const back = y + d;
  const side = 0.3;
  const sill = 0.5;
  const top = height - 0.3;

  group.add(box(m.graniteJoints, x, x + w, 0, sill - 0.035, front, back));
  group.add(box(m.granite, x, x + w, sill - 0.035, sill, front - 0.02, back));
  group.add(box(m.frame, x, x + side, sill, height, front + 0.12, back));
  group.add(box(m.frame, x + w - side, x + w, sill, height, front + 0.12, back));
  group.add(box(m.frame, x + side, x + w - side, top, height, front + 0.12, back));

  const material = new THREE.ShaderMaterial({
    uniforms: { time: { value: 0 }, light: { value: COLOURS[0].clone() }, size: { value: new THREE.Vector2(w - side * 2, top - sill) } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      varying vec2 vUv;
      uniform float time;
      uniform vec3 light;
      uniform vec2 size;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
      }
      void main() {
        vec2 p = vUv * size;
        float rib = 0.55 + 0.45 * sin(p.y * 150.0 + noise(vec2(p.x * 30.0, 1.0)) * 1.5);
        float flow = noise(vec2(p.x * 26.0, p.y * 9.0 + time * 2.6)) * noise(vec2(p.x * 60.0, p.y * 24.0 + time * 4.0));
        float beams = 0.0;
        for (int i = 0; i < 4; i++) {
          float at = size.x * (0.16 + 0.225 * float(i));
          float tall = i == 2 ? 1.25 : (i == 3 ? 0.55 : 0.85);
          float spread = 0.14 + p.y * 0.16;
          beams += exp(-pow((p.x - at) / spread, 2.0)) * exp(-pow(max(p.y - 0.18, 0.0) / tall, 1.5)) * smoothstep(-0.05, 0.2, p.y);
        }
        vec3 colour = vec3(0.030, 0.026, 0.024) * (0.6 + rib) + vec3(0.10) * flow * rib;
        colour += light * beams * (0.55 + 0.45 * rib) * (0.75 + 1.9 * flow);
        gl_FragColor = vec4(colour, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const sheet = new THREE.Mesh(new THREE.PlaneGeometry(w - side * 2, top - sill), material);
  sheet.rotation.y = Math.PI;
  sheet.position.set(x + w / 2, (sill + top) / 2, front + 0.25);
  group.add(sheet);

  // Spills the same colour onto the lounge floor.
  const lamp = new THREE.PointLight(COLOURS[0], 9, 4.5, 1.6);
  lamp.position.set(x + w / 2, 0.9, front - 0.25);
  group.add(lamp);

  return {
    group,
    lamp,
    update(seconds) {
      const turn = seconds / HOLD;
      const i = Math.floor(turn) % COLOURS.length;
      const blend = THREE.MathUtils.smoothstep(turn % 1, 0.78, 1);
      material.uniforms.time.value = seconds % 600;
      material.uniforms.light.value.lerpColors(COLOURS[i], COLOURS[(i + 1) % COLOURS.length], blend);
      lamp.color.copy(material.uniforms.light.value);
    },
  };
}
