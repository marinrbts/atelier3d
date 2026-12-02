import { store, refresh, userName, category, badge, avatar, STATUS, PRIORITY } from './app.js';
import { readTable, parseDelimited, toAssets } from './import.js';
import { findCover } from './refs.js';
import { api, h, toast, modal, confirmBox, field, form, fold } from './ui.js';

async function run(path, method, body, message) {
  try {
    const r = await api('admin/' + path, { method, body });
    await refresh();
    if (message) toast(message);
    return r;
  } catch (e) { toast(e.message, 'error'); return null; }
}

const options = (entries, selected) => entries.map(([v, l]) => h('option', { value: v, selected: String(v) === String(selected) }, l));

function editAsset(a) {
  modal(a ? 'Modifier l’asset' : 'Ajouter un asset', (close) => {
    const name = h('input', { value: a?.name || '', required: true, maxlength: 120 });
    const cat = h('select', null, options(store.categories.map((c) => [c.id, c.name]), a?.categoryId));
    const en = h('input', { value: a?.queryEn || '', maxlength: 120 });
    const desc = h('textarea', { rows: 3, maxlength: 2000, value: a?.description || '' });
    const prio = h('select', null, options(PRIORITY.map((p, i) => [i, p]), a?.priority || 0));
    const status = h('select', null, options(Object.entries(STATUS), a?.status));
    const owner = h('select', null, options([['', 'Personne'], ...store.users.map((u) => [u.id, u.pseudo])], a?.ownerId || ''));
    return form('Enregistrer', [field('Nom', name), field('Catégorie', cat),
      field('Recherche en anglais', en, 'Mots utilisés pour trouver des références.'),
      field('Description / consignes', desc), field('Priorité', prio),
      a && [field('Statut', status), field('Responsable', owner, '« Disponible » retire automatiquement le responsable.')]], async () => {
      const body = { name: name.value, categoryId: Number(cat.value), queryEn: en.value, description: desc.value, priority: Number(prio.value) };
      if (a) Object.assign(body, { status: status.value, ownerId: owner.value || null });
      await api('admin/assets' + (a ? '/' + a.id : ''), { method: a ? 'PATCH' : 'POST', body });
      await refresh(); close(); toast('Asset enregistré');
    });
  });
}

