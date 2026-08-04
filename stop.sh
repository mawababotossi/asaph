#!/bin/bash

# Script pour arrêter les serveurs Asaph

# Couleurs pour les logs
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
MAGENTA='\033[0;35m'
NC='\033[0m' # No Color

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Ne retenir que les PID appartenant à CE projet, pour ne pas tuer les serveurs
# d'un autre dossier (un Vite de projet voisin, par exemple).
# On se fie au répertoire de travail du processus ; à défaut (pas de /proc,
# ex. macOS), on retombe sur la présence du chemin projet dans la ligne de commande.
pids_in_project() {
    local pattern="$1" pid cwd cmdline result=""
    for pid in $(pgrep -f "$pattern" 2>/dev/null); do
        if cwd=$(readlink -e "/proc/$pid/cwd" 2>/dev/null); then
            case "$cwd" in
                "$PROJECT_ROOT"|"$PROJECT_ROOT"/*) result="$result $pid" ;;
            esac
        else
            cmdline=$(ps -o command= -p "$pid" 2>/dev/null || true)
            case "$cmdline" in
                *"$PROJECT_ROOT"*) result="$result $pid" ;;
            esac
        fi
    done
    echo "${result# }"
}

echo -e "${YELLOW}🛑 Arrêt des serveurs Asaph...${NC}"
echo -e "${BLUE}   Projet: $PROJECT_ROOT${NC}\n"

# Arrêter les processus Python (backend)
PYTHON_PIDS=$(pids_in_project "python.*asaph")
if [ ! -z "$PYTHON_PIDS" ]; then
    echo -e "${BLUE}🔴 Arrêt du backend FastAPI...${NC}"
    kill $PYTHON_PIDS 2>/dev/null
    echo -e "${BLUE}   Backend arrêté (PIDs: $PYTHON_PIDS)${NC}"
else
    echo -e "${YELLOW}   Aucun backend en cours d'exécution${NC}"
fi

# Arrêter les processus Vite (frontend)
VITE_PIDS=$(pids_in_project "vite")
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
