// Liste initiale des assets (utilisée une seule fois, à la création de la base).
// Format : "Nom|termes de recherche en anglais" (l'anglais donne de bien meilleures références).
const RAW = `
# Mobilier et ameublement
Canapé usé|worn old sofa
Fauteuil dépareillé|old mismatched armchair
Chaise en bois|wooden chair
Chaise en plastique|plastic chair
Chaise pliante|folding chair
Chaise de bureau|office chair
Tabouret|stool
Table basse|coffee table
Table de cuisine|kitchen table
Table de camping|folding camping table
Bureau récupéré|old salvaged desk
Table de chevet|nightstand
Étagère en bois|wooden shelf unit
Étagère métallique|metal shelving rack
Bibliothèque|bookcase
Commode|chest of drawers
Armoire|wardrobe furniture
Meuble TV|tv stand furniture
Meuble de rangement|storage cabinet
Porte-manteau|coat rack
Banc en bois|wooden bench
Matelas|mattress
Sommier|bed frame base
Tapis|rug carpet
Paillasson|doormat
Paravent|folding screen room divider
# Objets de récupération et encombrants
Palette en bois|wooden pallet
Palette cassée|broken wooden pallet
Carton de déménagement|moving box cardboard
Carton ouvert|open cardboard box
Carton aplati|flattened cardboard
Caisse en bois|wooden crate
Caisse en plastique|plastic crate
Caisse métallique|metal crate box
Caisse à outils|toolbox
Tonneau métallique|metal barrel drum
Tonneau en bois|wooden barrel
Bidon industriel|industrial drum container
Jerrican|jerrycan
Seau en plastique|plastic bucket
Bassine|plastic wash basin
Pneu|old tire
Jante de voiture|car wheel rim
Planche de bois|wooden plank
Porte récupérée|old salvaged door
Volet ancien|old wooden shutter
Plaque métallique|metal sheet plate
Parpaing|cinder block
Brique|brick
Échelle|ladder
Caddie de supermarché|shopping cart
Chariot de manutention|hand truck dolly
Valise ancienne|vintage suitcase
Sac de voyage|duffel travel bag
Sac-poubelle|garbage bag
Benne à déchets|dumpster skip
Conteneur industriel|shipping container
# Objets du quotidien
Bouteille en plastique|plastic bottle
Bouteille en verre|glass bottle
Canette|soda can
Gobelet en plastique|plastic cup
Assiette|dinner plate
Bol|bowl
Couverts|cutlery
Casserole|saucepan
Poêle|frying pan
Boîte de conserve|tin can food
Paquet de nourriture|food packaging
Sac de courses|shopping bag
Cafetière|coffee maker
Bouilloire|kettle
Micro-ondes|microwave oven
Grille-pain|toaster
Plaque de cuisson|hotplate cooktop
Rouleau d'essuie-tout|paper towel roll
Papier toilette|toilet paper roll
Balai|broom
Pelle et balayette|dustpan and brush
Serpillière|mop
Étendoir à linge|clothes drying rack
Vêtements suspendus|hanging clothes
Chaussures abandonnées|old abandoned shoes
Couverture|blanket
Oreiller|pillow
Sac à dos|backpack
Cendrier|ashtray
Briquet|lighter
# Électronique et loisirs
Télévision cathodique|CRT television
Télévision ancienne|vintage television set
Écran d'ordinateur|computer monitor
Ordinateur portable|laptop computer
Tour d'ordinateur|computer tower case
Enceinte Bluetooth|bluetooth speaker
Grosse enceinte audio|large PA loudspeaker
Radio portable|portable radio
Casque audio|headphones
Console de jeu|video game console
Manette de jeu|game controller gamepad
Téléphone portable|mobile phone
Vieil appareil photo|vintage camera
Ventilateur|electric fan
Réveil numérique|digital alarm clock
Lampe de bureau|desk lamp
Imprimante|computer printer
Multiprise|power strip
Chargeur de téléphone|phone charger
Câbles électroniques|electronic cables
# Éclairage et installations électriques
Projecteur de chantier sur trépied|tripod work light
Projecteur de chantier au sol|floor construction work light
Projecteur industriel suspendu|industrial high bay light
Lampe industrielle|industrial lamp
Lampe de chevet|bedside lamp
Lampe sur pied|floor lamp
Ampoule suspendue|hanging light bulb
Douille avec ampoule nue|bare bulb socket
Guirlande lumineuse|string lights
Guirlande de Noël|christmas lights garland
Néon coloré|neon tube light
Enseigne lumineuse|illuminated sign
Lampe torche|flashlight
Petite lampe LED|small LED lamp
Bande LED|LED strip
Rallonge électrique|extension cord
Enrouleur électrique|cable reel
Multiprise|power strip extension socket
Câble électrique suspendu|hanging electrical cable
Câble électrique au sol|electric cable on floor
Tableau électrique|electrical panel breaker box
Boîtier électrique|electrical junction box
Interrupteur industriel|industrial switch
# Architecture et éléments de parking / sous-sol
Poteau en béton|concrete pillar
Poutre en béton|concrete beam
Mur en parpaings|cinder block wall
Mur en briques|brick wall
Mur en béton brut|raw concrete wall
Porte métallique|metal door
Porte coupe-feu|fire door
Porte de garage|garage door
Rideau métallique|roller shutter
Grille métallique|metal grate fence
Grille d'égout|drain grate manhole
Grille d'aération|ventilation grille
Bouche de ventilation|air vent
Conduit d'aération|ventilation duct
Tuyau d'évacuation|drain pipe
Tuyau industriel|industrial pipe
Gaine électrique|electrical conduit
Trappe technique|access hatch
Soupirail|basement window
Fenêtre industrielle|industrial window
Escalier métallique|metal staircase
Escalier en béton|concrete stairs
Échelle murale|wall mounted ladder
Passerelle métallique|metal catwalk
Rambarde métallique|metal railing
Barrière de parking|parking barrier gate
Ancienne borne de ticket|old parking ticket machine
Panneau de stationnement|parking sign
Panneau de sortie|exit sign
Butée de stationnement|parking wheel stop
Marquage au sol|floor road marking
Armoire électrique|electrical cabinet
Compteur électrique|electricity meter
Extincteur mural|wall fire extinguisher
# Architecture et éléments de ruelle
Poubelle municipale|street trash bin
Conteneur à déchets|waste container
Bac de tri|recycling bin
Grille métallique|iron grille gate
Porte de service|service door alley
Volet métallique|metal shutter
Escalier de secours|fire escape stairs
Échelle murale|exterior wall ladder
Climatiseur mural|wall air conditioner unit
Gouttière|rain gutter
Descente d'eau|downpipe
Boîte aux lettres|mailbox
Câbles suspendus|overhead hanging cables
Enseigne commerciale|shop sign
Panneau publicitaire|advertising billboard
Grille de magasin|shop security grille
Porte cochère|carriage entrance door
Vélo abandonné|abandoned bicycle
Scooter ancien|vintage scooter
Caisse empilée|stacked crates
Palette contre un mur|pallet leaning against wall
# Éléments de décoration et personnalisation
Affiche de film|movie poster on wall
Affiche de concert|concert poster
Affiche de combat|boxing fight poster
Poster déchiré|torn poster
Sticker|stickers
Graffiti|graffiti wall
Tag|graffiti tag
Dessin au marqueur|marker drawing on wall
Calendrier mural|wall calendar
Tableau blanc|whiteboard
Notes accrochées au mur|sticky notes on wall
Photographies imprimées|printed photographs
Drapeau|flag
Tissu utilisé comme rideau|fabric used as curtain
Couverture accrochée au mur|blanket hanging on wall
Panneau en bois peint|painted wooden sign
Panneau d'affichage|bulletin board
Écriteau fait à la main|handmade sign
Horloge murale|wall clock
Miroir récupéré|old mirror
Plante en pot|potted plant
Plante morte|dead potted plant
Guirlande de fanions|bunting flags
Rideau improvisé|makeshift curtain
# Équipements liés aux combats
Tapis de sport|exercise mat
Tapis de gymnastique|gymnastics mat
Matelas de protection|crash mat
Sac de frappe|punching bag
Punching-ball|speed bag punching ball
Gants de boxe|boxing gloves
Bandes de boxe|boxing hand wraps
Sac de sport|sports bag
Protège-tibias|shin guards
Casque de protection|boxing headgear
Serviette|towel
Bouteille d'eau|water bottle
Banc de récupération|locker room bench
Chronomètre|stopwatch
Cloche de table|boxing ring bell
Petite enceinte|small speaker
Tableau des scores|scoreboard
Trousse de premiers secours|first aid kit
Ruban adhésif de délimitation|floor marking tape
# Petits éléments de désordre et de finition
Papier froissé|crumpled paper
Journal|newspaper
Magazine|magazine
Carton déchiré|torn cardboard
Morceau de plastique|plastic debris
Chiffon|rag cloth
Vieux vêtement|old clothes
Chaussette|sock
Câble emmêlé|tangled cable
Vis et boulons|screws and bolts
Morceau de bois|wood scrap
Brique cassée|broken brick
Morceau de béton|concrete chunk
Flaque d'eau|water puddle
Trace de pneu|tire tracks
Trace de chaussure|shoe print
Tache d'humidité|damp stain wall
Poussière|dust surface
Toile d'araignée|cobweb
Débris|rubble debris
Sac-poubelle ouvert|torn open garbage bag
Bouteille écrasée|crushed plastic bottle
Canette écrasée|crushed can
Mégot de cigarette|cigarette butt
Cendre|ash pile
Morceau de papier peint décollé|peeling wallpaper
# Éléments de délimitation et d'aménagement improvisé
Barrière métallique|metal crowd barrier
Barrière de chantier|construction barrier
Clôture grillagée|chain link fence
Grillage métallique|wire mesh
Poteau de délimitation|bollard post
Corde tendue|stretched rope
Chaîne métallique|metal chain
Rubalise|barrier tape
Palette assemblée|pallet furniture assembly
Planche servant de séparation|wooden board partition
Parpaing servant de support|cinder block support
Tonneau servant de siège|barrel seat
Caisse servant de table|crate table
Tapis délimitant une zone|area rug
Rideau séparateur|divider curtain
Estrade en palettes|pallet stage platform
Petite plateforme en bois|small wooden platform
Banc improvisé|makeshift bench
`;

export function seedData() {
  const categories = [];
  const assets = [];
  for (const line of RAW.split('\n')) {
    if (!line.trim()) continue;
    if (line.startsWith('# ')) {
      categories.push({ id: categories.length + 1, name: line.slice(2).trim() });
    } else {
      const [name, query] = line.split('|');
      assets.push({ id: assets.length + 1, c: categories.length, name: name.trim(), q: query.trim() });
    }
  }
  return { categories, assets };
}
