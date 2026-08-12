# Transcription — de l'audio séparé vers des événements jouables

## Pourquoi

Un stem séparé est un compromis. La séparation laisse des bavures — de la voix
dans les cymbales, un kick sans coffre, des aigus qui chuintent — et le résultat
reste de l'audio : impossible d'en changer le tempo sans le dégrader, de boucler
une section indéfiniment, de retirer une cymbale, de transposer.

Transcrire, c'est convertir ce stem en **événements** — des frappes, des notes,
des accords — puis les rejouer avec nos propres sons. On y gagne un son propre,
un mixage réel, et surtout la liberté : des événements se bouclent, s'étirent et
se transposent sans rien perdre.

Ce qu'on ne cherche pas : *inventer* de la musique. Le jeu reste celui de
l'enregistrement d'origine — mêmes frappes, mêmes nuances, même respiration du
tempo. Seul le son change. C'est la différence entre un remplacement de batterie
et une boîte à rythmes, et c'est toute la raison pour laquelle l'assemblée ne
décrochera pas.

Cela couvre par un autre chemin les phases 3 et 4 de `PLAN.md` (accompagnement
IA, suivi du chanteur). MagentaRT reste une piste, mais elle demande un GPU
distant et produit de la musique générée ; la transcription tourne sur la
machine de l'église et produit de la musique fidèle. On commence par celle-ci.

---

## Le principe : la grille est la partition

Asaph possède déjà `BeatGrid` — non pas un BPM, mais la liste complète des temps
et des temps forts (`asaph/web/src/audio/BeatGrid.ts`). C'est la pièce
structurante, et elle change tout : une batterie rejouée n'a pas besoin d'un
séquenceur avec son propre tempo. Chaque frappe porte son instant absolu, issu
de l'analyse du stem, et se programme sur l'horloge du Transport — la même que
celle des stems audio, arrimés par `player.sync()`.

Conséquence : **aucune dérive possible**, même sur un enregistrement dont le
tempo respire, parce qu'il n'existe pas deux horloges à recaler. Le séquenceur
n'a pas de tempo ; il a une liste d'instants.

---

## Invariants

Cinq règles qui ne se négocient pas. Chaque lot doit les vérifier.

**Une transcription absente est un cas normal.** Chant importé avant ce lot,
analyse en échec, moteur non installé : dans tous les cas le stem audio joue
comme avant. Aucune fonction de transcription ne lève — elles retournent `None`
ou un résultat vide, exactement comme `detect_beatgrid`.

**Une seule horloge.** Tout se programme en temps Transport. Rien n'utilise
`Date.now()`, `setTimeout` ni `Tone.Transport.bpm` pour placer un événement.

**L'homothétie de vitesse s'applique partout.** `StemGraph.setPlaybackRate(r)`
accélère les players sans toucher au Transport : un événement du contenu situé
en `t` s'entend donc en `t / r`. `BeatGrid.withRate` fait déjà cette division ;
`Transcription.withRate` doit faire exactement la même, et les échantillons
rejoués doivent aussi voir leur `playbackRate` multiplié par `r` — sinon une
basse échantillonnée reste à sa hauteur pendant que les stems se transposent, et
sonne faux contre eux.

**Un canal, deux sources possibles.** Le kit de batterie n'est pas un nouveau
canal de mixage : c'est une **source alternative du canal `drums`**, branchée sur
le même `PanVol`. Le mixeur, le solo, le mute et les presets d'ambiance
continuent de fonctionner sans une ligne de code en plus, et l'écran de scène ne
gagne pas une commande.

**La confiance s'affiche.** Une transcription douteuse doit se voir avant le
dimanche matin, pas s'entendre pendant. Chaque analyse rend un score, et
l'interface le montre.

---

## Modèle de données

### Table (migration v009)

`beatgrid` est une colonne JSON de `songs` parce qu'elle est petite et lue à
chaque fois. Une transcription de batterie, c'est deux à trois mille frappes :
la mettre sur la ligne du chant ferait payer ce poids à chaque listage de la
bibliothèque. D'où une table à part, chargée explicitement.

```sql
CREATE TABLE transcriptions (
    song_id     TEXT NOT NULL,
    kind        TEXT NOT NULL,          -- 'drums' | 'bass' | 'chords' | 'melody'
    data        TEXT NOT NULL,          -- JSON, format ci-dessous
    confidence  REAL,                   -- 0..1, NULL si non mesurable
    source      TEXT NOT NULL DEFAULT 'auto',   -- 'auto' | 'manual'
    created_at  TEXT NOT NULL,
    PRIMARY KEY (song_id, kind)
);
```

Une clé par `(chant, nature)` : chaque transcription se régénère seule, sans
toucher aux autres. `source = 'manual'` protège une correction humaine d'un
écrasement par une nouvelle détection — même contrat que sur la grille.

*À vérifier à l'écriture :* la suppression d'un chant doit purger cette table.
Voir comment `song_repo.delete` traite déjà les tables satellites.

### Formats

Tableaux de tuples plutôt qu'objets nommés : sur trois mille frappes, les clés
répétées triplent le poids du JSON pour zéro lisibilité utile — le format est
documenté ici, et un seul module le lit.

```jsonc
// drums
{ "pieces": ["kick", "snare", "hihat", "crash", "tom"],
  "hits": [[0.512, 0, 104], [0.981, 2, 61], ...] }   // [instant, index piece, vélocité 1-127]

// bass — [instant, durée, note MIDI, vélocité]
{ "notes": [[1.024, 0.46, 43, 96], ...] }

// chords — [début, fin, fondamentale 0-11, qualité]
{ "qualities": ["maj", "min", "dim", "aug", "sus4", "7", "maj7", "min7"],
  "chords": [[0.0, 3.9, 7, 0], [3.9, 7.8, 2, 1], ...] }

// melody — mêmes notes que la basse, plus la tessiture
{ "notes": [...], "range": { "low": 55, "high": 76, "p5": 57, "p95": 74 } }
```

Les instants sont en secondes depuis le début du chant, dans le temps du
contenu — jamais dans le temps du Transport. La conversion est le travail de
`withRate`, et d'elle seule.

---

## Lot A — Le socle de transcription (batterie, côté serveur) — *fait*

**Objectif.** Un chant séparé produit une transcription de batterie, stockée et
servie. Rien ne change encore à l'écoute.

**Nouveau module `asaph/transcriber.py`**, sur le modèle exact de
`audio_analyzer.py` : imports de `librosa`/`numpy` dans le corps des fonctions,
délégation au moteur via `engine.should_delegate()`, jamais d'exception qui
sorte.

L'algorithme pour `transcribe_drums(drums_wav)` :

1. **Enveloppes d'attaque par bande.** `librosa.onset.onset_strength_multi` sur
   trois bandes — grave (30–120 Hz), médium (120–400 Hz), aigu (6–16 kHz).
2. **Détection des pics** par bande, avec un temps mort d'environ 40 ms pour ne
   pas compter deux fois une même frappe.
3. **Classification.** Pour chaque attaque, l'énergie dans une fenêtre de 30 ms
   qui suit, répartie sur les trois bandes, plus le centroïde spectral et la
   platitude : grave dominante → kick ; médium avec bruit large → caisse claire ;
   aigu bref → charley ; aigu long et dense → cymbale ; grave *sans* attaque
   sèche → tom.

   > ⚠️ **Ce point 3 n'a jamais tenu sur un stem réel, sous aucune de ses cinq
   > formulations successives.** La transcription ne rend aujourd'hui que la
   > grosse caisse, la charleston et la cymbale. Voir « Ce que le réel a corrigé
   > du lot A », puis « La caisse claire n'est pas séparable ».
4. **Vélocité.** Pic de RMS dans la fenêtre, normalisé au 95ᵉ centile du chant
   entier — un morceau doux ne doit pas sortir toutes ses frappes à 40.
