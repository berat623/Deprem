/* PDF yazıcısı (bulut/src/pdf.js): dosyanın yapısı, yazıların geri okunması, satır bölme, çizim */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Pdf } from "../../bulut/src/pdf.js";
import { DATA, open } from "./belge.mjs";

const make = () => new Pdf(DATA.fonts, { paper: "#f3d4bc", ink: "#351e13" });

test("dosyanın yapısı sağlamdır: adresler nesneleri, uzunluklar akışları tutar", async () => {
  const p = make();
  for (const t of ["bir", "iki", "üç"]) { p.page(); p.text(t, 100, 100); p.draw(p.circle(200, 200, 40), { fill: "#9a2c10", stroke: "#351e13", alpha: .5 }); }
  const doc = open(await p.save({ title: "Deneme" }));
  assert.equal(doc.pages.length, 3);
  assert.deepEqual(doc.pages.map(q => q.text), ["bir", "iki", "üç"]);
  assert.match(doc.info, /\/Title <FEFF00440065006E0065006D0065>/); assert.match(doc.raw, /^%PDF-1\.7\n/); assert.match(doc.raw, /%%EOF\n$/);
  for (const q of doc.pages) assert.match(q.ops, /^1 0 0 -1 0 841\.89 cm\n0\.953 0\.831 0\.737 rg\n0 0 595\.28 841\.89 re f/, "sayfa logonun renginde");
});
test("yazı: Türkçe harfler olduğu gibi geri okunur, olmayan harf yerine soru işareti konur", async () => {
  const p = make(); p.page();
  const s = "İĞÜŞÖÇ ığüşöç âîû ° ± × ≥ ² – ‘’ Hakkâri";
  p.text(s, 50, 50); p.text("a\u4e00b", 50, 80); p.text("kalın", 50, 100, { font: "b", size: 20 });
  const [q] = open(await p.save()).pages;
  assert.equal(q.text, `${s}\na?b\nkalın`);
  assert.deepEqual(q.runs.map(r => [r.x, r.y, r.size, r.font]), [[50, 50, 11, "r"], [50, 80, 11, "r"], [50, 100, 20, "b"]]);
});
test("yazı: hizalama genişliğe göredir", async () => {
  const p = make(); p.page();
  const w = p.width("Marmaris", { size: 24 });
  assert.ok(w > 70 && w < 130, `${w}`);
  assert.ok(p.width("AVA", { size: 1000 }) > 1800 && p.width("AVA", { size: 1000 }) < 2400, "Poppins ölçüleri");
  p.text("Marmaris", 300, 50, { size: 24, align: "center" }); p.text("Marmaris", 300, 90, { size: 24, align: "right" });
  const [a, b] = open(await p.save()).pages[0].runs;
  assert.ok(Math.abs(a.x + w / 2 - 300) < .02 && Math.abs(b.x + w - 300) < .02);
});
test("paragraf: satırlar genişliği aşmaz, iki yana yaslanır, son satır sola dayalıdır, hiçbir sözcük yitmez", async () => {
  const p = make(); p.page();
  const text = "Depremin merkez üssü Marmaris ilçesinin **1.3 km güneyindedir** ve çözümde seksen iki istasyonun kaydı kullanılmıştır; bu kayıtların tamamı ham sismograf verisidir ve herkese açıktır.";
  const h = p.para(text, 60, 100, 200, { size: 11, lead: 15 }), lines = open(await p.save()).pages[0].lines;
  assert.equal(h, 15 * lines.length); assert.ok(lines.length > 4);
  assert.equal(lines.map(l => l.text).join(" "), text.replaceAll("**", ""));
  for (const [i, l] of lines.entries()) { assert.equal(l.x, 60); if (i < lines.length - 1) assert.ok(Math.abs(l.end - 260) < .1, `${i}: ${l.end}`); else assert.ok(l.end <= 260); }
  assert.ok(lines.some(l => l.fonts.includes("b")) && lines.some(l => !l.fonts.includes("b")));
});
test("uzun sözcük satırı taşırmaz, bağlantı sayfaya eklenir", async () => {
  const p = make(); p.page();
  p.para("adres: https://www.example.org/cok/uzun/bir/yol/adi/olan/sayfa/burada/durur", 60, 100, 120, { size: 11, lead: 15 }); p.link(60, 100, 50, 12, "https://tdth.afad.gov.tr");
  const [q] = open(await p.save()).pages;
  assert.ok(q.lines.every(l => l.end <= 180.1), JSON.stringify(q.lines.map(l => l.end)));
  assert.match(q.links, /\/URI \(https:\/\/tdth\.afad\.gov\.tr\)/);
});
