// Recherche de références sans quitter le site. Tous ces services sont gratuits et sans clé.
import { api, h, modal, toast, confirmBox, field, form, shrinkImage, ago, fill } from './ui.js';

const enc = encodeURIComponent;

/** Appel direct depuis le navigateur ; en cas de blocage, passage par le relais du site. */
async function getJson(url) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(9000), referrerPolicy: 'strict-origin-when-cross-origin' });
    if (r.ok) return await r.json();
  } catch { /* on essaie le relais */ }
  return api('proxy?u=' + enc(url));
}

const SOURCES = {
  async commons(q, page) {
    const d = await getJson('https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*' +
      `&generator=search&gsrnamespace=6&gsrlimit=24&gsroffset=${page * 24}&gsrsearch=${enc('filetype:bitmap ' + q)}` +
      '&prop=imageinfo&iiprop=url|extmetadata&iiurlwidth=500&iiextmetadatafilter=Artist|LicenseShortName');
    const items = Object.values(d.query?.pages || {}).sort((a, b) => a.index - b.index).flatMap((p) => {
      const i = p.imageinfo?.[0];
      if (!i?.thumburl) return [];
      const m = i.extmetadata || {};
      const artist = new DOMParser().parseFromString(m.Artist?.value || '', 'text/html').body.textContent.trim();
      return [{ title: p.title.replace(/^File:|\.\w+$/g, ''), image: i.thumburl, pageUrl: i.descriptionurl,
        source: 'Wikimedia Commons', credit: [artist.slice(0, 80), m.LicenseShortName?.value].filter(Boolean).join(' · ') }];
    });
    return { items, more: !!d.continue };
  },
  async openverse(q, page) {
    const d = await getJson(`https://api.openverse.org/v1/images/?q=${enc(q)}&page=${page + 1}&page_size=20`);
    return { items: (d.results || []).map((r) => ({ title: r.title || q, image: r.thumbnail || r.url,
      pageUrl: r.foreign_landing_url, source: 'Openverse',
      credit: [r.creator, r.license && 'CC ' + r.license.toUpperCase()].filter(Boolean).join(' · ') })),
    more: page + 1 < Math.min(d.page_count || 0, 12) };
  },
  async sketchfab(q, page) {
    const d = await getJson(`https://api.sketchfab.com/v3/search?type=models&q=${enc(q)}&count=24&cursor=${page * 24}`);
    return { items: (d.results || []).map((m) => {
      const imgs = [...(m.thumbnails?.images || [])].sort((a, b) => a.width - b.width);
      return { title: m.name, image: (imgs.find((i) => i.width >= 400) || imgs.at(-1))?.url, uid: m.uid,
        pageUrl: m.viewerUrl, source: 'Sketchfab', credit: m.user?.displayName || m.user?.username || '',
        info: m.faceCount ? `${m.faceCount.toLocaleString('fr')} faces` : '' };
    }).filter((x) => x.image), more: !!d.next };
  },
  async ambientcg(q, page) {
    const d = await getJson(`https://ambientcg.com/api/v2/full_json?type=Material,Decal&q=${enc(q)}` +
      `&limit=24&offset=${page * 24}&sort=Popular&include=imageData,displayData`);
    return { items: (d.foundAssets || []).map((a) => ({ title: a.displayName || a.assetId,
      image: a.previewImage?.['512-PNG'] || a.previewImage?.['256-PNG'] || Object.values(a.previewImage || {})[0],
      pageUrl: a.shortLink || 'https://ambientcg.com/view?id=' + enc(a.assetId), source: 'ambientCG', credit: 'CC0' }))
      .filter((x) => x.image), more: (page + 1) * 24 < (d.numberOfResults || 0) };
  },
  async polyhaven(q, page) {
    this.cache ??= await getJson('https://api.polyhaven.com/assets?type=textures');
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const all = Object.entries(this.cache).map(([id, a]) => {
      const hay = [a.name, ...(a.tags || []), ...(a.categories || [])].join(' ').toLowerCase();
      return { id, a, score: words.filter((w) => hay.includes(w)).length };
    }).filter((x) => x.score).sort((x, y) => y.score - x.score || y.a.download_count - x.a.download_count);
    return { items: all.slice(page * 24, page * 24 + 24).map(({ id, a }) => ({ title: a.name,
      image: `https://cdn.polyhaven.com/asset_img/thumbs/${id}.png?width=384&height=384`,
      pageUrl: 'https://polyhaven.com/a/' + id, source: 'Poly Haven', credit: 'CC0' })), more: all.length > (page + 1) * 24 };
  },
};

