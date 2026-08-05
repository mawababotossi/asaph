"""Serveur FastAPI principal d'Asaph — bootstrap uniquement.

Ce fichier ne contient plus de logique métier.
Il assemble les composants et démarre l'application.
"""

from __future__ import annotations

import logging
import webbrowser
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.responses import HTMLResponse, JSONResponse

from . import __version__
from .config import get_settings
from .core.backup import snapshot_db
from .core.data_migration import migrate_legacy_data_dir
from .core.errors import (
    AsaphError,
    NotFoundError,
    ProcessingError,
    UnavailableError,
    ValidationError,
)
from .core.reconcile import find_orphans
from .core.spa import SPAStaticFiles
from .db.connection import get_db
from .db.migrator import run_migrations
from .repositories.job_repo import JobRepository
from .routes import (
    engine,
    events,
    health,
    library,
    previews,
    remote,
    settings as settings_routes,
    songs,
    stems,
)
from .worker.supervisor import WorkerSupervisor

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(name)s] %(message)s")
log = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
# Lifespan (remplace @app.on_event("startup") déprécié)
# ---------------------------------------------------------------------------

@asynccontextmanager
async def lifespan(app: FastAPI):
    """Initialisation au démarrage, nettoyage à l'arrêt."""
    settings = get_settings()

    # Migration avant ensure_dirs : déplacer l'ancien asaph/data/ tant que la
    # nouvelle destination n'a pas encore été créée vide.
    migrate_legacy_data_dir(settings)
    settings.ensure_dirs()
    log.info("Données : %s", settings.data_dir)

    async with get_db() as db:
        await run_migrations(db)

        # Instantané après migration de schéma : la sauvegarde reflète l'état
        # réellement servi. Ne doit jamais empêcher le démarrage.
        try:
            snapshot_db(settings)
        except Exception:
            log.exception("Sauvegarde de la base impossible")

        orphans = await find_orphans(db, settings)
        if orphans:
            log.warning(
                "%d dossier(s) de stems sans entrée en base : %s. "
                "Récupération via POST /api/library/orphans/{song_id}/recover",
                len(orphans), ", ".join(orphans),
            )

        # Un job laissé « en cours » par un arrêt brutal n'a plus d'ouvrier
        # pour le finir. Le remettre en file ici, avant d'en démarrer un
        # nouveau, est ce qui rend un import survivable à un crash.
        repris, abandonnes = await JobRepository(db).recover_stale()
        if repris:
            log.info("%d import(s) interrompu(s) remis en file", len(repris))
        if abandonnes:
            log.warning("%d import(s) abandonné(s) définitivement", len(abandonnes))

    worker = WorkerSupervisor(settings)
    worker.start()
    # Accessible aux routes : l'installation du moteur en cours de route
    # (POST /api/engine/install) doit pouvoir démarrer un ouvrier sans
    # attendre un redémarrage du serveur.
    app.state.worker = worker

    log.info("Asaph démarre sur %s:%d", settings.host, settings.port)
    yield
    await worker.stop()
    log.info("Asaph s'arrête")


# ---------------------------------------------------------------------------
# App factory
# ---------------------------------------------------------------------------

app = FastAPI(title="Asaph", version=__version__, lifespan=lifespan)


# ---------------------------------------------------------------------------
# Exception handlers globaux
# ---------------------------------------------------------------------------

@app.exception_handler(NotFoundError)
async def not_found_handler(request: Request, exc: NotFoundError):
    return JSONResponse(status_code=404, content={"detail": exc.detail})


@app.exception_handler(ValidationError)
async def validation_handler(request: Request, exc: ValidationError):
    return JSONResponse(status_code=400, content={"detail": exc.detail})


@app.exception_handler(UnavailableError)
async def unavailable_handler(request: Request, exc: UnavailableError):
    """503 : rien n'a échoué, il manque un composant que l'on peut installer."""
    return JSONResponse(status_code=503, content={"detail": exc.detail})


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

app.include_router(health.router)
app.include_router(engine.router)
app.include_router(songs.router)
app.include_router(events.router)
app.include_router(stems.router)
app.include_router(previews.router)
app.include_router(library.router)
app.include_router(settings_routes.router)
app.include_router(remote.router)

# Rétro-compatibilité : l'ancien endpoint POST /api/songs/preview
# est maintenant dans previews.router sous /api/previews/
# On ajoute un redirect pour l'ancien chemin.
from .routes.previews import create_preview  # noqa: E402

