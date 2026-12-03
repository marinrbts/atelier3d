import { adminView } from './admin.js';
import { filePanel } from './files.js';
import { makeThumbs } from './thumbs.js';
import { referencePanel } from './refs.js';
import { api, h, toast, confirmBox, field, form, modal, shrinkImage, ago, fold, fill } from './ui.js';

export const STATUS = { disponible: 'Disponible', en_cours: 'En cours', termine: 'Terminé' };
// 0, 1, 2 en base : les anciennes valeurs (normale, importante, urgente) deviennent Could, Should, Must.
export const PRIORITY = ['Could', 'Should', 'Must'];
const ICONS = [['mobilier', '🪑'], ['recuperation', '📦'], ['quotidien', '🍳'], ['electronique', '🎮'], ['eclairage', '💡'],
  ['parking', '🏗️'], ['ruelle', '🏙️'], ['decoration', '🖼️'], ['combat', '🥊'], ['desordre', '🧻'], ['delimitation', '🚧']];

export const store = { me: null, users: [], categories: [], assets: [], activity: [], tag: null, loaded: false };
const main = document.getElementById('main');
const top = document.getElementById('top');
let view = null;

export const userById = (id) => store.users.find((u) => u.id === id);
export const userName = (id) => userById(id)?.pseudo || 'Ancien participant';
export const category = (id) => store.categories.find((c) => c.id === id);
const assetById = (id) => store.assets.find((a) => a.id === id);

export function avatar(userId, size = '') {
  const u = userById(userId);
  if (u?.hasAvatar) return h('img', { class: 'avatar ' + size, src: `/api/img/avatar/${u.id}?v=${u.avatarV}`, alt: '' });
  const hue = [...(userId || '')].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 7);
  return h('span', { class: 'avatar ' + size, style: `background:hsl(${hue} 55% 42%)`, 'aria-hidden': 'true' },
    (u?.pseudo || '?').slice(0, 1).toUpperCase());
}
export const badge = (status) => h('span', { class: 'badge ' + status }, STATUS[status]);

const shown = new Set();
function cover(a) {
  const key = fold(category(a.categoryId)?.name || '');
  const icon = ICONS.find(([k]) => key.includes(k))?.[1] || '🧊';
  const placeholder = () => h('div', { class: 'placeholder', style: `--hue:${(a.categoryId * 47) % 360}`, 'aria-hidden': 'true' }, icon);
  // Objet terminé : le rendu de son FBX remplace l'emoji ou l'image trouvée sur internet.
  // Une image importée depuis un appareil reste prioritaire.
  const render = a.status === 'termine' && !a.image?.startsWith('/api/') ? a.thumb : null;
  const src = render || a.image;
  if (!src) return placeholder();
  // Fondu à la première apparition seulement : la liste est redessinée à chaque synchronisation.
  return h('img', { src, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', class: shown.has(src) ? null : 'fade',
    onload: (e) => { shown.add(src); e.target.classList.add('loaded'); },
    onerror: (e) => e.target.replaceWith(placeholder()) });
}

// ---------- Synchronisation ----------
let syncing = null;
let offline = false;
export function sync() {
  syncing ??= (async () => {
    try {
      const data = await api('state' + (store.tag ? '?v=' + encodeURIComponent(store.tag) : ''));
      if (offline) { offline = false; document.body.classList.remove('offline'); }
      if (!data.unchanged) {
        const who = store.loaded ? store.me?.id : undefined;
        Object.assign(store, { users: [], categories: [], assets: [], activity: [], locked: false }, data, { loaded: true });
        renderTop();
        if (!view || who !== store.me?.id) route(); else view.update();
      }
      makeThumbs(store, refresh);
    } catch (e) {
      offline = true;
      document.body.classList.add('offline');
      if (!store.loaded) main.replaceChildren(h('p', { class: 'empty' }, e.message + ' Nouvel essai automatique…'));
    }
  })().finally(() => { syncing = null; });
  return syncing;
}
export async function refresh() { await syncing; await sync(); }