function assetsTab() {
  const rows = h('tbody');
  const search = h('input', { type: 'search', placeholder: 'Filtrer…', 'aria-label': 'Filtrer les assets', oninput: () => update() });
  const picked = new Set();
  let shown = [], last = null;
  const all = h('input', { type: 'checkbox', 'aria-label': 'Tout sélectionner (liste affichée)', onchange: () => {
    for (const a of shown) all.checked ? picked.add(a.id) : picked.delete(a.id);
    update();
  } });

  async function bulk(action, value, title, text, label) {
    const ids = [...picked];
    if (title && !await confirmBox(title, text, label, action === 'delete')) return;
    const r = await run('assets/bulk', 'POST', { ids, action, value }, null);
    if (!r) return;
    if (action === 'delete') picked.clear();
    toast(`${ids.length} asset(s) modifié(s)`);
    update();
  }
  const prioBtn = (p) => h('button', { class: 'chip prio-btn p' + p, onclick: () => bulk('priority', p) }, PRIORITY[p]);
  const move = h('select', { 'aria-label': 'Déplacer vers une catégorie', onchange: () => {
    const c = category(Number(move.value));
    move.value = '';
    if (c) bulk('category', c.id, 'Déplacer les assets', `Déplacer ${picked.size} asset(s) vers « ${c.name} » ?`, 'Déplacer');
  } });
  const count = h('strong');
  const toolbar = h('div', { class: 'bulkbar', role: 'region', 'aria-label': 'Actions sur la sélection', hidden: true },
    count, h('div', { class: 'actions' }, [2, 1, 0].map(prioBtn)), move,
    h('button', { class: 'btn small', onclick: () => bulk('release', null, 'Libérer les réservations', 'Les assets sélectionnés redeviennent disponibles et perdent leur responsable.', 'Libérer') }, 'Libérer'),
    h('button', { class: 'btn small danger', onclick: () => bulk('delete', null, 'Supprimer les assets', `${picked.size} asset(s), leurs références et leurs fichiers seront définitivement supprimés.`, 'Supprimer') }, 'Supprimer'),
    h('button', { class: 'link', onclick: () => { picked.clear(); update(); } }, 'Tout désélectionner'));

  function update() {
    for (const id of picked) if (!store.assets.some((a) => a.id === id)) picked.delete(id);
    const q = fold(search.value);
    shown = store.assets.filter((a) => fold(`${a.name} ${category(a.categoryId)?.name}`).includes(q));
    rows.replaceChildren(...shown.map((a, i) => h('tr', { class: picked.has(a.id) ? 'selected' : '' },
      h('td', { class: 'check' }, h('input', { type: 'checkbox', checked: picked.has(a.id), 'aria-label': 'Sélectionner ' + a.name, onclick: (e) => {
        // Maj + clic : sélectionne toute la plage depuis le dernier clic.
        const [from, to] = e.shiftKey && last !== null ? [Math.min(last, i), Math.max(last, i)] : [i, i];
        for (const x of shown.slice(from, to + 1)) e.target.checked ? picked.add(x.id) : picked.delete(x.id);
        last = i;
        update();
      } })),
      h('td', null, h('a', { href: '#/asset/' + a.id }, a.name), h('small', { class: 'muted' }, category(a.categoryId)?.name || '')),
      h('td', null, h('span', { class: 'prio inline p' + a.priority }, PRIORITY[a.priority])),
      h('td', null, badge(a.status)), h('td', null, a.ownerId ? userName(a.ownerId) : '—'),
      h('td', { class: 'actions' },
        h('button', { class: 'btn small', onclick: () => editAsset(a) }, 'Modifier'),
        a.status === 'en_cours' && h('button', { class: 'btn small', onclick: async () => {
          if (await confirmBox('Libérer la réservation', `Retirer « ${a.name} » à ${userName(a.ownerId)} ?`, 'Libérer', true)) {
            run('assets/' + a.id, 'PATCH', { ...a, status: 'disponible' }, 'Réservation libérée');
          }
        } }, 'Libérer'),
        h('button', { class: 'btn small danger', onclick: async () => {
          if (await confirmBox('Supprimer l’asset', `« ${a.name} » et ses références seront définitivement supprimés.`, 'Supprimer', true)) {
            run('assets/' + a.id, 'DELETE', {}, 'Asset supprimé');
          }
        } }, 'Supprimer')))));
    const n = shown.filter((a) => picked.has(a.id)).length;
    all.checked = shown.length > 0 && n === shown.length;
    all.indeterminate = n > 0 && n < shown.length;
    toolbar.hidden = picked.size === 0;
    count.textContent = `${picked.size} sélectionné${picked.size > 1 ? 's' : ''}`;
    move.replaceChildren(h('option', { value: '' }, 'Déplacer vers…'), ...store.categories.map((c) => h('option', { value: String(c.id) }, c.name)));
  }
  update();
  return { el: h('section', { class: 'panel' }, h('div', { class: 'search-row' }, search,
    h('button', { class: 'btn primary', onclick: () => store.categories.length ? editAsset() : toast('Créez d’abord une catégorie.', 'error') }, '+ Ajouter un asset')),
  toolbar,
  h('div', { class: 'table-wrap' }, h('table', null, h('thead', null, h('tr', null, h('th', { class: 'check' }, all),
    ['Asset', 'Priorité', 'Statut', 'Responsable', ''].map((t) => h('th', null, t)))), rows))), update };
}

function categoriesTab() {
  const list = h('ul', { class: 'list' });
  const name = h('input', { required: true, maxlength: 80 });
  const rename = (c) => modal('Renommer la catégorie', (close) => {
    const input = h('input', { value: c.name, required: true, maxlength: 80 });
    return form('Enregistrer', [field('Nom', input)], async () => {
      await api('admin/categories/' + c.id, { method: 'PATCH', body: { name: input.value } });
      await refresh(); close();
    });
  });
  function update() {
    list.replaceChildren(...store.categories.map((c) => {
      const n = store.assets.filter((a) => a.categoryId === c.id).length;
      return h('li', null, h('div', null, h('strong', null, c.name), h('small', { class: 'muted' }, `${n} asset(s)`)),
        h('span', { class: 'actions' }, h('button', { class: 'btn small', onclick: () => rename(c) }, 'Renommer'),
          h('button', { class: 'btn small danger', disabled: n > 0, title: n ? 'Catégorie non vide' : null, onclick: async () => {
            if (await confirmBox('Supprimer la catégorie', c.name, 'Supprimer', true)) run('categories/' + c.id, 'DELETE', {}, 'Catégorie supprimée');
          } }, 'Supprimer')));
    }));
  }
  update();
  return { el: h('section', { class: 'panel' }, form('Créer la catégorie', [field('Nouvelle catégorie', name)], async () => {
    await api('admin/categories', { method: 'POST', body: { name: name.value } });
    name.value = ''; await refresh(); toast('Catégorie créée');
  }), list), update };
}

