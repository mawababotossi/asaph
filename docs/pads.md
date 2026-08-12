# Les pads d'Asaph

## Où trouver des fichiers

Asaph ne fournit aucun pad : ils sont volumineux et leurs licences varient. Voici
les sources vérifiées, du plus au moins commode.

### Pixabay — Arisen_Worship (recommandé)

Onze tonalités, ~11 minutes chacune, MP3, **Pixabay Content License** (usage
libre, aucune attribution requise), **sans inscription ni adresse e-mail**.

| Tonalité | Lien |
|---|---|
| Do (C) | <https://pixabay.com/sound-effects/musical-c-pad-311499/> |
| Réb (Db) | <https://pixabay.com/sound-effects/musical-db-pad-311489/> |
| Ré (D) | <https://pixabay.com/sound-effects/musical-d-pad-311488/> |
| Mib (Eb) | <https://pixabay.com/sound-effects/musical-eb-pad-311487/> |
| Mi (E) | <https://pixabay.com/sound-effects/musical-e-pad-311484/> |
| Fa (F) | <https://pixabay.com/sound-effects/musical-f-pad-311500/> |
| Solb (Gb) | <https://pixabay.com/sound-effects/musical-gb-pad-311486/> |
| Sol (G) | <https://pixabay.com/sound-effects/musical-g-pad-311491/> |
| Lab (Ab) | <https://pixabay.com/sound-effects/musical-ab-pad-311490/> |
| Sib (Bb) | <https://pixabay.com/sound-effects/musical-bb-pad-311485/> |
| Si (B) | <https://pixabay.com/sound-effects/musical-b-pad-311492/> |

**Le La (A) n'existe pas dans cette série.** Ce n'est pas un problème : Asaph le
reconstruit en transposant le Lab d'un demi-ton vers le haut (ou le Sib d'un
demi-ton vers le bas), ce qui est inaudible sur une nappe.

Le téléchargement doit se faire **depuis ton propre navigateur**, à la main.
Pixabay est derrière Cloudflare, et sa détection d'automatisation va plus loin
que le défi Cloudflare : un navigateur piloté par Playwright charge bien la page
et le clic atteint bien le bouton, mais celui-ci reste indéfiniment sur
« Downloading… » sans qu'aucune requête ne parte. Ce n'est ni une bannière de
consentement ni un clic intercepté — c'est un refus délibéré, qu'on ne
contournera pas.

Onze clics, donc. L'import qui suit, lui, est automatisé.

### Autres sources