let lastInput = Date.now();
for (const ev of ['pointerdown', 'keydown', 'scroll']) addEventListener(ev, () => { lastInput = Date.now(); }, { passive: true });
(function loop() {
  setTimeout(async () => { if (!document.hidden) await sync(); loop(); },
    Date.now() - lastInput > 180_000 ? 20_000 : 4000);
})();
document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });

// ---------- Actions de réservation ----------
export async function assetAction(a, action) {
  if (!store.me) return authModal();
  const asks = {
    reserve: ['Réserver cet asset ?', `Vous vous inscrivez pour modéliser « ${a.name} ». Les autres le verront immédiatement.`, 'Je le prends'],
    release: ['Annuler la réservation ?', `« ${a.name} » redeviendra disponible pour toute l’équipe.`, 'Libérer', true],
    complete: ['Marquer comme terminé ?', `La modélisation de « ${a.name} » est finie.`, 'C’est terminé'],
  }[action];
  if (asks && !await confirmBox(...asks)) return;
  try {
    await api(`assets/${a.id}/action`, { method: 'POST', body: { action } });
    toast({ reserve: `« ${a.name} » est à vous`, release: 'Réservation annulée', complete: 'Bravo, asset terminé !', reopen: 'Asset repris' }[action]);
  } catch (e) { toast(e.message, 'error'); }
  await refresh();
}

function actionButtons(a, small) {
  const cls = 'btn ' + (small ? 'small ' : '');
  const b = (label, action, extra = '') => h('button', { class: cls + extra, onclick: async (e) => {
    // Le bouton reste occupé pendant l'envoi : pas de double clic.
    const button = e.currentTarget;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    try { await assetAction(a, action); } finally { button.disabled = false; button.removeAttribute('aria-busy'); }
  } }, label);
  if (a.status === 'disponible') return [b('Réserver', 'reserve', 'primary')];
  if (!store.me || a.ownerId !== store.me.id) return [];
  if (a.status === 'en_cours') return [b('Terminé ✓', 'complete', 'success'), b(small ? 'Libérer' : 'Annuler ma réservation', 'release')];
  return [b('Reprendre le travail', 'reopen')];
}

export function card(a) {
  const mine = store.me && a.ownerId === store.me.id;
  return h('article', { class: `card ${a.status} p${a.priority}${mine ? ' mine' : ''}` },
    h('a', { class: 'cover', href: '#/asset/' + a.id, tabindex: -1, 'aria-hidden': 'true' }, cover(a)),
    badge(a.status),
    h('span', { class: 'prio p' + a.priority }, PRIORITY[a.priority]),
    h('div', { class: 'card-body' },
      h('h3', null, h('a', { href: '#/asset/' + a.id }, a.name)),
      h('p', { class: 'muted' }, category(a.categoryId)?.name || ''),
      h('div', { class: 'owner' }, a.ownerId ? [avatar(a.ownerId), h('span', null, userName(a.ownerId), mine && ' (vous)')]
        : h('span', { class: 'muted' }, a.status === 'termine' ? 'Auteur non renseigné' : 'Personne pour l’instant')),
      h('div', { class: 'actions' }, actionButtons(a, true),
        h('a', { class: 'link', href: '#/asset/' + a.id }, 'Détails'))));
}

// ---------- Comptes ----------
function authForms(close) {
  const box = h('div');
  const show = (mode) => {
    const creating = mode === 'register';
    const pseudo = h('input', { required: true, minlength: 2, maxlength: 24, autocomplete: 'username' });
    const pass = h('input', { type: 'password', required: true, minlength: 6, maxlength: 100, autocomplete: creating ? 'new-password' : 'current-password' });
    const photo = h('input', { type: 'file', accept: 'image/*' });
    const invite = h('input', { required: true, autocomplete: 'off' });
    box.replaceChildren(
      h('div', { class: 'tabs' }, [['register', 'Créer mon profil'], ['login', 'Me connecter']].map(([m, l]) =>
        h('button', { type: 'button', 'aria-selected': m === mode, onclick: () => show(m) }, l))),
      creating && store.needsSetup && h('p', { class: 'notice' }, 'Premier profil du site : il sera administrateur.'),
      form(creating ? 'Créer mon profil' : 'Me connecter', [
        field('Pseudonyme', pseudo),
        field('Mot de passe', pass, creating && '6 caractères minimum. Évitez un mot de passe utilisé ailleurs.'),
        creating && field('Photo de profil (facultatif)', photo),
        creating && store.inviteRequired && !store.needsSetup && field('Code d’équipe', invite, 'Demandez-le à l’administrateur.'),
      ], async () => {
        const body = { pseudo: pseudo.value, password: pass.value, invite: invite.value };
        if (creating && photo.files[0]) body.avatar = await shrinkImage(photo.files[0], 160, { square: true, maxChars: 100_000 });
        await api(mode, { method: 'POST', body });
        close?.();
        store.tag = null;
        await refresh();
        toast('Bienvenue ' + store.me.pseudo + ' !');
      }));
  };
  show(store.needsSetup || !localStorageGet('seen') ? 'register' : 'login');
  return box;
}
function localStorageGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
export const authModal = () => modal('Rejoindre l’équipe', (close) => authForms(close));

