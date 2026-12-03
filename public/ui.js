// Petits utilitaires d'interface. Tout texte passe par des nœuds texte : aucune donnée n'est interprétée en HTML.
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value' || k === 'checked' || k === 'selected') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

export function toast(message, type = 'ok') {
  const t = h('div', { class: 'toast ' + type, role: type === 'error' ? 'alert' : null }, message);
  document.getElementById('toasts').append(t);
  setTimeout(() => { t.classList.add('leaving'); setTimeout(() => t.remove(), 250); }, type === 'error' ? 6000 : 3000);
}

export async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch('/api/' + path, {
      method,
      headers: method === 'GET' ? {} : { 'content-type': 'application/json' },
      body: method === 'GET' ? undefined : JSON.stringify(body || {}),
    });
  } catch {
    throw new Error('Connexion impossible. Vérifiez votre réseau.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Erreur ${res.status}`), { status: res.status });
  return data;
}

/** Remplace le contenu d'un élément en ignorant les valeurs vides (false, null, undefined). */
export function fill(el, ...children) {
  el.replaceChildren(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
}

/** Fenêtre modale. `build(close)` renvoie le contenu. */
export function modal(title, build) {
  const dlg = h('dialog', { class: 'modal' });
  const close = () => dlg.close();
  dlg.append(h('div', { class: 'modal-head' }, h('h2', null, title),
    h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Fermer', onclick: close }, '✕')), build(close));
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  return close;
}

export const confirmBox = (title, message, okLabel, danger = false) => new Promise((resolve) => {
  let answer = false;
  modal(title, (close) => h('div', null, h('p', null, message), h('div', { class: 'actions end' },
    h('button', { class: 'btn', onclick: close }, 'Annuler'),
    h('button', { class: 'btn ' + (danger ? 'danger' : 'primary'), onclick: () => { answer = true; close(); } }, okLabel))));
  [...document.querySelectorAll('dialog')].at(-1).addEventListener('close', () => resolve(answer));
});

export const field = (label, input, hint) =>
  h('label', { class: 'field' }, h('span', null, label), input, hint && h('small', null, hint));

/** Formulaire avec bouton désactivé pendant l'envoi et message d'erreur visible. */
export function form(submitLabel, fields, onSubmit) {
  const error = h('p', { class: 'form-error', role: 'alert' });
  const button = h('button', { class: 'btn primary', type: 'submit' }, submitLabel);
  return h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      button.disabled = true;
      error.textContent = '';
      try { await onSubmit(); } catch (err) { error.textContent = err.message; }
      button.disabled = false;
    },
  }, fields, error, button);
}

/** Réduit une image côté navigateur avant envoi (data:image/jpeg). */
export async function shrinkImage(file, size, { square = false, maxChars = 380_000 } = {}) {
  const bmp = await createImageBitmap(file).catch(() => { throw new Error('Ce fichier n’est pas une image lisible.'); });
  for (let [s, q] = [size, 0.85]; ; s *= 0.8, q = Math.max(0.5, q - 0.08)) {
    const side = Math.min(bmp.width, bmp.height);
    const [sw, sh] = square ? [side, side] : [bmp.width, bmp.height];
    const k = Math.min(1, s / Math.max(sw, sh));
    const c = h('canvas', { width: Math.max(1, Math.round(sw * k)), height: Math.max(1, Math.round(sh * k)) });
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(bmp, (bmp.width - sw) / 2, (bmp.height - sh) / 2, sw, sh, 0, 0, c.width, c.height);
    const url = c.toDataURL('image/jpeg', q);
    if (url.length <= maxChars || s < 120) return url;
  }
}

const rtf = new Intl.RelativeTimeFormat('fr', { numeric: 'auto' });
export function ago(ts) {
  const s = (ts - Date.now()) / 1000;
  if (s > -45) return 'à l’instant';
  for (const [unit, len] of [['year', 31536000], ['month', 2592000], ['day', 86400], ['hour', 3600], ['minute', 60]]) {
    if (-s >= len || unit === 'minute') return rtf.format(Math.round(s / len), unit);
  }
}

export const fold = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/œ/g, 'oe').replace(/’/g, "'");
