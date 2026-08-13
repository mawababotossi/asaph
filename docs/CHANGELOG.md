# Changelog - Asaph

## [non publié] — Corriger la batterie en l'écoutant

L'éditeur de correction montrait **une mesure**, dans un cadre qui défilait. Or
une frappe déplacée ne se juge pas seule : elle se juge contre le motif qui
l'entoure, et une phrase de batterie en fait rarement moins de quatre.

### ✨ Ajouté
- **Chaque frappe et chaque note disent à quel point les croire.** La
  détection savait déjà de quoi elle doutait, elle le gardait pour elle : la
  voie par sous-stems mesure chaque frappe contre le plancher qui a failli
  l'écarter, la voie `crepe_notes` recueille la confiance que CREPE calcule
  déjà pour chaque instant de la note — un signal qui était jeté après usage.
  Les deux ressortent désormais dans la transcription, entre 0 et 1 : de quoi
  guider l'oreille vers les frappes à vérifier d'abord dans l'éditeur de
  correction, au lieu de réécouter tout le chant. Les voies historiques (par
  bandes, `pyin`) n'ont pas ce signal et ne changent pas d'un octet ; les
  seuils de conversion sont provisoires, à juger sur des chants réels.
- **L'éditeur montre où la détection doutait.** Les frappes et les notes dont
  la confiance est basse portent un liseré blanc en pointillés — lisible sur
  l'orange de la batterie comme sur l'émeraude de la basse, et sans avoir à
  percevoir les couleurs — et la barre d'outils compte les cases douteuses sur
  la transcription entière, pas seulement la page affichée : on sait s'il
  reste des endroits à écouter plus loin. Le doute s'éteint au premier geste :
  doser une nuance, déplacer une frappe ou coller une mesure, c'est trancher,
  et la case redevient pleine. Il survit en revanche à l'enregistrement — sans
  quoi sauvegarder une page corrigée aurait éteint les liserés de toutes les
  pages pas encore écoutées. Les transcriptions antérieures à ce signal ne
  montrent rien du tout : le silence est l'état normal, pas une anomalie.
- **La caisse claire et les toms, enfin.** Sur le stem de batterie sommé, ces
  pièces ne sont pas distinguables de la grosse caisse par le spectre — un
  constat mesuré, cinq critères successifs ayant échoué différemment sur chaque
  stem réel. Le notebook Colab découpe désormais le stem de batterie en quatre
  sous-stems (`drumsep`, Hybrid Demucs affiné, MIT, poids vérifiés par
  empreinte) et détecte les frappes dans chacun séparément : la pièce est
  connue par construction, plus rien à classer. Le carnet du pack de stems
  transporte le résultat, l'import le pose tel quel. Un « tom » frappé à
  l'instant exact d'une grosse caisse est écarté — c'est du résidu de
  séparation, mesuré comme tel. La cymbale reste rendue en charleston : le
  critère qui l'en séparerait n'existe pas encore, et il sera mesuré avant
  d'être écrit. Sans `drumsep`, l'analyse par bandes continue comme avant.
- **Deux résidus de séparation en moins à la détection.** La caisse claire bave
  dans le sous-stem de toms exactement comme la grosse caisse : un tom qui la
  double à l'échantillon près est désormais écarté au même titre. Elle bave
  aussi dans le sous-stem de métal, où chaque backbeat laissait une charleston
  qui n'a jamais été jouée — mais là, un veto sur la simple coïncidence aurait
  été un désastre : dans ce répertoire, la charleston tombe sur la caisse
  claire une croche sur deux, c'est le motif même. Le fantôme ne se reconnaît
  donc pas à sa place mais à sa faiblesse, et il faut les trois signes ensemble
  pour l'écarter : tomber sur une caisse claire, valoir moins de la moitié
  d'elle, et valoir moins de la moitié de la charleston habituelle du chant.
  Les seuils sont provisoires et chaque veto est compté dans le journal, pour
  qu'ils se jugent sur des chants réels plutôt que sur une intuition. Les
  transcriptions déjà en base ne bougent pas : les filtres valent pour la
  prochaine détection.
- **L'écoute comparée (bouton G|D).** L'original à gauche, la version rejouée à
  droite, dans l'éditeur de correction. C'est l'outil qui nomme les ratés avant
  qu'on règle quoi que ce soit : une frappe manquée s'entend comme un trou à
  droite, une frappe en trop comme un doublon, un retard comme un flam — et un
  raté qui n'apparaît qu'en lecture désigne le moteur, pas la détection. Les
  deux panoramiques s'insèrent entre chaque source et le canal partagé, si bien
  que le fader, la coupure et les presets d'ambiance continuent de valoir pour
  les deux oreilles.
- **Quatre mesures à l'écran**, et non plus une. Trois tailles de page — 1, 2 ou
  4 — pour resserrer sur un passage douteux sans perdre l'endroit du chant : les
  pages sont alignées sur des multiples de leur taille, si bien qu'un
  aller-retour ◀ ▶ retombe toujours sur les mêmes mesures.
- **Écouter et Boucler portent sur la page entière.** Boucler une mesure de deux
  secondes donnait un bégaiement ; quatre mesures laissent le temps d'entendre
  ce qui cloche. La boucle suit la navigation, comme avant.
- **La page tourne avec la lecture.** Sans cela, on regardait quatre mesures en
  en écoutant quatre autres. Seulement vers l'avant, et seulement sur la page
  immédiatement suivante : feuilleter à la main pendant que ça joue reste
  possible, la lecture ne rappelle pas à elle.
- **La bascule Original / Correction est dans l'éditeur.** Éditer sans avoir
  basculé sur le kit reste muet — le moteur ne se monte pas de force — mais il
  fallait jusqu'ici fermer l'éditeur pour s'entendre corriger.
- **Vitesse de lecture réglable dans l'éditeur.** 100 / 75 / 50 %, à côté de
  Boucler. Reprend telle quelle la mécanique du tempo de culte
  (`setTempoAdjustment`) — BPM, grille rythmique et hauteur du kit
  reprogrammés ensemble — dont le plancher descend maintenant à 50 % au lieu
  de 70 % : une double-croche de charleston ne se détache pas assez du coup
  suivant à un tempo « presque normal ». La hauteur bouge avec la vitesse,
  comme un vinyle ; c'est la place des frappes qui compte ici, pas le timbre.
- **Couper une pièce du kit rejoué, seule.** Un bouton M par ligne de la grille
  — charleston, tom... — indépendant de la coupure du canal `drums` entier.
  Chaque pièce a déjà son propre sampler dans le moteur ; la coupure se prend à
  la source, avant le déclenchement, et survit à la fermeture de l'éditeur
  tant que le kit reste monté. Sert à isoler à l'oreille une pièce suspecte,
  par exemple un charleston qui confond ses fantômes avec la caisse claire.
- **Cliquer une case joue le son sur l'instant.** Poser une frappe ou une note
  ne se juge plus seulement en rejouant la page : la pièce ou la note part au
  clic même, à la vélocité de la frappe retirée ou de celle qu'on s'apprête à
  poser. Une seconde voix par pièce, dédiée à cet aperçu et branchée
  directement sur la sortie casque plutôt que sur le canal `drums`/`bass` du
  chant — la correction se fait en pause, et la pause amène justement le
  master du chant au silence le temps d'un fondu. Coupée par le bouton M d'une
  pièce mise en sourdine ; sourde tant qu'aucun kit ou aucune basse n'a été
  monté, comme le reste de l'édition.
- **Annuler et rétablir (Ctrl+Z).** Une fausse manœuvre n'avait jusqu'ici
  qu'une issue : fermer sans enregistrer, donc perdre aussi les vingt
  corrections justes de la page. Deux cents gestes sont retenus, et ce qu'on
  entend suit l'état restauré — sans quoi l'oreille jugerait une correction qui
  n'existe plus. Enregistrer ne coupe pas le fil : annuler après coup redonne
  un bouton Enregistrer actif, y compris pour défaire un filet d'accords forcé.
  Les instantanés ne coûtent qu'un pointeur, les transcriptions étant
  immuables.
- **La molette dose la nuance d'une frappe.** On ne pouvait que poser à 100 ou
  retirer : un ghost note trop fort n'avait d'autre sort que la suppression.
  Cinq points par cran sur une case occupée, avec le son au passage — une
  vélocité se règle à l'oreille, pas au chiffre — et la case s'éclaircit ou
  s'assombrit d'autant, si bien que la dynamique d'un motif se lit d'un coup
  d'œil.
- **Alt+molette rattrape une octave de basse.** C'est le raté typique de
  crepe : la bonne note, douze demi-tons trop haut ou trop bas. Il fallait
  supprimer puis reposer douze rangées plus loin. `PageUp`/`PageDown` font de
  même au clavier, seul chemin sans souris.
- **Copier une mesure, la coller dans une autre.** Un groove se répète :
  corriger la mesure 12 puis refaire les mêmes vingt clics sur les mesures 13
  à 40 était un gâchis. Un bouton C sur chaque numéro de mesure, un V sur
  toutes les autres, et le presse-papiers survit au feuilletage — coller la
  même mesure cinq fois coûte cinq clics. Les instants sont transposés
  proportionnellement, pas décalés d'une durée fixe : sur un enregistrement
  dont le tempo respire, deux mesures n'ont pas la même longueur, et un motif
  recopié doit garder sa place relative plutôt que déborder sur la suivante.
  Le collage remplace tout le contenu de la mesure visée, et ne compte que pour
  un geste d'annulation.

### 🛡️ Garanties
- **Rien ne défile pour voir la grille de batterie.** Les cases se partagent la
  place au lieu d'avoir une taille propre : elles rétrécissent, y compris quand
  la transcription a frappé des pièces absentes du kit et que les lignes se
  multiplient. Une grille qui déborde ferait corriger à l'aveugle la moitié de
  ce qu'on écoute. Le piano roll de la basse garde sa barre verticale : une
  trentaine de demi-tons écrasés dans la hauteur d'un panneau donneraient des
  lignes de huit pixels, où l'on ne cliquerait plus la bonne note.

