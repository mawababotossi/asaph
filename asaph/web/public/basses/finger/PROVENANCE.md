# Basse électrique — provenance et licence

## Source

**Finger Bass YR**, échantillons créés par **Andrea Biasior**
(`reusenoise@gmail.com`) à partir d'une **guitare basse Yamaha RBX**, transmis à
FreePats en septembre 2019.

- Page : <https://freepats.zenvoid.org/ElectricGuitar/clean-electric-bass.html>
- Archive : `FingerBassYR-SFZ+FLAC-20190930.7z`
- SHA-256 : `36f87ec9eb086ef25050312522aacf71213c582f46989e0c5a12681304596587`

## Licence

**Creative Commons CC0 1.0 Universal** — dédicace au domaine public.

C'est la licence la plus permissive qui existe : aucune obligation, pas même
l'attribution, et aucune condition qui puisse être révisée après coup. Rien à
revérifier avant une distribution commerciale.

Le crédit est affiché tout de même, dans **Réglages → Audio & pad → Basse
rejouée**, parce que citer ses sources est un usage même là où ce n'est pas une
obligation. Le texte exact est dans `Basse.credit`
(`asaph/web/src/audio/basses.ts`).

## Traitement

`scripts/importer_basse_freepats.py`, en une seule étape :

**FLAC → Opus à 96 kbit/s**, sans toucher au niveau. Plus bas que les 128 kbit/s
du kit de batterie parce qu'une basse n'a presque rien au-dessus de 2 kHz, là où
une cymbale y vit. Les douze fichiers pèsent **533 Kio** au total, queues
entières — une note de basse coupée nette s'entend beaucoup plus qu'une cymbale
coupée.

Aucune normalisation, contrairement au kit de batterie. La raison est une
propriété du moteur, pas un goût : `KitEngine.frapper` choisit une couche de
vélocité **puis** applique un gain, si bien que des échantillons portant leur
niveau naturel verraient la dynamique appliquée deux fois. `BassEngine` n'a
qu'une prise par note et rien à choisir : les niveaux relatifs restent ceux que
le bassiste a joués.

## Ce qui est retenu

Douze prises, une par demi-ton, du **mi 1 (MIDI 28) au ré# 2 (MIDI 39)**. C'est
tout ce que la banque contient au-delà de la transposition, et c'est le bon
compte : `Tone.Sampler` transpose la prise voisine pour toute note qu'on ne lui
donne pas, et un demi-ton d'écart ne s'entend pas.

Mesuré sur sept stems séparés réels, une ligne de basse vit entre MIDI 23 et 57.
Les extrêmes sont donc transposés de quelques demi-tons — l'usage prévu d'un
échantillonneur.

| fichier | MIDI | note | durée |
|---|---|---|---|
| `n28.opus` | 28 | mi 1 | 5,74 s |
| `n29.opus` | 29 | fa 1 | 3,47 s |
| `n30.opus` | 30 | fa# 1 | 4,26 s |
| `n31.opus` | 31 | sol 1 | 4,74 s |
| `n32.opus` | 32 | sol# 1 | 4,10 s |
| `n33.opus` | 33 | la 1 | 4,05 s |
| `n34.opus` | 34 | la# 1 | 3,87 s |
| `n35.opus` | 35 | si 1 | 3,57 s |
| `n36.opus` | 36 | do 2 | 3,18 s |
| `n37.opus` | 37 | do# 2 | 2,90 s |
| `n38.opus` | 38 | ré 2 | 2,57 s |
| `n39.opus` | 39 | ré# 2 | 5,39 s |

La banque propose aussi une articulation **au médiator** (`PickedBassYR`),
importée séparément — voir `asaph/web/public/basses/picked/PROVENANCE.md` et
`BASSE_PICKED` dans `asaph/web/src/audio/basses.ts`.
