// Visionneuse FBX. Source de public/vendor/viewer3d.js (recompiler : npm run viewer).
import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

const WHITE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4////fwAJ+wP9KobjigAAAABJRU5ErkJggg==';
const MAPS = ['map', 'normalMap', 'specularMap', 'emissiveMap', 'bumpMap', 'alphaMap', 'aoMap', 'displacementMap', 'lightMap', 'envMap'];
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

export function mountViewer(container, model) {
  if (model.box.isEmpty()) { model.dispose(); throw new Error('Ce fichier ne contient aucun maillage.'); }
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  container.append(renderer.domElement);
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x55565c, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(3, 5, 4);
  scene.add(sun, model.object);

  const center = model.box.getCenter(new THREE.Vector3());
  const radius = model.box.getSize(new THREE.Vector3()).length() / 2 || 1;
  const grid = new THREE.GridHelper(radius * 4, 20, 0x8a8f99, 0x4a4e57);
  grid.position.set(center.x, model.box.min.y, center.z);
  scene.add(grid);

  const camera = new THREE.PerspectiveCamera(40, 1, radius / 100, radius * 100);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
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
    camera.position.set(1, 0.65, 1.2).setLength(distance).add(center);
    controls.target.copy(center);
    controls.update();
  };
  recenter();
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  renderer.setAnimationLoop(() => { controls.update(); renderer.render(scene, camera); });

  return {
    recenter,
    wireframe(on) { model.object.traverse((o) => { for (const m of materialsOf(o)) m.wireframe = on; }); },
    dispose() {
      renderer.setAnimationLoop(null);
      observer.disconnect();
      controls.dispose();
      grid.dispose();
      model.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    },
  };
}
