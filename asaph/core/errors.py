"""Hiérarchie d'exceptions métier d'Asaph.

Les routes n'ont plus besoin de lever des HTTPException directement.
Les exception handlers FastAPI (enregistrés dans server.py) convertissent
ces exceptions en réponses HTTP appropriées.
"""

from __future__ import annotations


class AsaphError(Exception):
    """Base pour toutes les erreurs métier Asaph."""

    def __init__(self, message: str = "", *, detail: str | None = None) -> None:
        super().__init__(message)
        self.detail = detail or message


# --- Ressource introuvable ---------------------------------------------------

class NotFoundError(AsaphError):
    """Ressource introuvable (→ HTTP 404)."""


class SongNotFoundError(NotFoundError):
    """Chant introuvable."""

    def __init__(self, song_id: str) -> None:
        super().__init__(f"Chant introuvable : {song_id}")
        self.song_id = song_id


class StemNotFoundError(NotFoundError):
    """Stem introuvable."""

    def __init__(self, song_id: str, stem_name: str) -> None:
        super().__init__(
            f"Stem '{stem_name}' introuvable pour le chant '{song_id}'"
        )
        self.song_id = song_id
        self.stem_name = stem_name


class JobNotFoundError(NotFoundError):
    """Job de séparation introuvable."""

    def __init__(self, job_id: str) -> None:
        super().__init__(f"Job introuvable : {job_id}")
        self.job_id = job_id


class PreviewNotFoundError(NotFoundError):
    """Preview introuvable."""

    def __init__(self, preview_id: str) -> None:
        super().__init__(f"Preview introuvable : {preview_id}")
        self.preview_id = preview_id


# --- Erreurs de traitement ---------------------------------------------------

class ProcessingError(AsaphError):
    """Erreur lors du traitement d'un fichier (→ HTTP 500)."""


class SeparationError(ProcessingError):
    """Erreur lors de la séparation des stems."""


class TranscodeError(ProcessingError):
    """Erreur lors du transcodage audio."""


class SeparationCancelled(AsaphError):
    """La séparation a été interrompue à la demande.

    N'hérite pas de `ProcessingError` : rien n'a échoué. Un job annulé ne doit
    ni compter comme une erreur, ni être repris, ni s'afficher en rouge — c'est
    une décision de l'utilisateur, pas un incident.
    """

    def __init__(self, detail: str = "Séparation annulée") -> None:
        super().__init__(detail)


# --- Composant absent ---------------------------------------------------------

class UnavailableError(AsaphError):
    """Fonction indisponible faute d'un composant optionnel (→ HTTP 503).

    Distincte d'une erreur de traitement : rien n'a échoué, il manque quelque
    chose à installer. Le client doit pouvoir proposer l'installation plutôt
    que d'afficher « erreur interne ».
    """


class SeparationEngineMissingError(UnavailableError):
    """Le moteur de séparation n'est installé ni ici ni à côté."""

    def __init__(self) -> None:
        super().__init__(
            "Le moteur de séparation n'est pas installé. Il est nécessaire pour "
            "importer un nouveau chant ; la lecture des chants existants "
            "fonctionne sans lui."
        )


# --- Erreurs de validation ----------------------------------------------------

class ValidationError(AsaphError):
    """Erreur de validation des données d'entrée (→ HTTP 400)."""


class InvalidFileError(ValidationError):
    """Fichier invalide ou non supporté."""
