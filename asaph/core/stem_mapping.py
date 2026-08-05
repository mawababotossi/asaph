"""Classement des pistes d'un pack de multitracks vers les six stems d'Asaph.

Un pack du commerce — ou des sites qui en distribuent gratuitement — ne livre
pas six fichiers nommés comme les nôtres. Il en livre douze à vingt : « 01 Kick
In », « Snare Btm », « Bass DI », « Elec Gtr L », « Keys Pad », « Lead Vox »,
« BGV 3 », « Click », « Guide ». Le front, lui, connaît exactement six pistes —
`StemName` est une union fermée, et le mixeur, la forme d'onde et les couleurs
en dépendent.

Il faut donc réduire. Le classement se fait sur le nom du fichier, faute de
mieux : aucun de ces paquets ne porte de métadonnée exploitable, et analyser le
contenu pour deviner qu'un fichier est une caisse claire coûterait cher pour un
résultat moins fiable qu'un nom que l'ingénieur du son a écrit exprès.

Deux règles gouvernent l'ordre des tests, et elles ne sont pas
interchangeables :

- **Le plus spécifique d'abord.** « Bass Gtr » est une basse, pas une guitare ;
  « Lead Vox » est une voix, pas une guitare solo. On teste donc les voix, puis
  la batterie, puis la basse, avant les guitares.
- **Les mots courts se testent en mot entier.** « oh » (overhead) comme
  sous-chaîne attraperait « John » ; « hat » attraperait n'importe quoi. Au-delà
  de trois caractères le risque disparaît et la sous-chaîne rend service
  (« guitare » dans « Acoustic Guitar 2 »).

Trois sortes de fichiers ne sont pas des instruments et sont écartées par
défaut — click, piste de guidage, et **mixage de référence**.

Cette dernière est la plus dangereuse des trois, et la moins visible. Presque
tout pack livre un `mix.mp3` ou un `MixDown.wav` à côté des pistes : la chanson
complète, pour vérification. Rangée dans `other`, elle serait sommée par-dessus
les stems individuelles — chaque instrument compterait double, et couper un
fader ne ferait plus rien puisque l'instrument resterait présent dans le mix.
Le symptôme (« le mixeur ne répond pas ») ne désigne jamais la cause.
"""

from __future__ import annotations

import re
from pathlib import Path

#: Les six bacs du domaine. Doit rester aligné sur `StemName` côté front et sur
#: `Settings.stem_names` — c'est le contrat que le mixeur consomme.
CANONICAL_STEMS = ("vocals", "drums", "bass", "guitar", "piano", "other")

#: Bac de repli pour ce qu'aucune règle ne reconnaît.
FALLBACK_STEM = "other"

#: Marqueur des pistes qui ne sont pas un instrument : guidage et mix complet.
EXCLUDED = "__excluded__"

# Ordre significatif : premier bac dont un jeton correspond l'emporte.
_RULES: tuple[tuple[str, tuple[str, ...]], ...] = (
    (EXCLUDED, (
        # Guidage : ce que le batteur entend au casque et que la salle n'entend pas.
        "click", "metronome", "metronom", "guide", "cue", "count in",
        "countin", "count-in", "tempo track",
        # Mixage de référence livré avec les pistes. « mix » et « 2tk » sont
        # courts, donc testés en mot entier : « mixdown » et « mixage » restent
        # attrapés par leurs propres jetons, et aucun nom d'instrument ne
        # contient ces mots seuls.
        "mix", "mixdown", "mix down", "mixage", "full mix", "rough mix",
        "reference", "ref mix", "master", "2track", "2 track", "2trk", "2tk",
        "stereo mix", "backing track", "final",
    )),
    ("vocals", (
        "vocal", "vox", "bgv", "bvs", "choir", "chorale", "harmony", "harmon",
        "backing vocal", "lead vocal", "voice", "voix", "chant", "acapella",
        "acappella", "spoken",
    )),
    ("drums", (
        "kick", "snare", "tom", "hihat", "hi hat", "hi-hat", "overhead",
        "cymbal", "ride", "crash", "percussion", "perc", "drum", "batterie",
        "shaker", "tambourine", "tamb", "clap", "kit", "room mic", "808",
        "beat", "loop",
        # Abréviations d'usage dans les packs de batterie. Elles ne valent
        # qu'en mot entier — « oh » en sous-chaîne attraperait « John » — et
        # restent faillibles : un fichier nommé d'après un titre commençant par
        # « Oh » serait pris pour un couple d'overheads. Le compromis penche du
        # côté des packs, qui nomment par instrument et jamais par titre.
        "oh", "ohs", "hh", "bd", "sd", "room",
    )),
    ("bass", (
        "bass", "basse", "sub", "upright", "contrabass",
    )),
    ("guitar", (
        "guitar", "guitare", "gtr", "acoustic", "electric", "elec", "banjo",
        "mandolin", "ukulele", "uke", "dobro", "lap steel", "steel",
    )),
    ("piano", (
        "piano", "keys", "keyboard", "rhodes", "wurli", "wurlitzer", "organ",
        "orgue", "synth", "pad", "string", "brass", "horn", "orch", "clavier",
        "harpsichord", "accordion", "cello", "violin", "flute",
    )),
)

