"""Installation et exécution du moteur de séparation optionnel.

`asaph.core.capabilities` constate ce qui est disponible ; ce module s'occupe
des deux conséquences pratiques.

**Installer.** Le moteur va dans son propre environnement virtuel, sous le
répertoire de données. Deux raisons : l'exécutable distribué ne peut rien
installer à l'intérieur de lui-même, et une pile de 2,5 Go qu'on peut effacer
d'un `rm -rf` sans toucher au reste vaut mieux qu'une pile mêlée au lecteur.

**Exécuter.** Une fois installé à côté, le moteur n'est plus importable : il
faut lui parler par sous-processus. Le protocole est volontairement pauvre —
une ligne JSON par événement sur la sortie standard — parce qu'il doit
fonctionner entre deux interpréteurs qui ne partagent rien.

    parent                              enfant (interpréteur du moteur)
      │  python -m asaph.core.engine separate '{...}'
      │ ─────────────────────────────────►
      │                                    {"progress": 0.12}
      │ ◄─────────────────────────────────
      │                                    {"progress": 0.85}
      │ ◄─────────────────────────────────
      │                                    {"result": ["vocals", ...]}
      │ ◄─────────────────────────────────

Le même code tourne des deux côtés : dans l'enfant, les dépendances sont
importables, donc `stem_separator.separate` s'exécute pour de bon au lieu de
re-déléguer. `ASAPH_ENGINE_CHILD` interdit à un environnement incomplet de
relancer la délégation à l'infini.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import shutil
import subprocess
import sys
from collections.abc import AsyncIterator, Callable
from pathlib import Path
from typing import Any

from ..config import Settings, get_settings
from ..core.errors import (
    SeparationCancelled,
    SeparationEngineMissingError,
    SeparationError,
)
from . import capabilities

log = logging.getLogger(__name__)

# Interpréteurs candidats pour créer l'environnement du moteur, du plus
# souhaitable au moins souhaitable.
HOST_PYTHON_CANDIDATES = ("python3.12", "python3.11", "python3.10", "python3", "python")
MINIMUM_PYTHON = (3, 10)

# D'où `pip` tire le paquet `asaph[separation]`. Réglable pour installer depuis
# une roue locale ou un miroir interne.
ENGINE_SOURCE_ENV = "ASAPH_ENGINE_SOURCE"

# Sentinelle marquant la fin de la sortie d'un sous-processus.
END_OF_OUTPUT = None


# ---------------------------------------------------------------------------
# Interpréteur hôte
# ---------------------------------------------------------------------------


def _is_frozen() -> bool:
    """Vrai si on tourne depuis l'exécutable PyInstaller."""
    return getattr(sys, "frozen", False)


