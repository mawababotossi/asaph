"""Tests du moteur de séparation optionnel.

Le vrai moteur pèse 2,5 Go et met plusieurs minutes à séparer un chant : rien
de tout cela n'est exercé ici. Ce qui est testé, c'est la mécanique qui décide
*où* le travail s'exécute et *comment* les deux processus se parlent — la seule
partie qui casse silencieusement, et la seule qui n'existe pas encore sur le
poste de l'utilisateur au moment où il en a besoin.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

from asaph.config import Settings
from asaph.core import capabilities, engine
from asaph.core.errors import SeparationEngineMissingError, SeparationError

pytestmark = pytest.mark.unit

ABSENT = "module_absent_dbdb1e33"


@pytest.fixture
def sans_moteur_local(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(capabilities, "SEPARATION_MODULES", (ABSENT,))


@pytest.fixture
def avec_moteur_local(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(capabilities, "SEPARATION_MODULES", ("json",))


@pytest.fixture
def pas_un_enfant(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv(capabilities.ENGINE_CHILD_ENV, raising=False)


class TestShouldDelegate:
    def test_pas_de_delegation_quand_tout_est_installe_ici(
        self, avec_moteur_local: None, pas_un_enfant: None
    ) -> None:
        assert engine.should_delegate() is False

    def test_delegation_quand_le_moteur_manque(
        self, sans_moteur_local: None, pas_un_enfant: None
    ) -> None:
        assert engine.should_delegate() is True

    def test_lenfant_ne_delegue_jamais(
        self, sans_moteur_local: None, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Sinon une installation incomplète relancerait un processus par étage.

        Chacun constaterait la même absence et déléguerait à son tour : une
        récursion entre processus, jusqu'à épuisement de la machine.
        """
        monkeypatch.setenv(capabilities.ENGINE_CHILD_ENV, "1")

        assert engine.should_delegate() is False


