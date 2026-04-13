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

# Démarrer le backend
echo -e "${BLUE}🚀 Démarrage du backend FastAPI...${NC}"
cd "$PROJECT_ROOT"
python -m asaph > /tmp/asaph-backend.log 2>&1 &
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
