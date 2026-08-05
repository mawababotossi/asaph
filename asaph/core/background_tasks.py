"""Utilitaires pour gérer les tâches background de manière sûre."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable

log = logging.getLogger(__name__)


def create_safe_task(
    coro: Awaitable,
    *,
    name: str | None = None,
    on_error: Callable[[Exception], None] | None = None,
) -> asyncio.Task:
    """Crée une tâche background avec gestion d'erreurs automatique.

    Args:
        coro: Coroutine à exécuter en background
        name: Nom de la tâche (pour le logging)
        on_error: Callback optionnel appelé en cas d'erreur

    Returns:
        La tâche créée

    Usage::

        task = create_safe_task(
            process_song(song_id, job_id, tmp_path, model),
            name=f"process_song_{song_id}"
        )
    """
    task = asyncio.create_task(coro, name=name)
    task.add_done_callback(lambda t: _handle_task_result(t, name, on_error))
    return task


def _handle_task_result(
    task: asyncio.Task,
    task_name: str | None,
    on_error: Callable[[Exception], None] | None,
) -> None:
    """Gère le résultat d'une tâche background."""
    try:
        # Récupérer le résultat pour déclencher l'exception si elle existe
        task.result()
    except asyncio.CancelledError:
        # Tâche annulée, c'est normal
        log.info("Tâche annulée : %s", task_name or task.get_name())
    except Exception as exc:
        # Erreur non gérée dans la tâche
        log.exception("Erreur dans la tâche background : %s", task_name or task.get_name())
        if on_error:
            try:
                on_error(exc)
            except Exception:
                log.exception("Erreur dans le callback on_error")
