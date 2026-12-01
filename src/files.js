import { canEditAsset, findAsset } from './assets.js';
import { bump } from './auth.js';
import { fail, json, randomHex, text } from './util.js';

// Limites de l'offre gratuite Cloudflare KV : 25 Mio par valeur, 1 Go au total.
const MAX_FILE = 25 * 1024 * 1024;
const MAX_TOTAL = 950 * 1024 * 1024;
const MAX_PER_ASSET = 10;
const STATS = ['triangles', 'vertices', 'meshes', 'materials', 'textures', 'missingTextures', 'animations', 'x', 'y', 'z'];

const store = (env) => env.FILES || fail(500, 'Stockage des fichiers non configuré (liaison « FILES » manquante).');

/** Infos mesurées par le navigateur : seuls des nombres connus sont conservés. */
function cleanStats(raw) {
  try {
    const s = JSON.parse(raw);
    const kept = STATS.filter((k) => Number.isFinite(s[k]) && s[k] >= 0).map((k) => [k, s[k]]);
    return kept.length ? JSON.stringify(Object.fromEntries(kept)) : null;
  } catch { return null; }
}

const isFbx = (bytes) => {
  const start = new TextDecoder().decode(bytes.subarray(0, 4096));
  return start.startsWith('Kaydara FBX Binary') || start.includes('FBXHeaderExtension') || /^\s*;\s*FBX/.test(start);
};

export async function listFiles(db, assetId) {
  const { results } = await db.prepare(`SELECT id, user_id AS userId, name, size, note, stats, created_at AS createdAt
    FROM files WHERE asset_id = ?1 ORDER BY created_at DESC, rowid DESC`).bind(assetId).all();
  return json({ files: results.map((f) => ({ ...f, stats: f.stats ? JSON.parse(f.stats) : null })) });
}

export async function addFile(req, env, me, assetId, params) {
  const db = env.DB;
  const asset = await findAsset(db, assetId);
  if (!canEditAsset(me, asset)) fail(403, 'Réservez cet asset pour y déposer un fichier.');
  const name = text(params.get('name'), { name: 'Nom du fichier', min: 5, max: 160 });
  if (!/\.fbx$/i.test(name) || /[\u0000-\u001f\\/]/.test(name)) fail(400, 'Seuls les fichiers .fbx sont acceptés.');
  const note = text(params.get('note') || '', { name: 'Note', max: 500 });
  const tooBig = () => fail(413, 'Fichier trop lourd : 25 Mo maximum.');
  if (Number(req.headers.get('content-length')) > MAX_FILE) tooBig();
  const usage = await db.prepare(`SELECT IFNULL(SUM(size), 0) AS total,
    IFNULL(SUM(asset_id = ?1), 0) AS here FROM files`).bind(assetId).first();
  if (usage.here >= MAX_PER_ASSET) fail(400, `Limite de ${MAX_PER_ASSET} fichiers pour cet asset : supprimez une ancienne version.`);
  const data = new Uint8Array(await req.arrayBuffer());
  if (data.length > MAX_FILE) tooBig();
  if (usage.total + data.length > MAX_TOTAL) fail(507, 'Espace de stockage plein : supprimez d’anciens fichiers.');
  if (!isFbx(data)) fail(400, 'Ce fichier n’est pas un FBX valide.');
  const id = 'f_' + randomHex(8);
  await store(env).put(id, data);
  try {
    await db.batch([
      db.prepare(`INSERT INTO files (id, asset_id, user_id, name, size, note, stats, created_at)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`).bind(id, assetId, me.id, name, data.length, note, cleanStats(params.get('stats')), Date.now()),
      db.prepare(`INSERT INTO activity (user_id, asset_id, asset_name, type, created_at)
        SELECT ?2, id, name, 'upload', ?3 FROM assets WHERE id = ?1`).bind(assetId, me.id, Date.now()),
      bump(db),
    ]);
  } catch (e) {
    await store(env).delete(id);
    throw e;
  }
  return json({ ok: true, id });
}

export async function getFile(env, fileId) {
  const f = await env.DB.prepare('SELECT name FROM files WHERE id = ?1').bind(fileId).first();
  const body = f && await store(env).get(fileId, 'stream');
  if (!body) fail(404, 'Fichier introuvable. S’il vient d’être déposé, réessayez dans une minute.');
  return new Response(body, { headers: {
    'content-type': 'application/octet-stream', 'x-content-type-options': 'nosniff', 'cache-control': 'private, max-age=86400',
    'content-disposition': `attachment; filename="modele.fbx"; filename*=UTF-8''${encodeURIComponent(f.name).replace(/'/g, '%27')}`,
  } });
}

export async function deleteFile(env, me, fileId) {
  const f = await env.DB.prepare('SELECT user_id FROM files WHERE id = ?1').bind(fileId).first();
  if (!f) fail(404, 'Fichier introuvable.');
  if (f.user_id !== me.id && me.role !== 'admin') fail(403, 'Vous ne pouvez supprimer que vos propres fichiers.');
  await store(env).delete(fileId);
  await env.DB.batch([env.DB.prepare('DELETE FROM files WHERE id = ?1').bind(fileId), bump(env.DB)]);
  return json({ ok: true });
}

/** Supprime les fichiers d'un asset effacé par un administrateur. */
export async function purgeFiles(env, assetId) {
  const { results } = await env.DB.prepare('SELECT id FROM files WHERE asset_id = ?1').bind(assetId).all();
  for (const f of results) await store(env).delete(f.id);
  await env.DB.prepare('DELETE FROM files WHERE asset_id = ?1').bind(assetId).run();
}
