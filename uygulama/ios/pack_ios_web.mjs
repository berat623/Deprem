/* iOS WKWebView tek-dosya paketleyici: tüm JS modüllerini, Poppins yazı tiplerini ve SVG'leri
   tek bir ultra-hafif sismar_ios.html dosyasına gömer (ağdan arayüz indirmez, baseURL https://berat623.github.io/Deprem/ ile CORS %100 uyumludur). */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const WEB = path.join(ROOT, "deprem", "web");
const EXT = path.join(ROOT, "uygulama", "web_ext");
const OUT = process.argv[2] ? path.resolve(process.argv[2]) : path.join(HERE, "Resources", "sismar_ios.html");

const b64 = (file, mime) => `data:${mime};base64,${fs.readFileSync(file).toString("base64")}`;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sismar-ios-"));
try {
  fs.mkdirSync(path.join(tmp, "motor"), { recursive: true });
  for (const f of ["charts.js"]) fs.copyFileSync(path.join(WEB, f), path.join(tmp, f));
  for (const f of ["store.js", "geo.js"]) fs.copyFileSync(path.join(WEB, "motor", f), path.join(tmp, "motor", f));
  for (const f of ["detail.js", "map.js", "settings.js"]) fs.copyFileSync(path.join(EXT, f), path.join(tmp, f));

  // app.js dinamik importlarını statik paketlemeye çevir (sıfır ağ isteği, tek IIFE paket)
  let appSrc = fs.readFileSync(path.join(EXT, "app.js"), "utf8");
  appSrc = `import * as __modMap from "./map.js";\nimport * as __modSet from "./settings.js";\nimport * as __modDet from "./detail.js";\n` +
    appSrc.replace(
      /const mod = id === "harita" \? "\.\/map\.js" : id === "ayarlar" \? "\.\/settings\.js" : "\.\/detail\.js";\s*const part = await import\(mod\);/,
      `const part = id === "harita" ? __modMap : id === "ayarlar" ? __modSet : __modDet;`,
    );
  fs.writeFileSync(path.join(tmp, "app.js"), appSrc, "utf8");

  const bundleFile = path.join(tmp, "bundle.js");
  const isWin = process.platform === "win32";
  execFileSync(isWin ? "cmd.exe" : "npx", [
    ...(isWin ? ["/c", "npx"] : []),
    "--yes", "esbuild",
    path.join(tmp, "app.js"),
    "--bundle", "--minify", "--format=iife", "--target=chrome68,safari15",
    `--outfile=${bundleFile}`,
  ], { stdio: "inherit" });

  let js = fs.readFileSync(bundleFile, "utf8").replace(/<\/script>/gi, "<\\/script>");
  let html = fs.readFileSync(path.join(EXT, "index.html"), "utf8");

  // Gömülü font ve SVG'leri data URI olarak yerleştir
  const replacements = [
    ['"static/poppins-400-ext.woff2"', `"${b64(path.join(WEB, "poppins-400-ext.woff2"), "font/woff2")}"`],
    ['"static/poppins-400.woff2"', `"${b64(path.join(WEB, "poppins-400.woff2"), "font/woff2")}"`],
    ['"static/poppins-600-ext.woff2"', `"${b64(path.join(WEB, "poppins-600-ext.woff2"), "font/woff2")}"`],
    ['"static/poppins-600.woff2"', `"${b64(path.join(WEB, "poppins-600.woff2"), "font/woff2")}"`],
    ['"static/logo.svg"', `"${b64(path.join(WEB, "logo.svg"), "image/svg+xml")}"`],
    ['"static/icon.svg"', `"${b64(path.join(WEB, "icon.svg"), "image/svg+xml")}"`],
    ['"static/pdf.svg"', `"${b64(path.join(WEB, "pdf.svg"), "image/svg+xml")}"`],
  ];
  for (const [from, to] of replacements) html = html.replaceAll(from, to);

  // Gereksiz preload satırlarını kaldır, CSP'yi inline gömülü betik ve data: font/img için güncelle
  html = html.replace(/<link rel="preload"[^>]*>\s*/g, "");
  html = html.replace(
    /content="default-src 'self'[^"]*"/,
    `content="default-src 'self'; base-uri 'none'; object-src 'none'; form-action 'none'; font-src 'self' data:; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self' https://deprem.berat623.workers.dev wss://deprem.berat623.workers.dev"`,
  );
  // Modül betiğini sayfa sonuna inline göm
  html = html.replace(/<script type="module" src="static\/app\.js"><\/script>\s*/, "");
  html = html.replace("</body>", `<script>${js}</script>\n</body>`);

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, html, "utf8");
  console.log(`sismar_ios.html hazır: ${(Buffer.byteLength(html) / 1024).toFixed(1)} KB`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
