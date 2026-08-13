# Chantiers — qualité de transcription et confort de correction

> **État au 13 août 2026 : les cinq chantiers sont implémentés**, testés et non
> poussés. Trois écarts assumés par rapport à la spécification ci-dessous, tous
> décidés à l'implémentation et documentés dans le code :
>
> 1. **L'historique survit à l'enregistrement** (chantier 1) au lieu d'être
>    vidé : seul `editOrigin` avance. Vider les piles ferait de Ctrl+Z une
>    touche morte pour la seule raison qu'on a sauvegardé, ce qu'aucun éditeur
>    ne fait. `forceBassChordFallback` s'inscrit lui aussi dans l'historique —
>    c'est le geste le plus destructeur du panneau, donc celui qu'il faut le
>    plus pouvoir défaire.
> 2. **L'octave de basse se prend à Alt+molette** (chantier 4), pas seulement à
>    `PageUp`/`PageDown`. Raison : une case occupée ne peut pas prendre le focus
>    au clic, puisque cliquer la retire — le chemin clavier existe bien, mais il
>    ne pouvait pas être le seul. Les touches restent gérées pour
>    l'accessibilité.
> 3. **La molette du piano roll passe par un écouteur natif délégué** sur le
>    conteneur qui défile (chantiers 2 et 4), et non par `onWheel` de React :
>    celui-ci est passif, donc incapable de retenir le défilement du clavier,
>    qui emporterait la case sous le curseur au premier cran. La grille de
>    batterie, elle, ne défile pas et garde le `onWheel` simple.
>
> La bande des numéros de mesure a été extraite dans un composant partagé,
> `BandeDesMesures.tsx`, plutôt que dupliquée dans les deux grilles.
>
> **La confiance par frappe (phase 2) est implémentée elle aussi**, sur
> validation de l'auteur, après l'écoute des cinq premiers chantiers sur
> Yeshua. Contrat retenu : 4ᵉ élément optionnel des tuples de frappe, 5ᵉ des
> tuples de note, confiance ∈ [0, 1]. Côté détection, la voie sous-stems la
> dérive de la part d'énergie au-dessus du plancher de validité
> (`_CONFIANCE_PLEINE = 0.20`, provisoire) et la voie crepe_notes moyenne la
> confiance CREPE par trame sur l'empan de chaque note ; les voies par bandes
> et pyin n'en produisent pas. Côté éditeur : liseré blanc en pointillés sous
> `CONFIANCE_DOUTEUSE = 0.5` (provisoire), légende avec le compte sur la
> transcription entière, doute éteint au premier geste sur l'événement mais
> survivant à l'enregistrement. L'export MIDI reste le seul différé.

Spécification d'implémentation destinée à un agent d'exécution. Tout ce qui
suit a été vérifié contre le code au 13 août 2026, branche `market-ready`.
Chaque chantier est autonome, mais **l'ordre 1 → 2 → 3 → 4 est imposé** côté
frontend : les chantiers 2 et 3 ajoutent des actions d'édition qui doivent
s'inscrire dans l'historique du chantier 1. Le chantier 5 (Python) est
indépendant et peut se faire en parallèle.

---

## Règles du projet — à lire avant d'écrire une ligne

**Langue.** Code, docstrings, commentaires, noms de tests : en français. Les
identifiants publics du store et des modèles sont souvent en anglais
(`addDrumHit`, `withHit`) ; les internes en français (`apercuBatterie`,
`mesures`). Imiter le fichier qu'on modifie, pas une préférence personnelle.

**Commentaires.** Ils disent *pourquoi*, jamais *quoi*. Lire l'en-tête de
n'importe quel fichier de `asaph/web/src/audio/` pour le ton attendu. Pas de
commentaire du type « ajoute la frappe » au-dessus de `withHit`.

**Modèles immuables.** `Transcription` (`asaph/web/src/audio/Transcription.ts`)
et `BassLine` (`asaph/web/src/audio/BassLine.ts`) ne se modifient jamais en
place. Toute mutation est une méthode `withX(...)` qui retourne une **nouvelle
instance** marquée `source: 'manual'`. C'est ce qui rend le chantier 1 trivial :
un instantané d'historique est une simple référence.