### 🐛 Corrigé
- **Basculer sur la correction pendant qu'on l'écrit jouait la version
  enregistrée**, jusqu'à la retouche suivante. On jugeait donc à l'oreille autre
  chose que ce qu'on avait sous les yeux. Batterie et basse.

### 🛠️ Technique
- `transcribe_drums` devient un dispatcher (`methode="bandes" | "sous_stems"`),
  sur le modèle exact de `transcribe_bass` ; la voie sous-stems se replie sur
  les bandes quand elle ne rend rien. `sidecar.construire` prend `batterie=`,
  le notebook passe `sous_stems` et s'arrête net si `drumsep` manque — un
  carnet transcrit par la mauvaise voie ne se distingue pas d'un bon à l'œil
  nu.

## [non publié] — La console dit ce qu'elle fait

### 🧹 Retiré
- **Le solo des tranches de mixage** — le bouton `S`, et le mécanisme avec lui.
  Il isolait une piste en coupant les cinq autres sans toucher à leur état de
  coupure ; personne ne s'en servait, et il occupait la place la plus visible de
  la tranche. Ce qu'il faisait, la coupure le fait, un cran plus lentement. Le
  bouton `M` prend sa place, et les bascules `KIT` / `BSS` la leur.
- **Les deux boutons décoratifs de la tranche master** — un casque et une note
  qui n'ont jamais rien commandé. Reste la hauteur vide qui aligne le fader
  master sur ceux des tranches, ce qui est tout ce qu'ils faisaient vraiment.

## [non publié] — Le pad tient la salle

Le pad connaissait une tonalité et n'en bougeait plus. Il connaît maintenant les
six accords de cette tonalité, **sa note se déplace sur celui qu'on lui
désigne** — comme un bassiste change de note d'un accord à l'autre — et il sait
les enchaîner tout seul quand aucun chant ne passe.

Dans le même mouvement, la **grille d'accords de chaque chant** est enfin rangée
et affichée : la détection existait, mais son résultat était jeté.

### ✨ Ajouté
- **Une ambiance autonome (bouton AUTO).** Le pad avance d'un accord toutes les
  douze secondes environ, sans chant ni grille : de quoi tenir l'accueil, la
  prière ou un passage au micro. Il enchaîne des **tournures de quatre accords**
  partant toutes de la tonique, tirées au sort et jamais deux fois de suite : le
  retour se produit au passage d'une tournure à l'autre, et c'est ce retour
  qu'on entend comme une intention. Le pas flotte de 25 %, sans quoi on entend
  une horloge. Le bouton allume le pad s'il était éteint : tenir la salle est
  une demande d'un seul geste.
- **La grille d'accords de chaque chant est détectée et rangée** à l'import, aux
  deux chemins (séparation locale et pack de stems), et s'affiche en ruban sous
  la timeline des sections dans PRÉPARER. Un clic y emmène le transport. La
  détection existait depuis longtemps mais ne servait qu'à dépanner la basse et
  sa grille était jetée : elle ne coûte donc rien de plus qu'avant. Les chants
  déjà importés l'obtiennent par redétection, sans réimport ni reséparation.
- **La marche se tait pendant qu'un chant passe**, sans s'arrêter : le chant
  porte déjà son harmonie, et la marche reprend au silence suivant.
- **Une surface d'accords dans le panneau PAD** : les six degrés de la tonalité
  en cours — I, ii, iii, IV, V, vi en majeur, i, III, iv, v, VI, VII en mineur.
  Un clic fait tenir l'accord, un second le relâche. La palette se recale seule
  quand la tonalité change, qu'elle vienne du chant ou de la grille chromatique.
- **La nappe glisse sur la fondamentale de l'accord** — un dixième de seconde
  quand on pose l'accord au doigt, une seconde et demie quand c'est l'ambiance
  qui mène — et sans jamais changer de fichier. Suivre la règle ordinaire aurait enchaîné
  vers le pad enregistré dans la bonne clé, sur trois secondes de fondu : une
  nappe qu'on remplace à chaque degré. On accepte donc jusqu'à six demi-tons de
  transposition granulaire — et le plus court chemin fait le travail musical,
  puisqu'il prend le Sol cinq demi-tons *en dessous* du Do plutôt que sept
  au-dessus. Les fondamentales restent dans une fenêtre de quinte, comme sous
  les doigts d'un bassiste.
- **La qualité vient du synthé.** Une nappe enregistrée sait changer de hauteur,
  pas de qualité : transposée sur Ré, elle reste majeure. Le synthé pose donc
  l'accord par-dessus, quinze décibels plus bas, et c'est lui qui en fait un
  Rém.

### 🛡️ Garanties
- **Sans accord désigné, rien ne change** : le pad se comporte exactement comme
  avant, y compris le mode synthé qui joue l'accord de la tonalité.
- **Un accord est un geste, pas un réglage.** Il ne vit que pendant que le pad
  sonne, et il s'efface dès que la palette dont il vient change — autre
  tonalité, autre mode, autre chant, extinction du pad. Un « Fa » hérité du
  chant précédent ne désigne plus le même degré.
- **Suivre un accord ne remplace jamais le fichier de la nappe**, et changer de
  tonalité ne fait pas glisser une nappe qu'on est en train d'enchaîner.
- **Un accord qui change ne se réattaque pas en entier** : seules les notes qui
  bougent le font, les communes restent tenues. Sur une nappe, les rejouer
  s'entendrait.
- **L'ambiance ne laisse pas d'horloge derrière elle** : une seule minuterie,
  jamais deux, coupée dès que le pad s'en va pour de bon — mais pas quand un
  effacement sous les stems est annulé en route.
- **Une tournure ne survit pas à la palette dont elle vient** : changer de
  tonalité, de mode ou de chant la fait oublier, et la suivante repart de la
  tonique.
- **La grille d'accords ne prétend pas mesurer sa justesse.** Aucune confiance
  n'est affichée : les accords changeant sur les temps par construction, un
  score calculé sur la grille vaudrait presque toujours 100 % et contredirait
  les 70-80 % réels de la méthode. Le ruban est en lecture seule — montrer
  d'abord, corriger ensuite.
- **Un chant sans grille d'accords s'affiche comme avant** : le ruban disparaît
  au lieu d'occuper une bande vide, et une grille qui n'arrive pas n'est pas une
  panne.

## [non publié] — Programmer le culte

Un dimanche ne se joue pas comme un disque. On retient deux ou trois chants, on
les réduit à quelques sections, et l'un d'eux commence par son refrain. Asaph
ignorait tout de cela : l'écran de scène montrait toute la bibliothèque et
toutes les sections, et le passage d'un chant à l'autre coûtait une seconde de
silence que seul le pad camouflait.

### ✨ Ajouté
- **Le programme** — une suite ordonnée d'étapes (un chant, une section, un
  drapeau de boucle), qu'on compose dans un nouvel onglet **PROG** de PRÉPARER :
  bibliothèque à gauche, déroulé à droite, ordre libre. Une section peut revenir
  deux fois, et les deux occurrences restent distinctes.
- **L'écran de scène ne montre plus que le programme** : ses chants, et pour
  chacun ses étapes. Rien n'y a été ajouté — il montre *moins*. Les raccourcis
  clavier, la télécommande et la pédale MIDI suivent sans une ligne chacun : ils
  posaient déjà tous la même question à `store/navigation.ts`.
- **L'enchaînement se fait seul**, d'une étape à la suivante et d'un chant au
  suivant. Une étape marquée boucle tourne jusqu'à ce qu'on coupe la boucle, et
  la suite reprend alors son cours.
- **Le passage d'un chant à l'autre devient inaudible.** Le chant suivant est
  décodé pendant qu'on chante le précédent, et la bascule ne coûte plus que le
  raccord de 25 ms d'un saut de section — le décodage était tout le prix, et on
  le payait à l'instant précis où le son devait revenir.
- **La préparation parle le même langage que la scène.** Le nav de la barre du
  haut (◀ ↻ ▶) parcourt le déroulé et non l'ordre du disque, et la timeline
  marque chaque section programmée de son rang — le même numéro que dans
  l'onglet PROG — avec deux rangs quand elle est reprise.
- **Un verrou sur le déroulé**, engagé d'entrée. Cadenas fermé, l'ordre écrit
  est le seul ordre de lecture possible : le culte part de sa **première étape**
  — et non du premier chant importé, ni de celui qu'on touche — puis n'avance
  que de proche en proche. Reste ouvert le voisinage immédiat : l'étape
  suivante, la précédente pour rattraper une entrée ratée, et le premier temps
  du chant d'avant ou d'après pour abréger un chant qu'on sent fini. On ne saute
  pas un chant entier, et l'on ne saute pas à l'étape sept depuis la deuxième.
  On déverrouille d'un cadenas pour éditer, ce qui est un geste rare et voulu.
- **Les sections hors programme sont inertes** verrou fermé : ni saut, ni
  glissement, ni menu. Une section programmée, elle, se laisse encore
  *sélectionner* — on l'ouvre dans l'éditeur, on lit ce qu'elle porte — sans que
  la tête de lecture bouge.
- **Le culte s'arrête où le déroulé s'arrête.** La dernière étape jouée, le son
  s'éteint sur sa frontière au lieu de couler sur la suite du fichier — un
  couplet que personne n'a programmé, devant une assemblée qui attend la parole.
  Le fondu part une seconde avant la fin, de sorte que le silence tombe pile à
  la frontière, et la tête de lecture revient au début de cette dernière étape :
  rappuyer sur lecture la rejoue, et rien d'autre.

### 🛡️ Garanties
- **Sans programme actif, rien ne change.** Toute la bibliothèque, toutes les
  sections, navigation manuelle : le mode programmé s'ajoute, il ne remplace pas.
