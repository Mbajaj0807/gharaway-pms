// Soft shadows, floor reflections, volumetric fog and colour grading.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

// Shadows sharp where things touch and softer further away. three.js blurs all shadows equally, so its filter is replaced.
// If a later three.js words this differently, the replacement does nothing and its own filter stays.
THREE.ShaderChunk.shadowmap_pars_fragment = THREE.ShaderChunk.shadowmap_pars_fragment.replace(
  /shadow = \(\s*texture\( shadowMap, vec3\( shadowCoord\.xy \+ vogelDiskSample\( 0, 5, phi \)[\s\S]*?\) \* 0\.2;/,
  `float lit = 0.0;
  for (int i = 0; i < 6; i++) lit += texture(shadowMap, vec3(shadowCoord.xy + vogelDiskSample(i, 6, phi) * radius, shadowCoord.z - 0.003));
  shadow = lit / 6.0;
  // Only the edges of shadows need the full work.
  if (shadow > 0.001 && shadow < 0.999) {
  float away = 0.0;
  for (int i = 0; i < 6; i++) away += 1.0 - texture(shadowMap, vec3(shadowCoord.xy + vogelDiskSample(i, 6, phi) * radius, shadowCoord.z - 0.022));
  float spread = mix(0.16, 1.0, smoothstep(0.0, 0.8, away / 6.0));
  shadow = 0.0;
  for (int i = 0; i < 16; i++) shadow += texture(shadowMap, vec3(shadowCoord.xy + vogelDiskSample(i, 16, phi) * radius * spread, shadowCoord.z - 0.003 * spread));
  shadow /= 16.0;
  }`,
);

// All floors lie at height 0, so one mirrored picture of the flat serves every room.
export function createFloorMirror(renderer, scene, camera, hidden) {
  const target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  const matrix = new THREE.Matrix4();
  const mirrored = new THREE.PerspectiveCamera();
  const look = new THREE.Vector3();
  const half = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);

  return {
    target,
    apply(material, strength) {
      const shine = (material.userData.shine = { value: strength });
      material.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, { mirrorMap: { value: target.texture }, mirrorMatrix: { value: matrix }, mirrorStrength: shine });
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nuniform mat4 mirrorMatrix;\nvarying vec4 vMirror;')
          .replace('#include <project_vertex>', '#include <project_vertex>\nvMirror = mirrorMatrix * modelMatrix * vec4(transformed, 1.0);');
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nuniform sampler2D mirrorMap;\nuniform float mirrorStrength;\nvarying vec4 vMirror;')
          .replace(
            '#include <opaque_fragment>',
            `{
              vec2 at = vMirror.xy / vMirror.w + (normal - nonPerturbedNormal).xy * 0.05;
              float blur = clamp(roughnessFactor * 4.5, 0.0, 4.0);
              vec2 reach = exp2(blur) * 0.9 / vec2(textureSize(mirrorMap, 0));
              vec4 seen = textureLod(mirrorMap, at, blur) * 0.36;
              seen += 0.16 * (textureLod(mirrorMap, at + reach * vec2(1.0, 0.4), blur) + textureLod(mirrorMap, at + reach * vec2(-0.4, 1.0), blur));
              seen += 0.16 * (textureLod(mirrorMap, at + reach * vec2(-1.0, -0.4), blur) + textureLod(mirrorMap, at + reach * vec2(0.4, -1.0), blur));
              float facing = saturate(dot(geometryNormal, geometryViewDir));
              float share = min(mirrorStrength * (0.55 + 0.45 * pow(1.0 - facing, 2.0)), 0.9);
              outgoingLight = outgoingLight * (1.0 - share * seen.a) + min(seen.rgb, vec3(1.6)) * share;
            }
            #include <opaque_fragment>`,
          );
      };
    },
    setSize: (w, h) => target.setSize(Math.max(4, Math.round(w)), Math.max(4, Math.round(h))),
    render() {
      camera.updateMatrixWorld();
      mirrored.position.setFromMatrixPosition(camera.matrixWorld);
      camera.getWorldDirection(look).add(mirrored.position);
      mirrored.up.set(0, 1, 0).transformDirection(camera.matrixWorld);
      mirrored.position.y *= -1;
      mirrored.up.y *= -1;
      look.y *= -1;
      mirrored.lookAt(look);
      mirrored.updateMatrixWorld();
      // A mirror swaps left and right, so the sideways shift of the picture swaps too.
      mirrored.projectionMatrix.copy(camera.projectionMatrix);
      mirrored.projectionMatrix.elements[8] *= -1;
      mirrored.projectionMatrixInverse.copy(mirrored.projectionMatrix).invert();
      matrix.copy(half).multiply(mirrored.projectionMatrix).multiply(mirrored.matrixWorldInverse);

      for (const o of hidden) o.visible = false;
      renderer.setRenderTarget(target);
      renderer.render(scene, mirrored);
      renderer.setRenderTarget(null);
      for (const o of hidden) o.visible = true;
    },
  };
}

