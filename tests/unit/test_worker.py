"""Tests de la file d'attente et de l'ouvrier de séparation.

Trois choses s'y jouent, et une seule est vraiment délicate.

La **prise de job** doit être atomique : deux ouvriers qui démarrent en même
temps — un serveur relancé avant que le précédent soit mort, par exemple — ne
doivent jamais séparer le même chant deux fois sur le même GPU.

La **reprise** doit distinguer trois situations qu'on confond volontiers : un
job récupérable, un job qui a déjà trop échoué, et un job dont le fichier
d'origine a disparu.

Le **battement de cœur**, enfin, sert autant à dire « je suis vivant » qu'à
apprendre « on t'a repris ce job » — c'est le seul canal d'annulation dont
dispose un ouvrier qui tourne dans un autre processus.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

from asaph.models import JobStatus, SeparationJob, Song, SongStatus
from asaph.repositories.job_repo import MAX_ATTEMPTS, JobRepository
from asaph.repositories.song_repo import SongRepository

pytestmark = pytest.mark.unit


async def _empiler(
    job_repo: JobRepository,
    song_repo: SongRepository,
    *,
    source: Path | None = None,
    **champs,
) -> SeparationJob:
    """Crée un chant et son job, comme le fait la route d'import."""
    song = Song(title="Test", status=SongStatus.importing)
    await song_repo.create(song)
    job = SeparationJob(
        song_id=song.id, source_path=str(source) if source else None, **champs
    )
    return await job_repo.create(job)


# =============================================================================
# Prise de job
# =============================================================================


class TestClaimNext:
    async def test_rend_none_sur_une_file_vide(self, job_repo: JobRepository):
        assert await job_repo.claim_next() is None

    async def test_prend_le_job_et_le_marque_en_cours(
        self, job_repo: JobRepository, song_repo: SongRepository, tmp_path: Path
    ):
        empile = await _empiler(job_repo, song_repo, source=tmp_path / "a.wav")

        pris = await job_repo.claim_next()

        assert pris is not None
        assert pris.id == empile.id
        assert pris.status is JobStatus.processing
        assert pris.attempts == 1
        assert pris.started_at is not None
        assert pris.heartbeat_at is not None
        # Et la base dit la même chose que l'objet rendu.
        assert (await job_repo.get_by_id(empile.id)).status is JobStatus.processing

    async def test_sert_dans_l_ordre_d_arrivee(
        self, job_repo: JobRepository, song_repo: SongRepository
    ):
        premier = await _empiler(job_repo, song_repo, created_at=_horodate(-30))
        second = await _empiler(job_repo, song_repo, created_at=_horodate(-10))

        assert (await job_repo.claim_next()).id == premier.id
        assert (await job_repo.claim_next()).id == second.id

    async def test_ne_donne_jamais_deux_fois_le_meme_job(
        self, job_repo: JobRepository, song_repo: SongRepository
    ):
        """Le cœur du lot : deux ouvriers ne séparent pas le même chant.

        Huit minutes de GPU en double, et deux écrivains sur le même dossier de
        stems — c'est le genre de dégât qu'on ne diagnostique jamais après coup.
        """
        await _empiler(job_repo, song_repo)

        premier = await job_repo.claim_next()
        second = await job_repo.claim_next()

        assert premier is not None
        assert second is None

    async def test_ignore_les_jobs_deja_termines(
        self, job_repo: JobRepository, song_repo: SongRepository
    ):
        for statut in (JobStatus.done, JobStatus.error, JobStatus.cancelled):
            await _empiler(job_repo, song_repo, status=statut)

        assert await job_repo.claim_next() is None


def _horodate(decalage_secondes: float) -> datetime:
    return datetime.now(timezone.utc) + timedelta(seconds=decalage_secondes)


# =============================================================================
# Battement de cœur
# =============================================================================


