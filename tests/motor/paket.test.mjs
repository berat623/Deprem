/* Bellekteki kayıtların paketlenmesi: açılınca bit bit aynı olmalı, miniSEED'den az yer tutmalı. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { pack, unpack } from "../../deprem/web/motor/pack.js";
import { header } from "../../deprem/web/motor/mseed.js";
import { Waves } from "../../deprem/web/motor/waves.js";
import { INV, load, record } from "./ortak.mjs";

const T = 1.797e9, KEY = "KO.MLTY", g = INV[KEY].vel, int = v => Math.round(v) + 0, back = b => { const out = new Float64Array(9000); return [...out.subarray(0, unpack(b, out))]; };
let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647 - 0.5;

test("paketlenen örnekler bit bit geri gelir", () => {
  const cases = { tek: [5], sıfır: new Array(100).fill(0), sabit: new Array(77).fill(-42984), gürültü: Array.from({ length: 3001 }, () => int(rnd() * 900)), sıçrama: Array.from({ length: 500 }, (_, i) => i === 250 ? 8388607 : i % 3),
    uçlar: [2147483647, -2147483648, 0, 2147483647, -1, 1, -2147483648], büyüyen: Array.from({ length: 700 }, (_, i) => int(rnd() * 2 ** (i / 23))), kesirli: Array.from({ length: 90 }, (_, i) => i < 40 ? i : rnd() * 1e-6) };
  for (const [name, x] of Object.entries(cases)) assert.deepEqual(back(pack(Float64Array.from(x), x.length)), x, name);
});
test("parçalar art arda eklenir, her biri öncekinin son örneğinden sürer", () => {
  const parts = [Array.from({ length: 357 }, () => 1e6 + int(rnd() * 40)), [1e6], [0.5, 1e6 + 0.25], Array.from({ length: 64 }, (_, i) => 1e6 + i)], bytes = []; let last = 0, alone = 0;
  for (const x of parts) { alone += pack(x, x.length).length; bytes.push(...pack(x, x.length, last)); last = x.at(-1); }
  assert.deepEqual(back(Uint8Array.from(bytes)), parts.flat()); assert.ok(bytes.length < alone, `${alone} → ${bytes.length}`);
});
test("gerçek kayıtlar miniSEED'dekinden en az onda bir küçük saklanır", () => {
  for (const name of ["elazig", "girit", "malakasa"]) {
    const w = new Waves(INV, () => 1e6); let steim = 0;
    for (const { bytes } of load(name)) { const h = header(bytes); if (w.add(h, bytes)?.[1] < Infinity) steim += h.len; }
    assert.ok(steim > 2e5 && w.bytes < 0.9 * steim, `${name}: ${steim} → ${w.bytes}`);
  }
});
test("kısa kayıtlar birleşir, araya boşluk girince veri kaymaz", () => {
  const w = new Waves({ [KEY]: INV[KEY] }, () => 1000), x = Array.from({ length: 6000 }, () => int(rnd() * 500)), put = (from, n) => { const b = record("KO", "MLTY", g.loc, g.codes[0], T + from / 100, 100, x.slice(from, from + n)); w.add(header(b), b); };
  for (let i = 0; i < 2000; i += 200) put(i, 200);
  for (let i = 3000; i < 6000; i += 250) put(i, 250);
  put(1900, 200);                                                               // yarısı bilinen kayıt
  const c = w.ring(KEY, "vel", 0), got = c.get(T, T + 60);
  for (let i = 0; i < 6000; i++) assert.ok(i >= 2100 && i < 3000 ? Number.isNaN(got[i]) : got[i] === x[i], `örnek ${i}: ${got[i]} ≠ ${x[i]}`);
  assert.ok(c.recs.length <= 6, `${c.recs.length} blok`);
});
test("en büyük sayım yalnız istenen aralıktan okunur", () => {
  const w = new Waves({ [KEY]: INV[KEY] }, () => 1000), x = Array.from({ length: 1800 }, (_, i) => i === 1500 ? 9e6 : i === 300 ? -700 : i % 2 ? 5 : -5);
  for (let i = 0; i < 1800; i += 300) { const b = record("KO", "MLTY", g.loc, g.codes[0], T + i / 100, 100, x.slice(i, i + 300)); w.add(header(b), b); }
  assert.equal(w.peak(KEY, T, T + 10), 700); assert.equal(w.peak(KEY, T + 4, T + 10), 5); assert.equal(w.peak(KEY, T, T + 18), 9e6);
});
