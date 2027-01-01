#!/bin/bash
# GitHub Pages'te yayımlanan klasörü hazırlar. Kullanım: site.sh <çıktı klasörü> <sürüm> <kullanıcı/Depo> [7/24 çalışan motorun adresleri, sonlarında / ile]
set -e
cd "$(dirname "$0")/.."
out=$1 parts="static-$2" motor=$4
# tarayıcılar dosyaları 10 dakika saklar: klasör adı sürümü taşır, yeni sayfa eski betikle çalışmaz
mkdir -p "$out/$parts/motor"
cp deprem/web/*.js deprem/web/*.svg deprem/web/*.woff2 "$out/$parts/"
cp deprem/web/motor/store.js deprem/web/motor/geo.js deprem/web/motor/intensity.js "$out/$parts/motor/"
cp deprem/web/index.html "$out/"
early=$(for m in $motor; do printf '<link rel="preconnect" href="%s" crossorigin><link rel="dns-prefetch" href="%s">' "${m%/}" "$m"; done)
first=${motor%% *}
if [ -n "$first" ]; then
  early="${early}<link rel=\"preload\" href=\"${first}api/hello\" as=\"fetch\" crossorigin fetchpriority=\"high\">"
fi
conn=$(for m in $motor; do h="${m%/}"; printf '%s %s ' "$h" "${h/https:/wss:}"; done)
if [ -n "$motor" ]; then
  csp="connect-src 'self' ${conn% }\""
  sed -i "s|\"static/|\"$parts/|g; s|<html lang=\"tr\">|<html lang=\"tr\" data-depo=\"$3\" data-motor=\"$motor\">|; s|<link rel=\"icon\"|$early<link rel=\"icon\"|; s|connect-src 'self' ws: wss:\"|${csp}|" "$out/index.html"
else
  sed -i "s|\"static/|\"$parts/|g; s|<html lang=\"tr\">|<html lang=\"tr\" data-depo=\"$3\" data-motor=\"$motor\">|; s|<link rel=\"icon\"|$early<link rel=\"icon\"|" "$out/index.html"
fi
# Kayıpsız derleme sıkıştırması: yayımlanan tüm JS, inline CSS ve HTML küçültülür
if command -v node >/dev/null 2>&1 && command -v npx >/dev/null 2>&1; then
  js_files=()
  while IFS= read -r -d '' f; do js_files+=("$f"); done < <(find "$out/$parts" -name '*.js' -print0)
  if [ "${#js_files[@]}" -gt 0 ]; then
    npx --yes esbuild@0.28.2 "${js_files[@]}" --minify --target=es2022 --outdir="$out/$parts" --outbase="$out/$parts" --allow-overwrite
  fi
  css_in=$(mktemp) css_out=$(mktemp)
  trap 'rm -f "$css_in" "$css_out"' EXIT
  OUT_HTML="$out/index.html" CSS_IN="$css_in" node -e 'const fs=require("fs"),m=fs.readFileSync(process.env.OUT_HTML,"utf8").match(/<style>([\s\S]*?)<\/style>/);if(m)fs.writeFileSync(process.env.CSS_IN,m[1]);'
  npx --yes esbuild@0.28.2 --loader=css --minify --target=chrome100,safari15,firefox100 < "$css_in" > "$css_out"
  OUT_HTML="$out/index.html" CSS_OUT="$css_out" node -e 'const fs=require("fs"),css=fs.readFileSync(process.env.CSS_OUT,"utf8").trim(),src=fs.readFileSync(process.env.OUT_HTML,"utf8");fs.writeFileSync(process.env.OUT_HTML,src.replace(/<style>[\s\S]*?<\/style>/,()=>`<style>${css}</style>`).replace(/>\s+</g,"><").trim());'
fi
grep -q "data-depo=\"$3\" data-motor=\"$motor\"" "$out/index.html"
grep -o "\"$parts/[^\"]*\"" "$out/index.html" | tr -d '"' | while read -r f; do test -s "$out/$f"; done