async function logout() {
  try { await api('logout', { method: 'POST' }); } catch (e) { return toast(e.message, 'error'); }
  store.tag = null; store.loaded = false; view = null;
  location.hash = '#/';
  await refresh();
}

// ---------- En-tête ----------
function renderTop() {
  if (store.me) try { localStorage.setItem('seen', '1'); } catch { /* facultatif */ }
  const page = location.hash.split(/[/?]/)[1] || '';
  const mineCount = store.assets.filter((a) => a.ownerId === store.me?.id && a.status === 'en_cours').length;
  const link = (to, label, extra) => h('a', { href: '#/' + to, 'aria-current': page === to ? 'page' : null }, label, extra);
  top.replaceChildren(
    h('a', { class: 'brand', href: '#/' }, h('span', { class: 'logo', 'aria-hidden': 'true' }), 'Atelier 3D'),
    h('nav', null, link('', 'Tableau de bord'), link('bibliotheque', 'Bibliothèque'),
      store.me && link('moi', 'Mon espace', mineCount > 0 && h('span', { class: 'count' }, mineCount)),
      store.me?.role === 'admin' && link('admin', 'Admin')),
    store.me ? h('a', { class: 'me', href: '#/moi' }, avatar(store.me.id), h('span', null, store.me.pseudo))
      : h('button', { class: 'btn primary small', onclick: authModal }, 'Rejoindre'));
}

// ---------- Tableau de bord ----------
function progress(list) {
  const n = list.length || 1;
  const done = list.filter((a) => a.status === 'termine').length;
  const doing = list.filter((a) => a.status === 'en_cours').length;
  return h('div', { class: 'progress', role: 'img', 'aria-label': `${done} terminés et ${doing} en cours sur ${list.length}` },
    h('i', { class: 'termine', style: `width:${done / n * 100}%` }),
    h('i', { class: 'en_cours', style: `width:${doing / n * 100}%` }));
}

const VERBS = { reserve: 'a réservé', release: 'a libéré', complete: 'a terminé', reopen: 'a repris', create: 'a ajouté',
  delete: 'a supprimé', admin_release: 'a libéré', admin_status: 'a changé le statut de', import: 'a importé', join: 'a rejoint l’équipe', upload: 'a déposé un FBX sur', upload_texture: 'a déposé une texture sur', priority: 'a changé la priorité de', move: 'a déplacé' };

