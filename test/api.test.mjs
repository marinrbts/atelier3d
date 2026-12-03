// Tests de bout en bout. Utilise une base LOCALE vide et temporaire, jamais la base en ligne.
// Lancer : npm test
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const PORT = 8799, BASE = `http://127.0.0.1:${PORT}`;
const dir = mkdtempSync(join(tmpdir(), 'atelier-'));
let server;
async function start() {
  server = spawn('npx', ['wrangler', 'dev', '--port', String(PORT), '--ip', '127.0.0.1', '--persist-to', dir],
    { stdio: 'ignore', detached: true, shell: process.platform === 'win32' });
  for (let i = 0; i < 80; i++) {
    try { if ((await fetch(BASE + '/api/state')).ok) return; } catch { /* pas encore prêt */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('Le serveur local n’a pas démarré.');
}
async function stop() {
  try { process.kill(-server.pid, 'SIGTERM'); } catch { server.kill(); }
  await new Promise((r) => setTimeout(r, 1500));
}
function client() {
  let cookie = '';
  const call = async (path, method = 'GET', body, headers = {}) => {
    const res = await fetch(BASE + '/api/' + path, { method, headers: { cookie, ...(method !== 'GET' && { 'content-type': 'application/json' }), ...headers },
      body: method === 'GET' ? undefined : JSON.stringify(body || {}) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  call.raw = (path, init = {}) => fetch(BASE + '/api/' + path, { ...init, headers: { cookie, ...init.headers } });
  return call;
}
let n = 0;
const ok = (label) => console.log(`  ✓ ${++n}. ${label}`);

try {
  await start();
  const admin = client(), guest = client();
  let r = await guest('state');
  assert.equal(r.data.assets.length, 272);
  assert.equal(r.data.categories.length, 11);
  ok('base initialisée : 272 assets, 11 catégories');

  assert.equal((await guest('assets/1/action', 'POST', { action: 'reserve' })).status, 401);
  ok('un visiteur sans profil ne peut pas réserver');

  const people = [admin, ...Array.from({ length: 9 }, client)];
  for (const [i, c] of people.entries()) assert.equal((await c('register', 'POST', { pseudo: 'Membre' + i, password: 'secret123' })).status, 200);
  r = await admin('state');
  assert.equal(r.data.me.role, 'admin');
  assert.equal(r.data.users.filter((u) => u.role === 'admin').length, 1);
  assert.equal((await client()('register', 'POST', { pseudo: 'membre0', password: 'secret123' })).status, 409);
  assert.ok(!JSON.stringify(r.data).includes('pass_hash'));
  ok('profils : premier = administrateur, pseudonymes uniques');

  for (const id of [1, 2, 3, 4, 5]) {
    const res = await Promise.all(people.map((c) => c(`assets/${id}/action`, 'POST', { action: 'reserve' })));
    assert.equal(res.filter((x) => x.status === 200).length, 1);
    assert.equal(res.filter((x) => x.status === 409).length, 9);
  }
  r = await admin('state');
  assert.equal(r.data.activity.filter((a) => a.type === 'reserve').length, 5);
  ok('10 réservations simultanées (x5) : une seule gagne à chaque fois');

  const [, bob, eve] = people;
  assert.equal((await bob('assets/10/action', 'POST', { action: 'reserve' })).status, 200);
  for (const action of ['release', 'complete', 'reserve']) assert.equal((await eve('assets/10/action', 'POST', { action })).status, 409);
  assert.equal((await eve('assets/10/image', 'POST', { image: 'https://example.com/a.jpg' })).status, 403);
  assert.equal((await eve('admin/assets/10', 'DELETE')).status, 403);
  assert.equal((await bob('assets/10/action', 'POST', { action: 'complete' })).status, 200);
  assert.equal((await bob('assets/10/action', 'POST', { action: 'release' })).status, 409);
  assert.equal((await bob('assets/10/action', 'POST', { action: 'reopen' })).status, 200);
  assert.equal((await bob('assets/10/action', 'POST', { action: 'release' })).status, 200);
  assert.equal((await bob('assets/10/action', 'POST', { action: 'constructor' })).status, 400);
  ok('cycle réserver / terminer / reprendre / libérer, protégé contre les autres');

  r = await bob('state');
  assert.deepEqual((await bob('state?v=' + encodeURIComponent(r.data.tag))).data, { unchanged: true });
  await eve('assets/11/action', 'POST', { action: 'reserve' });
  r = await bob('state?v=' + encodeURIComponent(r.data.tag));
  assert.equal(r.data.assets.find((a) => a.id === 11).status, 'en_cours');
  ok('synchronisation : un changement est vu par les autres');

  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  assert.equal((await bob('assets/10/refs', 'POST', { kind: 'image', pageUrl: 'https://example.com/x', image: png })).status, 200);
  assert.equal((await bob('assets/10/refs', 'POST', { kind: 'image', pageUrl: 'https://example.com/x', image: png })).status, 409);
  assert.equal((await bob('assets/10/refs', 'POST', { pageUrl: 'javascript:alert(1)' })).status, 400);
  assert.equal((await bob('assets/10/refs', 'POST', { image: 'data:image/svg+xml;base64,PHN2Zz4=' })).status, 400);
  const ref = (await eve('assets/10/refs')).data.refs[0];
  assert.equal((await eve('refs/' + ref.id, 'DELETE')).status, 403);
  assert.equal((await admin('assets/10/image', 'POST', { image: png })).status, 200);
  r = await admin('state');
  const a10 = r.data.assets.find((a) => a.id === 10);
  assert.equal(a10.refCount, 1);
  assert.match(a10.image, /^\/api\/img\/asset\/10/);
  assert.equal((await fetch(BASE + a10.image)).headers.get('content-type'), 'image/png');
  assert.equal((await bob('refs/' + ref.id, 'DELETE')).status, 200);
  ok('références et images : enregistrement, droits, liens dangereux refusés');

  assert.equal((await bob('assets/10/action', 'POST', { action: 'reserve' }, { origin: 'https://pirate.example' })).status, 403);
  assert.equal((await bob('proxy?u=' + encodeURIComponent('https://example.com/'))).status, 403);
  assert.equal((await bob('link-preview?u=' + encodeURIComponent('http://127.0.0.1/'))).status, 400);
  ok('requêtes d’un autre site et relais détourné refusés');

  r = await admin('admin/import', 'POST', { rows: [
    { name: 'Fontaine', category: 'Nouveauté', priority: 2 }, { name: 'fontaine', category: 'nouveauté' },
    { name: 'TABOURET', category: 'Mobilier et ameublement' }, { name: 'Lanterne', category: 'Objets du quotidien' }, { name: '' }] });
  assert.deepEqual(r.data, { added: 2, skipped: 3, categories: 1 });
  r = await admin('admin/import', 'POST', { rows: Array.from({ length: 2000 }, (_, i) => ({ name: 'Lot ' + i, category: 'Lot ' + (i % 60) })) });
  assert.equal(r.data.added, 2000);
  ok('import : 2 000 lignes, catégories créées, doublons ignorés');

  assert.equal((await admin('admin/categories', 'POST', { name: 'Test' })).status, 200);
  assert.equal((await admin('admin/categories/1', 'DELETE')).status, 409);
  assert.equal((await admin('admin/assets', 'POST', { name: 'Neuf', categoryId: 1 })).status, 200);
  r = await admin('state');
  const created = r.data.assets.find((a) => a.name === 'Neuf');
  const bobId = r.data.users.find((u) => u.pseudo === 'Membre1').id;
  const patch = { name: 'Neuf 2', categoryId: 1, status: 'en_cours', ownerId: bobId };
  assert.equal((await admin('admin/assets/' + created.id, 'PATCH', patch)).status, 200);
  assert.equal((await admin('admin/assets/' + created.id, 'PATCH', { ...patch, ownerId: null })).status, 400);
  assert.equal((await admin('admin/assets/' + created.id, 'PATCH', { ...patch, status: 'disponible' })).status, 200);
  assert.equal((await admin('admin/assets/' + created.id, 'DELETE')).status, 200);
  ok('administration : ajouter, modifier, attribuer, libérer, supprimer');

  await bob('assets/20/action', 'POST', { action: 'reserve' });
  assert.equal((await admin('admin/users/' + bobId, 'PATCH', { active: false })).status, 200);
  assert.equal((await bob('assets/21/action', 'POST', { action: 'reserve' })).status, 401);
  r = await admin('state');
  assert.equal(r.data.assets.find((a) => a.id === 20).status, 'disponible');
  assert.equal((await admin('admin/users/' + r.data.me.id, 'DELETE')).status, 400);
  assert.equal((await admin('admin/users/' + bobId, 'DELETE')).status, 200);
  ok('désactivation : déconnexion et libération des assets');

  assert.equal((await admin('admin/settings', 'PATCH', { invite: 'equipe42' })).status, 200);
  r = await guest('state');
  assert.ok(r.data.locked && !r.data.assets);
  assert.equal((await client()('register', 'POST', { pseudo: 'Intrus', password: 'secret123' })).status, 403);
  assert.equal((await client()('register', 'POST', { pseudo: 'Invite', password: 'secret123', invite: 'equipe42' })).status, 200);
  ok('code d’équipe : contenu masqué et inscription contrôlée');

  const hacker = client();
  for (let i = 0; i < 8; i++) await hacker('login', 'POST', { pseudo: 'Membre3', password: 'faux' + i });
  assert.equal((await hacker('login', 'POST', { pseudo: 'Membre3', password: 'secret123' })).status, 429);
  ok('blocage temporaire après 8 mots de passe erronés');

  const [, , carl, dan] = people;
  const send = (c, id, data, name = 'chaise.fbx', headers = {}) => c.raw(`assets/${id}/files?` + new URLSearchParams({ name, note: 'v1',
    stats: JSON.stringify({ triangles: 12, piege: 'x' }) }), { method: 'POST', body: data, headers: { 'content-type': 'application/octet-stream', ...headers } });
  const fbx = Buffer.concat([Buffer.from('Kaydara FBX Binary  \0'), Buffer.alloc(3_000_000, 7)]);
  await carl('assets/30/action', 'POST', { action: 'reserve' });
  assert.equal((await send(dan, 30, fbx)).status, 403);
  assert.equal((await send(carl, 30, Buffer.from('pas un fbx'))).status, 400);
  assert.equal((await send(carl, 30, fbx, 'virus.exe')).status, 400);
  assert.equal((await send(carl, 30, fbx, 'a.fbx', { origin: 'https://pirate.example' })).status, 403);
  assert.equal((await send(carl, 30, Buffer.alloc(26 * 1024 * 1024))).status, 413);
  assert.equal((await send(carl, 30, fbx)).status, 200);
  const [f] = (await dan('assets/30/files')).data.files;
  assert.deepEqual([f.name, f.size, f.note, f.stats], ['chaise.fbx', fbx.length, 'v1', { triangles: 12 }]);
  const dl = await dan.raw('files/' + f.id);
  assert.ok(Buffer.from(await dl.arrayBuffer()).equals(fbx));
  assert.match(dl.headers.get('content-disposition'), /attachment/);
  assert.equal((await client().raw('files/' + f.id)).status, 401);
  assert.equal((await dan('files/' + f.id, 'DELETE')).status, 403);
  assert.equal((await admin('state')).data.assets.find((a) => a.id === 30).fileCount, 1);
  const img = Buffer.from(png.split(',')[1], 'base64');
  assert.equal((await send(dan, 30, img, 'bois_BaseColor.png')).status, 403);
  assert.equal((await send(carl, 30, fbx, 'faux.png')).status, 400);
  assert.equal((await send(carl, 30, img, 'bois_BaseColor.png')).status, 200);
  const a30 = (await admin('state')).data.assets.find((a) => a.id === 30);
  assert.deepEqual([a30.fileCount, a30.textureCount], [1, 1]);
  const tex = (await carl('assets/30/files')).data.files.find((x) => x.name.endsWith('.png'));
  assert.equal(tex.stats, null);
  assert.equal((await carl.raw('files/' + tex.id)).headers.get('content-type'), 'image/png');
  assert.equal((await carl('files/' + tex.id, 'DELETE')).status, 200);
  assert.equal((await carl('files/' + f.id, 'DELETE')).status, 200);
  assert.equal((await dan.raw('files/' + f.id)).status, 404);
  await send(carl, 30, fbx);
  const kept = (await carl('assets/30/files')).data.files[0].id;
  assert.equal((await admin('admin/assets/30', 'DELETE')).status, 200);
  assert.equal((await admin.raw('files/' + kept)).status, 404);
  ok('fichiers FBX : dépôt, téléchargement identique, droits, refus, suppression');

  assert.equal((await client()('assets/31/priority', 'POST', { priority: 2 })).status, 401);
  assert.equal((await dan('assets/31/priority', 'POST', { priority: 3 })).status, 400);
  assert.equal((await dan('assets/31/priority', 'POST', { priority: 2 })).status, 200);
  assert.equal((await admin('state')).data.assets.find((a) => a.id === 31).priority, 2);
  assert.equal((await dan('assets/31/priority', 'POST', { priority: 0 })).status, 200);
  ok('priorité Must / Should / Could : modifiable par un membre, valeurs contrôlées');

  const bulk = (c, body) => c('admin/assets/bulk', 'POST', body);
  assert.equal((await bulk(dan, { ids: [40, 41], action: 'priority', value: 2 })).status, 403);
  assert.equal((await bulk(admin, { ids: [], action: 'priority', value: 2 })).status, 400);
  assert.equal((await bulk(admin, { ids: [40, 41, 42], action: 'priority', value: 9 })).status, 400);
  assert.equal((await bulk(admin, { ids: [40, 41, 42], action: 'priority', value: 2 })).status, 200);
  const prios = (await admin('state')).data.assets.filter((a) => [40, 41, 42, 43].includes(a.id)).map((a) => a.priority);
  assert.deepEqual(prios, [2, 2, 2, 0]);
  assert.equal((await bulk(admin, { ids: [40, 41], action: 'category', value: 99999 })).status, 400);
  const catId = (await admin('state')).data.categories[1].id;
  assert.equal((await bulk(admin, { ids: [40, 41], action: 'category', value: catId })).status, 200);
  assert.equal((await admin('state')).data.assets.find((a) => a.id === 41).categoryId, catId);
  await carl('assets/44/action', 'POST', { action: 'reserve' });
  assert.equal((await bulk(admin, { ids: [44], action: 'release' })).status, 200);
  assert.equal((await admin('state')).data.assets.find((a) => a.id === 44).status, 'disponible');
  await carl('assets/45/action', 'POST', { action: 'reserve' });
  assert.equal((await send(carl, 45, fbx)).status, 200);
  const total = (await admin('state')).data.assets.length;
  assert.equal((await bulk(admin, { ids: [40, 45, 9999], action: 'delete' })).status, 200);
  const left = (await admin('state')).data.assets;
  assert.equal(left.length, total - 2);
  assert.ok(!left.some((a) => a.id === 40 || a.id === 45));
  ok('actions groupées : priorité, catégorie, libération, suppression (fichiers compris), droits et contrôles');

  assert.equal((await send(carl, 46, fbx)).status, 403);
  await carl('assets/46/action', 'POST', { action: 'reserve' });
  assert.equal((await send(carl, 46, fbx)).status, 200);
  const fileId = (await carl('assets/46/files')).data.files[0].id;
  const shot = { image: 'data:image/jpeg;base64,/9j/4AAQ', fileId, textures: 0 };
  assert.equal((await dan('assets/46/thumb', 'POST', shot)).status, 403);
  assert.equal((await carl('assets/46/thumb', 'POST', { ...shot, fileId: 'f_ancien' })).status, 409);
  assert.equal((await carl('assets/46/thumb', 'POST', { ...shot, image: 'https://example.com/a.jpg' })).status, 400);
  assert.equal((await carl('assets/46/thumb', 'POST', shot)).status, 200);
  const thumbOf = async () => (await admin('state')).data.assets.find((a) => a.id === 46).thumb;
  assert.equal((await carl.raw((await thumbOf()).slice(5))).headers.get('content-type'), 'image/jpeg');
  assert.equal((await carl('files/' + fileId, 'DELETE')).status, 200);
  assert.equal(await thumbOf(), null);
  ok('miniature 3D : droits, contrôles, retirée quand les fichiers changent');

  const before = (await admin('state')).data;
  await stop(); await start();
  const after = (await admin('state')).data;
  assert.deepEqual(after.assets, before.assets);
  assert.equal(after.me.pseudo, 'Membre0');
  ok('persistance : données et session conservées après redémarrage');
  console.log(`\n${n} groupes de tests réussis.`);
} finally {
  await stop();
  rmSync(dir, { recursive: true, force: true });
}
