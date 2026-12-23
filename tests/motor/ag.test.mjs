/* JavaScript motoru: bütün ağın gürültülü pikleri içinde ayıklama. Karşılıkları ve açıklamaları: tests/test_engine.py. Çalıştırma: node --test tests/motor */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { makeEvent } from "../../deprem/web/motor/engine.js";
import { dist } from "../../deprem/web/motor/geo.js";
import { INV, km, network } from "./ortak.mjs";

test("gürültülü ağda en inandırıcı şüpheli gerçek depremdir", () => {
  const { eng, picks, t0 } = network("network");
  eng.associate(picks, t0 + 400);
  const [keys, a, b] = eng.wanted("koeri", t0 + 400);
  assert.equal(eng.events.length, 0); assert.ok(eng.doubts.length <= 4, `${eng.doubts.length} şüpheli`);
  assert.ok(["KO.VANB", "KO.AGRB", "KO.AKDM"].every(k => keys.includes(k)) && a < t0 && t0 < b);
});

test("uzak depremin dalgasından kurulmuş sahte deprem geri çekilir", () => {
  const { eng, picks, t0, log } = network("network"), mine = eng.assoc.distant(picks).sort((a, b) => dist(37.97, 33.71, INV[a.key].lat, INV[a.key].lon) - dist(37.97, 33.71, INV[b.key].lat, INV[b.key].lon)).slice(0, 5);
  const fake = Object.assign(makeEvent(null, [], 1.5, t0 + 380), { id: "20261222175043", shown: "1" });
  eng.events.push(fake);
  eng.assign(fake, eng.assoc.solve(mine, [37.97, 33.71]), mine);
  eng.associate(picks, t0 + 400);
  assert.equal(eng.events.length, 0); assert.ok(log.some(([k, d]) => k === "cancel" && d.id === fake.id));
});

test("daha sağlam şüpheli yakındaki zayıfın yerini alır, zayıf gelen eklenmez", () => {
  const { eng, picks, t0 } = network("network"), at = (lat, lon) => ({ t0, lat, lon, depth: 10 });
  eng.suspect(at(38.5, 43.3), picks.slice(0, 3), 0.6); eng.suspect(at(39, 43.7), picks.slice(3, 6), 2); eng.suspect(at(38.8, 43.5), picks.slice(6, 9), 1);
  assert.deepEqual(eng.doubts.map(d => d.sol.lat), [39]);
});

describe("21 Aralık 2026 Van M5,4, bütün ağ", () => {
  const van = () => {
    const n = network("van"), near = n.picks.filter(p => dist(38.97, 43.71, INV[p.key].lat, INV[p.key].lon) < 250 && p.t > n.t0 && p.t < n.t0 + 45 && !p.ph && p.prob > .6);
    n.ev = Object.assign(makeEvent(null, [], 5, n.t0 + 41), { id: "van", shown: "1", ml: [5.2, 0.2, 9] });
    n.eng.events.push(n.ev);
    n.eng.assign(n.ev, n.eng.assoc.solve(near, [38.9, 43.6]), near);
    return n;
  };
  test("bin km ötede sahte deprem doğurmaz", () => {
    const n = van();
    assert.ok(km(n.ev.sol, 38.971, 43.708) < 25);
    n.eng.attach(); n.eng.associate(n.picks, n.t0 + 400);
    assert.ok(n.eng.events.includes(n.ev)); assert.deepEqual(n.eng.events.map(e => e.sol).filter(s => s.lon < 40 && s.t0 > n.t0 + 60).map(s => [s.lat, s.lon]), []);
  });
  test("açıklanamayan bölgesel dalga sahte depremi geri çeker, gerçeğini değil", () => {
    const n = van(), wrong = n.picks.filter(p => !p.ph && p.t - n.t0 > 165 && p.t - n.t0 < 200).sort((a, b) => dist(39.15, 27.23, INV[a.key].lat, INV[a.key].lon) - dist(39.15, 27.23, INV[b.key].lat, INV[b.key].lon)).slice(0, 8);
    const bergama = Object.assign(makeEvent(null, [], 1.5, n.t0 + 380), { id: "bergama", shown: "1", ml: [1.6, 0.2, 5] });
    n.eng.events.push(bergama);
    n.eng.assign(bergama, n.eng.assoc.solve(wrong, [39.15, 27.23]), wrong);
    n.eng.setApart(n.picks, 1 / 7.6);
    assert.deepEqual(n.eng.events.map(e => e.id), ["van"]);
  });
});