class TestHeartbeat:
    async def test_confirme_la_detention_et_avance_l_horodatage(
        self, job_repo: JobRepository, song_repo: SongRepository
    ):
        await _empiler(job_repo, song_repo)
        job = await job_repo.claim_next()
        avant = (await job_repo.get_by_id(job.id)).heartbeat_at

        assert await job_repo.heartbeat(job.id) is True

        assert (await job_repo.get_by_id(job.id)).heartbeat_at >= avant

    async def test_rend_faux_sur_un_job_annule(
        self, job_repo: JobRepository, song_repo: SongRepository
    ):
        """C'est ainsi, et seulement ainsi, qu'un ouvrier apprend l'annulation."""
        await _empiler(job_repo, song_repo)
        job = await job_repo.claim_next()

        await job_repo.cancel(job.id)

        assert await job_repo.heartbeat(job.id) is False

    async def test_rend_faux_sur_un_job_qui_n_est_pas_en_cours(
        self, job_repo: JobRepository, song_repo: SongRepository
    ):
        job = await _empiler(job_repo, song_repo)

        assert await job_repo.heartbeat(job.id) is False


# =============================================================================
# Annulation
# =============================================================================


class TestCancel:
    async def test_annule_un_job_en_attente(
        self, job_repo: JobRepository, song_repo: SongRepository
    ):
        job = await _empiler(job_repo, song_repo)

        avant = await job_repo.cancel(job.id)

        assert avant.status is JobStatus.queued
        assert (await job_repo.get_by_id(job.id)).status is JobStatus.cancelled
        # Et il ne sera jamais servi.
        assert await job_repo.claim_next() is None

    async def test_annule_un_job_en_cours(
        self, job_repo: JobRepository, song_repo: SongRepository
    ):
        await _empiler(job_repo, song_repo)
        job = await job_repo.claim_next()

        avant = await job_repo.cancel(job.id)

        assert avant.status is JobStatus.processing
        assert (await job_repo.get_by_id(job.id)).status is JobStatus.cancelled

    async def test_ne_ressuscite_pas_un_job_termine(
        self, job_repo: JobRepository, song_repo: SongRepository
    ):
        job = await _empiler(job_repo, song_repo, status=JobStatus.done)

        assert await job_repo.cancel(job.id) is None
        assert (await job_repo.get_by_id(job.id)).status is JobStatus.done


# =============================================================================
# Reprise
# =============================================================================


class TestRecoverStale:
    async def test_laisse_tranquille_un_ouvrier_vivant(
        self, job_repo: JobRepository, song_repo: SongRepository, tmp_path: Path
    ):
        source = tmp_path / "a.wav"
        source.write_bytes(b"x")
        await _empiler(job_repo, song_repo, source=source)
        job = await job_repo.claim_next()

        repris, abandonnes = await job_repo.recover_stale()

        assert (repris, abandonnes) == ([], [])
        assert (await job_repo.get_by_id(job.id)).status is JobStatus.processing

    async def test_remet_en_file_un_job_dont_le_battement_a_cesse(
        self, job_repo: JobRepository, song_repo: SongRepository, tmp_path: Path
    ):
        source = tmp_path / "a.wav"
        source.write_bytes(b"x")
        job = await _empiler(
            job_repo,
            song_repo,
            source=source,
            status=JobStatus.processing,
            heartbeat_at=_horodate(-120),
            attempts=1,
        )

        repris, abandonnes = await job_repo.recover_stale()

        assert repris == [job.id]
        assert abandonnes == []
        assert (await job_repo.get_by_id(job.id)).status is JobStatus.queued
        # Et il est de nouveau servable.
        assert (await job_repo.claim_next()).id == job.id

    async def test_abandonne_apres_trois_tentatives(
        self, job_repo: JobRepository, song_repo: SongRepository, tmp_path: Path
    ):
        """Sans plafond, un fichier qui tue l'ouvrier le tuerait indéfiniment."""
        source = tmp_path / "a.wav"
        source.write_bytes(b"x")
        job = await _empiler(
            job_repo,
            song_repo,
            source=source,
            status=JobStatus.processing,
            heartbeat_at=_horodate(-120),
            attempts=MAX_ATTEMPTS,
        )

        repris, abandonnes = await job_repo.recover_stale()

        assert (repris, abandonnes) == ([], [job.id])
        fini = await job_repo.get_by_id(job.id)
        assert fini.status is JobStatus.error
        assert "tentatives" in fini.error

    async def test_abandonne_un_job_sans_fichier_source(
        self, job_repo: JobRepository, song_repo: SongRepository
    ):
        """Reprendre suppose qu'il reste quelque chose à séparer."""
        job = await _empiler(
            job_repo,
            song_repo,
            status=JobStatus.processing,
            heartbeat_at=_horodate(-120),
            attempts=1,
        )

        repris, abandonnes = await job_repo.recover_stale()

        assert (repris, abandonnes) == ([], [job.id])
        assert "introuvable" in (await job_repo.get_by_id(job.id)).error