class TestEngineSource:
    def test_la_variable_denvironnement_prime(
        self, settings_override: Settings, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setenv(engine.ENGINE_SOURCE_ENV, "asaph[separation]==9.9")

        assert engine.engine_source(settings_override) == "asaph[separation]==9.9"

    def test_la_roue_livree_est_preferee(
        self, settings_override: Settings, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Cas de l'exécutable : pas d'index public à joindre pour `asaph`."""
        monkeypatch.delenv(engine.ENGINE_SOURCE_ENV, raising=False)
        roues = settings_override.base_dir / "wheels"
        roues.mkdir()
        (roues / "asaph-0.3.0-py3-none-any.whl").touch()

        source = engine.engine_source(settings_override)

        assert source.endswith("asaph-0.3.0-py3-none-any.whl[separation]")

    def test_la_roue_la_plus_recente_gagne(
        self, settings_override: Settings, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.delenv(engine.ENGINE_SOURCE_ENV, raising=False)
        roues = settings_override.base_dir / "wheels"
        roues.mkdir()
        (roues / "asaph-0.2.0-py3-none-any.whl").touch()
        (roues / "asaph-0.3.0-py3-none-any.whl").touch()

        assert "0.3.0" in engine.engine_source(settings_override)

    def test_larborescence_de_code_sert_de_source_en_developpement(
        self, settings_override: Settings, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.delenv(engine.ENGINE_SOURCE_ENV, raising=False)
        (settings_override.base_dir.parent / "pyproject.toml").write_text("[project]")

        source = engine.engine_source(settings_override)

        assert source == f"{settings_override.base_dir.parent}[separation]"

    def test_ajoute_bass_crepe_quand_demande(
        self, settings_override: Settings, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.delenv(engine.ENGINE_SOURCE_ENV, raising=False)
        (settings_override.base_dir.parent / "pyproject.toml").write_text("[project]")
        avec_crepe = settings_override.model_copy(update={"bass_transcriber": "crepe_notes"})

        source = engine.engine_source(avec_crepe)

        assert source == f"{settings_override.base_dir.parent}[separation,bass_crepe]"


class TestFindHostPython:
    def test_hors_executable_cest_notre_propre_interpreteur(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(engine, "_is_frozen", lambda: False)

        assert engine.find_host_python() == sys.executable

    def test_depuis_lexecutable_on_cherche_sur_le_systeme(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """`sys.executable` désigne alors le binaire d'Asaph, pas un Python."""
        monkeypatch.setattr(engine, "_is_frozen", lambda: True)
        monkeypatch.setattr(engine.shutil, "which", lambda nom: "/usr/bin/python3")
        monkeypatch.setattr(engine, "_python_version", lambda chemin: (3, 12))

        assert engine.find_host_python() == "/usr/bin/python3"

    def test_un_python_trop_ancien_est_ignore(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(engine, "_is_frozen", lambda: True)
        monkeypatch.setattr(engine.shutil, "which", lambda nom: "/usr/bin/python3")
        monkeypatch.setattr(engine, "_python_version", lambda chemin: (3, 8))

        assert engine.find_host_python() is None

    def test_aucun_python_sur_le_systeme(self, monkeypatch: pytest.MonkeyPatch) -> None:
        """Cas réel sous Windows : rien à part l'exécutable d'Asaph."""
        monkeypatch.setattr(engine, "_is_frozen", lambda: True)
        monkeypatch.setattr(engine.shutil, "which", lambda nom: None)

        assert engine.find_host_python() is None


# ---------------------------------------------------------------------------
# Protocole parent ↔ enfant
# ---------------------------------------------------------------------------


def _faux_moteur(settings: Settings, script: str) -> Path:
    """Installe un faux interpréteur de moteur, déjà marqué comme installé
    avec succès — voir `capabilities.ENGINE_READY_MARKER`."""
    binaire = capabilities.engine_dir(settings) / "bin" / "python"
    binaire.parent.mkdir(parents=True, exist_ok=True)
    binaire.write_text(script)
    binaire.chmod(0o755)
    (binaire.parent.parent / capabilities.ENGINE_READY_MARKER).touch()
    return binaire


besoin_de_shell = pytest.mark.skipif(
    sys.platform == "win32", reason="le faux moteur est un script shell POSIX"
)


class TestCall:
    def test_sans_moteur_installe_on_le_dit(self, settings_override: Settings) -> None:
        with pytest.raises(SeparationEngineMissingError):
            engine.call("analyze", {"wav_path": "/tmp/x.wav"}, settings=settings_override)

    @besoin_de_shell
    def test_relaie_la_progression_puis_le_resultat(
        self, settings_override: Settings
    ) -> None:
        _faux_moteur(settings_override, """#!/bin/sh
echo '{"progress": 0.25}'
echo 'ligne de journal quelconque de demucs'
echo '{"progress": 0.9}'
echo '{"result": ["vocals", "drums"]}'
""")
        vues: list[float] = []

        resultat = engine.call(
            "separate", {"input_path": "/tmp/a"},
            on_progress=vues.append, settings=settings_override,
        )

        assert resultat == ["vocals", "drums"]
        assert vues == [0.25, 0.9]

    @besoin_de_shell
    def test_transmet_la_tache_et_sa_charge_a_lenfant(
        self, settings_override: Settings, tmp_path: Path
    ) -> None:
        trace = tmp_path / "argv.txt"
        _faux_moteur(settings_override, f"""#!/bin/sh
printf '%s\\n' "$@" > {trace}
echo "$ASAPH_ENGINE_CHILD" >> {trace}
echo '{{"result": null}}'
""")

        engine.call("analyze", {"wav_path": "/tmp/a.wav"}, settings=settings_override)

        lignes = trace.read_text().splitlines()
        assert lignes[0] == "-m"
        assert lignes[1] == "asaph.core.engine"
        assert lignes[2] == "analyze"
        assert json.loads(lignes[3]) == {"wav_path": "/tmp/a.wav"}
        assert lignes[4] == "1", "l'enfant doit être marqué comme tel"

    @besoin_de_shell
    def test_une_erreur_annoncee_par_lenfant_remonte(
        self, settings_override: Settings
    ) -> None:
        _faux_moteur(settings_override, """#!/bin/sh
echo '{"error": "CUDA out of memory"}'
exit 1
""")

        with pytest.raises(SeparationError, match="CUDA out of memory"):
            engine.call("separate", {}, settings=settings_override)

    @besoin_de_shell
    def test_un_moteur_qui_meurt_sans_rien_dire_remonte_aussi(
        self, settings_override: Settings
    ) -> None:
        """Un processus tué par l'OOM killer ne laisse rien sur stdout."""
        _faux_moteur(settings_override, """#!/bin/sh
echo 'Killed' >&2
exit 137
""")

        with pytest.raises(SeparationError, match="137"):
            engine.call("separate", {}, settings=settings_override)

    @besoin_de_shell
    def test_un_moteur_qui_reussit_sans_resultat_est_une_erreur(
        self, settings_override: Settings
    ) -> None:
        """Renvoyer None silencieusement ferait enregistrer un chant vide."""
        _faux_moteur(settings_override, """#!/bin/sh
echo 'rien à signaler'
""")

        with pytest.raises(SeparationError, match="aucun résultat"):
            engine.call("separate", {}, settings=settings_override)


class TestRunChild:
    """Le côté enfant : traduire un appel local en lignes de protocole."""

    def test_ecrit_le_resultat_sur_la_sortie_standard(
        self, avec_moteur_local: None, monkeypatch: pytest.MonkeyPatch, capsys
    ) -> None:
        monkeypatch.setattr(
            "asaph.audio_analyzer.analyze", lambda p: {"bpm": 128.0, "key": "G"}
        )

        code = engine._run_child("analyze", {"wav_path": "/tmp/a.wav"})

        assert code == 0
        assert json.loads(capsys.readouterr().out) == {"result": {"bpm": 128.0, "key": "G"}}

    def test_traduit_une_exception_en_evenement_derreur(
        self, avec_moteur_local: None, monkeypatch: pytest.MonkeyPatch, capsys
    ) -> None:
        def _explose(_path):
            raise RuntimeError("GPU indisponible")

        monkeypatch.setattr("asaph.audio_analyzer.analyze", _explose)

        code = engine._run_child("analyze", {"wav_path": "/tmp/a.wav"})

        assert code == 1
        assert "GPU indisponible" in json.loads(capsys.readouterr().out)["error"]

    def test_dispatche_detect_chords(
        self, avec_moteur_local: None, monkeypatch: pytest.MonkeyPatch, capsys
    ) -> None:
        monkeypatch.setattr(
            "asaph.audio_analyzer.detect_chords",
            lambda paths, beats: {"chords": [[0.0, 1.0, "C"]]},
        )

        code = engine._run_child(
            "detect_chords", {"stem_paths": ["/tmp/a.wav"], "beats": [0.0, 1.0]}
        )

        assert code == 0
        assert json.loads(capsys.readouterr().out) == {
            "result": {"chords": [[0.0, 1.0, "C"]]}
        }

    def test_dispatche_detect_stem_activity(
        self, avec_moteur_local: None, monkeypatch: pytest.MonkeyPatch, capsys
    ) -> None:
        monkeypatch.setattr(
            "asaph.audio_analyzer.detect_stem_activity",
            lambda path, beats: {"active": [[0.0, 1.0]]},
        )

        code = engine._run_child(
            "detect_stem_activity", {"stem_path": "/tmp/bass.wav", "beats": [0.0, 1.0]}
        )

        assert code == 0
        assert json.loads(capsys.readouterr().out) == {"result": {"active": [[0.0, 1.0]]}}

    def test_dispatche_transcribe_bass_crepe(
        self, avec_moteur_local: None, monkeypatch: pytest.MonkeyPatch, capsys
    ) -> None:
        monkeypatch.setattr(
            "asaph.transcriber_bass_crepe.transcribe_bass_crepe",
            lambda p: {"notes": [[0.5, 0.3, 36, 90]]},
        )

        code = engine._run_child("transcribe_bass_crepe", {"wav_path": "/tmp/a.wav"})

        assert code == 0
        assert json.loads(capsys.readouterr().out) == {
            "result": {"notes": [[0.5, 0.3, 36, 90]]}
        }

    def test_refuse_une_tache_inconnue(
        self, avec_moteur_local: None, capsys
    ) -> None:
        code = engine._run_child("faire_le_cafe", {})

        assert code == 2
        assert "Tâche inconnue" in json.loads(capsys.readouterr().out)["error"]

    def test_signale_un_environnement_incomplet(
        self, sans_moteur_local: None, capsys
    ) -> None:
        """Diagnostic exploitable plutôt qu'un ImportError au milieu du journal."""
        code = engine._run_child("analyze", {"wav_path": "/tmp/a.wav"})

        assert code == 1
        assert ABSENT in json.loads(capsys.readouterr().out)["error"]


class TestPythonVersion:
    def test_lit_la_version_dun_interpreteur_reel(self) -> None:
        assert engine._python_version(sys.executable) == sys.version_info[:2]

    def test_un_chemin_qui_nexecute_rien_donne_none(self, tmp_path: Path) -> None:
        assert engine._python_version(str(tmp_path / "pas-un-binaire")) is None


class TestInstall:
    """L'installation elle-même, sans télécharger 2,5 Go.

    `_stream_command` est le seul point qui touche le système : le remplacer
    laisse toute la logique de séquencement, d'erreurs et d'événements
    observable en quelques millisecondes.
    """

    @pytest.fixture
    def commandes(self, monkeypatch: pytest.MonkeyPatch) -> list[list[str]]:
        """Enregistre les commandes lancées et simule leur réussite."""
        vues: list[list[str]] = []

        async def _faux(commande, sur_ligne):
            vues.append(commande)
            if sur_ligne is not None:
                await sur_ligne("Collecting torch")
                await sur_ligne(engine.END_OF_OUTPUT)
            return 0

        monkeypatch.setattr(engine, "_stream_command", _faux)
        monkeypatch.setattr(engine, "find_host_python", lambda: "/usr/bin/python3")
        return vues

    @staticmethod
    async def _collecter(settings: Settings) -> list[dict]:
        return [evenement async for evenement in engine.install(settings)]

    async def test_deroule_creation_puis_installation(
        self, settings_override: Settings, commandes: list[list[str]]
    ) -> None:
        _faux_moteur(settings_override, "#!/bin/sh\n")  # l'interpréteur « créé »

        evenements = await self._collecter(settings_override)

        assert [e.get("stage") for e in evenements] == ["venv", "download", "download", "done"]
        assert evenements[-1]["done"] is True
        assert commandes[0][1:] == ["-m", "venv", str(capabilities.engine_dir(settings_override))]
        assert commandes[1][1:4] == ["-m", "pip", "install"]

    async def test_relaie_les_lignes_de_pip(
        self, settings_override: Settings, commandes: list[list[str]]
    ) -> None:
        """Sans elles, une barre figée pendant dix minutes fait fermer la fenêtre."""
        _faux_moteur(settings_override, "#!/bin/sh\n")

        evenements = await self._collecter(settings_override)

        assert any(e.get("message") == "Collecting torch" for e in evenements)

    async def test_sans_python_hote_on_explique_au_lieu_dessayer(
        self, settings_override: Settings, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Cas du binaire sur un poste Windows nu."""
        monkeypatch.setattr(engine, "find_host_python", lambda: None)

        evenements = await self._collecter(settings_override)

        assert len(evenements) == 1
        assert "python.org" in evenements[0]["error"]

    async def test_installe_bass_crepe_avant_le_paquet_principal(
        self, settings_override: Settings, commandes: list[list[str]]
    ) -> None:
        _faux_moteur(settings_override, "#!/bin/sh\n")
        avec_crepe = settings_override.model_copy(update={"bass_transcriber": "crepe_notes"})

        evenements = await self._collecter(avec_crepe)

        assert [e.get("stage") for e in evenements] == [
            "venv", "bass_crepe", "bass_crepe", "bass_crepe", "download", "download", "done",
        ]
        # venv, numpy/Cython, madmom, crepe, puis l'installation principale.
        assert len(commandes) == 5
        assert "--no-build-isolation" in commandes[2]
        assert "madmom" in " ".join(commandes[2])
        assert "--no-build-isolation" in commandes[3]
        assert commandes[4][-1].endswith("[separation,bass_crepe]")

    async def test_un_echec_de_bass_crepe_arrete_tout_avant_le_paquet_principal(
        self, settings_override: Settings, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        appels: list[list[str]] = []

        async def _echoue_sur_madmom(commande, sur_ligne):
            appels.append(commande)
            return 1 if "madmom" in " ".join(commande) else 0

        monkeypatch.setattr(engine, "_stream_command", _echoue_sur_madmom)
        monkeypatch.setattr(engine, "find_host_python", lambda: "/usr/bin/python3")
        _faux_moteur(settings_override, "#!/bin/sh\n")
        avec_crepe = settings_override.model_copy(update={"bass_transcriber": "crepe_notes"})

        evenements = await self._collecter(avec_crepe)

        assert "error" in evenements[-1]
        # venv, numpy/Cython, madmom (échoue) : jamais crepe, jamais l'install principale.
        assert len(appels) == 3
        marqueur = capabilities.engine_dir(avec_crepe) / capabilities.ENGINE_READY_MARKER
        assert not marqueur.exists()

    async def test_un_venv_qui_echoue_arrete_tout(
        self, settings_override: Settings, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        async def _echoue(commande, sur_ligne):
            return 1

        monkeypatch.setattr(engine, "_stream_command", _echoue)
        monkeypatch.setattr(engine, "find_host_python", lambda: "/usr/bin/python3")

        evenements = await self._collecter(settings_override)

        assert "error" in evenements[-1]
        assert not any(e.get("stage") == "download" for e in evenements)

    async def test_un_venv_sans_interpreteur_est_signale(
        self, settings_override: Settings, commandes: list[list[str]]
    ) -> None:
        """Disque plein en cours de route : le dossier existe, pas le binaire."""
        evenements = await self._collecter(settings_override)

        assert "n'a pas été trouvé" in evenements[-1].get("error", "") or "interpréteur" in evenements[-1]["error"]

    async def test_un_pip_qui_echoue_ne_declare_pas_le_moteur_installe(
        self, settings_override: Settings, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        appels = {"n": 0}

        async def _second_echoue(commande, sur_ligne):
            appels["n"] += 1
            if sur_ligne is not None:
                await sur_ligne("ERROR: No matching distribution")
                await sur_ligne(engine.END_OF_OUTPUT)
            return 0 if appels["n"] == 1 else 1

        monkeypatch.setattr(engine, "_stream_command", _second_echoue)
        monkeypatch.setattr(engine, "find_host_python", lambda: "/usr/bin/python3")
        _faux_moteur(settings_override, "#!/bin/sh\n")

        evenements = await self._collecter(settings_override)

        assert not any(e.get("done") for e in evenements)
        assert "error" in evenements[-1]

    async def test_pose_le_marqueur_de_reussite_seulement_au_succes(
        self, settings_override: Settings, commandes: list[list[str]]
    ) -> None:
        """Sans ce marqueur, `engine_python()` déclarerait prêt un environnement
        dont le `pip install` des paquets n'a pas fini — voir `capabilities.py`."""
        _faux_moteur(settings_override, "#!/bin/sh\n")

        await self._collecter(settings_override)

        assert capabilities.engine_python(settings_override) is not None

    async def test_ne_pose_pas_le_marqueur_quand_pip_echoue(
        self, settings_override: Settings, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        appels = {"n": 0}

        async def _second_echoue(commande, sur_ligne):
            appels["n"] += 1
            if sur_ligne is not None:
                await sur_ligne(engine.END_OF_OUTPUT)
            return 0 if appels["n"] == 1 else 1

        monkeypatch.setattr(engine, "_stream_command", _second_echoue)
        monkeypatch.setattr(engine, "find_host_python", lambda: "/usr/bin/python3")
        _faux_moteur(settings_override, "#!/bin/sh\n")

        await self._collecter(settings_override)

        assert capabilities.engine_python(settings_override) is None


class TestStreamCommand:
    """Le rappel est attendu asynchrone : en production c'est `Queue.put`."""

    @staticmethod
    def _collecteur(lignes: list[str | None]):
        async def _ajouter(ligne: str | None) -> None:
            lignes.append(ligne)

        return _ajouter

    async def test_relaie_chaque_ligne_puis_la_sentinelle(self) -> None:
        lignes: list[str | None] = []

        code = await engine._stream_command(
            [sys.executable, "-c", "print('une'); print('deux')"],
            self._collecteur(lignes),
        )

        assert code == 0
        assert lignes == ["une", "deux", engine.END_OF_OUTPUT]

    async def test_remonte_le_code_de_sortie(self) -> None:
        assert await engine._stream_command([sys.executable, "-c", "raise SystemExit(3)"], None) == 3

    async def test_melange_la_sortie_derreur_a_la_sortie_standard(self) -> None:
        """pip écrit ses avertissements sur stderr : les perdre priverait du diagnostic."""
        lignes: list[str | None] = []

        await engine._stream_command(
            [sys.executable, "-c", "import sys; print('souci', file=sys.stderr)"],
            self._collecteur(lignes),
        )

        assert "souci" in lignes


class TestUninstall:
    def test_ne_se_plaint_pas_dun_moteur_absent(
        self, settings_override: Settings
    ) -> None:
        assert engine.uninstall(settings_override) is False

    def test_supprime_lenvironnement(self, settings_override: Settings) -> None:
        racine = capabilities.engine_dir(settings_override)
        (racine / "lib").mkdir(parents=True)

        assert engine.uninstall(settings_override) is True
        assert not racine.exists()