**Identité par référence.** Les frappes (`DrumHit`) et notes (`BassNote`)
n'ont pas d'identifiant. `withoutHit`/`withoutNote` comparent **par
référence** (`h !== hit`). Ne jamais reconstruire un objet `{time, piece,
velocity}` pour retirer ou modifier une frappe : passer l'objet exact reçu de
`transcription.hits` / `ligne.notes`.

**Aucune quantification.** Les instants détectés ne sont jamais recalés sur la
grille (voir l'en-tête de `Transcription.ts`). Modifier la vélocité d'une
frappe doit conserver son `time` d'origine au millième près.

**Ne pas toucher** à l'architecture d'aperçu au clic (`previewSamplers`,
`previewOutput` dans `KitEngine.ts`/`BassEngine.ts`, `auditionner()`,
`auditionDrumPiece`/`auditionBassNote`) : elle vient d'être stabilisée après
deux bugs subtils. La réutiliser, oui ; la modifier, non.

**Vérification avant de conclure** (répertoire `asaph/web` pour le frontend) :

```bash
npx tsc --noEmit
npx eslint src --ext .ts,.tsx
npx vitest run          # ~1078 tests. Deux erreurs de teardown connues et
                        # préexistantes dans audioSlice.characterization.test.ts
                        # (setTimeout orphelin) : les ignorer, ne pas les « corriger ».
```

Côté Python, à la racine du dépôt : `pytest tests/unit/test_transcriber_drums_substems.py`
puis `pytest` complet.

**Livraison.** Un commit local par chantier, message en français, style des
commits récents (`feat: ...`). **Ne jamais pousser vers GitHub** : l'auteur
valide chaque fonctionnalité à l'oreille avant tout push. Ajouter une puce
sous « ✨ Ajouté » dans `docs/CHANGELOG.md` par chantier, dans le style
narratif des puces existantes (une affirmation en gras, puis le pourquoi).

**Fichiers clés et leur rôle.**

| Fichier | Rôle |
| --- | --- |
| `asaph/web/src/store/kitSlice.ts` | tranche Zustand : état d'édition (`editingKind`, `drumsWorking`, `bassWorking`, `editingDirty`), actions `addDrumHit`/`removeDrumHit`/`moveDrumHit` (+ équivalents basse), `saveTranscriptionEdit`, `closeTranscriptionEditor` |
| `asaph/web/src/audio/Transcription.ts` | modèle pur batterie : `withHit`, `withoutHit`, `moved`, `toDrumsData` |
| `asaph/web/src/audio/BassLine.ts` | modèle pur basse : `withNote`, `withoutNote`, `moved(note, newTime, newMidi?)` |
| `asaph/web/src/screens/prepare/editor/TranscriptionEditorPanel.tsx` | le panneau : navigation par pages de mesures, boucle, boutons Écouter/G\|D/Enregistrer |
| `asaph/web/src/screens/prepare/editor/DrumStepGrid.tsx` | grille 16 pas × pièces ; chaque case est un `<button>` avec `aria-label` « Pièce, mesure N, pas P, ... » |
| `asaph/web/src/screens/prepare/editor/BassPianoRoll.tsx` | piano roll ; rangées MIDI de `ligne.range` ± 4 demi-tons ; cases boutons « Mi1, mesure 1, pas 1, ... » |
| `asaph/web/src/screens/prepare/editor/bars.ts` | découpage en mesures : `barsForRange`, `barWindow`, `stepsInRange`, `nearestStep` |
| `asaph/transcriber_drums_substems.py` | détection batterie par sous-stems drumsep (kick/snare/tom/hihat) — chantier 5 |

État actuel des actions d'édition dans `kitSlice.ts` (toutes bâties sur le
même moule, à conserver) :

```ts
addDrumHit: (hit) => {
  const working = get().drumsWorking
  if (!working) return
  const apres = working.withHit(hit)
  set({ drumsWorking: apres, editingDirty: true })
  apercuBatterie(get, apres)   // reprogramme le moteur si drumSource === 'kit'
},
```

---

## Chantier 1 — Annuler / Rétablir dans l'éditeur

### Pourquoi

Aujourd'hui une fausse manipulation (case cliquée par erreur, frappe glissée
au mauvais pas) n'a qu'une issue : fermer sans enregistrer et tout
recommencer. C'est le manque le plus douloureux du flux de correction.

