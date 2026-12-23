/* JavaScript motoru: zayıf görülen, eksik ya da yanlış okunan depremler. Karşılıkları ve açıklamaları: tests/test_engine.py. Çalıştırma: node --test tests/motor */
import assert from "node:assert/strict";
import { test } from "node:test";
import { magOf, makeEvent } from "../../deprem/web/motor/engine.js";
import { INV, Sim, km, load, motor, near, subset, vertical } from "./ortak.mjs";

test("şüpheli küçük deprem, istenen yataylarla doğrulanır (Germencik M1,6)", () => {
  const t0 = 1797953106, feed = load("germencik"), s = new Sim(subset(feed));
  s.play(feed.filter(vertical).map(r => [t0 + 390, r]), t0 + 395);
  assert.equal(s.log.length, 0);
  assert.equal(s.eng.wanted("koeri", t0 + 320), null);
  const [ask, a, b] = s.eng.wanted("koeri", s.t);
  assert.ok(["KO.AYDB", "KO.ODEM"].every(k => ask.includes(k)) && a < t0 + 5 && b > t0 + 40);
  assert.equal(s.eng.wanted("koeri", s.t), null);
  const e = s.play(feed.filter(r => ask.includes(r.key) && !vertical(r)).map(r => [s.t, r]), s.t + 8).at(-1);
  assert.ok(e, "yayımlanmadı"); assert.ok(km(e, 37.86, 27.60) < 12, `${km(e, 37.86, 27.60)} km`); near(e.mag, 1.6, 0.4);
});

test("yalnız düşeyle zayıf görülen deprem 100 km yanlış yerde yayımlanmaz, yataylarla yerine oturur (Girit M3,6)", () => {
  const t0 = 1797807627.8, feed = load("girit"), s = new Sim(subset(feed));
  s.play(feed.filter(vertical).map(r => [t0 + 100, r]), t0 + 400);
  assert.deepEqual(s.log.map(l => [l[2].smaj, km(l[2], 34.36, 26)]), []);        // beş P, kuzeyde ve aynı yanda: konum 300 km belirsiz
  assert.ok(s.eng.wanted("noa", s.t)[0].length);
  const e = s.play(feed.filter(r => !vertical(r)).map(r => [s.t, r]), s.t + 40).at(-1);
  assert.ok(e, "yayımlanmadı"); assert.ok(km(e, 34.36, 26) < 15, `${km(e, 34.36, 26)} km`);
});

test("küçük depremde kaba moment tensörü büyüklüğün yerini almaz", () => {
  const ev = makeEvent(null, [], 1, 0), mt = (quality, mw) => ({ quality, mw, used: [1, 2, 3] });
  Object.assign(ev, { early: false, ml: [3.4, 0.3, 10], mt: mt("C", 3.9) });
  assert.deepEqual(magOf(ev).slice(0, 2), [3.4, "ML"]);
  ev.mt = mt("B", 3.6); assert.deepEqual(magOf(ev).slice(0, 2), [3.6, "Mw"]);
  ev.ml = [5, 0.3, 10]; ev.mt = mt("C", 5.4); assert.deepEqual(magOf(ev).slice(0, 2), [5.4, "Mw"]);
});

const readings = (eng, t0, rows) => rows.map(([k, ph, t, prob, snr]) => { const p = eng.pickAt("KO." + k, ph, t0 + t, prob, snr); eng.picksOf(p.key).push(p); return p; });

test("iki S−P farkı, yalnız P gören çok istasyondan ağır basar", () => {
  const t0 = 1797859988, seen = new Set("CLDR VANB AGRB AKDM MLAZ TASB GURO KARS CUKT KOPR".split(" ").map(k => "KO." + k)), eng = motor(INV, { delays: {} });
  eng.alive = key => seen.has(key);
  const wrong = readings(eng, t0, [["CLDR", 0, 4.6, .96, 200], ["TASB", 0, 11.6, .55, 4.2], ["CUKT", 0, 14.7, .41, 3.8], ["AGRB", 0, 16.1, .77, 93], ["AKDM", 0, 16.4, .79, 42], ["GURO", 0, 26, .46, 6.7], ["KOPR", 0, 36, .45, 5.8], ["GURO", 1, 57.3, .61, 0]]);
  const ev = makeEvent(null, [], 2.15, t0 + 335);
  eng.events.push(ev);
  eng.assign(ev, eng.assoc.solve(wrong, [38.6, 45.4]), wrong);
  assert.ok(km(ev.sol, 38.98, 43.72) > 100);
  eng.rethink(readings(eng, t0, [["CLDR", 1, 8.9, .89, 0], ["AGRB", 1, 29.2, .76, 0]]), t0 + 350);
  assert.deepEqual(eng.events, [ev]); assert.ok(km(ev.sol, 38.98, 43.72) < 12, `${km(ev.sol, 38.98, 43.72)} km`);
});

test("önündeki gürültü önceki depremse de açık bir S okuması sayılır", () => {
  const eng = motor(), ev = makeEvent(null, [], 2, 0), pick = (key, ph, t, prob) => ({ key, ph, t, prob, snr: 0, ev: null });
  ev.sol = { t0: 0 };
  for (const [k, ml] of [["A", 2.5], ["B", null], ["C", null]]) ev.sta.set(k, { stage: "S", final: true, d: 60, ml });
  ev.members = ["A", "B", "C"].map(k => pick(k, 0, 0, .8)).concat(pick("A", 1, 5, .6));
  assert.ok(!eng.felt(ev));
  ev.members.push(pick("B", 1, 9, .64)); assert.ok(eng.felt(ev));
});

test("düşey sensörü ölü istasyon yataylarından okunur (KO.VANB)", () => {
  const q = { lat: 38.90183, lon: 43.55617, depth: 13.27, t0: 1797924489 }, feed = load("vanb"), s = new Sim(INV);
  s.t = q.t0 + 95;
  feed.filter(vertical).forEach(r => s.eng.add(r.bytes)); s.run();
  assert.ok(!s.eng.picksOf("KO.VANB").length && !s.eng.alive("KO.VANB", q.t0 + 30));
  feed.filter(r => !vertical(r)).forEach(r => s.eng.add(r.bytes)); s.run();
  const seen = s.eng.picksOf("KO.VANB").filter(p => p.prob > 0.5 && Math.abs(s.eng.assoc.residual(q, p)[0]) < 2.5).map(p => p.ph).sort();
  assert.deepEqual(seen, [0, 1]); assert.ok(s.eng.alive("KO.VANB", q.t0 + 30));
});

test("bilinen istasyon gecikmeleri konumu keskinleştirir", () => {
  const eng = motor(), rows = [["CLDR", 0, 7.6, .92], ["VANB", 0, 8.4, .94], ["AKDM", 0, 13.7, .91], ["CLDR", 1, 15, .53], ["AGRB", 0, 15.3, .85], ["MLAZ", 0, 15.8, .81], ["VANB", 1, 16.6, .56], ["GURO", 0, 22.6, .84], ["AGRB", 1, 27.9, .81], ["MLAZ", 1, 29, .75], ["GURO", 1, 40.1, .46]];
  assert.ok(km(eng.assoc.solve(rows.map(([k, ph, t, prob]) => ({ key: "KO." + k, ph, t: 1797924489 + t, prob })), [38.9, 43.5]), 38.902, 43.556) < 5);
});