function dashboardView() {
  const el = h('div');
  const update = () => {
    const all = store.assets;
    const by = (s) => all.filter((a) => a.status === s);
    const pct = all.length ? by('termine').length / all.length * 100 : 0;
    const tile = (label, list, status) => h('a', { class: 'tile ' + status, href: '#/bibliotheque' + (status ? '?s=' + status : '') },
      h('b', null, list.length), h('span', null, label));
    const recent = all.filter((a) => a.status === 'en_cours').sort((a, b) => b.reservedAt - a.reservedAt).slice(0, 6);
    fill(el,
      !store.me && h('div', { class: 'hero' }, h('div', null, h('strong', null, 'Rejoignez l’équipe de modélisation'),
        h('p', null, 'Créez votre profil pour réserver des assets et chercher des références.')),
        h('button', { class: 'btn primary', onclick: authModal }, store.needsSetup ? 'Créer le premier profil' : 'Créer mon profil')),
      h('h1', null, 'Avancement du projet'),
      h('div', { class: 'tiles' }, tile('Assets au total', all, ''), tile('Disponibles', by('disponible'), 'disponible'),
        tile('En cours', by('en_cours'), 'en_cours'), tile('Terminés', by('termine'), 'termine')),
      h('section', { class: 'panel' }, h('div', { class: 'panel-head' }, h('h2', null, 'Progression globale'),
        h('strong', { class: 'big' }, pct.toLocaleString('fr', { maximumFractionDigits: 1 }) + ' %')),
        progress(all), h('p', { class: 'legend' }, h('span', { class: 'termine' }, 'Terminé'), h('span', { class: 'en_cours' }, 'En cours'), h('span', { class: 'disponible' }, 'Disponible'))),
      h('div', { class: 'columns' },
        h('section', { class: 'panel' }, h('h2', null, 'Dernières réservations'),
          recent.length ? h('ul', { class: 'list' }, recent.map((a) => h('li', null, avatar(a.ownerId),
            h('div', null, h('a', { href: '#/asset/' + a.id }, a.name), h('small', { class: 'muted' }, `${userName(a.ownerId)} · ${ago(a.reservedAt)}`)))))
            : h('p', { class: 'muted' }, 'Aucun asset en cours. À vous de jouer !')),
        h('section', { class: 'panel' }, h('h2', null, 'Activité récente'),
          store.activity.length ? h('ul', { class: 'list scroll' }, store.activity.slice(0, 30).map((e) => h('li', null, avatar(e.userId),
            h('div', null, h('span', null, h('strong', null, userName(e.userId)), ' ', VERBS[e.type] || e.type, ' ',
              e.assetId && assetById(e.assetId) ? h('a', { href: '#/asset/' + e.assetId }, e.assetName) : e.assetName),
              h('small', { class: 'muted' }, ago(e.createdAt))))))
            : h('p', { class: 'muted' }, 'Rien pour le moment.'))),
      h('div', { class: 'columns' },
        h('section', { class: 'panel' }, h('h2', null, 'Par catégorie'),
          store.categories.map((c) => {
            const list = all.filter((a) => a.categoryId === c.id);
            return h('a', { class: 'cat-row', href: '#/bibliotheque?c=' + c.id },
              h('span', null, c.name), h('small', { class: 'muted' }, `${list.filter((a) => a.status === 'termine').length} / ${list.length}`), progress(list));
          })),
        h('section', { class: 'panel' }, h('h2', null, 'Participants'),
          h('ul', { class: 'list' }, store.users.filter((u) => u.active).map((u) => {
            const list = all.filter((a) => a.ownerId === u.id);
            return h('li', null, avatar(u.id), h('div', null, h('a', { href: '#/bibliotheque?u=' + u.id }, u.pseudo),
              h('small', { class: 'muted' }, `${list.filter((a) => a.status === 'en_cours').length} en cours · ${list.filter((a) => a.status === 'termine').length} terminé(s)`)));
          })), !store.users.length && h('p', { class: 'muted' }, 'Aucun profil pour l’instant.'))));
  };
  update();
  return { el, update };
}

// ---------- Bibliothèque ----------
const SORTS = {
  categorie: ['Par catégorie', (a, b) => catIndex(a) - catIndex(b) || a.id - b.id],
  nom: ['Nom (A → Z)', (a, b) => a.name.localeCompare(b.name, 'fr')],
  nomz: ['Nom (Z → A)', (a, b) => b.name.localeCompare(a.name, 'fr')],
  statut: ['Statut', (a, b) => Object.keys(STATUS).indexOf(a.status) - Object.keys(STATUS).indexOf(b.status) || a.name.localeCompare(b.name, 'fr')],
  priorite: ['Priorité (Must en premier)', (a, b) => b.priority - a.priority || catIndex(a) - catIndex(b) || a.id - b.id],
  recent: ['Modifiés récemment', (a, b) => b.updatedAt - a.updatedAt || a.id - b.id],
  participant: ['Participant', (a, b) => (a.ownerId ? userName(a.ownerId) : '￿').localeCompare(b.ownerId ? userName(b.ownerId) : '￿', 'fr') || a.id - b.id],
};
// La bibliothèque s'ouvre triée par priorité : Must, puis Should, puis Could.
const DEFAULT_SORT = 'priorite';
const catIndex = (a) => store.categories.findIndex((c) => c.id === a.categoryId);

