# Les paroles dans Asaph

> **Lot 10 — implémenté.** Ce document décrit le modèle de données, les deux
> surfaces d'affichage et les décisions qui les gouvernent. Il ne décrit aucune
> IA : la production automatique des paroles est explicitement hors périmètre,
> et la section [Ce qu'on ne fait pas](#ce-quon-ne-fait-pas-et-pourquoi) dit
> pourquoi.

---

## 1. Le piège du téléprompteur

Le réflexe, quand on parle de paroles synchronisées, c'est le fichier `.lrc` :
des horodatages, du texte, et un défilement piloté par la position de lecture.
C'est ce que fait tout le monde, et c'est **faux ici**.

`SectionGrid.tsx` le dit dès son entête : *« le worship spontané ne se déroule
pas dans l'ordre »*. Asaph est un lecteur non-linéaire. On saute au refrain, on
boucle un pont trois fois, on revient au premier couplet parce que l'assemblée
est entrée dans le chant. Un texte piloté par `currentTime` se désynchronise à
la première boucle et devient un mensonge affiché en grand — exactement au
moment où Samuel a le plus besoin d'y croire.

**Les paroles n'appartiennent pas à la timeline. Elles appartiennent aux
sections.** Le modèle `SongSection` existe depuis le premier jour, la
navigation quantifiée depuis le Lot 5 : la structure sur laquelle accrocher le
texte est déjà là, et elle est déjà celle que l'utilisateur manipule. Boucler
un pont ne pose alors plus aucun problème — le bloc reste affiché, il n'a
jamais eu de raison de bouger.

L'horodatage ligne par ligne n'est pas abandonné pour autant : il devient un
**raffinement optionnel à l'intérieur d'un bloc**, utile pour surligner la
ligne en cours quand le chant se déroule normalement, et simplement inerte
quand on saute.

---

## 2. Le modèle de données

### 2.1 Un bloc, plusieurs sections

Le premier choix structurant : le texte ne vit **pas** à l'intérieur de
`SongSection`. Un chant de louange répète son refrain trois fois ; s'il vivait
dans la section, le texte serait dupliqué trois fois, et corriger une faute de
frappe en corrigerait une sur trois.

Les blocs sont donc les unités de texte, et ce sont eux qui désignent les
sections où on les chante.

```python
class LyricLine(BaseModel):
    """Une ligne chantée. Le reste est décoration."""

    text: str
    #: Ligne d'accords ChordPro, conservée à l'import pour ne rien perdre.
    #: Rien ne l'affiche encore — voir « Ce qu'on ne fait pas ».
    chords: str | None = None
    #: Horodatage absolu en secondes, quand il vient d'un `.lrc`. Sert au
    #: surlignage de la ligne courante ; son absence ne coûte que ça.
    at: float | None = None


class LyricBlock(BaseModel):
    id: str = Field(default_factory=_uuid)
    #: L'étiquette d'origine du texte : « Couplet 1 », « Refrain », « Pont ».
    #: Distincte du libellé de la section, qui peut valoir « Section C ».
    label: str = ""
    lines: list[LyricLine] = Field(default_factory=list)
    #: Les sections où ce bloc se chante. Vide = pas encore rattaché ; le texte
    #: existe et s'édite, il ne s'affiche simplement nulle part en scène.
    section_ids: list[str] = Field(default_factory=list)
    #: Vrai quand le rattachement vient d'un pari de l'import et non d'un choix.
    suppose: bool = False
```

`suppose` mérite un mot. L'import devine, et il devine souvent juste — mais un
rattachement deviné et un rattachement voulu ne valent pas la même chose, et
l'éditeur doit pouvoir le dire. Le drapeau tombe dès qu'un humain touche au
rattachement : y avoir mis la main, c'est l'avoir confirmé.

`Song` gagne un champ, sur le modèle exact de `cues` et `sections` :

```python
lyrics: list[LyricBlock] = Field(default_factory=list)
```

Trois propriétés tombent de ce choix, et ce sont elles qui le justifient :

**Un chant peut avoir des paroles avant d'avoir des sections.** Un chant importé
en pack de stems, ou dont la détection de sections a échoué, accepte quand même
son texte. Rien n'est perdu en attendant.

**Redétecter les sections ne détruit pas le texte.**
`POST /songs/{id}/sections/redetect` remplace toutes les sections et donc tous
leurs identifiants. Si le rattachement vivait côté section, il partirait avec
elles. Ici, les `section_ids` deviennent orphelins : les blocs ne s'affichent
plus en scène jusqu'à ce qu'on les raccroche, mais le texte est intact. C'est
une dégradation, pas une perte — l'esprit du principe P1.

**Le refrain ne s'écrit qu'une fois.**

### 2.2 Persistance

Migration `v008_lyrics.py`, dans le moule de [`v004_band_cues.py`](../asaph/db/migrations/v004_band_cues.py) :

```sql
ALTER TABLE songs ADD COLUMN lyrics TEXT NOT NULL DEFAULT '[]';
```

`SongRepository` gagne `update_lyrics()` et une ligne dans `_row_to_song()`,
strictement calquées sur `update_cues()`. Aucune autre couche du backend n'est
touchée.

### 2.3 Surface HTTP

| Méthode | Route | Rôle |
|---|---|---|
| `PUT` | `/songs/{song_id}/lyrics` | Remplace tous les blocs. L'éditeur envoie l'état complet. |
| `POST` | `/songs/{song_id}/lyrics/import` | Reçoit un fichier, le convertit en blocs, les renvoie **sans les enregistrer**. |

Le second point mérite un mot. L'import **ne persiste rien** : il analyse et
propose. Un analyseur de `.txt` se trompe forcément quelque part ; il ne doit
pas écraser silencieusement un texte déjà saisi.

C'est l'éditeur qui décide de la suite, et il en décide de la façon la moins
destructrice possible : **les blocs proposés s'ajoutent aux blocs existants**
plutôt que de les remplacer. Supprimer un bloc qu'on ne voulait pas garder est
un geste réversible ; retrouver un texte effacé ne l'est pas.

Côté client, `api/client.ts` gagne `updateLyrics()` et `importLyrics()`. Le
`PUT` passe par `ecrire()`, donc par la file de réécriture hors ligne, comme
toutes les autres écritures depuis le Lot 8.

---

## 3. Écrire les paroles — écran PRÉPARER

Tout ce qui demande de la réflexion vit ici (P2). L'éditeur est un panneau
repliable sous la forme d'onde, voisin de
[`CueEditor.tsx`](../asaph/web/src/screens/prepare/CueEditor.tsx) et bâti sur le
même patron.

```
┌─ Paroles ───────────────────────────────────── [Importer un fichier] ─┐
│                                                                        │
│  ┌────────────────────┐  Couplet 1                    → Section A  ▾  │
│  │ Quand je vois ta   │                                                │
│  │ main sur ma vie    │  [ zone de texte, une ligne = une ligne ]      │
│  │ …                  │                                                │
│  └────────────────────┘                                                │
│                                                                        │
│  ┌────────────────────┐  Refrain          → Section B, Section D  ▾   │
│  │ Tu es le Dieu qui  │                                                │
│  │ relève             │                                                │
│  └────────────────────┘                                                │
│                                                                        │
│  [+ Bloc]                                                              │
└────────────────────────────────────────────────────────────────────────┘
```

Un bloc = une zone de texte libre, une étiquette, et un sélecteur multiple des
sections où il se chante. Rien de plus. Pas de glisser-déposer : un chant a
quatre à six blocs, un sélecteur suffit et se teste.

### 3.1 Formats d'import

| Format | Source typique | Ce qu'on en tire |
|---|---|---|
| `.txt` | Copier-coller des slides de l'église | Blocs séparés par une ligne vide. Étiquette lue si la première ligne ressemble à `Couplet 2`, `[Chorus]`, `Pont :`. |
| `.lrc` | Fichier de karaoké trouvé en ligne | Lignes horodatées → `at` rempli. Le découpage en blocs suit les silences de plus de quatre secondes. |
| `.cho`, `.pro`, `.chordpro` | OnSong, SongSelect, Ultimate Guitar | Directives `{soc}`/`{eoc}`/`{sov}` → blocs et étiquettes. Accords entre crochets extraits vers `chords`. |

L'analyseur vit dans `asaph/services/lyrics_import.py` — Python pur, aucune
dépendance nouvelle, aucun accès disque en dehors du fichier reçu. C'est le
genre de code qui se teste exhaustivement à peu de frais, et il le sera.

### 3.2 Rattachement automatique, et son honnêteté

À l'import, Asaph tente d'accrocher chaque bloc à une section, dans cet ordre :

1. **Par étiquette normalisée.** `Refrain`, `Chorus`, `REFRAIN 2` appartiennent
   à la même famille ; si une section porte un libellé de la même famille, on
   accroche.
2. **Par ordre d'apparition**, à défaut. Le nᵉ bloc va à la nᵉ section.

Il faut dire ce que ça vaut. La détection automatique de sections produit
souvent des libellés comme « Section A », qui n'appartiennent à aucune famille :
l'étape 1 échoue alors sur tout le chant, et l'étape 2 fait ce qu'elle peut. Le
rattachement automatique est **un gain de temps, pas une vérité**. L'éditeur
est la vérité, et l'interface ne doit jamais laisser croire l'inverse — les
blocs rattachés par ordre sont marqués comme tels jusqu'à ce qu'on les confirme.

---

## 4. Lire les paroles — écran JOUER

L'écran de scène a un budget fermé (P4) : *aucun ajout sans suppression
compensatoire*. La règle est gardée par
[`playBudget.test.ts`](../asaph/web/src/screens/__tests__/playBudget.test.ts),
qui interdit par lecture du source les fenêtres modales, les champs de saisie,
les menus déroulants, les infobulles et le défilement horizontal.

**Rien n'est ajouté. Un élément existant est enrichi, et un emplacement existant
gagne un second état.**

### 4.1 Les pastilles deviennent des amorces

Chaque tuile de `SectionGrid` affiche son libellé **et la première ligne de son
bloc** :

```
┌──────────────────────┐   ┌──────────────────────┐
│      COUPLET 2       │   │       REFRAIN        │
│ « Quand je vois ta   │   │ « Tu es le Dieu qui  │
│   main sur ma vie… » │   │   relève… »          │
└──────────────────────┘   └──────────────────────┘
```

Samuel ne navigue plus par « COUPLET 2 » — une étiquette qu'il faut décoder pour
se rappeler de quoi elle parle — mais **par les mots qu'il va chanter**. C'est
un gain franc sur la navigation elle-même, et le nombre d'éléments à l'écran ne
bouge pas d'un.

Coût de mise en œuvre : une dizaine de lignes dans `SectionGrid.tsx`, un
sélecteur `paroleDeSection(sectionId)` dans le store, et la hauteur minimale de
la tuile qui passe de 88 à 104 px. Un chant sans paroles rend exactement la
grille d'aujourd'hui.

### 4.2 Le texte en grand, sans un seul contrôle de plus

Pour un chant qu'on ne connaît pas par cœur, l'amorce ne suffit pas. La grille
se partage alors en deux zones :

```
┌────────────────────────────────────────────────┐
│                                                │
│    Tu es le Dieu qui relève                    │  ← zone de texte, non
│    Celui qui restaure mon âme                  │    cliquable, la section
│    Je n'ai plus peur du lendemain              │    courante en grand
│                                                │
├────────────────────────────────────────────────┤
│ [COUPLET 1] [REFRAIN] [COUPLET 2] [PONT] […]  │  ← les mêmes tuiles,
└────────────────────────────────────────────────┘    réduites au libellé
```

La zone de texte **n'est pas interactive** : aucun bouton, aucun geste, aucun
`data-testid="play-target"`. Les tuiles restent les seules cibles tactiles, en
même nombre, à la même taille minimale de 64 px. Le budget compte des gestes ;
il n'en gagne aucun.

**Et le choix du mode ne se fait pas en scène.** Un réglage global dans
PRÉPARER → Réglages → Affichage :

| Valeur | Effet |
|---|---|
| `amorces` (défaut) | Section 4.1 seule. |
| `plein` | Section 4.2. |
| `aucune` | La grille d'avant le Lot 10, à l'identique. |

Une réserve, découverte à l'implémentation : le réglage est **global**, alors
qu'avoir des paroles est une propriété **du chant**. `plein` ne s'applique donc
qu'aux chants qui en ont ; sur les autres la grille reprend toute la place. Sans
ce repli, un seul chant sans texte dans le setlist écraserait la grille pour
afficher un vide — et punirait tout le culte pour un oubli de saisie.

JOUER ne gagne donc aucune bascule, aucun menu, aucun appui long
supplémentaire. C'est P2 appliqué à la lettre : la décision se prend le samedi
soir, l'écran du dimanche ne fait que l'appliquer.

### 4.3 L'amorce dans le décompte

Un troisième endroit s'est imposé après coup, et il n'est pas sur JOUER : le
décompte flottant de PRÉPARER (`CueNotification`), qui s'arme quatre secondes
avant chaque frontière de section.

```
┌──────────────────────────────┐
│         COUPLET 2            │
│              3               │
│  Quand je vois ta main       │  ← à la place du libellé « Section »
│  sur ma vie                  │
└──────────────────────────────┘
```

C'est l'instant exact où l'information sert. Trois secondes avant d'attaquer,
savoir qu'on entre dans « COUPLET 2 » vaut moins que lire le premier vers.

Deux choix méritent d'être notés. L'amorce **remplace** le libellé « Section »
au lieu de s'y ajouter : le nom de la section est déjà en gras au-dessus, et une
pastille qui grandit sous l'œil de quelqu'un qui chante est un défaut. Et le
décompte d'un **repère manuel** ne change pas — un repère n'est rattaché à
aucune section, donc rien ne dit quel texte serait le bon, et deviner y
afficherait le mauvais couplet.

Le réglage `aucune` vaut ici aussi : il porte sur les paroles, pas sur un écran.

### 4.4 Les paroles sur les formes d'onde

Troisième surface, elle aussi dans PRÉPARER, et elle aussi facultative
(Réglages → Général → Paroles → « Sur les formes d'onde », éteinte par défaut).

```
        ┌── section en cours ──┐┌─ la suivante ─┐
DRM ────┤ Quand je vois ta     ││ Tu es le Dieu ├──────────────
BSS ────┤ main sur ma vie      ││ qui relève    ├──────────────
GTR ────┤                      ││               ├──────────────
        └──────────────────────┘└───────────────┘
             blanc, opaque         plus pâle
```

**Deux sections, jamais plus.** Recouvrir la piste entière de texte la rendrait
illisible comme forme d'onde *et* comme paroles, et le reste du chant n'a
aucune raison d'être lu maintenant. La suivante est là parce que c'est celle
qu'on prépare ; elle est plus pâle pour qu'aucun regard ne s'y trompe.

**« La suivante » est celle qui va réellement se jouer.** `sectionSuivante()`
donne la priorité au saut armé sur l'ordre du fichier : c'est justement le saut
qui rend Asaph non-linéaire, et annoncer la section d'après dans le temps alors
qu'on va sauter ailleurs serait un mensonge au pire moment. Une section bouclée
sur elle-même n'est peinte qu'une fois.

Deux détails qui ne sont pas cosmétiques :

- **Rien n'intercepte le clic.** La forme d'onde reste un outil de découpage :
  on continue de piquer une position et d'armer une section à travers le texte.
- **Une section trop étroite ne reçoit rien.** Quatre secondes dans un chant de
  six minutes font vingt pixels, et vingt pixels ne portent pas un vers — ils
  portent une lettre suivie de points de suspension, ce qui est pire que le
  silence. Le calque mesure donc sa largeur réelle (`ResizeObserver`) et se tait
  en dessous de 56 px. Là où il écrit, le texte revient à la ligne plutôt que
  d'être tronqué : la place manque en largeur, pas en hauteur.

La mesure passe par une **ref-fonction** et non par un `useEffect` : le calque
n'existe pas tant que la durée du chant est inconnue, et un effet dépendant du
seul réglage ne se rejouerait pas au moment où il apparaît. La largeur resterait
à zéro et rien ne s'afficherait jamais — sur un chargement lent, c'est-à-dire
toujours en conditions réelles.

### 4.5 Un piège d'implémentation, pour mémoire

Les lignes vides sont filtrées à l'affichage, et le rang de la ligne courante
indexe la liste **filtrée**. Filtrer aux deux bouts — dans le calcul et dans le
rendu — paraît anodin et décale le surlignage d'autant de lignes vides que le
bloc en contient. Le filtrage se fait donc une seule fois, dans `useLyrics`, qui
expose directement les lignes à afficher plutôt que le bloc brut.

### 4.6 Fichiers

| Fichier | Rôle |
|---|---|
| `screens/play/LyricsPanel.tsx` | La zone de texte du mode `plein` |
| `screens/play/useLyrics.ts` | Lignes de la section, ligne courante |
| `screens/prepare/CueNotification.tsx` | L'amorce dans le décompte |
| `screens/prepare/LyricsEditor.tsx` | Le panneau de saisie et l'import |
| `screens/prepare/lyrics/BlocParoles.tsx` | Un bloc en cours d'édition |
| `services/lyrics_import.py` | Les trois analyseurs et le rattachement |

Le plafond de 90 lignes sous `play/` vient de l'architecture cible du Lot 3, et
tient sans effort : ces deux fichiers n'ont ni état ni effet.

---

## 5. Lire les paroles — le téléphone

C'est la surface qui demande de révoquer une décision écrite, et il faut le
faire explicitement plutôt que par omission.

[`telecommande.ts`](../asaph/web/src/audio/telecommande.ts) dit aujourd'hui de
`EtatPublie` : *« Volontairement pauvre […] La télécommande n'est pas un second
écran de scène — c'est quatre boutons et de quoi savoir qu'on appuie au bon
endroit. »*

**Cette phrase change.** Pas la conception dont elle découle : les quatre
touches restent quatre, à leur taille, à leur place, et rien n'en est retiré.
Ce qui change, c'est à qui le téléphone s'adresse. Il a été conçu pour Samuel
qui commande depuis l'ampli ; il devient aussi l'écran du **chanteur ou du
choriste**, pour qui les paroles dans la main valent plus que n'importe quel
grand écran mal placé dans la salle.

### 5.1 Le protocole

`EtatPublie` gagne un champ, et un seul :

```ts
export interface EtatPublie {
  chant: string | null
  section: string | null
  lecture: boolean
  doux: boolean
  boucle: boolean
  pad: boolean
  /** Les lignes de la section courante, ou `null` si le chant n'a pas de paroles. */
  paroles: string[] | null
}
```

C'est **la seule voie possible**, et c'est une bonne nouvelle. Le budget de la
page `/remote`, gardé par
[`budget.test.ts`](../asaph/web/src/remote/__tests__/budget.test.ts), interdit à
`src/remote/` d'importer quoi que ce soit de l'application hors
`audio/RemoteLink` et `audio/telecommande`. Le texte ne peut donc pas être allé
chercher par une requête : il arrive par l'état publié, ou il n'arrive pas. La
contrainte force la bonne architecture.

### 5.2 Le coût réseau, chiffré

`photographier()` est appelé à chaque changement du store — donc soixante fois
par seconde pendant la lecture, `currentTime` avançant. Mais
[`remoteSlice.ts`](../asaph/web/src/store/remoteSlice.ts) compare une empreinte
`JSON.stringify` avant d'émettre :

```ts
const empreinte = JSON.stringify(etat)
if (empreinte === publiee) return
```

`paroles` ne change qu'au changement de section. **Le nombre de messages émis
sur le Wi-Fi de la salle reste donc exactement le même qu'aujourd'hui.** Seul
le coût du `JSON.stringify` de comparaison augmente : d'environ 120 octets à
environ 400 pour une section de huit lignes, soixante fois par seconde. C'est
négligeable, et c'est mesuré plutôt qu'espéré.

### 5.3 L'écran

La zone de texte s'insère entre l'entête et la grille des touches, occupe la
place disponible, et défile verticalement quand la section est longue. Les
quatre touches restent ancrées en bas, à taille fixe : on doit pouvoir appuyer
sans regarder, même au milieu d'un texte.

Aucun cinquième bouton, aucune bascule. Quand `paroles` vaut `null`, la zone
disparaît et la page redevient celle d'aujourd'hui, au pixel près.

---

## 6. Ce que les tests gardent

Quelques affirmations de ce document seraient invérifiables sans eux, et se
dilueraient donc en trois mois. Elles sont exécutables.

| Affirmation | Où |
|---|---|
| L'import n'écrit rien — il propose | `test_lyrics_routes.py::test_n_enregistre_rien`, `paroles.test.ts` |
| Le texte survit à une redétection de sections | `test_song_repo.py::test_les_paroles_survivent_a_une_redetection_de_sections` |
| Le repli par ordre ne se déclenche jamais partiellement | `test_lyrics_import.py` |
| Le mode `plein` n'ajoute aucune cible tactile | `PlayLyrics.test.tsx` |
| Les paroles n'ajoutent aucun message WebSocket | `telecommande.test.ts` |
| Le décompte d'un repère manuel ne devine aucun texte | `CueNotification.test.tsx` |
| Le calque ne recouvre que la section jouée et la suivante | `LyricsOverlay.test.tsx` |
| Un saut armé fait autorité sur l'ordre du fichier | `paroles.test.ts::sectionSuivante` |
| Aucun bloc de l'éditeur n'est inatteignable | `LyricsEditor.test.tsx` |

Le budget fermé de JOUER reste gardé par `playBudget.test.ts` et celui de
`/remote` par `budget.test.ts` : ni l'un ni l'autre n'a eu besoin d'être
assoupli, ce qui est la meilleure preuve que rien n'a été ajouté à ces écrans.

**Compte final** : 62 tests backend, 55 tests frontend.

---

## Ce qu'on ne fait pas, et pourquoi

**La projection pour l'assemblée.** C'est le plus gros levier produit du sujet —
une fenêtre secondaire sur le vidéoprojecteur remplacerait ProPresenter ou des
slides PowerPoint, et ferait passer Asaph de « lecteur de stems » à « poste de
louange ». Mais c'est un autre produit, avec ses propres exigences (typographie
de scène, transitions, gestion du second écran, page de garde, versets), et le
mélanger à celui-ci diluerait les deux. Le modèle de données décrit ici le
prépare sans le préjuger : un bloc rattaché à une section est exactement ce
qu'une fenêtre de projection consommerait. À traiter comme un Lot 11 séparé.

**L'alignement et la transcription automatiques.** Asaph dispose du stem
`vocals` isolé à la fin de chaque import, ce qui est un avantage décisif :
aligner un texte connu sur une piste vocale nue est incomparablement plus fiable
que sur un mixdown, et personne d'autre dans ce domaine n'a cette matière sous
la main. C'est donc une suite naturelle — un extra optionnel `[alignment]`
installé à la demande par le mécanisme de
[`core/engine.py`](../asaph/core/engine.py), un job de plus dans la file du
Lot 6, `test_no_heavy_imports.py` toujours vert. Mais **une église a presque
toujours déjà son texte**, et l'alignement ne fait alors gagner que des
horodatages dont le modèle par sections se passe. Le rapport valeur/poids ne
justifie pas de le mettre avant le socle.

**L'affichage des accords.** ChordPro les apporte, `LyricLine.chords` les
conserve — refuser de les stocker rendrait l'import destructeur, ce qui serait
absurde. Mais les afficher correctement demande un alignement colonne par
colonne au-dessus des syllabes, une police à chasse fixe, et une réponse à la
question de la transposition. Trois problèmes qui n'ont rien à voir avec les
paroles. La donnée est là le jour où on voudra les traiter.