const QUAD = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

// options: bounds of the flat, sun, lamps that light the fog (the water wall's first, as it glows strongest), steps through the fog, samples for smooth edges.
export function createEffects(renderer, scene, camera, { bounds, sun, lamps, steps, samples }) {
  const picture = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples });
  picture.depthTexture = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType);
  const mist = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false });

  const fog = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    defines: { STEPS: steps, LAMPS: lamps.length },
    uniforms: {
      depthMap: { value: picture.depthTexture },
      unproject: { value: new THREE.Matrix4() },
      eye: { value: new THREE.Vector3() },
      low: { value: bounds.min.clone().add(new THREE.Vector3(-1.6, 0, -1.6)).setY(-0.7) },
      high: { value: bounds.max.clone().add(new THREE.Vector3(1.6, 0, 1.6)).setY(2.9) },
      shadowMap: { value: null },
      shadowMatrix: { value: sun.shadow.matrix },
      sunColour: { value: new THREE.Color() },
      lampAt: { value: lamps.map((l) => l.getWorldPosition(new THREE.Vector3())) },
      lampColour: { value: lamps.map(() => new THREE.Color()) },
      density: { value: 0.055 },
      time: { value: 0 },
    },
    vertexShader: QUAD,
    fragmentShader: `
      varying vec2 vUv;
      uniform sampler2D depthMap;
      uniform sampler2DShadow shadowMap;
      uniform mat4 unproject, shadowMatrix;
      uniform vec3 eye, low, high, sunColour;
      uniform vec3 lampAt[LAMPS];
      uniform vec3 lampColour[LAMPS];
      uniform float density, time;
      float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
      float noise(vec3 p) {
        vec3 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
                   mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
      }
      void main() {
        vec4 end = unproject * vec4(vec3(vUv, texture2D(depthMap, vUv).r) * 2.0 - 1.0, 1.0);
        vec3 ray = end.xyz / end.w - eye;
        float far = length(ray);
        ray /= far;
        vec3 a = (low - eye) / ray, b = (high - eye) / ray;
        vec3 near3 = min(a, b), far3 = max(a, b);
        float from = max(max(near3.x, near3.y), max(near3.z, 0.0));
        float to = min(min(far3.x, far3.y), min(far3.z, far));
        gl_FragColor = vec4(0.0);
        if (to <= from) return;
        float stride = (to - from) / float(STEPS);
        float start = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        float clear = 1.0;
        vec3 light = vec3(0.0);
        for (int i = 0; i < STEPS; i++) {
          vec3 p = eye + ray * (from + (float(i) + start) * stride);
          vec3 inside = min(p - low, high - p);
          float amount = smoothstep(0.0, 1.8, min(inside.x, inside.z)) * smoothstep(0.0, 0.7, inside.y);
          amount *= exp(-max(p.y, 0.0) * 0.8) * (0.35 + 1.3 * noise(p * vec3(0.9, 1.5, 0.9) + vec3(time * 0.1, -time * 0.03, time * 0.06)));
          float block = density * amount * stride;
          vec4 s = shadowMatrix * vec4(p, 1.0);
          vec3 glow = vec3(0.030, 0.031, 0.036) + sunColour * texture(shadowMap, s.xyz / s.w);
          for (int k = 0; k < LAMPS; k++) {
            vec3 d = lampAt[k] - p;
            glow += lampColour[k] / (dot(d, d) + 0.35);
          }
          light += clear * glow * block;
          clear *= exp(-block);
        }
        gl_FragColor = vec4(light, 1.0 - clear);
      }`,
  });

  const grade = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: {
      picture: { value: picture.texture },
      depthMap: { value: picture.depthTexture },
      mist: { value: mist.texture },
      toneMappingExposure: { value: 1.08 },
      contrast: { value: 0.3 },
      saturation: { value: 1.02 },
      shadowTint: { value: new THREE.Vector3(-0.012, 0.0, 0.018) },
      lightTint: { value: new THREE.Vector3(0.008, 0.002, -0.006) },
      vignette: { value: 0.3 },
      aspect: { value: 1 },
    },
    vertexShader: QUAD,
    fragmentShader: `
      varying vec2 vUv;
      uniform sampler2D picture, mist, depthMap;
      uniform vec3 shadowTint, lightTint;
      uniform float contrast, saturation, vignette, aspect;
      #include <tonemapping_pars_fragment>
      void main() {
        // Blend across strong edges: bright lines on dark would look jagged otherwise.
        vec2 dot1 = 0.5 / vec2(textureSize(picture, 0));
        vec4 flat3d = texture2D(picture, vUv);
        vec4 blend = vec4(0.0);
        float least = 1.0, most = 0.0, share = 0.0;
        for (int i = 0; i < 4; i++) {
          vec4 n = texture2D(picture, vUv + dot1 * vec2(i < 2 ? -1.0 : 1.0, i % 2 == 0 ? -1.3 : 1.3));
          float l = dot(n.rgb, vec3(0.2126, 0.7152, 0.0722));
          float w = 1.0 / (1.0 + l);
          least = min(least, l * w);
          most = max(most, l * w);
          blend += n * w;
          share += w;
        }
        flat3d = mix(flat3d, blend / share, smoothstep(0.06, 0.25, most - least));
        float middle = length((vUv - vec2(0.5, 0.52)) * vec2(min(aspect, 1.6), 1.0));
        vec3 behind = mix(vec3(0.088, 0.054, 0.034), vec3(0.016, 0.011, 0.009), smoothstep(0.0, 0.85, middle));
        vec3 c = flat3d.rgb + behind * (1.0 - flat3d.a);

        // Smooth the half-size fog, but not across the edges of things.
        vec2 px = 1.0 / vec2(textureSize(mist, 0));
        float here = texture2D(depthMap, vUv).r;
        vec4 haze = vec4(0.0);
        float total = 0.0;
        for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) {
          vec2 at = vUv + vec2(x, y) * px * 1.2;
          float w = 1.0 / (0.0004 + abs(texture2D(depthMap, at).r - here));
          haze += texture2D(mist, at) * w;
          total += w;
        }
        haze /= total;
        c = c * (1.0 - haze.a) + haze.rgb;

        c = sRGBTransferOETF(vec4(ACESFilmicToneMapping(c), 1.0)).rgb;
        // Cool shadows, warm highlights, a little more contrast and colour, darker corners.
        float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
        c += mix(shadowTint, lightTint, smoothstep(0.1, 0.8, luma)) * smoothstep(0.0, 0.12, luma);
        c = mix(vec3(luma), c, saturation);
        c = clamp(c, 0.0, 1.0);
        c = mix(c, c * c * (3.0 - 2.0 * c), contrast);
        c *= 1.0 - vignette * smoothstep(0.45, 1.05, middle);
        c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
        gl_FragColor = vec4(c, 1.0);
      }`,
  });

  const fogQuad = new FullScreenQuad(fog);
  const gradeQuad = new FullScreenQuad(grade);

  return {
    fog,
    grade,
    setSize(w, h) {
      picture.setSize(Math.round(w), Math.round(h));
      mist.setSize(Math.ceil(w / 3), Math.ceil(h / 3));
      grade.uniforms.aspect.value = w / h;
    },
    render(seconds, freshFog = true) {
      renderer.setRenderTarget(picture);
      renderer.render(scene, camera);
      if (freshFog) drawFog(seconds);
      renderer.setRenderTarget(null);
      gradeQuad.render(renderer);
    },
  };

  function drawFog(seconds) {
    const u = fog.uniforms;
    u.unproject.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).invert();
    u.eye.value.setFromMatrixPosition(camera.matrixWorld);
    u.shadowMap.value = sun.shadow.map.depthTexture;
    u.sunColour.value.copy(sun.color).multiplyScalar(sun.intensity * 0.16);
    u.time.value = seconds % 3600;
    lamps.forEach((lamp, i) => u.lampColour.value[i].copy(lamp.color).multiplyScalar(lamp.intensity * (i ? 0.03 : 0.11)));
    renderer.setRenderTarget(mist);
    fogQuad.render(renderer);
  }
}
