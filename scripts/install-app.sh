#!/bin/zsh
# Met à jour Myflix sur ce Mac à partir du code de ce dossier :
#   1. construit l'app pour ce Mac (puce Apple ou Intel)
#   2. ferme Myflix s'il est ouvert (ta progression est enregistrée)
#   3. remplace /Applications/Myflix.app par la nouvelle version
#   4. relance Myflix
# Ta bibliothèque, ta progression et tes réglages restent dans
# ~/Library/Application Support/Myflix : ils ne sont pas touchés.
#
# Usage : npm run install-app      (ou ./scripts/install-app.sh)
set -euo pipefail
cd "$(dirname "$0")/.."

APP_NAME="Myflix.app"
TARGET="/Applications/$APP_NAME"
case "$(uname -m)" in
  arm64) ARCH=arm64; OUT_SUB=mac-arm64 ;;
  *) ARCH=x64; OUT_SUB=mac ;;
esac
BUILD_DIR="$PWD/.install-build"

echo "▶ Construction de Myflix ($ARCH)…"
[ -d node_modules ] || npm install
npx electron-vite build
node scripts/bundle-mpv.mjs "$ARCH" # mpv inclus dans l'app (si Homebrew en a un pour ce Mac)
rm -rf "$BUILD_DIR"
npx electron-builder --mac --"$ARCH" --dir --config.directories.output="$BUILD_DIR" >/dev/null
NEW_APP="$BUILD_DIR/$OUT_SUB/$APP_NAME"
[ -d "$NEW_APP" ] || { echo "✖ La construction a échoué : $NEW_APP introuvable."; exit 1; }

# Ferme toutes les copies de Myflix en cours (dans Applications ou ailleurs).
if pgrep -f "/$APP_NAME/Contents/MacOS/Myflix" >/dev/null; then
  echo "▶ Fermeture de Myflix…"
  pkill -TERM -f "/$APP_NAME/Contents/MacOS/Myflix" || true
  for _ in {1..40}; do
    pgrep -f "/$APP_NAME/Contents/MacOS/Myflix" >/dev/null || break
    sleep 0.25
  done
  pkill -KILL -f "/$APP_NAME/Contents/MacOS/Myflix" 2>/dev/null || true
fi

echo "▶ Installation dans Applications…"
rm -rf "$TARGET"
ditto "$NEW_APP" "$TARGET"
rm -rf "$BUILD_DIR"

echo "▶ Relance de Myflix…"
open "$TARGET"
echo
echo "✅ Myflix est à jour ($(git rev-parse --short HEAD 2>/dev/null || echo 'version locale'))."
