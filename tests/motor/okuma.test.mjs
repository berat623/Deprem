/* P ve S okumaları: S dalganın başında okunur; yeri bilinen depremin çizilen istasyonlarında okunmamış dalga kalmaz */
import assert from "node:assert/strict";
import { test } from "node:test";
import { seek } from "../../deprem/web/motor/guide.js";
import { peaks } from "../../deprem/web/motor/picker.js";
import { Sim, live, load, near, subset } from "./ortak.mjs";

const bump = (...tops) => Float32Array.from({ length: 3001 }, (_, i) => Math.max(0.001, ...tops.map(([t, p, w = 0.3]) => p * Math.exp(-0.5 * ((i / 100 - t) / w) ** 2))));

test("S, olasılığın tepesinde değil yükseldiği anda okunur; P tepesinde", () => {
  const p = bump([12, 0.8]);
  near(peaks(p)[0][0], 12, 0.02); near(peaks(p, 0.3, 100, 0.6)[0][0], 12 - 0.3 * Math.sqrt(-2 * Math.log(0.6)), 0.03); near(peaks(p, 0.3, 100, 0.6)[0][1], 0.8, 0.01);
});
test("sönük varış beklendiği anda okunur, uzaktaki belirgin tepe onun yerine geçmez", () => {
  const p = bump([10.2, 0.12], [18, 0.95]);
  const [t, prob] = seek(p, 10, 50, 0);
  near(t, 10.2, 0.05); near(prob, 0.12, 0.01);
  assert.equal(seek(p, 25, 50, 0), null); assert.equal(seek(bump(), 10, 50, 1), null);
});
/* p, s: en az pay. Germencik (M1,8) 100 km ötede S göstermez, Malakasa (M0,5) yalnız 4 istasyonda görünür: orada okuma uydurulmaz, dalgasız istasyon çizilmez */
for (const [name, p, s0, t0, more] of [["elazig", 0.9, 0.85, 1797417938.7, 110], ["germencik", 0.85, 0.6], ["girit", 0.9, 0.85], ["malakasa", 0.75, 0.9]]) test(`${name}: çizilen istasyonların P ve S'si okunmuştur`, () => {
  const feed = load(name), s = new Sim(subset(feed)), end = feed.reduce((a, r) => Math.max(a, r.end), 0);
  s.play(feed.map(r => live(r)), t0 ? t0 + more : end + 60);
  const w = s.waves.data, n = k => w.filter(r => r[k]).length;
  assert.ok(w.length >= 4); assert.ok(w.every(r => r.p || r.s), "dalgasız istasyon çizilmiş");
  assert.ok(n("p") >= p * w.length, `P ${n("p")}/${w.length}`); assert.ok(n("s") >= s0 * w.length, `S ${n("s")}/${w.length}`);
});
