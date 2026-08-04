"""Asaph — Lecteur de stems intelligent pour le worship."""

# Source unique de la version : `pyproject.toml` la lit d'ici via
# `[tool.setuptools.dynamic]`, l'application FastAPI et /api/health l'exposent.
# Ce module ne doit jamais importer autre chose : il est lu au tout début du
# démarrage, y compris depuis l'exécutable.
__version__ = "0.3.0"
