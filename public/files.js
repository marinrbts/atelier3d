// Dépôt et aperçu 3D des fichiers FBX d'un asset, avec ses textures PNG.
import { api, h, toast, confirmBox, field, ago, fill } from './ui.js';

const MAX_FILE = 25 * 1024 * 1024;
// La bibliothèque 3D n'est chargée que lorsqu'un fichier est ouvert.
const viewer3d = () => import('./vendor/viewer3d.js');

const nb = (n) => n.toLocaleString('fr', { maximumFractionDigits: 2 });
const weight = (b) => (b < 1048576 ? nb(Math.max(1, Math.round(b / 1024))) + ' Ko' : nb(b / 1048576) + ' Mo');

// Type de texture déduit du nom, en partant de la fin : « Caisse_Metal_Normal.png » → relief.
const ROLES = [
  ['normalMap', 'Normal', ['normal', 'normals', 'nrm', 'nor', 'normalmap', 'normalgl'], 'n'],
  ['orm', 'ORM (occlusion, rugosité, métal)', ['orm', 'arm']],
  ['roughnessMap', 'Rugosité', ['roughness', 'rough', 'rgh'], 'r'],
  ['metalnessMap', 'Métal', ['metallic', 'metalness', 'metal', 'met'], 'm'],
  ['aoMap', 'Occlusion (AO)', ['ao', 'occlusion', 'ambientocclusion']],
  ['emissiveMap', 'Émission', ['emissive', 'emission', 'emit'], 'e'],
  ['alphaMap', 'Opacité', ['opacity', 'alpha']],
  ['map', 'Couleur', ['basecolor', 'albedo', 'diffuse', 'color', 'colour', 'col', 'diff', 'base', 'bc'], 'd'],
];

// Rotation automatique de l'aperçu : choix mémorisé dans ce navigateur. Sans choix, elle est active,
// sauf si le système demande de réduire les animations.
function spinWanted() {
  try { const saved = localStorage.getItem('atelier-spin'); if (saved) return saved === 'on'; } catch { /* stockage indisponible */ }
  return !matchMedia('(prefers-reduced-motion: reduce)').matches;
}
function saveSpin(on) {
  try { localStorage.setItem('atelier-spin', on ? 'on' : 'off'); } catch { /* stockage indisponible */ }
}

