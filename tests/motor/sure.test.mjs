/* Sarsıntı süresi: Arias D5–95, bilinen zarflı yapay kayıtlarla */
import assert from "node:assert/strict";
import { test } from "node:test";
import { combineDurations, stationDuration } from "../../deprem/web/motor/magnitude.js";
import { near } from "./ortak.mjs";

/* Oluş anı 0; S 5. saniyede; güç t⁻²·e^(−0,1t) ile söner; genlikleri sabit tohumlu gürültü. noise: ivme gürültüsünün tepeye oranı */
function made(noise, seed = 1, end = 80, late = 0) {
  let s = seed;
  const gauss = () => { let v = -6; for (let i = 0; i < 12; i++) v += (s = s * 16807 % 2147483647) / 2147483647; return v; }, n = (end + 12) * 20;
  return [0, 1, 2].map(() => Float64Array.from({ length: n }, (_, i) => { const t = i / 20 - 12, env = u => u < 5 ? 0 : 5 / u * Math.exp(-0.05 * (u - 5)); return gauss() * env(t) + 3 * gauss() * env(t - late) * (late > 0) + noise * gauss(); }));
}
const D = (noise, seed, end, late) => stationDuration(made(noise, seed, end, late), 20, "acc", -12, 2.9, 5, 10, 11, 3, 0), mean = f => { const v = [1, 2, 3, 4, 5, 6, 7, 8].map(f).filter(r => r).map(r => r.dur); return [v.reduce((a, b) => a + b, 0) / v.length, v.length]; };
/* Zarfın kendi D5–95'i: 11,0 s */
const TRUE = (() => { let all = 0; const run = []; for (let t = 5; t < 200; t += 0.01) { all += (5 / t) ** 2 * Math.exp(-0.1 * (t - 5)); run.push(all); } return (run.findIndex(v => v >= 0.95 * all) - run.findIndex(v => v >= 0.05 * all)) / 100; })();

test("süre, kaydın gürültüsüne bağlı değildir", () => {
  for (const noise of [0.003, 0.05, 0.1]) { const [v, n] = mean(k => D(noise, k)); assert.ok(n >= 7, `${n}`); near(v, TRUE, 0.15 * TRUE, `gürültü ${noise}`); }
});
test("kesilen kayıt koda yasasıyla tamamlanır, çok erken kesilen ölçülmez", () => { near(mean(k => D(0.003, k, 21))[0], TRUE, 0.15 * TRUE); assert.equal(D(0.003, 1, 10), null); });
test("kuyruğa düşen ikinci deprem süreyi uzatmaz", () => near(mean(k => D(0.003, k, 80, 25))[0], TRUE, 0.2 * TRUE));
test("birleştirme: bozuk tek istasyon sonucu sürüklemez, ölçüm yoksa süre yoktur", () => {
  const row = (dur, d = 20, err = 0.12) => ({ d, dur, snr: 50, h: true, err });
  near(combineDurations([row(8), row(9), row(8.5), row(60)]), 8.9, 0.9); assert.equal(combineDurations([]), null);
});