function libraryView(params) {
  const f = { q: params.get('q') || '', s: params.get('s') || '', c: params.get('c') || '', u: params.get('u') || '', tri: params.get('tri') || DEFAULT_SORT };
  const set = (k, v) => {
    f[k] = v;
    const qs = new URLSearchParams(Object.entries(f).filter(([key, val]) => val && !(key === 'tri' && val === DEFAULT_SORT))).toString();
    history.replaceState(null, '', '#/bibliotheque' + (qs ? '?' + qs : ''));
    update();
  };
  const search = h('input', { type: 'search', placeholder: 'Rechercher un asset…  ( / )', value: f.q, 'aria-label': 'Rechercher un asset', oninput: (e) => set('q', e.target.value) });
  const select = (key, label) => h('select', { 'aria-label': label, onchange: (e) => set(key, e.target.value) });
  const cat = select('c', 'Catégorie'), who = select('u', 'Participant'), sort = select('tri', 'Tri');
  sort.append(...Object.entries(SORTS).map(([k, [l]]) => h('option', { value: k }, l)));
  const chips = h('div', { class: 'chips' });
  const count = h('p', { class: 'muted', role: 'status' });
  const grid = h('div', { class: 'grid' });
  const reset = h('button', { class: 'link', onclick: () => { search.value = ''; Object.assign(f, { q: '', s: '', c: '', u: '' }); set('tri', DEFAULT_SORT); } }, 'Effacer les filtres');

  function update() {
    cat.replaceChildren(h('option', { value: '' }, 'Toutes les catégories'), ...store.categories.map((c) => h('option', { value: String(c.id) }, c.name)));
    who.replaceChildren(h('option', { value: '' }, 'Tous les participants'), ...store.users.map((u) => h('option', { value: u.id }, u.pseudo)));
    cat.value = f.c; who.value = f.u; sort.value = f.tri;
    const words = fold(f.q).split(/\s+/).filter(Boolean);
    // Les compteurs des statuts tiennent compte des autres filtres.
    const base = store.assets.filter((a) => (!f.c || String(a.categoryId) === f.c) && (!f.u || a.ownerId === f.u) &&
      words.every((w) => fold(`${a.name} ${a.queryEn}`).includes(w)));
    chips.replaceChildren(...[['', 'Tous'], ...Object.entries(STATUS)].map(([k, l]) => h('button', {
      class: 'chip ' + k, 'aria-pressed': String(f.s === k), onclick: () => set('s', k),
    }, l, h('b', null, k ? base.filter((a) => a.status === k).length : base.length))));
    const list = base.filter((a) => !f.s || a.status === f.s).sort((SORTS[f.tri] || SORTS[DEFAULT_SORT])[1]);
    count.textContent = `${list.length} asset${list.length > 1 ? 's' : ''}`;
    reset.hidden = !(f.q || f.s || f.c || f.u);
    grid.replaceChildren(...list.map(card));
    if (!list.length) grid.replaceChildren(h('p', { class: 'empty' }, 'Aucun asset ne correspond à ces filtres.'));
  }
  update();
  return { el: h('div', null, h('h1', null, 'Bibliothèque d’assets'),
    h('div', { class: 'toolbar' }, search, cat, who, sort), chips, h('div', { class: 'panel-head' }, count, reset), grid), update };
}

