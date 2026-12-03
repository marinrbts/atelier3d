// Visionneuse FBX. Source de public/vendor/viewer3d.js (recompiler : npm run viewer).
import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { toonMaterial } from './toon.js';
import { createSky } from './effects.js';

const WHITE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4////fwAJ+wP9KobjigAAAABJRU5ErkJggg==';
const MAPS = ['map', 'normalMap', 'specularMap', 'emissiveMap', 'bumpMap', 'alphaMap', 'aoMap', 'displacementMap', 'lightMap', 'envMap', 'roughnessMap', 'metalnessMap'];
// Vitrine : la caméra fait le tour du modèle en 24 s, qui reprend 3 s après la dernière manipulation.
const SPIN_SPEED = 60 / 24; // unité d'OrbitControls : 60 = un tour par seconde
const SPIN_PAUSE = 3000;
const materialsOf = (o) => [o.material].flat().filter(Boolean);

function release(object) {
  object.traverse((o) => {
    o.geometry?.dispose();
    for (const m of materialsOf(o)) { for (const k of MAPS) m[k]?.dispose(); m.dispose(); }
  });
}

/** Lit un FBX et mesure le modèle. Aucune adresse externe citée par le fichier n'est contactée. */
export async function loadFbx(buffer) {
  const missing = new Set();
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((url) => {
    if (url.startsWith('data:') || url.startsWith('blob:')) return url;
    missing.add(url);
    return WHITE;
  });
  let object;
  try { object = new FBXLoader(manager).parse(buffer, ''); } catch (e) {
    throw new Error('FBX illisible (version trop ancienne ou fichier abîmé). ' + e.message);
  }

  let triangles = 0, vertices = 0, meshes = 0;
  const materials = new Set(), textures = new Set();
  const box = new THREE.Box3();
  object.updateMatrixWorld(true);
  object.traverse((o) => {
    if (!o.isMesh) return;
    meshes++;
    const g = o.geometry;
    const points = g.attributes.position;
    if (!points) return;
    triangles += Math.floor((g.index?.count ?? points.count) / 3);
    // Le chargeur duplique les sommets par triangle : on compte les positions distinctes.
    const seen = new Set();
    for (let i = 0; i < points.count; i++) seen.add(points.getX(i) + ',' + points.getY(i) + ',' + points.getZ(i));
    vertices += seen.size;
    box.expandByObject(o);
    for (const m of materialsOf(o)) {
      materials.add(m);
      for (const k of MAPS) if (m[k]) textures.add(m[k]);
    }
  });
  const stats = { triangles, vertices, meshes, materials: materials.size,
    textures: Math.max(0, textures.size - missing.size), missingTextures: missing.size, animations: object.animations.length };
  if (!box.isEmpty()) {
    // UnitScaleFactor : nombre de centimètres par unité du fichier.
    const metres = (object.userData.unitScaleFactor || 1) / 100;
    const size = box.getSize(new THREE.Vector3()).multiplyScalar(metres);
    Object.assign(stats, { x: size.x, y: size.y, z: size.z });
  }
  return { object, box, stats, dispose: () => release(object) };
}

const plain = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Matériau texturé à partir de celui du FBX. `list` est triée de la plus récente à la plus ancienne.
 * Une texture dont le nom contient celui d'un matériau lui est réservée ; les autres valent pour tous.
 */
