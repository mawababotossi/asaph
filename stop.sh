#!/bin/bash

# Script pour arrêter les serveurs Asaph

# Couleurs pour les logs
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
MAGENTA='\033[0;35m'
NC='\033[0m' # No Color

echo -e "${YELLOW}🛑 Arrêt des serveurs Asaph...${NC}\n"

# Arrêter les processus Python (backend)
PYTHON_PIDS=$(pgrep -f "python.*asaph" || true)
if [ ! -z "$PYTHON_PIDS" ]; then
    echo -e "${BLUE}🔴 Arrêt du backend FastAPI...${NC}"
    kill $PYTHON_PIDS 2>/dev/null
    echo -e "${BLUE}   Backend arrêté (PIDs: $PYTHON_PIDS)${NC}"
else
    echo -e "${YELLOW}   Aucun backend en cours d'exécution${NC}"
fi

# Arrêter les processus Vite (frontend)
VITE_PIDS=$(pgrep -f "vite" || true)
if [ ! -z "$VITE_PIDS" ]; then
    echo -e "${MAGENTA}🔴 Arrêt du frontend Vite...${NC}"
    kill $VITE_PIDS 2>/dev/null
    echo -e "${MAGENTA}   Frontend arrêté (PIDs: $VITE_PIDS)${NC}"
else
    echo -e "${YELLOW}   Aucun frontend en cours d'exécution${NC}"
fi

# Nettoyer les fichiers de logs
echo -e "\n${BLUE}🧹 Nettoyage des logs...${NC}"
rm -f /tmp/asaph-backend.log /tmp/asaph-frontend.log
rm -f /tmp/asaph-backend-dev.log /tmp/asaph-frontend-dev.log
echo -e "${BLUE}   Logs supprimés${NC}"

echo -e "\n${GREEN}✅ Tous les serveurs ont été arrêtés${NC}"