# =============================================================================
# Boucle de l'ouvrier
# =============================================================================


class TestRunner:
    async def test_un_tour_a_vide_ne_traite_rien(self, monkeypatch, db_connection):
        from asaph.worker import runner

        monkeypatch.setattr(runner, "get_db", _db_factice(db_connection))

        assert await runner.run_once() is False

    async def test_traite_un_job_et_efface_sa_source(
        self, monkeypatch, db_connection, job_repo, song_repo, tmp_path: Path
    ):
        from asaph.worker import runner

        source = tmp_path / "chant.wav"
        source.write_bytes(b"audio")
        job = await _empiler(job_repo, song_repo, source=source)

        vus = {}

        async def _faux_process_song(song_id, job_id, fichier, model, **kwargs):
            vus.update(song_id=song_id, job_id=job_id, fichier=fichier, model=model)

        monkeypatch.setattr(runner, "get_db", _db_factice(db_connection))
        monkeypatch.setattr(runner, "process_song", _faux_process_song)

        assert await runner.run_once() is True

        assert vus["job_id"] == job.id
        assert vus["fichier"] == source
        fini = await job_repo.get_by_id(job.id)
        assert fini.status is JobStatus.done
        assert fini.progress == 1.0
        # Le fichier reçu ne survit pas à son job : c'est le seul moment où on
        # sait qu'il ne resservira plus.
        assert not source.exists()

    async def test_un_echec_repasse_le_job_en_file(
        self, monkeypatch, db_connection, job_repo, song_repo, tmp_path: Path
    ):
        from asaph.worker import runner

        source = tmp_path / "chant.wav"
        source.write_bytes(b"audio")
        job = await _empiler(job_repo, song_repo, source=source)

        async def _explose(*_a, **_k):
            raise RuntimeError("GPU indisponible")

        monkeypatch.setattr(runner, "get_db", _db_factice(db_connection))
        monkeypatch.setattr(runner, "process_song", _explose)

        await runner.run_once()

        rejoue = await job_repo.get_by_id(job.id)
        assert rejoue.status is JobStatus.queued
        assert rejoue.attempts == 1
        # La source reste : sans elle, la reprise n'aurait rien à séparer.
        assert source.exists()

    async def test_abandonne_a_la_derniere_tentative(
        self, monkeypatch, db_connection, job_repo, song_repo, tmp_path: Path
    ):
        from asaph.worker import runner

        source = tmp_path / "chant.wav"
        source.write_bytes(b"audio")
        job = await _empiler(
            job_repo, song_repo, source=source, attempts=MAX_ATTEMPTS - 1
        )

        async def _explose(*_a, **_k):
            raise RuntimeError("fichier corrompu")

        monkeypatch.setattr(runner, "get_db", _db_factice(db_connection))
        monkeypatch.setattr(runner, "process_song", _explose)

        await runner.run_once()

        fini = await job_repo.get_by_id(job.id)
        assert fini.status is JobStatus.error
        assert "fichier corrompu" in fini.error
        assert (await song_repo.get_by_id(job.song_id)).status is SongStatus.error
        assert not source.exists()

    async def test_un_job_sans_source_ne_boucle_pas(
        self, monkeypatch, db_connection, job_repo, song_repo
    ):
        """Un job sans fichier échoue tout de suite, pas au bout de trois essais."""
        from asaph.worker import runner

        job = await _empiler(job_repo, song_repo, attempts=MAX_ATTEMPTS - 1)
        monkeypatch.setattr(runner, "get_db", _db_factice(db_connection))

        await runner.run_once()

        fini = await job_repo.get_by_id(job.id)
        assert fini.status is JobStatus.error
        assert "disque" in fini.error

    async def test_une_annulation_efface_le_chant(
        self, monkeypatch, db_connection, job_repo, song_repo, tmp_path: Path
    ):
        from asaph.core.errors import SeparationCancelled
        from asaph.worker import runner

        source = tmp_path / "chant.wav"
        source.write_bytes(b"audio")
        job = await _empiler(job_repo, song_repo, source=source)

        async def _annule(*_a, **_k):
            raise SeparationCancelled()

        monkeypatch.setattr(runner, "get_db", _db_factice(db_connection))
        monkeypatch.setattr(runner, "process_song", _annule)

        await runner.run_once()

        # Un import annulé ne laisse rien : ni chant à moitié séparé dans la
        # bibliothèque, ni ligne de job (la suppression du chant emporte les
        # siennes), ni fichier reçu sur le disque. C'était une décision de
        # l'utilisateur, pas un incident dont il faudrait garder trace.
        assert await song_repo.get_by_id_or_none(job.song_id) is None
        assert await job_repo.get_by_id_or_none(job.id) is None
        assert not source.exists()


