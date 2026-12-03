#!/bin/sh
# Renders build/icon.svg into build/icon.icns (macOS) and build/icon-win.svg into
# build/icon-win.png (Windows; electron-builder turns it into .ico). macOS tools only.
set -eu
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
qlmanage -t -s 1024 -o "$tmp" build/icon.svg >/dev/null 2>&1
cp "$tmp/icon.svg.png" build/icon.png
mkdir "$tmp/icon.iconset"
for s in 16 32 128 256 512; do
  sips -z $s $s build/icon.png --out "$tmp/icon.iconset/icon_${s}x${s}.png" >/dev/null
  d=$((s * 2))
  sips -z $d $d build/icon.png --out "$tmp/icon.iconset/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$tmp/icon.iconset" -o build/icon.icns
qlmanage -t -s 1024 -o "$tmp" build/icon-win.svg >/dev/null 2>&1
cp "$tmp/icon-win.svg.png" build/icon-win.png
echo "build/icon.icns et build/icon-win.png écrits"