def _python_version(executable: str) -> tuple[int, int] | None:
    try:
        sortie = subprocess.run(
            [executable, "-c", "import sys; print(sys.version_info[0], sys.version_info[1])"],
            capture_output=True, text=True, timeout=10, check=False,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    if sortie.returncode != 0:
        return None
    try:
        majeur, mineur = sortie.stdout.split()
        return int(majeur), int(mineur)
    except ValueError:
        return None


def find_host_python() -> str | None:
    """Interpréteur capable de créer l'environnement du moteur.

    Hors exécutable, c'est simplement le nôtre. Depuis l'exécutable, il n'y a
    pas d'interpréteur : `sys.executable` désigne le binaire d'Asaph, qui ne
    sait pas exécuter `-m venv`. Il faut donc en trouver un sur le système —
    et accepter qu'il puisse n'y en avoir aucun, ce que l'appelant doit dire
    clairement à l'utilisateur plutôt que d'échouer sur une trace de pile.
    """
    if not _is_frozen():
        return sys.executable

    for nom in HOST_PYTHON_CANDIDATES:
        chemin = shutil.which(nom)
        if chemin is None:
            continue
        version = _python_version(chemin)
        if version is not None and version >= MINIMUM_PYTHON:
            return chemin
    return None


def engine_source(settings: Settings | None = None) -> str:
    """Spécificateur `pip` du paquet à installer dans l'environnement dédié.

    Trois provenances, dans l'ordre : une valeur imposée par l'environnement,
    la roue livrée à côté de l'exécutable, puis l'arborescence de code quand on
    tourne depuis un dépôt. Aucune ne suppose de connexion à un index public
    pour `asaph` lui-même — seules ses dépendances en ont besoin.
    """
    impose = os.environ.get(ENGINE_SOURCE_ENV)
    if impose:
        return impose

    settings = settings or get_settings()
    # `bass_crepe` (crepe_notes/madmom, voir capabilities.CREPE_BASS_MODULES)
    # ne s'installe pas seul via cette commande — voir `install()`, qui fait
    # tourner les étapes `--no-build-isolation` nécessaires avant celle-ci.
    # C'est cet appel-là qui installe ensuite `crepe-notes[crepe]` lui-même.
    extras = "separation,bass_crepe" if settings.bass_transcriber == "crepe_notes" else "separation"

    roues = sorted((settings.base_dir / "wheels").glob("asaph-*.whl"))
    if roues:
        return f"{roues[-1]}[{extras}]"

    racine = settings.base_dir.parent
    if (racine / "pyproject.toml").is_file():
        return f"{racine}[{extras}]"

    return f"asaph[{extras}]"


# ---------------------------------------------------------------------------
# Installation
# ---------------------------------------------------------------------------


async def install(settings: Settings | None = None) -> AsyncIterator[dict]:
    """Installe le moteur, en publiant sa progression au fil de l'eau.

    Chaque élément produit est un événement destiné à l'interface :
    `{"stage", "message"}`, `{"progress"}`, `{"done": True}` ou
    `{"error": ...}`. L'installation dure plusieurs minutes et télécharge
    plusieurs gigaoctets : ne rien afficher pendant ce temps fait conclure à un
    blocage, et l'utilisateur ferme la fenêtre.
    """
    settings = settings or get_settings()
    racine = capabilities.engine_dir(settings)

    # Retiré avant toute nouvelle tentative : si celle-ci échoue en cours de
    # route, `engine_python()` ne doit pas continuer à déclarer prêt un
    # environnement qu'on est justement en train de réinstaller.
    marqueur = racine / capabilities.ENGINE_READY_MARKER
    marqueur.unlink(missing_ok=True)

    hote = find_host_python()
    if hote is None:
        yield {
            "error": (
                "Aucun interpréteur Python 3.10+ n'a été trouvé sur ce poste. "
                "Installez Python depuis python.org, puis relancez "
                "l'installation du moteur."
            )
        }
        return

    yield {"stage": "venv", "message": f"Création de l'environnement dans {racine}"}
    code = await _stream_command([hote, "-m", "venv", str(racine)], None)
    if code != 0:
        yield {"error": f"Création de l'environnement impossible (code {code})."}
        return

    python_moteur = capabilities._engine_venv_interpreter(settings)
    if python_moteur is None:
        yield {"error": "L'environnement a été créé mais ne contient pas d'interpréteur."}
        return

    if settings.bass_transcriber == "crepe_notes":
        # TODO(licence): installe `madmom` (CC BY-NC-SA) — voir
        # capabilities.CREPE_BASS_MODULES et docs/transcription.md
        # (~1114-1120, ~452-457). Séquence vérifiée à la main : `crepe` et
        # `madmom` exigent chacun `--no-build-isolation`, qui n'a de sens que
        # si `numpy`/`Cython` sont déjà là — d'où l'ordre strict ci-dessous,
        # avant l'appel principal qui installera `crepe-notes[crepe]`.
        etapes_bass_crepe = [
            (
                "Basse (crepe_notes) : préparation numpy/Cython",
                ["numpy", "Cython", "setuptools<81", "wheel"],
            ),
            (
                "Basse (crepe_notes) : installation de madmom",
                ["--no-build-isolation", "git+https://github.com/CPJKU/madmom@main"],
            ),
            (
                "Basse (crepe_notes) : installation de crepe",
                ["--no-build-isolation", "crepe"],
            ),
        ]
        for message, paquets in etapes_bass_crepe:
            yield {"stage": "bass_crepe", "message": message}
            code = await _stream_command(
                [str(python_moteur), "-m", "pip", "install", *paquets], None
            )
            if code != 0:
                yield {"error": f"{message} a échoué (code {code})."}
                return

    source = engine_source(settings)
    yield {"stage": "download", "message": f"Installation de {source} (~2,5 Go)"}

    # `_stream_command` ne peut pas produire lui-même dans un générateur
    # asynchrone : on passe par une file pour relayer les lignes de pip.
    file: asyncio.Queue[str | None] = asyncio.Queue()

    async def _installer() -> int:
        return await _stream_command(
            [
                str(python_moteur), "-m", "pip", "install", "--upgrade",
                # Index PyTorch en premier : ses roues `torch`/`torchaudio`
                # sont compilées CPU-only, sans les dépendances CUDA
                # (`nvidia-cublas`, `nvidia-nccl`...) que PyPI installe par
                # défaut sur Linux — plusieurs Go de plus, inutiles sur un
                # poste sans GPU Nvidia, et responsables à eux seuls de
                # dépasser le quota disque de certains postes. PyPI reste la
                # source de tout le reste (demucs, librosa...), absent de cet
                # index.
                "--index-url", "https://download.pytorch.org/whl/cpu",
                "--extra-index-url", "https://pypi.org/simple",
                source,
            ],
            file.put,
        )

    tache = asyncio.create_task(_installer())
    while True:
        ligne = await file.get()
        if ligne is END_OF_OUTPUT:
            break
        yield {"stage": "download", "message": ligne}

    code = await tache
    if code != 0:
        yield {"error": f"L'installation a échoué (code {code}). Voir le journal ci-dessus."}
        return

    marqueur.write_text("")
    yield {"stage": "done", "done": True, "message": "Moteur installé."}


async def _stream_command(
    commande: list[str], sur_ligne: Callable[[str | None], Any] | None
) -> int:
    """Exécute une commande en relayant chaque ligne de sortie. Retourne son code.

    `END_OF_OUTPUT` est transmis en dernier pour que le consommateur sache
    s'arrêter sans avoir à surveiller le processus lui-même.
    """
    log.info("Moteur : %s", " ".join(commande))
    processus = await asyncio.create_subprocess_exec(
        *commande,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.STDOUT,
    )
    assert processus.stdout is not None

    async for brut in processus.stdout:
        ligne = brut.decode(errors="replace").rstrip()
        if not ligne:
            continue
        log.debug("Moteur | %s", ligne)
        if sur_ligne is not None:
            await sur_ligne(ligne)

    code = await processus.wait()
    if sur_ligne is not None:
        await sur_ligne(END_OF_OUTPUT)
    return code


def uninstall(settings: Settings | None = None) -> bool:
    """Supprime l'environnement du moteur. Retourne True s'il y avait quelque chose."""
    racine = capabilities.engine_dir(settings or get_settings())
    if not racine.is_dir():
        return False
    shutil.rmtree(racine)
    log.info("Moteur désinstallé (%s)", racine)
    return True


# ---------------------------------------------------------------------------
# Exécution déléguée
# ---------------------------------------------------------------------------


def call(
    tache: str,
    charge: dict,
    *,
    on_progress: Callable[[float], None] | None = None,
    should_stop: Callable[[], bool] | None = None,
    settings: Settings | None = None,
) -> Any:
    """Exécute `tache` dans l'environnement du moteur et retourne son résultat.

    Bloquant : les appelants tournent déjà dans un exécuteur, et parler à un
    sous-processus depuis du code synchrone est bien plus simple à suivre.

    `should_stop` est consulté entre deux lignes du protocole ; s'il répond
    vrai, le sous-processus est arrêté et `SeparationCancelled` est levée.
    C'est ce qui rend une annulation effective sur le GPU plutôt que
    simplement cosmétique dans la base.

    Raises:
        SeparationEngineMissingError: aucun environnement moteur installé.
        SeparationCancelled: l'appelant a demandé l'arrêt.
        SeparationError: le moteur a échoué ou n'a rien renvoyé d'exploitable.
    """
    settings = settings or get_settings()
    python_moteur = capabilities.engine_python(settings)
    if python_moteur is None:
        raise SeparationEngineMissingError()

    environnement = dict(os.environ)
    environnement[capabilities.ENGINE_CHILD_ENV] = "1"
    # L'enfant doit voir exactement le même répertoire de données, sans quoi il
    # lirait une autre configuration que celle du serveur qui l'appelle.
    environnement["ASAPH_DATA_DIR"] = str(settings.data_dir)

    processus = subprocess.Popen(
        [str(python_moteur), "-m", "asaph.core.engine", tache, json.dumps(charge)],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        env=environnement,
    )

    resultat: Any = None
    a_un_resultat = False
    erreur: str | None = None

    assert processus.stdout is not None
    for ligne in processus.stdout:
        # Le seul point d'annulation possible : on ne peut pas interrompre un
        # modèle au milieu d'un tenseur, mais on peut arrêter le processus qui
        # le fait tourner, entre deux lignes de son protocole. Le moteur en
        # publie plusieurs par minute, la réponse est donc quasi immédiate.
        if should_stop is not None and should_stop():
            processus.terminate()
            processus.wait(timeout=10)
            raise SeparationCancelled()

        ligne = ligne.strip()
        if not ligne:
            continue
        try:
            evenement = json.loads(ligne)
        except json.JSONDecodeError:
            # Les bibliothèques de séparation écrivent volontiers sur stdout ;
            # tout ce qui n'est pas notre protocole est du journal.
            log.debug("Moteur | %s", ligne)
            continue

        if "progress" in evenement and on_progress is not None:
            on_progress(float(evenement["progress"]))
        elif "result" in evenement:
            resultat = evenement["result"]
            a_un_resultat = True
        elif "error" in evenement:
            erreur = str(evenement["error"])

    journal_erreur = (processus.stderr.read() if processus.stderr else "") or ""
    code = processus.wait()

    if erreur is not None:
        raise SeparationError(f"Moteur : {erreur}")
    if code != 0:
        raise SeparationError(
            f"Le moteur s'est arrêté (code {code}) : {journal_erreur[-500:]}"
        )
    if not a_un_resultat:
        raise SeparationError("Le moteur n'a renvoyé aucun résultat.")
    return resultat


def should_delegate() -> bool:
    """Vrai si le travail lourd doit partir dans l'environnement dédié.

    Dans l'enfant, la réponse est toujours non : s'il lui manque quelque chose,
    c'est son installation qui est cassée, et re-déléguer ne ferait que
    reproduire le problème un étage plus bas, indéfiniment.
    """
    if os.environ.get(capabilities.ENGINE_CHILD_ENV):
        return False
    return not capabilities.has_inprocess_engine()


# ---------------------------------------------------------------------------
# Point d'entrée côté enfant
# ---------------------------------------------------------------------------


def _emit(evenement: dict) -> None:
    print(json.dumps(evenement), flush=True)


def _run_child(tache: str, charge: dict) -> int:
    """Exécute une tâche localement et l'écrit sur la sortie standard."""
    from .. import (
        audio_analyzer,
        stem_separator,
        transcriber,
        transcriber_bass_crepe,
        transcriber_drums_substems,
    )

    if not capabilities.has_inprocess_engine():
        _emit({
            "error": "Environnement du moteur incomplet : "
                     + ", ".join(capabilities.missing_separation_modules())
        })
        return 1

    try:
        if tache == "separate":
            resultat = stem_separator.separate(
                Path(charge["input_path"]),
                Path(charge["output_dir"]),
                model_name=charge.get("model_name"),
                shifts=charge.get("shifts", 0),
                overlap=charge.get("overlap", 0.25),
                start_time=charge.get("start_time"),
                duration=charge.get("duration"),
                on_progress=lambda p: _emit({"progress": p}),
            )
        elif tache == "analyze":
            resultat = audio_analyzer.analyze(Path(charge["wav_path"]))
        elif tache == "detect_sections":
            resultat = audio_analyzer.detect_sections(Path(charge["wav_path"]))
        elif tache == "detect_beatgrid":
            resultat = audio_analyzer.detect_beatgrid(Path(charge["wav_path"]))
        elif tache == "detect_chords":
            resultat = audio_analyzer.detect_chords(
                [Path(p) for p in charge["stem_paths"]], charge["beats"]
            )
        elif tache == "detect_stem_activity":
            resultat = audio_analyzer.detect_stem_activity(
                Path(charge["stem_path"]), charge["beats"]
            )
        elif tache == "transcribe_drums":
            # Seules les frappes traversent le protocole. La confiance se
            # calcule chez le parent, qui a la grille sous la main et n'a besoin
            # de rien d'autre que de Python pour ça : inutile de faire voyager
            # deux mille temps sur une ligne de commande.
            resultat = transcriber.transcribe_drums(Path(charge["wav_path"]))
        elif tache == "transcribe_bass":
            resultat = transcriber.transcribe_bass(Path(charge["wav_path"]))
        elif tache == "transcribe_bass_crepe":
            resultat = transcriber_bass_crepe.transcribe_bass_crepe(
                Path(charge["wav_path"])
            )
        elif tache == "transcribe_drums_substems":
            resultat = transcriber_drums_substems.transcribe_drums_substems(
                Path(charge["wav_path"])
            )
        else:
            _emit({"error": f"Tâche inconnue : {tache}"})
            return 2
    except Exception as exc:
        log.exception("Échec de la tâche %s", tache)
        _emit({"error": f"{type(exc).__name__}: {exc}"})
        return 1

    _emit({"result": resultat})
    return 0


def main(argv: list[str] | None = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    if len(argv) != 2:
        print("usage: python -m asaph.core.engine <tache> <json>", file=sys.stderr)
        return 2
    return _run_child(argv[0], json.loads(argv[1]))


if __name__ == "__main__":
    raise SystemExit(main())
