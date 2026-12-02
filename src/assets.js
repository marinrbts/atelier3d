import { bump } from './auth.js';
import { fail, imageValue, json, randomHex, text, webUrl } from './util.js';

/*
 * Réservations : chaque action est UNE requête UPDATE conditionnelle. La base exécute les écritures
 * une par une, donc si deux personnes cliquent en même temps, une seule ligne est modifiée et la
 * seconde requête ne trouve plus l'asset « disponible ».
 */
const ACTIONS = {
  reserve: {
    sql: `UPDATE assets SET status = 'en_cours', owner_id = ?2, reserved_at = ?3, completed_at = NULL, updated_at = ?3
          WHERE id = ?1 AND status = 'disponible'`,
  },
  release: {
    sql: `UPDATE assets SET status = 'disponible', owner_id = NULL, reserved_at = NULL, updated_at = ?3
          WHERE id = ?1 AND status = 'en_cours' AND owner_id = ?2`,
  },
  complete: {
    sql: `UPDATE assets SET status = 'termine', completed_at = ?3, updated_at = ?3
          WHERE id = ?1 AND status = 'en_cours' AND owner_id = ?2`,
  },
  reopen: {
    sql: `UPDATE assets SET status = 'en_cours', completed_at = NULL, updated_at = ?3
          WHERE id = ?1 AND status = 'termine' AND owner_id = ?2`,
  },
};

export async function assetAction(db, me, assetId, action) {
  if (!Object.hasOwn(ACTIONS, action)) fail(400, 'Action inconnue.');
  const now = Date.now();
  const [res] = await db.batch([
    db.prepare(ACTIONS[action].sql).bind(assetId, me.id, now),
    // changes() = 1 uniquement si la mise à jour précédente a réussi.
    db.prepare(`INSERT INTO activity (user_id, asset_id, asset_name, type, created_at)
      SELECT ?2, id, name, ?3, ?4 FROM assets WHERE id = ?1 AND changes() = 1`).bind(assetId, me.id, action, now),
    db.prepare('DELETE FROM activity WHERE id <= (SELECT MAX(id) FROM activity) - 500'),
    bump(db),
  ]);
  if (res.meta.changes) return json({ ok: true });
  const a = await db.prepare(`SELECT a.status, u.pseudo FROM assets a LEFT JOIN users u ON u.id = a.owner_id
    WHERE a.id = ?1`).bind(assetId).first();
  if (!a) fail(404, 'Cet asset n’existe plus.');
  if (action === 'reserve') {
    fail(409, a.status === 'termine' ? 'Cet asset est déjà terminé.' : `Trop tard : ${a.pseudo} vient de le réserver.`);
  }
  return fail(409, 'Action impossible : l’asset a changé ou ne vous appartient pas.');
}

export const canEditAsset = (me, a) => me.role === 'admin' || a.owner_id === me.id;

export async function findAsset(db, id) {
  return (await db.prepare('SELECT id, owner_id FROM assets WHERE id = ?1').bind(id).first())
    || fail(404, 'Cet asset n’existe plus.');
}

export async function setCover(db, me, assetId, body) {
  const a = await findAsset(db, assetId);
  if (!canEditAsset(me, a)) fail(403, 'Seuls la personne inscrite ou un administrateur peuvent changer l’image.');
  await db.batch([
    db.prepare('UPDATE assets SET image = ?2, image_credit = ?3, image_v = image_v + 1, updated_at = ?4 WHERE id = ?1')
      .bind(assetId, imageValue(body.image), text(body.credit, { name: 'Crédit', max: 200 }), Date.now()),
    bump(db),
  ]);
  return json({ ok: true });
}

/** Priorité Could (0), Should (1), Must (2) : modifiable par tout membre connecté. */
export async function setPriority(db, me, assetId, body) {
  const priority = Number(body.priority);
  if (![0, 1, 2].includes(priority)) fail(400, 'Priorité inconnue.');
  await findAsset(db, assetId);
  const now = Date.now();
  await db.batch([
    db.prepare('UPDATE assets SET priority = ?2, updated_at = ?3 WHERE id = ?1').bind(assetId, priority, now),
    db.prepare(`INSERT INTO activity (user_id, asset_id, asset_name, type, created_at)
      SELECT ?2, id, name, 'priority', ?3 FROM assets WHERE id = ?1`).bind(assetId, me.id, now),
    bump(db),
  ]);
  return json({ ok: true });
}

const KINDS = ['image', 'modele', 'wireframe', 'texture', 'variation', 'pinterest', 'autre'];

export async function listRefs(db, assetId) {
  const { results } = await db.prepare(`SELECT id, user_id AS userId, kind, title, image, page_url AS pageUrl,
    source, note, created_at AS createdAt FROM refs WHERE asset_id = ?1 ORDER BY created_at DESC LIMIT 200`)
    .bind(assetId).all();
  return json({ refs: results });
}

const recount = (db, assetId) => db.prepare(
  'UPDATE assets SET ref_count = (SELECT COUNT(*) FROM refs WHERE asset_id = ?1) WHERE id = ?1').bind(assetId);

export async function addRef(db, me, assetId, body) {
  await findAsset(db, assetId);
  const image = imageValue(body.image);
  const pageUrl = webUrl(body.pageUrl);
  if (!image && !pageUrl) fail(400, 'Ajoutez un lien ou une image.');
  const count = await db.prepare('SELECT ref_count FROM assets WHERE id = ?1').bind(assetId).first('ref_count');
  if (count >= 100) fail(400, 'Limite de 100 références atteinte pour cet asset.');
  if (await db.prepare(`SELECT 1 FROM refs WHERE asset_id = ?1 AND IFNULL(image, '') = ?2 AND IFNULL(page_url, '') = ?3`)
    .bind(assetId, image || '', pageUrl || '').first()) fail(409, 'Cette référence est déjà enregistrée.');
  await db.batch([
    db.prepare(`INSERT INTO refs (id, asset_id, user_id, kind, title, image, page_url, source, note, created_at)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`).bind(
      'r_' + randomHex(8), assetId, me.id, KINDS.includes(body.kind) ? body.kind : 'autre',
      String(body.title || '').slice(0, 200), image, pageUrl, String(body.source || '').slice(0, 80),
      text(body.note, { name: 'Note', max: 500 }), Date.now()),
    recount(db, assetId),
    bump(db),
  ]);
  return json({ ok: true });
}

export async function deleteRef(db, me, refId) {
  const r = await db.prepare('SELECT asset_id, user_id FROM refs WHERE id = ?1').bind(refId).first();
  if (!r) fail(404, 'Référence introuvable.');
  if (r.user_id !== me.id && me.role !== 'admin') fail(403, 'Vous ne pouvez supprimer que vos propres références.');
  await db.batch([db.prepare('DELETE FROM refs WHERE id = ?1').bind(refId), recount(db, r.asset_id), bump(db)]);
  return json({ ok: true });
}