// ---------- Fiche détaillée ----------
function assetView(id) {
  const head = h('div');
  const el = h('div', null, h('a', { class: 'link', href: '#/bibliotheque', onclick: (e) => {
    if (previousHash.startsWith('#/bibliotheque') || previousHash === '#/moi') { e.preventDefault(); history.back(); } } }, '← Retour'), head);
  let panel = null, seenRefs = null, files = null, seenFiles = null;
  function update() {
    const a = assetById(id);
    if (!a) { el.replaceChildren(h('p', { class: 'empty' }, 'Cet asset n’existe plus. ', h('a', { href: '#/bibliotheque' }, 'Retour à la bibliothèque'))); return; }
    const mine = store.me && a.ownerId === store.me.id;
    const canEdit = mine || store.me?.role === 'admin';
    const file = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async () => {
      try {
        await api(`assets/${a.id}/image`, { method: 'POST', body: { image: await shrinkImage(file.files[0], 900), credit: 'Importée par ' + store.me.pseudo } });
        toast('Image mise à jour'); await refresh();
      } catch (e) { toast(e.message, 'error'); }
    } });
    document.title = a.name + ' · Atelier 3D';
    head.replaceChildren(h('section', { class: 'panel asset-head p' + a.priority },
      h('div', null, h('div', { class: 'cover large' }, cover(a)),
        a.imageCredit && !(a.status === 'termine' && a.thumb && !a.image?.startsWith('/api/')) && h('small', { class: 'muted' }, a.imageCredit),
        canEdit && h('div', { class: 'actions' }, file, h('button', { class: 'link', onclick: () => file.click() }, 'Importer une image'),
          a.image && h('button', { class: 'link', onclick: async () => {
            try { await api(`assets/${a.id}/image`, { method: 'POST', body: { image: null, credit: '' } }); await refresh(); } catch (e) { toast(e.message, 'error'); }
          } }, 'Retirer'))),
      h('div', null,
        h('div', { class: 'chips' }, badge(a.status)),
        h('h1', null, a.name),
        h('dl', null,
          h('dt', null, 'Catégorie'), h('dd', null, h('a', { href: '#/bibliotheque?c=' + a.categoryId }, category(a.categoryId)?.name || '')),
          h('dt', null, 'Priorité'), h('dd', null, store.me
            ? h('div', { class: 'actions', role: 'group', 'aria-label': 'Priorité' }, [2, 1, 0].map((p) => h('button', { class: 'chip prio-btn p' + p, 'aria-pressed': String(a.priority === p), onclick: async () => {
              if (a.priority === p) return;
              try { await api(`assets/${a.id}/priority`, { method: 'POST', body: { priority: p } }); await refresh(); } catch (e) { toast(e.message, 'error'); }
            } }, PRIORITY[p])))
            : h('span', { class: 'prio inline p' + a.priority }, PRIORITY[a.priority])),
          h('dt', null, 'Responsable'), h('dd', { class: 'owner' }, a.ownerId ? [avatar(a.ownerId), userName(a.ownerId), mine && ' (vous)'] : 'Personne'),
          a.fileCount > 0 && [h('dt', null, 'Fichiers'), h('dd', null, `${a.fileCount} FBX`)],
          a.reservedAt && [h('dt', null, 'Réservé'), h('dd', null, ago(a.reservedAt))],
          a.completedAt && [h('dt', null, 'Terminé'), h('dd', null, ago(a.completedAt))]),
        a.description && h('p', { class: 'description' }, a.description),
        h('div', { class: 'actions' }, actionButtons(a)),
        a.status === 'en_cours' && !mine && h('p', { class: 'muted' }, `${userName(a.ownerId)} travaille dessus. Seule cette personne (ou un administrateur) peut le modifier.`))));
    if (!files) {
      files = filePanel({ asset: () => assetById(id), me: () => store.me, userName, refresh });
      el.append(files.el);
    }
    // Rechargé si un fichier change ou si les droits de dépôt changent.
    const filesKey = `${a.fileCount}:${a.textureCount}:${a.ownerId}:${store.me?.id}`;
    if (seenFiles !== filesKey) files.reload();
    seenFiles = filesKey;
    if (!panel) {
      panel = referencePanel({ asset: () => assetById(id), me: () => store.me, userName, refresh });
      el.append(panel.el);
    } else if (seenRefs !== a.refCount) panel.reload();
    seenRefs = a.refCount;
  }
  update();
  return { el, update };
}

