"""Tests de l'orchestration des transcriptions.

L'analyse elle-même est éprouvée dans `tests/unit/test_transcriber.py` ; ici on
ne juge que ce qui l'entoure, et qui tient en trois promesses.

La transcription **n'interrompt jamais un import** : c'est un enrichissement, et
un chant sans batterie transcrite garde son stem audio, c'est-à-dire tout ce
qu'il avait. Elle **ne réécrit pas une correction humaine** sans qu'on le lui
demande. Et elle **sait ne pas savoir** : sans grille rythmique, le score de
confiance est absent plutôt que nul, parce que « on ne sait pas » et « c'est
faux » ne s'affichent pas pareil.
"""

from __future__ import annotations

import wave
from pathlib import Path

import aiosqlite
import pytest

from asaph.core.errors import SeparationError, SongNotFoundError
from asaph.models import Song, Transcription, TranscriptionKind
from asaph.repositories.settings_repo import SettingsRepository
from asaph.repositories.song_repo import SongRepository
from asaph.repositories.transcription_repo import TranscriptionRepository
from asaph.services.transcription_service import (
    forcer_filet_accords,
    redetect,
    redetect_drums,
    transcrire_accords,
    transcrire_basse,
    transcrire_batterie,
)

pytestmark = pytest.mark.unit

SR = 22050


