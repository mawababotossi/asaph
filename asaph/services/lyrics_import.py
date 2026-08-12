"""Convertit un fichier de paroles en blocs, et les accroche aux sections.

Trois formats entrent ici, et ce sont ceux qu'une église a réellement sous la
main : le texte brut copié des slides du dimanche, le `.lrc` trouvé en ligne, et
le ChordPro exporté par OnSong ou SongSelect. Aucun ne demande de dépendance —
c'est du découpage de chaînes, et c'est précisément ce qui permet de le tester
exhaustivement.

Rien ici ne touche la base. La route appelle `analyser`, renvoie le résultat, et
c'est l'utilisateur qui décide de l'enregistrer après l'avoir corrigé : un
analyseur de texte libre se trompe forcément quelque part, et il ne doit pas
écraser en silence un texte déjà saisi.
"""

from __future__ import annotations

import re
import unicodedata

from ..models import LyricBlock, LyricLine, SongSection

#: Écart de silence, en secondes, à partir duquel un `.lrc` change de bloc.
#: Quatre secondes séparent deux couplets sans couper une respiration entre
#: deux lignes — même dans une ballade tenue.
SEUIL_BLOC_LRC = 4.0

#: Plafond de taille du fichier reçu, en octets. Les paroles d'un chant tiennent
#: en deux kilo-octets ; un mégaoctet laisse passer un recueil entier collé par
#: erreur tout en fermant la porte à un fichier qui n'a rien à faire là.
MAX_TAILLE_OCTETS = 1024 * 1024

#: Les mots qui désignent une partie de chant, et la famille où ils tombent.
#: Le classement sert à rapprocher l'étiquette d'un bloc du libellé d'une
#: section : « Couplet 2 » et « Verse 2 » doivent se retrouver.
_FAMILLES: dict[str, str] = {
    "couplet": "couplet",
    "verse": "couplet",
    "strophe": "couplet",
    "refrain": "refrain",
    "chorus": "refrain",
    "prerefrain": "prerefrain",
    "prechorus": "prerefrain",
    "pont": "pont",
    "bridge": "pont",
    "intro": "intro",
    "introduction": "intro",
    "outro": "outro",
    "final": "outro",
    "coda": "outro",
    "fin": "outro",
    "tag": "tag",
    "instrumental": "instrumental",
    "interlude": "instrumental",
    "solo": "instrumental",
}

#: Une ligne d'un `.lrc` : un ou plusieurs horodatages, puis le texte.
_HORODATAGE = re.compile(r"\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]")

#: Une directive ChordPro : `{soc}`, `{start_of_verse}`, `{comment: Pont}`.
#: Ancrée sur toute la ligne : une accolade au milieu d'une parole n'en est pas une.
_DIRECTIVE = re.compile(r"^\s*\{\s*([a-z_]+)\s*(?::\s*(.*?))?\s*\}\s*$", re.IGNORECASE)

#: La même, sans ancrage, pour reconnaître un fichier dont l'extension ne dit
#: rien. `_DIRECTIVE` s'applique ligne à ligne et ne trouverait rien dans un
#: contenu entier.
_DIRECTIVE_LIBRE = re.compile(r"\{\s*[a-z_]+\s*(?::[^}]*)?\}", re.IGNORECASE)

#: Un accord entre crochets. Volontairement strict : `[Am7]` et `[G/B]` sont des
#: accords, `[Couplet 1]` est une étiquette, et les confondre viderait le texte.
_ACCORD = re.compile(r"\[([A-G](?:#|b)?(?:[a-zA-Z0-9+\-#/º°]{0,10}))\]")

#: Une étiquette de bloc en tête de paragraphe : « [Refrain] », « Couplet 2 : ».
_ETIQUETTE = re.compile(r"^\s*[\[(]?\s*([A-Za-zÀ-ÿ' -]{2,20})\s*(\d{1,2})?\s*[\])]?\s*:?\s*$")

_DEBUTS_CHORDPRO = {
    "soc": "Refrain",
    "start_of_chorus": "Refrain",
    "sov": "Couplet",
    "start_of_verse": "Couplet",
    "sob": "Pont",
    "start_of_bridge": "Pont",
    "sot": "Tag",
    "start_of_tab": "Instrumental",
    "sog": "Instrumental",
    "start_of_grid": "Instrumental",
}

_FINS_CHORDPRO = {
    "eoc", "end_of_chorus", "eov", "end_of_verse", "eob", "end_of_bridge",
    "eot", "end_of_tab", "eog", "end_of_grid",
}

