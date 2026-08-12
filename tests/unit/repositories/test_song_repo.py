"""Tests pour SongRepository — CRUD, JSON serialization, cascade delete."""

from __future__ import annotations

import pytest

from asaph.core.errors import SongNotFoundError
from asaph.models import (
    BandCue,
    BeatGrid,
    CueType,
    LyricBlock,
    LyricLine,
    Song,
    SongSection,
    SongStatus,
)
from asaph.repositories.song_repo import SongRepository

# =============================================================================
# Helpers
# =============================================================================


def create_test_song(**overrides) -> Song:
    """Crée un Song de test avec des valeurs par défaut."""
    defaults = {
        "title": "Test Song",
        "artist": "Test Artist",
        "bpm": 120.0,
        "key": "C",
        "duration": 180.5,
        "stems": ["vocals", "drums", "bass", "other"],
        "sections": [
            SongSection(
                id="s1",
                label="Intro",
                start=0.0,
                end=30.0,
                type="auto",
                color="#FF6B6B",
            ),
            SongSection(
                id="s2",
                label="Verse",
                start=30.0,
                end=90.0,
                type="manual",
                color="#4ECDC4",
            ),
        ],
        "cues": [
            BandCue(
                timestamp=25.0,
                type=CueType.key_change,
                message="Modulation to D",
                countdown_seconds=4,
            ),
        ],
        "fade_in": 2.0,
        "fade_out": 3.0,
        "mixer_state": {
            "vocals": {"volume": 0.8, "muted": False},
            "drums": {"volume": 1.0, "muted": False},
        },
        "status": SongStatus.ready,
    }
    defaults.update(overrides)
    return Song(**defaults)


# =============================================================================
# Tests CREATE
# =============================================================================


@pytest.mark.unit
async def test_create_song(song_repo: SongRepository):
    """✅ Création d'un chant basique."""
    song = create_test_song()
    created = await song_repo.create(song)

    assert created.id == song.id
    assert created.title == "Test Song"
    assert created.artist == "Test Artist"


@pytest.mark.unit
async def test_create_song_with_sections(song_repo: SongRepository):
    """✅ Création avec sections (JSON serialization)."""
    song = create_test_song()
    await song_repo.create(song)

    # Relire depuis la DB
    retrieved = await song_repo.get_by_id(song.id)
    assert len(retrieved.sections) == 2
    assert retrieved.sections[0].label == "Intro"
    assert retrieved.sections[0].start == 0.0
    assert retrieved.sections[0].end == 30.0
    assert retrieved.sections[1].label == "Verse"


@pytest.mark.unit
async def test_create_song_with_cues(song_repo: SongRepository):
    """✅ Création avec band cues (JSON serialization)."""
    song = create_test_song()
    await song_repo.create(song)

    retrieved = await song_repo.get_by_id(song.id)
    assert len(retrieved.cues) == 1
    assert retrieved.cues[0].timestamp == 25.0
    assert retrieved.cues[0].type == CueType.key_change
    assert retrieved.cues[0].message == "Modulation to D"


@pytest.mark.unit
async def test_create_song_with_mixer_state(song_repo: SongRepository):
    """✅ Création avec mixer_state (JSON serialization)."""
    song = create_test_song()
    await song_repo.create(song)

    retrieved = await song_repo.get_by_id(song.id)
    assert retrieved.mixer_state is not None
    assert retrieved.mixer_state["vocals"]["volume"] == 0.8
    assert retrieved.mixer_state["drums"]["muted"] is False


@pytest.mark.unit
async def test_create_song_nullable_fields(song_repo: SongRepository):
    """✅ Création avec champs nullable (bpm, key, error)."""
    song = create_test_song(bpm=None, key=None, error="Test error")
    await song_repo.create(song)

    retrieved = await song_repo.get_by_id(song.id)
    assert retrieved.bpm is None
    assert retrieved.key is None
    assert retrieved.error == "Test error"


@pytest.mark.unit
async def test_create_song_empty_collections(song_repo: SongRepository):
    """✅ Création avec collections vides."""
    song = create_test_song(
        sections=[],
        cues=[],
        stems=[],
        mixer_state=None,
    )
    await song_repo.create(song)

    retrieved = await song_repo.get_by_id(song.id)
    assert retrieved.sections == []
    assert retrieved.cues == []
    assert retrieved.stems == []
    assert retrieved.mixer_state is None