- **Deux étapes qui se touchent ne sont pas raccordées.** Quand la section
  suivante commence là où la courante finit, aucun saut n'est armé : la bande y
  coule seule. Armer un saut vers l'endroit où l'on arrive déjà ne ferait que
  creuser un trou de 25 ms là où il n'y en avait pas.
- **Une étape orpheline survit et se signale.** `sections/redetect` régénère
  tous les identifiants ; le déroulé garde la ligne, la préparation la marque
  « à réparer », la lecture la saute. Même parti pris que les blocs de paroles.
- **Le décodage d'avance s'efface devant la mémoire.** Deux chants décodés
  cohabitent le temps du passage — plusieurs centaines de mégaoctets. En dessous
  de 8 Go annoncés, on s'en prive et la bascule retombe sur le chargement
  ordinaire, que le pad couvre comme avant.
- **Une reprise de session repart de la bonne étape**, et non du début du
  déroulé : sans cela l'enchaînement ramènerait le culte en arrière quelques
  secondes après la reprise.
- **Sortir du déroulé se dit.** Un saut sur une section hors programme lâche
  l'étape courante ; la lecture continue sur le chant, sans enchaînement promis.
  Un saut qui retombe dans le déroulé rend la main à l'étape correspondante.
- **La timeline ne cache jamais rien.** Les sections hors programme s'estompent,
  elles ne disparaissent pas : on ne redécoupe pas ce qu'on ne voit pas, et
  c'est là qu'on va chercher la section à ajouter au programme. Le setlist fait
  de même — verrou fermé, les chants hors de portée portent un cadenas au lieu
  de leur rang, mais on continue de lire le culte entier.
- **Le verrou tient toutes les portes à la fois**, et non la seule timeline. La
  forme d'onde ne pique plus de position, ses étiquettes et ses régions suivent
  la même règle que la timeline, le ruban d'accords cesse d'emmener le
  transport, la bibliothèque ne charge plus de chant, et le déroulé refuse au
  téléphone comme à la pédale ce qu'il refuse à la souris. Le refus vit dans le
  store, à la porte d'entrée unique de la navigation programmée : les boutons
  éteints ne font que le rendre lisible.
- **L'enchaînement automatique n'est pas un geste humain.** Ce que le verrou
  refuse, c'est de contredire l'ordre écrit — pas de l'exécuter. Le déroulé
  continue de s'enchaîner seul, boucles comprises.
- **Un chant absent du programme reste libre**, verrou fermé compris : aucun
  ordre ne prétend le régir, et le figer ne protégerait rien.
- **La fin d'un bloc n'est pas la fin du culte.** Une dernière étape suivie d'un
  autre chant arme la bascule, comme avant ; seule la dernière étape du déroulé
  entier arme l'arrêt. Et une étape rejointe après son échéance — reprise de
  session à trois secondes de la fin — s'arrête quand même à sa frontière : le
  franchissement sert de garde-fou à l'échéance manquée.

### 📌 Ce qui reste
L'export de bibliothèque n'emporte pas les programmes. La télécommande hérite du
programme pour ses actions mais ne l'affiche pas.

## [non publié] — Séparer ailleurs, importer complet

Séparer un chant demandait dix minutes et plusieurs gigaoctets à une machine
modeste. Ce lot permet de faire ce travail sur un GPU Colab — gratuit — et de
rapporter le résultat dans Asaph sans rien perdre en route.

### ✨ Ajouté
- **Un notebook Colab** (`notebooks/Asaph_Separation_Colab.ipynb`) qui rejoue le
  pipeline exact d'Asaph — BS-RoFormer pour la voix, HTDemucs 6 stems sur
  l'instrumental — et produit une archive importable telle quelle. Une à deux
  minutes sur un T4, contre une dizaine sur un portable sans GPU.
- **Le carnet `asaph.json`**, glissé dans l'archive à côté des pistes. Le
  notebook y range le tempo, la tonalité, les sections, la grille rythmique et
  les transcriptions de batterie et de basse ; l'import les lit au lieu de les
  recalculer. C'est ce qui permet à un poste **sans** l'extra `[separation]`
  d'obtenir un chant complet et pas seulement six pistes muettes — avant, il
  n'avait ni BPM, ni grille, ni rien à rejouer, et l'absence était silencieuse.
- **Calculer là-bas est meilleur, pas seulement plus rapide.** La transcription
  veut la sortie directe du séparateur : le Lot C a mesuré qu'un Opus
  128 kbit/s détruit 15,5 % des notes de basse et en invente 181 autres. Le
  notebook transcrit sur le WAV, avant tout emballage — exactement là où il
  faut être. L'archive voyage ensuite en FLAC, sans perte.

### 🛡️ Garanties
- **La durée n'est jamais reprise du carnet.** C'est la seule mesure dont dépend
  la jouabilité d'un chant ; elle se relit par ffprobe sur les fichiers qu'on
  vient d'écrire, jamais sur la parole d'un tiers.
- **Une correction manuelle gagne toujours.** Un carnet ne peut pas écraser une
  transcription corrigée à la main : il vient d'ailleurs et ne sait rien des
  heures passées dans l'éditeur.
- **Un carnet illisible ne coûte pas l'import.** JSON cassé, version inconnue —
  y compris plus récente —, grille absurde : on garde ce qui se valide, on jette
  le reste, et l'import recalcule ce qu'il peut. Les pistes sont là, c'est elles
  qu'on est venu chercher.
- **Le carnet ne devient jamais un stem.** Il n'a pas d'extension audio et ne
  peut pas se faire classer comme une piste.

### 📌 Ce qui reste
Le notebook n'a pas encore tourné de bout en bout sur un chant réel : le carnet
est testé des deux côtés, mais aucun test ne fait tourner Colab. L'écran
d'import ne cite pas encore le notebook. Étude complète et options écartées —
dont le tunnel vers Colab, contraire à ses conditions d'utilisation — dans
`docs/research/colab.md`.

## [non publié] — La batterie qui sonne

Le lot précédent convertissait le stem de batterie en frappes datées sans rien
changer à ce qu'on entend. Celui-ci les fait sonner : sur la tranche `drums` du
mixeur, une commande **KIT** remplace le stem séparé par une batterie rejouée
avec nos propres échantillons — mêmes instants, mêmes nuances, même respiration
du tempo, puisque ce sont exactement ceux du disque.

Rien ne change tant qu'on ne clique pas. La commande n'apparaît que sur la
batterie, et seulement si le chant possède une transcription.

### ✨ Ajouté
- **Bascule stem ↔ kit sur la tranche batterie**, avec le score de confiance en
  info-bulle. Le kit se branche sur le canal du stem qu'il remplace, jamais sur
  un canal à lui : le fader, le panoramique, la coupure, le solo et les presets
  d'ambiance continuent de fonctionner à l'identique, et l'écran de scène ne
  gagne aucune commande.
- **Un kit embarqué**, dix échantillons pour cinq pièces en deux nuances —
  frappe douce et frappe appuyée, qui ne sont pas le même son monté en volume.
  Il est **synthétisé** par `scripts/generer_kit.py`, dans le dépôt : aucune
  licence tierce, rien à créditer, rien à revérifier avant une distribution.
- **Une horloge, pas deux.** Les frappes se programment sur le Transport, celui
  des stems audio. Aucune dérive n'est possible, même sur un enregistrement dont
  le tempo respire, parce qu'il n'existe pas deux horloges à recaler. Un saut de
  section, une boucle ou un changement de vitesse retombent juste.

- **Le kit par défaut est une vraie batterie.** `MuldjordKit`, jouée et enregistrée
  par Lars Muldjord, reprise du projet FreePats sous licence Creative Commons
  Attribution 4.0 — usage commercial autorisé, une seule obligation, créditer.
  **Huit couches de vélocité par pièce** au lieu de deux : c'est ce qui décide
  qu'un batteur nuancé s'entende comme un batteur et non comme une machine, ce
  qui est toute la raison d'être de la transcription. Huit et pas les quatorze
  de la source, parce que `KitEngine` transpose les couches d'une pièce dans un
  même échantillonneur et qu'il faut une octave entre deux, ce que l'étendue
  MIDI plafonne à huit. Encodé en Opus comme les stems : les quarante fichiers
  pèsent 2,4 Mio sans qu'une seule queue de cymbale soit tronquée — la même
  chose en WAV en demanderait vingt-trois. Fabriqué par
  `scripts/importer_kit_muldjord.py` ; provenance et licence dans
  `asaph/web/public/kits/muldjord/PROVENANCE.md`.

- **Choix du kit dans les réglages**, onglet « Audio & pad », avec le crédit du
  kit choisi affiché sous la liste. Ce n'est pas un ornement : l'attribution est
  la seule contrainte de la licence Creative Commons Attribution, mais elle en
  est une, et un crédit que personne ne voit n'en est pas un. Le kit synthétisé
  reste disponible pour qui ne veut rien devoir à personne. Un identifiant vide,
  absent ou nommant un kit retiré depuis retombe sur le kit par défaut : une
  batterie muette serait la pire réponse possible en plein culte.

- **Des kits installés chez soi, hors du dépôt.** Un troisième emplacement
  s'ajoute aux deux kits embarqués : `data_dir/kits/<identifiant>/`, un
  manifeste `kit.json` et ses échantillons, servis par `GET /api/kits` et
  fusionnés au catalogue au démarrage. Ils apparaissent dans la liste des
  réglages avec la mention « installé ici » et leur crédit, comme les autres.
  `scripts/installer_kit_local.py` en installe un depuis un dossier
  d'échantillons.

  **Pourquoi une famille à part, et pas un troisième dossier dans
  `public/kits`.** Un kit prélevé sur un enregistrement du commerce est fait des
  sons de cet enregistrement : celui qui possède le disque peut s'en servir chez
  lui, le mettre dans le dépôt en ferait une redistribution. Ces kits vivent
  donc dans les données de l'utilisateur, à côté de ses chants — le script
  **refuse** d'écrire sous le dépôt si on l'y pousse, et rien de tout cela ne
  part dans le paquet.

  Trois garde-fous, chacun pour une panne qu'on ne veut pas diagnostiquer un
  dimanche matin. Un manifeste illisible, invalide, ou dont un échantillon
  manque écarte **ce** kit et lui seul, avec un message dans le journal : une
  pièce muette ne se voit pas, un kit absent se voit. L'identifiant vient du nom
  du répertoire et non du manifeste, faute de quoi deux kits pourraient se
  réclamer du même. Et un kit local ne peut pas usurper l'identifiant d'un kit
  embarqué, sans quoi il masquerait le kit par défaut sur cette machine-là
  seulement. Ce que la route sert est ce que le manifeste déclare, ce qui règle
  la traversée de répertoire par construction plutôt que par filtrage.

