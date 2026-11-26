import { fail, json } from './util.js';

const UA = 'Atelier3D/1.0 (outil collaboratif d’equipe; references de modelisation)';

// Relais limité à ces services publics (utilisé quand le navigateur ne peut pas les appeler directement).
const ALLOWED = [
  ['commons.wikimedia.org', '/w/api.php'],
  ['api.openverse.org', '/v1/images/'],
  ['api.sketchfab.com', '/v3/search'],
  ['api.polyhaven.com', '/assets'],
  ['ambientcg.com', '/api/v2/full_json'],
];

export async function proxy(raw) {
  let u;
  try { u = new URL(raw); } catch { fail(400, 'Adresse invalide.'); }
  if (u.protocol !== 'https:' || u.port || !ALLOWED.some(([h, p]) => u.hostname === h && u.pathname === p)) {
    fail(403, 'Service non autorisé.');
  }
  const res = await fetch(u, {
    headers: { 'user-agent': UA, accept: 'application/json' },
    redirect: 'manual', signal: AbortSignal.timeout(12000),
  }).catch(() => fail(502, 'Le service de références ne répond pas.'));
  if (!res.ok) fail(502, `Le service de références a répondu ${res.status}.`);
  return new Response(res.body, {
    headers: { 'content-type': 'application/json', 'cache-control': 'private, max-age=600' },
  });
}

const publicHost = (h) =>
  h.includes('.') && !/^[\d.]+$/.test(h) && !h.includes(':') && !h.startsWith('[') &&
  !/(^|\.)(localhost|local|internal|lan|home|arpa)$/i.test(h);

const decode = (s) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>');

/** Aperçu d’un lien collé (épingle Pinterest, page ArtStation, etc.) : titre et image. */
export async function linkPreview(raw) {
  let u;
  try { u = new URL(raw); } catch { fail(400, 'Adresse invalide.'); }
  if (/\.(jpe?g|png|webp|gif|avif)$/i.test(u.pathname)) return json({ image: u.href, title: '' });
  if (/(^|\.)pinterest\.[a-z.]+$/i.test(u.hostname) && /^\/pin\//.test(u.pathname)) {
    const r = await fetch('https://www.pinterest.com/oembed.json?url=' + encodeURIComponent(u.href),
      { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(8000) }).catch(() => null);
    if (r?.ok) {
      const d = await r.json().catch(() => ({}));
      if (d.thumbnail_url) return json({ image: d.thumbnail_url.replace('/236x/', '/564x/'), title: d.title || '' });
    }
  }
  // Redirections suivies une par une pour vérifier chaque destination.
  for (let hop = 0; hop < 4; hop++) {
    if (!['http:', 'https:'].includes(u.protocol) || u.port || !publicHost(u.hostname)) fail(400, 'Adresse non autorisée.');
    const res = await fetch(u, { headers: { 'user-agent': UA, accept: 'text/html' }, redirect: 'manual',
      signal: AbortSignal.timeout(8000) }).catch(() => null);
    if (!res) break;
    const next = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && next) { u = new URL(next, u); continue; }
    if (!res.ok || !res.body) break;
    let html = '';
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    while (html.length < 250_000 && !html.includes('</head>')) {
      const { value, done } = await reader.read();
      if (done) break;
      html += value;
    }
    reader.cancel().catch(() => {});
    const meta = (key) => {
      for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
        if (new RegExp(`(property|name)=["']${key}["']`, 'i').test(tag)) {
          const m = /content=(?:"([^"]*)"|'([^']*)')/i.exec(tag);
          if (m) return decode(m[1] ?? m[2]);
        }
      }
      return '';
    };
    const img = meta('og:image') || meta('twitter:image');
    let image = null;
    try { if (img) image = new URL(img, u).href; } catch { /* ignorée */ }
    return json({ image, title: meta('og:title') || decode(/<title[^>]*>([^<]*)/i.exec(html)?.[1] || '') });
  }
  return json({ image: null, title: '' });
}