### État à ajouter dans `KitSlice`

```ts
/** Instantanés antérieurs de la copie de travail, du plus ancien au plus récent. */
editPast: Array<Transcription | BassLine>
/** Instantanés annulés, restaurables par Rétablir. */
editFuture: Array<Transcription | BassLine>
/** La copie telle qu'ouverte ou enregistrée — la référence du « propre ». */
editOrigin: Transcription | BassLine | null
```

Un seul éditeur est ouvert à la fois (`editingKind` est `'drums' | 'bass' |
null`), donc une seule paire de piles suffit — pas une par genre.

### Comportement

- **Chaque action mutante** (`addDrumHit`, `removeDrumHit`, `moveDrumHit`,
  `addBassNote`, `removeBassNote`, `moveBassNote`, et celles des chantiers 2
  et 3) commence par empiler la copie de travail **courante** sur `editPast`
  et vider `editFuture`. Factoriser dans un petit helper interne au slice,
  sur le modèle d'`apercuBatterie` :

  ```ts
  /** Empile l'état courant avant une mutation. Plafonné : au-delà, on oublie le plus ancien. */
  function empilerHistorique(get: () => RootStore, set: SetState): void { ... }
  ```

  Plafond : 200 entrées (`shift()` au-delà). Ce sont des références, pas des
  copies — le coût mémoire est celui des tableaux `hits` partagés, négligeable.

