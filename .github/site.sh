#!/bin/bash
# GitHub Pages'te yayımlanan klasörü hazırlar. Kullanım: site.sh <çıktı klasörü> <sürüm> <kullanıcı/Depo> [7/24 çalışan motorun adresleri, sonlarında / ile]
set -e
cd "$(dirname "$0")/.."
out=$1 v=$2 motor=$4
mkdir -p "$out" && cp deprem/web/index.html "$out/" && cp -r deprem/web "$out/static"
mkdir "$out/static/data" && cp deprem/data/*.onnx deprem/data/*.json.gz deprem/data/delays.json "$out/static/data/"
# tarayıcılar dosyaları 10 dakika saklar: yeni sayfa eski betikle, yeni motor eski parçasıyla çalışmasın
mv "$out/static/motor" "$out/static/motor-$v"
sed -i -E "s/(app\.js|style\.css)\"/\1?$v\"/; s|<html lang=\"tr\">|<html lang=\"tr\" data-depo=\"$3\" data-motor=\"$motor\">|; s|https://ntfy.sh\"|https://ntfy.sh $motor\"|" "$out/index.html"
sed -i "s/charts\.js\"/charts.js?$v\"/; s|static/motor/|static/motor-$v/|" "$out/static/app.js"
grep -q "data-depo=\"$3\"" "$out/index.html" && grep -q "static/motor-$v/isci.js" "$out/static/app.js"
