#!/bin/bash
# GitHub Pages'te yayımlanan klasörü hazırlar. Kullanım: site.sh <çıktı klasörü> <sürüm> <kullanıcı/Depo> [7/24 çalışan motorun adresleri, sonlarında / ile]
set -e
cd "$(dirname "$0")/.."
out=$1 parts="static-$2" motor=$4
# tarayıcılar dosyaları 10 dakika saklar: klasör adı sürümü taşır, yeni sayfa eski betikle çalışmaz
mkdir -p "$out" && cp -r deprem/web "$out/$parts" && mv "$out/$parts/index.html" "$out/"
mkdir "$out/$parts/data" && cp deprem/data/*.onnx deprem/data/*.json.gz deprem/data/delays.json "$out/$parts/data/"
early=$(for m in $motor; do printf '<link rel="dns-prefetch" href="%s">' "$m"; done)
sed -i "s|\"static/|\"$parts/|g; s|<html lang=\"tr\">|<html lang=\"tr\" data-depo=\"$3\" data-motor=\"$motor\">|; s|<style>|$early<style>|; s|https://ntfy.sh\"|https://ntfy.sh $motor\"|" "$out/index.html"
grep -q "data-depo=\"$3\" data-motor=\"$motor\"" "$out/index.html"
grep -o "\"$parts/[^\"]*\"" "$out/index.html" | tr -d '"' | while read -r f; do test -s "$out/$f"; done
