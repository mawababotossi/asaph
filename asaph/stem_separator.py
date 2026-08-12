"""Pipeline de séparation de stems : audio/video -> 6 stems WAV.

Ce module est le moteur de séparation. Ses dépendances (`torch`,
`audio_separator`, `demucs`) pèsent plusieurs gigaoctets et ne sont installées
que par l'extra `asaph[separation]` ; elles sont donc importées **au moment de
l'appel**, jamais à l'import du module. Importer `asaph.stem_separator` doit
rester gratuit : le serveur le fait pour exposer les capacités disponibles, et
les tests le font pour substituer `separate`.
"""

from __future__ import annotations

import logging
import os
import shutil
import subprocess
import sys
import tempfile
from collections.abc import Callable
from pathlib import Path

from .config import get_settings
from .services.transcode import extract_audio

log = logging.getLogger(__name__)

ProgressCallback = Callable[[float], None]


def _pick_device() -> str:
    """Retourne "cuda" si un GPU utilisable est présent, "cpu" sinon.

    Seul point du module qui a besoin de `torch`, d'où l'import local.
    """
    import torch

    return "cuda" if torch.cuda.is_available() else "cpu"


def _build_env(threads: int) -> dict[str, str]:
    """Environnement des sous-processus de séparation, threads plafonnés.

    Les bibliothèques de calcul sous torch (OpenMP, MKL, OpenBLAS) allouent
    chacune un espace de travail *par thread* et se calent par défaut sur le
    nombre de cœurs. Sur une machine modeste, ce parallélisme coûte en mémoire
    ce qu'il fait gagner en temps, et le pic qui en résulte est précisément ce
    qui déclenche le tueur OOM du noyau.

    Ces variables doivent être posées avant que l'enfant n'importe torch, d'où
    le passage par l'environnement plutôt que par `torch.set_num_threads`.
    """
    env = os.environ.copy()
    env["PYTHONWARNINGS"] = "ignore"  # Coupe les UserWarning de torchaudio.
    env["TORCHAUDIO_USE_BACKEND_DISPATCHER"] = "1"
    if threads > 0:
        for variable in (
            "OMP_NUM_THREADS",
            "MKL_NUM_THREADS",
            "OPENBLAS_NUM_THREADS",
            "NUMEXPR_NUM_THREADS",
        ):
            env[variable] = str(threads)
    return env