- **Un troisième kit embarqué, « Batterie hybride »**, assemblé fichier par
  fichier par `scripts/importer_kit_fichiers.py` — un importateur pour le cas où
  l'on n'a pas une banque cohérente mais dix échantillons glanés un par un. Il
  apporte les seuls échantillons de **ride** du projet. Il coûte en revanche une
  couche unique sur la grosse caisse, la caisse claire et le tom, là où la
  batterie acoustique en offre huit : sur ces pièces, une frappe forte n'est
  qu'une frappe douce montée en volume. Provenance, licence à confirmer et
  limites dans `asaph/web/public/kits/hybride/PROVENANCE.md`.

  **Trois défauts réparés, dont aucun ne s'entend à l'écoute d'un fichier
  isolé** — et c'est bien pourquoi l'importateur les mesure. Deux des rides
  étaient des stéréos dont le canal droit est l'inverse exact du gauche :
  corrélation −1,000, chaque canal à −7 dBFS, et leur somme mono à **−86 dBFS**,
  c'est-à-dire le silence. Sur une sono mono ou un haut-parleur de téléphone,
  ces deux sons n'existaient pas. Le tom portait un clic de troncature
  **vingt-sept décibels au-dessus de sa propre queue** : la normalisation se
  calant sur cette crête, tout le tom sortait dix-sept décibels trop bas, et le
  clic se serait entendu à la fin de chaque frappe. Et les dix fichiers
  traînaient 22 à 42 ms de silence avant l'attaque — le kit entier aurait joué
  en retard, alors que l'instant est précisément ce que la transcription
  apporte.

- **`ride` entre dans le vocabulaire des pièces.** `DRUM_PIECES` s'allonge par
  la fin, jamais par le milieu, l'index d'une pièce faisant partie du format
  stocké. **Rien ne l'émet encore** : distinguer un ride d'une cymbale crash
  dans un stem de batterie sommé demanderait un critère qui n'existe pas, et
  c'est la même impasse que la caisse claire — vraisemblablement la même issue,
  les sous-stems. Le nom est réservé et un kit peut déjà porter ses
  échantillons ; un kit n'est pas tenu d'en fournir.

- **La basse se rejoue aussi.** La tranche `bass` du mixeur gagne une commande
  **BSS**, jumelle du KIT de la batterie : le stem séparé cède la place à une
  vraie basse électrique déclenchée sur les notes du disque — mêmes instants,
  mêmes hauteurs, mêmes durées, même respiration du tempo.

  L'instrument est **Finger Bass YR**, une Yamaha RBX jouée aux doigts,
  échantillonnée par Andrea Biasior et publiée par FreePats sous **CC0 1.0** —
  domaine public, pas même l'attribution obligatoire. Douze prises, une par
  demi-ton du mi 1 au ré# 2, 533 Kio en Opus, queues entières. Le crédit est
  affiché quand même dans « Audio & pad », parce que citer ses sources est un
  usage même là où ce n'est pas une obligation.

  **`StemGraph` n'a pas bougé d'une ligne**, et c'est la vraie nouvelle. Le lot
  précédent avait câblé « un canal, deux sources » de façon générique ;
  brancher un second instrument n'a donc coûté ni canal de mixage
  supplémentaire, ni commande sur l'écran de scène, ni retouche du solo, de la
  coupure ou des presets d'ambiance. Un test le vérifie explicitement : batterie
  et basse rejouées en même temps, toujours six tranches.

  Côté serveur, chaque chant importé produit une seconde transcription —
  `{"notes": [[instant, durée, note MIDI, vélocité]]}` — servie et redétectable
  par les mêmes routes, avec le même score de confiance. `librosa.pyin` tourne à
  0,27 fois le temps réel, soit une minute et demie pour un chant de six.

  **Trois choses que la mesure a tranchées**, sur sept stems séparés réels et un
  motif dont on connaît les instants :

  *La hauteur dit quelle note, l'attaque dit quand.* `pyin` ne fixe une hauteur
  qu'une fois la corde installée — seize millisecondes de retard en médiane,
  jusqu'à quarante. Chaque frontière est donc recalée sur l'attaque voisine, ce
  qui ramène le placement à **+11 ms** dans une fourchette de dix. Sans ce
  recalage, toute la basse jouerait derrière le stem, exactement le défaut
  qu'une transcription existe pour éviter.

  *Une fenêtre d'analyse est centrée, donc elle voit l'avenir.* L'enveloppe
  d'attaque calculée sur 93 ms montait trente millisecondes trop tôt et
  dédoublait chaque attaque. Ramenée à 46 ms, elle en trouve 32 pour 32 notes.

  *L'accord avec la grille ne peut pas régler le seuil de découpe* — et c'est
  pourtant le juge qu'on emploierait d'office. Il monte quand on découpe moins
  (54 % → 71 % sur un chant en supprimant toute découpe) pour une raison
  mécanique et non musicale : moins de notes, c'est plus de notes commençant sur
  un changement de hauteur, et un changement de hauteur tombe sur un temps. Le
  seuil est donc réglé sur le risque asymétrique, comme sur la batterie : une
  note coupée en deux s'entend comme un bégaiement, une répétition manquée
  s'entend comme une note tenue — et une basse tient ses notes la moitié du
  temps.

- **Une note de basse doit pratiquement finir avant la suivante.** Le bégaiement
  que le seuil d'attaque avait été réglé sévère pour éviter passait quand même,
  par une autre porte : sur les huit chants de la bibliothèque, **30 % des notes
  commençaient à moins de 120 ms de la précédente**. Le chiffre qui tranche
  n'est ni leur nombre ni leur écart mais leur **vélocité** — sur les 2 492
  paires serrées de même degré, l'écart médian vaut **0 sur 127**. Un vrai
  repiquage creuse le niveau puis le relance ; ici il ne bouge pas. C'était une
  note tenue coupée en deux.

  Deux frontières à moins de 130 ms n'en font donc plus qu'une, et c'est la
  première qui reste : une note fusionnée ne commence jamais sur un instant
  inventé, ni après l'attaque qu'elle rejoue. Sauf — et c'est la moitié de la
  règle — si le niveau est retombé sous 70 % de son sommet entre les deux, car
  *finir* est une affaire de niveau et non de durée : deux notes piquées à 90 ms
  d'intervalle sont bien deux notes. Le voisement de `pyin` ne pouvait pas en
  juger, sa fenêtre durant 93 ms ; l'enveloppe le peut.

  Mesuré sur les huit chants redétectés, arbitrage compris : **8 810 → 6 629
  notes (−25 %)**, et la population de notes collées de 2 659 à 146 (**−95 %**).
  À l'étape intermédiaire, sur les 5 548
  notes retrouvées à leur ancienne place, le décalage médian vaut **+0,0 ms** —
  la règle retire des frontières, elle n'en déplace aucune. Le prix est un
  plafond de sept notes par seconde : une vraie course de double-croches à
  136 BPM ressortira liée. Il est assumé — une basse tient ses notes.

- **Basse : l'arbitrage entre deux frontières serrées se fait sur la montée.**
  Deuxième écoute, deuxième correction. Garder la première des deux laissait une
  quarantaine de moignons par chant — sept trames à vélocité 14 posées au pied
  d'une vraie attaque, qui gagnaient en étant arrivés avant. Garder la seconde
  ferait jouer la basse cent millisecondes en retard. Les deux cas ont la même
  forme et seule la position de la vraie attaque les sépare : c'est elle qu'on
  mesure désormais. Holy Forever passe de 664 à 619 notes et de 42 à 24 paires
  serrées, Way Maker de 821 à 769 et de 9 à 2.

- **Une cymbale qui résonne ne fabrique plus des cymbales.** Signalé à l'écoute :
  la grosse caisse est juste, le métal est saccadé. Charleston et cymbale
  sortent du même détecteur et d'un seul test — la durée pendant laquelle
  l'aigu reste au-dessus du dixième de son sommet. Or une charleston frappée
  pendant qu'une cymbale traîne n'y redescend **jamais** : le plancher est tenu
  par la cymbale. La mesure rendait alors son plafond d'une seconde, et un
  plafond est toujours au-dessus du seuil.

  Mesuré sur trois stems : **32 à 56 % des cymbales rendues étaient des mesures
  qui n'avaient jamais abouti**, et une frappe survenant dans les 500 ms d'une
  cymbale était classée cymbale à 80 %, contre 12 % pour une frappe isolée. Ce
  qui résonnait déjà est désormais retiré avant qu'on chronomètre — les énergies
  s'additionnent, donc ce qui reste est la frappe elle-même. La part de cymbales
  tombe de 24, 40 et 16 % à 6, 9 et 6 %.

  Deux hypothèses ont été écartées avant celle-là : le tri n'est pas un tirage
  au sort (la distribution des soutiens est bimodale, le seuil tombe dans un
  creux qui ne contient que 1 à 4 % des frappes), et l'espacement n'est pas en
  cause (2 à 7 % de frappes serrées contre 30 % sur la basse, sans signature de
  double déclenchement).