5. **Confiance.** Part des frappes tombant à ±30 ms d'une double-croche de la
   grille. C'est un indicateur indirect — il mesure autant la rigueur du batteur
   que la nôtre — mais il sépare bien les enregistrements au clic (score élevé,
   transcription fiable) des captations libres (score bas, à écouter avant de
   s'en servir). À documenter comme tel dans l'interface.

**Aucune quantification.** Les instants détectés sont conservés tels quels. La
grille sert à mesurer la confiance, jamais à déplacer une frappe : le micro-décalage
est précisément ce qui fait qu'on reconnaît le morceau.

**Câblage.**
- `asaph/services/transcription_service.py` — `transcrire_batterie` (ne lève
  jamais, respecte `source = 'manual'`) et `redetect_drums` (passe outre).
- Appel **dans** le job d'import, à la fin de `process_song` et de
  `process_stem_import`, juste avant `compact_stems`.
- Dispatch dans `asaph/core/engine.py::_run_child` (`transcribe_drums`), à côté
  de `detect_beatgrid`. Seules les frappes traversent le protocole : la confiance
  se calcule chez le parent, qui a la grille et n'a besoin que de Python pur.
- `asaph/repositories/transcription_repo.py` — `get`, `kinds_for`, `upsert`,
  `delete`, `delete_for_song`.
- Routes dans `asaph/routes/songs.py`, qui porte déjà le préfixe `/api` :
  `GET .../transcriptions` (inventaire des natures, sans les données),
  `GET .../transcriptions/{kind}` (404 si absente, `Cache-Control: no-cache` —
  contrairement aux stems, une transcription se corrige) et
  `POST .../transcriptions/{kind}/redetect`.

### Ce que l'écriture a tranché

**Pas de `JobKind.transcription`.** Le plan prévoyait un job enchaîné. La file
ne s'y prête pas : `runner._traiter` refuse un job dont `source_path` n'existe
pas sur le disque, `_conclure` **efface** ce fichier à la fin, et
`recover_stale` abandonne tout job sans source. Un job de transcription n'a pas
de fichier reçu — il travaille sur des stems déjà rangées — et le faire pointer
sur `drums.wav` reviendrait à faire supprimer ce stem par la file. La
transcription est donc une étape de l'import, comme la détection des sections ou
de la grille. Le chant passe `ready` quelques secondes plus tard, après un
traitement qui en a duré plusieurs minutes.

**Les WAV, du coup, ne posent plus de question.** L'étape tombe avant
`compact_stems`, donc avant la purge : la source sans perte est là. `stem_source`
reste le chemin d'accès, si bien qu'une redétection des mois plus tard se
rabattra sur l'Opus au lieu de refuser.

**La règle de rejet n'est pas celle qu'on avait écrite.** Le plan comparait les
enveloppes d'attaque entre bandes. Mesuré, cela ne marche pas : les enveloppes
sont normalisées bande par bande — il le faut, sans quoi le grave écraserait
tout — et cette normalisation rend la fuite d'une charleston dans le médium
aussi haute que la caisse claire qu'elle imite. Ce sont les **énergies** qui
tranchent : une attaque n'est retenue dans une bande que si cette bande est
celle qui en porte le plus. L'aigu échappe à la règle (une charleston pèse
toujours moins qu'une grosse caisse) et rend des comptes à lui-même.

> **Corrigé après la première écoute d'un vrai stem — voir « Ce que le réel a
> corrigé » plus bas.** Cette règle-là compare des énergies **brutes**, et cela
> ne tient que sur du synthétique.

**Bandes et vélocité, deux ajustements.** L'aigu est 5–11 kHz et non 6–16 :
monter à 44 100 Hz pour l'atteindre quadruplerait la mémoire du spectrogramme
intermédiaire, qui se compte déjà en centaines de mégaoctets. Et la vélocité se
mesure sur la bande de la pièce, non sur le niveau global — sous une grosse
caisse, une charleston mesurée large ne mesure que la grosse caisse.

**Fait quand.** ✓ Un chant importé possède une transcription de batterie en
base, récupérable par l'API, avec un score de confiance. Sur un motif de
synthèse : F1 de 1,00 pour la grosse caisse et la caisse claire, 0,99 pour la
charleston, placement médian à 4,6 ms. Un fichier illisible, absent ou muet rend
un résultat vide sans lever ; une analyse qui explose n'interrompt pas l'import.

*Taille : moyenne. 38 tests.*

---

## Ce que le réel a corrigé du lot A

La première transcription d'un stem séparé réel — sept minutes et demie de
batterie franche à 123 BPM — a rendu **3 160 grosses caisses et 25 caisses
claires**. Presque quatre grosses caisses par temps : pas une erreur de réglage,
une règle fausse. Trois défauts, mesurés puis corrigés.

**Les énergies brutes ne sont pas comparables entre bandes.** Sur un motif de
synthèse, le grave retombe au silence entre deux coups et les trois bandes ont
des échelles voisines. Sur un stem séparé, le 30–120 Hz porte un plancher
continu — queue de grosse caisse, fuite de basse, résidu de séparation — qui
pèse en permanence trente à cent fois le 120–400 Hz : au moment d'une attaque du
médium, le rapport médian mesuré est de **0,026**. Le médium ne pouvait donc
jamais « porter le plus », et 91 % de ses attaques étaient rejetées. Chaque
bande est maintenant rapportée à ce qu'elle atteint de mieux sur le chant, et
c'est en parts de ces étalons que tout se compare.

**L'aigu ne devait pas seulement être exempté, mais sorti de la comparaison.**
Le lot A le dispensait d'avoir à gagner tout en le laissant dans le `max()` —
sans effet sur des énergies brutes, où il ne gagne jamais ; ruineux en parts
d'étalon, où il gagne presque toujours et évince la caisse claire. Le grave et
le médium s'arbitrent seuls.

**Il manquait une condition de validité.** L'enveloppe d'attaque se calcule sur
des décibels, et dans un passage presque muet les décibels s'agitent énormément
pour rien : le chant d'essai rendait des grosses caisses de vélocité 1 avant même
que la batterie entre. Chaque bande doit désormais atteindre une fraction de son
propre étalon *avant* toute comparaison — dans le bruit, un rapport entre deux
bandes n'est qu'un rapport de bruits.

**Et le fixture était le vrai coupable.** Le motif de test du lot A place une
charleston sur chaque croche, donc sur chaque caisse claire : les deux
populations d'attaques du médium y sont rigoureusement indiscernables. Aucun
réglage du médium n'y était validable, et c'est ce qui a laissé passer la règle
fausse avec un F1 de 1,00. Un second motif joue maintenant la charleston sur les
seuls contretemps.

**Ce qu'on a renoncé à faire.** La platitude spectrale censée séparer la caisse
claire du tom ne fonctionne que sur du bruit blanc : sur un vrai stem, **aucune**
attaque ne dépasse son seuil — elle triait le synthétique du réel, pas les
pièces. Son remplaçant naturel, le contenu aigu, sépare franchement les deux
pièces de synthèse (0,079–0,085 contre 0,017–0,020) mais toute la population
réelle tient sous 0,046 : un seuil calibré sur l'un rend l'autre muet. **Les toms
ne sont donc plus jamais rendus** — ils sortent en caisse claire. Ceux que le lot
A rendait étaient de toute façon des caisses claires mal nommées : 213 sur un
chant qui n'en contient pas un.

| stem réel | grosses caisses par temps | caisses claires | accord grille |
|---|---|---|---|
| A (123 BPM, 849 temps) | 3,71 → **0,96** | 28 → **75** | 58 % → **66 %** |
| B (136 BPM, 771 temps) | 3,51 → **0,33** | 75 → **283** | 58 % → 55 % |
| C (86 BPM, 426 temps) | 5,92 → **0,12** | 96 → 14 | 38 % → **57 %** |

Le motif de synthèse du lot A reste à F1 1,00 sur les trois pièces, placement
médian à 5 ms, et le reste sur toute la plage des seuils essayés — la correction
ne se paye pas sur ce qui marchait.

*4 tests de plus, et un motif de synthèse de plus.*

> ⚠️ **Cette correction-là n'a pas suffi non plus.** Les 75 et 283 « caisses
> claires » du tableau ci-dessus sont, à la mesure, des grosses caisses mal
> nommées. Section suivante.

---

## La cymbale n'est pas séparable non plus — deux corrections avant le constat

Signalé à l'écoute — « la grosse caisse est parfaite, le reste est saccadé » —
et le reste, ici, est le métal : charleston et cymbale sortent du *même*
détecteur et d'un *seul* test binaire, la durée pendant laquelle l'aigu reste
au-dessus du dixième de son sommet.

Deux hypothèses ont été écartées par la mesure avant qu'on trouve la bonne. Le
tri n'est **pas** un tirage au sort : la distribution des soutiens est franchement
bimodale, une masse sous 0,05 s et une autre au-dessus de 0,8 s, et le seuil de
0,35 tombe dans un creux où ne vivent que 1 à 4 % des frappes. Et l'espacement
n'est **pas** en cause : 2 à 7 % des frappes suivent la précédente de moins de
80 ms, contre 30 % sur la basse, et le rapport de vélocité de ces paires serrées
est indistinguable de celui des paires largement espacées — il n'y a pas de
population de doubles déclenchements à retirer.

Le vrai défaut est que la mesure **n'aboutit pas**. Une charleston frappée pendant
qu'une cymbale traîne ne redescend jamais au dixième de son propre sommet : le
plancher est tenu par la cymbale. `_soutien` rendait alors son plafond d'une
seconde — et un plafond est toujours au-dessus du seuil, donc toujours une
cymbale. Mesuré sur trois stems réels, **32 à 56 % des cymbales rendues étaient
des mesures qui n'avaient jamais abouti**, et une frappe survenant dans les 500 ms
d'une cymbale était classée cymbale à **80 %** contre **12 %** pour une frappe
isolée. À l'oreille, cela donne un motif de charlestons qui se change en volée de
cymbales dès qu'une cymbale tombe.

**La première correction** retirait ce qui résonnait déjà — le creux des 50 ms
précédant la frappe — avant de chronométrer. Les énergies s'additionnent, donc ce
qui reste est la contribution propre de la frappe ; c'est le raisonnement de forme
que `_est_une_frappe` applique déjà aux bandes, transposé au temps. La part de
cymbales tombait de 24, 40 et 16 % à 6, 9 et 6 %, et le compte de frappes ne
bougeait pas : seuls les noms changeaient.

Elle a été livrée sans le contrôle qui comptait, et l'écoute suivante l'a
signalé : « le métal arrive moins souvent, mais j'entends parfois comme deux
notes un peu mal placées ».

### Le contrôle qui aurait dû venir en premier

Il tient en une phrase et il ne demande aucune vérité terrain : **aux quarante
instants où la bande aiguë est la plus forte de tout le chant, là où les vraies
cymbales sont forcément, que rend-on ?** Réponse : **0, 1 et 0 cymbales sur 40**.
Rien que des charlestons. Et ce qu'on appelait cymbale ne dépassait ce qui
résonnait déjà que d'un facteur 2 à 4, contre 20 à 1 700 pour les charlestons.

Le mécanisme est net une fois vu : un seuil fixé au dixième du sommet **monte avec
la frappe**. Plus la frappe est forte, plus vite elle atteint son propre dixième —
et un dixième d'une puissance vaut −10 dB, où n'importe quel transitoire de
baguette tombe en trois trames. Mesuré : la traîne rendue valait **17 ms sur les
frappes les plus fortes et 67 à 151 ms sur les plus faibles**. Le critère mesurait
la force, exactement à l'envers de son intention. Ce qui survivait sous le nom de
cymbale n'était donc pas une cymbale mais une petite frappe posée sur un plancher
élevé.

### Quatre reformulations, et une raison physique de s'arrêter

Toutes indépendantes de l'échelle, ce qui était le défaut identifié : le niveau
restant à 90–140 ms rapporté à l'attaque ; le même sur une fenêtre tardive de
200–500 ms ; le dégagement au-dessus de ce qui résonnait déjà ; le corps grave à
l'attaque, une grande cymbale ayant un fondamental que la charleston n'a pas.
Aucune ne sépare, et surtout **le signe s'inverse d'un chant à l'autre** — les
frappes fortes traînent plus que les faibles sur l'un (0,002 → 0,145), moins sur
l'autre (0,028 → 0,020), dans les cinq bandes essayées de 800 Hz à 11 kHz. Un
indicateur dont le signe dépend du chant ne mesure pas la chose.

La raison est physique et elle suffit : **la charleston rejoue toutes les 120 à
220 ms**. Toute fenêtre assez longue pour voir traîner une cymbale contient déjà
une à trois frappes suivantes. On ne mesure pas la traîne d'une cymbale, on mesure
la charleston d'après. Restreindre aux frappes qui ont 150 ms de répit — 78 à 96 %
d'entre elles — ne change rien, parce que 150 ms ne suffisent pas à distinguer les
deux.

**Décision : tout le métal ressort en charleston.** Une cymbale posée au mauvais
endroit s'entend beaucoup, l'échantillon étant long et fort ; une cymbale absente
est une couleur en moins et pas une frappe en trop. `_soutien`, `_SOUTIEN_CYMBALE`,
`_SEUIL_SOUTIEN` et `_FOND_S` disparaissent avec elle. C'est le même constat que
pour la caisse claire, et la même voie pour le lever : des sous-stems par pièce.

### Ce que cet épisode a coûté et appris

Aucun motif de synthèse ne reproduisait le défaut de résonance, et l'avoir cherché
était déjà instructif : une cymbale assez discrète pour laisser les charlestons
détectables ne tient pas leur plancher, une cymbale assez présente les efface. Le
motif passait le test **sans** le correctif, ce qui n'en faisait pas un test.

Deux juges sont restés muets et méritent d'être cités pour qu'on ne les réemploie
pas. L'énergie : on attendrait qu'une cymbale soit plus forte qu'une charleston,
or la classe était 10 dB **plus faible** — parce que dans la bande 5–11 kHz, à
l'instant de l'attaque, une charleston est légitimement plus brillante. Et la
première correction elle-même, qui améliorait un chiffre — la part de cymbales —
sans qu'on ait jamais vérifié que la classe restante désignait quoi que ce soit.

La leçon tient en une règle : **avant de corriger un classement, vérifier qu'il
existe.** Le contrôle « aux plus gros événements, que rend-on ? » ne demandait ni
vérité terrain ni motif de synthèse, et il aurait fait l'économie des deux
corrections.

## La caisse claire n'est pas séparable — et c'est un résultat, pas une étape

La correction précédente équilibrait les comptes. Un chant écouté ensuite a
révélé que l'équilibre était faux : sur un troisième stem, la détection rendait
**59 grosses caisses et 59 caisses claires**, ce qui a l'air sain, alors que les
deux populations sont le même événement trié à pile ou face.

**La preuve, en deux mesures.** Le profil spectral médian des frappes rendues :

| pièce rendue | 30–120 Hz | 120–400 Hz | 5–11 kHz |
|---|---|---|---|
| grosse caisse (59) | 99,4 | 0,71 | 0,036 |
| caisse claire (59) | 76,8 | 1,00 | 0,041 |

Les deux sont dominées par le grave d'un facteur cent, et **44 des 59 « caisses
claires » sont des événements où c'est le grave qui a le plus sauté**. Elles
tombent aussi aux mêmes positions de la mesure, dans les mêmes proportions.

**Cinq formulations, cinq échecs différents.** Énergies brutes comparées entre
bandes ; parts d'un étalon par bande ; regroupement des attaques voisines en un
seul événement arbitré une fois ; éclat du spectre — le haut rapporté au bas —
coupé au meilleur endroit par Otsu ; forme spectrale complète sur douze bandes
partitionnée en deux familles, puis lissée en repliant le chant sur sa mesure.
Toutes atteignent F1 1,00 sur les deux motifs de synthèse. Sur trois stems
réels :

| chant | familles trouvées par le partitionnement | ce qu'il en sort |
|---|---|---|
| acoustique 72 BPM | écart d'éclat 3,1 dB, 41 % | une seule pièce — correct, ce stem n'a pas de caisse claire |
| produit 136 BPM | écart 24,3 dB mais **93 %** d'un côté | rejeté — ses vraies caisses claires sont perdues |
| captation 123 BPM | écart 19,9 dB, 82 % | accepté — **906 caisses claires** pour 196 grosses caisses |

Échouer *autrement* sur chaque chant n'est pas le signe d'un mauvais réglage
mais d'une information absente. Un seuil absolu ne peut pas porter, et on peut
le montrer sans ambiguïté : l'éclat de la caisse claire du chant produit
(−17,8 dB) est **au-dessus** de celui de la grosse caisse du chant acoustique
(−16,5 dB). Un nombre réglé sur l'un se trompe sur l'autre, par construction.

**Le repliement sur la mesure ne rattrape rien**, et l'idée méritait pourtant
d'être essayée : une batterie se répète, la même position revient dans soixante-
dix mesures, et soixante-dix témoins valent mieux qu'un. Mesuré, le contraste
entre positions tombe à 3,2 dB — parce qu'une position contient un **mélange** :
le batteur frappe la grosse caisse sur les temps de caisse claire aussi. Sur le
chant de 123 BPM, le lissage par le motif renomme 104 frappes, dans le mauvais
sens.

À noter tout de même, parce que la distinction vaudra pour les lots suivants :
un motif détecté peut servir à **nommer**, jamais à **placer**. Replier le chant
pour décider quelle pièce est chaque frappe déjà détectée ne déplace rien ;
rejouer le motif sur la grille serait une boîte à rythmes, et perdrait le
micro-décalage qui fait reconnaître un morceau.

**Ce qui a été gardé.** Toute attaque du bas du spectre est nommée grosse
caisse. Une caisse claire posée au mauvais endroit s'entend immédiatement — un
auditeur l'a entendue avant qu'on la mesure ; une caisse claire absente
s'oublie. Le reste ne change pas : la charleston et la cymbale sortent avec
exactement les mêmes comptes qu'avant sur les trois chants (986/313, 198/39,
408/273), ce chemin-là n'a jamais été en cause.

