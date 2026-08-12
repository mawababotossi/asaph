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


class TranscriptionNotFoundError(NotFoundError):
    """Transcription absente pour ce chant.

    Cas parfaitement normal : chant importé avant la transcription, analyse en
    échec, ou stem absent. Le client doit y répondre en jouant le stem audio,
    pas en affichant une erreur.
    """

    def __init__(self, song_id: str, kind: str) -> None:
        super().__init__(
            f"Aucune transcription '{kind}' pour le chant '{song_id}'"
        )
        self.song_id = song_id
        self.kind = kind


class PreviewNotFoundError(NotFoundError):
    """Preview introuvable."""

    def __init__(self, preview_id: str) -> None:
        super().__init__(f"Preview introuvable : {preview_id}")
        self.preview_id = preview_id


class KitNotFoundError(NotFoundError):
    """Kit installé localement introuvable, ou échantillon qu'il ne déclare pas.

    Un manifeste illisible mène ici aussi : de l'extérieur, un kit qu'on ne sait
    pas lire et un kit absent sont la même chose, et le client y répond de la
    même façon — il joue un kit embarqué.
    """

    def __init__(self, kit_id: str, filename: str | None = None) -> None:
        quoi = f"« {filename} » du kit" if filename else "Kit"
        super().__init__(f"{quoi} local introuvable : {kit_id}")
        self.kit_id = kit_id
        self.filename = filename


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
