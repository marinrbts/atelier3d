export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export const fail = (status, message) => { throw new HttpError(status, message); };

export const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });

const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

export const randomHex = (bytes) => hex(crypto.getRandomValues(new Uint8Array(bytes)));
export const sha256 = async (s) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));

// 20 000 itérations : compromis imposé par la limite de 10 ms CPU de l'offre gratuite Cloudflare.
export async function hashPassword(password, salt) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations: 20000 }, key, 256));
}

export function text(value, { name, min = 0, max }) {
  const s = typeof value === 'string' ? value.trim() : '';
  if (s.length < min) fail(400, `${name} : ${min} caractère(s) minimum.`);
  if (s.length > max) fail(400, `${name} : ${max} caractères maximum.`);
  return s;
}

export function webUrl(value) {
  if (!value) return null;
  try {
    const u = new URL(String(value).trim());
    if ((u.protocol === 'https:' || u.protocol === 'http:') && u.href.length <= 2000) return u.href;
  } catch { /* adresse invalide */ }
  return fail(400, 'Adresse web invalide.');
}

const DATA_IMAGE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/;

/** Image : adresse web, ou fichier importé (réduit par le navigateur) sous forme data:. */
export function imageValue(value, maxLength = 400_000) {
  if (!value) return null;
  if (String(value).startsWith('data:')) {
    if (value.length > maxLength) fail(413, 'Image trop lourde.');
    if (!DATA_IMAGE.test(value)) fail(400, 'Format d’image non pris en charge.');
    return value;
  }
  return webUrl(value);
}

export const nameKey = (s) => s.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('fr');