| Source | Contenu | Accès |
|---|---|---|
| [Churchfront](https://www.churchfrontpads.com/free-ambient-worship-pads) | 12 clés, 10 min, MP3 + WAV | Mur e-mail |
| [Reawaken Hymns](https://www.reawakenhymns.com/worship-pads) | 12 clés, 15 min | Mur e-mail |
| [Worship Tutorials](https://worshiptutorials.com/product/pads-free-sample-pack/) | Ré seulement, ~20 min | Gratuit |
| [Karl Verkade](https://spreadworship.com/blog/how-to-use-pads-in-worship/) | 3 collections | Prix libre |

### Ce qu'il ne faut pas faire

Extraire l'audio de vidéos YouTube — y compris des chaînes qui publient des pads
« gratuits » — est contraire aux conditions d'utilisation de la plateforme, et la
licence du son n'y est jamais établie. Pour un produit destiné à être distribué,
c'est un risque juridique sans contrepartie : Pixabay donne le même type de
matière avec une licence explicite.

## Importer un pack

### En une commande (recommandé)

```bash
./scripts/importer-pads.sh ~/Downloads/asaph-pads "Arisen Worship"
```

Le script crée le pack et envoie tous les fichiers audio du dossier, en déduisant
la tonalité du nom de chaque fichier — les noms de Pixabay
(`musical-db-pad-311489.mp3` → `C#`) comme les noms courants (`pad-C.mp3`,
`05-E-pad.mp3`). Les bémols sont normalisés en dièses, ce que stocke la base.

Un fichier dont la tonalité n'est pas lisible est signalé et sauté plutôt que
classé au hasard : un pad dans la mauvaise tonalité s'entend immédiatement.

### À la main

1. Réglages → **Packs pad** → *Nouveau pack*.
2. Dans la grille des douze notes, cliquer sur une note vide et choisir le
   fichier correspondant.

Dans les deux cas, activer ensuite le pack dans Réglages → **Audio & pad** →
*Source du pad*.

Un fichier suffit pour commencer : les autres tonalités seront transposées.
La limite par fichier est de **60 Mo**.

## Comment le moteur les utilise

Le code est dans [`asaph/web/src/audio/GranularPad.ts`](../asaph/web/src/audio/GranularPad.ts).

Un pad du commerce est une boucle de dix à vingt minutes. Rejoué tel quel, il
donne toujours exactement la même chose — c'est ce qui rend une nappe monocorde,
autant en fichier qu'au synthé. Asaph le relit par **synthèse granulaire**, ce
qui découple la hauteur de la vitesse de lecture. Le matériau s'y prête : un pad
est du son tenu sans transitoire, c'est-à-dire le cas où le granulaire ne laisse
pas d'artefact.

```
GrainPlayer ×N ─► Filter (passe-bas) ─► Gain ─► sortie du pad
```

Trois conséquences, et ce sont elles qui font tout l'intérêt.

**Un fichier couvre les douze tonalités.** La hauteur vient de `detune`, pas du
choix d'un fichier. La transposition passe toujours par le plus court chemin :
de Si vers Do, on monte d'un demi-ton, on ne descend pas de onze.

**Les modulations glissent.** Jusqu'à deux tons d'écart (`MAX_GLIDE_SEMITONES`
dans `padSlice.ts`), un changement de tonalité se joue en modulant sur le fichier
courant plutôt qu'en enchaînant vers un autre — ce que fait un clavier qui monte
d'un ton au dernier refrain. Au-delà, le timbre commencerait à se déformer, et on
reprend le fichier enregistré dans la bonne tonalité, par fondu enchaîné.

Comme `GrainPlayer.detune` est un nombre nu côté Tone.js et non un signal, le
glissando est rampé à la main, en courbe en S pour partir et arriver sans à-coup.

**La boucle ne se répète pas.** Les couches parcourent le même fichier à des
vitesses volontairement sans rapport rationnel simple (1 / 0,783 / 0,617 …), donc
elles ne se resynchronisent jamais ; et chacune entre à un point tiré au hasard,
donc deux lancements du même pad ne sonnent pas pareil.

### Le pad doit sonner à l'instant du clic

Sur un pad du pack Arisen Worship — 21 Mo, onze minutes — le téléchargement
prend **391 ms** et le décodage **5,2 secondes**. Ce n'est donc pas un problème
de chargement : c'est le décodage, et il tombait exactement sur le clic.

Trois mécanismes s'y attaquent, dans cet ordre.

**Démarrer sur ce qui est déjà décodé.** N'importe quel pad du pack sait rendre
n'importe quelle tonalité : `semitoneDistance` passe toujours par le plus court
chemin, donc l'écart ne dépasse jamais six demi-tons — la limite du granulaire.
Le pad démarre donc sur le fichier déjà en mémoire, transposé, puis rejoint
celui de la bonne tonalité par fondu enchaîné dès qu'il est décodé. Personne
n'attend, et le timbre se corrige de lui-même. Mesuré : **158 ms entre le clic
et le premier grain.**

**Payer le premier décodage au démarrage de l'application**, pendant que l'écran
finit de s'afficher. C'est le seul moment de la session où ces cinq secondes ne
tombent pas sur un clic.

**Garder le son décodé.** Payer ce prix au moment où la nappe doit entrer, c'est
le payer précisément quand on ne peut pas se le permettre.

Le son décodé vit donc dans
[`padBuffers.ts`](../asaph/web/src/audio/padBuffers.ts), indépendamment du graphe
audio. Détruire et reconstruire le pad — ce que font un changement de texture, un
changement de pack ou un arrêt — ne coûte plus de décodage.

Le cache se borne en **secondes de son détenues**, pas en nombre de fichiers :
une seconde de stéréo 44,1 kHz décodée pèse 353 ko, donc onze minutes font
environ 230 Mo et garder les douze tonalités d'un pack représenterait plusieurs
gigaoctets. Un pack de nappes courtes en garde mécaniquement davantage, sans
réglage.

Le budget suit la mémoire de la machine — douze minutes en dessous de 8 Go,
vingt au-dessus, trente à partir de 16 —, comme le préchargement des stems. Le
raisonnement musical disait « deux pads : celui qu'on joue et celui d'où l'on
vient » ; le compte disait 640 Mo, à côté des six stems décodés du chant courant.
Douze minutes tiennent **un** pad long ; un fondu enchaîné en fait cohabiter deux
le temps du fondu — l'entrant évince le sortant du cache sans le détruire, donc
la nappe ne se coupe pas — puis la pointe retombe. Ce qu'on y perd : revenir à
une tonalité quittée redemande un décodage.

Le pad du chant suivant est décodé pendant qu'on chante le courant, en même temps
que ses stems sont mis en cache — mais **seulement au-dessus de 8 Go**, parce que
ce second pad s'ajoute à celui qui joue. En dessous, la nappe démarre de toute
façon à l'instant du clic sur un pad déjà décodé, puis rejoint la bonne tonalité :
le préchauffage épargne ce rattrapage, il n'en est pas la condition.

### Le pad continu

Par défaut, la nappe s'efface derrière les stems dès qu'on lance la lecture puis
revient au chant suivant : elle sert de transition. C'est le réglage *Pad
automatique entre les chants*.

*Pad continu* — dans Réglages → **Audio & pad**, ou la bascule `CONT` du panneau
Pad, sous `AUTO` — dit l'inverse : la nappe tient sous les chants pendant tout le
culte, suit la tonalité de chacun, et ne s'arrête qu'au bouton `PAD`. C'est la
façon dont on se sert d'un pad du commerce : il tourne du début à la fin, et ce
sont les chants qui entrent et sortent par-dessus.

Les deux réglages se composent : avec `AUTO` et `CONT`, la nappe démarre d'
elle-même au premier chant et ne s'arrête plus. Son niveau se règle au fader du
panneau Pad — rien ne le baisse automatiquement pendant la lecture, puisque c'est
précisément ce qu'on lui demande de ne plus faire.

### Les textures

Le sélecteur `warm` / `bright` / `strings` du panneau Pad garde son sens en mode
fichier : il n'y désigne plus une forme d'onde mais un empilement de couches.

| Texture | Couches | Coupure | Grain |
|---|---|---|---|
| `warm` | 2 | 1800 Hz | 0,4 s |
| `bright` | 3, dont une à l'octave | 5000 Hz | 0,3 s |
| `strings` | 4, dont une à l'octave | 3200 Hz | 0,5 s |

Le recouvrement vaut toujours la moitié du grain, le réglage le plus lisse.
