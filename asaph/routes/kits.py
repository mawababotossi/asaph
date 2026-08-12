"""Kits de batterie installés localement.

Le kit synthétisé et la batterie acoustique sont *embarqués* : ils vivent dans
`asaph/web/public/kits`, partent avec le paquet et sont décrits en dur dans
`asaph/web/src/audio/kits.ts`. Ce module sert la troisième famille — celle qui
ne peut pas voyager.

**Pourquoi une famille à part.** Un kit prélevé sur un enregistrement du
commerce est fait des sons de cet enregistrement. Celui qui possède le disque
peut s'en servir chez lui ; le mettre dans le dépôt en ferait une
redistribution, et aucune écoute ne rendrait cela acceptable. Ces kits vivent
donc dans les données de l'utilisateur, à côté de ses chants et de ses pads —
`data_dir/kits/<identifiant>/`, un manifeste et des échantillons.

**Un répertoire, pas une table.** Les packs de pads passent par la base parce
qu'ils s'éditent depuis l'interface. Un kit s'installe par un script et ne
s'édite pas : le disque *est* l'état, un manifeste par répertoire suffit, et
déposer un dossier suffit à faire apparaître un kit. Rien à migrer, rien à
réconcilier.

**Rien n'est jamais bloquant.** Un manifeste illisible, un identifiant en
double, une couche sans fichier : le kit fautif est écarté avec un message dans
le journal, les autres sont servis. Un dossier mal formé ne doit pas priver de
batterie le dimanche matin.
"""

from __future__ import annotations

import json
import logging
from pathlib import Path

from fastapi import APIRouter
from fastapi.responses import FileResponse

from ..config import get_settings
from ..core.errors import KitNotFoundError
from ..models import LocalKit

log = logging.getLogger(__name__)

router = APIRouter(prefix="/api/kits", tags=["kits"])

#: Nom du manifeste, à la racine du répertoire d'un kit.
MANIFESTE = "kit.json"

#: Extensions d'échantillon acceptées. Opus pour la même raison que les stems —
#: la queue entière d'une cymbale pour quelques dizaines de kilo-octets ; WAV
#: parce qu'un kit fabriqué à la main n'a pas à être encodé pour être essayé.
EXTENSIONS = frozenset({".opus", ".wav", ".ogg", ".flac", ".mp3"})

#: Le navigateur peut garder un échantillon, mais pas éternellement : un kit se
#: corrige et se réinstalle sous le même identifiant, contrairement à un pad.
_CACHE = {"Cache-Control": "private, max-age=3600"}


def _charger(dossier: Path) -> LocalKit | None:
    """Lit le manifeste d'un répertoire de kit. `None` s'il est inexploitable.

    L'identifiant vient du **nom du répertoire** et non du manifeste : c'est lui
    qui sert à construire les URLs, et deux manifestes qui se réclameraient du
    même identifiant rendraient le kit servi imprévisible.
    """
    chemin = dossier / MANIFESTE
    try:
        brut = json.loads(chemin.read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        log.warning("Kit local %s : manifeste illisible (%s)", dossier.name, e)
        return None

    if not isinstance(brut, dict):
        log.warning("Kit local %s : le manifeste n'est pas un objet", dossier.name)
        return None

    brut["id"] = dossier.name
    try:
        kit = LocalKit.model_validate(brut)
    except ValueError as e:
        log.warning("Kit local %s : manifeste invalide (%s)", dossier.name, e)
        return None

    # Une couche dont le fichier manque rendrait la pièce muette sans le dire.
    # Mieux vaut écarter le kit : c'est visible, et ça se répare.
    for piece, couches in kit.pieces.items():
        for couche in couches:
            if not (dossier / couche.file).is_file():
                log.warning(
                    "Kit local %s : %s/%s introuvable, kit ignoré",
                    dossier.name, piece, couche.file,
                )
                return None
    return kit


def kits_installes() -> list[LocalKit]:
    """Les kits lisibles trouvés sur le disque, triés par nom affiché."""
    racine = get_settings().kits_dir
    if not racine.is_dir():
        return []

    kits = [
        kit
        for dossier in sorted(racine.iterdir())
        if dossier.is_dir() and (dossier / MANIFESTE).is_file()
        if (kit := _charger(dossier)) is not None
    ]
    return sorted(kits, key=lambda k: k.name.lower())


def _servir(kit: LocalKit) -> dict:
    """Traduit un manifeste en kit prêt à l'emploi pour le client.

    Le manifeste décrit un contenu de répertoire — des noms de fichiers ; le
    client attend des URLs. La traduction se fait ici, et nulle part ailleurs :
    le manifeste reste vrai même si la route change de chemin demain.
    """
    return {
        "id": kit.id,
        "name": kit.name,
        "credit": kit.credit,
        "local": True,
        "pieces": {
            piece: [
                {
                    "midi": couche.midi,
                    "from": couche.from_,
                    "url": f"{router.prefix}/{kit.id}/samples/{couche.file}",
                }
                for couche in couches
            ]
            for piece, couches in kit.pieces.items()
        },
        "trim": dict(kit.trim),
    }


@router.get("")
@router.get("/", include_in_schema=False)
async def list_kits() -> list[dict]:
    """Inventaire des kits installés localement.

    Les kits embarqués n'y figurent pas : le client les connaît déjà, et les
    faire transiter par le réseau les rendrait indisponibles hors ligne pour
    rien.
    """
    return [_servir(kit) for kit in kits_installes()]


@router.get("/{kit_id}/samples/{filename}")
async def get_kit_sample(kit_id: str, filename: str) -> FileResponse:
    """Sert un échantillon d'un kit installé.

    Le nom de fichier est validé contre le manifeste plutôt que nettoyé : la
    seule chose qu'on accepte de servir est ce que le kit déclare, ce qui règle
    la traversée de répertoire par construction plutôt que par filtrage.
    """
    dossier = get_settings().kits_dir / kit_id
    kit = _charger(dossier) if dossier.is_dir() else None
    if kit is None:
        raise KitNotFoundError(kit_id)

    declares = {couche.file for couches in kit.pieces.values() for couche in couches}
    if filename not in declares:
        raise KitNotFoundError(kit_id, filename)

    chemin = dossier / filename
    if not chemin.is_file():
        raise KitNotFoundError(kit_id, filename)

    return FileResponse(str(chemin), headers=_CACHE)