- **La basse rejouée ne s'entend plus partir** — *demandé et validé à l'écoute*.
  La demande : des notes un peu étouffées, dont le début ne soit pas
  perceptible. Ce qui rend un début
  de note repérable est le transitoire du pincement ; une montée de **45 ms en
  rampe droite** le remplace, et la note arrive au lieu de commencer. La rampe
  est droite et non exponentielle — le défaut de Tone part vite puis ralentit,
  ce qui laisse justement entendre un départ. S'y ajoutent un passe-bas à
  **800 Hz** pour le timbre, et une extinction portée de 100 à **250 ms** parce
  que les notes transcrites sont jointives et que chacune était relâchée à
  l'instant même où la suivante partait.

  Le départ de l'échantillon est **avancé de la moitié de la montée**, durée
  allongée d'autant. Sans cela, l'instant perçu tomberait 22 ms après l'instant
  transcrit et toute la basse jouerait ce retard — le défaut même que le
  recalage sur les attaques corrige, côté transcription, à seize millisecondes
  près. Aucune note ne se déplace vers un temps de la grille : on aligne
  l'instant *perçu* sur l'instant détecté.

- **La cymbale n'est plus rendue du tout.** L'écoute suivante signalait qu'il
  restait « deux notes un peu mal placées ». Le contrôle qui aurait dû venir en
  premier l'explique, et il ne demande aucune vérité terrain : *aux quarante
  instants où la bande aiguë est la plus forte du chant — là où les vraies
  cymbales sont forcément — que rend-on ?* **0, 1 et 0 cymbales sur 40.** La
  classe existait, elle ne désignait rien.

  Le mécanisme : un seuil fixé au dixième du sommet **monte avec la frappe**, et
  un dixième d'une puissance vaut −10 dB, où tombe n'importe quel transitoire de
  baguette. La traîne rendue valait **17 ms sur les frappes les plus fortes et
  67 à 151 ms sur les plus faibles** — le critère mesurait la force, à l'envers
  de son intention.

  Quatre reformulations indépendantes de l'échelle ont suivi, dans cinq bandes
  de 800 Hz à 11 kHz. Aucune ne sépare, et **le signe s'inverse d'un chant à
  l'autre** : un indicateur dont le signe dépend du chant ne mesure pas la
  chose. La raison est physique — la charleston rejoue toutes les 120 à 220 ms,
  donc toute fenêtre assez longue pour voir traîner une cymbale contient déjà la
  charleston d'après. Tout le métal ressort en charleston : une couleur en
  moins, pas une frappe en trop, et les huit chants gardent exactement leur
  compte de frappes et leur score de grille au millième près. `_soutien` et ses
  trois constantes disparaissent. La voie qui lèverait la limite est celle de la
  caisse claire : des sous-stems par pièce.

### 🛡️ Garanties
- **Le stem audio reste le défaut, partout et toujours.** Transcription absente,
  illisible ou vide, échantillon manquant, chant sans canal batterie : dans tous
  ces cas la commande n'apparaît pas ou la bascule est refusée, et la batterie
  joue comme avant.
- **La bascule ne claque pas.** Fondu croisé de 25 ms de part et d'autre — la
  même durée que le raccord d'un saut, et pour la même raison : sur la sono
  d'une église, un clic passe par tous les haut-parleurs à la fois.
- **Un changement de vitesse garde tout ensemble.** Les frappes se
  reprogramment, et l'échantillon se transpose du même facteur que les stems.
- **L'inventaire reste léger.** Il ne charge que les natures et leur confiance ;
  les trois mille frappes ne partent qu'au premier basculement.

### 🔧 Corrigé après la première écoute
- **La détection était fausse sur un vrai stem, et le test ne pouvait pas le
  voir.** Un chant de sept minutes rendait 3 160 grosses caisses pour 25 caisses
  claires — près de quatre grosses caisses par temps. La règle de tri comparait
  des énergies **brutes** entre bandes de fréquences ; sur un stem séparé, le bas
  du spectre porte un plancher continu qui pèse en permanence trente à cent fois
  le médium, si bien que la caisse claire ne pouvait jamais l'emporter. Chaque
  bande se compare maintenant à ce qu'elle atteint de mieux sur le chant. Mesuré
  sur trois stems réels : de 3,5–5,9 grosses caisses par temps à 0,1–1,0.
- **Plus de frappes tirées du silence.** L'analyse travaille sur des décibels,
  qui s'agitent énormément dans un passage muet : le chant d'essai rendait des
  grosses caisses de vélocité 1 avant même l'entrée de la batterie. Une frappe
  doit désormais atteindre un niveau minimal dans sa bande pour être crue.
- **Les toms ne sont plus rendus** ; ils sortent en caisse claire. Rien de ce qui
  a été essayé ne les sépare à la fois sur un motif de synthèse et sur un vrai
  stem. Ceux que l'on rendait auparavant étaient de toute façon des caisses
  claires mal nommées : 213 sur un chant qui n'en contient pas un.
- **Le motif de test était le vrai coupable.** Il plaçait une charleston sur
  chaque caisse claire, rendant les deux indiscernables et validant à 1,00 une
  règle fausse. Un second motif, où la charleston ne joue que les contretemps,
  s'ajoute au premier.

### 🔧 Corrigé après la deuxième écoute
- **La caisse claire n'est plus rendue du tout, et c'est un résultat mesuré.**
  L'équilibre obtenu à la première correction était trompeur : sur un chant
  rendant 59 grosses caisses et 59 caisses claires, les deux populations ont le
  même profil spectral — dominé par le grave d'un facteur cent — et 44 des 59
  « caisses claires » sont des événements où c'est le grave qui a le plus sauté.
  Le tri se faisait à pile ou face, ce qui s'entend immédiatement. Cinq façons de
  séparer les deux pièces ont été essayées et mesurées ; toutes réussissent sur
  du synthétique et **échouent différemment sur chaque stem réel**. Toute frappe
  du bas du spectre sort désormais en grosse caisse : une caisse claire au
  mauvais endroit s'entend, une caisse claire absente s'oublie. La levée de cette
  limite passe par un modèle séparant le stem de batterie en sous-stems par
  pièce, pas par un sixième critère spectral.
- **Une frappe n'est plus rendue deux fois.** Une même frappe réveille
  l'enveloppe de plusieurs bandes et ressortait en deux frappes distinctes à
  quelques millisecondes d'écart — sous deux noms différents, qui plus est. Les
  attaques voisines sont fondues en un seul événement avant d'être nommées.
- **Plus de bégaiement sur la grosse caisse.** L'échantillon rejoué dure 400 ms ;
  9 % des frappes d'un stem réel le relançaient moins de 60 ms après le
  précédent. La fenêtre de regroupement passe de 40 à 60 ms — l'accord avec la
  grille est plat sur toute cette plage et ne pouvait pas trancher, c'est la
  durée de l'échantillon qui décide.
- **Le motif de test fabriquait deux frappes fantômes.** Son tom était coupé net
  alors que son enveloppe valait encore 7 % : la troncature faisait un clic, que
  la détection repérait très correctement. Le tom s'éteint maintenant.

### 📌 Ce qui reste
- **L'écoute.** Le critère de ce lot est un jugement à l'oreille sur cinq chants
  de référence, et il n'a pas encore été porté. Le kit sonne synthétique par
  construction : y substituer un kit enregistré ne demande que de remplacer les
  fichiers et une ligne du manifeste.
- **Le kit n'a ni caisse claire ni tom.** C'est la limite la plus coûteuse, et
  elle est documentée plutôt que contournée. Une batterie sans caisse claire
  s'entend ; une batterie dont la caisse claire tombe au hasard s'entend
  davantage.
- **Le seuil de cymbale n'a pas été revu.** 327 cymbales sur un chant de sept
  minutes paraît beaucoup ; `_SOUTIEN_CYMBALE` est le réglage à regarder si le
  crash s'avère envahissant à l'écoute.
- **Sur une machine à l'étroit**, un stem batterie coupé n'est pas décodé, donc
  son canal n'existe pas et la bascule est refusée — alors que c'est justement
  le cas où l'on gagnerait à jouer le kit sans décoder le stem du tout.

## [non publié] — La batterie devient des frappes (socle)

Un stem séparé est de l'audio, avec tout ce que cela interdit : on ne boucle pas
une section indéfiniment, on ne retire pas une cymbale, on ne transpose pas. Ce
premier lot ne change encore rien à ce qu'on entend — il pose de quoi convertir
le stem de batterie en **frappes datées**, que les lots suivants rejoueront avec
nos propres sons.

Le pari est le remplacement, pas la boîte à rythmes : mêmes instants, mêmes
nuances, même respiration du tempo que l'enregistrement d'origine. Aucune
quantification. La grille rythmique sert à *mesurer* si la transcription est
fiable, jamais à déplacer une frappe — le micro-décalage est précisément ce qui
fait qu'on reconnaît le morceau.

### ✨ Ajouté
- **Transcription automatique de la batterie à l'import.** Chaque chant importé
  — par séparation comme par pack de stems — repart avec la liste de ses
  frappes : instant, pièce (grosse caisse, caisse claire, charleston, cymbale,
  tom) et vélocité. L'analyse tombe avant la compression des stems, pendant que
  la source sans perte est encore là.
- **Un score de confiance**, égal à la part des frappes qui tombent sur une
  double-croche de la grille. C'est un indicateur indirect — il mesure autant la
  rigueur du batteur que la nôtre — mais il sépare les enregistrements joués au
  clic des captations libres, donc ce qu'on peut utiliser sans écouter de ce
  qu'il faut vérifier avant dimanche. Sans grille rythmique, il est **absent**
  et non nul : « on ne sait pas » ne s'affiche pas comme « c'est faux ».
- **Trois routes** sous `/api/songs/{id}/transcriptions` : l'inventaire des
  natures disponibles (sans charger les données), la lecture d'une nature, et sa
  redétection. Une transcription absente répond 404, ce qui est la réponse
  normale pour toute la bibliothèque importée jusqu'ici — le client y répond en
  jouant le stem audio, comme avant.
