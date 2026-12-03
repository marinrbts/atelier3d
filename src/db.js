import { seedData } from './seed.js';

const TABLES = [
  `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS users (
     id TEXT PRIMARY KEY, pseudo TEXT NOT NULL, pseudo_key TEXT NOT NULL UNIQUE,
     pass_hash TEXT NOT NULL, salt TEXT NOT NULL, avatar TEXT, avatar_v INTEGER NOT NULL DEFAULT 0,
     role TEXT NOT NULL DEFAULT 'member', active INTEGER NOT NULL DEFAULT 1,
     fails INTEGER NOT NULL DEFAULT 0, locked_until INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS categories (id INTEGER PRIMARY KEY, name TEXT NOT NULL, position INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS assets (
     id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, query_en TEXT NOT NULL DEFAULT '',
     category_id INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'disponible'
       CHECK (status IN ('disponible','en_cours','termine')),
     owner_id TEXT, description TEXT NOT NULL DEFAULT '', priority INTEGER NOT NULL DEFAULT 0,
     image TEXT, image_credit TEXT NOT NULL DEFAULT '', image_v INTEGER NOT NULL DEFAULT 0,
     ref_count INTEGER NOT NULL DEFAULT 0, reserved_at INTEGER, completed_at INTEGER,
     created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
     CHECK (status <> 'en_cours' OR owner_id IS NOT NULL),
     CHECK (status <> 'disponible' OR owner_id IS NULL))`,
  `CREATE TABLE IF NOT EXISTS refs (
     id TEXT PRIMARY KEY, asset_id INTEGER NOT NULL, user_id TEXT, kind TEXT NOT NULL, title TEXT NOT NULL DEFAULT '',
     image TEXT, page_url TEXT, source TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS refs_asset ON refs (asset_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS activity (
     id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT, asset_id INTEGER, asset_name TEXT NOT NULL DEFAULT '',
     type TEXT NOT NULL, created_at INTEGER NOT NULL)`,
];

// Ajoutées après la première version : créées aussi sur une base déjà en service.
const UPGRADES = [
  `CREATE TABLE IF NOT EXISTS files (
     id TEXT PRIMARY KEY, asset_id INTEGER NOT NULL, user_id TEXT, name TEXT NOT NULL, size INTEGER NOT NULL,
     note TEXT NOT NULL DEFAULT '', stats TEXT, created_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS files_asset ON files (asset_id, created_at)`,
  // Miniature 3D d'un asset, photographiée par le navigateur à partir de son dernier FBX.
  `CREATE TABLE IF NOT EXISTS thumbs (asset_id INTEGER PRIMARY KEY, image TEXT NOT NULL, created_at INTEGER NOT NULL)`,
];

let ready = null;

/** Crée les tables et la liste initiale au tout premier appel. Sans effet ensuite. */
export function ensureSchema(db) {
  ready ??= init(db).then(() => db.batch(UPGRADES.map((sql) => db.prepare(sql)))).catch((e) => { ready = null; throw e; });
  return ready;
}

async function init(db) {
  try {
    if (await db.prepare(`SELECT 1 FROM meta WHERE key = 'schema'`).first()) return;
  } catch (e) {
    if (!String(e.message).includes('no such table')) throw e;
  }
  const { categories, assets } = seedData();
  const now = Date.now();
  // Un batch D1 est une transaction ; les OR IGNORE rendent deux initialisations simultanées inoffensives.
  await db.batch([
    ...TABLES.map((sql) => db.prepare(sql)),
    db.prepare(`INSERT OR IGNORE INTO categories (id, name, position)
      SELECT value->>'id', value->>'name', value->>'id' FROM json_each(?1)
      WHERE NOT EXISTS (SELECT 1 FROM meta WHERE key = 'schema')`).bind(JSON.stringify(categories)),
    db.prepare(`INSERT OR IGNORE INTO assets (id, name, query_en, category_id, created_at, updated_at)
      SELECT value->>'id', value->>'name', value->>'q', value->>'c', ?2, ?2 FROM json_each(?1)
      WHERE NOT EXISTS (SELECT 1 FROM meta WHERE key = 'schema')`).bind(JSON.stringify(assets), now),
    db.prepare(`INSERT OR IGNORE INTO meta (key, value) VALUES ('version', '1'), ('invite', ''), ('schema', '1')`),
  ]);
}
