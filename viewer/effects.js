// Décor de l'aperçu : ciel de fin de journée.
import * as THREE from 'three';

const quadVertex = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

function fullscreen(fragmentShader, uniforms, options = {}) {
  const material = new THREE.ShaderMaterial({ vertexShader: quadVertex, fragmentShader, uniforms, depthTest: false, depthWrite: false, ...options });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  mesh.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(mesh);
  return { scene, uniforms, dispose() { mesh.geometry.dispose(); material.dispose(); } };
}

/** Ciel jaune du côté du soleil, gris à l'opposé, sol sombre. Les couleurs sont écrites en sRGB. */
export function createSky(sunDirection) {
  return fullscreen(`
    uniform mat4 inverseProjection, cameraWorld;
    uniform vec3 sunDirection;
    varying vec2 vUv;
    void main() {
      vec4 p = inverseProjection * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
      vec3 ray = normalize(mat3(cameraWorld) * (p.xyz / p.w));
      // La lueur suit l'orientation horizontale du soleil.
      float glow = pow(dot(normalize(ray.xz + 1e-5), normalize(sunDirection.xz)) * 0.5 + 0.5, 1.5);
      vec3 horizon = mix(vec3(0.40, 0.40, 0.38), vec3(0.86, 0.77, 0.55), glow);
      vec3 sky = mix(horizon, vec3(0.30, 0.32, 0.33), smoothstep(0.0, 0.75, ray.y));
      vec3 ground = mix(vec3(0.24, 0.26, 0.24), vec3(0.07, 0.08, 0.09), smoothstep(0.0, 0.4, -ray.y));
      ground = mix(ground, horizon * 0.85, pow(1.0 - clamp(-ray.y * 6.0, 0.0, 1.0), 3.0));
      float dither = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) / 255.0;
      gl_FragColor = vec4((ray.y > 0.0 ? sky : ground) + dither, 1.0);
    }`, { inverseProjection: { value: new THREE.Matrix4() }, cameraWorld: { value: new THREE.Matrix4() }, sunDirection: { value: sunDirection } });
}