#: Directives d'entête, qui décrivent le chant et non son texte.
_ENTETES_CHORDPRO = {
    "title", "t", "subtitle", "st", "artist", "composer", "lyricist",
    "copyright", "album", "year", "key", "time", "tempo", "duration",
    "capo", "meta", "columns", "col", "new_song", "ns",
}


# ---------------------------------------------------------------------------
# Décodage
# ---------------------------------------------------------------------------

def decoder(octets: bytes) -> str:
    """Rend le texte d'un fichier dont on ne choisit pas l'encodage.

    Un fichier de paroles arrive d'un traitement de texte, d'un logiciel de
    projection ou d'un site web, et il est régulièrement en Windows-1252. Ne
    tenter que l'UTF-8 ferait échouer l'import sur le premier « é ».
    """
    for encodage in ("utf-8-sig", "utf-8", "cp1252"):
        try:
            return octets.decode(encodage)
        except UnicodeDecodeError:
            continue
    # Dernier recours : on préfère un caractère de remplacement visible et
    # corrigeable dans l'éditeur à un import refusé.
    return octets.decode("latin-1", errors="replace")


# ---------------------------------------------------------------------------
# Classement des étiquettes
# ---------------------------------------------------------------------------

def _sans_accent(valeur: str) -> str:
    decompose = unicodedata.normalize("NFD", valeur)
    return "".join(c for c in decompose if not unicodedata.combining(c))


def classer(label: str) -> tuple[str, int | None] | None:
    """Range un libellé dans une famille, avec son numéro s'il en a un.

    « Couplet 2 » → `("couplet", 2)`. « Refrain » → `("refrain", None)`.
    « Section C » → `None`, parce que la détection automatique de sections
    nomme ainsi ce qu'elle n'a pas su reconnaître : prétendre le classer
    inventerait une information.
    """
    nu = _sans_accent(label).lower()
    mots = re.findall(r"[a-z]+", nu.replace("-", "").replace("_", ""))
    famille = next((_FAMILLES[m] for m in mots if m in _FAMILLES), None)
    if famille is None:
        return None
    numeros = re.findall(r"\d+", nu)
    return famille, int(numeros[0]) if numeros else None


# ---------------------------------------------------------------------------
# Analyseurs
# ---------------------------------------------------------------------------

def _bloc(label: str, lignes: list[LyricLine]) -> LyricBlock | None:
    utiles = [ligne for ligne in lignes if ligne.text.strip() or ligne.chords]
    return LyricBlock(label=label.strip(), lines=utiles) if utiles else None


def analyser_texte(contenu: str) -> list[LyricBlock]:
    """Texte brut : un paragraphe = un bloc, sa première ligne peut l'étiqueter."""
    blocs: list[LyricBlock] = []
    for paragraphe in re.split(r"\n\s*\n", contenu.replace("\r\n", "\n")):
        lignes = [ligne.rstrip() for ligne in paragraphe.split("\n")]
        lignes = [ligne for ligne in lignes if ligne.strip()]
        if not lignes:
            continue

        label = ""
        entete = _ETIQUETTE.match(lignes[0])
        # Une étiquette n'en est une que si elle nomme une partie de chant. Sans
        # cette vérification, un couplet d'une seule ligne perdrait sa ligne.
        if entete and classer(entete.group(0)) is not None and len(lignes) > 1:
            # Chaque partie est nettoyée séparément : la classe de caractères de
            # `_ETIQUETTE` capture les espaces, et « Couplet » suivi de « 1 »
            # donnerait sinon « Couplet  1 ».
            label = " ".join(
                part.strip() for part in entete.groups() if part and part.strip()
            )
            lignes = lignes[1:]

        bloc = _bloc(label, [LyricLine(text=ligne.strip()) for ligne in lignes])
        if bloc:
            blocs.append(bloc)

    return _numeroter(blocs)