**Ce qui lèverait la limite** n'est pas un sixième critère spectral mais un
modèle qui séparerait le stem de batterie en sous-stems par pièce, comme Demucs
sépare déjà le chant en instruments. On retomberait alors sur un problème résolu :
détecter des attaques dans un signal qui ne contient qu'une pièce. À évaluer
comme le reste sur la licence — c'est pour cette raison que `madmom`, qui sait
faire cette transcription, avait été écarté au lot A.

> **Exception (2026-08, branche `market-ready`).** `crepe_notes`, adopté pour
> la basse (voir plus bas et `asaph/transcriber_bass_crepe.py`), réintroduit
> `madmom` — CC BY-NC-SA compris. Décision consciente et temporaire, pas un
> retour sur celle-ci : elle reste juste pour la batterie, et reste à trancher
> pour la basse avant toute sortie commerciale. Voir
> `capabilities.CREPE_BASS_MODULES`.

**Un dernier réglage, et la façon dont il a été tranché.** Le regroupement des
attaques voisines passe de 40 à 60 ms. L'accord avec la grille aurait dû
arbitrer ; il est plat sur toute la plage (48, 49, 50, 52 % sur un chant ;
59, 58, 58, 59 % sur un autre) et ne dit rien. Ce qui tranche est perceptif :
l'échantillon de grosse caisse dure 400 ms, et le relancer 50 ms après le
précédent s'entend comme un bégaiement — précisément la gêne signalée à la
première écoute. À 40 ms, 9 % des frappes d'un stem réel étaient dans ce cas ;
à 60 ms, aucune, et le risque symétrique est nul aux tempos rencontrés (une
double-croche vaut 110 ms à 136 BPM).

| chant | avant | après |
|---|---|---|
| acoustique 72 BPM | 59 kick, 59 snare, 198 hihat, 39 crash | **101 kick**, 0 snare, 198, 39 |
| produit 136 BPM | 257 kick, 283 snare, 408, 273 | **682 kick**, 0 snare, 408, 273 |
| captation 123 BPM | 819 kick, 75 snare, 986, 313 | **961 kick**, 0 snare, 981, 327 |

Les deux motifs de synthèse ne perdent aucune frappe et gardent leur placement
médian à 5 ms ; ils rendent simplement les caisses claires et les toms sous le
nom de grosse caisse, et les tests l'exigent désormais explicitement.

*17 tests sur la transcription, 583 sur le serveur.*

---

## Lot B — La batterie qui sonne — *écrit, reste à écouter*

**Objectif.** On peut basculer le canal `drums` du stem vers le kit échantillonné,
et ça tient sur scène.

**`asaph/web/src/audio/Transcription.ts`** — module pur, sans Tone, sans React,
sans store, exactement comme `BeatGrid` : instance immuable, `from(data)` qui
rend `null` à la moindre incohérence, `withRate(rate)` qui fabrique une autre
instance, et des accesseurs de lecture. Pur donc testable au millième de seconde,
sans audio.

