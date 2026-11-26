import { fail, hashPassword, imageValue, json, nameKey, randomHex, sha256, text } from './util.js';

const SESSION_DAYS = 90;

const cookie = (req, value, maxAge) =>
  `sid=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}` +
  (new URL(req.url).protocol === 'https:' ? '; Secure' : '');

const readToken = (req) => /(?:^|;\s*)sid=([a-f0-9]{64})/.exec(req.headers.get('cookie') || '')?.[1];

export async function currentUser(req, db) {
  const token = readToken(req);
  if (!token) return null;
  return db.prepare(`SELECT u.id, u.pseudo, u.role FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?1 AND s.expires_at > ?2 AND u.active = 1`)
    .bind(await sha256(token), Date.now()).first();
}

async function openSession(req, db, userId) {
  const token = randomHex(32);
  const now = Date.now();
  await db.batch([
    db.prepare('DELETE FROM sessions WHERE user_id = ?1 AND expires_at <= ?2').bind(userId, now),
    db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?1, ?2, ?3)')
      .bind(await sha256(token), userId, now + SESSION_DAYS * 864e5),
  ]);
  return json({ ok: true }, 200, { 'set-cookie': cookie(req, token, SESSION_DAYS * 86400) });
}

export const bump = (db) =>
  db.prepare(`UPDATE meta SET value = CAST(value AS INTEGER) + 1 WHERE key = 'version'`);

const password = (v) => {
  if (typeof v !== 'string' || v.length < 6 || v.length > 100) fail(400, 'Mot de passe : 6 à 100 caractères.');
  return v;
};

export async function register(req, db, body) {
  const pseudo = text(body.pseudo, { name: 'Pseudonyme', min: 2, max: 24 });
  const pass = password(body.password);
  const avatar = imageValue(body.avatar, 120_000);
  const invite = await db.prepare(`SELECT value FROM meta WHERE key = 'invite'`).first('value');
  const hasUsers = await db.prepare('SELECT 1 FROM users LIMIT 1').first();
  if (invite && hasUsers && String(body.invite || '').trim() !== invite) fail(403, 'Code d’équipe incorrect.');
  const id = 'u_' + randomHex(8);
  const salt = randomHex(16);
  try {
    // Le tout premier profil devient administrateur (décidé dans la requête elle-même).
    await db.batch([
      db.prepare(`INSERT INTO users (id, pseudo, pseudo_key, pass_hash, salt, avatar, role, created_at)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, CASE WHEN EXISTS (SELECT 1 FROM users) THEN 'member' ELSE 'admin' END, ?7)`)
        .bind(id, pseudo, nameKey(pseudo), await hashPassword(pass, salt), salt, avatar, Date.now()),
      db.prepare(`INSERT INTO activity (user_id, type, created_at) VALUES (?1, 'join', ?2)`).bind(id, Date.now()),
      bump(db),
    ]);
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) fail(409, 'Ce pseudonyme est déjà pris.');
    throw e;
  }
  return openSession(req, db, id);
}

export async function login(req, db, body) {
  const wrong = 'Pseudonyme ou mot de passe incorrect.';
  const u = await db.prepare('SELECT * FROM users WHERE pseudo_key = ?1')
    .bind(nameKey(String(body.pseudo || ''))).first();
  if (!u) fail(401, wrong);
  if (u.locked_until > Date.now()) fail(429, 'Trop d’essais. Réessayez dans quelques minutes.');
  if (await hashPassword(String(body.password || ''), u.salt) !== u.pass_hash) {
    await db.prepare(`UPDATE users SET fails = CASE WHEN fails >= 7 THEN 0 ELSE fails + 1 END,
      locked_until = CASE WHEN fails >= 7 THEN ?2 ELSE locked_until END WHERE id = ?1`)
      .bind(u.id, Date.now() + 10 * 60_000).run();
    fail(401, wrong);
  }
  if (!u.active) fail(403, 'Ce profil a été désactivé par un administrateur.');
  if (u.fails) await db.prepare('UPDATE users SET fails = 0 WHERE id = ?1').bind(u.id).run();
  return openSession(req, db, u.id);
}

export async function logout(req, db) {
  const token = readToken(req);
  if (token) await db.prepare('DELETE FROM sessions WHERE token_hash = ?1').bind(await sha256(token)).run();
  return json({ ok: true }, 200, { 'set-cookie': cookie(req, '', 0) });
}

export async function updateProfile(db, me, body) {
  const stmts = [];
  if (body.pseudo !== undefined) {
    const pseudo = text(body.pseudo, { name: 'Pseudonyme', min: 2, max: 24 });
    stmts.push(db.prepare('UPDATE users SET pseudo = ?2, pseudo_key = ?3 WHERE id = ?1')
      .bind(me.id, pseudo, nameKey(pseudo)));
  }
  if (body.avatar !== undefined) {
    stmts.push(db.prepare('UPDATE users SET avatar = ?2, avatar_v = avatar_v + 1 WHERE id = ?1')
      .bind(me.id, imageValue(body.avatar, 120_000)));
  }
  if (body.newPassword) {
    const u = await db.prepare('SELECT pass_hash, salt FROM users WHERE id = ?1').bind(me.id).first();
    if (await hashPassword(String(body.password || ''), u.salt) !== u.pass_hash) {
      fail(403, 'Mot de passe actuel incorrect.');
    }
    const salt = randomHex(16);
    stmts.push(db.prepare('UPDATE users SET pass_hash = ?2, salt = ?3 WHERE id = ?1')
      .bind(me.id, await hashPassword(password(body.newPassword), salt), salt));
  }
  if (!stmts.length) return json({ ok: true });
  try {
    await db.batch([...stmts, bump(db)]);
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) fail(409, 'Ce pseudonyme est déjà pris.');
    throw e;
  }
  return json({ ok: true });
}

export async function resetPassword(db, userId, value) {
  const salt = randomHex(16);
  await db.batch([
    db.prepare('UPDATE users SET pass_hash = ?2, salt = ?3, fails = 0, locked_until = 0 WHERE id = ?1')
      .bind(userId, await hashPassword(password(value), salt), salt),
    db.prepare('DELETE FROM sessions WHERE user_id = ?1').bind(userId),
  ]);
}