def analyser_lrc(contenu: str) -> list[LyricBlock]:
    """`.lrc` : des lignes horodatées, découpées en blocs sur les silences."""
    horodatees: list[LyricLine] = []

    for ligne in contenu.replace("\r\n", "\n").split("\n"):
        marques = list(_HORODATAGE.finditer(ligne))
        if not marques:
            continue
        texte = _HORODATAGE.sub("", ligne).strip()
        for marque in marques:
            minutes, secondes, fraction = marque.groups()
            # Le champ fractionnaire vaut des centièmes sur deux chiffres et des
            # millièmes sur trois : le lire sans regarder sa longueur décalerait
            # d'un facteur dix les fichiers en millisecondes.
            reste = float(f"0.{fraction}") if fraction else 0.0
            horodatees.append(
                LyricLine(
                    text=texte,
                    at=int(minutes) * 60 + int(secondes) + reste,
                )
            )

    horodatees.sort(key=lambda ligne: ligne.at or 0.0)

    blocs: list[LyricBlock] = []
    courant: list[LyricLine] = []
    for ligne in horodatees:
        silence = (
            courant
            and ligne.at is not None
            and courant[-1].at is not None
            and ligne.at - courant[-1].at >= SEUIL_BLOC_LRC
        )
        if silence:
            bloc = _bloc("", courant)
            if bloc:
                blocs.append(bloc)
            courant = []
        # Une ligne vide horodatée ne sert qu'à marquer le silence : elle a
        # fait son travail en bornant le bloc, elle n'entre pas dans le texte.
        if ligne.text:
            courant.append(ligne)

    dernier = _bloc("", courant)
    if dernier:
        blocs.append(dernier)

    return _numeroter(blocs)


def _separer_accords(ligne: str) -> tuple[str, str | None]:
    """Sépare une ligne ChordPro en texte chanté et ligne d'accords alignée."""
    texte: list[str] = []
    accords = ""
    position = 0

    for morceau in re.split(r"(\[[^\]]*\])", ligne):
        if not morceau:
            continue
        accord = _ACCORD.fullmatch(morceau)
        if accord:
            nom = accord.group(1)
            # Coller deux accords sans espace les rendrait illisibles ; les
            # décaler désalignerait la suite. On préfère l'alignement, et
            # l'espace manquant se voit moins qu'un accord au mauvais mot.
            accords = accords.ljust(position) + nom
            continue
        texte.append(morceau)
        position += len(morceau)

    return "".join(texte), accords or None


def analyser_chordpro(contenu: str) -> list[LyricBlock]:
    """ChordPro : les directives donnent les blocs, les crochets les accords."""
    blocs: list[LyricBlock] = []
    courant: list[LyricLine] = []
    label = ""
    commentaire = ""

    def fermer() -> None:
        nonlocal courant, label, commentaire
        bloc = _bloc(label or commentaire, courant)
        if bloc:
            blocs.append(bloc)
        courant = []
        label = ""
        commentaire = ""

    for brute in contenu.replace("\r\n", "\n").split("\n"):
        directive = _DIRECTIVE.match(brute)
        if directive:
            nom = directive.group(1).lower()
            valeur = (directive.group(2) or "").strip()
            if nom in _DEBUTS_CHORDPRO:
                fermer()
                label = valeur or _DEBUTS_CHORDPRO[nom]
            elif nom in _FINS_CHORDPRO:
                fermer()
            elif nom in {"comment", "c", "comment_italic", "ci"}:
                # Un commentaire annonce la partie qui suit — c'est ainsi que
                # la plupart des fichiers marquent leurs couplets, faute de
                # directive dédiée. Il ne sert d'étiquette qu'à un bloc à venir.
                if courant:
                    fermer()
                commentaire = valeur
            elif nom not in _ENTETES_CHORDPRO:
                fermer()
            continue

        if not brute.strip():
            fermer()
            continue

        texte, accords = _separer_accords(brute.rstrip())
        courant.append(LyricLine(text=texte.strip(), chords=accords))

    fermer()
    return _numeroter(blocs)


def _numeroter(blocs: list[LyricBlock]) -> list[LyricBlock]:
    """Donne un numéro aux étiquettes répétées, et une étiquette aux muettes.

    Trois blocs « Couplet » deviennent « Couplet 1 », « Couplet 2 »,
    « Couplet 3 » ; trois blocs sans étiquette deviennent « Partie 1 » et la
    suite. Sans cela l'éditeur afficherait trois lignes identiques, et le
    rattachement par famille n'aurait aucun moyen de les distinguer.
    """
    comptes: dict[str, int] = {}
    for bloc in blocs:
        if not bloc.label:
            continue
        classe = classer(bloc.label)
        if classe and classe[1] is None:
            comptes[classe[0]] = comptes.get(classe[0], 0) + 1

    vus: dict[str, int] = {}
    anonymes = 0
    for bloc in blocs:
        if not bloc.label:
            anonymes += 1
            bloc.label = f"Partie {anonymes}"
            continue
        classe = classer(bloc.label)
        if classe and classe[1] is None and comptes.get(classe[0], 0) > 1:
            vus[classe[0]] = vus.get(classe[0], 0) + 1
            bloc.label = f"{bloc.label.strip()} {vus[classe[0]]}"

    return blocs