- **`undoTranscriptionEdit()`** : ne rien faire si `editPast` est vide. Sinon
  dépiler, pousser la copie courante sur `editFuture`, poser la copie dépilée
  comme `drumsWorking` ou `bassWorking` selon `editingKind`, puis appeler
  `apercuBatterie`/`apercuBasse` avec elle (sinon la lecture continuerait de
  jouer l'état annulé). `editingDirty` devient `working !== editOrigin`
  (comparaison de références : les instances sont stables).

- **`redoTranscriptionEdit()`** : miroir exact.

- **`openDrumEditor`/`openBassEditor`** : poser `editOrigin` sur la copie
  ouverte, vider les deux piles.
- **`saveTranscriptionEdit`** : après le PUT réussi, `editOrigin` devient
  l'instance rechargée (`enregistree`), piles vidées.
- **`closeTranscriptionEditor`** : piles vidées, `editOrigin: null`.

### UI (`TranscriptionEditorPanel.tsx`)

Deux boutons dans la barre du panneau, à côté des contrôles existants :
`↶` (`aria-label="Annuler la dernière modification"`) et `↷`
(`aria-label="Rétablir"`), `disabled` quand la pile correspondante est vide
(le composant lit `editPast.length` / `editFuture.length` via
`usePlayerStore`). Style : reprendre les classes des boutons voisins du
panneau (fond `#20202d`, etc.).

Raccourcis clavier : un `useEffect` dans le panneau (il n'est monté que
lorsqu'un éditeur est ouvert) qui pose un écouteur `keydown` sur `window` :
`Ctrl/Cmd+Z` → annuler, `Ctrl/Cmd+Shift+Z` ou `Ctrl+Y` → rétablir. Ignorer si
`event.target` est un `input`/`textarea`. Nettoyer l'écouteur au démontage.
Vérifier qu'aucun autre écouteur global de l'écran Préparer n'intercepte déjà
ces touches (chercher `keydown` dans `asaph/web/src/screens/prepare/`).

### Pièges

- Ne pas empiler dans `undo`/`redo` eux-mêmes (sinon Rétablir devient
  impossible).
- Les actions mutantes font un retour anticipé quand `working` est nul : ne
  pas empiler dans ce cas non plus (empiler **après** le garde-fou).
- Après un undo, l'aperçu sonore doit refléter l'état restauré : ne pas
  oublier l'appel `apercuBatterie`/`apercuBasse`.

### Tests

- Store (`asaph/web/src/store/__tests__/`, nouveau fichier
  `historiqueEdition.test.ts`, suivre les conventions de `batterie.test.ts` :
  noms de tests en français, moteur audio moqué) : annuler restaure la copie
  précédente ; rétablir la ré-applique ; une nouvelle édition après un
  annuler vide `editFuture` ; enregistrer vide les piles ; `editingDirty`
  redevient faux quand on annule jusqu'à la copie d'origine.
- Panneau (`TranscriptionEditorPanel.test.tsx`, déjà existant) : les boutons
  appellent les actions ; ils sont désactivés piles vides.

---

## Chantier 2 — Vélocité éditable, case par case

### Pourquoi

On ne peut aujourd'hui que poser à 100 (`VELOCITE_DEFAUT`) ou retirer. Un
ghost note trop fort ne peut pas être adouci, il ne peut qu'être supprimé.

### Modèles

Ajouter à `Transcription` :

```ts
/** La même frappe, à une autre force. Le `time` d'origine est conservé tel quel. */
withVelocity(hit: DrumHit, velocity: number): Transcription
```

Implémentation : `this.withoutHit(hit).withHit({ ...hit, velocity })` —
`withHit` borne déjà la vélocité à [1, 127] et re-trie. Équivalent
`withVelocity(note, velocity)` sur `BassLine` (via `withoutNote`/`withNote`,
en conservant `time`, `duration`, `midi`).

### Store

Deux actions, sur le moule exact d'`addDrumHit` (garde-fou, historique du
chantier 1, `set`, aperçu) :

```ts
setDrumHitVelocity: (hit: DrumHit, velocity: number) => void
setBassNoteVelocity: (note: BassNote, velocity: number) => void
```

### UI

**Geste : molette sur une case occupée.** ±5 par cran (`deltaY < 0` monte),
borné [1, 127]. Le panneau ne défile pas (la grille remplit sa hauteur, voir
l'en-tête « Rien ne défile » de `DrumStepGrid.tsx`), donc un simple `onWheel`
React sur le bouton de case suffit — pas de `preventDefault` nécessaire. Sur
une case vide, la molette ne fait rien.

Après chaque cran, appeler `onAudition(piece, nouvelleVelocite)` (prop déjà
en place) : c'est l'oreille qui règle la force, pas le chiffre.

**Retour visuel.** Moduler l'intensité de la case occupée par la vélocité,
via `style={{ opacity: 0.35 + 0.65 * (hit.velocity / VELOCITE_MAX) }}` sur le
bouton (les classes de couleur existantes restent). Ajouter la vélocité à
l'`aria-label` (« ..., frappé à 104 — cliquer pour retirer ») et en `title`.

Nouvelle prop sur `DrumStepGrid` : `onSetVelocity: (hit: DrumHit, velocity:
number) => void`, câblée dans `TranscriptionEditorPanel` sur
`setDrumHitVelocity`. Miroir complet sur `BassPianoRoll` /
`setBassNoteVelocity`.

### Pièges

- **Passer l'objet `hit` reçu de la grille**, jamais un objet reconstruit
  (identité par référence, voir les règles).
- Conserver `hit.time` : la frappe ne bouge pas, elle change de force.
- La molette produit des rafales : chaque cran passe par l'historique, donc
  dix crans = dix entrées d'annulation. C'est acceptable pour commencer ;
  ne pas implémenter de fusion d'entrées sans demande explicite.
- `VELOCITE_MAX` s'importe de `../../../audio/Transcription`.

### Tests

- `Transcription.test.ts` / `BassLine.test.ts` (modèles purs) : `withVelocity`
  conserve l'instant, borne à [1, 127], marque `source: 'manual'`, ne touche
  pas les autres frappes.
- Grille : molette sur case occupée appelle `onSetVelocity` avec l'objet
  d'origine et 105 (depuis 100) ; borne atteinte à 127 ; molette sur case
  vide n'appelle rien ; l'audition part à la nouvelle vélocité.

---

## Chantier 3 — Copier / coller une mesure

### Pourquoi

Un groove se répète. Corriger soigneusement la mesure 12 puis devoir refaire
les mêmes vingt clics sur les mesures 13 à 40 est un gâchis ; copier la
mesure corrigée les économise.

### Modèles

Ajouter à `Transcription` (et miroir sur `BassLine`) :

```ts
/**
 * Recopie le contenu d'une mesure dans une autre, en remplaçant ce qui s'y
 * trouvait. Les instants sont transposés **proportionnellement** : les mesures
 * n'ont pas toutes la même durée quand le tempo respire, et un motif copié
 * doit garder sa place relative dans la mesure, pas ses écarts absolus.
 */
withBarCopied(source: [number, number], cible: [number, number]): Transcription
```

Comportement précis :

1. Si `source` et `cible` se recouvrent ou sont identiques : retourner `this`.
2. Retirer toutes les frappes dont `time ∈ [cible[0], cible[1][`.
3. Pour chaque frappe dont `time ∈ [source[0], source[1][` :
   `tRel = (time − source[0]) / (source[1] − source[0])`, nouvelle frappe à
   `cible[0] + tRel × (cible[1] − cible[0])`, même pièce, même vélocité.
4. Pour `BassLine`, la `duration` est multipliée par le rapport des durées de
   mesures ; `midi` et `velocity` inchangés.
5. Résultat trié, `source: 'manual'`.

### Store

Une action unique, qui agit sur l'éditeur ouvert :

```ts
copyBarToBar: (source: [number, number], cible: [number, number]) => void
```

Garde-fou sur `editingKind`, historique (une **seule** entrée pour tout le
collage), `set`, aperçu — le moule habituel.

### UI

Les bandes « Mesure N » vivent dans `DrumStepGrid.tsx` et `BassPianoRoll.tsx`.
L'état « presse-papiers » vit dans `TranscriptionEditorPanel` (il doit
survivre à un changement de page ◀ ▶) :

- Panneau : `const [mesureCopiee, setMesureCopiee] = useState<[number, number] | null>(null)`.
  Réinitialisé à `null` quand `editingKind` change.
- Nouvelles props des deux grilles : `copiedBar: [number, number] | null`,
  `onCopyBar: (bar: [number, number]) => void`,
  `onPasteBar: (cible: [number, number]) => void`.
- Dans la bande des numéros, chaque mesure gagne un petit bouton à côté du
  libellé : « C » (`aria-label="Copier la mesure N"`). Quand `copiedBar` est
  posé, les **autres** mesures affichent « V » (`aria-label="Coller dans la
  mesure N"`), et la mesure source est marquée visuellement (texte orange).
  Recliquer « C » sur la source annule la copie (`onCopyBar` avec la même
  plage → le panneau repasse à `null`).
- `onPasteBar` appelle `copyBarToBar(mesureCopiee, cible)` et **ne** vide pas
  le presse-papiers : coller la même mesure sur cinq suivantes doit coûter
  cinq clics, pas cinq aller-retours.

Comparer les plages par valeurs (`bar[0] === copiee[0] && bar[1] === copiee[1]`),
pas par référence : les tableaux de `barsForRange` sont recréés à chaque rendu.

### Pièges

- Le collage remplace **tout** le contenu de la mesure cible (toutes pièces
  pour la batterie, toutes notes pour la basse). C'est le comportement voulu :
  prévisible, et réparable par le chantier 1.
- Transposition proportionnelle, pas décalage absolu (tempo qui respire).
- Une frappe pile sur la borne de fin (`time === source[1]`) appartient à la
  mesure suivante : intervalles semi-ouverts `[début, fin[` partout, comme
  `countBetween`.

### Tests

- Modèles : motif recopié proportionnellement sur une mesure plus courte ;
  contenu antérieur de la cible effacé ; source intacte ; recouvrement → même
  instance ; durées de basse mises à l'échelle.
- Panneau : « C » puis « V » appelle `copyBarToBar` avec les bonnes bornes ;
  le presse-papiers survit à un changement de page ; une seule entrée
  d'historique par collage (annuler restaure d'un coup la mesure écrasée).

