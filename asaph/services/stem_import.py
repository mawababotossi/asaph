"""Import d'un pack de stems déjà séparées, sans passer par le séparateur.

Le chemin normal d'Asaph part d'un mixdown et fabrique six pistes avec un
modèle sur GPU. Celui-ci part de pistes déjà séparées à la source — un pack de
multitracks — et n'a donc rien à séparer.

Ce n'est pas seulement une économie de calcul. Des stems produites au mixage
sont **meilleures** que tout ce qu'une séparation peut extraire d'un mixdown :
pas de bavure entre pistes, pas d'artefact sur les voix, pas de réverbération
attribuée au mauvais instrument. Quand on les a, s'en servir directement est le
bon geste.

Deux différences de fond avec `process_song` :

- **Aucun moteur de séparation n'est requis.** C'est tout l'intérêt pour un
  poste sans GPU. En contrepartie `librosa` peut manquer lui aussi — il vient
  du même extra — et l'analyse devient donc facultative : un chant sans BPM
  reste parfaitement lisible, un chant sans durée ne l'est pas. La durée passe
  donc par ffprobe, qui est toujours là.
- **Les pistes sont regroupées avant d'être écrites.** Un pack livre douze à
  vingt fichiers, le front en connaît six ; `core.stem_mapping` fait le
  classement et on somme chaque bac.
"""

from __future__ import annotations

import asyncio
import logging
import zipfile
from pathlib import Path
from tempfile import TemporaryDirectory

from collections.abc import Callable

from ..config import get_settings
from ..core.errors import InvalidFileError, SeparationCancelled
from ..core.file_validator import ALLOWED_AUDIO_EXTENSIONS
from ..core.stem_mapping import FALLBACK_STEM, group
from ..db.connection import get_db
from ..models import BeatGrid, SongSection, SongStatus
from ..repositories.song_repo import SongRepository
from .song_service import compact_stems, read_flag, update_job_progress
from .transcode import ORIGINAL_WAV, mix_to_wav, probe_duration

log = logging.getLogger(__name__)

#: Plafond de décompression, en octets. Vingt pistes WAV 24 bits d'un chant de
#: six minutes pèsent environ deux gigaoctets une fois décompressées ; le double
#: laisse passer les packs les plus lourds tout en arrêtant une archive piégée
#: dont le taux de compression n'a aucun rapport avec de l'audio.
MAX_UNCOMPRESSED_BYTES = 4 * 1024 * 1024 * 1024


async def process_stem_import(
    song_id: str,
    job_id: str,
    archive_path: Path,
    *,
    drop_extras: bool | None = None,
    should_stop: Callable[[], bool] | None = None,
) -> None:
    """Installe un pack de stems comme un chant prêt à jouer.

    Comme `process_song`, ne décide pas du sort du job : lève en cas d'échec et
    laisse l'ouvrier conclure. Marque en revanche le chant, qui est une donnée
    du domaine et non de la file.

    `drop_extras` laissé à `None` suit le réglage `stem_import_keep_extras` —
    l'appelant n'a pas à le connaître. Le forcer sert aux tests.
    """
    settings = get_settings()
    output_dir = settings.stems_dir / song_id

    try:
        async with get_db() as db:
            song_repo = SongRepository(db)
            await song_repo.update_status(song_id, SongStatus.importing)

            if drop_extras is None:
                drop_extras = not await read_flag(
                    db, "stem_import_keep_extras", default=False
                )

            loop = asyncio.get_event_loop()
            output_dir.mkdir(parents=True, exist_ok=True)

            # -- Extraction et regroupement --
            ecarter = drop_extras
            stems = await loop.run_in_executor(
                None,
                lambda: _deployer(archive_path, output_dir, drop_extras=ecarter),
            )
            _verifier(should_stop)
            await update_job_progress(job_id, 0.5)
            log.info("Chant %s : %d stems reconstituées", song_id, len(stems))

            # -- Métadonnées --
            await song_repo.update_status(song_id, SongStatus.analyzing)
            metadata = await loop.run_in_executor(
                None, lambda: _mesurer(output_dir, stems)
            )
            _verifier(should_stop)
            await update_job_progress(job_id, 0.7)

            # -- Compression et allègement --
            keep_wav = await read_flag(db, "keep_source_wav", default=False)
            await loop.run_in_executor(
                None, lambda: compact_stems(output_dir, stems, keep_wav=keep_wav)
            )

            # -- Finalisation --
            await song_repo.update_metadata(
                song_id,
                stems=stems,
                sections=metadata["sections"],
                bpm=metadata["bpm"],
                key=metadata["key"],
                duration=metadata["duration"],
            )
            if metadata["beatgrid"] is not None:
                await song_repo.update_beatgrid(song_id, metadata["beatgrid"])
            await song_repo.update_status(song_id, SongStatus.ready)
            log.info("Chant %s prêt (%d stems, sans séparation)", song_id, len(stems))

    except SeparationCancelled:
        log.info("Chant %s : import de stems annulé", song_id)
        raise

    except Exception:
        log.exception("Erreur import de stems pour le chant %s", song_id)
        try:
            async with get_db() as db:
                await SongRepository(db).update_status(song_id, SongStatus.error)
        except Exception:
            log.exception("Impossible de marquer %s en erreur", song_id)
        raise