// ---------- Mon espace ----------
function mySpaceView() {
  const lists = h('div');
  const pseudo = h('input', { value: store.me.pseudo, maxlength: 24, required: true });
  const photo = h('input', { type: 'file', accept: 'image/*' });
  const current = h('input', { type: 'password', autocomplete: 'current-password' });
  const next = h('input', { type: 'password', autocomplete: 'new-password', minlength: 6 });
  const profile = h('details', { class: 'panel' }, h('summary', null, 'Modifier mon profil'),
    form('Enregistrer', [field('Pseudonyme', pseudo), field('Nouvelle photo', photo), field('Mot de passe actuel', current, 'Seulement pour changer de mot de passe.'), field('Nouveau mot de passe', next)], async () => {
      const body = { pseudo: pseudo.value };
      if (photo.files[0]) body.avatar = await shrinkImage(photo.files[0], 160, { square: true, maxChars: 100_000 });
      if (next.value) Object.assign(body, { password: current.value, newPassword: next.value });
      await api('me', { method: 'PATCH', body });
      photo.value = current.value = next.value = '';
      await refresh(); toast('Profil mis à jour');
    }));
  function update() {
    const mine = store.assets.filter((a) => a.ownerId === store.me.id);
    const section = (title, status, empty) => {
      const list = mine.filter((a) => a.status === status).sort((a, b) => b.updatedAt - a.updatedAt);
      return [h('h2', null, `${title} (${list.length})`), list.length ? h('div', { class: 'grid' }, list.map(card)) : h('p', { class: 'muted' }, empty)];
    };
    lists.replaceChildren(
      h('div', { class: 'profile-head' }, avatar(store.me.id, 'big'), h('div', null, h('h1', null, 'Mon espace'),
        h('p', { class: 'muted' }, `${store.me.pseudo} · ${store.me.role === 'admin' ? 'Administrateur' : 'Participant'}`))),
      ...section('En cours', 'en_cours', 'Aucun asset en cours.'),
      h('p', null, h('a', { class: 'btn primary', href: '#/bibliotheque?s=disponible' }, 'Choisir un asset disponible')),
      ...section('Terminés', 'termine', 'Rien de terminé pour l’instant.'));
  }
  update();
  return { el: h('div', null, lists, profile, h('button', { class: 'btn', onclick: logout }, 'Me déconnecter')), update };
}

// ---------- Navigation ----------
let previousHash = '', currentHash = '';
// Position de lecture de chaque liste, retrouvée au retour d'une fiche.
const positions = new Map();
history.scrollRestoration = 'manual';
function route(event) {
  if (!store.loaded) return;
  document.querySelectorAll('dialog').forEach((d) => d.close());
  previousHash = currentHash; currentHash = location.hash;
  const [path, query] = location.hash.replace(/^#\/?/, '').split('?');
  const [page, id] = path.split('/');
  document.title = 'Atelier 3D';
  renderTop();
  if (store.locked) view = { el: h('div', { class: 'panel narrow' }, h('h1', null, 'Espace réservé à l’équipe'), authForms()), update() {} };
  else if (page === 'bibliotheque') view = libraryView(new URLSearchParams(query));
  else if (page === 'asset') view = assetView(Number(id));
  else if (page === 'moi' && store.me) view = mySpaceView();
  else if (page === 'admin' && store.me?.role === 'admin') view = adminView();
  else if (page === 'moi' || page === 'admin') view = { el: h('p', { class: 'empty' }, 'Connectez-vous avec un profil autorisé pour voir cette page. ', h('button', { class: 'btn primary', onclick: authModal }, 'Se connecter')), update() {} };
  else view = dashboardView();
  const from = event?.oldURL ? new URL(event.oldURL).hash : null;
  if (from !== null) positions.set(from, scrollY);
  view.el.classList.add('enter');
  main.replaceChildren(view.el);
  scrollTo(0, from?.startsWith('#/asset/') && page !== 'asset' ? positions.get(location.hash) || 0 : 0);
}
addEventListener('hashchange', route);
// Raccourcis de la recherche : « / » pour y aller, Échap pour la vider.
addEventListener('keydown', (e) => {
  const search = main.querySelector('.toolbar input[type="search"]');
  if (!search || document.querySelector('dialog[open]') || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) { e.preventDefault(); search.focus(); }
  else if (e.key === 'Escape' && document.activeElement === search && search.value) {
    e.preventDefault(); search.value = ''; search.dispatchEvent(new Event('input'));
  }
});
sync();