# =============================================================================
# Tests READ
# =============================================================================


@pytest.mark.unit
async def test_get_by_id_success(song_repo: SongRepository):
    """✅ Récupération d'un chant existant."""
    song = create_test_song()
    await song_repo.create(song)

    retrieved = await song_repo.get_by_id(song.id)
    assert retrieved.id == song.id
    assert retrieved.title == song.title


@pytest.mark.unit
async def test_get_by_id_not_found(song_repo: SongRepository):
    """❌ SongNotFoundError pour ID inexistant."""
    with pytest.raises(SongNotFoundError, match="inexistant"):
        await song_repo.get_by_id("inexistant")


@pytest.mark.unit
async def test_get_by_id_or_none_success(song_repo: SongRepository):
    """✅ Récupération optionnelle d'un chant existant."""
    song = create_test_song()
    await song_repo.create(song)

    retrieved = await song_repo.get_by_id_or_none(song.id)
    assert retrieved is not None
    assert retrieved.id == song.id


@pytest.mark.unit
async def test_get_by_id_or_none_not_found(song_repo: SongRepository):
    """✅ Retourne None pour ID inexistant."""
    result = await song_repo.get_by_id_or_none("inexistant")
    assert result is None


@pytest.mark.unit
async def test_list_all_empty(song_repo: SongRepository):
    """✅ Liste vide si aucun chant."""
    songs = await song_repo.list_all()
    assert songs == []


@pytest.mark.unit
async def test_list_all_multiple(song_repo: SongRepository):
    """✅ Liste tous les chants par ordre décroissant de création."""
    song1 = create_test_song(title="Song 1")
    song2 = create_test_song(title="Song 2")
    song3 = create_test_song(title="Song 3")

    await song_repo.create(song1)
    await song_repo.create(song2)
    await song_repo.create(song3)

    songs = await song_repo.list_all()
    assert len(songs) == 3
    # Ordre décroissant (plus récent en premier)
    assert songs[0].title == "Song 3"
    assert songs[1].title == "Song 2"
    assert songs[2].title == "Song 1"


# =============================================================================
# Tests UPDATE
# =============================================================================


@pytest.mark.unit
async def test_update_status(song_repo: SongRepository):
    """✅ Mise à jour du statut."""
    song = create_test_song(status=SongStatus.importing)
    await song_repo.create(song)

    await song_repo.update_status(song.id, SongStatus.ready)

    retrieved = await song_repo.get_by_id(song.id)
    assert retrieved.status == SongStatus.ready


@pytest.mark.unit
async def test_update_status_with_error(song_repo: SongRepository):
    """✅ Mise à jour statut + message d'erreur."""
    song = create_test_song()
    await song_repo.create(song)

    await song_repo.update_status(
        song.id,
        SongStatus.error,
        error="Processing failed",
    )

    retrieved = await song_repo.get_by_id(song.id)
    assert retrieved.status == SongStatus.error
    assert retrieved.error == "Processing failed"


@pytest.mark.unit
async def test_update_metadata_bpm(song_repo: SongRepository):
    """✅ Mise à jour BPM uniquement."""
    song = create_test_song(bpm=120.0)
    await song_repo.create(song)

    await song_repo.update_metadata(song.id, bpm=140.0)

    retrieved = await song_repo.get_by_id(song.id)
    assert retrieved.bpm == 140.0


@pytest.mark.unit
async def test_update_metadata_multiple_fields(song_repo: SongRepository):
    """✅ Mise à jour de plusieurs métadonnées."""
    song = create_test_song(bpm=120.0, key="C", duration=180.0)
    await song_repo.create(song)

    await song_repo.update_metadata(
        song.id,
        bpm=130.0,
        key="D",
        duration=200.5,
    )

    retrieved = await song_repo.get_by_id(song.id)
    assert retrieved.bpm == 130.0
    assert retrieved.key == "D"
    assert retrieved.duration == 200.5


