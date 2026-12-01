// Décor de l'aperçu : ciel de fin de journée et contour noir façon dessin.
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

/**
 * Contour noir sur la silhouette et les arêtes marquées. Le modèle est d'abord rendu à part
 * (normales et profondeur), puis chaque pixel est comparé à ses voisins.
 */
export function createOutline(renderer) {
  const target = new THREE.WebGLRenderTarget(1, 1, { depthTexture: new THREE.DepthTexture(1, 1) });
  const normals = new THREE.MeshNormalMaterial({ side: THREE.DoubleSide });
  const pass = fullscreen(`
    uniform sampler2D normalMap, depthMap;
    uniform vec2 texel;
    uniform float near, far, width;
    varying vec2 vUv;
    // 1/distance varie linéairement à l'écran sur une face plane : sa courbure révèle les sauts de profondeur.
    float inverseDepth(vec2 uv) {
      float d = texture2D(depthMap, uv).x;
      return (far - d * (far - near)) / (near * far);
    }
    void main() {
      vec4 c = texture2D(normalMap, vUv);
      float z = inverseDepth(vUv), jump = 0.0, crease = 0.0;
      for (int i = 0; i < 4; i++) {
        float angle = float(i) * 0.7853982;
        vec2 o = vec2(cos(angle), sin(angle)) * texel * width;
        float a = inverseDepth(vUv + o), b = inverseDepth(vUv - o);
        jump = max(jump, abs(a + b - 2.0 * z) / max(max(a, b), z));
        for (int s = 0; s < 2; s++) {
          vec4 n = texture2D(normalMap, s == 0 ? vUv + o : vUv - o);
          if (c.a > 0.5 && n.a > 0.5) crease = max(crease, 1.0 - dot(normalize(c.rgb * 2.0 - 1.0), normalize(n.rgb * 2.0 - 1.0)));
        }
      }
      float edge = max(smoothstep(0.006, 0.014, jump), smoothstep(0.22, 0.40, crease));
      gl_FragColor = vec4(0.0, 0.0, 0.0, edge);
    }`, { normalMap: { value: target.texture }, depthMap: { value: target.depthTexture }, texel: { value: new THREE.Vector2() },
    near: { value: 0.1 }, far: { value: 100 }, width: { value: 1 } }, { transparent: true });
  const flat = new THREE.Camera();
  const size = new THREE.Vector2();
  return {
    /** À appeler avant le rendu visible. */
    capture(scene, camera) {
      renderer.getDrawingBufferSize(size);
      target.setSize(size.x, size.y);
      pass.uniforms.texel.value.set(1 / size.x, 1 / size.y);
      pass.uniforms.width.value = 1.1 * renderer.getPixelRatio();
      pass.uniforms.near.value = camera.near;
      pass.uniforms.far.value = camera.far;
      scene.overrideMaterial = normals;
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
      renderer.setRenderTarget(null);
      scene.overrideMaterial = null;
    },
    draw() { renderer.render(pass.scene, flat); },
    dispose() { target.depthTexture.dispose(); target.dispose(); normals.dispose(); pass.dispose(); },
  };
}