#: Jetons courts qui doivent correspondre à un mot entier. Au-delà, la
#: sous-chaîne est sûre et plus utile.
_WHOLE_WORD_MAX_LEN = 3

#: Numéro de piste en tête de nom : « 01 Kick », « 03_Bass DI », « 12. Piano ».
#:
#: Le séparateur est obligatoire, et c'est tout l'intérêt : sans lui, « 2Track »
#: perdrait son « 2 » et « 2trk » ne correspondrait plus — or c'est ainsi que
#: certains packs nomment leur mixage de référence, qu'on doit écarter.
_LEADING_INDEX = re.compile(r"^\s*\d{1,3}(?:\s*[-_.)\]]\s*|\s+)")


def normalize(filename: str) -> str:
    """Ramène un nom de fichier à une suite de mots minuscules séparés d'espaces.

    Le numéro de piste en tête est retiré : il ne dit rien de l'instrument, et
    « 08 » collé à « Bass » empêcherait la correspondance en mot entier.
    """
    base = Path(filename).stem
    base = _LEADING_INDEX.sub("", base)
    base = re.sub(r"[^0-9a-zA-Z]+", " ", base).lower()
    return re.sub(r"\s+", " ", base).strip()


def _matches(token: str, normalized: str, words: set[str]) -> bool:
    if len(token) <= _WHOLE_WORD_MAX_LEN:
        return token in words
    return token in normalized


def classify(filename: str) -> str:
    """Rend le bac de `filename` : un des `CANONICAL_STEMS`, ou `EXCLUDED`.

    Ne lève jamais : un nom que rien ne reconnaît tombe dans `other`, ce qui est
    toujours préférable à un import qui échoue pour une piste mal nommée.
    """
    normalized = normalize(filename)
    if not normalized:
        return FALLBACK_STEM

    words = set(normalized.split())
    for bucket, tokens in _RULES:
        if any(_matches(token, normalized, words) for token in tokens):
            return bucket
    return FALLBACK_STEM


def group(filenames: list[str], *, drop_extras: bool = True) -> dict[str, list[str]]:
    """Range des noms de fichiers par bac, en conservant l'ordre d'origine.

    `drop_extras` à faux range guidage et mix de référence dans `other` au lieu
    de les écarter. Utile pour une équipe qui répète au casque et veut le
    métronome sur une piste qu'elle peut couper elle-même — mais à manier avec
    prudence : un mix de référence ainsi conservé double tous les instruments.

    Les bacs vides ne figurent pas dans le résultat : un chant sans piano n'a
    pas de stem `piano`, plutôt qu'un stem de silence qui pèserait autant que
    les autres.
    """
    buckets: dict[str, list[str]] = {}
    for filename in filenames:
        bucket = classify(filename)
        if bucket == EXCLUDED:
            if drop_extras:
                continue
            bucket = FALLBACK_STEM
        buckets.setdefault(bucket, []).append(filename)

    # Ordre canonique, pour que le mixeur présente toujours les pistes pareil.
    return {name: buckets[name] for name in CANONICAL_STEMS if name in buckets}