---

## Chantier 4 — Octave de la basse en un geste

### Pourquoi

crepe fait des sauts d'octave typiques : la bonne note, douze demi-tons trop
haut ou trop bas. Aujourd'hui il faut supprimer puis reposer. Or l'outil
existe déjà : `moveBassNote(note, newTime, newMidi)` accepte un nouveau MIDI.

### UI (`BassPianoRoll.tsx` uniquement — rien à ajouter au store ni aux modèles)

Sur une case **occupée** ayant le focus clavier (les cases sont déjà des
`<button>` focusables), `PageUp` monte la note d'une octave, `PageDown` la
descend : `onMove(note, note.time, note.midi ± 12)` — la prop `onMove` est
déjà câblée sur `moveBassNote` et passe donc par l'historique du chantier 1
automatiquement. Puis `onAudition(nouveauMidi, note.velocity)` pour juger à
l'oreille. Borner à [0, 127] ; ne rien faire hors bornes.

La grille s'étend d'elle-même : les rangées dérivent de `ligne.range` ± 4
demi-tons (`MARGE_DEMI_TONS`), recalculées à chaque rendu — une note montée
au-delà du haut actuel fait grandir la grille au rendu suivant. Ne pas
essayer de « suivre le focus » après le déplacement : la case d'origine
devient vide, c'est acceptable.

