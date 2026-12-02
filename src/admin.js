import { bump, resetPassword } from './auth.js';
import { fail, json, nameKey, text } from './util.js';

const STATUSES = ['disponible', 'en_cours', 'termine'];

function assetFields(body) {
  return {
    name: text(body.name, { name: 'Nom', min: 1, max: 120 }),
    query: text(body.queryEn, { name: 'Recherche en anglais', max: 120 }),
    description: text(body.description, { name: 'Description', max: 2000 }),
    priority: [0, 1, 2].includes(Number(body.priority)) ? Number(body.priority) : 0,
    categoryId: Number(body.categoryId),
  };
}

async function checkCategory(db, id) {
  if (!await db.prepare('SELECT 1 FROM categories WHERE id = ?1').bind(id).first()) fail(400, 'Catégorie inconnue.');
}

async function saveAsset(db, me, id, body) {
  const f = assetFields(body);
  await checkCategory(db, f.categoryId);
  const now = Date.now();
  if (!id) {
    await db.batch([
      db.prepare(`INSERT INTO assets (name, query_en, category_id, description, priority, created_at, updated_at)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)`).bind(f.name, f.query, f.categoryId, f.description, f.priority, now),
      db.prepare(`INSERT INTO activity (user_id, asset_id, asset_name, type, created_at)
        VALUES (?1, last_insert_rowid(), ?2, 'create', ?3)`).bind(me.id, f.name, now),
      bump(db),
    ]);
    return;
  }
  const old = await db.prepare('SELECT status, owner_id, name FROM assets WHERE id = ?1').bind(id).first();
  if (!old) fail(404, 'Cet asset n’existe plus.');
  const status = STATUSES.includes(body.status) ? body.status : old.status;
  let owner = body.ownerId === undefined ? old.owner_id : body.ownerId || null;
  if (status === 'disponible') owner = null;
  if (status === 'en_cours' && !owner) fail(400, 'Choisissez la personne qui travaille sur cet asset.');
  if (owner && !await db.prepare('SELECT 1 FROM users WHERE id = ?1').bind(owner).first()) fail(400, 'Participant inconnu.');
  const changed = status !== old.status || owner !== old.owner_id;
  await db.batch([
    db.prepare(`UPDATE assets SET name = ?2, query_en = ?3, category_id = ?4, description = ?5, priority = ?6,
      status = ?7, owner_id = ?8, updated_at = ?9,
      reserved_at = CASE WHEN ?7 = 'disponible' THEN NULL WHEN ?10 = 1 THEN ?9 ELSE reserved_at END,
      completed_at = CASE WHEN ?7 <> 'termine' THEN NULL WHEN ?10 = 1 THEN ?9 ELSE completed_at END
      WHERE id = ?1`).bind(id, f.name, f.query, f.categoryId, f.description, f.priority, status, owner, now, changed ? 1 : 0),
    ...(changed ? [db.prepare(`INSERT INTO activity (user_id, asset_id, asset_name, type, created_at)
      VALUES (?1, ?2, ?3, ?4, ?5)`).bind(me.id, id, f.name, status === 'disponible' ? 'admin_release' : 'admin_status', now)] : []),
    bump(db),
  ]);
}