- **Table `transcriptions`** (migration v009), à part de `songs` : une batterie
  transcrite pèse deux à trois mille frappes, et la ranger sur la ligne du chant
  ferait payer ce poids à chaque listage de la bibliothèque.

### 🛡️ Garanties
- **La transcription n'interrompt jamais un import.** Moteur absent, stem
  manquant, analyse en échec : le chant passe `ready` comme avant, avec son stem
  audio. Aucune fonction de ce chemin ne lève.
- **Une correction manuelle ne s'écrase pas toute seule.** Un réimport respecte
  une transcription marquée `manual` ; seule une redétection demandée
  explicitement passe outre — même contrat que la grille rythmique.
- **Supprimer un chant emporte ses transcriptions**, sans quoi un chant
  réimporté sous le même identifiant hériterait de la batterie d'un autre.

### 📏 Mesuré
Sur un motif de synthèse aux instants connus : F1 de 1,00 pour la grosse caisse
et la caisse claire, 0,99 pour la charleston, placement médian à 4,6 ms. Trois
limites documentées et assumées — les toms se confondent souvent avec leurs
voisines de bande, une charleston frappée pendant qu'une cymbale résonne se perd
une fois sur cinq, et un stem sans la moindre cymbale rend des charlestons
fantômes tirées du clic d'attaque de la grosse caisse.

Le plan complet des cinq lots (batterie, basse, accords, mélodie vocale) est
dans `docs/transcription.md`.

## [non publié] — Les paroles, accrochées aux sections

Le réflexe, pour afficher des paroles, c'est le `.lrc` : des horodatages et un
texte qui défile avec la position de lecture. Il est faux ici. Asaph est un
lecteur non-linéaire — on saute au refrain, on boucle un pont trois fois — et un
texte piloté par `currentTime` se désynchronise à la première boucle, précisément
quand on a le plus besoin d'y croire.

Les paroles vivent donc en **blocs rattachés aux sections**. Boucler ne dérange
rien : le bloc n'a jamais eu de raison de bouger.

### ✨ Ajouté
- **Éditeur de paroles dans PRÉPARER.** Un bloc = un texte, une étiquette, et
  les sections où il se chante. Un bloc peut en viser plusieurs : un refrain
  chanté trois fois ne s'écrit qu'une fois, et se corrige au même endroit.
- **Import de fichiers** `.txt` (paragraphes), `.lrc` (horodatages, découpés sur
  les silences) et **ChordPro** `.cho`/`.pro` (directives et accords). Le format
  est deviné quand l'extension ne dit rien, et l'encodage Windows-1252 est
  reconnu — un fichier sorti d'un traitement de texte n'échoue plus sur le
  premier « é ». Les blocs sont rattachés automatiquement par famille
  d'étiquettes (« Couplet 2 » ↔ « Verse 2 »), ou par ordre d'apparition à
  défaut ; ces derniers sont signalés comme devinés tant qu'on ne les a pas
  confirmés.
- **Amorces sur les pastilles de JOUER.** Chaque section porte sa première ligne
  chantée : on navigue par les mots plutôt que par « COUPLET 2 », étiquette
  qu'il faut décoder. Ce n'est pas un ajout au budget fermé de l'écran de scène
  (P4) mais un enrichissement de l'élément existant — le nombre de cibles
  tactiles ne bouge pas.
- **L'amorce dans le décompte de section.** Quatre secondes avant la frontière,
  le décompte flottant de PRÉPARER affiche les deux premières lignes de ce qui
  va se chanter, à la place du libellé « Section » — c'est l'instant exact où
  l'information sert. Le décompte d'un repère manuel, lui, ne change pas : il
  n'est rattaché à aucune section, et deviner y afficherait le mauvais couplet.
- **Mode « texte en grand »**, au choix dans Réglages → Général → Paroles. La
  zone de texte n'est pas interactive : pas un bouton, pas un geste. Le choix se
  fait le samedi soir, jamais sur l'écran de scène.
- **Les paroles sur le téléphone.** La télécommande devient aussi l'écran du
  chanteur. Ses quatre touches restent quatre, à leur taille, ancrées en bas.
  Coût réseau nul : le texte ne change qu'au changement de section, et l'état
  publié est déjà dédupliqué avant émission.

- **Les paroles sur les formes d'onde**, au choix dans Réglages → Général →
  Paroles. Le texte se pose sur la section en cours et sur celle qui suit —
  celle-ci plus pâle. Deux sections et pas une de plus : recouvrir toute la
  piste la rendrait illisible comme forme d'onde *et* comme paroles. La section
  visée est celle qui va **réellement** se jouer : un saut armé fait autorité
  sur l'ordre du fichier. Rien n'intercepte le clic, et une section trop étroite
  pour porter un vers reste nue plutôt que d'afficher une lettre suivie de
  points de suspension.

### 🐛 Corrigé
- **Le panneau de saisie des paroles défile.** Un chant à huit blocs en cachait
  la moitié : le panneau vit dans une colonne en `overflow-hidden`, donc les
  blocs du bas n'étaient pas seulement hors écran, ils étaient inatteignables —
  sans barre de défilement pour le suggérer — et le mixer sous eux était tronqué
  au passage. Le panneau ne prend plus que la moitié de la colonne, et les blocs
  défilent chez eux.
- **La recette PyInstaller ne recopie plus la liste des migrations.** Elle la
  dupliquait, et la duplication avait pris du retard : l'exécutable se
  construisait sans une plainte puis mourait au premier lancement sur
  `ModuleNotFoundError: asaph.db.migrations.v008_lyrics`. `asaph.spec` lit
  désormais `_MIGRATION_MODULES` chez le migrateur, et refuse de construire s'il
  n'y trouve rien.

### 🔒 Ce qui est garanti par un test
- L'import **n'enregistre rien** : il propose, l'éditeur dispose. Un analyseur
  de texte libre se trompe forcément quelque part, et il ne doit pas écraser une
  saisie faite à la main.
- Le texte survit à `sections/redetect`, qui régénère tous les identifiants de
  sections : le rattachement devient orphelin, le texte reste. On répare un
  lien, on ne resaisit pas un chant.
- Le nombre de messages WebSocket par culte est inchangé.

## [non publié] — Charger un chant ne met plus la machine à genoux

Tout l'audio d'Asaph vit décodé en mémoire, et le compte est brutal : une
seconde de stéréo 44,1 kHz pèse 353 ko, donc un stem de neuf minutes fait
190 Mo et les six d'un chant **plus d'un gigaoctet**. Les `.opus` font 8 Mo sur
le disque ; décodés, ils en font vingt-cinq fois plus. C'est ce qu'on allouait à
chaque changement de chant, d'un coup.

### ⚡ Performance
- **Les stems coupés ne sont plus décodés d'office** en dessous de 8 Go de
  mémoire. La voix est mutée par défaut — le worship leader chante lui-même —
  et on décodait quand même ses 190 Mo en arrière-plan, pour personne. Elle est
  désormais chargée au moment où on la démute ou la met en solo. Le mixer
  distingue les deux états : point plein qui clignote pour une piste qui arrive,
  cercle vide pour une piste en veille.
- **Les stems sont décodés un par un** au lieu d'être confiés en bloc à
  `Tone.Players`. Cinq `decodeAudioData` simultanés saturent une machine à
  quatre cœurs pendant tout le chargement, et ça s'entend : le pad qui joue
  par-dessus hoquette, l'interface décroche. Ça n'économise pas de mémoire — les
  buffers coexistent de toute façon — mais ça écrête le pic de calcul. Deux
  effets de bord : la barre de progression avance à chaque stem plutôt que de
  sauter de 70 % à 100 %, et une vague abandonnée s'arrête en chemin au lieu de
  décoder le reste pour rien.

## [non publié] — Le pad tient tout le culte

### ✨ Ajouté
- **Réglage *Pad continu*** (Réglages → Audio & pad, ou la bascule `CONT` du
  panneau Pad). La nappe ne s'efface plus derrière les stems quand la lecture
  démarre : elle tient sous les chants, suit la tonalité de chacun et ne
  s'arrête qu'au bouton `PAD`. C'est la façon dont on se sert d'un pad du
  commerce pendant un culte — il tourne du début à la fin, ce sont les chants
  qui entrent et sortent par-dessus. Le comportement d'origine, où la nappe sert
  de transition entre deux morceaux, reste celui par défaut.

### 🐛 Corrigé
- **La pause remonte le pad que la lecture avait effacé.** Le garde-fou de
  `fadeOutPad` annulait la destruction du pad quand la lecture s'était arrêtée
  entre-temps, mais pas la rampe déjà lancée : une pause au milieu de la
  descente laissait une nappe allumée dans l'interface et muette dans la salle.