Ajouter `aria-keyshortcuts="PageUp PageDown"` sur les cases occupées, et
mentionner le geste dans l'`aria-label` serait trop verbeux — s'abstenir.

### Tests

Dans le test de la grille : `fireEvent.keyDown(case, { key: 'PageUp' })` sur
une case occupée appelle `onMove` avec le même objet note, le même instant,
`midi + 12`, et `onAudition(midi + 12, velocity)` ; sur une case vide,
n'appelle rien ; à `midi = 120`, `PageUp` ne fait rien.

---

## Chantier 5 — Deux filtres de faux positifs à la détection (Python)

### Contexte — lire avant de coder

Fichier : `asaph/transcriber_drums_substems.py`. La batterie est découpée par
drumsep en quatre sous-stems (`bombo`→kick, `redoblante`→snare, `toms`→tom,
`platillos`→hihat), chacun détecté séparément par `_frappes()` qui rend des
`(trame, niveau)` — `niveau = sqrt(énergie mel max)` dans la fenêtre
d'attaque, **comparable d'un sous-stem à l'autre** (même sr 22050, même
config mel), mais les vélocités finales sont normalisées **par pièce** dans
`_assembler` (centile par pièce). Donc : pour comparer la force entre deux
pièces, utiliser les `niveau` bruts, jamais les vélocités.

Il existe déjà un précédent : `_TOM_COINCIDENCE_S = 0.030` écarte un tom
simultané d'un kick, parce que le sous-stem de toms contient du résidu de
grosse caisse (61 % de l'énergie sous 120 Hz mesurés sur un chant sans fill).
Sa docstring est le modèle du ton attendu : le constat mesuré, le prix
assumé.

**La philosophie du fichier est explicite : mesurer avant d'écrire.** Les
deux filtres ci-dessous sont volontairement conservateurs, leurs seuils sont
des constantes documentées comme provisoires, et chaque veto est compté dans
le log pour que l'auteur puisse juger sur un chant réel.

### Filtre A — tom coïncidant avec la caisse claire

Même phénomène que le résidu de kick : la caisse claire bave dans le
sous-stem de toms. Un vrai fill de toms ne double pas la caisse claire à
l'échantillon près ; le résidu, si.

Implémentation dans `_transcrire_sous_stems` :

1. Remplacer l'ordre actuel (`sorted(SOUS_STEMS, key=lambda nom: nom != "bombo")`)
   par un ordre explicite : `["bombo", "redoblante", "toms", "platillos"]`,
   filtré aux clés présentes dans `sous_stems`. Le kick **et** la caisse
   claire doivent être connus avant les toms.
2. Collecter `trames_snare: list[int]` comme `trames_kick` l'est déjà.
3. Étendre le veto existant : un tom est écarté s'il coïncide (même fenêtre
   `_TOM_COINCIDENCE_S`) avec un kick **ou** une caisse claire.
4. Compter les vetos et les ajouter au `log.info` final.

### Filtre B — charleston fantôme sous une caisse claire

Le sous-stem `platillos` reçoit du résidu de caisse claire : chaque backbeat
y laisse une attaque, détectée comme une frappe de charleston qui n'existe
pas.

**Le piège majeur — à ne surtout pas rater** : dans ce répertoire, la
charleston **réelle** tombe sur la caisse claire en permanence (croches de
charley + caisse claire sur les temps 2 et 4 : c'est le motif le plus courant
qui soit). Un veto sur la simple coïncidence détruirait la moitié du motif de
charleston de chaque chant. Le résidu se distingue du jeu réel par sa
**faiblesse** : une frappe fantôme est bien plus faible que les frappes de
charleston typiques du même chant, et bien plus faible que la caisse claire
qui l'a produite.