def _stem_de_batterie(dossier: Path, *, instants: list[float]) -> Path:
    """Écrit un `drums.wav` : grosse caisse et charleston à chaque instant donné.

    Les deux, et pas seulement la grosse caisse. Un stem sans la moindre
    fréquence aiguë n'existe pas sur une vraie batterie, et la transcription y
    prend le clic d'attaque de la grosse caisse pour une charleston — limite
    documentée dans `transcribe_drums`. Un stem plausible évite de bâtir des
    assertions d'orchestration sur ce cas-là.
    """
    import numpy as np

    dossier.mkdir(parents=True, exist_ok=True)
    signal = np.zeros(int((max(instants) + 1.0) * SR))

    n = int(0.25 * SR)
    t = np.arange(n) / SR
    frappe = np.sin(2 * np.pi * np.cumsum(np.linspace(120.0, 45.0, n)) / SR)
    frappe *= np.exp(-t * 18)

    m = int(0.06 * SR)
    bruit = np.random.default_rng(1).standard_normal(m) * np.exp(-np.arange(m) / SR * 90)
    charley = np.diff(np.concatenate([[0.0], bruit])) * 0.5

    for instant in instants:
        debut = int(instant * SR)
        fin = min(debut + n, len(signal))
        signal[debut:fin] += frappe[: fin - debut]
        fin_aigu = min(debut + m, len(signal))
        signal[debut:fin_aigu] += charley[: fin_aigu - debut]

    signal /= max(float(np.abs(signal).max()), 1e-9) * 1.1
    chemin = dossier / "drums.wav"
    with wave.open(str(chemin), "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(SR)
        f.writeframes((signal * 32767).astype(np.int16).tobytes())
    return chemin


def _grosses_caisses(data: dict) -> int:
    """Nombre de frappes de grosse caisse dans une transcription."""
    rang = data["pieces"].index("kick")
    return sum(1 for hit in data["hits"] if hit[1] == rang)


@pytest.fixture
async def chant(db_connection: aiosqlite.Connection) -> Song:
    return await SongRepository(db_connection).create(
        Song(id="chant000003", title="Je louerai l'Éternel")
    )


@pytest.fixture
def depot(db_connection: aiosqlite.Connection) -> TranscriptionRepository:
    return TranscriptionRepository(db_connection)


class TestTranscrireBatterie:
    async def test_range_les_frappes_et_le_score(
        self, temp_dir: Path, chant: Song, depot: TranscriptionRepository
    ) -> None:
        dossier = temp_dir / chant.id
        instants = [0.5 + i * 0.5 for i in range(8)]
        _stem_de_batterie(dossier, instants=instants)

        rendue = await transcrire_batterie(chant.id, dossier, instants)

        assert rendue is not None
        rangee = await depot.get(chant.id, TranscriptionKind.drums)
        assert rangee is not None
        assert _grosses_caisses(rangee.data) == len(instants)
        assert rangee.confidence == 1.0
        assert rangee.source == "auto"

    async def test_sans_grille_le_score_est_absent_et_non_nul(
        self, temp_dir: Path, chant: Song, depot: TranscriptionRepository
    ) -> None:
        dossier = temp_dir / chant.id
        _stem_de_batterie(dossier, instants=[0.5 + i * 0.5 for i in range(8)])

        await transcrire_batterie(chant.id, dossier, ())

        rangee = await depot.get(chant.id, TranscriptionKind.drums)
        assert rangee is not None
        assert rangee.confidence is None

    async def test_sans_stem_de_batterie_il_ne_se_passe_rien(
        self, temp_dir: Path, chant: Song, depot: TranscriptionRepository
    ) -> None:
        """Un pack de stems sans piste de batterie s'importe comme les autres."""
        dossier = temp_dir / chant.id
        dossier.mkdir(parents=True)

        assert await transcrire_batterie(chant.id, dossier) is None
        assert await depot.summaries_for(chant.id) == []

    async def test_un_stem_muet_ne_range_rien(
        self, temp_dir: Path, chant: Song, depot: TranscriptionRepository
    ) -> None:
        """Zéro frappe n'est pas une transcription : c'est une ligne à ne pas écrire."""
        dossier = temp_dir / chant.id
        dossier.mkdir(parents=True)
        with wave.open(str(dossier / "drums.wav"), "wb") as f:
            f.setnchannels(1)
            f.setsampwidth(2)
            f.setframerate(SR)
            f.writeframes(b"\x00\x00" * (SR * 3))

        assert await transcrire_batterie(chant.id, dossier) is None
        assert await depot.summaries_for(chant.id) == []

    async def test_une_analyse_qui_explose_n_interrompt_pas_l_import(
        self, temp_dir: Path, chant: Song, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        dossier = temp_dir / chant.id
        _stem_de_batterie(dossier, instants=[0.5, 1.0])

        def _exploser(_source):
            raise RuntimeError("moteur en miettes")

        monkeypatch.setattr("asaph.transcriber.transcribe_drums", _exploser)

        assert await transcrire_batterie(chant.id, dossier, [0.5, 1.0]) is None

    async def test_une_correction_manuelle_survit_a_un_reimport(
        self, temp_dir: Path, chant: Song, depot: TranscriptionRepository
    ) -> None:
        dossier = temp_dir / chant.id
        _stem_de_batterie(dossier, instants=[0.5 + i * 0.5 for i in range(8)])
        await depot.upsert(
            Transcription(
                song_id=chant.id,
                kind=TranscriptionKind.drums,
                data={"pieces": list("k"), "hits": [[1.0, 0, 100]]},
                source="manual",
            )
        )

        await transcrire_batterie(chant.id, dossier, [])

        gardee = await depot.get(chant.id, TranscriptionKind.drums)
        assert gardee is not None
        assert gardee.source == "manual"
        assert gardee.data["hits"] == [[1.0, 0, 100]]

    async def test_une_redetection_demandee_passe_outre(
        self, temp_dir: Path, chant: Song, depot: TranscriptionRepository
    ) -> None:
        """C'est le sens de la demande, et l'interface prévient avant d'appeler."""
        dossier = temp_dir / chant.id
        _stem_de_batterie(dossier, instants=[0.5 + i * 0.5 for i in range(8)])
        await depot.upsert(
            Transcription(
                song_id=chant.id,
                kind=TranscriptionKind.drums,
                data={"pieces": list("k"), "hits": [[1.0, 0, 100]]},
                source="manual",
            )
        )

        await transcrire_batterie(chant.id, dossier, [], forcer=True)

        refaite = await depot.get(chant.id, TranscriptionKind.drums)
        assert refaite is not None
        assert refaite.source == "auto"
        assert _grosses_caisses(refaite.data) == 8


def _stem_de_basse(dossier: Path, *, instants: list[float], note: int = 33) -> Path:
    """Écrit un `bass.wav` : une note pincée à chaque instant donné.

    Trois harmoniques et une attaque brève — assez pour que `pyin` trouve une
    fondamentale et que la détection d'attaques voie quelque chose, ce qui est
    tout ce dont ces tests d'orchestration ont besoin. L'analyse elle-même est
    éprouvée ailleurs, sur un motif qui la met bien plus à l'épreuve.
    """
    import numpy as np

    dossier.mkdir(parents=True, exist_ok=True)
    signal = np.zeros(int((max(instants) + 1.0) * SR))

    n = int(0.40 * SR)
    t = np.arange(n) / SR
    f = 440.0 * 2 ** ((note - 69) / 12)
    onde = sum(np.sin(2 * np.pi * f * h * t) / h for h in (1, 2, 3))
    onde *= np.exp(-t * 2.5) * np.minimum(1.0, t / 0.005)
    fondu = int(0.020 * SR)
    onde[-fondu:] *= np.linspace(1.0, 0.0, fondu) ** 2

    for instant in instants:
        debut = int(instant * SR)
        fin = min(debut + n, len(signal))
        signal[debut:fin] += onde[: fin - debut]

    signal /= max(float(np.abs(signal).max()), 1e-9) * 1.1
    chemin = dossier / "bass.wav"
    with wave.open(str(chemin), "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(SR)
        f.writeframes((signal * 32767).astype(np.int16).tobytes())
    return chemin


class TestTranscrireBasse:
    """Mêmes trois promesses que la batterie, sur l'autre canal.

    Elles sont revérifiées plutôt que supposées : les deux fonctions partagent
    des règles, pas du code, et rien n'oblige la seconde à respecter ce que la
    première tient.
    """

    async def test_range_les_notes_et_le_score(
        self, temp_dir: Path, chant: Song, depot: TranscriptionRepository
    ) -> None:
        dossier = temp_dir / chant.id
        instants = [0.5 + i * 0.5 for i in range(8)]
        _stem_de_basse(dossier, instants=instants)

        rendue = await transcrire_basse(chant.id, dossier, instants)

        assert rendue is not None
        rangee = await depot.get(chant.id, TranscriptionKind.bass)
        assert rangee is not None
        assert len(rangee.data["notes"]) == len(instants)
        assert rangee.confidence == 1.0
        assert rangee.source == "auto"

    async def test_sans_grille_le_score_est_absent_et_non_nul(
        self, temp_dir: Path, chant: Song, depot: TranscriptionRepository
    ) -> None:
        dossier = temp_dir / chant.id
        _stem_de_basse(dossier, instants=[0.5 + i * 0.5 for i in range(8)])

        rendue = await transcrire_basse(chant.id, dossier)

        assert rendue is not None
        assert rendue.confidence is None

    async def test_sans_stem_de_basse_il_ne_se_passe_rien(
        self, temp_dir: Path, chant: Song, depot: TranscriptionRepository
    ) -> None:
        dossier = temp_dir / chant.id
        dossier.mkdir(parents=True)

        assert await transcrire_basse(chant.id, dossier) is None
        assert await depot.get(chant.id, TranscriptionKind.bass) is None

    async def test_un_stem_muet_ne_range_rien(
        self, temp_dir: Path, chant: Song, depot: TranscriptionRepository
    ) -> None:
        """Une transcription vide vaut mieux qu'une transcription de rien.

        Le client bascule sur un canal muet si on lui en range une ; l'absence
        lui fait garder le stem audio, ce qui est le bon comportement.
        """
        import numpy as np

        dossier = temp_dir / chant.id
        dossier.mkdir(parents=True)
        with wave.open(str(dossier / "bass.wav"), "wb") as f:
            f.setnchannels(1)
            f.setsampwidth(2)
            f.setframerate(SR)
            f.writeframes(np.zeros(SR * 3, dtype=np.int16).tobytes())

        assert await transcrire_basse(chant.id, dossier) is None
        assert await depot.get(chant.id, TranscriptionKind.bass) is None

    async def test_une_analyse_qui_explose_n_interrompt_pas_l_import(
        self, temp_dir: Path, chant: Song, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        dossier = temp_dir / chant.id
        _stem_de_basse(dossier, instants=[0.5, 1.0])

        def _exploser(_: Path) -> dict:
            raise RuntimeError("librosa a rendu l'âme")

        monkeypatch.setattr("asaph.transcriber.transcribe_bass", _exploser)

        assert await transcrire_basse(chant.id, dossier) is None

    async def test_une_correction_manuelle_survit_a_un_reimport(
        self, temp_dir: Path, chant: Song, depot: TranscriptionRepository
    ) -> None:
        corrigee = Transcription(
            song_id=chant.id,
            kind=TranscriptionKind.bass,
            data={"notes": [[1.0, 0.5, 40, 100]]},
            source="manual",
        )
        await depot.upsert(corrigee)

        dossier = temp_dir / chant.id
        _stem_de_basse(dossier, instants=[0.5 + i * 0.5 for i in range(8)])

        rendue = await transcrire_basse(chant.id, dossier)

        assert rendue is not None
        assert rendue.source == "manual"
        rangee = await depot.get(chant.id, TranscriptionKind.bass)
        assert rangee is not None
        assert rangee.data["notes"] == [[1.0, 0.5, 40, 100]]

    async def test_une_redetection_demandee_passe_outre(
        self, temp_dir: Path, chant: Song, depot: TranscriptionRepository
    ) -> None:
        await depot.upsert(
            Transcription(
                song_id=chant.id,
                kind=TranscriptionKind.bass,
                data={"notes": [[1.0, 0.5, 40, 100]]},
                source="manual",
            )
        )
        dossier = temp_dir / chant.id
        _stem_de_basse(dossier, instants=[0.5 + i * 0.5 for i in range(8)])

        rendue = await transcrire_basse(chant.id, dossier, forcer=True)

        assert rendue is not None
        assert len(rendue.data["notes"]) == 8

    async def test_la_methode_vient_du_reglage_en_base(
        self,
        temp_dir: Path,
        chant: Song,
        db_connection: aiosqlite.Connection,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        """`bass_transcriber` est un choix utilisateur (table `settings`), pas
        une variable d'environnement — voir le docstring de `transcrire_basse`."""
        await SettingsRepository(db_connection).set("bass_transcriber", "crepe_notes")
        dossier = temp_dir / chant.id
        _stem_de_basse(dossier, instants=[0.5])

        recue = {}

        def _capturer(source, *, methode="pyin"):
            recue["methode"] = methode
            return {"notes": [[0.5, 0.3, 33, 100]]}

        monkeypatch.setattr("asaph.transcriber.transcribe_bass", _capturer)

        await transcrire_basse(chant.id, dossier)

        assert recue["methode"] == "crepe_notes"

    async def test_un_reglage_absent_ou_inconnu_vaut_pyin(
        self,
        temp_dir: Path,
        chant: Song,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        dossier = temp_dir / chant.id
        _stem_de_basse(dossier, instants=[0.5])

        recue = {}

        def _capturer(source, *, methode="pyin"):
            recue["methode"] = methode
            return {"notes": [[0.5, 0.3, 33, 100]]}

        monkeypatch.setattr("asaph.transcriber.transcribe_bass", _capturer)

        await transcrire_basse(chant.id, dossier)

        assert recue["methode"] == "pyin"


def _stem_accord(path: Path, label: str, duree: float, *, sr: int = SR) -> Path:
    """Écrit un stem harmonique : une triade tenue, majeure ou mineure.

    Même construction que `_triade_wav` dans `test_audio_analyzer.py` — un seul
    accord tenu suffit ici, la mécanique de `detect_chords` étant déjà éprouvée
    là-bas ; ce test-ci ne juge que l'orchestration du repli.
    """
    import numpy as np

    frequences_accord = {"C": 261.63, "F": 174.61, "Am": 220.00}
    mineur = label.endswith("m")
    fondamentale = frequences_accord[label]
    tierce = 3 if mineur else 4
    t = np.linspace(0, duree, int(duree * sr), endpoint=False)
    triade = sum(
        np.sin(2 * np.pi * fondamentale * (2 ** (demi_tons / 12)) * t)
        for demi_tons in (0, tierce, 7)
    )
    triade /= max(float(np.abs(triade).max()), 1e-9) * 1.1

    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(sr)
        f.writeframes((triade * 32767).astype("int16").tobytes())
    return path


def _bass_muet(dossier: Path, *, duree: float = 4.0) -> Path:
    import numpy as np

    dossier.mkdir(parents=True, exist_ok=True)
    chemin = dossier / "bass.wav"
    with wave.open(str(chemin), "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(SR)
        f.writeframes(np.zeros(int(duree * SR), dtype="int16").tobytes())
    return chemin


class TestTranscrireBasseRepliAccords:
    """Le filet d'accords (Lot D) : dernier recours, jamais un remplacement.

    Câblé uniquement quand `transcribe_bass` ne rend rien — voir le docstring
    de `transcrire_basse`. Ces tests ne rejugent ni `detect_chords` ni
    `bass_notes_from_chords`, déjà éprouvés ailleurs ; ils vérifient seulement
    que l'orchestration les déclenche au bon moment, et pas aux autres.
    """

    async def test_se_declenche_quand_la_basse_ne_rend_rien(
        self, temp_dir: Path, chant: Song, depot: TranscriptionRepository
    ) -> None:
        dossier = temp_dir / chant.id
        _bass_muet(dossier, duree=4.0)
        _stem_accord(dossier / "piano.wav", "C", 4.0)
        beats = [0.0, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5]
        downbeats = [0.0, 2.0]

        rendue = await transcrire_basse(
            chant.id, dossier, beats, downbeats=downbeats, duration=4.0
        )

        assert rendue is not None
        assert rendue.data["notes"]
        assert rendue.confidence is None
        rangee = await depot.get(chant.id, TranscriptionKind.bass)
        assert rangee is not None
        assert rangee.source == "auto"

    async def test_ne_se_declenche_pas_sans_grille_de_temps_forts(
        self, temp_dir: Path, chant: Song, depot: TranscriptionRepository
    ) -> None:
        """Un stem harmonique disponible ne suffit pas : sans `downbeats` ni
        `duration`, pas de filet — exactement comme sans grille du tout."""
        dossier = temp_dir / chant.id
        _bass_muet(dossier, duree=4.0)
        _stem_accord(dossier / "piano.wav", "C", 4.0)

        rendue = await transcrire_basse(chant.id, dossier, [0.0, 1.0, 2.0, 3.0])

        assert rendue is None
        assert await depot.get(chant.id, TranscriptionKind.bass) is None

    async def test_ne_se_declenche_pas_si_la_basse_rend_deja_des_notes(
        self, temp_dir: Path, chant: Song, depot: TranscriptionRepository
    ) -> None:
        """Une transcription réelle, même imparfaite, ne s'efface pas devant
        une fondamentale d'accord."""
        dossier = temp_dir / chant.id
        instants = [0.5 + i * 0.5 for i in range(8)]
        _stem_de_basse(dossier, instants=instants)
        _stem_accord(dossier / "piano.wav", "C", 4.5)

        rendue = await transcrire_basse(
            chant.id, dossier, instants, downbeats=[0.5, 2.5], duration=4.5
        )

        assert rendue is not None
        assert rendue.confidence is not None
        assert len(rendue.data["notes"]) == len(instants)


class TestTranscrireAccords:
    """La grille d'accords, rangée pour elle-même.

    `detect_chords` est éprouvé dans `test_audio_analyzer.py` ; ces tests-ci ne
    jugent que l'orchestration — ce qui la déclenche, ce qui l'en empêche, et
    ce qu'elle range.
    """

    async def test_range_la_grille_detectee(
        self, temp_dir: Path, chant: Song, depot: TranscriptionRepository
    ) -> None:
        dossier = temp_dir / chant.id
        _stem_accord(dossier / "piano.wav", "C", 4.0)
        beats = [0.0, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5]

        rendue = await transcrire_accords(chant.id, dossier, beats)

        assert rendue is not None
        assert rendue.data["chords"]
        debut, fin, label = rendue.data["chords"][0]
        assert fin > debut
        assert isinstance(label, str)

        rangee = await depot.get(chant.id, TranscriptionKind.chords)
        assert rangee is not None
        assert rangee.source == "auto"

    async def test_ne_pretend_pas_mesurer_sa_justesse(
        self, temp_dir: Path, chant: Song
    ) -> None:
        """Les accords changent sur les temps par construction : une confiance
        calculée sur la grille vaudrait presque toujours 100 %, ce qui
        contredirait à l'écran les 70-80 % réels de la méthode."""
        dossier = temp_dir / chant.id
        _stem_accord(dossier / "piano.wav", "C", 4.0)

        rendue = await transcrire_accords(
            chant.id, dossier, [0.0, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5]
        )

        assert rendue is not None
        assert rendue.confidence is None

    async def test_sans_grille_rythmique_ne_rend_rien(
        self, temp_dir: Path, chant: Song, depot: TranscriptionRepository
    ) -> None:
        """Le chroma s'agrège entre deux temps : sans temps, pas d'accords."""
        dossier = temp_dir / chant.id
        _stem_accord(dossier / "piano.wav", "C", 4.0)

        assert await transcrire_accords(chant.id, dossier, []) is None
        assert await depot.get(chant.id, TranscriptionKind.chords) is None

    async def test_sans_stem_harmonique_ne_rend_rien(
        self, temp_dir: Path, chant: Song, depot: TranscriptionRepository
    ) -> None:
        dossier = temp_dir / chant.id
        dossier.mkdir(parents=True, exist_ok=True)

        assert await transcrire_accords(chant.id, dossier, [0.0, 0.5, 1.0, 1.5]) is None
        assert await depot.get(chant.id, TranscriptionKind.chords) is None

    async def test_respecte_une_correction_manuelle(
        self, temp_dir: Path, chant: Song, depot: TranscriptionRepository
    ) -> None:
        """Même règle que la batterie et la basse : une correction à la main ne
        s'efface pas devant une détection automatique."""
        dossier = temp_dir / chant.id
        _stem_accord(dossier / "piano.wav", "C", 4.0)
        corrigee = Transcription(
            song_id=chant.id,
            kind=TranscriptionKind.chords,
            data={"chords": [[0.0, 4.0, "F"]]},
            source="manual",
        )
        await depot.upsert(corrigee)

        rendue = await transcrire_accords(
            chant.id, dossier, [0.0, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5]
        )

        assert rendue is not None
        assert rendue.data["chords"] == [[0.0, 4.0, "F"]]

    async def test_forcer_ecrase_la_correction_manuelle(
        self, temp_dir: Path, chant: Song, depot: TranscriptionRepository
    ) -> None:
        """C'est le sens d'une redétection demandée : l'interface prévient
        avant d'appeler."""
        dossier = temp_dir / chant.id
        _stem_accord(dossier / "piano.wav", "C", 4.0)
        await depot.upsert(
            Transcription(
                song_id=chant.id,
                kind=TranscriptionKind.chords,
                data={"chords": [[0.0, 4.0, "F"]]},
                source="manual",
            )
        )

        rendue = await transcrire_accords(
            chant.id, dossier, [0.0, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5], forcer=True
        )

        assert rendue is not None
        assert rendue.source == "auto"


class TestRedetect:
    """La redétection choisit sa nature, et refuse celles qui n'existent pas."""

    async def test_une_nature_sans_detecteur_est_refusee(self, chant: Song) -> None:
        with pytest.raises(ValueError, match="melody"):
            await redetect(chant.id, TranscriptionKind.melody)

    async def test_la_basse_se_redetecte(
        self, chant: Song, db_connection: aiosqlite.Connection, settings_override
    ) -> None:
        instants = [0.5 + i * 0.5 for i in range(8)]
        _stem_de_basse(settings_override.stems_dir / chant.id, instants=instants)
        from asaph.models import BeatGrid

        await SongRepository(db_connection).update_beatgrid(
            chant.id, BeatGrid(bpm=120.0, beats=instants, downbeats=instants[::4])
        )

        rendue = await redetect(chant.id, TranscriptionKind.bass)

        assert rendue is not None
        assert rendue.kind is TranscriptionKind.bass
        assert len(rendue.data["notes"]) == len(instants)

    async def test_la_redetection_de_basse_porte_le_filet_d_accords(
        self, chant: Song, db_connection: aiosqlite.Connection, settings_override
    ) -> None:
        """La redétection lit `downbeats` et `duration` du chant en base — le
        filet d'accords doit donc aussi s'y déclencher, pas seulement à l'import."""
        from asaph.models import BeatGrid

        dossier = settings_override.stems_dir / chant.id
        _bass_muet(dossier, duree=4.0)
        _stem_accord(dossier / "piano.wav", "Am", 4.0)

        await SongRepository(db_connection).update_beatgrid(
            chant.id,
            BeatGrid(bpm=120.0, beats=[0.0, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5], downbeats=[0.0, 2.0]),
        )
        await SongRepository(db_connection).update_metadata(chant.id, duration=4.0)

        rendue = await redetect(chant.id, TranscriptionKind.bass)

        assert rendue is not None
        assert rendue.data["notes"]
        assert rendue.confidence is None


class TestRedetectDrums:
    async def test_un_chant_inconnu_est_signale(self) -> None:
        with pytest.raises(SongNotFoundError):
            await redetect_drums("chant-fantome")

    async def test_un_chant_sans_stems_sur_le_disque_est_signale(
        self, chant: Song
    ) -> None:
        """Distinct d'une transcription absente : ici, il manque les fichiers."""
        with pytest.raises(SeparationError, match="Stems introuvables"):
            await redetect_drums(chant.id)

    async def test_retrouve_le_dossier_du_chant_et_sa_grille(
        self,
        chant: Song,
        depot: TranscriptionRepository,
        db_connection: aiosqlite.Connection,
        settings_override,
    ) -> None:
        instants = [0.5 + i * 0.5 for i in range(8)]
        _stem_de_batterie(settings_override.stems_dir / chant.id, instants=instants)
        from asaph.models import BeatGrid

        await SongRepository(db_connection).update_beatgrid(
            chant.id, BeatGrid(bpm=120.0, beats=instants, downbeats=instants[::4])
        )

        rendue = await redetect_drums(chant.id)

        assert rendue is not None
        assert rendue.confidence == 1.0
        assert _grosses_caisses(rendue.data) == len(instants)


class TestForcerFiletAccords:
    """Le bouton « forcer le filet d'accords » : un jugement humain, pas un seuil."""

    async def test_un_chant_inconnu_est_signale(self) -> None:
        with pytest.raises(SongNotFoundError):
            await forcer_filet_accords("chant-fantome")

    async def test_un_chant_sans_stems_sur_le_disque_est_signale(self, chant: Song) -> None:
        with pytest.raises(SeparationError, match="Stems introuvables"):
            await forcer_filet_accords(chant.id)

    async def test_remplace_une_vraie_ligne_de_basse_sans_hesiter(
        self,
        chant: Song,
        depot: TranscriptionRepository,
        db_connection: aiosqlite.Connection,
        settings_override,
    ) -> None:
        """C'est le point même de ce bouton : contrairement à `redetect`, il
        n'attend pas que la détection échoue pour agir — c'est l'oreille qui
        a déjà tranché avant de l'appeler."""
        from asaph.models import BeatGrid

        dossier = settings_override.stems_dir / chant.id
        _stem_de_basse(dossier, instants=[0.5 + i * 0.5 for i in range(8)])
        _stem_accord(dossier / "piano.wav", "C", 4.5)
        await SongRepository(db_connection).update_beatgrid(
            chant.id, BeatGrid(bpm=120.0, beats=[0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0], downbeats=[0.5, 2.5]),
        )
        await SongRepository(db_connection).update_metadata(chant.id, duration=4.5)
        await depot.upsert(
            Transcription(
                song_id=chant.id,
                kind=TranscriptionKind.bass,
                data={"notes": [[1.0, 0.5, 40, 100]]},
                source="auto",
                confidence=0.9,
            )
        )

        rendue = await forcer_filet_accords(chant.id)

        assert rendue is not None
        assert rendue.source == "manual"
        assert rendue.confidence is None
        assert rendue.data["notes"] != [[1.0, 0.5, 40, 100]]
        rangee = await depot.get(chant.id, TranscriptionKind.bass)
        assert rangee is not None
        assert rangee.data == rendue.data

    async def test_sans_accord_detectable_rend_none_sans_rien_ecrire(
        self,
        chant: Song,
        depot: TranscriptionRepository,
        settings_override,
    ) -> None:
        dossier = settings_override.stems_dir / chant.id
        dossier.mkdir(parents=True)

        assert await forcer_filet_accords(chant.id) is None
        assert await depot.get(chant.id, TranscriptionKind.bass) is None