#: Les analyseurs, par extension de fichier.
ANALYSEURS = {
    ".txt": analyser_texte,
    ".text": analyser_texte,
    ".md": analyser_texte,
    ".lrc": analyser_lrc,
    ".cho": analyser_chordpro,
    ".chopro": analyser_chordpro,
    ".chordpro": analyser_chordpro,
    ".crd": analyser_chordpro,
    ".pro": analyser_chordpro,
}

EXTENSIONS_ACCEPTEES = frozenset(ANALYSEURS)


def _deviner(contenu: str) -> str:
    """Devine le format quand l'extension ne dit rien d'utile."""
    if len(_HORODATAGE.findall(contenu)) >= 3:
        return ".lrc"
    if _DIRECTIVE_LIBRE.search(contenu) or _ACCORD.search(contenu):
        return ".cho"
    return ".txt"


def analyser(contenu: str, nom_fichier: str = "") -> list[LyricBlock]:
    """Convertit un fichier de paroles en blocs, format deviné si besoin."""
    extension = ""
    if "." in nom_fichier:
        extension = "." + nom_fichier.rsplit(".", 1)[1].lower()
    if extension not in ANALYSEURS:
        extension = _deviner(contenu)
    return ANALYSEURS[extension](contenu)


# ---------------------------------------------------------------------------
# Rattachement aux sections
# ---------------------------------------------------------------------------

def rattacher(blocs: list[LyricBlock], sections: list[SongSection]) -> list[LyricBlock]:
    """Accroche chaque bloc aux sections où il se chante, au mieux.

    Trois stratégies, dans cet ordre. La dernière n'est tentée que si les deux
    premières n'ont rien donné du tout.

    **Par famille et numéro.** « Refrain 2 » va sur la section « Refrain 2 ».
    Un bloc « Refrain » sans numéro va sur *toutes* les sections « Refrain » :
    c'est le cas courant, et c'est ce qui fait qu'un refrain ne s'écrit qu'une
    fois.

    **Par rang dans la famille**, pour les blocs numérotés qui n'ont rien
    trouvé. Un chant réel numérote rarement de façon cohérente des deux côtés :
    la détection nomme la première section « Verse » tout court, et le texte
    l'appelle « Verse 1 ». Sans ce rattrapage, le premier couplet — celui de
    tous les chants — reste orphelin. Le nᵉ bloc d'une famille va donc à la nᵉ
    section de cette famille. Marqué `suppose` si la section visée portait un
    autre numéro : ce serait alors un vrai désaccord, pas un simple silence.

    **Par ordre**, à défaut de tout. La détection automatique produit aussi des
    libellés comme « Section A », qui n'appartiennent à aucune famille ; le nᵉ
    bloc va alors à la nᵉ section. Ces rattachements-là sont toujours marqués
    `suppose` : ils ont de bonnes chances d'être justes, et aucune d'être
    vérifiables.
    """
    for bloc in blocs:
        bloc.section_ids = []
        bloc.suppose = False

    if not sections or not blocs:
        return blocs

    classees = [(section, classer(section.label)) for section in sections]
    accrochees: set[str] = set()

    for bloc in blocs:
        classe = classer(bloc.label)
        if classe is None:
            continue
        famille, numero = classe
        for section, classe_section in classees:
            if classe_section is None or classe_section[0] != famille:
                continue
            # Un bloc numéroté ne vise que la section du même numéro. Un bloc
            # sans numéro les prend toutes — mais pas celles qu'un bloc plus
            # précis a déjà réclamées.
            if numero is not None and classe_section[1] != numero:
                continue
            if numero is None and section.id in accrochees:
                continue
            bloc.section_ids.append(section.id)
            accrochees.add(section.id)

    # Rattrapage par rang. Il tourne après la passe exacte pour tous les blocs :
    # « Verse 2 » doit avoir réclamé sa section avant que « Verse 1 » cherche la
    # première libre de sa famille.
    for bloc in blocs:
        classe = classer(bloc.label)
        if bloc.section_ids or classe is None or classe[1] is None:
            continue
        famille, numero = classe
        rangs = [
            (section, classe_section)
            for section, classe_section in classees
            if classe_section is not None and classe_section[0] == famille
        ]
        if numero > len(rangs):
            continue
        section, classe_section = rangs[numero - 1]
        if section.id in accrochees:
            continue
        bloc.section_ids = [section.id]
        bloc.suppose = classe_section[1] is not None
        accrochees.add(section.id)

    if accrochees:
        return blocs

    for rang, bloc in enumerate(blocs):
        if rang >= len(sections):
            break
        bloc.section_ids = [sections[rang].id]
        bloc.suppose = True

    return blocs
