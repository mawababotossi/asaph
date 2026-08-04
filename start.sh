#!/bin/bash

# Script de démarrage Asaph
# Lance le backend FastAPI et le frontend React en parallèle

set -e

# Couleurs pour les logs
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
MAGENTA='\033[0;35m'
NC='\033[0m' # No Color

# Variables
PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_PORT=8000
FRONTEND_PORT=5173

# PIDs des processus
BACKEND_PID=""
FRONTEND_PID=""

# Fonction de nettoyage
cleanup() {
    echo -e "\n${YELLOW}🛑 Arrêt des serveurs...${NC}"

    if [ ! -z "$BACKEND_PID" ]; then
        echo -e "${BLUE}   Arrêt du backend (PID: $BACKEND_PID)${NC}"
        kill $BACKEND_PID 2>/dev/null || true
    fi

    if [ ! -z "$FRONTEND_PID" ]; then
        echo -e "${MAGENTA}   Arrêt du frontend (PID: $FRONTEND_PID)${NC}"
        kill $FRONTEND_PID 2>/dev/null || true
    fi

    echo -e "${GREEN}✅ Serveurs arrêtés${NC}"
    exit 0
}

# Intercepter Ctrl+C
trap cleanup SIGINT SIGTERM

echo -e "${GREEN}╔════════════════════════════════════════╗${NC}"
echo -e "${GREEN}║        🎵  ASAPH - Démarrage  🎵       ║${NC}"
echo -e "${GREEN}╚════════════════════════════════════════╝${NC}\n"

# Vérifier que nous sommes dans le bon répertoire
if [ ! -f "$PROJECT_ROOT/pyproject.toml" ]; then
    echo -e "${RED}❌ Erreur: pyproject.toml introuvable${NC}"
    echo -e "${YELLOW}   Assurez-vous d'exécuter ce script depuis la racine du projet${NC}"
    exit 1
fi

# Résoudre l'interpréteur Python : venv déjà activé, sinon .venv du projet.
# On n'utilise jamais le python nu du système : il n'a pas les dépendances.
if [ -n "$VIRTUAL_ENV" ] && [ -x "$VIRTUAL_ENV/bin/python" ]; then
    PYTHON="$VIRTUAL_ENV/bin/python"
elif [ -x "$PROJECT_ROOT/.venv/bin/python" ]; then
    PYTHON="$PROJECT_ROOT/.venv/bin/python"
else
    echo -e "${RED}❌ Erreur: aucun environnement virtuel trouvé${NC}"
    echo -e "${YELLOW}   Attendu: $PROJECT_ROOT/.venv/bin/python${NC}"
    echo -e "${YELLOW}   Créez-le avec:${NC}"
    echo -e "     uv venv --python 3.12"
    echo -e "     uv pip install -e \".[dev]\""
    exit 1
fi

if ! "$PYTHON" -c "import asaph" 2>/dev/null; then
    echo -e "${RED}❌ Erreur: le paquet 'asaph' n'est pas installé dans $PYTHON${NC}"
    echo -e "${YELLOW}   Installez-le avec: uv pip install -e \".[dev]\"${NC}"
    exit 1
fi

# Figer l'emplacement des données. Sans ça, il dépend de XDG_DATA_HOME — que
# certains environnements confinés (snap VS Code, Flatpak) réécrivent vers leur
# bac à sable : la bibliothèque changerait d'emplacement selon la façon de lancer
# l'app. On se base sur $HOME, qui reste correct dans ces environnements.
export ASAPH_DATA_DIR="${ASAPH_DATA_DIR:-$HOME/.local/share/asaph}"

# `python -m asaph` ouvre le navigateur tout seul depuis le Lot 1, ce qui est le
# comportement voulu pour l'exécutable. Ici, c'est Vite (port 5173) qui sert
# l'interface : ouvrir le port du backend enverrait sur le front compilé, qui
# n'est pas celui qu'on est en train de modifier.
export ASAPH_OPEN_BROWSER=0