@pytest.mark.unit
async def test_update_metadata_sections(song_repo: SongRepository):
    """✅ Mise à jour des sections (JSON serialization)."""
    song = create_test_song(sections=[])
    await song_repo.create(song)

    new_sections = [
        SongSection(id="s1", label="New Intro", start=0.0, end=20.0),
        SongSection(id="s2", label="New Verse", start=20.0, end=60.0),
    ]
    await song_repo.update_metadata(song.id, sections=new_sections)

    retrieved = await song_repo.get_by_id(song.id)
    assert len(retrieved.sections) == 2
    assert retrieved.sections[0].label == "New Intro"
    assert retrieved.sections[1].label == "New Verse"


@pytest.mark.unit
async def test_update_mixer_state(song_repo: SongRepository):
    """✅ Mise à jour mixer_state."""
    song = create_test_song(mixer_state=None)
    await song_repo.create(song)

    new_mixer = {
        "vocals": {"volume": 0.5, "muted": True},
    }
    await song_repo.update_mixer_state(song.id, new_mixer)

    retrieved = await song_repo.get_by_id(song.id)
    assert retrieved.mixer_state == new_mixer


@pytest.mark.unit
async def test_update_mixer_state_to_null(song_repo: SongRepository):
    """✅ Réinitialisation mixer_state à None."""
    song = create_test_song(mixer_state={"test": "data"})
    await song_repo.create(song)

    await song_repo.update_mixer_state(song.id, None)

    retrieved = await song_repo.get_by_id(song.id)
    assert retrieved.mixer_state is None


@pytest.mark.unit
async def test_update_fade(song_repo: SongRepository):
    """✅ Mise à jour fade in/out."""
    song = create_test_song(fade_in=0.0, fade_out=0.0)
    await song_repo.create(song)

    await song_repo.update_fade(song.id, fade_in=2.5, fade_out=3.5)

    retrieved = await song_repo.get_by_id(song.id)
    assert retrieved.fade_in == 2.5
    assert retrieved.fade_out == 3.5


@pytest.mark.unit
async def test_update_cues(song_repo: SongRepository):
    """✅ Mise à jour des band cues."""
    song = create_test_song(cues=[])
    await song_repo.create(song)

    new_cues = [
        BandCue(
            timestamp=10.0,
            type=CueType.drum_break,
            message="Drum solo",
        ),
        BandCue(
            timestamp=50.0,
            type=CueType.dynamic_change,
            message="Build up",
        ),
    ]
    await song_repo.update_cues(song.id, new_cues)

    retrieved = await song_repo.get_by_id(song.id)
    assert len(retrieved.cues) == 2
    assert retrieved.cues[0].type == CueType.drum_break
    assert retrieved.cues[1].message == "Build up"


@pytest.mark.unit
async def test_beatgrid_absente_par_defaut(song_repo: SongRepository):
    """✅ Un chant sans grille en garde une absente, pas une grille vide.

    La distinction porte du sens jusque dans l'interface : « pas encore
    détectée » propose une détection, « détectée sans résultat » n'en propose
    pas.
    """
    song = create_test_song()
    await song_repo.create(song)

    assert (await song_repo.get_by_id(song.id)).beatgrid is None


@pytest.mark.unit
async def test_create_song_with_beatgrid(song_repo: SongRepository):
    """✅ Création avec grille rythmique (JSON serialization)."""
    song = create_test_song(
        beatgrid=BeatGrid(
            bpm=120.0,
            time_signature=4,
            beats=[0.0, 0.5, 1.0, 1.5],
            downbeats=[0.0],
        )
    )
    await song_repo.create(song)

    retrieved = await song_repo.get_by_id(song.id)
    assert retrieved.beatgrid is not None
    assert retrieved.beatgrid.bpm == 120.0
    assert retrieved.beatgrid.beats == [0.0, 0.5, 1.0, 1.5]
    assert retrieved.beatgrid.downbeats == [0.0]
    assert retrieved.beatgrid.source == "auto"


@pytest.mark.unit
async def test_update_beatgrid(song_repo: SongRepository):
    """✅ Mise à jour de la grille, correction manuelle comprise."""
    song = create_test_song()
    await song_repo.create(song)

    await song_repo.update_beatgrid(
        song.id,
        BeatGrid(bpm=76.5, time_signature=3, beats=[1.0, 1.8], downbeats=[1.0], source="manual"),
    )

    retrieved = await song_repo.get_by_id(song.id)
    assert retrieved.beatgrid is not None
    assert retrieved.beatgrid.bpm == 76.5
    assert retrieved.beatgrid.time_signature == 3
    assert retrieved.beatgrid.source == "manual"