def _verifier(should_stop: Callable[[], bool] | None) -> None:
    if should_stop is not None and should_stop():
        raise SeparationCancelled()


# --- Extraction ---------------------------------------------------------------

def _deployer(
    archive_path: Path, output_dir: Path, *, drop_extras: bool
) -> list[str]:
    """Extrait l'archive, regroupe les pistes, écrit un WAV par bac.

    Rend la liste des bacs effectivement produits, dans l'ordre canonique.

    Raises:
        InvalidFileError: archive illisible, vide, ou sans piste audio.
    """
    try:
        with zipfile.ZipFile(archive_path) as zf:
            entrees = _entrees_audio(zf)
            if not entrees:
                raise InvalidFileError(
                    "Aucune piste audio dans l'archive. Extensions reconnues : "
                    + ", ".join(sorted(ALLOWED_AUDIO_EXTENSIONS))
                )

            _verifier_taille(zf, entrees)
            bacs = group([Path(nom).name for nom in entrees], drop_extras=drop_extras)
            if not bacs:
                raise InvalidFileError(
                    "Aucune piste d'instrument dans l'archive : elle ne contient "
                    "que du guidage (click, guide) ou un mixage complet. Un "
                    "mixage seul relève de l'import classique, qui le séparera."
                )

            _signaler_si_peu_reconnu(bacs)

            # `Path(nom).name` peut collisionner entre deux dossiers de
            # l'archive ; on retrouve donc l'entrée par son rang, pas par son nom.
            par_nom: dict[str, list[str]] = {}
            for nom in entrees:
                par_nom.setdefault(Path(nom).name, []).append(nom)

            with TemporaryDirectory(prefix="asaph-stems-") as tmp:
                tmp_dir = Path(tmp)
                produits: list[str] = []
                for bac, fichiers in bacs.items():
                    sources = [
                        _extraire(zf, par_nom[fichier].pop(0), tmp_dir, f"{bac}-{i}")
                        for i, fichier in enumerate(fichiers)
                    ]
                    mix_to_wav(sources, output_dir / f"{bac}.wav")
                    for source in sources:
                        source.unlink(missing_ok=True)
                    produits.append(bac)
                    log.info("Bac %s : %d piste(s) sommée(s)", bac, len(sources))

    except zipfile.BadZipFile as exc:
        raise InvalidFileError("Archive ZIP illisible ou corrompue") from exc

    return produits


def _signaler_si_peu_reconnu(bacs: dict[str, list[str]]) -> None:
    """Journalise quand le classement n'a presque rien reconnu.

    Certains packs nomment leurs pistes « Track2 », « Track3 » — un export brut
    de DAW, sans intention. Rien ne permet alors d'en déduire l'instrument, et
    tout finit dans `other` : le chant se joue, mais le mixeur n'a plus qu'un
    seul curseur pour cinq instruments.

    On ne devine pas à la place de l'utilisateur — répartir ces pistes au
    hasard sur les six bacs donnerait des curseurs indépendants, mais aussi des
    étiquettes fausses, et « ambiance douce » (qui baisse batterie, basse et
    guitare) agirait sur n'importe quoi. Mieux vaut un mixeur pauvre et honnête
    qu'un mixeur riche et menteur. On le dit dans le journal, faute d'un
    endroit pour le dire à l'écran.
    """
    total = sum(len(f) for f in bacs.values())
    inconnues = len(bacs.get(FALLBACK_STEM, []))
    if total >= 3 and inconnues == total:
        log.warning(
            "Aucune des %d pistes n'a pu être identifiée : elles sont toutes "
            "réunies dans « %s », et le mixeur n'aura qu'un curseur. Renommez-les "
            "par instrument (kick, bass, keys, vox…) pour un vrai mixage.",
            total, FALLBACK_STEM,
        )


