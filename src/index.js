import { adminRoute } from './admin.js';
import { addRef, assetAction, deleteRef, listRefs, setCover, setPriority } from './assets.js';
import { currentUser, login, logout, register, updateProfile } from './auth.js';
import { ensureSchema } from './db.js';
import { linkPreview, proxy } from './external.js';
import { addFile, deleteFile, getFile, listFiles, purgeFiles, setThumb } from './files.js';
import { fail, HttpError, json } from './util.js';

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS ? env.ASSETS.fetch(req) : new Response('Introuvable', { status: 404 });
    try {
      return await route(req, env, url);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      const quota = /limit|quota/i.test(String(e.message)) && /D1|daily|exceed/i.test(String(e.message));
      return json({ error: quota ? 'Quota quotidien de la base atteint : il se réinitialise à minuit UTC.'
        : 'Erreur du serveur. Réessayez.' }, 500);
    }
  },
};

function checkOrigin(req) {
  const origin = req.headers.get('origin');
  if (origin && new URL(origin).host !== new URL(req.url).host) fail(403, 'Origine refusée.');
}

async function readBody(req) {
  // Exiger du JSON et la même origine bloque les requêtes forgées depuis d'autres sites.
  checkOrigin(req);
  if (!(req.headers.get('content-type') || '').startsWith('application/json')) fail(415, 'JSON attendu.');
  const raw = await req.text();
  if (raw.length > 1_500_000) fail(413, 'Envoi trop volumineux.');
  try {
    const body = JSON.parse(raw || '{}');
    if (body && typeof body === 'object') return body;
  } catch { /* géré ci-dessous */ }
  return fail(400, 'Requête illisible.');
}

async function route(req, env, url) {
  const db = env.DB;
  if (!db) fail(500, 'Base de données non configurée (liaison « DB » manquante).');
  await ensureSchema(db);
  const method = req.method;
  const parts = url.pathname.slice(5).split('/').filter(Boolean);
  const [head, id, sub] = parts;
  // L'envoi d'un FBX est le seul corps binaire : il est lu plus loin, après contrôle des droits.
  const upload = method === 'POST' && head === 'assets' && sub === 'files';
  if (upload) {
    checkOrigin(req);
    if (req.headers.get('content-type') !== 'application/octet-stream') fail(415, 'Fichier attendu.');
  }
  const body = method === 'GET' || upload ? {} : await readBody(req);

  if (method === 'POST' && head === 'register') return register(req, db, body);
  if (method === 'POST' && head === 'login') return login(req, db, body);
  if (method === 'POST' && head === 'logout') return logout(req, db);

  const me = await currentUser(req, db);

  if (method === 'GET' && head === 'state') return state(db, me, url.searchParams.get('v'));
  if (method === 'GET' && head === 'img') return storedImage(db, me, id, sub);

  if (!me) fail(401, 'Connectez-vous pour continuer.');

  if (method === 'PATCH' && head === 'me') return updateProfile(db, me, body);
  if (head === 'assets' && id) {
    const assetId = Number(id);
    if (method === 'POST' && sub === 'action') return assetAction(db, me, assetId, body.action);
    if (method === 'POST' && sub === 'image') return setCover(db, me, assetId, body);
    if (method === 'POST' && sub === 'priority') return setPriority(db, me, assetId, body);
    if (method === 'POST' && sub === 'thumb') return setThumb(db, me, assetId, body);
    if (method === 'GET' && sub === 'files') return listFiles(db, assetId);
    if (upload) return addFile(req, env, me, assetId, url.searchParams);
    if (method === 'GET' && sub === 'refs') return listRefs(db, assetId);
    if (method === 'POST' && sub === 'refs') return addRef(db, me, assetId, body);
  }
  if (method === 'DELETE' && head === 'refs' && id) return deleteRef(db, me, id);
  if (method === 'GET' && head === 'files' && id) return getFile(env, id);
  if (method === 'DELETE' && head === 'files' && id) return deleteFile(env, me, id);
  if (method === 'GET' && head === 'proxy') return proxy(url.searchParams.get('u'));
  if (method === 'GET' && head === 'link-preview') return linkPreview(url.searchParams.get('u'));
  if (head === 'admin') {
    if (me.role !== 'admin') fail(403, 'Réservé aux administrateurs.');
    if (method === 'DELETE' && id === 'assets' && sub) await purgeFiles(env, Number(sub));
    // Suppression groupée : les fichiers stockés sont retirés avant les assets.
    if (method === 'POST' && id === 'assets' && sub === 'bulk' && body.action === 'delete' && Array.isArray(body.ids)) {
      for (const assetId of body.ids.slice(0, 500)) if (Number.isInteger(Number(assetId))) await purgeFiles(env, Number(assetId));
    }
    return adminRoute(db, me, method, parts.slice(1), body);
  }
  return fail(404, 'Route inconnue.');
}