@pytest.mark.unit
async def test_update_beatgrid_none_efface(song_repo: SongRepository):
    """✅ Poser `None` remet le chant dans l'état « aucune grille »."""
    song = create_test_song(beatgrid=BeatGrid(bpm=120.0, beats=[0.0], downbeats=[0.0]))
    await song_repo.create(song)

    await song_repo.update_beatgrid(song.id, None)

    assert (await song_repo.get_by_id(song.id)).beatgrid is None


@pytest.mark.unit
async def test_update_sections(song_repo: SongRepository):
    """✅ Mise à jour directe des sections."""
    song = create_test_song()
    await song_repo.create(song)

    new_sections = [
        SongSection(id="s1", label="Updated", start=0.0, end=100.0),
    ]
    await song_repo.update_sections(song.id, new_sections)

    retrieved = await song_repo.get_by_id(song.id)
    assert len(retrieved.sections) == 1
    assert retrieved.sections[0].label == "Updated"


# =============================================================================
# Tests DELETE
# =============================================================================


@pytest.mark.unit
async def test_delete_song_success(song_repo: SongRepository):
    """✅ Suppression d'un chant existant."""
    song = create_test_song()
    await song_repo.create(song)

    deleted = await song_repo.delete(song.id)
    assert deleted is True

    # Vérifie que le chant n'existe plus
    result = await song_repo.get_by_id_or_none(song.id)
    assert result is None


@pytest.mark.unit
async def test_delete_song_not_found(song_repo: SongRepository):
    """✅ Retourne False si chant inexistant."""
    deleted = await song_repo.delete("inexistant")
    assert deleted is False


@pytest.mark.unit
async def test_delete_song_cascade_jobs(song_repo: SongRepository, job_repo):
    """✅ Cascade delete : suppression du chant supprime les jobs associés."""
    from asaph.models import JobStatus, SeparationJob

    song = create_test_song()
    await song_repo.create(song)

    # Créer un job associé
    job = SeparationJob(song_id=song.id, status=JobStatus.queued)
    await job_repo.create(job)

    # Supprimer le chant
    await song_repo.delete(song.id)

    # Vérifier que le job est aussi supprimé
    job_result = await job_repo.get_by_id_or_none(job.id)
    assert job_result is None


# =============================================================================
# Tests Edge Cases
# =============================================================================


@pytest.mark.unit
async def test_create_song_with_special_characters(song_repo: SongRepository):
    """✅ Gère les caractères spéciaux dans title/artist."""
    song = create_test_song(
        title='Song "with" quotes & symbols',
        artist="L'artiste étranger",
    )
    await song_repo.create(song)

    retrieved = await song_repo.get_by_id(song.id)
    assert retrieved.title == 'Song "with" quotes & symbols'
    assert retrieved.artist == "L'artiste étranger"


@pytest.mark.unit
async def test_create_song_with_empty_strings(song_repo: SongRepository):
    """✅ Accepte title/artist vides."""
    song = create_test_song(title="", artist="")
    await song_repo.create(song)

    retrieved = await song_repo.get_by_id(song.id)
    assert retrieved.title == ""
    assert retrieved.artist == ""


@pytest.mark.unit
async def test_update_metadata_no_changes(song_repo: SongRepository):
    """✅ update_metadata sans paramètres ne fait rien."""
    song = create_test_song(bpm=120.0)
    await song_repo.create(song)

    # Appel sans paramètres
    await song_repo.update_metadata(song.id)

    retrieved = await song_repo.get_by_id(song.id)
    assert retrieved.bpm == 120.0  # Inchangé


# =============================================================================
# update_details() — renommage
# =============================================================================


@pytest.mark.unit
async def test_update_details_title_and_artist(song_repo: SongRepository):
    """✅ Renomme titre et artiste en une fois."""
    song = create_test_song(title="Chant récupéré abc123", artist="")
    await song_repo.create(song)

    await song_repo.update_details(song.id, title="Grand Dieu", artist="ICC")

    retrieved = await song_repo.get_by_id(song.id)
    assert retrieved.title == "Grand Dieu"
    assert retrieved.artist == "ICC"


