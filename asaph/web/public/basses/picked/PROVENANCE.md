# Basse électrique au médiator — provenance et licence

## Source

**Picked Bass YR**, échantillons créés par **Andrea Biasior**
(`reusenoise@gmail.com`) à partir de la **même guitare basse Yamaha RBX** que
la basse aux doigts (`asaph/web/public/basses/finger/`), transmis à FreePats en
septembre 2019.

- Page : <https://freepats.zenvoid.org/ElectricGuitar/clean-electric-bass.html>
- Archive : `PickedBassYR-SFZ+FLAC-20190930.7z`
- SHA-256 : `aa7650fc206a7ed83ecafa36a24572e1f4ea041938182b981bf111b99e1b8e85`

## Licence

**Creative Commons CC0 1.0 Universal** — dédicace au domaine public, comme la
basse aux doigts. Rien à revérifier avant une distribution commerciale.

## Traitement

Même script que la basse aux doigts, à destination changée :

```
python scripts/importer_basse_freepats.py <banque décompressée> asaph/web/public/basses/picked
```

FLAC → Opus à 96 kbit/s, sans normalisation ni retouche du niveau — mêmes
raisons que la basse aux doigts, voir `asaph/web/public/basses/finger/PROVENANCE.md`.

## Ce qui est retenu

**Treize** prises cette fois, pas douze : la banque au médiator couvre le
**mi 1 (MIDI 28) au mi 2 (MIDI 40)**, une note de plus en haut que la basse aux
doigts (qui s'arrête à ré# 2). Le fichier `n40.opus` en est la preuve, pas une
erreur d'import.

| fichier | MIDI | note | durée |
|---|---|---|---|
| `n28.opus` | 28 | mi 1 | 4,59 s |
| `n29.opus` | 29 | fa 1 | 3,90 s |
| `n30.opus` | 30 | fa# 1 | 3,92 s |
| `n31.opus` | 31 | sol 1 | 3,25 s |
| `n32.opus` | 32 | sol# 1 | 3,08 s |
| `n33.opus` | 33 | la 1 | 3,49 s |
| `n34.opus` | 34 | la# 1 | 3,02 s |
| `n35.opus` | 35 | si 1 | 2,82 s |
| `n36.opus` | 36 | do 2 | 2,61 s |
| `n37.opus` | 37 | do# 2 | 2,74 s |
| `n38.opus` | 38 | ré 2 | 2,48 s |
| `n39.opus` | 39 | ré# 2 | 2,29 s |
| `n40.opus` | 40 | mi 2 | 1,77 s |

452 Kio au total, queues entières — même choix que la basse aux doigts.
