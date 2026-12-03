// Miniatures 3D des objets terminés. Elles sont photographiées en arrière-plan par le navigateur de la
// personne responsable ou d'un administrateur, une à la fois, puis partagées avec toute l'équipe.
import { api, h } from './ui.js';
import { textureList } from './files.js';

const WIDTH = 640, HEIGHT = 480;
// Un échec n'est retenté que si les fichiers changent, ou au prochain chargement du site.
const tried = new Set();
let busy = false;

const keyOf = (a) => `${a.id}:${a.fileCount}:${a.textureCount}:${a.updatedAt}`;

async function photograph(assetId) {
  const { files } = await api(`assets/${assetId}/files`);
  const textures = files.filter((f) => /\.png$/i.test(f.name));
  const fbx = files.find((f) => !textures.includes(f));
  if (!fbx) return;
  const { loadFbx, mountViewer } = await import('./vendor/viewer3d.js');
  const res = await fetch('/api/files/' + fbx.id);
  if (!res.ok) throw new Error(`Erreur ${res.status}`);
  const model = await loadFbx(await res.arrayBuffer());
  const stage = h('div', { style: `position:fixed;left:-10000px;top:0;width:${WIDTH}px;height:${HEIGHT}px`, 'aria-hidden': 'true' });
  document.body.append(stage);
  let view;
  try {
    view = mountViewer(stage, model);
    const { failed } = await view.setTextures(textureList(textures));
    if (failed.length) throw new Error('Texture illisible.');
    await api(`assets/${assetId}/thumb`, { method: 'POST',
      body: { image: view.capture(WIDTH, HEIGHT), fileId: fbx.id, textures: textures.length } });
  } finally {
    view?.dispose();
    stage.remove();
  }
}

export async function makeThumbs(store, refresh) {
  const me = store.me;
  if (busy || !me || document.hidden) return;
  const next = store.assets.find((a) => a.status === 'termine' && a.fileCount > 0 && !a.thumb
    && (me.role === 'admin' || a.ownerId === me.id) && !tried.has(keyOf(a)));
  if (!next) return;
  busy = true;
  tried.add(keyOf(next));
  try { await photograph(next.id); } catch (e) { console.warn(`Miniature de « ${next.name} » impossible :`, e.message); }
  busy = false;
  // La synchronisation suivante passe à l'objet suivant.
  refresh();
}