### ⚡ Performance
- **Le budget du cache de pads suit la mémoire de la machine** — douze minutes
  en dessous de 8 Go, vingt au-dessus, trente à partir de 16, au lieu de trente
  partout. Une seconde de stéréo décodée pèse 353 ko : trente minutes font
  640 Mo, à côté des six stems décodés du chant courant. Le raisonnement musical
  (« garder celui qu'on joue et celui d'où l'on vient ») était juste, le compte
  ne l'était pas. Douze minutes tiennent un pad long ; un fondu enchaîné en fait
  cohabiter deux le temps du fondu, sans coupure, puis la pointe retombe.
- **Le pad du chant suivant n'est plus décodé d'avance en dessous de 8 Go.**
  Ce second pad de ~230 Mo s'ajoutait à celui qui joue et aux stems du chant
  courant. La nappe démarre de toute façon à l'instant du clic sur un pad déjà
  décodé, puis rejoint la bonne tonalité : le préchauffage épargne ce
  rattrapage, il n'en est pas la condition.

## [non publié] — Le pad arrive à l'heure

Le pad fichier mettait plusieurs secondes à sonner, et il claquait au lieu de
fondre quand on changeait de chant. Trois causes indépendantes, qui se
cumulaient exactement au pire moment — celui où la nappe est censée couvrir le
passage d'un morceau à l'autre.

Mesuré sur un pad du pack Arisen Worship (21 Mo, 11 min) : **391 ms de
téléchargement, 5,2 s de décodage.** Ce n'était donc pas un chargement lent,
c'était un décodage — et il tombait sur le clic. Le pad sonne désormais **158 ms
après le clic**, silence vérifié avant.

### 🐛 Corrigé
- **Le pad démarre sur ce qui est déjà décodé, au lieu d'attendre le fichier de
  la bonne tonalité.** N'importe quel pad du pack sait rendre n'importe quelle
  tonalité : `semitoneDistance` passe toujours par le plus court chemin, donc
  jamais plus de six demi-tons — la limite du granulaire. On démarre donc
  immédiatement sur le pad déjà en mémoire, et on rejoint le fichier enregistré
  dans la bonne tonalité par fondu enchaîné dès qu'il est décodé, sans que
  personne ait attendu. Si la tonalité change entre-temps, c'est la décision la
  plus récente qui l'emporte et le rattrapage est abandonné.
- **Le premier décodage de la session est payé au démarrage de l'application**,
  pendant que l'écran finit de s'afficher — le seul moment où ces cinq secondes
  ne tombent pas sur un clic.
- **Le pad n'est plus arrêté net au changement de chant.** `loadSong` appelait
  `stopPad()`, c'est-à-dire `stopAll()` : coupure sèche, sans le moindre fondu,
  suivie d'une reconstruction complète du graphe quelques lignes plus bas. Le
  commentaire du code disait pourtant « le pad démarre avant l'arrêt des stems :
  c'est lui qui comble le trou ». Il tourne désormais sans interruption et se
  recale sur la nouvelle tonalité — en glissant jusqu'à deux tons d'écart, par
  fondu enchaîné au-delà.
- **Le son décodé survit au graphe qui l'a demandé.** Un pad du commerce dure un
  quart d'heure : le décoder coûte une à trois secondes de calcul, et c'était
  refait à chaque chant, chaque tonalité, chaque changement de texture. Le
  nouveau cache (`padBuffers.ts`) garde les pads décodés, borné en **secondes de
  son détenues** et non en nombre de fichiers — la seule mesure proportionnelle
  à la mémoire, quand un buffer d'onze minutes pèse 230 Mo. Deuxième usage du
  même pad : instantané.
- **Le fondu d'entrée attend le fichier.** `startPad` armait sa rampe dans la
  foulée de l'appel : sur un pad froid, les deux secondes de fondu s'écoulaient
  dans le silence, puis la nappe entrait d'un coup à plein niveau. Un fondu qui
  ne fondait rien.
- **Le fondu enchaîné n'éteint plus l'ancien pad avant que le nouveau sonne.**
  Les deux rampes partaient à l'appel ; si le nouveau fichier mettait trois
  secondes à se décoder, le fondu laissait un trou de trois secondes. Elles
  partent maintenant ensemble, à l'instant où le nouveau a réellement du son.

### ⚡ Performance
- **Le pad du chant suivant est décodé d'avance**, au moment où l'on précharge
  ses stems : c'est là qu'on sait quelle tonalité vient, et le seul moment où
  l'on a du temps devant soi. Choisir un pack dans les réglages déclenche le
  même préchauffage.
- **Le fichier de pad est servi avec `Cache-Control: immutable`.** Un
  identifiant de pad désigne toujours le même fichier : le navigateur n'a plus à
  revalider quinze mégaoctets avant de les jouer.

## [non publié] — Une seule bibliothèque, quel que soit le lanceur

### 🐛 Corrigé
- **La barre du haut passe de 56 à 80 px.** Sa colonne centrale empile deux
  rangées — le transport (40 px) et la navigation par sections (24 px), séparées
  de 6 px — soit 70 px dans une barre qui n'en faisait que 56 : la rangée des
  sections débordait de 7 px en haut et en bas dès qu'un chant était chargé. La
  hauteur reste fixe plutôt qu'automatique, car cette seconde rangée n'apparaît
  qu'une fois le chant chargé : une barre qui grandirait à ce moment-là ferait
  sauter tout l'écran sous elle.
- **`XDG_DATA_HOME` n'est plus consulté sous Linux.** Les environnements
  confinés la réécrivent vers leur bac à sable : un terminal ouvert depuis VS
  Code en snap donne `~/snap/code/254/.local/share`, et Asaph y créait une
  bibliothèque parallèle. Deux façons de lancer la même app montraient deux
  jeux de chants différents — et le moteur de séparation installé d'un côté
  était réclamé de nouveau de l'autre. `default_data_dir()` s'ancre désormais
  sur `$HOME` ; `ASAPH_DATA_DIR` reste la seule surcharge. `dev.sh` et
  `start.sh` figeaient déjà la variable de leur côté : le correctif rend ce
  garde-fou superflu et couvre tous les autres lanceurs, exécutable compris.

## [non publié] — Pad granulaire

Le pad sonnait monocorde, et pour une raison qui ne tenait pas au synthé : quelle
que soit la source, il jouait toujours *exactement* la même chose. Le synthé
tenait un accord figé ; le mode fichier bouclait un `Player` à partir d'un offset
de 3 s, donc chaque lancement partait du même endroit et repassait au même
endroit. Passer aux fichiers MP3 sans rien d'autre aurait échangé une boucle
monocorde contre une autre.

Le mode fichier est donc relu par **synthèse granulaire** (`Tone.GrainPlayer`),
qui découple la hauteur de la vitesse de lecture. Un pad est du son tenu sans
transitoire — le cas où le granulaire ne laisse pas d'artefact.

### 🎹 Ce que ça change à l'usage
- **Un seul fichier couvre les douze tonalités.** La hauteur vient de `detune`,
  plus du choix d'un fichier. Un pack incomplet — ou d'un seul fichier — est
  jouable ; la tonalité manquante est transposée depuis la plus proche, par le
  plus court chemin. Le pack public le plus propre (Pixabay / Arisen_Worship)
  n'a pas de La : il se joue quand même.
- **Les modulations glissent.** Jusqu'à deux tons d'écart, le changement de
  tonalité se joue en *modulant* sur le fichier courant au lieu d'enchaîner vers
  un autre — ce que fait un clavier qui monte d'un ton au dernier refrain, et ce
  qu'un fondu enchaîné ne sait pas faire. Au-delà, on reprend le fichier
  enregistré dans la bonne tonalité.
- **La boucle ne se répète plus.** Plusieurs couches parcourent le même fichier à
  des vitesses sans rapport rationnel simple, et chacune entre à un point tiré au
  hasard. Deux lancements du même pad ne sonnent jamais pareil.
- **Le sélecteur de preset garde son sens en mode fichier** : `warm`, `bright` et
  `strings` n'y désignent plus une forme d'onde mais un empilement de couches.
- **Le mode fichier suit enfin le chant suivant.** `syncPadToSongKey` ne traitait
  que le synthé : en mode fichier, la nappe restait dans l'ancienne tonalité tant
  qu'on ne touchait pas la grille des clés à la main.

### 🐛 Corrigé
- **Limite d'envoi des pads portée de 10 à 60 Mo.** Un pad du commerce dure dix à
  vingt minutes — c'est ce qui lui évite de tourner en rond de façon audible — et
  pèse donc 15 à 30 Mo. L'ancienne limite rejetait la quasi-totalité des packs
  réellement distribués.
- **Le fichier n'est téléchargé et décodé qu'une fois** et le buffer est partagé
  par les couches. Une requête par couche, c'était quatre fois le même
  téléchargement de quinze mégaoctets.
- **Le pad fichier était muet.** Le partage du buffer ci-dessus se retournait
  contre lui-même : dans Tone.js, une couche branchée sur un buffer encore vide
  s'inscrit sur son `onload` en **écrasant** ce qui s'y trouvait. Les couches se
  chassaient l'une l'autre, et emportaient au passage le `onload` qui servait à
  savoir que le fichier était arrivé. Résultat : la promesse d'attente ne se
  résolvait jamais, aucune couche ne démarrait, et une seule d'entre elles avait
  reçu le son de toute façon. Le chargement est désormais suivi par la promesse
  de `load()`, et le son remis explicitement à chaque couche à son arrivée.
- **`attachFile` libère le fichier sortant** au lieu de le laisser derrière lui.

### 🧪 Tests
- `GranularPad.test.ts` (23) et `padFichier.test.ts` (17) : la décision
  glisser-ou-enchaîner, la transposition par le plus court chemin, le partage du
  buffer, et l'absence d'horloge ou de nœud survivant à un `dispose()`.
- Le mock de Tone.js reproduit désormais l'écrasement de `onload` au lieu de
  partager une référence. C'est ce raccourci qui laissait les tests au vert
  pendant que le pad fichier ne sortait aucun son.

Le sourcing des fichiers et le détail du moteur sont dans [pads.md](pads.md).

## [non publié] — Lot 9 : nettoyage post-refonte

Aucune de ces lignes ne change ce que voit l'utilisateur. C'est le dernier lot du
chemin critique : on retire le poids mort que les huit lots précédents ont rendu
visible, et on remet les garde-fous à leur vraie place.

### 🧹 Poids mort retiré
- **`asaph/web-legacy/`** supprimé : dix fichiers de l'interface d'avant React,
  qu'aucun script, aucune CI et aucun paquet ne référençait plus.
- **Constantes de rétro-compatibilité de `config.py`** (`BASE_DIR`, `STEM_NAMES`,
  `PORT`…) supprimées. Elles figeaient la configuration à l'import du module :
  tout code qui les lisait ignorait `ASAPH_DATA_DIR`. `get_settings()` est
  désormais le seul accès.
- **`stem_separator._extract_audio`** supprimé, au profit de
  `services/transcode.extract_audio` qu'il dupliquait — la copie lisait encore le
  taux d'échantillonnage par une constante figée, et levait `RuntimeError` là où
  le reste de la chaîne lève `TranscodeError`.
- **`POST /api/songs/preview`** (route de rétro-compatibilité) supprimée : plus
  aucun client ne l'appelait. `POST /api/previews` la remplace depuis longtemps.
- **Racine du dépôt rangée** : le journal d'implémentation de 43 ko et
  `OPTIMIZATIONS.md` descendent sous `docs/archive/` ; le `Magenta_RT.md` de la
  racine était un doublon exact de `docs/research/Magenta_RT.md` et disparaît.

### 🎚️ Écran JOUER
- **Le panoramique par stem reste dans PRÉPARER.** Il n'a jamais été dans JOUER
  depuis le Lot 3 ; `playBudget.test.ts` le verrouille désormais dans les deux
  sens — interdit dans `screens/play/`, exigé dans `Mixer/PanKnob.tsx`.

### 🔍 Ce que les outils voyaient sans le dire
- **`ruff check .` propre** : 366 avertissements corrigés, aucune règle éteinte.
  Douze `subprocess.run` sans `check` explicite, dix écritures de fichier
  bloquant la boucle d'évènements (un envoi de 200 Mo figeait la progression et
  toute autre requête — corrigé par `anyio`), sept `except Exception` muets qui
  avalaient la cause d'un import raté, trois variables mortes.