const MATERIALS = [
  [/bois|palette|tonneau en|planche|estrade/i, 'wood'], [/métal|jante|chaîne|grill|rambarde|passerelle|conteneur|benne/i, 'metal'],
  [/béton|parpaing|poteau|poutre/i, 'concrete'], [/brique/i, 'brick'], [/plastique|jerrican|seau|bidon/i, 'plastic'],
  [/carton/i, 'cardboard'], [/tapis|canapé|fauteuil|couverture|rideau|tissu|vêtement|matelas|oreiller|serviette|chiffon|chaussette|sac/i, 'fabric'],
  [/gants|punching|frappe/i, 'leather'], [/pneu/i, 'rubber'], [/papier|journal|affiche|poster|magazine/i, 'paper'],
  [/tache|flaque|mur/i, 'wall'], [/verre|miroir|ampoule/i, 'glass'],
];

const TABS = [
  { id: 'images', label: 'Images', sources: ['commons', 'openverse'], query: (a) => a.en,
    external: (q) => [['Google Images', 'https://www.google.com/search?udm=2&q=' + enc(q)], ['Pinterest', 'https://www.pinterest.com/search/pins/?q=' + enc(q + ' reference')]] },
  { id: 'modele', label: 'Modèles 3D', sources: ['sketchfab'], query: (a) => a.en,
    external: (q) => [['ArtStation', 'https://www.artstation.com/search?query=' + enc(q)], ['Fab', 'https://www.fab.com/search?q=' + enc(q)]] },
  { id: 'wireframe', label: 'Wireframes', sources: ['sketchfab', 'commons'], query: (a, s) => (s === 'sketchfab' ? a.en + ' low poly' : a.en + ' blueprint'),
    help: 'Ouvrez un modèle Sketchfab en 3D, puis l’inspecteur de modèle (icône en bas à droite du lecteur) pour afficher le maillage, si l’auteur l’autorise. Les boutons ci-dessous ouvrent des recherches de wireframes sur d’autres sites.',
    external: (q) => { const t = q.replace(/ (low poly|blueprint)$/, ''); return [['Pinterest : wireframes', 'https://www.pinterest.com/search/pins/?q=' + enc(t + ' wireframe topology')], ['Google : wireframes', 'https://www.google.com/search?udm=2&q=' + enc(t + ' 3d wireframe topology')], ['ArtStation', 'https://www.artstation.com/search?query=' + enc(t + ' wireframe')]]; } },
  { id: 'texture', label: 'Textures', sources: ['ambientcg', 'polyhaven'], query: (a) => MATERIALS.find(([re]) => re.test(a.name))?.[1] || a.en,
    chips: ['wood', 'metal', 'rust', 'concrete', 'brick', 'plastic', 'fabric', 'leather', 'cardboard', 'paint', 'ground'],
    help: 'Les banques de matériaux se cherchent par matière (en anglais). Textures libres de droits (CC0).',
    external: (q) => [['textures.com', 'https://www.textures.com/search?q=' + enc(q)], ['Google Images', 'https://www.google.com/search?udm=2&q=' + enc(q + ' texture seamless')]] },
  { id: 'variation', label: 'Variations', sources: ['openverse', 'commons', 'sketchfab'], query: (a) => a.en,
    chips: ['vintage', 'industrial', 'damaged', 'rusty', 'modern'], chipsAppend: true,
    external: (q) => [['Pinterest', 'https://www.pinterest.com/search/pins/?q=' + enc(q + ' design variations')]] },
  { id: 'pinterest', label: 'Pinterest', sources: [] },
];

const NAMES = { commons: 'Wikimedia Commons', openverse: 'Openverse', sketchfab: 'Sketchfab', ambientcg: 'ambientCG', polyhaven: 'Poly Haven' };

/** Première image trouvée pour un asset (utilisée pour illustrer la bibliothèque). */
export async function findCover(queryEn) {
  for (const s of ['commons', 'openverse']) {
    const r = await SOURCES[s](queryEn, 0).catch(() => null);
    if (r?.items.length) return r.items[0];
  }
  return null;
}