/** Import CSV / Excel : crée les catégories manquantes et ignore les doublons (même nom, même catégorie). */
/** Actions groupées sur une sélection d'assets (500 au plus). */
async function bulkAssets(db, me, body) {
  const ids = [...new Set(Array.isArray(body.ids) ? body.ids.map(Number) : [])];
  if (!ids.length || ids.length > 500 || !ids.every(Number.isInteger)) fail(400, 'Sélection invalide (1 à 500 assets).');
  const list = JSON.stringify(ids);
  const inList = 'id IN (SELECT value FROM json_each(?1))';
  const now = Date.now();
  const note = (type, label = `${ids.length} asset(s)`) => db.prepare(
    'INSERT INTO activity (user_id, asset_name, type, created_at) VALUES (?1, ?2, ?3, ?4)').bind(me.id, label, type, now);
  const found = await db.prepare(`SELECT COUNT(*) AS n FROM assets WHERE ${inList}`).bind(list).first('n');
  if (!found) fail(404, 'Ces assets n’existent plus.');
  if (body.action === 'priority') {
    const p = Number(body.value);
    if (![0, 1, 2].includes(p)) fail(400, 'Priorité inconnue.');
    await db.batch([db.prepare(`UPDATE assets SET priority = ?2, updated_at = ?3 WHERE ${inList}`).bind(list, p, now), note('priority'), bump(db)]);
  } else if (body.action === 'category') {
    await checkCategory(db, Number(body.value));
    await db.batch([db.prepare(`UPDATE assets SET category_id = ?2, updated_at = ?3 WHERE ${inList}`).bind(list, Number(body.value), now), note('move'), bump(db)]);
  } else if (body.action === 'release') {
    await db.batch([
      db.prepare(`UPDATE assets SET status = 'disponible', owner_id = NULL, reserved_at = NULL, completed_at = NULL, updated_at = ?2
        WHERE status <> 'disponible' AND ${inList}`).bind(list, now),
      note('admin_release'), bump(db)]);
  } else if (body.action === 'delete') {
    await db.batch([
      note('delete'),
      db.prepare(`DELETE FROM refs WHERE asset_id IN (SELECT value FROM json_each(?1))`).bind(list),
      db.prepare(`DELETE FROM files WHERE asset_id IN (SELECT value FROM json_each(?1))`).bind(list),
      db.prepare(`DELETE FROM assets WHERE ${inList}`).bind(list), bump(db)]);
  } else fail(400, 'Action inconnue.');
  return json({ ok: true, count: found });
}
async function importAssets(db, me, rows) {
  if (!Array.isArray(rows) || !rows.length) fail(400, 'Aucune ligne à importer.');
  if (rows.length > 2000) fail(400, '2 000 lignes maximum par import.');
  const [cats, existing] = await db.batch([
    db.prepare('SELECT id, name FROM categories'),
    db.prepare('SELECT name, category_id AS c FROM assets'),
  ]);
  const catIds = new Map(cats.results.map((c) => [nameKey(c.name), c.id]));
  let nextId = Math.max(0, ...catIds.values());
  const seen = new Set(existing.results.map((a) => `${a.c}|${nameKey(a.name)}`));
  const newCats = [];
  const newAssets = [];
  let skipped = 0;
  for (const row of rows) {
    const name = String(row?.name || '').trim().slice(0, 120);
    if (!name) { skipped++; continue; }
    const catName = String(row.category || '').trim().slice(0, 80) || 'Sans catégorie';
    let c = catIds.get(nameKey(catName));
    if (!c) {
      c = ++nextId;
      catIds.set(nameKey(catName), c);
      newCats.push({ id: c, name: catName });
    }
    const key = `${c}|${nameKey(name)}`;
    if (seen.has(key)) { skipped++; continue; }
    seen.add(key);
    newAssets.push({
      name, c,
      q: String(row.queryEn || '').trim().slice(0, 120),
      d: String(row.description || '').trim().slice(0, 2000),
      p: [0, 1, 2].includes(Number(row.priority)) ? Number(row.priority) : 0,
    });
  }
  const now = Date.now();
  await db.batch([
    db.prepare(`INSERT INTO categories (id, name, position) SELECT value->>'id', value->>'name', value->>'id'
      FROM json_each(?1)`).bind(JSON.stringify(newCats)),
    db.prepare(`INSERT INTO assets (name, query_en, category_id, description, priority, created_at, updated_at)
      SELECT value->>'name', value->>'q', value->>'c', value->>'d', value->>'p', ?2, ?2 FROM json_each(?1)`)
      .bind(JSON.stringify(newAssets), now),
    db.prepare(`INSERT INTO activity (user_id, asset_name, type, created_at) VALUES (?1, ?2, 'import', ?3)`)
      .bind(me.id, `${newAssets.length} asset(s)`, now),
    bump(db),
  ]);
  return { added: newAssets.length, skipped, categories: newCats.length };
}

/** Retire en une fois les illustrations des cartes. Les références enregistrées ne sont pas touchées. */
async function clearImages(db, scope) {
  const filters = { all: 'image IS NOT NULL', web: "image LIKE 'http%'", imported: "image LIKE 'data:%'" };
  if (!Object.hasOwn(filters, scope)) fail(400, 'Choix inconnu.');
  const [res] = await db.batch([
    db.prepare(`UPDATE assets SET image = NULL, image_credit = '', image_v = image_v + 1, updated_at = ?1
      WHERE ${filters[scope]}`).bind(Date.now()),
    bump(db),
  ]);
  return { removed: res.meta.changes };
}