**`asaph/web/src/audio/kitBuffers.ts`** — cache des échantillons. Volontairement
distinct de `padBuffers.ts` malgré la ressemblance : un pad pèse deux cents
mégaoctets et doit être évincé, un kit en pèse cinq et doit rester **épinglé**
pour toute la session. Deux durées de vie opposées, donc deux modules ; les
fusionner reviendrait à donner au kit une politique d'éviction dont il ne veut
pas.

**`asaph/web/src/audio/KitEngine.ts`** — `Tone.Players` pour les échantillons,
`Tone.Part` pour la programmation. `Part` est le bon primitif : il gère le saut
de tête de lecture et la boucle, ce qu'une liste de `Transport.schedule` ne fait
pas. Trois mille événements y tiennent sans peine.

**`StemGraph`** gagne `setChannelSource(name, 'audio' | 'midi')` : la sortie du
kit se branche sur le `PanVol` de `drums`, et le player du stem se coupe. Le
reste du graphe ne bouge pas, `applyMix` non plus.

**Interface.** Un basculement sur la tranche de mixage (`ChannelStrip.tsx`),
visible seulement quand une transcription existe, avec le score de confiance en
info-bulle. Rien sur l'écran de scène.

**Le kit par défaut.** Un kit CC0 embarqué dans le paquet, quelques mégaoctets,
deux ou trois couches de vélocité par pièce. La licence se vérifie **avant** de
choisir les échantillons, pas après. Les kits supplémentaires suivront le modèle
des packs de pads (`PadPack` / `PadFile`, écrans `PacksTab` / `PackDetail`), mais
ce n'est pas ce lot.

### Ce que l'écriture a tranché

**Trois familles de kits, et la troisième ne voyage pas.** Deux kits sont
*embarqués* — le kit synthétisé et la batterie acoustique de Lars Muldjord —
parce que leur provenance le permet : l'un n'a aucune licence tierce, l'autre
n'en demande qu'une attribution. Ils vivent dans `asaph/web/public/kits` et sont
décrits en dur dans `kits.ts`. Un kit *prélevé sur un enregistrement du commerce*
n'est pas dans ce cas : il est fait des sons de cet enregistrement, et le mettre
dans le dépôt en ferait une redistribution. Ces kits-là s'installent dans
`data_dir/kits/<identifiant>/` — un `kit.json` et ses échantillons — sont servis
par `GET /api/kits` et fusionnés au catalogue au démarrage
(`enregistrerKitsLocaux`). Le script d'installation refuse d'écrire sous le
dépôt.

Le serveur valide la forme du manifeste et l'existence des fichiers ; le client
valide ce que le serveur ne peut pas connaître, à savoir les contraintes du
**moteur audio** — seuils croissants partant de 1, une octave entre deux couches.
Un kit qui les enfreint ne planterait pas, il jouerait la mauvaise nuance une
fois sur dix, ce qui est le genre de défaut qu'on met un mois à identifier. Il
est donc écarté, avec son motif dans le journal.

**Le kit est fabriqué, pas collecté.** Le plan demandait un kit CC0 dont la
licence serait vérifiée avant de choisir les échantillons. `scripts/generer_kit.py`
les **synthétise** — bruit filtré et sinusoïdes, dix fichiers, 570 ko — ce qui
règle la question à la racine plutôt que de la traiter : il n'y a pas de
provenance à vérifier, rien à créditer, et aucune condition qui puisse changer
d'avis six mois après une mise en vente. Le script est déterministe, donc le
relancer ne salit pas le dépôt. Le son est celui d'une batterie synthétique, et
c'est le prix assumé : ce qu'Asaph rejoue fidèlement est le *jeu* du batteur,
pas son timbre. Substituer un kit enregistré ne touche qu'un fichier,
`asaph/web/src/audio/kits.ts`.

**Un sampler par pièce, et non un lecteur.** `Tone.Player` est monophonique :
une cymbale relancée couperait la précédente, et la charleston jouée pendant
qu'elle résonne la couperait aussi. `Tone.Sampler` crée une voix par frappe.
Un sampler *par pièce* et non un seul pour tout le kit, parce qu'un sampler
transpose l'échantillon voisin quand la note demandée manque — ce voisin doit
être une autre nuance de la même pièce, jamais une autre pièce.

**Les nuances sont des notes MIDI.** Deux couches par pièce, à une octave
d'écart. L'octave n'est pas décorative : l'homothétie de vitesse fait dériver la
note demandée de ±4,5 demi-tons au maximum (0,7 à 1,3), et c'est ainsi qu'une
frappe forte ne peut jamais déclencher l'échantillon doux transposé.

**Le kit reste monté quand le stem joue.** Le démonter à chaque retour
économiserait une douzaine de voix silencieuses par seconde — rien — et
coûterait un remontage à chaque aller-retour, précisément au moment où l'on
compare les deux sons à l'oreille.

**Le preset d'ambiance aurait ressuscité le stem coupé.** `rampStemPlayer`
visait le *player* du stem. Avec le kit en marche, ce player est déjà au
silence : le mode prière n'aurait rien baissé, et sa rampe de retour l'aurait
remonté — on aurait entendu la batterie deux fois. La méthode s'appelle
maintenant `rampChannelSource` et vise la source active, avec mémoire du niveau
pour qu'une bascule au milieu d'un preset le reprenne au lieu de rouvrir à plein.

**L'inventaire du lot A porte maintenant la confiance.** Il ne rendait que des
noms de natures ; l'info-bulle du mixeur aurait dû charger trois mille frappes
pour afficher un pourcentage, ce qui annulait la raison d'être de la table à
part. `GET .../transcriptions` rend désormais `[{kind, confidence, source}]`.

**Fait quand.** *Pas encore.* Le code est écrit et couvert — 83 tests, dont la
bascule, l'homothétie, les presets d'ambiance et la libération — mais le critère
de ce lot est une **écoute** sur cinq chants de référence, et elle reste à
faire. Ce qui est vérifié tient au comportement des objets : un canal et deux
sources, aucun `PanVol` supplémentaire, fondu croisé de 25 ms de part et
d'autre, reprogrammation des frappes à chaque changement de vitesse, kit libéré
avec le chant et échantillons conservés.

### Limites connues

**Sur une machine modeste, la bascule est refusée quand la batterie est
coupée.** Un stem coupé n'y est pas décodé, donc son canal n'existe pas, donc il
n'y a rien où brancher le kit. C'est doublement dommage : ce cas est justement
celui où l'on gagnerait le plus à jouer le kit *sans* décoder les deux cents
mégaoctets du stem. Réparable, hors de ce lot.

**Les échantillons ne sont pas précachés.** Le service worker les classe en
« réseau », comme les stems : ils viennent du serveur local à la demande. Les
mettre en cache d'abord serait faux, puisque leurs URL ne portent pas
d'empreinte — un kit corrigé ne serait jamais servi.

*Taille : grande. C'est le lot qui prouve toute l'idée — et la preuve est une
écoute, pas une suite de tests.*

---

## Lot C — La basse — *écrit, reste à écouter*

**Objectif.** Même bascule sur le canal `bass`.

`transcribe_bass(bass_wav)` : `librosa.pyin` entre 30 et 400 Hz donne la
fréquence fondamentale et un drapeau de voisement par trame. Le passage en notes
demande trois précautions — filtre médian sur la fondamentale pour absorber le
vibrato, découpe sur les attaques détectées séparément (sans quoi deux notes
répétées à la même hauteur n'en font qu'une), et rejet des notes de moins de
60 ms, qui sont presque toujours des artefacts de séparation.

### Ce que la mesure a tranché

Le plan tenait, à trois corrections près — toutes trouvées en mesurant, deux
d'entre elles contre l'intuition.

**`pyin` est bon marché et sa hauteur est solide.** 0,27 fois le temps réel sur
sept stems séparés, voisement de 76 à 89 %, et un écart-type de hauteur de 0,06 à
0,45 demi-ton à l'intérieur d'un segment voisé — cinq trames de filtre médian
suffisent largement. Les paliers de hauteur découpent presque à eux seuls : 382
paliers voisés pour 388 notes finales sur un chant. La détection d'attaques ne
sert donc qu'à ce que la hauteur ne peut pas voir, les notes répétées sur le même
degré, ce qui justifie de la régler sévèrement.

**La hauteur dit quelle note, l'attaque dit quand — et il ne faut pas les
mélanger.** `pyin` ne fixe une hauteur qu'une fois la corde installée : sur un
motif dont on connaît les instants, seize millisecondes de retard en médiane et
jusqu'à quarante. Chaque frontière de palier est donc recalée sur l'attaque
voisine quand il y en a une, ce qui ramène le placement à **+11 ms**, entre +7 et
+17. Sans ce recalage, toute la basse jouerait derrière le stem — exactement le
défaut qu'une transcription existe pour éviter, et il ne se serait vu qu'à
l'écoute.

**Une fenêtre d'analyse est centrée, donc elle voit l'avenir.** L'enveloppe
d'attaque calculée sur 2 048 échantillons dure 93 ms : elle monte quarante-six
millisecondes avant l'attaque. Mesuré, cela plaçait les attaques trente
millisecondes en avance et en dédoublait la moitié — un pic à l'entrée de la note
dans la fenêtre, un autre quand elle l'emplit. À 1 024, 32 attaques pour 32 notes.
`pyin` garde ses 2 048, dont il a besoin pour voir deux périodes à 30 Hz : les
deux analyses n'ont pas la même contrainte et n'ont aucune raison de partager
leur fenêtre.

