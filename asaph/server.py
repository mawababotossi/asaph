"""Serveur FastAPI principal d'Asaph — bootstrap uniquement.

Ce fichier ne contient plus de logique métier.
Il assemble les composants et démarre l'application.
"""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from .config import get_settings
from .core.errors import AsaphError, NotFoundError, ProcessingError, ValidationError
from .db.connection import get_db
from .db.migrator import run_migrations
from .routes import library, previews, settings as settings_routes, songs, stems

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(name)s] %(message)s")
log = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
# Lifespan (remplace @app.on_event("startup") déprécié)
# ---------------------------------------------------------------------------

@asynccontextmanager
async def lifespan(app: FastAPI):
    """Initialisation au démarrage, nettoyage à l'arrêt."""
    settings = get_settings()
    settings.ensure_dirs()

    async with get_db() as db:
        await run_migrations(db)

    log.info("Asaph démarre sur %s:%d", settings.host, settings.port)
    yield
    log.info("Asaph s'arrête")


# ---------------------------------------------------------------------------
# App factory
# ---------------------------------------------------------------------------

app = FastAPI(title="Asaph", version="0.2.0", lifespan=lifespan)


# ---------------------------------------------------------------------------
# Exception handlers globaux
# ---------------------------------------------------------------------------

@app.exception_handler(NotFoundError)
async def not_found_handler(request: Request, exc: NotFoundError):
    return JSONResponse(status_code=404, content={"detail": exc.detail})


@app.exception_handler(ValidationError)
async def validation_handler(request: Request, exc: ValidationError):
    return JSONResponse(status_code=400, content={"detail": exc.detail})


@app.exception_handler(ProcessingError)
async def processing_handler(request: Request, exc: ProcessingError):
    log.error("Erreur de traitement : %s", exc.detail)
    return JSONResponse(status_code=500, content={"detail": exc.detail})


@app.exception_handler(AsaphError)
async def asaph_error_handler(request: Request, exc: AsaphError):
    return JSONResponse(status_code=500, content={"detail": exc.detail})


# ---------------------------------------------------------------------------
# Routers
# ---------------------------------------------------------------------------

app.include_router(songs.router)
app.include_router(stems.router)
app.include_router(previews.router)
app.include_router(library.router)
app.include_router(settings_routes.router)

# Rétro-compatibilité : l'ancien endpoint POST /api/songs/preview
# est maintenant dans previews.router sous /api/previews/
# On ajoute un redirect pour l'ancien chemin.
from .routes.previews import create_preview  # noqa: E402

app.post("/api/songs/preview", tags=["previews"], include_in_schema=False)(create_preview)


# ---------------------------------------------------------------------------
# Static files (frontend)
# ---------------------------------------------------------------------------

settings = get_settings()
if settings.web_dir.exists():
    app.mount(
        "/", StaticFiles(directory=str(settings.web_dir), html=True), name="web"
    )


# ---------------------------------------------------------------------------
# Entrypoint
# ---------------------------------------------------------------------------

def main():
    import uvicorn

    settings = get_settings()
    uvicorn.run(
        "asaph.server:app",
        host=settings.host,
        port=settings.port,
    )


if __name__ == "__main__":
    main()
