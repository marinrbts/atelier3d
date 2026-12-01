// Portage WebGL du shader Unity URP « Custom/ToonLit » (valeurs par défaut de ses propriétés).
// Différences avec Unity : une seule lumière, pas d'ombres projetées, ambiante approchée.
// La couleur des ombres est assombrie pour l'ambiance de l'aperçu (défaut du shader : 0.6, 0.58, 0.8).
import * as THREE from 'three';

// Les couleurs d'un matériau Unity sont saisies en sRGB.
const srgb = (r, g, b) => new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);
const SETTINGS = {
  shadowColor: srgb(0.42, 0.42, 0.52), threshold: 0.5, smooth: 0.03, ambientStrength: 0.25,
  specularTint: srgb(1, 1, 1), specularSize: 0, glossiness: 32,
  rimColor: srgb(1, 1, 1), rimAmount: 0.7, rimStrength: 0,
};

const vertexShader = `
#include <common>
#include <uv_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
uniform mat3 uvMatrix;
varying vec2 vToonUv;
varying vec3 vToonNormal;
varying vec3 vToonView;
void main() {
  vToonUv = (uvMatrix * vec3(uv, 1.0)).xy;
  #include <beginnormal_vertex>
  #include <morphnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <defaultnormal_vertex>
  vToonNormal = transformedNormal;
  #include <begin_vertex>
  #include <morphtarget_vertex>
  #include <skinning_vertex>
  #include <project_vertex>
  vToonView = -mvPosition.xyz;
}`;

const fragmentShader = `
uniform sampler2D baseMap;
uniform bool hasMap;
uniform vec3 baseColor, shadowColor, specularTint, rimColor, lightDirection, lightColor;
uniform float threshold, smoothness, ambientStrength, specularSize, glossiness, rimAmount, rimStrength;
varying vec2 vToonUv;
varying vec3 vToonNormal;
varying vec3 vToonView;
void main() {
  vec3 albedo = baseColor;
  if (hasMap) albedo *= texture2D(baseMap, vToonUv).rgb;

  vec3 n = normalize(vToonNormal) * (gl_FrontFacing ? 1.0 : -1.0);
  vec3 v = normalize(vToonView);
  vec3 l = normalize((viewMatrix * vec4(lightDirection, 0.0)).xyz);

  // Lumière principale
  float NdotL = dot(n, l);
  float lit = smoothstep(threshold - smoothness, threshold + smoothness, NdotL * 0.5 + 0.5);
  vec3 color = mix(albedo * shadowColor, albedo * lightColor, lit);

  // Ambiante : approximation du ciel par défaut d'Unity
  float up = dot(n, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz)) * 0.5 + 0.5;
  color += albedo * mix(vec3(0.05, 0.043, 0.035), vec3(0.21, 0.23, 0.26), up) * ambientStrength;

  // Specular stylisé
  float spec = pow(clamp(dot(n, normalize(l + v)), 0.0, 1.0), glossiness);
  float specMask = smoothstep(1.0 - specularSize - 0.01, 1.0 - specularSize + 0.01, spec) * lit;
  color += specularTint * specMask * step(0.001, specularSize);

  // Rim light
  float rim = 1.0 - clamp(dot(n, v), 0.0, 1.0);
  rim = smoothstep(rimAmount - 0.01, rimAmount + 0.01, rim * clamp(NdotL, 0.0, 1.0));
  color += rimColor * rim * rimStrength;

  gl_FragColor = vec4(color, 1.0);
  #include <colorspace_fragment>
}`;

/** Matériau ToonLit reprenant la texture couleur (ou à défaut la couleur) du matériau donné. */
export function toonMaterial(source, lightDirection, lightColor) {
  const map = source.map || null;
  if (map) map.updateMatrix();
  const values = { ...SETTINGS, smoothness: SETTINGS.smooth, lightDirection, lightColor, baseMap: map, hasMap: !!map,
    uvMatrix: map ? map.matrix : new THREE.Matrix3(),
    baseColor: map || !source.color ? new THREE.Color(0xffffff) : source.color };
  delete values.smooth;
  return new THREE.ShaderMaterial({ name: source.name, side: source.side, vertexShader, fragmentShader,
    uniforms: Object.fromEntries(Object.entries(values).map(([k, value]) => [k, { value }])) });
}