def _db_factice(connexion):
    """Remplace `get_db` par la connexion de test, sans la refermer.

    L'ouvrier ouvre et referme une connexion par opération : c'est ce qu'il
    faut en production, où il tourne des heures, mais la base des tests est en
    mémoire et disparaîtrait à la première fermeture.
    """
    from contextlib import asynccontextmanager

    @asynccontextmanager
    async def _get_db():
        yield connexion

    return _get_db


# =============================================================================
# Supervision du processus
# =============================================================================


class TestSupervisor:
    """Le choix de l'interpréteur, qui est toute la parade au risque du lot.

    Un ouvrier en sous-processus et un exécutable gelé par PyInstaller ne font
    pas bon ménage : le binaire n'a pas d'interpréteur Python à relancer. La
    parade tient dans `interpreteur_ouvrier` — l'environnement dédié d'abord,
    qui est justement celui que l'exécutable distribué embarque à côté de lui.
    """

    def test_prefere_l_environnement_dedie(self, monkeypatch, tmp_path, settings_override):
        from asaph.core import capabilities
        from asaph.worker import supervisor

        dedie = tmp_path / "engine" / "bin" / "python"
        monkeypatch.setattr(capabilities, "engine_python", lambda _s=None: dedie)
        monkeypatch.setattr(capabilities, "has_inprocess_engine", lambda: True)

        # Même quand le moteur est importable ici, c'est l'environnement dédié
        # qui gagne : c'est lui qui porte les modèles dans l'artefact distribué.
        assert supervisor.interpreteur_ouvrier(settings_override) == str(dedie)

    def test_se_rabat_sur_l_interpreteur_courant(
        self, monkeypatch, settings_override
    ):
        import sys

        from asaph.core import capabilities
        from asaph.worker import supervisor

        monkeypatch.setattr(capabilities, "engine_python", lambda _s=None: None)
        monkeypatch.setattr(capabilities, "has_inprocess_engine", lambda: True)

        assert supervisor.interpreteur_ouvrier(settings_override) == sys.executable

    def test_rend_none_sans_moteur(self, monkeypatch, settings_override):
        """Pas de moteur, pas d'ouvrier : la file resterait vide de toute façon."""
        from asaph.core import capabilities
        from asaph.worker import supervisor

        monkeypatch.setattr(capabilities, "engine_python", lambda _s=None: None)
        monkeypatch.setattr(capabilities, "has_inprocess_engine", lambda: False)

        assert supervisor.interpreteur_ouvrier(settings_override) is None

    def test_ne_demarre_rien_sans_moteur(self, monkeypatch, settings_override):
        from asaph.worker import supervisor

        monkeypatch.setattr(supervisor, "interpreteur_ouvrier", lambda _s=None: None)
        gardien = supervisor.WorkerSupervisor(settings_override)

        assert gardien.start() is False
        assert gardien.running is False

    def test_respecte_la_desactivation_par_configuration(
        self, monkeypatch, settings_override
    ):
        """Ce qui permet aux tests de bout en bout de piloter la file eux-mêmes."""
        from asaph.worker import supervisor

        settings_override.worker_autostart = False
        appels = []
        monkeypatch.setattr(supervisor, "interpreteur_ouvrier", lambda _s=None: "python")
        monkeypatch.setattr(
            supervisor.subprocess, "Popen", lambda *a, **k: appels.append(a)
        )

        assert supervisor.WorkerSupervisor(settings_override).start() is False
        assert appels == []

    def test_lance_l_ouvrier_avec_le_bon_repertoire_de_donnees(
        self, monkeypatch, settings_override
    ):
        """Sans cette variable, l'ouvrier travaillerait sur une autre bibliothèque."""
        from asaph.worker import supervisor

        vus: dict = {}

        class FauxProcessus:
            pid = 4242

            def poll(self):
                return None

        def _popen(commande, env=None, **_kwargs):
            vus["commande"] = commande
            vus["env"] = env
            return FauxProcessus()

        monkeypatch.setattr(supervisor, "interpreteur_ouvrier", lambda _s=None: "/py")
        monkeypatch.setattr(supervisor.subprocess, "Popen", _popen)

        gardien = supervisor.WorkerSupervisor(settings_override)

        assert gardien.start() is True
        assert vus["commande"] == ["/py", "-m", "asaph.worker"]
        assert vus["env"]["ASAPH_DATA_DIR"] == str(settings_override.data_dir)
        assert gardien.running is True
        # Un second appel ne lance pas un deuxième ouvrier : deux ouvriers, deux
        # séparations simultanées sur le même GPU.
        assert gardien.start() is True

    def test_survit_a_un_lancement_impossible(self, monkeypatch, settings_override):
        """Un ouvrier qui ne démarre pas ne doit pas empêcher le serveur de servir."""
        from asaph.worker import supervisor

        def _explose(*_a, **_k):
            raise OSError("interpréteur introuvable")

        monkeypatch.setattr(supervisor, "interpreteur_ouvrier", lambda _s=None: "/py")
        monkeypatch.setattr(supervisor.subprocess, "Popen", _explose)

        assert supervisor.WorkerSupervisor(settings_override).start() is False

    async def test_arrete_poliment_puis_fermement(self, monkeypatch, settings_override):
        from asaph.worker import supervisor

        etat = {"terminate": 0, "kill": 0, "vivant": True}

        class FauxProcessus:
            pid = 1

            def poll(self):
                return None if etat["vivant"] else 0

            def terminate(self):
                etat["terminate"] += 1

            def wait(self, timeout=None):
                if timeout is not None and etat["kill"] == 0:
                    raise supervisor.subprocess.TimeoutExpired("worker", timeout)
                etat["vivant"] = False
                return 0

            def kill(self):
                etat["kill"] += 1

        monkeypatch.setattr(supervisor, "interpreteur_ouvrier", lambda _s=None: "/py")
        monkeypatch.setattr(supervisor.subprocess, "Popen", lambda *a, **k: FauxProcessus())

        gardien = supervisor.WorkerSupervisor(settings_override)
        gardien.start()
        await gardien.stop()

        assert etat["terminate"] == 1
        assert etat["kill"] == 1, "un ouvrier bloqué dans une séparation doit être tué"
        # Idempotent : un second arrêt ne fait rien.
        await gardien.stop()
        assert etat["terminate"] == 1