async function categoryRoute(db, method, id, body) {
  if (method === 'DELETE') {
    if (await db.prepare('SELECT 1 FROM assets WHERE category_id = ?1 LIMIT 1').bind(id).first()) {
      fail(409, 'Déplacez ou supprimez d’abord les assets de cette catégorie.');
    }
    await db.batch([db.prepare('DELETE FROM categories WHERE id = ?1').bind(id), bump(db)]);
    return;
  }
  const name = text(body.name, { name: 'Nom de catégorie', min: 1, max: 80 });
  const { results } = await db.prepare('SELECT id, name FROM categories').all();
  if (results.some((c) => c.id !== id && nameKey(c.name) === nameKey(name))) fail(409, 'Cette catégorie existe déjà.');
  if (method === 'POST') {
    await db.batch([db.prepare(`INSERT INTO categories (name, position)
      VALUES (?1, (SELECT IFNULL(MAX(position), 0) + 1 FROM categories))`).bind(name), bump(db)]);
  } else {
    await db.batch([db.prepare('UPDATE categories SET name = ?2 WHERE id = ?1').bind(id, name), bump(db)]);
  }
}

async function userRoute(db, me, method, id, body) {
  const u = await db.prepare('SELECT id, role, active FROM users WHERE id = ?1').bind(id).first();
  if (!u) fail(404, 'Profil introuvable.');
  if (id === me.id) fail(400, 'Vous ne pouvez pas modifier vos propres droits ici.');
  const release = db.prepare(`UPDATE assets SET status = 'disponible', owner_id = NULL, reserved_at = NULL
    WHERE owner_id = ?1 AND status = 'en_cours'`).bind(id);
  if (method === 'DELETE') {
    await db.batch([
      release,
      db.prepare('UPDATE assets SET owner_id = NULL WHERE owner_id = ?1').bind(id),
      db.prepare('DELETE FROM sessions WHERE user_id = ?1').bind(id),
      db.prepare('DELETE FROM users WHERE id = ?1').bind(id),
      bump(db),
    ]);
    return;
  }
  if (body.password) await resetPassword(db, id, body.password);
  const stmts = [];
  if (body.role === 'admin' || body.role === 'member') {
    stmts.push(db.prepare('UPDATE users SET role = ?2 WHERE id = ?1').bind(id, body.role));
  }
  if (typeof body.active === 'boolean') {
    stmts.push(db.prepare('UPDATE users SET active = ?2 WHERE id = ?1').bind(id, body.active ? 1 : 0));
    if (!body.active) stmts.push(release, db.prepare('DELETE FROM sessions WHERE user_id = ?1').bind(id));
  }
  if (stmts.length) await db.batch([...stmts, bump(db)]);
}

export async function adminRoute(db, me, method, parts, body) {
  const [section, rawId] = parts;
  if (section === 'assets' && rawId === 'bulk' && method === 'POST') return bulkAssets(db, me, body);
  if (section === 'assets') {
    const id = rawId ? Number(rawId) : null;
    if (method === 'DELETE' && id) {
      await db.batch([
        db.prepare(`INSERT INTO activity (user_id, asset_name, type, created_at)
          SELECT ?2, name, 'delete', ?3 FROM assets WHERE id = ?1`).bind(id, me.id, Date.now()),
        db.prepare('DELETE FROM refs WHERE asset_id = ?1').bind(id),
        db.prepare('DELETE FROM assets WHERE id = ?1').bind(id),
        bump(db),
      ]);
    } else if ((method === 'POST' && !id) || (method === 'PATCH' && id)) await saveAsset(db, me, id, body);
    else fail(405, 'Méthode non autorisée.');
  } else if (section === 'import' && method === 'POST') {
    return json(await importAssets(db, me, body.rows));
  } else if (section === 'images' && method === 'DELETE') {
    return json(await clearImages(db, body.scope));
  } else if (section === 'categories' && ['POST', 'PATCH', 'DELETE'].includes(method)) {
    await categoryRoute(db, method, rawId ? Number(rawId) : 0, body);
  } else if (section === 'users' && rawId && ['PATCH', 'DELETE'].includes(method)) {
    await userRoute(db, me, method, rawId, body);
  } else if (section === 'settings' && method === 'GET') {
    return json({ invite: await db.prepare(`SELECT value FROM meta WHERE key = 'invite'`).first('value') });
  } else if (section === 'settings' && method === 'PATCH') {
    await db.batch([db.prepare(`UPDATE meta SET value = ?1 WHERE key = 'invite'`)
      .bind(text(body.invite, { name: 'Code d’équipe', max: 60 })), bump(db)]);
  } else fail(404, 'Route inconnue.');
  return json({ ok: true });
}