def separate(
    input_path: Path,
    output_dir: Path,
    model_name: str | None = None,
    shifts: int = 0,
    overlap: float = 0.25,
    start_time: float | None = None,
    duration: float | None = None,
    on_progress: ProgressCallback | None = None,
    should_stop: Callable[[], bool] | None = None,
) -> list[str]:
    """Separe un fichier audio/video en stems.

    Args:
        input_path: chemin vers le fichier source (MP3, WAV, MP4, etc.)
        output_dir: repertoire de sortie pour les stems WAV
        model_name: nom du modele demucs (defaut: `settings.stem_model`)
        shifts: nombre de décalages aléatoires pour demucs (améliore la qualité)
        overlap: chevauchement des segments (défaut 0.25)
        start_time: début du segment à traiter (secondes)
        duration: durée du segment à traiter (secondes)
        on_progress: callback(0.0-1.0) pour reporter la progression
        should_stop: consulte pendant la separation deleguee ; vrai = arreter.
            Sans effet quand la separation tourne dans ce processus : on ne
            peut pas interrompre un modele au milieu d'un tenseur.

    Returns:
        Liste des noms de stems generes (ex: ["vocals", "drums", ...])

    Raises:
        SeparationEngineMissingError: aucun moteur, ni ici ni à côté.
    """
    from .core import engine

    # Le lecteur distribué n'embarque pas `torch` : quand le moteur vit dans
    # son propre environnement, tout ce bloc s'exécute là-bas. La fonction
    # rappelée dans l'enfant repasse ici, cette fois sans déléguer.
    if engine.should_delegate():
        return engine.call(
            "separate",
            {
                "input_path": str(input_path),
                "output_dir": str(output_dir),
                "model_name": model_name,
                "shifts": shifts,
                "overlap": overlap,
                "start_time": start_time,
                "duration": duration,
            },
            on_progress=on_progress,
            should_stop=should_stop,
        )

    settings = get_settings()
    model_name = model_name or settings.stem_model
    output_dir.mkdir(parents=True, exist_ok=True)

    # -- Etape 1 : extraction audio vers WAV temporaire ----------------------
    if on_progress:
        on_progress(0.05)

    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        source_wav = tmp_path / "source.wav"

        # Convertir en WAV (fonctionne pour audio ET video)
        extract_audio(input_path, source_wav, start_time=start_time, duration=duration)

        if on_progress:
            on_progress(0.10)

        # Sauvegarder l'original converti
        shutil.copy2(source_wav, output_dir / "original.wav")

        # -- Etape 2 : separation via demucs ou bs_roformer ------------------
        log.info("Separation avec le modele '%s'...", model_name)

        device = _pick_device()
        log.info("Device initial : %s", device)

        env = _build_env(settings.stem_threads)
        # `--segment` découpe l'audio avant de le donner au modèle : c'est le
        # levier dominant sur le pic mémoire. Sans lui, demucs prend sa tranche
        # d'entraînement (7,8 s) et atteint 4-5 Go de RSS, ce qu'une machine de
        # 8 Go ne peut pas absorber. Voir `config.default_stem_segment`.
        segment_args = ["--segment", str(settings.stem_segment)]
        log.info(
            "Budget memoire : segment=%ss, threads=%s",
            settings.stem_segment,
            settings.stem_threads,
        )

        generated_stems: list[str] = []

        if model_name == "bs_roformer":
            # --- Passe 1: BS-RoFormer (audio-separator) pour isoler la voix ---
            log.info("Lancement Passe 1: BS-RoFormer (audio-separator)")
            if on_progress:
                on_progress(0.12)

            roformer_out = tmp_path / "roformer_output"
            roformer_out.mkdir()

            # Utiliser l'API Python directe (la CLI avale les erreurs silencieusement)
            from audio_separator.separator import Separator

            # Cette passe-ci tourne dans le processus courant, pas dans un
            # enfant : l'environnement préparé plus haut ne l'atteint pas et
            # torch est déjà importé. On le bride donc directement.
            if settings.stem_threads > 0:
                import torch

                torch.set_num_threads(settings.stem_threads)

            sep = Separator(
                output_dir=str(roformer_out),
                output_format="WAV",
            )
            sep.load_model(settings.bs_roformer_checkpoint)
            output_files = sep.separate(str(source_wav))
            log.info("BS-RoFormer output files: %s", output_files)

            if on_progress:
                on_progress(0.40)

            # audio-separator retourne les noms de fichiers relatifs au output_dir
            vocals_file = None
            instrumental_file = None
            for fname in output_files:
                fpath = roformer_out / fname if not Path(fname).is_absolute() else Path(fname)
                name_lower = fpath.name.lower()
                if "(vocals)" in name_lower:
                    vocals_file = fpath
                elif "(instrumental)" in name_lower:
                    instrumental_file = fpath

            if not vocals_file or not instrumental_file:
                raise RuntimeError(f"Vocals/Instr files not found. Output: {output_files}")
                
            # Extraire la voix et la mettre de cote
            shutil.copy2(vocals_file, output_dir / "vocals.wav")
            generated_stems.append("vocals")
            
            # --- Passe 2: Demucs sur l'instrumental pour les 5 stems restants ---
            log.info("Lancement Passe 2: HTDemucs_6s sur l'instrumental")
            
            demucs_out = tmp_path / "demucs_output"
            # On utilise htdemucs_6s sur l'instrumental
            cmd = [
                sys.executable, "-m", "demucs",
                "--name", "htdemucs_6s",
                "--out", str(demucs_out),
                "--device", device,
                "--shifts", str(shifts),
                "--overlap", str(overlap),
                *segment_args,
                str(instrumental_file)  # Source = Instrumental de Roformer !
            ]

            log.info("Demucs cmd (Passe 2) : %s", " ".join(cmd))

            result = subprocess.run(cmd, capture_output=True, text=True, env=env, check=False)
            
            if result.returncode != 0 and device == "cuda":
                log.warning("Demucs GPU a echoue. Fallback CPU...")
                cmd[cmd.index("cuda")] = "cpu"
                result = subprocess.run(cmd, capture_output=True, text=True, env=env, check=False)
                
            if result.returncode != 0:
                err_msg = result.stderr[-1000:]
                log.error("Demucs Passe 2 failed: %s", err_msg)
                raise RuntimeError(f"Demucs error (code {result.returncode}): {err_msg}")
                
            if on_progress:
                on_progress(0.85)
                
            # Extraire les stems de Demucs (sauf 'vocals')
            stems_source_dir = demucs_out / "htdemucs_6s" / instrumental_file.stem
            
            for stem_name in settings.stem_names:
                if stem_name == "vocals":
                    continue # Deja obtenu avec Roformer
                    
                stem_file = stems_source_dir / f"{stem_name}.wav"
                if stem_file.exists():
                    shutil.copy2(stem_file, output_dir / f"{stem_name}.wav")
                    generated_stems.append(stem_name)
                    log.info("Stem copie : %s", stem_name)
                    
        else:
            # -- Mode original (Demucs uniquement) ---------------------------------
            demucs_out = tmp_path / "demucs_output"
            cmd = [
                sys.executable, "-m", "demucs",
                "--name", model_name,
                "--out", str(demucs_out),
                "--device", device,
                "--shifts", str(shifts),
                "--overlap", str(overlap),
                *segment_args,
            ]
            if model_name == "htdemucs":
                cmd.append("--two-stems")
            cmd.append(str(source_wav))

            log.info("Demucs cmd : %s", " ".join(cmd))

            if on_progress:
                on_progress(0.15)

            result = subprocess.run(cmd, capture_output=True, text=True, env=env, check=False)
            
            if result.returncode != 0 and device == "cuda":
                log.warning("Demucs GPU (CUDA) a echoue. Fallback sur CPU...")
                cmd[cmd.index("cuda")] = "cpu"
                result = subprocess.run(cmd, capture_output=True, text=True, env=env, check=False)
    
            if result.returncode != 0:
                err_msg = result.stderr[-1000:]
                raise RuntimeError(f"Demucs error (code {result.returncode}): {err_msg}")
    
            if on_progress:
                on_progress(0.85)
    
            stems_source_dir = demucs_out / model_name / "source"
            if not stems_source_dir.exists():
                candidates = list(demucs_out.rglob("vocals.wav"))
                if candidates:
                    stems_source_dir = candidates[0].parent
                else:
                    raise RuntimeError(f"Stems introuvables. Contenu : {list(demucs_out.rglob('*'))}")
    
            for stem_name in settings.stem_names:
                stem_file = stems_source_dir / f"{stem_name}.wav"
                if stem_file.exists():
                    shutil.copy2(stem_file, output_dir / f"{stem_name}.wav")
                    generated_stems.append(stem_name)
                    log.info("Stem copie : %s", stem_name)

        if on_progress:
            on_progress(1.0)

        log.info("Separation terminee : %d stems generes", len(generated_stems))
        return generated_stems
