/* JavaScript motoru: 21 Aralık 2026 Van M5,4 depreminin bütün ağdaki pikleri. Karşılıkları ve açıklamaları: tests/test_engine.py. Çalıştırma: node --test tests/motor */
import assert from "node:assert/strict";
import { test } from "node:test";
import { INV, km, network } from "./ortak.mjs";

test("uzak istasyonları önce gelse de bulunur", () => {
  const n = network("van"), west = p => INV[p.key].lon < 36;
  n.eng.picks.clear();
  for (const part of [n.picks.filter(west), n.picks.filter(p => !west(p))]) {
    for (const p of part) n.eng.picksOf(p.key).push(p);
    n.eng.attach(); n.eng.associate(part, n.t0 + 400);
    assert.ok(!n.eng.events.some(e => e.sol.lon < 40 && e.sol.t0 > n.t0 + 60));
  }
  n.eng.attach();
  const e = n.eng.events.filter(e => Math.abs(e.sol.t0 - n.t0) < 5);
  assert.equal(e.length, 1); assert.ok(km(e[0].sol, 38.971, 43.708) < 8); assert.ok(e[0].members.filter(west).length >= 5);
});

test("büyük deprem sonrası pik yığını az sayıda konumlamayla çözülür", () => {
  const n = network("van"), solve = n.eng.assoc.solve.bind(n.eng.assoc);
  let count = 0;
  n.eng.assoc.solve = (...a) => { count++; return solve(...a); };
  n.eng.associate(n.picks, n.t0 + 400);
  assert.ok(n.eng.events.length >= 3 && count < 100, `${n.eng.events.length} deprem, ${count} konumlama`);
});