export function textureRole(name) {
  const words = name.replace(/\.png$/i, '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  // « BaseColor » est séparé en deux mots par la majuscule : reconnu par « color ».
  for (let i = words.length - 1; i >= 0; i--) {
    const found = ROLES.find(([, , list, letter]) => list.includes(words[i]) || (i === words.length - 1 && i > 0 && words[i] === letter));
    if (found) return { role: found[0], label: found[1] };
  }
  return { role: 'map', label: 'Couleur (par défaut)' };
}

export const textureList = (textures) => textures.map((t) => ({ id: t.id, name: t.name, url: '/api/files/' + t.id, role: textureRole(t.name).role }));

function details(s) {
  if (!s) return h('p', { class: 'muted' }, 'Infos 3D non disponibles pour ce fichier.');
  const row = (label, value) => value !== undefined && [h('dt', null, label), h('dd', null, value)];
  const count = (k) => (s[k] === undefined ? undefined : nb(s[k]));
  return h('dl', null,
    row('Triangles', count('triangles')), row('Sommets', count('vertices')), row('Maillages', count('meshes')),
    row('Matériaux', count('materials')), row('Textures intégrées', count('textures')),
    s.missingTextures > 0 && row('Textures manquantes', nb(s.missingTextures)),
    s.animations > 0 && row('Animations', nb(s.animations)),
    s.x !== undefined && row('Dimensions (X × Y × Z)', `${nb(s.x)} × ${nb(s.y)} × ${nb(s.z)} m`));
}

/** `ctx` fournit les données à jour : asset(), me(), userName(id), refresh(). */
export function filePanel(ctx) {
  const id = ctx.asset().id;
  const title = h('h2', null, 'Modèle 3D (FBX)');
  const upload = h('div');
  const stage = h('div', { class: 'stage', hidden: true });
  const bar = h('div', { class: 'actions' });
  const list = h('ul', { class: 'list' });
  const textureStatus = h('p', { class: 'muted', role: 'status' });
  const textureDrop = h('div');
  const textureGrid = h('div', { class: 'ref-grid' });
  const textureTitle = h('h3', null, 'Textures (PNG)');
  const textureBox = h('div', { class: 'textures' }, textureTitle, textureDrop, textureStatus, textureGrid);
  const el = h('section', { class: 'panel' }, title, upload, stage, bar, textureBox, list);
  let files = [], textures = [], current = null, view = null, run = 0, busy = false;

  // Applique les textures de l'asset au modèle affiché (la plus récente de chaque type l'emporte).
  async function paint() {
    if (!view) return;
    const target = view;
    try {
      const { failed, noUv } = await target.setTextures(textureList(textures));
      if (target !== view) return;
      textureStatus.textContent = noUv ? 'Ce modèle n’a pas d’UV : les textures ne peuvent pas s’afficher correctement.'
        : failed.length ? `Texture illisible pour le moment : ${failed.join(', ')}` : '';
    } catch (e) { toast('Textures non appliquées : ' + e.message, 'error'); }
  }

  function closeView() { run++; view?.dispose(); view = null; current = null; stage.hidden = true; stage.replaceChildren(); bar.replaceChildren(); }

  async function show(file) {
    closeView();
    const mine = run;
    current = file.id;
    stage.hidden = false;
    stage.replaceChildren(h('p', { class: 'stage-msg loading' }, 'Chargement de l’aperçu…'));
    render();
    try {
      const res = await fetch('/api/files/' + file.id);
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Erreur ${res.status}`);
      const [{ loadFbx, mountViewer }, buffer] = await Promise.all([viewer3d(), res.arrayBuffer()]);
      const model = await loadFbx(buffer);
      if (mine !== run || !el.isConnected) return model.dispose();
      stage.replaceChildren();
      view = mountViewer(stage, model);
      paint();
      view.spin(spinWanted());
      const spin = h('button', { class: 'chip', 'aria-pressed': String(spinWanted()), onclick: () => {
        const on = spin.getAttribute('aria-pressed') !== 'true';
        spin.setAttribute('aria-pressed', String(on));
        saveSpin(on);
        view.spin(on);
      } }, 'Rotation auto');
      const wire = h('button', { class: 'chip', 'aria-pressed': 'false', onclick: () => {
        const on = wire.getAttribute('aria-pressed') !== 'true';
        wire.setAttribute('aria-pressed', String(on));
        view.wireframe(on);
      } }, 'Wireframe');
      const toon = h('button', { class: 'chip', 'aria-pressed': 'true', onclick: () => {
        const on = toon.getAttribute('aria-pressed') !== 'true';
        toon.setAttribute('aria-pressed', String(on));
        view.toon(on);
      } }, 'Shader ToonLit');
      bar.replaceChildren(spin, toon, wire, h('button', { class: 'chip', onclick: () => view.recenter() }, 'Recentrer'),
        h('small', { class: 'muted' }, `${file.name} · glisser pour tourner, molette ou pincement pour zoomer`));
    } catch (e) {
      if (mine === run) stage.replaceChildren(h('p', { class: 'stage-msg' }, 'Aperçu impossible : ' + e.message));
    }
  }

  function fileRow(f) {
    return h('li', { class: 'file' + (f.id === current ? ' open' : '') },
      h('div', null, h('strong', null, f.name),
        h('small', { class: 'muted' }, `${weight(f.size)} · ${ctx.userName(f.userId)} · ${ago(f.createdAt)}`),
        f.note && h('p', { class: 'description' }, f.note),
        h('details', null, h('summary', null, 'Infos du modèle'), details(f.stats))),
      h('div', { class: 'actions' },
        h('button', { class: 'btn small', onclick: () => show(f) }, 'Aperçu'),
        h('a', { class: 'btn small', href: '/api/files/' + f.id, download: f.name }, 'Télécharger'),
        canRemove(f) && h('button', { class: 'link danger', onclick: () => remove(f) }, 'Supprimer')));
  }

  function textureCard(t) {
    const url = '/api/files/' + t.id;
    return h('article', { class: 'ref-card' },
      h('a', { class: 'ref-img checker', href: url, download: t.name, title: 'Télécharger' }, h('img', { src: url, alt: t.name, loading: 'lazy' })),
      h('div', { class: 'ref-body' }, h('strong', null, t.name),
        h('small', null, textureRole(t.name).label),
        h('small', { class: 'muted' }, `${weight(t.size)} · ${ctx.userName(t.userId)} · ${ago(t.createdAt)}`),
        h('div', { class: 'actions' }, h('a', { class: 'link', href: url, download: t.name }, 'Télécharger'),
          canRemove(t) && h('button', { class: 'link danger', onclick: () => remove(t) }, 'Supprimer'))));
  }

  function render() {
    fill(textureGrid, textures.length ? textures.map(textureCard) : h('p', { class: 'muted' }, 'Aucune texture pour l’instant.'));
    textureTitle.textContent = `Textures (PNG)${textures.length ? ` · ${textures.length}` : ''}`;
    const open = new Set([...list.children].filter((li) => li.querySelector('details[open]')).map((li) => li.dataset.id));
    fill(list, files.map((f) => {
      const li = fileRow(f);
      li.dataset.id = f.id;
      if (open.has(f.id)) li.querySelector('details').open = true;
      return li;
    }));
  }

  async function post(file, extra = {}) {
    const params = new URLSearchParams({ name: file.name.slice(-160), ...extra });
    const res = await fetch(`/api/assets/${id}/files?${params}`, { method: 'POST',
      headers: { 'content-type': 'application/octet-stream' }, body: file })
      .catch(() => { throw new Error('Connexion impossible. Vérifiez votre réseau.'); });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erreur ${res.status}`);
    return data;
  }

  async function remove(f) {
    if (!await confirmBox('Supprimer le fichier', `« ${f.name} » sera supprimé définitivement.`, 'Supprimer', true)) return;
    try { await api('files/' + f.id, { method: 'DELETE' }); toast('Fichier supprimé'); await ctx.refresh(); await load(); }
    catch (e) { toast(e.message, 'error'); }
  }
  const canRemove = (f) => f.userId === ctx.me().id || ctx.me().role === 'admin';

  async function send(file, note) {
    if (!/\.fbx$/i.test(file.name)) throw new Error('Choisissez un fichier .fbx.');
    if (file.size > MAX_FILE) throw new Error(`Fichier trop lourd (${weight(file.size)}) : 25 Mo maximum.`);
    // Le fichier est ouvert dans le navigateur pour mesurer le modèle ; le dépôt reste possible en cas d'échec.
    let stats = null;
    try {
      const model = await (await viewer3d()).loadFbx(await file.arrayBuffer());
      stats = model.stats;
      model.dispose();
    } catch {
      if (!await confirmBox('Aperçu impossible', 'Le site n’arrive pas à lire ce FBX. Le déposer quand même ?', 'Déposer')) return false;
    }
    const data = await post(file, { note, ...(stats && { stats: JSON.stringify(stats) }) });
    toast('Fichier déposé');
    await ctx.refresh();
    await load();
    const added = files.find((f) => f.id === data.id);
    if (added) show(added);
    return true;
  }

  const note = h('textarea', { maxlength: 500, rows: 2, placeholder: 'Version, échelle, textures, remarques…' });
  const status = h('p', { class: 'muted', role: 'status' });
  const picker = (accept, multiple) => {
    const input = h('input', { type: 'file', accept, multiple, hidden: true, onchange: async () => { await handle([...input.files]); input.value = ''; } });
    return input;
  };
  const input = picker('.fbx', false), textureInput = picker('.png', true);
  const zone = (target, label, hint) => h('button', { type: 'button', class: 'drop', onclick: () => target.click() },
    h('strong', null, label), h('span', null, hint));
  const drop = zone(input, 'Glissez votre fichier .fbx ici', 'ou cliquez pour le choisir (25 Mo maximum)');
  const textureZone = zone(textureInput, 'Glissez vos textures .png ici',
    'Plusieurs à la fois. Nommez-les par type : _BaseColor, _Normal, _Roughness, _Metallic, _AO, _Emissive, _Opacity');

  /** Dépose les fichiers choisis : les PNG sont des textures, un FBX est une version du modèle. */
  async function handle(selected) {
    if (!selected?.length || busy) return;
    busy = drop.disabled = textureZone.disabled = true;
    const pngs = selected.filter((f) => /\.png$/i.test(f.name));
    let added = 0;
    for (const file of pngs) {
      textureStatus.textContent = `Envoi de ${file.name}…`;
      try {
        if (file.size > MAX_FILE) throw new Error(`trop lourd (${weight(file.size)}) : 25 Mo maximum.`);
        await post(file);
        added++;
      } catch (e) { toast(`${file.name} : ${e.message}`, 'error'); }
    }
    textureStatus.textContent = '';
    if (added) { toast(added > 1 ? `${added} textures déposées` : 'Texture déposée'); await ctx.refresh(); await load(); }
    for (const file of selected.filter((f) => !pngs.includes(f)).slice(0, 1)) {
      status.textContent = `Envoi de ${file.name}…`;
      try { if (await send(file, note.value)) note.value = ''; } catch (e) { toast(e.message, 'error'); }
      status.textContent = '';
    }
    busy = drop.disabled = textureZone.disabled = false;
  }
  // Toute la section accepte le dépôt, pour qu'un fichier lâché à côté n'ouvre pas une autre page.
  const canUpload = () => ctx.me() && (ctx.me().role === 'admin' || ctx.asset()?.ownerId === ctx.me().id);
  el.addEventListener('dragover', (e) => { e.preventDefault();
    const over = e.target.closest?.('.textures') ? textureZone : drop;
    for (const z of [drop, textureZone]) z.classList.toggle('over', z === over && canUpload());
  });
  const clearOver = () => { for (const z of [drop, textureZone]) z.classList.remove('over'); };
  el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget)) clearOver(); });
  el.addEventListener('drop', (e) => {
    e.preventDefault();
    clearOver();
    if (canUpload()) handle([...e.dataTransfer.files]);
  });
  const dropZone = [field('Note à joindre (facultatif)', note), drop, input, status];
  let shownUpload = null;

  async function load() {
    const me = ctx.me();
    const mode = !me ? 'guest' : canUpload() ? 'edit' : 'read';
    if (mode !== shownUpload) {
      shownUpload = mode;
      fill(upload, mode === 'edit' ? dropZone
        : h('p', { class: 'muted' }, mode === 'guest' ? 'Connectez-vous pour voir les fichiers.' : 'Réservez cet asset pour y déposer un FBX et des textures.'));
      fill(textureDrop, mode === 'edit' && [textureZone, textureInput]);
      textureBox.hidden = mode === 'guest';
    }
    if (!me) { files = []; textures = []; closeView(); render(); return; }
    let all;
    try { all = (await api(`assets/${id}/files`)).files; } catch (e) { toast(e.message, 'error'); return; }
    const before = textures.map((t) => t.id).join();
    textures = all.filter((f) => /\.png$/i.test(f.name));
    files = all.filter((f) => !textures.includes(f));
    title.textContent = `Modèle 3D (FBX)${files.length ? ` · ${files.length}` : ''}`;
    if (current && !files.some((f) => f.id === current)) closeView();
    render();
    if (before !== textures.map((t) => t.id).join()) paint();
    // La version la plus récente s'affiche automatiquement.
    if (!current && files.length) show(files[0]);
  }
  // Libère la 3D quand on quitte la fiche.
  addEventListener('hashchange', closeView, { once: true });
  return { el, reload: load };
}