function textured(original, list, names) {
  const own = plain(original.name || '');
  const mine = list.filter((t) => own.length > 2 && plain(t.name).includes(own));
  const shared = list.filter((t) => !names.some((n) => plain(t.name).includes(n)));
  const pick = (role) => (mine.find((t) => t.role === role) || shared.find((t) => t.role === role))?.texture;
  const maps = Object.fromEntries(['map', 'normalMap', 'orm', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap']
    .map((role) => [role, pick(role)]));
  if (!Object.values(maps).some(Boolean)) return original;
  const m = new THREE.MeshStandardMaterial({ name: original.name, side: original.side, vertexColors: original.vertexColors,
    color: original.color, map: original.map, normalMap: original.normalMap, transparent: original.transparent,
    opacity: original.opacity, roughness: 0.75, metalness: 0 });
  if (maps.map) { m.map = maps.map; m.color = new THREE.Color(0xffffff); }
  if (maps.normalMap) m.normalMap = maps.normalMap;
  const rough = maps.roughnessMap || maps.orm, metal = maps.metalnessMap || maps.orm, ao = maps.aoMap || maps.orm;
  if (rough) { m.roughnessMap = rough; m.roughness = 1; }
  // Sans environnement à refléter, un métal pur paraîtrait noir : l'effet est atténué.
  if (metal) { m.metalnessMap = metal; m.metalness = 0.6; }
  if (ao) m.aoMap = ao;
  if (maps.emissiveMap) { m.emissiveMap = maps.emissiveMap; m.emissive = new THREE.Color(0xffffff); }
  if (maps.alphaMap) { m.alphaMap = maps.alphaMap; m.transparent = true; m.alphaTest = 0.05; }
  return m;
}

export function mountViewer(container, model) {
  if (model.box.isEmpty()) { model.dispose(); throw new Error('Ce fichier ne contient aucun maillage.'); }
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  container.append(renderer.domElement);
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x55565c, 2.2));
  // Soleil jaune venant de la gauche de la vue de départ.
  const sun = new THREE.DirectionalLight(0xffe2a6, 2.4);
  sun.position.set(-3, 3.5, 2.5);
  scene.add(sun, model.object);
  const lightDirection = sun.position.clone().normalize();

  const center = model.box.getCenter(new THREE.Vector3());
  const radius = model.box.getSize(new THREE.Vector3()).length() / 2 || 1;
  const camera = new THREE.PerspectiveCamera(40, 1, radius / 100, radius * 100);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.autoRotateSpeed = SPIN_SPEED;
  let spinning = false, held = false, resumeAt = 0, previous = performance.now();
  controls.addEventListener('start', () => { held = true; });
  controls.addEventListener('end', () => { held = false; resumeAt = performance.now() + SPIN_PAUSE; });
  const resize = () => {
    const { clientWidth: w, clientHeight: ht } = container;
    if (!w || !ht) return;
    renderer.setSize(w, ht, false);
    camera.aspect = w / ht;
    camera.updateProjectionMatrix();
  };
  const recenter = () => {
    resize();
    // Distance calculée pour que le modèle tienne aussi sur un écran étroit.
    const half = THREE.MathUtils.degToRad(camera.fov / 2);
    const distance = radius / Math.sin(Math.atan(Math.tan(half) * Math.min(1, camera.aspect))) * 1.1;
    camera.position.set(1, 0.24, 1.2).setLength(distance).add(center);
    controls.target.copy(center);
    controls.update();
    resumeAt = 0;
  };
  recenter();
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  const sky = createSky(lightDirection);
  const flat = new THREE.Camera();
  const draw = () => {
    camera.updateMatrixWorld();
    sky.uniforms.inverseProjection.value.copy(camera.projectionMatrixInverse);
    sky.uniforms.cameraWorld.value.copy(camera.matrixWorld);
    renderer.autoClear = true;
    renderer.render(sky.scene, flat);
    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.render(scene, camera);
  };
  renderer.setAnimationLoop(() => {
    const now = performance.now();
    // Écart plafonné : pas de saut au retour sur un onglet resté masqué.
    const elapsed = Math.min(now - previous, 100) / 1000;
    previous = now;
    controls.autoRotate = spinning && !held && now >= resumeAt;
    controls.update(elapsed);
    draw();
  });

  const meshes = [];
  model.object.traverse((o) => { if (o.isMesh) meshes.push({ mesh: o, original: o.material }); });
  const originals = [...new Set(meshes.flatMap((m) => [m.original].flat()))];
  const names = originals.map((m) => plain(m.name || '')).filter((n) => n.length > 2);
  const loader = new THREE.TextureLoader();
  const cache = new Map();
  let made = [], wire = false, latest = 0, disposed = false;
  const applyWire = () => { for (const { mesh } of meshes) for (const m of materialsOf(mesh)) m.wireframe = wire; };

  // Matériau affiché : celui du FBX (ou texturé), habillé ou non par le shader ToonLit.
  let next = new Map(originals.map((m) => [m, m]));
  let toon = true;
  const toons = new Map();
  function dress(m) {
    if (!toon) return m;
    if (!toons.has(m)) toons.set(m, toonMaterial(m, lightDirection, sun.color));
    return toons.get(m);
  }
  function apply() {
    for (const { mesh, original } of meshes) {
      mesh.material = Array.isArray(original) ? original.map((m) => dress(next.get(m))) : dress(next.get(original));
    }
    applyWire();
  }
  const dropToons = () => { for (const m of toons.values()) m.dispose(); toons.clear(); };
  apply();

  function load(t) {
    if (!cache.has(t.id)) {
      cache.set(t.id, loader.loadAsync(t.url).then((texture) => {
        if (t.role === 'map' || t.role === 'emissiveMap') texture.colorSpace = THREE.SRGBColorSpace;
        texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
        return texture;
      }).catch(() => { cache.delete(t.id); return null; }));
    }
    return cache.get(t.id);
  }

  return {
    recenter,
    spin(on) { spinning = on; resumeAt = 0; },
    /** Photo de la vue actuelle, réduite pour servir de miniature (data:image/jpeg). */
    capture(width, height) {
      draw();
      const out = document.createElement('canvas');
      Object.assign(out, { width, height });
      out.getContext('2d').drawImage(renderer.domElement, 0, 0, width, height);
      return out.toDataURL('image/jpeg', 0.85);
    },
    wireframe(on) { wire = on; applyWire(); },
    toon(on) { toon = on; apply(); },
    async setTextures(list) {
      const turn = ++latest;
      const loaded = await Promise.all(list.map(async (t) => ({ ...t, texture: await load(t) })));
      if (disposed || turn !== latest) return { failed: [], noUv: false };
      next = new Map(originals.map((m) => [m, textured(m, loaded.filter((t) => t.texture), names)]));
      dropToons();
      apply();
      for (const m of made) m.dispose();
      made = [...next].filter(([a, b]) => a !== b).map(([, b]) => b);
      // Libère les textures supprimées.
      for (const [id, pending] of cache) if (!list.some((t) => t.id === id)) { cache.delete(id); pending.then((x) => x?.dispose()); }
      return { failed: loaded.filter((t) => !t.texture).map((t) => t.name), noUv: list.length > 0 && meshes.some((m) => !m.mesh.geometry.attributes.uv) };
    },
    dispose() {
      disposed = true;
      for (const { mesh, original } of meshes) mesh.material = original;
      dropToons();
      for (const m of made) m.dispose();
      for (const pending of cache.values()) pending.then((x) => x?.dispose());
      renderer.setAnimationLoop(null);
      observer.disconnect();
      controls.dispose();
      sky.dispose();
      model.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    },
  };
}