app.post("/api/songs/preview", tags=["previews"], include_in_schema=False)(create_preview)


# ---------------------------------------------------------------------------
# Static files (frontend)
# ---------------------------------------------------------------------------

_FRONT_ABSENT = """<!doctype html>
<html lang="fr"><meta charset="utf-8"><title>Asaph — front non compilé</title>
<body style="font-family:system-ui;background:#1e1e1e;color:#eee;padding:3rem;line-height:1.6">
<h1>L'interface n'a pas été compilée</h1>
<p>L'API fonctionne (essayez <code>/docs</code>), mais aucun front n'a été trouvé
dans <code>{path}</code>.</p>
<pre style="background:#2a2a2a;padding:1rem;border-radius:6px">cd asaph/web &amp;&amp; npm install &amp;&amp; npm run build</pre>
<p>En développement, utilisez plutôt <code>./dev.sh</code> : Vite sert l'interface
sur son propre port, avec le rechargement à chaud.</p>
</body></html>"""

_settings = get_settings()
_static_dir = _settings.static_dir

_TELECOMMANDE_ABSENTE = """<!doctype html>
<html lang="fr"><meta charset="utf-8"><title>Asaph — télécommande</title>
<body style="font-family:system-ui;background:#000;color:#eee;padding:2rem;line-height:1.6">
<h1>Télécommande non compilée</h1>
<p>Compilez le front (<code>cd asaph/web &amp;&amp; npm run build</code>) puis rechargez.</p>
</body></html>"""


@app.get("/remote", include_in_schema=False)
async def telecommande():
    """Sert la page de télécommande, qui n'est pas l'application.

    Elle a son propre point d'entrée et son propre HTML : c'est ce qui lui
    permet de tenir en quelques kilo-octets sur un téléphone de 2019, là où le
    bundle de l'application pèse plusieurs centaines. Le montage statique
    renverrait `index.html` — d'où cette route, déclarée avant lui.
    """
    from fastapi.responses import FileResponse

    if _static_dir is not None:
        page = _static_dir / "remote.html"
        if page.is_file():
            return FileResponse(str(page), media_type="text/html")
    return HTMLResponse(_TELECOMMANDE_ABSENTE, status_code=503)


if _static_dir is not None:
    log.info("Front servi depuis %s", _static_dir)
    app.mount("/", SPAStaticFiles(directory=str(_static_dir), html=True), name="web")
else:
    log.warning(
        "Front non compilé (%s absent). L'API reste disponible.",
        _settings.web_dist_dir,
    )

    @app.get("/", include_in_schema=False)
    async def front_absent() -> HTMLResponse:
        """Explique quoi faire, plutôt que de renvoyer un 404 muet."""
        return HTMLResponse(
            _FRONT_ABSENT.format(path=_settings.web_dist_dir), status_code=503
        )


# ---------------------------------------------------------------------------
# Entrypoint
# ---------------------------------------------------------------------------

def main() -> None:
    """Lance Asaph comme une application de bureau.

    Cette fonction est le point d'entrée du double-clic : elle doit se
    débrouiller seule avec un port occupé, une instance déjà lancée et un
    utilisateur qui n'ouvrira pas de navigateur de lui-même.
    """
    import uvicorn

    from .core import launcher

    settings = get_settings()
    settings.ensure_dirs()  # le verrou vit dans data_dir

    deja_lancee = launcher.existing_instance(settings)
    if deja_lancee is not None:
        log.info("Asaph tourne déjà (PID %d) — ouverture de %s",
                 deja_lancee.pid, deja_lancee.url)
        webbrowser.open(deja_lancee.url)
        return

    port = launcher.find_free_port(settings.host, settings.port)
    if port != settings.port:
        log.info("Port %d occupé, Asaph écoute sur %d", settings.port, port)

    # `graceful_termination` à l'extérieur : c'est lui qui transforme SIGTERM
    # en sortie normale, condition pour que le verrou soit retiré.
    with launcher.graceful_termination(), launcher.instance_lock(settings, port):
        if settings.open_browser:
            launcher.open_browser_when_ready(port)
        # L'objet `app` plutôt que la chaîne "asaph.server:app" : dans
        # l'exécutable, uvicorn n'a pas de module importable à recharger.
        uvicorn.run(app, host=settings.host, port=port)


if __name__ == "__main__":
    main()