- **`npm run lint` propre sans filet** : `eslint-suppressions.json` supprimé.
  Les 21 `any` gelés depuis le Lot 0 sont typés pour de bon — dont les six casts
  du store racine, qui tombent parce que `settingsSlice` et `worshipSlice` sont
  enfin typés contre `RootStore`.
- **La forme d'onde décorative du panneau de détails ne saute plus** : elle était
  tirée au sort à chaque rendu.
- **Les deux lints sont maintenant des gates CI**, backend comme frontend.

### 📈 Couverture
- `coverage.run.omit` réduit de **8 modules à 2** : ne restent que les deux
  points d'entrée de processus (`asaph/__main__.py`, `asaph/worker/__main__.py`).
  Les routes, le serveur et les services de transcodage sont désormais mesurés.
- Deux surfaces qui n'avaient aucun test en ont : les **réglages et les pads**
  (17 tests) et l'**export/import de bibliothèque** (11 tests), aller-retour
  compris.

### 📊 Statistiques
- **473** tests backend (+28), **495** tests frontend (+5), **4** Playwright.
- Couverture backend **84,6 %** avec `omit` réduit (contre 88,9 % avec 8 modules
  masqués — le chiffre baisse, ce qu'il mesure augmente).
- Fichiers suivis par git : **328 → 318** (douze retirés, deux tests ajoutés).

---

## [non publié] — Lot 8 : pré-vol et garantie dimanche

### 🛟 Ce qui ne doit pas tomber un dimanche matin

#### Pré-vol
- **Nouveau panneau « Pré-vol »** sur PRÉPARER (bouton dédié dans la barre du
  haut), et proposé de lui-même au lancement du culte quand une vérification est
  au rouge — jamais pour une simple réserve.
- Huit vérifications : chants prêts, **fichiers réellement présents sur le
  disque**, stems en cache local, sortie audio et son nom, test de son, espace
  disque, batterie, télécommande.
- Chaque ligne dit ce qui ne va pas **et** ce qu'il faut faire.
- Bouton « Tout précharger » quand le cache local est incomplet.
- **Test de son** : deux secondes de bruit rose à −18 dBFS, vumètre, puis la
  question « l'avez-vous entendu ? ». Croisée avec le niveau mesuré, la réponse
  distingue « Asaph ne produit rien » de « la panne est en aval ».
- `GET /api/preflight` : espace disque et intégrité des stems, vus du serveur.

#### Reprise après crash
- L'état du culte (chant, position, mixage, volume) est enregistré au plus une
  fois par seconde pendant la lecture, et à chaque changement qui compte.
- Au relancement, si l'état a moins de 4 h : « Reprendre *10 000 Reasons* à
  2:14 ? [Reprendre] [Recommencer] ». La lecture ne repart pas toute seule.

#### Fonctionner serveur arrêté
- **Service worker** précachant le bundle et `index.html` (5,3 ko gzip). Les
  stems ne passent pas par lui : c'est le cache OPFS qui s'en charge.
- **File d'écriture** : mixage, fondus, sections et repères modifiés pendant que
  le serveur est arrêté sont gardés et renvoyés à son retour, sans doublon.

#### Résilience audio
- Un contexte audio endormi (veille, appel téléphonique sur iOS) est réveillé
  automatiquement, et le bandeau le signale.
- Un changement de sortie — casque débranché, enceinte Bluetooth connectée — est
  annoncé au lieu de passer inaperçu.

#### Garde-fous
- Confirmation avant de fermer l'onglet pendant la lecture, ou tant qu'une
  écriture attend de repartir.

### 📊 Statistiques
- **385** tests backend (+14), **490** tests frontend (+198), couverture backend
  **88,5 %**.
- `asaph/routes/system.py` devient `asaph/routes/health.py` (santé + pré-vol).

---

## [0.4.0] - 2026-04-13

### 🎉 Détection de Sections & Navigation Non-Linéaire

#### Détection Intelligente
- **Labels automatiques** : Intro, Verse, Chorus, Bridge, Outro (au lieu de Section A, B, C)
- **Algorithme amélioré** : Analyse d'énergie RMS, similarité chroma/MFCC, position dans le morceau
- **Numérotation automatique** : Verse 1, Verse 2, Chorus 1, Chorus 2, etc.
- **Couleurs par type** : Intro (bleu), Verse (vert), Chorus (magenta), Bridge (amber), Outro (indigo)
- **Détection de répétitions** : Identifie les sections similaires via corrélation

#### Navigation par Sections
- **SectionNavControls** : Nouveau composant dans TopBar
  - Bouton Previous Section (⏮) - Raccourci: `[` ou `Shift+←`
  - Bouton Next Section (⏭) - Raccourci: `]` ou `Shift+→`
  - Bouton Loop Section (🔁) - Raccourci: `L`
  - Indicateur section active (nom + couleur)
- **États visuels** : Loop ON/OFF avec glow magenta
- **Navigation intelligente** : Modes "immediate" vs "finish_first"

#### Loop de Section
- Loop continu sur section active
- Quantification optionnelle sur le beat
- Points de loop dynamiques (début/fin de section)
- Désactivation automatique en changeant de section (optionnel)

### 📊 Statistiques
- **1 fonction backend** : `_label_sections_intelligently()` + `_compute_section_similarity()`
- **1 composant frontend** : SectionNavControls.tsx
- **Améliorations** : audio_analyzer.py, TopBar.tsx, Library.tsx

---

## [0.2.0] - 2026-04-13

### 🎉 Ajouts Majeurs

#### Library DAW-style
- **BrowserList** : Vue en colonnes triables (titre, artiste, BPM, key, durée, date)
- **DetailsPanel** : Panneau de détails avec métadonnées, waveform preview, actions
- **LibraryToolbar** : Recherche en temps réel, import/export bibliothèque
- Support double-clic pour charger rapidement un chant
- Indicateurs visuels de statut (processing, ready, error) avec barres de progression

#### Système de Cues (Mode Live)
- **CueEditor** : Création de marqueurs à n'importe quel timestamp
- **CueNotification** : Countdown visuel avant chaque cue
- **5 types de cues** : Modulation, Dynamique, Solo, Break, Custom
- Configuration : couleur (6 presets), message personnalisé, countdown (secondes)
- Navigation : Clic sur timestamp pour seek

#### Design System Logic Pro
- Application complète du design Logic Pro sur tous les composants
- Palette : Magenta #d946ef (primaire), surfaces dark (#1e1e1e, #2a2a2a, #3a3a3a)
- Typographie dense (9-12px), style DAW professionnel
- Variables CSS centralisées dans index.css
- Cohérence visuelle sur 20 composants

### 🛠️ Améliorations

- **Utils** : Fonctions formatDuration() et formatFileSize()
- **App.tsx** : Intégration CueEditor + CueNotification
- **Tous les composants** : Alignement design Logic Pro
- Meilleure organisation du code (séparation Library/, utils/)

### 🗑️ Suppressions

- Design Spiritual Brutalism (non retenu)

### 📊 Statistiques

- **20 fichiers modifiés**
- **1891 insertions, 854 suppressions**
- **5 nouveaux composants**

---

## [0.1.0] - 2026-04-11

### Issues Critiques Résolues
- ✅ Model path configurable (BS-RoFormer checkpoint)
- ✅ Validation complète des fichiers upload
- ✅ Prévention des async connection leaks
- ✅ Sync version pyproject.toml ↔ server.py

### Fonctionnalités de Base
- Import audio/vidéo
- Séparation 2-pass (BS-RoFormer + HTDemucs 6s)
- Détection BPM, tonalité, sections
- Playback multi-piste synchronisé
- Mixeur avec mute/solo/volume
- PadPanel (pads d'ambiance)
- Export/Import bibliothèque

---

## À Venir

### [0.2.1] - Prochaine version
**Priorité : Test Suite (Issue Critique)**
- Structure pytest + fixtures
- Tests unitaires (services, repositories)
- Tests API (19 endpoints)
- Tests E2E (import → séparation → playback)
- Objectif : 80% coverage

### [0.2.2] - Setlists
- Créer/éditer setlists pour cultes
- Drag & drop pour réordonner
- Pré-configuration stems par chant
- Auto-enchaînement
- Bouton "LANCER LE CULTE"

### [0.3.0] - "Mieux que YouTube"
- Transposition (pitch shift)
- Changement de tempo (time stretch)
- Boucle de section (A-B repeat)
- Import par URL (YouTube, Spotify)

### [0.4.1] - Suite "Comme un vrai groupe"
- [ ] Paroles synchronisées (import LRC ou Whisper)
- [ ] Click track avec cues de sections
- [ ] Détection tempo auto-adjust (suit le chanteur)
- [ ] Amélioration détection sections (machine learning)

---

*Pour plus de détails sur les fonctionnalités, voir [FEATURES.md](FEATURES.md)*
