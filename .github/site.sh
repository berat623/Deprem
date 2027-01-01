#!/bin/bash
# GitHub Pages'te yayımlanan klasörü hazırlar. Kullanım: site.sh <çıktı klasörü> <sürüm> <kullanıcı/Depo> [7/24 çalışan motorun adresleri, sonlarında / ile]
set -e
cd "$(dirname "$0")/.."
out=$1 parts="static-$2" motor=$4
# tarayıcılar dosyaları 10 dakika saklar: klasör adı sürümü taşır, yeni sayfa eski betikle çalışmaz
mkdir -p "$out/$parts"
cp deprem/web/{icon,pdf,logo-hafif}.svg deprem/web/*-hafif.woff2 "$out/$parts/"
cp deprem/web/index.html "$out/"
early=$(for m in $motor; do printf '<link rel="preconnect" href="%s" crossorigin><link rel="dns-prefetch" href="%s">' "${m%/}" "$m"; done)
first=${motor%% *}
if [ -n "$first" ]; then
  early="${early}<link rel=\"preload\" href=\"${first}api/hello?slim=1\" as=\"fetch\" crossorigin fetchpriority=\"high\">"
fi
conn=$(for m in $motor; do h="${m%/}"; printf '%s %s ' "$h" "${h/https:/wss:}"; done)
if [ -n "$motor" ]; then
  csp="connect-src 'self' ${conn% }\""
  sed -i "s|\"static/|\"$parts/|g; s|<html lang=\"tr\">|<html lang=\"tr\" data-depo=\"$3\" data-motor=\"$motor\">|; s|<link rel=\"icon\"|$early<link rel=\"icon\"|; s|connect-src 'self' ws: wss:\"|${csp}|" "$out/index.html"
else
  sed -i "s|\"static/|\"$parts/|g; s|<html lang=\"tr\">|<html lang=\"tr\" data-depo=\"$3\" data-motor=\"$motor\">|; s|<link rel=\"icon\"|$early<link rel=\"icon\"|" "$out/index.html"
fi
# Kayıpsız derleme sıkıştırması: betikler, sayfadaki CSS ve HTML küçültülür. Ayrıntı sayfası kullandığı parçalarla tek dosyadır, motordan yalnız gerekli işlevler girer
derle="npx --yes esbuild@0.28.2"
$derle deprem/web/app.js deprem/web/map.js deprem/web/backup.js --minify --target=es2022 --outdir="$out/$parts"
$derle deprem/web/detail.js --bundle --external:./app.js --external:./map.js --format=esm --minify --target=es2022 --outdir="$out/$parts"
css_in=$(mktemp) css_out=$(mktemp)
trap 'rm -f "$css_in" "$css_out"' EXIT
OUT_HTML="$out/index.html" CSS_IN="$css_in" node -e 'const fs=require("fs"),m=fs.readFileSync(process.env.OUT_HTML,"utf8").match(/<style>([\s\S]*?)<\/style>/);if(m)fs.writeFileSync(process.env.CSS_IN,m[1]);'
$derle --loader=css --minify --target=chrome100,safari15,firefox100 < "$css_in" > "$css_out"
OUT_HTML="$out/index.html" CSS_OUT="$css_out" node -e 'const fs=require("fs"),css=fs.readFileSync(process.env.CSS_OUT,"utf8").trim(),src=fs.readFileSync(process.env.OUT_HTML,"utf8");fs.writeFileSync(process.env.OUT_HTML,src.replace(/<style>[\s\S]*?<\/style>/,()=>`<style>${css}</style>`).replace(/>\s+</g,"><").trim());'
grep -q "data-depo=\"$3\" data-motor=\"$motor\"" "$out/index.html"
grep -o "\"$parts/[^\"]*\"" "$out/index.html" | tr -d '"' | while read -r f; do test -s "$out/$f"; done
