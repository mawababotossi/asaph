# MuldjordKit — provenance et licence

Ces échantillons sont ceux d'une **vraie batterie**, jouée et enregistrée par
Lars Muldjord en 2009 lors d'une session pour le groupe Sepulchrum. Ils ne sont
pas synthétisés, contrairement à ceux du kit `asaph/`.

## Attribution

> MuldjordKit, par **Lars Muldjord** — <https://www.muldjord.com>
> Version stéréo assemblée par le projet **FreePats**
> (<https://freepats.zenvoid.org/Percussion/acoustic-drum-kit.html>)
> Sous licence **Creative Commons Attribution 4.0 International**
> (<https://creativecommons.org/licenses/by/4.0/>)

La licence autorise l'usage commercial et la modification. Elle impose une
seule chose : créditer. **Cette attribution doit être visible dans l'interface**
— le champ `credit` de `asaph/web/src/audio/kits.ts` la porte, et tant qu'aucun
écran ne l'affiche, ce kit ne doit pas être le kit par défaut d'une version
distribuée.

## Ce qui a été fait aux fichiers

`scripts/importer_kit_muldjord.py`, depuis l'archive `MuldjordKit-SFZ+FLAC` :

1. **Huit couches de vélocité gardées** sur les quatorze de la source, par
   échantillonnage régulier de la plus douce à la plus forte, la plus forte
   toujours retenue. Huit parce que `KitEngine` place les couches d'une pièce
   sur les notes d'un même échantillonneur et les transpose selon le taux de
   lecture : il faut une octave entre deux couches, et l'étendue MIDI n'en
   offre pas davantage.
2. **Une prise par couche.** La source tire au sort entre plusieurs variantes
   d'une même force ; l'échantillonneur d'Asaph ne tire pas au sort. On garde
   celle dont le niveau est le plus proche de la médiane du groupe.
3. **Normalisation à −6 dBFS.** Exigée par le moteur : `KitEngine.frapper`
   choisit la couche sur la vélocité *puis* applique `velocity / 127` en gain.
   Des échantillons gardant leur niveau naturel verraient la dynamique
   appliquée deux fois.
4. **Encodage en Opus à 128 kbit/s**, le format des stems. Aucune queue n'est
   tronquée — la cymbale sonne ses huit secondes et demie — et les quarante
   fichiers tiennent en 2,25 Mio, contre vingt-trois mégaoctets en WAV.

## Pièces retenues

La banque en offre dix-neuf, Asaph en connaît cinq.

| Asaph | source | pourquoi celle-là |
|---|---|---|
| `kick` | `KdrumL` | fût principal ; `KdrumR` sert aux motifs à deux grosses caisses |
| `snare` | `Snare1` | idem, `Snare2` est la seconde caisse claire |
| `hihat` | `HihatClosed` | la charleston ouverte n'a pas de nom dans la transcription |
| `crash` | `CrashR` | onze couches de vélocité, contre six pour `CrashL` |
| `tom` | `Tom2` | Asaph n'a qu'un tom générique, et un tom médium se fond mieux |