const external = (label, url) => h('a', { class: 'btn small', href: url, target: '_blank', rel: 'noopener noreferrer' }, label + ' ↗');
const thumb = (src, alt) => h('img', { src, alt, loading: 'lazy', referrerpolicy: 'no-referrer',
  onerror: (e) => { e.target.replaceWith(h('div', { class: 'noimg' }, 'Aperçu indisponible')); } });

function viewer(item) {
  modal(item.title, () => h('div', { class: 'viewer' },
    item.uid
      ? h('iframe', { src: `https://sketchfab.com/models/${encodeURIComponent(item.uid)}/embed?ui_infos=0`, title: item.title,
        allow: 'autoplay; fullscreen; xr-spatial-tracking', allowfullscreen: true })
      : thumb(item.image, item.title),
    h('p', { class: 'muted' }, [item.source, item.credit, item.info].filter(Boolean).join(' · ')),
    item.pageUrl && h('div', { class: 'actions' }, external('Voir la page d’origine', item.pageUrl))));
}

/**
 * Construit l'espace références d'un asset. `ctx` fournit les données à jour :
 * asset(), me(), userName(id), refresh().
 */
export function referencePanel(ctx) {
  const asset = ctx.asset();
  const info = { name: asset.name, en: asset.queryEn || asset.name };
  const saved = h('div', { class: 'ref-grid' });
  const savedTitle = h('h2', null, 'Références enregistrées');
  const results = h('div', { class: 'ref-grid' });
  const status = h('div', { class: 'muted', role: 'status' });
  const tools = h('div');
  const tabs = h('div', { class: 'tabs', role: 'tablist' });
  const id = asset.id;
  let run = 0;
  let list = [];

  async function load() {
    if (!ctx.me()) { saved.replaceChildren(h('p', { class: 'muted' }, 'Connectez-vous pour voir les références.')); return; }
    try {
      list = (await api(`assets/${id}/refs`)).refs;
    } catch (e) { saved.replaceChildren(h('p', { class: 'muted' }, e.message)); return; }
    savedTitle.textContent = `Références enregistrées (${list.length})`;
    saved.replaceChildren(...(list.length ? list.map(savedCard)
      : [h('p', { class: 'muted' }, 'Rien pour l’instant. Cherchez ci-dessous puis cliquez sur « Enregistrer ».')]));
  }

  async function act(fn, message) {
    try { await fn(); toast(message); await ctx.refresh(); await load(); } catch (e) { toast(e.message, 'error'); }
  }

  const save = (item, kind) => act(() => api(`assets/${id}/refs`, { method: 'POST', body: {
    kind, title: item.title, image: item.image, pageUrl: item.pageUrl,
    source: item.source, note: item.note || item.credit || '' } }), 'Référence enregistrée');

  const setCover = (item) => act(() => api(`assets/${id}/image`, { method: 'POST', body: {
    image: item.image, credit: [item.source, item.credit].filter(Boolean).join(' · ').slice(0, 200) } }), 'Image de la fiche mise à jour');

  const canCover = () => ctx.me() && (ctx.me().role === 'admin' || ctx.asset()?.ownerId === ctx.me().id);

  function savedCard(r) {
    const mine = r.userId === ctx.me().id || ctx.me().role === 'admin';
    const item = { ...r, credit: r.note, uid: r.source === 'Sketchfab' ? /([a-f0-9]{32})(?:[/?#]|$)/.exec(r.pageUrl || '')?.[1] : null };
    return h('article', { class: 'ref-card' },
      r.image ? h('button', { class: 'ref-img', onclick: () => viewer(item), 'aria-label': 'Agrandir' }, thumb(r.image, r.title))
        : h('a', { class: 'ref-img noimg', href: r.pageUrl, target: '_blank', rel: 'noopener noreferrer' }, 'Ouvrir le lien ↗'),
      h('div', { class: 'ref-body' },
        h('strong', null, r.title || 'Référence'),
        r.note && h('p', null, r.note),
        h('small', { class: 'muted' }, [r.source, ctx.userName(r.userId), ago(r.createdAt)].filter(Boolean).join(' · ')),
        h('div', { class: 'actions' },
          r.pageUrl && h('a', { class: 'link', href: r.pageUrl, target: '_blank', rel: 'noopener noreferrer' }, 'Source ↗'),
          r.image && canCover() && h('button', { class: 'link', onclick: () => setCover(item) }, 'Image de la fiche'),
          mine && h('button', { class: 'link danger', onclick: async () => {
            if (await confirmBox('Supprimer la référence', 'Cette référence sera retirée de la fiche.', 'Supprimer', true)) {
              act(() => api('refs/' + r.id, { method: 'DELETE' }), 'Référence supprimée');
            }
          } }, 'Supprimer'))));
  }

  function resultCard(item, kind) {
    return h('article', { class: 'ref-card' },
      h('button', { class: 'ref-img', onclick: () => viewer(item), 'aria-label': 'Voir ' + item.title },
        thumb(item.image, item.title), item.uid && h('span', { class: 'tag3d' }, '3D')),
      h('div', { class: 'ref-body' }, h('strong', null, item.title),
        h('small', { class: 'muted' }, [item.source, item.credit, item.info].filter(Boolean).join(' · ')),
        h('div', { class: 'actions' },
          h('button', { class: 'btn small primary', onclick: () => save(item, kind) }, 'Enregistrer'),
          canCover() && h('button', { class: 'link', onclick: () => setCover(item) }, 'Image de la fiche'))));
  }

  function showTab(tab) {
    run++;
    results.replaceChildren();
    status.replaceChildren();
    for (const b of tabs.children) b.setAttribute('aria-selected', b.dataset.id === tab.id);
    if (tab.id === 'pinterest') return showPinterest();
    let source = tab.sources[0];
    const input = h('input', { type: 'search', value: tab.query(info, source), 'aria-label': 'Recherche de références' });
    const select = h('select', { 'aria-label': 'Banque', onchange: () => {
      if (input.value === tab.query(info, source)) input.value = tab.query(info, select.value);
      source = select.value; search(0);
    } }, tab.sources.map((s) => h('option', { value: s }, NAMES[s])));
    const links = h('div', { class: 'actions' });

    async function search(page) {
      const mine = ++run;
      const q = input.value.trim();
      links.replaceChildren(h('span', { class: 'muted' }, 'Chercher aussi sur :'), ...tab.external(q).map(([l, u]) => external(l, u)));
      if (!q) return;
      if (!page) results.replaceChildren();
      status.replaceChildren('Recherche en cours…');
      try {
        const r = await SOURCES[source](q, page);
        if (mine !== run) return;
        results.append(...r.items.map((i) => resultCard(i, tab.id)));
        status.replaceChildren(...(r.more ? [h('button', { class: 'btn', onclick: () => search(page + 1) }, 'Voir plus')]
          : r.items.length || page ? [] : ['Aucun résultat. Essayez des mots plus simples, en anglais, ou une autre banque.']));
      } catch (e) {
        if (mine !== run) return;
        status.replaceChildren(`${NAMES[source]} indisponible (${e.message}) `,
          h('button', { class: 'btn small', onclick: () => search(page) }, 'Réessayer'));
      }
    }
    fill(tools,
      h('form', { class: 'search-row', onsubmit: (e) => { e.preventDefault(); search(0); } }, input, select,
        h('button', { class: 'btn primary' }, 'Rechercher')),
      tab.chips && h('div', { class: 'chips' }, tab.chips.map((c) => h('button', { class: 'chip', onclick: () => {
        input.value = tab.chipsAppend ? `${c} ${info.en}` : c; search(0);
      } }, c))),
      tab.help && h('p', { class: 'muted' }, tab.help), links);
    search(0);
  }

  /** Pinterest : pas d'API de recherche publique ; on ouvre la recherche, puis on colle le lien ou on l'intègre. */
  function showPinterest() {
    const url = h('input', { type: 'url', placeholder: 'https://www.pinterest.com/pin/… ou un tableau', 'aria-label': 'Lien Pinterest' });
    const preview = h('div', { class: 'pin-frame' });
    const show = () => {
      let u;
      try { u = new URL(url.value.trim()); } catch { toast('Collez un lien Pinterest complet.', 'error'); return; }
      const path = u.pathname.split('/').filter(Boolean);
      if (!/(^|\.)pinterest\.[a-z.]+$/.test(u.hostname) || !path.length) {
        toast('Utilisez un lien pinterest.com (les liens courts pin.it s’ajoutent via « Ajouter un lien »).', 'error'); return;
      }
      const type = path[0] === 'pin' ? 'embedPin' : path.length > 1 ? 'embedBoard' : 'embedUser';
      preview.replaceChildren(h('a', { href: u.href, 'data-pin-do': type, 'data-pin-width': 'large',
        'data-pin-board-width': '860', 'data-pin-scale-height': '420', 'data-pin-scale-width': '150' }, 'Chargement du widget Pinterest…'));
      if (window.atelierPinBuild) window.atelierPinBuild(preview);
      else document.body.append(h('script', { src: 'https://assets.pinterest.com/js/pinit.js', async: true, 'data-pin-build': 'atelierPinBuild' }));
    };
    tools.replaceChildren(
      h('ol', { class: 'steps' },
        h('li', null, external('Chercher sur Pinterest', 'https://www.pinterest.com/search/pins/?q=' + encodeURIComponent(info.en + ' reference')), ' puis copiez le lien d’une épingle ou d’un tableau.'),
        h('li', null, 'Collez-le ici pour l’afficher dans la plateforme ou l’enregistrer dans la fiche.')),
      h('div', { class: 'search-row' }, url,
        h('button', { class: 'btn', onclick: show }, 'Afficher'),
        h('button', { class: 'btn primary', onclick: () => addLink(url.value, 'pinterest') }, 'Enregistrer')),
      preview);
  }

  async function addLink(raw, kind, note = '', title = '') {
    const value = raw.trim();
    if (!value) { toast('Collez d’abord un lien.', 'error'); return false; }
    try {
      const p = await api('link-preview?u=' + encodeURIComponent(value)).catch(() => ({}));
      const host = new URL(value).hostname.replace(/^www\./, '');
      await api(`assets/${id}/refs`, { method: 'POST', body: { kind, pageUrl: value, image: p.image || null,
        title: title || p.title || host, source: host, note } });
      toast('Référence enregistrée');
      await ctx.refresh(); await load();
      return true;
    } catch (e) { toast(e.message, 'error'); return false; }
  }

  function addManual() {
    modal('Ajouter une référence', (close) => {
      const url = h('input', { type: 'url', placeholder: 'https://…' });
      const file = h('input', { type: 'file', accept: 'image/*' });
      const title = h('input', { maxlength: 200 });
      const note = h('textarea', { maxlength: 500, rows: 3 });
      return form('Enregistrer', [
        field('Lien (page ou image)', url, 'Pinterest, ArtStation, boutique, article…'),
        field('Ou une image de votre appareil', file, 'Elle est réduite automatiquement.'),
        field('Titre', title), field('Note', note, 'Dimensions, détail à reproduire…')], async () => {
        if (file.files[0]) {
          await api(`assets/${id}/refs`, { method: 'POST', body: { kind: 'autre', title: title.value || file.files[0].name,
            image: await shrinkImage(file.files[0], 1100), pageUrl: url.value, source: 'Import', note: note.value } });
          toast('Référence enregistrée'); await ctx.refresh(); await load();
        } else if (!await addLink(url.value, 'autre', note.value, title.value)) return;
        close();
      });
    });
  }

  const search = ctx.me() && h('section', { class: 'panel' }, h('h2', null, 'Chercher des références'), tabs, tools, results, status,
    h('p', { class: 'muted fine' }, 'Images fournies par Wikimedia Commons, Openverse, Sketchfab, ambientCG et Poly Haven. Vérifiez la licence avant de réutiliser une image dans le jeu.'));
  tabs.append(...TABS.map((t) => h('button', { role: 'tab', 'data-id': t.id, onclick: () => showTab(t) }, t.label)));
  const el = h('div', null,
    h('section', { class: 'panel' }, h('div', { class: 'panel-head' }, savedTitle,
      ctx.me() && h('button', { class: 'btn', onclick: addManual }, '+ Ajouter un lien ou une image')), saved),
    search);
  load();
  // La recherche démarre automatiquement pour la personne inscrite ; sinon au clic, pour ménager les services.
  if (search) {
    if (ctx.me() && asset.ownerId === ctx.me().id) showTab(TABS[0]);
    else tools.replaceChildren(h('p', { class: 'muted' }, 'Choisissez un onglet pour lancer la recherche.'));
  }
  return { el, reload: load };
}