/** Visibilité : sans code d’équipe, les visiteurs peuvent consulter ; avec code, il faut un profil. */
async function visibility(db) {
  const { results } = await db.prepare(`SELECT key, value FROM meta WHERE key IN ('version', 'invite')`).all();
  const m = Object.fromEntries(results.map((r) => [r.key, r.value]));
  return { version: Number(m.version), inviteRequired: !!m.invite };
}

async function state(db, me, known) {
  const { version, inviteRequired } = await visibility(db);
  const tag = `${version}:${me ? me.id : '-'}`;
  if (known === tag) return json({ unchanged: true });
  if (!me && inviteRequired) return json({ tag, me: null, locked: true, inviteRequired });
  const [users, categories, assets, activity] = await db.batch([
    db.prepare(`SELECT id, pseudo, role, active, avatar_v AS avatarV, avatar IS NOT NULL AS hasAvatar,
      created_at AS createdAt FROM users ORDER BY pseudo_key`),
    db.prepare('SELECT id, name FROM categories ORDER BY position, id'),
    db.prepare(`SELECT id, name, query_en AS queryEn, category_id AS categoryId, status, owner_id AS ownerId,
      description, priority, CASE WHEN image LIKE 'data:%' THEN '/api/img/asset/' || id || '?v=' || image_v
      ELSE image END AS image, image_credit AS imageCredit, ref_count AS refCount, reserved_at AS reservedAt,
      completed_at AS completedAt, updated_at AS updatedAt,
      (SELECT COUNT(*) FROM files WHERE files.asset_id = assets.id AND files.name LIKE '%.fbx') AS fileCount,
      (SELECT COUNT(*) FROM files WHERE files.asset_id = assets.id AND files.name LIKE '%.png') AS textureCount,
      (SELECT '/api/img/thumb/' || asset_id || '?v=' || created_at FROM thumbs WHERE thumbs.asset_id = assets.id) AS thumb
      FROM assets ORDER BY id`),
    db.prepare(`SELECT id, user_id AS userId, asset_id AS assetId, asset_name AS assetName, type,
      created_at AS createdAt FROM activity ORDER BY id DESC LIMIT 60`),
  ]);
  return json({
    tag, me, inviteRequired, needsSetup: users.results.length === 0,
    users: users.results, categories: categories.results, assets: assets.results, activity: activity.results,
  });
}

async function storedImage(db, me, type, id) {
  if (!me && (await visibility(db)).inviteRequired) fail(401, 'Connexion requise.');
  const sql = type === 'asset' ? 'SELECT image AS v FROM assets WHERE id = ?1'
    : type === 'thumb' ? 'SELECT image AS v FROM thumbs WHERE asset_id = ?1'
    : type === 'avatar' ? 'SELECT avatar AS v FROM users WHERE id = ?1' : null;
  const value = sql && await db.prepare(sql).bind(id || '').first('v');
  const m = /^data:(image\/[a-z]+);base64,(.*)$/.exec(value || '');
  if (!m) fail(404, 'Image introuvable.');
  return new Response(Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0)), {
    headers: { 'content-type': m[1], 'cache-control': 'private, max-age=31536000, immutable',
      'x-content-type-options': 'nosniff' },
  });
}