**L'accord avec la grille ne peut pas arbitrer le seuil de découpe.** C'est le
juge qu'on emploierait d'office, et il est biaisé : il monte quand on découpe
moins — 54 % → 71 % sur un chant en supprimant toute découpe — parce que moins de
notes, c'est plus de notes commençant sur un changement de hauteur, et un
changement de hauteur tombe sur un temps. La mesure récompense la sous-détection.
Le seuil se règle donc sur le risque asymétrique, comme le regroupement des
frappes au lot A : une note coupée en deux s'entend comme un bégaiement, une
répétition manquée s'entend comme une note tenue.

C'est la même famille d'erreur que la platitude spectrale du lot A, qui triait le
synthétique du réel plutôt que les pièces. Un indicateur qui varie n'est pas pour
autant un indicateur qui mesure ce qu'on croit.

**Et le motif de synthèse portait le défaut de `_tom`.** Une note coupée net est
une discontinuité, donc un clic large bande, donc une attaque — que le recalage
envoyait consciencieusement chercher quarante millisecondes avant chaque début de
note. Vingt millisecondes d'extinction règlent la question. Un test qui invente
un artefact que le réel n'a pas mesure l'artefact.

### Une note doit pratiquement finir avant la suivante

Ce que huit stems transcrits ont montré, et qu'aucun des réglages précédents
n'attrapait : **30 % des notes commençaient à moins de 120 ms de la précédente**,
et le mode de la distribution des écarts se trouvait juste au-dessus du plancher
de durée. Une distribution qui s'entasse contre sa borne est une découpe qui
déborde, pas une basse virtuose.

Le chiffre qui tranche n'est ni le nombre ni l'écart, c'est la **vélocité**. Sur
les 2 492 paires serrées de même degré de la bibliothèque, l'écart de vélocité
médian entre les deux notes vaut **0 sur 127**, pour des durées de 93 puis
139 ms. Un vrai repiquage creuse le niveau puis le relance ; ici le niveau ne
bouge pas. Ce ne sont pas deux notes, c'est une note tenue coupée en deux — donc
un bégaiement, exactement l'erreur que le seuil d'attaque avait été réglé sévère
pour éviter, et qui passait quand même par une autre porte.

**La règle.** Deux frontières à moins de 130 ms n'en font qu'une, et celle qui
reste est celle où le niveau **monte le plus**.

Ni la première ni la seconde ne conviennent, et il a fallu une écoute pour le
voir. Garder la première laissait une quarantaine de moignons par chant — sept
trames à vélocité 14 posées au pied d'une vraie attaque, qui gagnaient
l'arbitrage en étant simplement arrivés avant. Garder la seconde ferait jouer la
basse cent millisecondes derrière le stem quand une note tenue est coupée par une
fausse attaque. Les deux cas ont exactement la même forme — un bas niveau qui
monte — et aucune règle de position ne les sépare : ce qui les sépare est **où se
trouve la vraie attaque**, et elle se mesure. La frontière retenue reste donc
toujours un instant que la détection a jugé être une attaque, jamais un instant
inventé.

**130 ms parce que la mesure y montre un genou.** Balayé de 0 à 250 ms sur quatre
chants, le nombre de notes trop rapprochées s'effondre jusqu'à 130 (324 → 18,
445 → 40, 76 → 26, 613 → 73) puis ne bouge plus, tandis que le nombre de notes
retirées continue de monter. Au-delà, la règle a fini de corriger le défaut et
commence à manger de la musique.

**Le tempo n'entre pas dans ce seuil**, et l'y faire entrer a été essayé puis
retiré — voir plus bas, *Le plancher au tempo, écrit puis retiré*. Faire dépendre
la découpe de la grille rend `grid_confidence` moins indépendant, et c'est le seul
juge dont dispose une transcription.

**L'espacement seul ne suffit pas, et le motif de synthèse l'a dit tout de
suite** : appliqué seul, il faisait partir treize notes sur trente-deux jusqu'à
38 ms trop tôt, en absorbant la frontière du blanc qui sépare deux notes. *Finir*
est une affaire de niveau, pas de durée — un bassiste qui pique deux notes à 90 ms
d'intervalle joue bien deux notes, simplement le son est retombé entre elles. Une
frontière rapprochée n'est donc absorbée que si la note d'avant **sonne encore**,
mesuré sur le creux des 35 dernières millisecondes rapporté au sommet de la note.

Le drapeau de voisement de `pyin` ne pouvait pas rendre ce service : sa fenêtre
dure 93 ms et il ne voit que quatorze des vingt et un blancs du motif. L'enveloppe
les voit tous. **0,70 est le plus petit seuil qui rende le motif exact** — aucune
note perdue, aucune inventée — et il tombe entre les deux populations : le creux
d'un vrai blanc ne dépasse jamais 0,69 du sommet, celui d'une fausse frontière de
stem réel vaut 0,86 à 0,92 en médiane.

**Sur les huit chants de la bibliothèque, redétectés :** 8 810 → 6 629 notes,
soit **−25 %**, et la population de notes collées de 2 659 à 146, soit **−95 %**.
Le tableau ci-dessous donne l'étape intermédiaire, avant l'arbitrage par la
montée décrit plus bas.

| chant | BPM | notes | serrées |
|---|---|---|---|
| `cb0f81bf4075` | 71,8 | 889 → 664 | 324 → 36 |
| `ab9ca2399c71` | 136 | 1 147 → 821 | 445 → 9 |
| `cbd1d0a3c1f0` | 87,6 | 635 → 605 | 77 → 29 |
| `cf9bb5536535` | 123 | 2 051 → 1 652 | 618 → 81 |
| `b094d4531600` | 117,5 | 1 159 → 943 | 345 → 38 |
| `231d9bc5b618` | 136 | 1 665 → 1 420 | 520 → 19 |
| `07bc8337d364` | 117,5 | 426 → 399 | 53 → 29 |
| `e96f8384e774` | 71,8 | 838 → 664 | 277 → 36 |

**Et aucune note survivante n'a bougé.** Sur les 5 548 notes retrouvées à ±30 ms
de leur ancienne position, le décalage médian vaut **+0,0 ms, quartiles +0,0 et
+0,0** : la règle retire des frontières, elle n'en déplace pas. C'est la
conséquence directe du choix de garder la première des deux — et c'est ce qu'il
fallait vérifier, puisqu'une transcription qui gagnerait en propreté en jouant à
côté du stem n'aurait rien gagné.

267 de ces notes, soit 4,8 %, ressortent sur un **autre degré**. C'est attendu et
c'est un mieux : la hauteur est la médiane du palier, et le palier fusionné est
plus long, donc moins dominé par l'attaque bruitée où `pyin` hésite d'un
demi-ton.

L'arbitrage par la montée, ajouté après une seconde écoute, retire encore la
moitié du résidu : Holy Forever passe de 664 à 619 notes et de 42 à 24 paires
serrées, Way Maker de 821 à 769 et de 9 à 2.

**Ce que la règle coûte, dit franchement.** C'est un plafond de débit : sept notes
par seconde, donc une vraie course de double-croches à 136 BPM ressortira liée.
C'est le prix assumé pour ne pas bégayer sur les notes tenues, qui sont la moitié
de ce que joue une basse. Et il reste des bégaiements — quelques dizaines par
chant — là où `pyin` perd le voisement au milieu d'une note tenue.

**Un plancher très long a été envisagé et écarté par la mesure.** L'idée se tient
à l'oreille : une note de basse sonne longtemps, donc deux notes ne devraient pas
se suivre à moins de 700 ms. Sur la bibliothèque, **93 % des notes suivent la
précédente de moins de 700 ms**, et 95 % de moins d'une seconde. À 71,8 BPM une
noire vaut 836 ms : un tel plancher interdirait toute croche. Ce ne serait pas un
nettoyage mais la suppression de la ligne de basse.

Ce que cette intuition désignait était ailleurs, et la section suivante le dit.

### Le plancher au tempo, écrit puis retiré

Trois écoutes de suite ont signalé la même chose — « des notes serrées », « pas
encore bon », « des notes saccadées » — et toujours sur le même chant, Holy
Forever. Le raisonnement qui a suivi était juste dans sa forme et faux dans ses
nombres, et vaut d'être gardé pour ne pas être refait.

L'argument : une double-croche vaut 110 ms à 136 BPM et **209 ms à 71,8**, donc un
plancher fixé à 130 ms protège tout sur un chant rapide et plus rien sur un chant
lent. Mesuré, 26 % des notes de Holy Forever suivaient la précédente en moins de
209 ms, contre 0 % sur Way Maker. Le seuil devenait le plus grand des deux, le
balayage montrait un genou exactement sur la double-croche, et le code était
écrit, testé, documenté.

**Ce qui l'a démoli est une vérification de plomberie.** La redétection ne
changeait pas une seule note. En cherchant pourquoi : la grille de Holy Forever
bat à **418 ms, soit 143,5 BPM** — le double du BPM affiché. Sa double-croche vaut
donc 104 ms et non 209, et sur les trois chants de la bibliothèque qui ont une
grille elle vaut 104 à 116 ms, toujours sous le plancher de 130. La règle était
**inerte partout**, pour le prix d'un juge circulaire. Retirée.

Deux leçons. Un chiffre affiché n'est pas une mesure : le BPM stocké et la grille
stockée du même chant différaient d'un facteur deux, et tout le raisonnement
reposait sur celui des deux qu'on n'avait pas vérifié. Et une redétection qui ne
change rien est une information, pas un échec de manipulation — c'est elle qui a
mis le doigt dessus.

### Où était vraiment le défaut : la basse ne tombe sur aucune subdivision

