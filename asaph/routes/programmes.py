"""Routes du programme de culte.

Le programme dit quels chants on joue, dans quel ordre, et réduits à quelles
sections. C'est la seule donnée d'Asaph qui parle du *déroulé* plutôt que du
contenu : elle ne se range donc pas sur le chant, qui ne sait rien du dimanche
où on le chantera.

Les étapes s'écrivent toujours en entier (`PUT`), jamais une par une : la liste
est ordonnée, et la modifier revient presque toujours à la réordonner.
"""

from __future__ import annotations

import logging

from fastapi import APIRouter
from fastapi.responses import JSONResponse
from pydantic import BaseModel as PydanticBaseModel

from ..db.connection import get_db
from ..models import Programme, ProgrammeStep
from ..repositories.programme_repo import ProgrammeRepository

log = logging.getLogger(__name__)

router = APIRouter(prefix="/api/programmes", tags=["programmes"])

_INTROUVABLE = {"detail": "Programme introuvable"}


@router.get("")
async def list_programmes():
    """Tous les programmes, le plus récent d'abord."""
    async with get_db() as db:
        return [p.model_dump() for p in await ProgrammeRepository(db).list_all()]


class CreateProgrammeBody(PydanticBaseModel):
    name: str = ""
    steps: list[ProgrammeStep] = []
    #: Créer un programme et l'activer dans la foulée est le geste courant du
    #: samedi soir ; l'imposer serait pénible pour un brouillon.
    is_active: bool = False


@router.post("")
async def create_programme(body: CreateProgrammeBody):
    programme = Programme(name=body.name, steps=body.steps, is_active=body.is_active)
    async with get_db() as db:
        await ProgrammeRepository(db).create(programme)
    return programme.model_dump()


class UpdateProgrammeBody(PydanticBaseModel):
    name: str | None = None
    steps: list[ProgrammeStep] | None = None


@router.put("/{programme_id}")
async def update_programme(programme_id: str, body: UpdateProgrammeBody):
    async with get_db() as db:
        repo = ProgrammeRepository(db)
        programme = await repo.update(programme_id, name=body.name, steps=body.steps)
        if programme is None:
            return JSONResponse(status_code=404, content=_INTROUVABLE)
        return programme.model_dump()


@router.put("/{programme_id}/active")
async def activate_programme(programme_id: str):
    """Rend ce programme actif, et lui seul."""
    async with get_db() as db:
        programme = await ProgrammeRepository(db).activate(programme_id)
        if programme is None:
            return JSONResponse(status_code=404, content=_INTROUVABLE)
        return programme.model_dump()


@router.delete("/active")
async def deactivate_programmes():
    """Sort du mode programmé : toute la bibliothèque redevient jouable.

    Déclarée avant la route paramétrée pour que « active » ne soit pas lu comme
    un identifiant de programme.
    """
    async with get_db() as db:
        await ProgrammeRepository(db).deactivate_all()
    return {"ok": True}


@router.delete("/{programme_id}")
async def delete_programme(programme_id: str):
    async with get_db() as db:
        if not await ProgrammeRepository(db).delete(programme_id):
            return JSONResponse(status_code=404, content=_INTROUVABLE)
    return {"ok": True}
