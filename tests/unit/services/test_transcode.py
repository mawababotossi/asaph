"""Tests du service de transcodage.

Deux contrats distincts :

- `original_audio` — `original.wav` pèse ~130 Mo par chant et ne sert qu'à
  l'analyse : le reconstruire s'il manque, le supprimer si et seulement si
  c'est nous qui l'avons créé ;
- `ensure_encoded` / `purge_wavs` — servir le codec demandé quelle que soit la
  source restante, et ne jamais supprimer la dernière copie d'une piste.

Les tests d'encodage appellent le vrai ffmpeg, comme le parcours de bout en
bout : un encodeur simulé ne dirait rien de ce qui compte ici (le fichier
produit est-il lisible, et par quel décodeur).
"""

from __future__ import annotations

import math
import struct
import wave
from pathlib import Path

import pytest

from asaph.core.errors import StemNotFoundError, TranscodeError
from asaph.services.transcode import (
    ORIGINAL_WAV,
    ensure_encoded,
    original_audio,
    purge_wavs,
    stem_source,
)

pytestmark = pytest.mark.unit

STEMS = ["vocals", "drums", "bass"]


def _write_sine(path: Path, seconds: float = 1.0, rate: int = 44100) -> None:
    """Un vrai WAV stéréo : ffmpeg doit avoir quelque chose à encoder."""
    frames = int(seconds * rate)
    with wave.open(str(path), "wb") as handle:
        handle.setnchannels(2)
        handle.setsampwidth(2)
        handle.setframerate(rate)
        handle.writeframes(
            b"".join(
                struct.pack("<hh", value, value)
                for value in (
                    int(12000 * math.sin(2 * math.pi * 440 * i / rate)) for i in range(frames)
                )
            )
        )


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


# ---------------------------------------------------------------------------
# Encodage de diffusion
# ---------------------------------------------------------------------------


@pytest.fixture
def wav_dir(temp_dir: Path) -> Path:
    """Un chant dont une seule piste existe, en WAV."""
    directory = temp_dir / "sonore"
    directory.mkdir()
    _write_sine(directory / "vocals.wav")
    return directory


class TestEnsureEncoded:
    @pytest.mark.parametrize("codec", ["opus", "ogg"])
    def test_encodes_from_wav(self, wav_dir: Path, codec: str) -> None:
        produced = ensure_encoded(wav_dir, "vocals", codec)

        assert produced == wav_dir / f"vocals.{codec}"
        assert produced.stat().st_size > 500

    def test_opus_weighs_less_than_the_wav(self, wav_dir: Path) -> None:
        source = (wav_dir / "vocals.wav").stat().st_size
        assert ensure_encoded(wav_dir, "vocals", "opus").stat().st_size < source / 4

    def test_reuses_an_existing_encoding(self, wav_dir: Path) -> None:
        first = ensure_encoded(wav_dir, "vocals", "opus")
        stamp = first.stat().st_mtime_ns

        assert ensure_encoded(wav_dir, "vocals", "opus").stat().st_mtime_ns == stamp

    def test_leaves_no_temporary_behind(self, wav_dir: Path) -> None:
        ensure_encoded(wav_dir, "vocals", "opus")

        assert list(wav_dir.glob("*.tmp")) == []

    def test_falls_back_on_a_compressed_source(self, wav_dir: Path) -> None:
        """Une bibliothèque importée avant l'Opus n'a plus que ses OGG."""
        ensure_encoded(wav_dir, "vocals", "ogg")
        (wav_dir / "vocals.wav").unlink()

        produced = ensure_encoded(wav_dir, "vocals", "opus")

        assert produced.exists()
        assert produced.stat().st_size > 500

    def test_rejects_an_unknown_codec(self, wav_dir: Path) -> None:
        with pytest.raises(ValueError, match="codec inconnu"):
            ensure_encoded(wav_dir, "vocals", "mp3")

    def test_raises_without_any_source(self, wav_dir: Path) -> None:
        with pytest.raises(StemNotFoundError):
            ensure_encoded(wav_dir, "batterie-fantome", "opus")

    def test_reports_a_failed_encoding(self, wav_dir: Path) -> None:
        (wav_dir / "casse.wav").write_bytes(b"ceci n'est pas un WAV")

        with pytest.raises(TranscodeError):
            ensure_encoded(wav_dir, "casse", "opus")
        assert not (wav_dir / "casse.opus").exists()
        assert list(wav_dir.glob("*.tmp")) == []


class TestStemSource:
    def test_prefers_the_lossless_source(self, wav_dir: Path) -> None:
        (wav_dir / "vocals.opus").write_bytes(b"compresse")

        assert stem_source(wav_dir, "vocals") == wav_dir / "vocals.wav"

    def test_returns_none_when_nothing_is_left(self, wav_dir: Path) -> None:
        assert stem_source(wav_dir, "absent") is None


class TestPurgeWavs:
    def test_removes_wavs_that_have_an_encoding(self, wav_dir: Path) -> None:
        poids = (wav_dir / "vocals.wav").stat().st_size
        ensure_encoded(wav_dir, "vocals", "opus")

        assert purge_wavs(wav_dir, ["vocals"]) == poids
        assert not (wav_dir / "vocals.wav").exists()
        assert (wav_dir / "vocals.opus").exists()

    def test_keeps_the_only_copy_of_a_track(self, wav_dir: Path) -> None:
        assert purge_wavs(wav_dir, ["vocals"]) == 0
        assert (wav_dir / "vocals.wav").exists()

    def test_ignores_stems_already_purged(self, wav_dir: Path) -> None:
        assert purge_wavs(wav_dir, ["absent"]) == 0