Le bon indicateur est l'accord avec la grille, **corrigé du hasard** et mesuré
entre les temps réels. Les deux précautions comptent : à ±30 ms de tolérance sur
un pas de 104 ms, on « aligne » 58 % des notes en tirant au sort ; et une grille
uniforme reconstruite depuis le premier temps se déphase complètement sur un
enregistrement dont le tempo respire.

| chant | instrument | temps | croche | double |
|---|---|---|---|---|
| Holy Forever | basse | **+2** | **+0** | **+1** |
| Holy Forever | batterie | +13 | +7 | −18 |
| Way Maker | basse | +17 | +15 | +8 |
| Way Maker | batterie | +14 | +13 | −7 |
| Grand Dieu | basse | +9 | +15 | +1 |

*(excès sur le hasard, en points)*

**Sur Holy Forever, la basse ne tombe sur aucune subdivision au-delà du hasard**,
alors que la batterie du même chant tombe à +13 sur le temps. La grille est donc
bonne ; c'est la basse qui ne la suit pas. Aucun réglage de découpe ne pouvait
corriger cela, ce qui explique que trois essais successifs aient échoué.

Le stem lui-même donne la raison, comparé à celui d'un chant qui s'aligne :

| | Holy Forever | Way Maker |
|---|---|---|
| niveau du stem | **−27,3 dBFS** | −16,7 dBFS |
| centre de gravité spectral | 237 Hz | 174 Hz |
| confiance médiane de `pyin` | **0,13** | 0,32 |
| flottement de hauteur sur 1 s | **0,61 demi-ton** | 0,11 |

Dix décibels plus faible, plus clair — donc moins de fondamentale et plus de
fuite —, et une hauteur qui flotte cinq fois plus. Le chant est un instrumental
acoustique : ce que la séparation a rangé dans le canal `bass` n'est pas une
basse mais un résidu grave instable, dont `pyin` fabrique des paliers qui ne
tombent nulle part. La transcription ne restitue pas mal un jeu ; **il n'y a pas
de jeu à restituer**.

### Le juge affiche le niveau du hasard

`grid_confidence` compare les instants aux **double-croches** avec ±30 ms de
tolérance. Sur une grille qui bat à 418 ms, cela place un point tous les 104 ms :
on en attrape **57 % en tirant au sort**. Le score rendu pour la basse de Holy
Forever vaut **0,578**, soit exactement le hasard, pour une transcription dont on
vient de montrer qu'elle n'est alignée sur rien. Le même score vaut 0,579 sur Way
Maker, dont la basse est correctement placée : **le nombre affiché ne distingue
pas les deux cas.**

Deux corrections évidentes, et il faut les deux. Retirer le hasard —
`(observé − hasard) / (1 − hasard)` — donne 0,01 pour Holy Forever contre 0,08
pour Way Maker. Et juger à la **croche** plutôt qu'à la double-croche, où le
hasard tombe à 29 % : les trois chants à grille se séparent alors franchement,
0,00 pour Holy Forever contre 0,18 et 0,20 pour les deux autres.

Une anomalie reste à expliquer avant de toucher à cette formule : la batterie de
Holy Forever score **en dessous** du hasard à la double-croche (40 % contre 57),
ce qui ne peut vouloir dire qu'une chose — un décalage de phase constant entre la
grille stockée et les frappes. Corriger le juge sans avoir compris cela le rendrait
faux dans l'autre sens. La formule est donc **inchangée pour l'instant**.

### L'enveloppe de rejeu : une note qui arrive au lieu de commencer

Demandé à l'écoute, après le diagnostic ci-dessus : *« des notes un peu
étouffées, surtout le début de la note ne devrait pas être perceptible »*. C'est
un réglage de **rejeu**, pas de transcription, et il vit donc entièrement dans
`BassEngine`.

Ce qui rend le début d'une note repérable est le transitoire du pincement. Une
montée de **45 ms en rampe droite** le remplace : la note arrive au lieu de
commencer. La rampe est droite et non exponentielle parce que le défaut de Tone
part vite puis ralentit, ce qui laisse justement entendre un départ. Un
passe-bas à **800 Hz, 12 dB par octave**, donne l'autre moitié de « étouffé » —
celle du timbre : une basse tient sa hauteur entre 40 et 100 Hz, et ce qui est
au-dessus de 800 Hz est bruit de doigt et contact de corde. Et l'extinction
passe de 100 à **250 ms**, parce que les notes transcrites sont jointives — le
silence médian entre deux notes vaut zéro — si bien que chacune était relâchée
au moment exact où la suivante partait, avec une arête entre les deux.

**Le piège de ce réglage, et sa correction.** Une montée de 45 ms place
l'instant *perçu* 22 ms après le départ de l'échantillon. Sans rien faire, toute
la basse jouerait ce retard-là — précisément le défaut que le recalage sur les
attaques corrige, côté transcription, à seize millisecondes près. Il serait
absurde de le réintroduire pour un réglage de timbre. Le départ est donc avancé
de la moitié de la montée, et la durée allongée d'autant sans quoi la note
raccourcirait. Ce n'est pas une quantification : aucune note ne se déplace vers
un temps de la grille, on aligne l'instant perçu sur l'instant détecté — ce que
le départ de l'échantillon faisait tant que l'attaque était instantanée.

Effet de bord assumé et utile : une attaque franche souligne chaque écart de
placement, une attaque voilée les rend inaudibles. Cela **ne rend pas juste** la
transcription du chant décrit plus haut, et il faut le dire dans cet ordre —
le défaut reste, il s'entend seulement moins.

Ce que le double de Tone peut prouver : que l'enveloppe est demandée, et qu'elle
n'est pas restée au défaut. Que la note ne s'entende plus partir ne se juge qu'à
l'oreille — **et l'écoute a validé** : « c'est beaucoup mieux ». Les quatre
valeurs (`ATTAQUE`, `RELACHE`, `COUPURE_HZ`, `AVANCE`) sont donc calibrées, pas
seulement plausibles, et ne se retouchent qu'après une nouvelle écoute.

`BassEngine.ts` : un `Tone.Sampler` sur quelques notes échantillonnées.

**Le point délicat.** Le `playbackRate` des stems audio transpose leur hauteur ;
un sampler, non. Le sampler doit donc voir son propre `playbackRate` multiplié
par le même facteur, sous peine de sonner faux dès qu'on touche à la vitesse.
C'est l'invariant d'homothétie, dans sa version qui s'entend.

**Ce que ce lot ne donne pas.** La transposition. Monter la basse d'un ton
pendant que le piano et les guitares restent dans le ton d'origine produit une
fausse note, pas une transposition. Transposer suppose que *tous* les canaux
harmoniques soient en événements, ou muets. C'est un objectif ultérieur, et il
mérite d'être annoncé comme tel plutôt que promis ici.

**Fait quand.** Sur les mêmes cinq chants, la basse transcrite suit le stem à
l'oreille sur les notes tenues comme sur les croches. Reste juste à toute
vitesse. Le taux de notes retenues est journalisé — c'est le premier signal
qu'une transcription a déraillé.

**Où c'en est.** Tout est écrit, des deux côtés. Serveur : `transcribe_bass`,
l'appel dans les deux chemins d'import avant `compact_stems`, le dispatch au
moteur, `transcrire_basse`, et une redétection qui choisit sa nature. Client :
`BassLine`, `BassEngine`, l'instrument, et la commande **BSS** sur la tranche
`bass`.

**`StemGraph` n'a pas bougé d'une ligne**, et c'est le résultat le plus
intéressant de ce lot. `attachAlternate`, `setChannelSource` et
`rampChannelSource` prenaient déjà un nom de canal : le second instrument
transcrit était le moment de vérité de ce choix, et il est passé sans rien
coûter. Aucun `PanVol` supplémentaire, aucune commande sur l'écran de scène,
aucune retouche du solo, de la coupure ni des presets d'ambiance. Un test le
vérifie explicitement — batterie et basse rejouées simultanément, toujours six
tranches.

**Ce qui n'a pas été factorisé, et pourquoi.** `enableBass` est une copie
assumée d'`enableDrumKit`. Les fondre demanderait de paramétrer le type du
moteur, celui de la transcription et le champ où la ranger : trois généricités
pour économiser une douzaine de lignes, et un endroit de plus où se tromper de
canal. De même, `BassLine` est une classe à part de `Transcription` — une frappe
est un instant, une note est un intervalle, et un objet qui porterait les deux
obligerait chaque lecteur à se demander lequel il tient.

**L'instrument.** *Finger Bass YR*, une Yamaha RBX jouée aux doigts,
échantillonnée par Andrea Biasior, via FreePats sous **CC0 1.0** — domaine
public, pas même l'attribution obligatoire. Douze prises, une par demi-ton du
mi 1 au ré# 2, 533 Kio en Opus. `Tone.Sampler` transpose au-delà, ce qui couvre
sans peine l'étendue MIDI 23 à 57 mesurée sur les sept stems.

**La bibliothèque est transcrite.** Les sept chants sont passés par
`POST /songs/{id}/transcriptions/bass/redetect`, 82 à 135 s chacun — 0,25 fois
le temps réel, conforme au 0,27 mesuré au prototype.

| chant | notes | accord grille | MIDI (degrés) | durée médiane |
|---|---|---|---|---|
| `cb0f81bf4075` | 889 | 57 % | 23–40 (17) | 139 ms |
| `ab9ca2399c71` | 1147 | 58 % | 23–43 (12) | 139 ms |
| `cbd1d0a3c1f0` | 635 | 61 % | 23–57 (32) | 209 ms |
| `cf9bb5536535` | 2051 | — | 23–51 (25) | 162 ms |
| `b094d4531600` | 1159 | — | 23–49 (24) | 162 ms |
| `231d9bc5b618` | 1665 | — | 23–56 (29) | 151 ms |
| `07bc8337d364` | 426 | — | 24–42 (11) | 592 ms |