echo -e "${BLUE}🐍 Python: $PYTHON ($("$PYTHON" --version 2>&1))${NC}"
echo -e "${BLUE}💾 Données: $ASAPH_DATA_DIR${NC}\n"

# Démarrer le backend
echo -e "${BLUE}🚀 Démarrage du backend FastAPI...${NC}"
cd "$PROJECT_ROOT"
"$PYTHON" -m asaph > /tmp/asaph-backend.log 2>&1 &
BACKEND_PID=$!
echo -e "${BLUE}   Backend démarré (PID: $BACKEND_PID)${NC}"
echo -e "${BLUE}   URL: http://localhost:$BACKEND_PORT${NC}"
echo -e "${BLUE}   Logs: /tmp/asaph-backend.log${NC}\n"

# Attendre que le backend soit prêt
echo -e "${YELLOW}⏳ Attente du backend...${NC}"
sleep 3

# Vérifier que le backend tourne
if ! kill -0 $BACKEND_PID 2>/dev/null; then
    echo -e "${RED}❌ Le backend n'a pas démarré correctement${NC}"
    echo -e "${YELLOW}   Consultez les logs: tail -f /tmp/asaph-backend.log${NC}"
    exit 1
fi
echo -e "${GREEN}✅ Backend prêt${NC}\n"

# Démarrer le frontend
echo -e "${MAGENTA}🚀 Démarrage du frontend Vite...${NC}"
cd "$PROJECT_ROOT/asaph/web"

# Vérifier que node_modules existe
if [ ! -d "node_modules" ]; then
    echo -e "${YELLOW}📦 Installation des dépendances frontend...${NC}"
    npm install
fi

npm run dev > /tmp/asaph-frontend.log 2>&1 &
FRONTEND_PID=$!
echo -e "${MAGENTA}   Frontend démarré (PID: $FRONTEND_PID)${NC}"
echo -e "${MAGENTA}   URL: http://localhost:$FRONTEND_PORT${NC}"
echo -e "${MAGENTA}   Logs: /tmp/asaph-frontend.log${NC}\n"

# Attendre que le frontend soit prêt
echo -e "${YELLOW}⏳ Attente du frontend...${NC}"
sleep 2

# Vérifier que le frontend tourne
if ! kill -0 $FRONTEND_PID 2>/dev/null; then
    echo -e "${RED}❌ Le frontend n'a pas démarré correctement${NC}"
    echo -e "${YELLOW}   Consultez les logs: tail -f /tmp/asaph-frontend.log${NC}"
    cleanup
    exit 1
fi
echo -e "${GREEN}✅ Frontend prêt${NC}\n"

# Afficher le résumé
echo -e "${GREEN}╔════════════════════════════════════════╗${NC}"
echo -e "${GREEN}║           ✅ ASAPH DÉMARRÉ            ║${NC}"
echo -e "${GREEN}╚════════════════════════════════════════╝${NC}\n"
echo -e "${BLUE}🎵 Backend:  ${NC}http://localhost:$BACKEND_PORT"
echo -e "${MAGENTA}🌐 Frontend: ${NC}http://localhost:$FRONTEND_PORT"
echo -e "\n${YELLOW}📋 Logs en temps réel:${NC}"
echo -e "   ${BLUE}Backend:${NC}  tail -f /tmp/asaph-backend.log"
echo -e "   ${MAGENTA}Frontend:${NC} tail -f /tmp/asaph-frontend.log"
echo -e "\n${YELLOW}💡 Appuyez sur Ctrl+C pour arrêter les serveurs${NC}\n"

# Afficher les logs en temps réel (combinés)
tail -f /tmp/asaph-backend.log /tmp/asaph-frontend.log 2>/dev/null &
TAIL_PID=$!

# Attendre indéfiniment
wait
