// Dépôt et aperçu 3D des fichiers FBX d'un asset.
import { api, h, toast, confirmBox, field, ago, fill } from './ui.js';

const MAX_FILE = 25 * 1024 * 1024;
// La bibliothèque 3D n'est chargée que lorsqu'un fichier est ouvert.
const viewer3d = () => import('./vendor/viewer3d.js');

const nb = (n) => n.toLocaleString('fr', { maximumFractionDigits: 2 });
const weight = (b) => (b < 1048576 ? nb(Math.max(1, Math.round(b / 1024))) + ' Ko' : nb(b / 1048576) + ' Mo');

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
  const el = h('section', { class: 'panel' }, title, upload, stage, bar, list);
  let files = [], current = null, view = null, run = 0, busy = false;

  function closeView() { run++; view?.dispose(); view = null; current = null; stage.hidden = true; stage.replaceChildren(); bar.replaceChildren(); }

  async function show(file) {
    closeView();
    const mine = run;
    current = file.id;
    stage.hidden = false;
    stage.replaceChildren(h('p', { class: 'stage-msg' }, 'Chargement de l’aperçu…'));
    render();
    try {
      const res = await fetch('/api/files/' + file.id);
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Erreur ${res.status}`);
      const [{ loadFbx, mountViewer }, buffer] = await Promise.all([viewer3d(), res.arrayBuffer()]);
      const model = await loadFbx(buffer);
      if (mine !== run || !el.isConnected) return model.dispose();
      stage.replaceChildren();
      view = mountViewer(stage, model);
      const wire = h('button', { class: 'chip', 'aria-pressed': 'false', onclick: () => {
        const on = wire.getAttribute('aria-pressed') !== 'true';
        wire.setAttribute('aria-pressed', String(on));
        view.wireframe(on);
      } }, 'Wireframe');
      bar.replaceChildren(wire, h('button', { class: 'chip', onclick: () => view.recenter() }, 'Recentrer'),
        h('small', { class: 'muted' }, `${file.name} · glisser pour tourner, molette ou pincement pour zoomer`));
    } catch (e) {
      if (mine === run) stage.replaceChildren(h('p', { class: 'stage-msg' }, 'Aperçu impossible : ' + e.message));
    }
  }

  function fileRow(f) {
    const me = ctx.me();
    return h('li', { class: 'file' + (f.id === current ? ' open' : '') },
      h('div', null, h('strong', null, f.name),
        h('small', { class: 'muted' }, `${weight(f.size)} · ${ctx.userName(f.userId)} · ${ago(f.createdAt)}`),
        f.note && h('p', { class: 'description' }, f.note),
        h('details', null, h('summary', null, 'Infos du modèle'), details(f.stats))),
      h('div', { class: 'actions' },
        h('button', { class: 'btn small', onclick: () => show(f) }, 'Aperçu'),
        h('a', { class: 'btn small', href: '/api/files/' + f.id, download: f.name }, 'Télécharger'),
        (f.userId === me.id || me.role === 'admin') && h('button', { class: 'link danger', onclick: async () => {
          if (!await confirmBox('Supprimer le fichier', `« ${f.name} » sera supprimé définitivement.`, 'Supprimer', true)) return;
          try { await api('files/' + f.id, { method: 'DELETE' }); toast('Fichier supprimé'); await ctx.refresh(); await load(); }
          catch (e) { toast(e.message, 'error'); }
        } }, 'Supprimer')));
  }

  function render() {
    const open = new Set([...list.children].filter((li) => li.querySelector('details[open]')).map((li) => li.dataset.id));
    fill(list, files.map((f) => {
      const li = fileRow(f);
      li.dataset.id = f.id;
      if (open.has(f.id)) li.querySelector('details').open = true;
      return li;
    }));
  }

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
    const params = new URLSearchParams({ name: file.name.slice(-160), note, ...(stats && { stats: JSON.stringify(stats) }) });
    const res = await fetch(`/api/assets/${id}/files?${params}`, { method: 'POST',
      headers: { 'content-type': 'application/octet-stream' }, body: file })
      .catch(() => { throw new Error('Connexion impossible. Vérifiez votre réseau.'); });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erreur ${res.status}`);
    toast('Fichier déposé');
    await ctx.refresh();
    await load();
    const added = files.find((f) => f.id === data.id);
    if (added) show(added);
    return true;
  }

  const note = h('textarea', { maxlength: 500, rows: 2, placeholder: 'Version, échelle, textures, remarques…' });
  const status = h('p', { class: 'muted', role: 'status' });
  const input = h('input', { type: 'file', accept: '.fbx', hidden: true, onchange: () => handle(input.files) });
  const drop = h('button', { type: 'button', class: 'drop', onclick: () => input.click() },
    h('strong', null, 'Glissez votre fichier .fbx ici'), h('span', null, 'ou cliquez pour le choisir (25 Mo maximum)'));
  async function handle(selected) {
    const file = selected?.[0];
    if (!file || busy) return;
    busy = drop.disabled = true;
    status.textContent = `Envoi de ${file.name}…`;
    try { if (await send(file, note.value)) note.value = ''; } catch (e) { toast(e.message, 'error'); }
    busy = drop.disabled = false;
    status.textContent = '';
    input.value = '';
  }
  // Toute la section accepte le dépôt, pour qu'un fichier lâché à côté n'ouvre pas une autre page.
  const canUpload = () => ctx.me() && (ctx.me().role === 'admin' || ctx.asset()?.ownerId === ctx.me().id);
  el.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.toggle('over', canUpload()); });
  el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget)) drop.classList.remove('over'); });
  el.addEventListener('drop', (e) => {
    e.preventDefault();
    drop.classList.remove('over');
    if (canUpload()) handle(e.dataTransfer.files);
  });
  const dropZone = [field('Note à joindre (facultatif)', note), drop, input, status];
  let shownUpload = null;

  async function load() {
    const me = ctx.me();
    const mode = !me ? 'guest' : canUpload() ? 'edit' : 'read';
    if (mode !== shownUpload) {
      shownUpload = mode;
      fill(upload, mode === 'edit' ? dropZone
        : h('p', { class: 'muted' }, mode === 'guest' ? 'Connectez-vous pour voir les fichiers.' : 'Réservez cet asset pour y déposer un FBX.'));
    }
    if (!me) { files = []; closeView(); render(); return; }
    try { files = (await api(`assets/${id}/files`)).files; } catch (e) { toast(e.message, 'error'); return; }
    title.textContent = `Modèle 3D (FBX)${files.length ? ` · ${files.length}` : ''}`;
    if (current && !files.some((f) => f.id === current)) closeView();
    render();
    // La version la plus récente s'affiche automatiquement.
    if (!current && files.length) show(files[0]);
  }
  // Libère la 3D quand on quitte la fiche.
  addEventListener('hashchange', closeView, { once: true });
  return { el, reload: load };
}
