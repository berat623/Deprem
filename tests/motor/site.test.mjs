/* Site: açılışın hafifliği, listenin yazıları ve harita hesabı. Sayfanın tarayıcıdaki davranışı burada denenmez. */
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { num, place, size, when } from "../../deprem/web/app.js";
import { mechanism } from "../../deprem/web/detail.js";
import { closer, fit, locate, project, tiles } from "../../deprem/web/map.js";

const WEB = new URL("../../deprem/web/", import.meta.url), read = name => fs.readFileSync(new URL(name, WEB), "utf8");
const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a}, beklenen ${b} ± ${tol}`);

test("açılış hafiftir: sayfa ve betikler sıkışık 10 KB'ı geçmez, dışarıdan bir şey istemez", () => {
  const page = read("index.html"), files = new Set(["index.html"]);
  for (const [, url] of page.matchAll(/<(?:script|link|img)[^>]*?(?:src|href)="([^"]+)"/g)) { assert.match(url, /^static\//, `dış kaynak: ${url}`); if (!url.endsWith(".woff2")) files.add(url.slice(7)); }
  for (const f of files) if (f.endsWith(".js")) for (const [, url] of read(f).matchAll(/^import [^\n]*from "\.\/([^"]+)"/gm)) files.add(url);
  const weight = [...files].reduce((sum, f) => sum + gzipSync(read(f)).length, 0);
  assert.ok(weight < 10000, `${weight} B: ${[...files]}`); assert.ok(files.size <= 3, [...files].join());
});
test("yazı tipi sitenin kendi dosyasıdır: Poppins 30 KB'ı geçmez, iki kalınlıkta da Türkçe harfleri kapsar", () => {
  const faces = [...read("index.html").matchAll(/@font-face \{ font-family: Poppins; font-weight: (\d+); font-display: swap; src: url\("static\/([^"]+)"\)[^;]*; unicode-range: ([^;]+); \}/g)].map(([, weight, file, range]) => ({ weight, data: fs.readFileSync(new URL(file, WEB)),
    has: c => range.split(",").some(r => { const [a, b = a] = r.trim().slice(2).split("-").map(x => parseInt(x, 16)); return a <= c.codePointAt(0) && c.codePointAt(0) <= b; }) }));
  assert.equal(faces.length, 4);
  assert.ok(faces.every(f => f.data.subarray(0, 4).toString() === "wOF2") && faces.reduce((sum, f) => sum + f.data.length, 0) < 30000);
  for (const weight of ["400", "600"]) for (const c of "aZ0ğĞıİşŞöÖüÜçÇâéñ±°·–−©") assert.ok(faces.some(f => f.weight === weight && f.has(c)), `${weight} ${c}`);
});
test("kullanılmayan dosya kalmaz: her dosyaya sayfadan ulaşılır", () => {
  const text = ["index.html", ...fs.readdirSync(WEB).filter(f => f.endsWith(".js"))].map(read).join("\n");
  for (const f of fs.readdirSync(WEB)) if (f !== "index.html") assert.ok(f === "motor" || text.includes(f), f);
});

test("yazılar: saat Türkiye saatidir, sayılar noktayla ve sabit basamakla yazılır", () => {
  assert.deepEqual(when(Date.UTC(2026, 11, 23, 22, 41, 30) / 1000 + 0.4), ["24.12.2026", "01:41:30"]);
  assert.deepEqual([num(1.25), num(-0.04), num(null), num(38.2, 4), num(16.5, 0)], ["1.3", "0.0", "–", "38.2000", "17"]);
});
test("yazılar: yer adı en yakın köyle başlar, aynı ad iki kez yazılmaz", () => {
  assert.equal(place({ place: "Pütürge (Malatya)", near: "Söğütlü" }), "Söğütlü–Pütürge (Malatya)");
  assert.equal(place({ place: "Pérama (Yunanistan)", near: "Pérama" }), "Pérama (Yunanistan)");
  assert.equal(place({ place: "Bolu (Bolu)", near: "Bolu" }), "Bolu"); assert.equal(place({ place: "Bolu (Bolu)", near: "Karacasu" }), "Karacasu–Bolu");
  assert.equal(place({ place: "Soma (Manisa)" }), "Soma (Manisa)");
});
test("yazılar: satırın vurgusu yazılan büyüklüğe göredir", () => {
  assert.deepEqual([0.8, 1.9, 1.96, 2, 2.9, 3, 4, 5, 7.8].map(size), ["m0", "m0", "m2", "m2", "m2", "m3", "m4", "m5", "m5"]);
});
test("ayrıntı: tek fay çözümü gösterilir; motorun büyüklükte güvenmediği moment tensörü öne geçmez, zayıf çözüm hiç yazılmaz", () => {
  const mt = { kind: "mt", quality: "C" }, fm = { kind: "fm", quality: "C" }, kinds = (magtype, ...mech) => mechanism({ magtype, mech })?.kind;
  assert.deepEqual([kinds("ML", mt, fm), kinds("Mw", mt, fm), kinds("ML", mt), kinds("Mw", mt, { ...fm, quality: "D" }), kinds("ML")], ["fm", "mt", "mt", "mt", undefined]);
});

test("harita: konum piksele çevrilip geri alınır, bilinen döşeme doğru bulunur", () => {
  const [lat, lon] = locate(...project(38.2178, 38.62, 9), 9);
  near(lat, 38.2178, 1e-9); near(lon, 38.62, 1e-9);
  assert.deepEqual(project(41.0082, 28.9784, 10).map(v => Math.floor(v / 256)), [594, 383]);           // İstanbul: tile.openstreetmap.org/10/594/383.png
});
test("harita: bütün noktalar sığar, bir adım daha yakını sığmaz", () => {
  const points = [[36, 26], [42, 45], [39, 35]], [lat, lon, z] = fit(points, 900, 500), inside = z => { const c = project(lat, lon, z); return points.every(p => { const [x, y] = project(...p, z); return Math.abs(x - c[0]) <= 450 && Math.abs(y - c[1]) <= 250; }); };
  assert.ok(inside(z) && !inside(z + 1), `z ${z}`);
  assert.equal(fit([[38, 38]], 300, 300)[2], 10);
});
test("harita: tekerlekle yakınlaşınca imlecin altındaki yer yerinde kalır, sınırda durur", () => {
  const under = (lat, lon, z, x, y) => { const [cx, cy] = project(lat, lon, z); return locate(cx + x, cy + y, z); };
  for (const d of [1, -1]) {
    const [lat, lon, z] = closer(38.2, 38.6, 8, d, 210, -95), [a, b] = under(38.2, 38.6, 8, 210, -95), [c, e] = under(lat, lon, z, 210, -95);
    assert.equal(z, 8 + d); near(c, a, 1e-9); near(e, b, 1e-9);
  }
  for (const [z, d] of [[16, 1], [4, -1]]) { const [lat, lon, to] = closer(38.2, 38.6, z, d, 210, -95); assert.equal(to, z); near(lat, 38.2, 1e-9); near(lon, 38.6, 1e-9); }
});
test("harita: döşemeler görünen alanı boşluksuz kaplar, dünyanın dışına taşmaz", () => {
  const w = 700, h = 420, [cx, cy] = project(38.2, 38.6, 8), list = tiles(cx, cy, 8, w, h), xs = list.map(t => t[0]), ys = list.map(t => t[1]);
  assert.ok(Math.min(...xs) * 256 <= cx - w / 2 && (Math.max(...xs) + 1) * 256 >= cx + w / 2 && Math.min(...ys) * 256 <= cy - h / 2 && (Math.max(...ys) + 1) * 256 >= cy + h / 2);
  assert.equal(list.length, new Set(list.map(String)).size); assert.ok(list.length <= 12, `${list.length} döşeme`);
  assert.ok(tiles(...project(80, 10, 2), 2, 2000, 2000).every(([, y]) => y >= 0 && y < 4));
});
