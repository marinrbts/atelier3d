# Atelier 3D : répartition des assets à modéliser

Bibliothèque de 272 assets (11 catégories), profils, réservations synchronisées, fiches avec références,
tableau de bord et administration.

## Mise en ligne (environ 10 minutes, offre gratuite)

Il faut un compte [Cloudflare](https://dash.cloudflare.com/sign-up) et [Node.js](https://nodejs.org) 22 ou plus récent.

1. Décompressez le dossier et ouvrez un terminal dedans.
2. `npm install`
3. `npx wrangler login` (une page s'ouvre : autorisez l'accès).
4. `npm run deploy`
   - La base de données `atelier3d-db` est créée automatiquement.
   - Au premier déploiement, Cloudflare peut vous demander de choisir un sous-domaine `workers.dev`.
5. Le terminal affiche votre lien, du type `https://atelier3d.votre-nom.workers.dev`.
6. **Ouvrez-le tout de suite et créez votre profil : le premier profil devient administrateur.**
7. Dans Admin → Import et réglages : définissez si besoin un code d'équipe, puis cliquez sur
   « Compléter les images manquantes ».
8. Envoyez le lien (et le code) à vos collègues.

Les tables et la liste d'assets sont créées au premier chargement du site.

### Sans terminal (non testé)

Déposez le contenu du dossier (sans `node_modules`) dans un dépôt GitHub, puis dans Cloudflare :
Workers & Pages → Create → Import a repository, commande de déploiement `npx wrangler deploy`,
nom du projet `atelier3d`. Si la base n'est pas créée automatiquement, créez une base D1 nommée
`atelier3d-db` et ajoutez son identifiant (`"database_id": "..."`) dans `wrangler.jsonc`.

### Si le déploiement ne crée pas la base

`npx wrangler d1 create atelier3d-db`, copiez le `database_id` affiché dans `wrangler.jsonc`, puis `npm run deploy`.

## Essayer sur votre ordinateur

`npm run dev` puis http://localhost:8787 (base locale, séparée de la base en ligne).
`npm test` lance les tests de bout en bout sur une base temporaire.

## Choix techniques

| Élément | Choix | Raison |
|---|---|---|
| Hébergement et API | Cloudflare Workers | Un seul déploiement, lien public HTTPS, offre gratuite |
| Base de données | Cloudflare D1 (SQLite) | Persistante, écritures sérialisées donc réservations fiables |
| Interface | HTML, CSS et JavaScript sans framework | Aucune compilation, facile à modifier |
| Synchronisation | Interrogation toutes les 4 s (20 s en cas d'inactivité, pause si onglet masqué) | Simple et robuste, quasi temps réel |
| Comptes | Pseudonyme + mot de passe | Aucun e-mail ni service externe nécessaire |

**Réservations** : une requête unique `UPDATE ... WHERE status = 'disponible'`. Si deux personnes
cliquent ensemble, une seule modification réussit ; l'autre reçoit « Trop tard ».

## Fichiers FBX

Dans la fiche d'un asset, la personne inscrite (ou un administrateur) dépose un fichier `.fbx` avec une note.
Le site affiche un aperçu 3D et les infos du modèle ; toute l'équipe connectée peut le télécharger.

- Stockage : Cloudflare KV, inclus dans l'offre gratuite. 25 Mo par fichier, 10 fichiers par asset,
  950 Mo au total, 1 000 écritures par jour. Les fichiers déposés ne sont pas dans la sauvegarde D1.
- Textures : les PNG déposés sous l'aperçu (20 par asset, 25 Mo chacun) sont appliqués au modèle selon leur nom :
  `_BaseColor`, `_Normal` (OpenGL), `_Roughness`, `_Metallic`, `_AO`, `_ORM`, `_Emissive`, `_Opacity`. Sans type reconnu :
  couleur. Avec plusieurs matériaux, mettez le nom du matériau dans le nom du fichier.
- Shader : l'aperçu reproduit `Custom/ToonLit` (`viewer/toon.js`, valeurs par défaut). Seule la couleur de base est
  utilisée ; la lumière est jaune et les ombres plus sombres qu'avec les valeurs par défaut. Contour et ciel : `viewer/effects.js`.
  Le bouton « Shader ToonLit » revient au rendu standard avec toutes les textures.
- Visionneuse : three.js, recompilable avec `npm run viewer`.

## Références visuelles

| Onglet | Sources affichées dans le site | Clé |
|---|---|---|
| Images, Variations | Wikimedia Commons, Openverse | aucune |
| Modèles 3D, Wireframes | Sketchfab (visionneuse 3D intégrée) | aucune |
| Textures | ambientCG, Poly Haven (CC0) | aucune |
| Pinterest | Widget officiel d'épingle ou de tableau à partir d'un lien collé | aucune |

La recherche Pinterest elle-même s'ouvre dans un nouvel onglet : le point d'accès officiel de recherche
(`search/partner/pins`) est destiné aux partenaires approuvés. Le site n'extrait pas les pages Pinterest.

## Limites connues

- Offre gratuite : 100 000 requêtes par jour, soit environ 110 heures cumulées d'onglets actifs.
  D1 a aussi des quotas quotidiens de lignes lues et écrites. Remise à zéro à minuit UTC.
- Sans code d'équipe, toute personne ayant le lien peut consulter le site et créer un profil.
- Pas de récupération de mot de passe par e-mail : un administrateur le réinitialise.
  Conservez bien celui du premier compte.
- Mots de passe hachés avec PBKDF2 (20 000 itérations, à cause de la limite de calcul gratuite) :
  suffisant pour un outil d'équipe, mais ne réutilisez pas un mot de passe sensible.
- Les services de références sont externes et peuvent être lents ou changer. Sketchfab a été annoncé
  en cours de rachat en 2026 : son API est à surveiller.

## Sauvegarde et mises à jour

- Liste et statuts : Admin → Exporter.
- Base complète : `npx wrangler d1 export atelier3d-db --remote --output sauvegarde.sql`
- Mettre à jour le site : `npm run deploy`. Les données sont conservées.
- La liste de `src/seed.js` ne sert qu'à la première création ; ensuite, passez par l'administration.

## Organisation du code

- `src/` : serveur (`assets.js` réservations et références, `auth.js` profils, `admin.js`, `db.js`, `external.js`)
- `public/` : interface (`app.js` pages, `refs.js` références, `admin.js`, `import.js` CSV/Excel)