def _entrees_audio(zf: zipfile.ZipFile) -> list[str]:
    """Noms des entrées audio de l'archive, dossiers et parasites exclus.

    Les fichiers de métadonnées que macOS glisse dans toute archive
    (`__MACOSX/`, `._Nom.wav`) portent une extension audio valide et un contenu
    qui n'en est pas : les laisser passer ferait échouer ffmpeg sur une piste
    fantôme.
    """
    retenues: list[str] = []
    for info in zf.infolist():
        if info.is_dir():
            continue
        nom = info.filename
        base = Path(nom).name
        if nom.startswith("__MACOSX/") or base.startswith("._") or base.startswith("."):
            continue
        if Path(base).suffix.lower() not in ALLOWED_AUDIO_EXTENSIONS:
            continue
        retenues.append(nom)
    return retenues


def _verifier_taille(zf: zipfile.ZipFile, entrees: list[str]) -> None:
    """Refuse une archive dont le contenu décompressé dépasse le plafond.

    La taille annoncée dans l'en-tête ZIP suffit : elle est vérifiée à la
    lecture par le module `zipfile`, qui lève si le flux réel ne correspond pas.
    """
    total = sum(zf.getinfo(nom).file_size for nom in entrees)
    if total > MAX_UNCOMPRESSED_BYTES:
        raise InvalidFileError(
            f"Archive trop volumineuse une fois décompressée "
            f"({total / 1e9:.1f} Go, maximum {MAX_UNCOMPRESSED_BYTES / 1e9:.0f} Go)"
        )


def _extraire(
    zf: zipfile.ZipFile, entree: str, destination: Path, base: str
) -> Path:
    """Écrit une entrée de l'archive sous un nom que nous choisissons.

    Le nom vient de nous et jamais de l'archive : une entrée nommée
    `../../.ssh/authorized_keys` écrirait hors du répertoire cible si on la
    recopiait telle quelle (« zip slip »). Seule l'extension est reprise, parce
    que ffmpeg s'en sert pour choisir son démultiplexeur.
    """
    suffixe = Path(entree).suffix.lower()
    cible = destination / f"{base}{suffixe}"
    with zf.open(entree) as source, open(cible, "wb") as sortie:
        while morceau := source.read(1024 * 1024):
            sortie.write(morceau)
    return cible


# --- Métadonnées ---------------------------------------------------------------

def _mesurer(song_dir: Path, stems: list[str]) -> dict:
    """Durée toujours, analyse fine si `librosa` est là.

    L'analyse est facultative par nécessité : elle vit dans `audio_analyzer`,
    qui tire `librosa` et `torch` via l'extra `[separation]`. Or le poste qui a
    le plus besoin de cet import est justement celui qui n'a pas installé cet
    extra. On rend donc ce qu'on peut, et le chant reste jouable : le BPM et la
    tonalité sont des conforts, la durée ne l'est pas.
    """
    vide: dict = {
        "duration": 0.0, "bpm": None, "key": None,
        "sections": [], "beatgrid": None,
    }

    premier = song_dir / f"{stems[0]}.wav"
    vide["duration"] = probe_duration(premier)

    try:
        from ..audio_analyzer import analyze, detect_beatgrid, detect_sections
    except ImportError:
        log.info(
            "Analyse ignorée (librosa absent) : le chant est importé sans BPM "
            "ni tonalité ni sections. Installez asaph[separation] pour les obtenir."
        )
        return vide

    original = song_dir / ORIGINAL_WAV
    try:
        mix_to_wav([song_dir / f"{nom}.wav" for nom in stems], original)
        mesures = analyze(original)
        return {
            "duration": mesures.get("duration") or vide["duration"],
            "bpm": mesures.get("bpm"),
            "key": mesures.get("key"),
            "sections": [SongSection(**s) for s in detect_sections(original)],
            "beatgrid": BeatGrid(**detect_beatgrid(original)),
        }
    except Exception:
        # Une analyse ratée ne doit pas coûter l'import : les stems sont déjà
        # sur le disque et c'est elles qu'on est venu chercher.
        log.exception("Analyse impossible pour %s, import poursuivi", song_dir.name)
        return vide
    finally:
        original.unlink(missing_ok=True)