function usersTab() {
  const list = h('ul', { class: 'list' });
  const reset = (u) => modal('Nouveau mot de passe pour ' + u.pseudo, (close) => {
    const input = h('input', { required: true, minlength: 6, autocomplete: 'off' });
    return form('Définir', [field('Mot de passe temporaire', input, 'Transmettez-le à la personne, qui pourra le changer.')], async () => {
      await api('admin/users/' + u.id, { method: 'PATCH', body: { password: input.value } });
      close(); toast('Mot de passe réinitialisé');
    });
  });
  function update() {
    list.replaceChildren(...store.users.map((u) => h('li', null, avatar(u.id),
      h('div', null, h('strong', null, u.pseudo), h('small', { class: 'muted' }, [u.role === 'admin' ? 'Administrateur' : 'Participant', !u.active && 'désactivé'].filter(Boolean).join(' · '))),
      u.id === store.me.id ? h('span', { class: 'muted' }, 'Vous') : h('span', { class: 'actions' },
        h('button', { class: 'btn small', onclick: () => run('users/' + u.id, 'PATCH', { role: u.role === 'admin' ? 'member' : 'admin' }, 'Rôle modifié') }, u.role === 'admin' ? 'Retirer admin' : 'Nommer admin'),
        h('button', { class: 'btn small', onclick: () => reset(u) }, 'Mot de passe'),
        h('button', { class: 'btn small', onclick: async () => {
          if (!u.active || await confirmBox('Désactiver ' + u.pseudo, 'La personne sera déconnectée et ses assets en cours libérés.', 'Désactiver', true)) {
            run('users/' + u.id, 'PATCH', { active: !u.active }, u.active ? 'Profil désactivé' : 'Profil réactivé');
          }
        } }, u.active ? 'Désactiver' : 'Réactiver'),
        h('button', { class: 'btn small danger', onclick: async () => {
          if (await confirmBox('Supprimer ' + u.pseudo, 'Suppression définitive. Ses assets en cours redeviennent disponibles.', 'Supprimer', true)) run('users/' + u.id, 'DELETE', {}, 'Profil supprimé');
        } }, 'Supprimer')))));
  }
  update();
  return { el: h('section', { class: 'panel' }, list), update };
}