**Deux chiffres de prototype étaient faux, et il vaut la peine de dire
lesquels.** J'avais annoncé un accord de 19 à 74 % selon les chants. Ces scores
étaient calculés contre une grille rythmique que je recomputais faute d'en
trouver une en base, et qui était fausse d'un facteur deux sur au moins un chant
— 191 temps pour 353 s. Mesurés contre les grilles réelles, les trois chants qui
en ont une se tiennent entre 57 et 61 %. Les quatre autres n'ont aucune grille
stockée : la confiance vaut `None`, ce qui veut dire *on ne sait pas* et non
*zéro*, et aucun indicateur objectif ne les couvre.

**Deux encodages du même stem ne donnent pas la même transcription.** Cinq
chants portent à la fois `bass.ogg` et `bass.opus` ; `_SOURCE_ORDER` préfère
l'Ogg, et c'est lui qui a été analysé. Vérifié sur `b094d4531600` : 1159 notes
depuis l'Ogg, 1152 depuis l'Opus, deux passes identiques à la décimale près sur
chacun, dans les deux environnements Python. L'algorithme est donc parfaitement
déterministe. **Ces 0,6 % ne sont pas un taux de désaccord**, et les lire ainsi
mène droit à la mauvaise conclusion : c'est un écart de *comptage*, or deux
listes de longueurs voisines peuvent différer beaucoup. Apparié note à note à
±30 ms, le même couple donne **20,5 % d'événements en désaccord** — 122 notes
propres à l'Ogg, 115 propres à l'Opus. Trente fois l'écart de comptage. Le
quasi-équilibre entre les deux chiffres est la signature attendue de deux codecs
de qualité comparable : chacun détruit et invente à peu près autant que
l'autre, et leurs comptages s'annulent presque.

### Ce que coûte vraiment l'encodage du stem

La question « transcrire depuis le WAV donnerait-il mieux ? » se mesure, et la
mesure a démenti la réponse qu'on tire du bon sens.

Protocole : réimporter Holy Forever, laisser l'import transcrire depuis les WAV
comme il le fait toujours, mettre ce résultat de côté, puis relancer une
redétection après `compact_stems` sur l'Opus **issu de la même séparation**. Une
seule variable change, l'encodage. Comparer deux chants ne l'aurait pas permis :
deux fichiers sources différents donnent deux séparations différentes.

| source | notes | accord grille |
|---|---|---|
| WAV, sortie directe du séparateur | 838 | 55 % |
| Opus 128 kbit/s VBR du même WAV | 889 | 57 % |

Apparié à ±30 ms, note à note :

- **708 notes communes, soit 84,5 % de celles du WAV.** Leur écart temporel a
  pour médiane **+0,0 ms**, premier et troisième quartiles à +0,0 ms, et **aucune**
  ne change de degré MIDI. L'encodage ne *déplace* donc pas les notes qu'il
  laisse passer, et ne se trompe jamais de hauteur.
- **130 notes du WAV disparaissent** de la version Opus — 15,5 %.
- **181 notes apparaissent** dans l'Opus sans exister dans le WAV.

L'encodage ne décale rien : il change *quelles* notes existent. Et le sens de la
lecture n'est pas symétrique — une compression retire de l'information, elle
n'en révèle pas. Une note que seul l'Opus porte ne peut donc pas être un détail
que le sans-perte cachait : c'est un artefact. Une note que seul le WAV porte est
une vraie note que le codec a détruite.

**Conséquence.** Transcrire pendant que le WAV est là n'est pas une précaution
de principe, c'est ce qui évite qu'une transcription sur six soit fausse. Le
chemin d'import le fait déjà, et c'est le bon ordre pour cette raison-là. Les
sept chants importés avant ce lot ont en revanche été transcrits depuis un Ogg
ou un Opus : ils portent cette charge d'artefacts, et seul un réimport depuis le
fichier d'origine les en débarrasserait.

**Et l'accord avec la grille monte quand la source se dégrade** — 55 % pour le
WAV, 57 % pour l'Opus. Troisième occurrence du même piège : cet indicateur ne
mesure pas la justesse. Voir plus bas le seuil de découpe, et plus haut la
platitude spectrale du lot A.

**Ce qui reste : l'écoute.** Aucun de ces chiffres ne dit si la basse suit le
stem. C'est exactement l'état où le lot B a été laissé, et pour la même raison :
la question qui reste ne se mesure pas.

*Taille : moyenne.*

---

## Lot D — Les accords

**Objectif.** Chaque chant porte sa grille d'accords, affichée. Aucun son
généré : c'est une fonction produit à part entière.

`detect_chords` travaille sur la somme `piano + guitar + other + bass`, et
s'appuie sur deux atouts déjà en place.

1. **La grille rythmique** : le chroma s'agrège *entre deux temps* plutôt que par
   trames fixes. Un accord change sur un temps, presque jamais entre deux — c'est
   une réduction de bruit gratuite, et elle vient de `BeatGrid`.
2. **La basse du lot C** : la note de basse donne la fondamentale, qui est
   précisément ce que la reconnaissance par chroma confond le plus (do majeur et
   la mineur partagent deux notes sur trois). Cette dépendance est la raison de
   l'ordre des lots.

Ensuite : `librosa.feature.chroma_cens`, corrélation contre 24 gabarits
majeur/mineur, puis lissage temporel par `librosa.sequence.viterbi_discriminative`
avec un fort biais d'auto-transition. Sans lissage, les accords papillonnent
d'un temps à l'autre et l'affichage devient illisible.

**Honnêteté sur le résultat.** On vise 70 à 80 % de justesse sur majeur/mineur,
ce qui est l'état de l'art d'une approche sans réseau dédié. C'est très utile en
répétition, insuffisant pour être cru aveuglément — d'où la correction manuelle,
qui n'est pas un raffinement mais une partie du lot.

**Affichage.** `LyricLine` porte déjà un champ `chords`. Les accords détectés
peuvent donc alimenter la vue des paroles au lieu d'un nouvel écran, et l'export
ChordPro devient presque gratuit.

**Fait quand.** La grille s'affiche sur la forme d'onde et dans les paroles, se
corrige à la main, et la correction survit à une redétection.

*Taille : grande.*

---

### Exploration (2026-08) — prototype, câblé comme filet de sécurité

`detect_chords` existe désormais (`asaph/audio_analyzer.py`), pour de vrai,
testé — mais comme **prototype**, pas comme le Lot D fini décrit ci-dessus.
Deux écarts à connaître avant de continuer dessus :

**La désambiguïsation par la basse (point 2 ci-dessus) n'est pas
implémentée.** Le prototype ne s'appuie que sur `chroma_cens` + 24 gabarits +
`viterbi_discriminative` — sans la fondamentale du Lot C pour trancher do
majeur / la mineur. Un test synthétique dédié (deux accords tenus, C puis Am,
triades de sinusoïdes pures) a d'ailleurs montré que la confusion est réelle :
à biais de lissage identique, les deux accords ne se séparent qu'à partir d'un
facteur de netteté (`softmax` à 40 plutôt que 8) choisi empiriquement sur ce
seul motif — non revérifié sur un chant réel, où le bruit rendra sans doute la
confusion plus dure à lever que sur une sinusoïde propre.

**`bass_notes_from_chords` (`asaph/transcriber.py`) est nouveau, hors du
périmètre du Lot D d'origine.** Le Lot D ne prévoyait "aucun son généré" ;
cette fonction produit une note de basse — la fondamentale de l'accord actif,
tenue jusqu'à la pose suivante — pensée comme filet de sécurité sur les
stems dont ni `pyin` ni `crepe_notes` (voir le Lot C, plus haut) ne peuvent
rien tirer. **Ce n'est pas une ligne jouée** et ça ne prétend pas l'être.

**Ce qui a été vérifié, et ce qui ne l'a pas été.** Sur les stems réels de
*Way Maker* (`piano+guitar+other+bass` sommés, grille de `detect_beatgrid`),
le prototype rend une progression C-G-Am-F qui se répète et tient sur des
intervalles de plusieurs secondes, cohérente avec la structure attendue d'un
chant worship — pas dégénéré, pas figé sur un seul accord, pas de
papillonnement. C'est un test de plausibilité, pas une mesure de justesse :
aucune grille d'accords de référence n'a servi à chiffrer un taux d'exactitude
sur ce chant ni sur aucun autre.

**Câblé (2026-08) : `transcrire_basse` (`asaph/services/transcription_service.py`)
appelle le filet d'accords quand `transcribe_bass` ne rend aucune note** — le
cas d'un stem sans vraie basse (*Holy Forever* du Lot C), pas un remplacement
d'une transcription qui a trouvé quelque chose, même peu fiable. La politique
de déclenchement (point 2 ci-dessous, autrefois ouverte) est donc tranchée :
**jamais systématique, toujours en dernier recours**, sur le raisonnement
qu'écraser une ligne réelle mais mal notée serait pire que la garder. La
confiance n'est délibérément pas calculée sur son résultat (elle vaudrait
presque toujours 100 %, les notes tombant par construction sur la grille) —
c'est ce qui permet à l'interface de distinguer plus tard une vraie
transcription d'un filet, sans nouveau champ.

