# Décharger les tâches lourdes sur Google Colab

État au 12 août 2026. Machine de référence : 4 cœurs, 7,1 Go de RAM, pas de GPU
NVIDIA (voir la note mémoire du projet).

## 1. Ce qui est lourd, et pourquoi

Trois traitements se disputent la machine au moment d'ajouter un chant.

| Traitement | Où il vit | Coût | Verdict |
|---|---|---|---|
| Séparation (BS-RoFormer + HTDemucs 6s) | `stem_separator.separate` | Dominant. Sans `--segment`, 4–5 Go de RSS et un OOM global du noyau ; bridé, il tient mais s'étale | **À déporter** |
| Analyse (BPM, tonalité, sections, grille) | `audio_analyzer` via `stem_import._mesurer` | Modéré : librosa sur un mixage de quatre minutes | Reste local, mais déportable (§5) |
| Transcriptions batterie et basse | `transcription_service` | Modéré, et dépend de la grille rendue par l'analyse | Reste local |

Seule la séparation justifie à elle seule un GPU distant. C'est aussi la seule
qui a fait tomber la machine.

## 2. Ce qui existe déjà

Le chemin est **entièrement construit**, dans les deux sens :

- `notebooks/Asaph_Separation_Colab.ipynb` rejoue le pipeline d'Asaph sur GPU
  Colab (BS-RoFormer pour la voix, HTDemucs 6s sur l'instrumental restant),
  convertit en FLAC et produit un ZIP à plat de six pistes ;
- côté application, `POST /songs/import-stems` → `services/stem_import.py`
  avale ce ZIP sans jamais toucher au séparateur. C'est le point important :
  l'import de pack **n'exige pas l'extra `[separation]`**, donc pas les 2,5 Go
  de torch.

Les noms de fichiers du notebook (`vocals`, `drums`, `bass`, `guitar`, `piano`,
`other`) correspondent bien à `core.stem_mapping.CANONICAL_STEMS` — vérifié, le
classement à l'import tombera juste.

Le notebook exclut délibérément le mixage d'origine de l'archive : `stem_import`
resomme les six pistes lui-même. L'y joindre ferait compter chaque instrument
deux fois et rendrait les faders apparemment inertes.

**Réserve :** ce notebook n'est pas commité (`?? notebooks/…`), n'est cité nulle
part dans `docs/`, et n'apparaît pas dans l'interface. Il n'a pas non plus été
exécuté de bout en bout à ma connaissance. Tant que ces trois points tiennent,
la capacité existe sur le disque mais pas dans le produit.

## 3. Les quatre façons de brancher Colab

### a. Aller-retour manuel par ZIP — *ce qui est en place*

On dépose les fichiers dans le notebook, on récupère l'archive, on l'importe
dans Asaph. Aucune infrastructure, conforme aux conditions d'usage de Colab,
fonctionne le jour où on en a besoin. Le prix est un geste humain par lot de
chants — acceptable quand on prépare un répertoire par sessions, pénible si on
importe un chant à la fois.

### b. Google Drive comme boîte aux lettres

Colab monte Drive nativement (`google.colab.drive`). Le notebook écrirait ses
archives dans un dossier partagé, la machine locale les récupérerait par
`rclone` ou le client Drive, et Asaph pourrait surveiller ce dossier. Cela
supprime le téléversement et le téléchargement manuels, et rend le traitement
par lot indolore : on remplit le dossier d'entrée dans la semaine, on lance le
notebook une fois.

Coût : un dossier Drive à tenir, la place que prennent des FLAC six pistes, et
un peu de code côté Asaph si l'on veut la surveillance automatique. C'est la
seule des quatre options qui améliore vraiment l'ergonomie sans rien renier.

### c. Colab comme moteur distant (tunnel) — **à écarter**

L'architecture s'y prêterait : `core/engine.py` a déjà une couture de
délégation (`should_delegate()` / `call()`), et il suffirait en apparence de
remplacer son transport. Mais ce transport est aujourd'hui un sous-processus
local qui échange du JSON sur stdout : le rendre distant n'est pas un
changement de paramètre, c'est un protocole à écrire, avec authentification,
reprise et progression.

Surtout, l'usage est proscrit. Les conditions d'utilisation de Colab
interdisent explicitement de s'en servir comme d'une machine pilotée à distance
(shells SSH, bureau distant, proxys, tunnels) ; ngrok ou cloudflared tombent
dedans. S'y ajoutent des raisons pratiques qui suffiraient seules : la session
meurt après quelques dizaines de minutes d'inactivité, est coupée au bout de
douze heures au mieux, et l'attribution d'un GPU n'est jamais garantie sur le
palier gratuit. On ne bâtit pas une fonctionnalité de produit là-dessus.

### d. Un vrai hébergeur de calcul, si le ZIP devient pesant

Si le besoin passe de « quelques chants par semaine » à « un service », Colab
n'est plus le bon outil, quel que soit le montage. Les candidats sont Modal ou
RunPod (facturés à la seconde de GPU, exposent une vraie API, donc un vrai
`engine` distant possible), ou un Space Hugging Face pour un usage plus
artisanal. Kaggle offre un quota GPU hebdomadaire confortable avec le même
schéma de notebook que Colab, et constitue une roue de secours quand Colab
refuse un GPU.

## 4. Ce que Colab ne changera pas

Même avec un carnet, la machine locale fait encore : la somme des six pistes en
mixage de référence, la mesure de la durée par ffprobe, et la compression des
stems en Opus. C'est peu, et rien là-dedans ne demande l'extra `[separation]`.

Sans carnet, en revanche, elle refait tout : l'analyse librosa et les deux
transcriptions. Et si l'extra n'est pas installé, elle ne les fait pas du tout —
le chant arrive alors **sans BPM, sans tonalité, sans sections ni grille, et
sans rien à rejouer**. Le code le prévoit et le journalise, c'est un choix
assumé, pas un bug. C'est précisément ce trou que le carnet vient combler.

## 5. Le carnet : analyse et transcriptions dans l'archive — *fait*

Le GPU de Colab est déjà payé pendant qu'il sépare ; la machine y a aussi douze
gigaoctets de RAM et librosa installé de toute façon. Le notebook calcule donc
sur place le tempo, la tonalité, les sections, la grille rythmique, puis
transcrit la batterie et la basse — filet d'accords compris — et range le tout
dans un `asaph.json` glissé dans le ZIP. `core/sidecar.py` définit ce carnet,
l'écrit d'un côté (`construire`) et le relit de l'autre (`lire`).

**L'effet dépasse la vitesse.** C'est le seul moyen pour qu'un poste **sans**
l'extra `[separation]` obtienne un chant complet. Avant le carnet, l'import de
pack lui donnait un chant jouable mais aveugle : pas de BPM, pas de grille, et
ni batterie ni basse à rejouer — `transcribe_drums`, `transcribe_bass` et
`bass_notes_from_chords` viennent tous du même extra, et leur absence était
silencieuse puisque ces fonctions sont écrites pour ne jamais lever.

**Colab est le meilleur endroit où les calculer, pas seulement un endroit
commode.** La transcription veut la sortie directe du séparateur : le Lot C a
mesuré qu'un Opus 128 kbit/s détruit 15,5 % des notes de basse et en invente
181 autres. Juste après la séparation, sur le WAV et avant tout emballage, on
est exactement là où il faut être.

Trois décisions valent d'être connues :

- **La durée n'est jamais reprise du carnet.** C'est la seule mesure dont
  dépend la jouabilité du chant, `probe_duration` la donne pour rien, et elle
  se lit sur les fichiers qu'on vient d'écrire plutôt que sur la parole d'un
  tiers. Tout le reste est du confort, qu'on accepte sur parole.
- **Une correction manuelle gagne toujours.** `poser_transcription` applique la
  même garde que la détection locale : le carnet vient d'ailleurs et ne peut
  rien savoir des heures passées dans l'éditeur.
- **Un carnet illisible ne coûte pas l'import.** Version inconnue — y compris
  plus récente —, JSON cassé, grille absurde : on garde ce qui se valide, on
  jette le reste, et l'import recalcule ce qui manque s'il en a les moyens.

**Ce que le déport ne lave pas : la licence.** Si la route `crepe_notes` est
retenue, la faire tourner sur Colab ne change rien au fait que `madmom` est en
CC BY-NC-SA et que son résultat serait livré dans le produit. Voir le TODO de
`pyproject.toml` sur l'extra `bass_crepe`.

**Dépendance nouvelle du notebook :** il installe désormais Asaph lui-même
depuis GitHub et appelle `core.sidecar`, plutôt que de recopier les
algorithmes. La branche référencée dans la cellule d'installation doit donc
être poussée pour que le notebook tourne.

## 5 bis. Ce qui ne passe pas par Colab, et n'a pas à y passer

Le **kit de batterie** (`scripts/generer_kit.py`) synthétise ses échantillons
dans `asaph/web/public/kits/asaph/`, une fois, de façon déterministe, et
`KitEngine` les joue côté navigateur. Il ne dépend d'aucun chant et ne traverse
jamais la chaîne d'import : aucun rapport avec le déport GPU, ni maintenant ni
plus tard.

## 6. Recommandation

1. **Pousser la branche** que référence la cellule d'installation du notebook :
   sans elle, `pip install git+…` échoue et rien ne tourne.
2. **Exécuter le notebook une fois de bout en bout** sur un chant réel, importer
   le ZIP produit, et vérifier le mixeur, le BPM et les deux transcriptions.
   Rien d'autre ne prouve que la boucle se referme. Le carnet est testé des deux
   côtés — `tests/unit/core/test_sidecar.py` pour la lecture,
   `tests/e2e/test_stem_import.py` pour le parcours — mais aucun test ne fait
   tourner Colab.
3. **Citer le notebook** depuis l'écran d'import, avec la phrase qui compte :
   *choisir « importer un pack de stems », pas « ajouter un chant »* — le second
   relancerait une séparation locale, exactement ce qu'on cherchait à éviter.
4. Garder l'aller-retour manuel (a) tant qu'il ne pèse pas ; passer par Drive
   (b) le jour où l'on prépare des lots.
5. Ne pas brancher Asaph sur Colab par tunnel, ni maintenant ni plus tard.