Une frappe de charleston n'est donc écartée que si **les trois** conditions
tiennent :

1. elle coïncide (fenêtre `_TOM_COINCIDENCE_S`, réutilisée) avec une frappe
   de caisse claire ;
2. le `niveau` brut de cette caisse claire vaut au moins
   `_CHARLEY_VETO_RATIO = 2.0` fois le sien (comparaison inter-stems, valide
   sur les niveaux bruts — voir le contexte) ;
3. son propre `niveau` est sous `_CHARLEY_FAIBLE = 0.5` fois la **médiane**
   des niveaux de charleston du chant (comparaison intra-stem : une frappe
   normale du motif n'est jamais écartée, même sous une caisse claire forte).

La condition 3 impose un post-traitement : collecter d'abord **toutes** les
candidates de charleston (le sous-stem `platillos` est traité en dernier dans
l'ordre explicite), calculer la médiane de leurs niveaux (`numpy.median`),
puis filtrer — on ne peut pas juger « faible » au fil de l'eau. Garder les
frappes de caisse claire sous forme `list[tuple[int, float]]` (trame, niveau)
pour la condition 2.

Les deux constantes sont des module-level à côté de `_TOM_COINCIDENCE_S`,
avec une docstring qui dit le raisonnement **et** qu'elles attendent une
validation à l'oreille sur chants réels. Compter les vetos dans le log.

### Ce que ce chantier ne fait pas

- Ne pas toucher à `_frappes`, `_separer`, ni aux réglages de détection
  (`_DELTA`, `_PLANCHER`, ...).
- Ne pas modifier `transcriber.py` (la voie par bandes) : les filtres n'ont
  de sens que sur les sous-stems.
- Les transcriptions déjà en base ne changent pas ; les filtres s'appliquent
  à la prochaine détection (route de redétection, ou notebook Colab — qui
  exécute ce même module via le moteur distant ; vérifier dans
  `notebooks/Asaph_Separation_Colab.ipynb` comment le paquet y est installé
  et noter dans le message de commit que le notebook doit repartir d'un code
  à jour).

### Tests (`tests/unit/test_transcriber_drums_substems.py` — le fichier existe, suivre ses fixtures synthétiques)

- Tom coïncidant avec une caisse claire seule (sans kick) : écarté.
- Tom isolé entre deux caisses claires : conservé.
- **Backbeat réaliste** : charleston en croches à niveau constant, caisse
  claire forte sur 2 et 4 → aucune frappe de charleston écartée (le test qui
  protège du piège majeur).
- Charleston faible (niveau ≪ médiane) pile sous une caisse claire forte :
  écartée.
- Charleston faible mais **sans** caisse claire simultanée : conservée (un
  vrai ghost de charley existe).

---

## Phase 2 — à ne pas commencer sans validation de l'auteur

Consignés ici pour que la direction soit claire, mais **hors périmètre** :

**Confiance par frappe.** Faire remonter la force d'attaque relative comme
confiance par frappe (4ᵉ élément optionnel de chaque `hit` du JSON — le
parseur frontend actuel tolère déjà des éléments surnuméraires : il ne lit
que les trois premiers) et teinter les cases douteuses dans la grille pour
guider l'oreille. Demande une décision de contrat serveur.

**Export MIDI.** Un bouton dans l'éditeur qui sérialise la copie de travail
en fichier `.mid` (écriture SMF à la main, ~100 lignes, pas de dépendance).
Utile pour DAW et partage, sans urgence.

---

## Définition de fini, par chantier

1. `tsc`, `eslint`, `vitest run` propres (frontend) ou `pytest` propre
   (Python) — les deux erreurs de teardown préexistantes exceptées.
2. Tests nouveaux écrits **avec** la fonctionnalité, en français, dans les
   fichiers indiqués.
3. Puce dans `docs/CHANGELOG.md`.
4. Commit local, pas de push.
5. Aucun changement hors du périmètre listé — en particulier ni
   `AudioEngine.pause`, ni les chemins d'aperçu au clic, ni la sérialisation
   `toDrumsData`/PUT existante.