const csvCell = (v) => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // évite l'exécution de formules à l'ouverture dans un tableur
  return `"${s.replace(/"/g, '""')}"`;
};
function download(name, rows) {
  const blob = new Blob(['﻿' + rows.map((r) => r.map(csvCell).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

function toolsTab() {
  // Import
  const file = h('input', { type: 'file', accept: '.csv,.tsv,.txt,.xlsx', onchange: async () => {
    if (!file.files[0]) return;
    try { show(toAssets(await readTable(file.files[0]))); } catch (e) { show([]); toast(e.message, 'error'); }
  } });
  const paste = h('textarea', { rows: 4, placeholder: 'Nom;Catégorie\nFontaine;Architecture', oninput: () => show(toAssets(parseDelimited(paste.value))) });
  const preview = h('div');
  function show(items) {
    if (!items.length) { preview.replaceChildren(); return; }
    const button = h('button', { class: 'btn primary', onclick: async () => {
      button.disabled = true;
      const r = await run('import', 'POST', { rows: items });
      if (r) { preview.replaceChildren(h('p', { class: 'notice' }, `${r.added} asset(s) ajouté(s), ${r.categories} catégorie(s) créée(s), ${r.skipped} doublon(s) ignoré(s).`)); file.value = paste.value = ''; }
      else button.disabled = false;
    } }, `Importer ${items.length} ligne(s)`);
    preview.replaceChildren(h('p', null, 'Aperçu :'), h('div', { class: 'table-wrap' }, h('table', null, h('tbody', null,
      items.slice(0, 6).map((i) => h('tr', null, h('td', null, i.name), h('td', null, i.category || 'Sans catégorie'), h('td', null, i.queryEn)))))), button);
  }

  // Images automatiques
  let running = false;
  const imgStatus = h('p', { class: 'muted', role: 'status' });
  const imgButton = h('button', { class: 'btn', onclick: async () => {
    if (running) { running = false; return; }
    running = true; imgButton.textContent = 'Arrêter';
    const todo = store.assets.filter((a) => !a.image);
    let found = 0, errors = 0;
    for (const [i, a] of todo.entries()) {
      if (!running || !imgButton.isConnected || errors >= 5) break;
      imgStatus.textContent = `${i + 1} / ${todo.length} : ${a.name} (${found} image(s) trouvée(s))`;
      try {
        const c = await findCover(a.queryEn || a.name);
        if (c) {
          await api(`assets/${a.id}/image`, { method: 'POST', body: { image: c.image, credit: [c.source, c.credit].filter(Boolean).join(' · ').slice(0, 200) } });
          found++;
        }
        errors = 0;
      } catch { errors++; }
      await new Promise((r) => setTimeout(r, 400));
    }
    running = false; imgButton.textContent = 'Compléter les images manquantes';
    imgStatus.textContent = `${found} image(s) ajoutée(s).` + (errors >= 5 ? ' Arrêt après plusieurs erreurs ; réessayez plus tard.' : '');
    await refresh();
  } }, 'Compléter les images manquantes');

  // Suppression des images
  const scopes = {
    all: ['Toutes les images', () => true],
    web: ['Images venant d’internet (dont les automatiques)', (a) => !a.image.startsWith('/api/')],
    imported: ['Images importées depuis un appareil', (a) => a.image.startsWith('/api/')],
  };
  const scope = h('select', { 'aria-label': 'Images à supprimer' }, options(Object.entries(scopes).map(([k, [l]]) => [k, l]), 'all'));
  const clearButton = h('button', { class: 'btn danger', onclick: async () => {
    if (running) return toast('Arrêtez d’abord la recherche d’images.', 'error');
    const [label, match] = scopes[scope.value];
    const count = store.assets.filter((a) => a.image && match(a)).length;
    if (!count) return toast('Aucune image à supprimer.');
    if (!await confirmBox('Supprimer des images', `${label} : ${count} image(s) seront retirées des cartes. Cette action est définitive. Les références enregistrées sont conservées.`, 'Supprimer', true)) return;
    clearButton.disabled = true;
    const r = await run('images', 'DELETE', { scope: scope.value });
    if (r) toast(`${r.removed} image(s) supprimée(s)`);
    clearButton.disabled = false;
  } }, 'Supprimer');

  // Code d’équipe
  const invite = h('input', { maxlength: 60, autocomplete: 'off' });
  api('admin/settings').then((s) => { invite.value = s.invite; }).catch(() => {});

  const el = h('div', null,
    h('section', { class: 'panel' }, h('h2', null, 'Importer des assets (CSV ou Excel)'),
      h('p', { class: 'muted' }, 'Colonnes reconnues : Nom (obligatoire), Catégorie, Description, Priorité (must, should, could), Anglais. Les catégories absentes sont créées et les doublons ignorés.'),
      h('div', { class: 'actions' }, h('button', { class: 'link', onclick: () => download('modele-import.csv', [['Nom', 'Catégorie', 'Description', 'Priorité', 'Anglais'], ['Fontaine publique', 'Architecture et éléments de ruelle', '', 'could', 'public fountain']]) }, 'Télécharger un modèle')),
      field('Fichier .csv ou .xlsx (première feuille)', file), field('Ou collez des cellules depuis un tableur', paste), preview),
    h('section', { class: 'panel' }, h('h2', null, 'Exporter'), h('button', { class: 'btn', onclick: () => download('assets.csv', [
      ['Nom', 'Catégorie', 'Description', 'Priorité', 'Anglais', 'Statut', 'Responsable'],
      ...store.assets.map((a) => [a.name, category(a.categoryId)?.name, a.description, ['could', 'should', 'must'][a.priority], a.queryEn, STATUS[a.status], a.ownerId ? userName(a.ownerId) : ''])]) }, 'Télécharger la liste (CSV)')),
    h('section', { class: 'panel' }, h('h2', null, 'Illustrations'),
      h('p', { class: 'muted' }, 'Cherche une image libre pour chaque asset qui n’en a pas. Le choix est automatique : remplacez les images inadaptées depuis leur fiche. Gardez cette page ouverte pendant le traitement.'), imgButton, imgStatus,
      h('h2', { style: 'margin-top:22px' }, 'Supprimer des images'),
      h('div', { class: 'search-row' }, scope, clearButton)),
    h('section', { class: 'panel' }, h('h2', null, 'Accès à l’équipe'),
      h('p', { class: 'muted' }, 'Sans code, toute personne ayant le lien peut consulter et créer un profil. Avec un code, il faut le connaître pour s’inscrire, et le contenu n’est visible qu’une fois connecté.'),
      form('Enregistrer', [field('Code d’équipe (facultatif)', invite)], async () => {
        await api('admin/settings', { method: 'PATCH', body: { invite: invite.value } });
        await refresh(); toast('Accès mis à jour');
      })));
  return { el, update() {} };
}

let lastTab = 'Assets';
export function adminView() {
  const tabs = { Assets: assetsTab, Catégories: categoriesTab, Participants: usersTab, 'Import et réglages': toolsTab };
  const bar = h('div', { class: 'tabs' });
  const body = h('div');
  let current;
  const open = (name) => {
    lastTab = name;
    current = tabs[name]();
    body.replaceChildren(current.el);
    for (const b of bar.children) b.setAttribute('aria-selected', b.textContent === name);
  };
  bar.append(...Object.keys(tabs).map((n) => h('button', { onclick: () => open(n) }, n)));
  open(lastTab);
  return { el: h('div', null, h('h1', null, 'Administration'), bar, body), update: () => current.update() };
}