@pytest.mark.unit
async def test_update_details_title_only_leaves_artist(song_repo: SongRepository):
    """✅ Ne toucher qu'au titre laisse l'artiste intact."""
    song = create_test_song(title="Ancien", artist="Artiste connu")
    await song_repo.create(song)

    await song_repo.update_details(song.id, title="Nouveau")

    retrieved = await song_repo.get_by_id(song.id)
    assert retrieved.title == "Nouveau"
    assert retrieved.artist == "Artiste connu"


@pytest.mark.unit
async def test_update_details_accepts_empty_artist(song_repo: SongRepository):
    """✅ Artiste vide est légitime (auteur inconnu), et se distingue de None."""
    song = create_test_song(artist="À effacer")
    await song_repo.create(song)

    await song_repo.update_details(song.id, artist="")

    retrieved = await song_repo.get_by_id(song.id)
    assert retrieved.artist == ""


@pytest.mark.unit
async def test_update_details_no_changes(song_repo: SongRepository):
    """✅ Appel sans paramètre ne modifie rien."""
    song = create_test_song(title="Intact", artist="Intact aussi")
    await song_repo.create(song)

    await song_repo.update_details(song.id)

    retrieved = await song_repo.get_by_id(song.id)
    assert retrieved.title == "Intact"
    assert retrieved.artist == "Intact aussi"


@pytest.mark.unit
async def test_update_details_preserves_other_fields(song_repo: SongRepository):
    """✅ Le renommage ne touche pas aux métadonnées audio."""
    song = create_test_song(bpm=117.5, key="C#m", duration=344.9)
    await song_repo.create(song)

    await song_repo.update_details(song.id, title="Renommé")

    retrieved = await song_repo.get_by_id(song.id)
    assert retrieved.bpm == 117.5
    assert retrieved.key == "C#m"
    assert retrieved.duration == 344.9
    assert len(retrieved.stems) == 4


# =============================================================================
# Paroles
# =============================================================================


@pytest.mark.unit
async def test_paroles_absentes_par_defaut(song_repo: SongRepository):
    """✅ Un chant sans paroles en a une liste vide, jamais `None`."""
    song = create_test_song()
    await song_repo.create(song)

    assert (await song_repo.get_by_id(song.id)).lyrics == []


@pytest.mark.unit
async def test_update_lyrics_conserve_lignes_accords_et_horodatages(
    song_repo: SongRepository,
):
    """✅ Aller-retour JSON complet, y compris les champs facultatifs d'une ligne."""
    song = create_test_song()
    await song_repo.create(song)

    await song_repo.update_lyrics(
        song.id,
        [
            LyricBlock(
                id="b1",
                label="Refrain",
                lines=[
                    LyricLine(text="Amazing grace", chords="C       G", at=12.5),
                    LyricLine(text="How sweet the sound"),
                ],
                section_ids=["s1", "s2"],
            )
        ],
    )

    retrieved = await song_repo.get_by_id(song.id)
    assert len(retrieved.lyrics) == 1
    bloc = retrieved.lyrics[0]
    assert bloc.label == "Refrain"
    assert bloc.section_ids == ["s1", "s2"]
    assert bloc.lines[0].chords == "C       G"
    assert bloc.lines[0].at == 12.5
    assert bloc.lines[1].chords is None


@pytest.mark.unit
async def test_les_paroles_survivent_a_une_redetection_de_sections(
    song_repo: SongRepository,
):
    """✅ Le texte reste quand les sections qu'il désignait disparaissent.

    C'est la raison d'être du modèle : `sections/redetect` régénère tous les
    identifiants. Un rattachement rangé côté section partirait avec elles ;
    ici il devient orphelin, et on répare un lien au lieu de resaisir un chant.
    """
    song = create_test_song()
    await song_repo.create(song)
    await song_repo.update_lyrics(
        song.id,
        [LyricBlock(label="Refrain", lines=[LyricLine(text="Une ligne")], section_ids=["s1"])],
    )

    await song_repo.update_sections(
        song.id, [SongSection(id="neuf", label="Refrain", start=0.0, end=30.0)]
    )

    retrieved = await song_repo.get_by_id(song.id)
    assert retrieved.lyrics[0].lines[0].text == "Une ligne"
    assert retrieved.lyrics[0].section_ids == ["s1"]  # orphelin, pas perdu