**Le déclenchement automatique ne peut pas encore se calibrer, et c'est une
mesure, pas une prudence de principe.** Rendre le filet plus agressif qu'un
« zéro note » suppose de distinguer un stem qui porte une vraie basse d'un stem
qui n'en porte qu'un fantôme. Deux indicateurs ont été mesurés sur *Way Maker*
(vraie basse) et *Holy Forever* (bruit) : `grid_confidence` rend **58 % sur les
deux**, et le taux de trames voisées de `pyin` 77,7 % contre 74,5 % — trois
points d'écart, sur un seul exemple de chaque. Aucun seuil ne sépare ces
deux-là sans emporter l'autre. D'où le bouton **« Forcer le filet d'accords »**
dans l'éditeur de correction (`forcer_filet_accords`) : ce que l'oreille sait
trancher tout de suite, on le lui laisse, plutôt que d'inventer un seuil sur
deux points de mesure.

**Le filet ne joue plus là où le bassiste se taisait** (`detect_stem_activity`,
2026-08). `detect_chords` rend un accord d'un bout à l'autre du chant : le
chroma est normalisé par trame et ignore tout du niveau sonore, si bien que
l'intro et les ponts — où le piano joue mais pas la basse — recevaient une
fondamentale. Le niveau du **stem de basse** répond à cette question-là sans
ambiguïté : mesuré sur les deux chants, les intervalles joués tiennent entre 0
et −10 dB sous le 90ᵉ centile, les silences tombent entre −33 et −77 dB. Un
fossé de quarante décibels, là où les indicateurs du paragraphe précédent
n'offraient que trois points — c'est ce qui rend *ce* seuil-ci (−20 dB,
`_SILENCE_STEM_DB`) posable sans pari. En pratique : *Holy Forever* passe de
200 à 101 notes, *Way Maker* de 185 à 114.

**Le filet suit maintenant les changements d'accord, pas seulement les temps
forts** (2026-08). `bass_notes_from_chords` ne posait une note qu'en début de
mesure ; mesuré sur trois chants, **29 % (*Holy Forever*), 34 % (*Way Maker*)
et 91 % (*Grand Dieu*)** des intervalles rendus par `detect_chords` commencent
ailleurs. Le filet jetait donc une grande partie de ce qu'il venait lui-même
de trouver, et la basse restait sur l'accord précédent jusqu'à la mesure
suivante. Les notes se posent désormais sur l'union des temps forts et des
débuts d'accord — les deux tombent sur des temps de la même grille, l'union ne
fabrique donc pas de notes plus courtes qu'un temps. En pratique : *Holy
Forever* 101 → 109 notes, *Way Maker* 114 → 134, *Grand Dieu* 166 → 233. Les
91 % de *Grand Dieu* méritent d'être regardés pour eux-mêmes : ils disent
peut-être un accord par demi-mesure, peut-être des temps forts mal placés par
`detect_beatgrid` — non tranché.

**Deux pistes mesurées puis écartées**, notées pour qu'on ne les reprenne pas
de zéro :

- *Choisir l'octave de la fondamentale par proximité avec la note précédente
  (conduite de voix).* Les sauts de plus de six demi-tons sont fréquents
  (19/100 sur *Holy Forever*, 32/165 sur *Grand Dieu*, typiquement `fa1 →
  ré#2`). Mais la plage des échantillons est 28-39 (`asaph/web/src/audio/basses.ts`),
  soit exactement l'octave grave d'une basse quatre cordes : il n'y a **qu'un
  seul** candidat par classe de hauteur, donc aucun choix d'octave à faire, et
  surtout le saut est *juste* — un bassiste quatre cordes n'a pas de ré#1 et
  monte à l'octave, exactement comme le fait le code actuel.
- *Réarticuler la basse sur la grosse caisse* (la transcription du kit existe
  déjà pour tous les chants). La densité mesurée est trop irrégulière pour
  qu'on s'y accroche : *Holy Forever* n'a de kick détecté que dans 73 mesures
  sur 200, tandis que *Way Maker* en compte jusqu'à 14 dans une seule mesure.
  Le filet hériterait des erreurs de la détection de batterie, qui varient
  d'un chant à l'autre bien plus que la grille d'accords.

**Ce qui reste à trancher avant d'aller plus loin**, dans l'ordre où ça se
pose :
1. Mesurer la justesse contre une vraie grille d'accords sur plusieurs chants
   (comme le Lot C et le Lot A l'ont fait), pas seulement juger à l'oreille
   la plausibilité d'un seul.
2. ~~Décider si `bass_notes_from_chords` doit se déclencher systématiquement en
   filet de sécurité, ou seulement sous un seuil de confiance de transcription~~
   — tranché ci-dessus : dernier recours en automatique, bouton manuel sinon.
3. Écouter si une fondamentale tenue, sans aucun jeu, est préférable à une
   transcription bruitée sur les stems les plus dégradés (le cas *Holy
   Forever* du Lot C) — question qui ne se tranche qu'à l'oreille, et qui reste
   entière : le câblage active le filet, il ne prouve pas qu'on le préfère au
   silence.
4. Reprendre la question du seuil automatique quand plus de chants auront été
   écoutés : deux exemples ne suffisent pas à distinguer un vrai signal d'une
   coïncidence, et c'est la seule raison pour laquelle le point 2 s'arrête où
   il s'arrête.

Toujours pas d'affichage des accords à l'interface — seule la basse en profite.

---

## Lot E — La mélodie vocale

**Objectif.** La ligne de chant, pour ce qu'elle permet — pas pour la rejouer.
Personne ne veut d'un synthé à la place du chantre.

`transcribe_melody(vocals_wav)` : même chaîne que la basse, entre 65 et 1050 Hz,
avec un lissage plus tolérant — une voix glisse entre les notes, et une
segmentation trop stricte hache une phrase en douze notes de rien.

Deux usages, tous deux concrets :

**La tessiture.** Note la plus grave, la plus aiguë, et les centiles 5 et 95 qui
disent où la voix vit vraiment. On peut alors répondre à « ce chant est-il
chantable par cette personne ? », et proposer un nombre de demi-tons — la
question qu'on se pose chaque semaine et qu'on tranche aujourd'hui à l'oreille.

**L'alignement des paroles.** `LyricLine` porte déjà un champ `at`. Les attaques
vocales détectées permettent de le remplir automatiquement : le prompteur passe
du surlignage par section au surlignage par ligne, sans que personne ait
horodaté quoi que ce soit à la main.

**Fait quand.** La tessiture s'affiche sur la fiche du chant avec un conseil de
transposition, et l'import de paroles propose un alignement automatique
révisable.

*Taille : moyenne.*

---

## Risques et décisions ouvertes

**La reconnaissance.** Le vrai risque n'est pas technique. L'assemblée connaît la
version du disque ; une batterie au son différent s'entend. Le remplacement
atténue beaucoup — le jeu est identique — sans annuler. D'où le choix par chant
et par canal, jamais un mode global, et le stem audio comme défaut permanent.

**La qualité de la séparation conditionne tout.** Une transcription ne peut pas
être meilleure que le stem dont elle sort. Sur une captation dense, la basse et
le piano se contaminent, et la basse transcrite hérite de notes qui n'existent
pas. Le journal du taux de rejet est le garde-fou.

**Les WAV purgés.** Réglé au lot A : la transcription est une étape de l'import
et passe avant la purge. Les lots C, D et E suivent le même placement.

**Les licences, avant d'écrire du code.** `librosa` (ISC) et `numpy` sont déjà
dans les dépendances de séparation et ne posent aucun problème commercial.
`madmom` et `essentia` seraient tentants pour les accords et les temps forts,
mais leurs conditions compliquent l'usage commercial ; ce plan les évite
délibérément et n'utilise que ce qui est déjà installé. **À vérifier avant le
lot D** si l'on envisage d'en sortir. Même exigence sur les échantillons du kit
au lot B : CC0 vérifié, provenance notée dans le dépôt.

> **Exception (2026-08, branche `market-ready`).** `crepe_notes`, adopté pour
> la basse, dépend de `madmom` pour re-séparer les notes répétées — CC BY-NC-SA
> compris. Décision consciente et temporaire : le principe ci-dessus (n'utiliser
> que ce qui est déjà installé, pas de licence non-commerciale) reste la règle
> par défaut, à deux niveaux. `Settings.bass_transcriber` (config de
> déploiement) ne fait qu'autoriser `engine.install()` à embarquer l'extra
> `bass_crepe` — par défaut `"pyin"`, donc absent tant qu'on ne l'active pas.
> Une fois l'extra installé, `crepe_notes` reste un **choix explicite de
> l'utilisateur** (réglage `bass_transcriber` dans Audio & pad, en base, pas
> une variable d'environnement) — jamais le comportement par défaut d'un
> import. Le filet d'accords, lui, reste toujours actif et ne dépend pas de ce
> choix. La question de licence reste entière et à trancher avant toute sortie
> commerciale. Voir `asaph/transcriber_bass_crepe.py`,
> `capabilities.CREPE_BASS_MODULES` et `transcrire_basse` dans
> `services/transcription_service.py`.

**Ce qui n'est pas prévu.** La guitare — polyphonique, ambiguë, et une guitare
rejouée sonne artificielle bien avant une basse : mauvais rapport effort/résultat.
Le canal `other` — fourre-tout par construction. La génération d'accompagnement
sur une grille sans enregistrement d'origine — c'est un autre projet, et il
suppose ces cinq lots faits.

---

## Ordre et dépendances

```
Lot A (batterie serveur) ──→ Lot B (batterie client)
                         └─→ Lot C (basse) ──→ Lot D (accords)
                                           └─→ Lot E (mélodie)
```

A avant tout : il fixe la table, la file, les routes et le contrat. B valide
l'idée à l'oreille et doit venir tout de suite après — inutile de transcrire
quatre instruments si le premier ne convainc pas. C ouvre D en lui donnant les
fondamentales. E est indépendant de C et D, et peut se glisser plus tôt si
l'alignement des paroles devient prioritaire.
