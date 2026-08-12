# Batterie hybride — provenance et licence

## Ce que ce kit est

Dix échantillons rassemblés un par un, et non une batterie enregistrée d'un
seul tenant. La grosse caisse, la caisse claire, les deux charlestons et le tom
viennent d'une batterie acoustique ; une des cymbales est une **TR-707**, boîte
à rythmes ; les trois rides viennent d'ailleurs encore. Le nom dit la chose : ça
ne sonne pas comme une batterie, ça sonne comme un assemblage.

Il apporte cependant ce qu'aucun autre kit du projet n'a : des échantillons de
**ride**.

## Fichiers d'origine

| pièce | couche | fichier d'origine | fréquence |
|---|---|---|---|
| kick | 0 | `soundreality-kick-drum-acoustic-sample-455285.mp3` | 48 kHz |
| snare | 0 | `soundreality-snare-drum-acoustic-sample-455287.mp3` | 48 kHz |
| hihat | 0 | `soundreality-hi-hat-closed-acoustic-sample-455286.mp3` | 48 kHz |
| hihat | 1 | `soundreality-hi-hat-open-acoustic-sample-455284.mp3` | 48 kHz |
| crash | 0 | `11325622-tr707-crash-cymbal-241376.mp3` | 44,1 kHz |
| crash | 1 | `freesound_community-crash-1-97700.mp3` | 24 kHz |
| tom | 0 | `freesound_community-high-tom-sample-with-sennheiser-e945-94341.mp3` | 48 kHz |
| ride | 0 | `freesound_community-long-ride-cymbal-94674.mp3` | 24 kHz |
| ride | 1 | `freesound_community-digital-ride-45801.mp3` | 24 kHz |
| ride | 2 | `freesound_community-digital-ride-2-45769.mp3` | 24 kHz |

Quatre fichiers sont à **24 kHz**, c'est-à-dire sans rien au-dessus de 12 kHz.
Ce sont des cymbales, là où vit précisément la brillance. Elles sonnent mates,
et aucun traitement ne rend ce qui n'a pas été enregistré.

## ⚠️ Licence — à vérifier avant toute distribution

**Rien dans ces fichiers n'atteste de leur licence.** Les dix MP3 ne portent
aucune métadonnée : `ffprobe` rend un jeu de tags vide sur chacun. Les noms
suggèrent une banque en ligne rediffusant des sons de la communauté Freesound,
mais un nom de fichier n'est pas un titre de propriété.

Ce kit est **embarqué dans le dépôt**, donc redistribué avec l'application, et
c'est une décision prise en connaissance de cette incertitude. Deux points
méritent d'être tranchés avant une diffusion commerciale :

1. **La licence de chaque son**, individuellement — une banque communautaire
   mélange couramment CC0, CC-BY et licences maison, et l'obligation d'attribuer
   peut varier d'un fichier à l'autre du même lot.
2. **Le droit de redistribuer les sons eux-mêmes.** Plusieurs banques autorisent
   l'usage d'un son dans une œuvre tout en interdisant sa rediffusion *en tant
   que son* — or un kit de batterie livré avec un logiciel est exactement cela.

Les deux autres kits n'ont pas cette question : le kit Asaph est synthétisé
dans ce dépôt, la batterie acoustique est en CC BY 4.0 avec sa source publique
et son crédit affiché. C'est la comparaison à garder en tête.

Si la vérification tourne mal, le kit se déplace vers
`data_dir/kits/hybride/` avec `scripts/installer_kit_local.py` et devient un kit
local : il reste utilisable ici, et ne quitte plus la machine.

## Traitement

`scripts/importer_kit_fichiers.py`. Trois réparations, dont aucune ne se voit à
l'écoute d'un fichier isolé — ce qui est précisément pourquoi elles sont
mesurées et non jugées à l'oreille.

**Fausse stéréo.** `digital-ride-45801` et `digital-ride-2-45769` sont des
stéréos dont le canal droit est l'inverse exact du gauche — corrélation
**−1,000**. Chaque canal sonne à −7 et −4 dBFS ; leur somme mono tombe à
**−86 dBFS**, le silence. Sur une sono mono, un haut-parleur de téléphone ou
n'importe quelle sommation, ces deux rides n'existaient pas. Le script garde
**un seul canal** quand la corrélation est franchement négative, au lieu de
sommer.

**Clic de troncature.** Le fichier de tom décroît normalement de −18 à −30 dB
sur une seconde, puis remonte à **−0,5 dB sur ses dix-sept dernières
millisecondes** : vingt-sept décibels au-dessus de ce qui précède. Un fût frappé
ne fait pas cela. Les conséquences étaient doubles et silencieuses — la
normalisation se calant sur cette crête, tout le tom sortait dix-sept décibels
trop bas, et le clic se serait entendu à la fin de chaque frappe. Coupé, avec un
fondu de 5 ms pour ne pas en créer un autre.

**Silence de tête.** Les dix fichiers portaient 22 à 42 ms de silence avant
l'attaque. Sans rognage, chaque frappe serait arrivée en retard d'autant — à
comparer au ±11 ms auquel le calage des notes de basse est réglé. Le kit aurait
traîné derrière la musique, et c'est l'instant que la transcription existe pour
donner.

Le reste est repris de la batterie acoustique et pour les mêmes raisons :
normalisation de tous les échantillons à **−6 dBFS** (exigence de `KitEngine`,
qui applique `velocity / 127` **après** avoir choisi la couche), Opus à
128 kbit/s, une octave MIDI entre deux couches d'une même pièce.

Sortie : **192 Kio** pour dix échantillons.

## Limite connue

**Une seule couche sur la grosse caisse, la caisse claire et le tom.** La
batterie acoustique en a huit. Sur ces trois pièces, une frappe forte n'est
qu'une frappe douce montée en volume — exactement ce que l'en-tête de `kits.ts`
décrit comme le défaut à éviter, puisque rejouer les nuances du batteur
d'origine est toute la raison d'être de la transcription. La charleston, la
cymbale et le ride ont deux ou trois couches et s'en tirent mieux.

## Le ride n'est pas encore joué

`ride` existe désormais dans `DRUM_PIECES`, et ce kit porte trois couches pour
lui. **Aucune transcription n'émet de ride** : distinguer un ride d'une cymbale
crash dans un stem de batterie sommé demanderait un critère qui n'existe pas.
C'est la même impasse que la caisse claire, documentée dans `transcribe_drums`,
et vraisemblablement la même issue — les sous-stems. Ces trois échantillons sont
donc prêts et muets.
