#!/usr/bin/env bash
#
# Importe un dossier de fichiers de pad dans un pack Asaph, en une fois.
#
# La grille des douze notes de l'interface demande un envoi par tonalité, soit
# onze allers-retours à la souris pour un pack complet. Ce script fait la même
# chose en une commande : il crée le pack et déduit la tonalité du nom de
# chaque fichier.
#
#   ./scripts/importer-pads.sh ~/Downloads/asaph-pads "Arisen Worship"
#
# Les noms reconnus sont ceux que produisent les sources courantes :
#   musical-c-pad-311499.mp3   →  C
#   musical-db-pad-311489.mp3  →  C#   (les bémols sont normalisés en dièses)
#   pad-C.mp3 / C.mp3 / 05-E-pad.mp3
#
# Un fichier dont la tonalité n'est pas lisible est signalé et sauté : mieux
# vaut le ranger à la main que le classer au hasard, un pad dans la mauvaise
# tonalité s'entend immédiatement.

set -euo pipefail

DOSSIER="${1:-}"
NOM_PACK="${2:-Pads importés}"
API="${ASAPH_API:-http://127.0.0.1:8000}"

if [[ -z "$DOSSIER" || ! -d "$DOSSIER" ]]; then
  echo "usage: $0 <dossier> [nom du pack]" >&2
  exit 64
fi

if ! curl -sf -o /dev/null "$API/api/settings/pad-packs"; then
  echo "Asaph ne répond pas sur $API — démarre-le avec ./start.sh" >&2
  exit 69
fi

# Bémols normalisés en dièses : c'est ce que stocke `pad_files.note`.
note_depuis_nom() {
  local base
  base=$(basename "${1,,}")

  # La tonalité est cherchée comme mot isolé pour qu'un « b » de « bpm » ou le
  # « d » de « pad » ne soit jamais pris pour une note.
  local motif='(^|[^a-z0-9])(a|b|c|d|e|f|g)(#|b|s|sharp|flat)?([^a-z0-9]|$)'
  [[ $base =~ $motif ]] || return 1

  local lettre="${BASH_REMATCH[2]}" alteration="${BASH_REMATCH[3]}"
  local note="${lettre^^}"

  case "$alteration" in
    '#' | s | sharp) note="${note}#" ;;
    b | flat)
      case "$note" in
        C) note='B' ;; D) note='C#' ;; E) note='D#' ;;
        F) note='E' ;; G) note='F#' ;; A) note='G#' ;; B) note='A#' ;;
      esac
      ;;
  esac
  printf '%s' "$note"
}

# Sans type déclaré, `curl` annonce application/octet-stream et l'API refuse —
# à raison. Le navigateur, lui, le déduit ; en ligne de commande il faut le dire.
type_mime() {
  case "${1,,}" in
    *.mp3) printf 'audio/mpeg' ;;
    *.wav) printf 'audio/wav' ;;
    *.m4a) printf 'audio/mp4' ;;
    *.ogg) printf 'audio/ogg' ;;
    *.flac) printf 'audio/flac' ;;
    *) printf 'application/octet-stream' ;;
  esac
}

mapfile -t FICHIERS < <(find "$DOSSIER" -maxdepth 1 -type f \
  \( -iname '*.mp3' -o -iname '*.wav' -o -iname '*.m4a' -o -iname '*.ogg' \) | sort)

if [[ ${#FICHIERS[@]} -eq 0 ]]; then
  echo "Aucun fichier audio dans $DOSSIER" >&2
  exit 66
fi

# Un pack du même nom est réutilisé plutôt que dupliqué : les sources publiques
# sont souvent incomplètes, et on relance le script après avoir récupéré les
# tonalités manquantes.
PACK_ID=$(curl -sf "$API/api/settings/pad-packs" | python3 -c '
import json, sys
nom = sys.argv[1]
for p in json.load(sys.stdin):
    if p["name"] == nom:
        print(p["id"]); break
' "$NOM_PACK")

if [[ -n "$PACK_ID" ]]; then
  echo "Pack « $NOM_PACK » retrouvé ($PACK_ID) — complété, pas recréé"
else
  PACK_ID=$(curl -sf -X POST "$API/api/settings/pad-packs" \
    -H 'Content-Type: application/json' \
    -d "$(python3 -c 'import json,sys; print(json.dumps({"name": sys.argv[1]}))' "$NOM_PACK")" \
    | python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])')
  echo "Pack « $NOM_PACK » créé ($PACK_ID)"
fi

# Notes déjà pourvues dans ce pack : on ne réenvoie pas 21 Mo pour rien.
DEJA=$(curl -sf "$API/api/settings/pad-packs/$PACK_ID/files" \
  | python3 -c 'import json,sys; print(" ".join(f["note"] or "" for f in json.load(sys.stdin)))')

envoyes=0
sautes=0
vues=()

for fichier in "${FICHIERS[@]}"; do
  if ! note=$(note_depuis_nom "$fichier"); then
    echo "  ? $(basename "$fichier") — tonalité illisible, à ranger à la main"
    ((sautes++)) || true
    continue
  fi

  # Le navigateur nomme « fichier (1).mp3 » un second téléchargement du même
  # pad : une note ne doit être pourvue qu'une fois.
  if [[ " ${vues[*]-} " == *" $note "* || " $DEJA " == *" $note "* ]]; then
    echo "  = $note déjà pourvu, $(basename "$fichier") ignoré"
    ((sautes++)) || true
    continue
  fi

  reponse=$(curl -s -X POST "$API/api/settings/pad-files" \
    -F "file=@$fichier;type=$(type_mime "$fichier")" \
    -F "pack_id=$PACK_ID" -F "note=$note" -w '\n%{http_code}')

  if [[ "$(tail -n1 <<<"$reponse")" == 2* ]]; then
    printf '  ✓ %-3s %s\n' "$note" "$(basename "$fichier")"
    vues+=("$note")
    ((envoyes++)) || true
  else
    # Le motif du refus vaut mieux qu'une supposition : type, taille, ou autre.
    motif=$(head -n-1 <<<"$reponse" | python3 -c \
      'import json,sys; print(json.load(sys.stdin).get("detail","?")[:120])' 2>/dev/null || echo '?')
    echo "  ✗ $(basename "$fichier") — $motif"
    ((sautes++)) || true
  fi
done

echo
echo "$envoyes fichier(s) importé(s)${sautes:+, $sautes ignoré(s)}."

# Les tonalités absentes sont jouables par transposition ; le dire évite de
# croire à un pack cassé.
MANQUE=$(curl -sf "$API/api/settings/pad-packs/$PACK_ID/files" | python3 -c '
import json, sys
NOTES = ["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"]
presentes = {f["note"] for f in json.load(sys.stdin)}
print(" ".join(n for n in NOTES if n not in presentes))
')
if [[ -n "$MANQUE" ]]; then
  echo "Tonalités absentes : $MANQUE — reconstruites par transposition depuis la plus proche."
fi

echo "Active le pack dans Réglages → Audio & pad → Source du pad."
