"""Tests du service de transcodage — cycle de vie de `original.wav`.

`original.wav` pèse ~130 Mo par chant et ne sert qu'à l'analyse. Le contrat de
`original_audio` : le reconstruire s'il manque, le supprimer si et seulement si
c'est nous qui l'avons créé.
"""

from __future__ import annotations

from pathlib import Path

import pytest

from asaph.core.errors import StemNotFoundError, TranscodeError
from asaph.services.transcode import ORIGINAL_WAV, original_audio

pytestmark = pytest.mark.unit

STEMS = ["vocals", "drums", "bass"]


@pytest.fixture
def song_dir(temp_dir: Path) -> Path:
    directory = temp_dir / "abc123"
    directory.mkdir()
    for name in STEMS:
        (directory / f"{name}.ogg").write_bytes(b"audio")
    return directory


@pytest.fixture
def fake_mixdown(monkeypatch):
    """Évite ffmpeg : compte les appels et écrit un fichier factice."""
    calls: list[Path] = []

    def _mixdown(directory: Path, stem_names: list[str], output_wav: Path) -> Path:
        calls.append(output_wav)
        output_wav.write_bytes(b"wav reconstruit")
        return output_wav

    monkeypatch.setattr("asaph.services.transcode.mixdown_stems", _mixdown)
    return calls


class TestOriginalAudio:
    def test_rebuilds_when_missing(self, song_dir: Path, fake_mixdown) -> None:
        with original_audio(song_dir, STEMS) as original:
            assert original == song_dir / ORIGINAL_WAV
            assert original.read_bytes() == b"wav reconstruit"

        assert len(fake_mixdown) == 1

    def test_deletes_what_it_rebuilt(self, song_dir: Path, fake_mixdown) -> None:
        with original_audio(song_dir, STEMS) as original:
            assert original.exists()

        assert not original.exists()

    def test_preserves_a_pre_existing_file(self, song_dir: Path, fake_mixdown) -> None:
        existing = song_dir / ORIGINAL_WAV
        existing.write_bytes(b"deja la")

        with original_audio(song_dir, STEMS) as original:
            assert original.read_bytes() == b"deja la"

        assert existing.read_bytes() == b"deja la"
        assert fake_mixdown == []

    def test_cleans_up_even_on_exception(self, song_dir: Path, fake_mixdown) -> None:
        with pytest.raises(RuntimeError), original_audio(song_dir, STEMS):
            raise RuntimeError("analyse plantée")

        assert not (song_dir / ORIGINAL_WAV).exists()

    def test_does_not_delete_pre_existing_on_exception(
        self, song_dir: Path, fake_mixdown
    ) -> None:
        existing = song_dir / ORIGINAL_WAV
        existing.write_bytes(b"deja la")

        with pytest.raises(RuntimeError), original_audio(song_dir, STEMS):
            raise RuntimeError("analyse plantée")

        assert existing.exists()

    def test_raises_without_any_stem(self, temp_dir: Path) -> None:
        empty = temp_dir / "vide"
        empty.mkdir()

        with pytest.raises(StemNotFoundError), original_audio(empty, STEMS):
            pass

    def test_leaves_nothing_behind_when_mixdown_fails(
        self, song_dir: Path, monkeypatch
    ) -> None:
        def _boom(directory: Path, stem_names: list[str], output_wav: Path) -> Path:
            raise TranscodeError("ffmpeg a échoué")

        monkeypatch.setattr("asaph.services.transcode.mixdown_stems", _boom)

        with pytest.raises(TranscodeError), original_audio(song_dir, STEMS):
            pass

        assert not (song_dir / ORIGINAL_WAV).exists()
