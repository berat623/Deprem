/* JavaScript motoru: zayıf görülen, eksik ya da yanlış okunan depremler. Karşılıkları ve açıklamaları: tests/test_engine.py. Çalıştırma: node --test tests/motor */
import assert from "node:assert/strict";
import { test } from "node:test";
import { magOf, makeEvent } from "../../deprem/web/motor/engine.js";
import { INV, Sim, km, load, motor, near, record, subset, vertical } from "./ortak.mjs";

const readings = (eng, t0, rows) => rows.map(([k, ph, t, prob, snr]) => { const p = eng.pickAt(k.includes(".") ? k : "KO." + k, ph, t0 + t, prob, snr); eng.picksOf(p.key).push(p); return p; });

test("küçük deprem yalnız düşeylerle bulunur, istenen yataylarla keskinleşir (Germencik M1,6)", () => {
  const t0 = 1797953106, feed = load("germencik"), s = new Sim(subset(feed));
  s.play(feed.filter(vertical).map(r => [t0 + 390, r]), t0 + 395);
  assert.ok(s.log.length); assert.ok(s.log.every(l => km(l[2], 37.86, 27.60) < 12));
  assert.equal(s.eng.wanted("koeri", t0 + 320), null);
  const [ask, a, b] = s.eng.wanted("koeri", s.t);
  assert.ok(["KO.AYDB", "KO.ODEM"].every(k => ask.includes(k)) && a < t0 + 5 && b > t0 + 40);
  const e = s.play(feed.filter(r => ask.includes(r.key) && !vertical(r)).map(r => [s.t, r]), s.t + 8).at(-1);
  assert.ok(e, "yayımlanmadı"); assert.ok(km(e, 37.86, 27.60) < 12, `${km(e, 37.86, 27.60)} km`); near(e.mag, 1.6, 0.4);
});

test("şüphelinin yataylarına birkaç pencereyle bakılır: seçici tek pencerede S dalgasını kaçırabilir (Malakása M1,0)", () => {
  const t0 = 1797971165, feed = load("malakasa"), s = new Sim(subset(feed));
  s.play(feed.filter(vertical).map(r => [t0 + 420, r]), t0 + 425);
  assert.equal(s.log.length, 0);
  assert.equal(s.eng.wanted("noa", t0 + 320), null);
  const [ask, a, b] = s.eng.wanted("noa", s.t);
  assert.ok(["HA.ERTR", "HA.MRTH", "HA.ALIO"].every(k => ask.includes(k)) && a < t0 + 5 && b > t0 + 40);
  assert.equal(s.eng.wanted("noa", s.t), null);
  const e = s.play(feed.filter(r => !vertical(r)).map(r => [s.t, r]), s.t + 10).at(-1);
  assert.ok(e, "yayımlanmadı"); assert.ok(km(e, 38.237, 23.774) < 10, `${km(e, 38.237, 23.774)} km`); near(e.mag, 1, 0.5);
});

test("şüphelinin yeri yanlış tahmin edilmişse de P okunan istasyonlarda S aranır", () => {
  const t0 = 1797971165, feed = load("malakasa"), s = new Sim(subset(feed));
  s.play(feed.filter(vertical).map(r => [t0 + 420, r]), t0 + 425);
  const [d] = s.eng.doubts;
  d.sol = { lat: 38.9, lon: 23, depth: 10, t0: t0 + 2 };                        // aynı üç P'ye uyan, 100 km ötedeki başka yer
  const e = s.play(feed.filter(r => !vertical(r)).map(r => [s.t, r]), s.t + 10).at(-1);
  assert.ok(e, "yayımlanmadı"); assert.ok(km(e, 38.237, 23.774) < 10, `${km(e, 38.237, 23.774)} km`);
});

test("şüphelinin yeri belirsizdir: çevresindeki yatay kayıt, dalganın geçebileceği bütün sürede taranır (Néa Stíra M1,0)", () => {
  const T = 1.797e9, key = "HA.ELEO", s = INV[key], eng = motor({ [key]: s }, { clock: () => now });
  let now = T + 500;
  for (const c of s.vel.codes) eng.add(record("HA", "ELEO", s.vel.loc, c, T - 15, 100, Array.from({ length: 7500 }, (_, i) => ((i * 7919) % 1009) - 500)));
  eng.doubts.push({ sol: { lat: s.lat + 0.9, lon: s.lon, depth: 10, t0: T }, keys: new Set(), q: 2 });                                  // istasyondan 100 km ötede sanılıyor; dalga bir saniyede de gelebilir
  for (let k = 0; k < 10; k++, now += 5) while (eng.step());
  const ends = eng.ran.get(key).filter(r => r.flat).map(r => Math.round(r.e - T));
  for (let t = 1; t < 36; t++) assert.ok(ends.filter(e => t > e - 28 && t < e - 2).length >= 2, `${t}. saniyeye bakılmadı: ${ends}`);
});

test("yatay kaydı bellekten düşmüş istasyonda S aranmaz: aynı pencereler beş saniyede bir yeniden okunup kuyruğu doldururdu", () => {
  const T = 1.797e9, key = "HA.ELEO", s = INV[key], sol = { lat: s.lat + 0.3, lon: s.lon, depth: 10, t0: T, smaj: 5, dist: [] };
  for (const known of [false, true]) {
    let now = T + 400;
    const eng = motor({ [key]: s }, { clock: () => now });
    eng.review = () => {}; eng.tidy = () => {};
    s.vel.codes.forEach((c, i) => eng.add(record("HA", "ELEO", s.vel.loc, c, T + (i ? 200 : -15), 100, Array.from({ length: (i ? 200 : 415) * 100 }, (_, k) => ((k * 7919) % 1009) - 500))));
    for (let k = 0; k < 40 && eng.step(); k++);                                 // ön tetikleyicinin kendi çağrıları bitsin
    const before = eng.windows;
    if (known) eng.events.push(makeEvent(sol, [], 5, now - 200)); else eng.doubts.push({ sol, keys: new Set(), q: 2 });
    for (let k = 0; k < 12; k++, now += 5) for (let j = 0; eng.step() && j < 40; j++);
    assert.ok(eng.windows - before <= 3, `${known ? "deprem" : "şüphe"}: ${eng.windows - before} pencere`);                              // yalnız P'ye bakılır
  }
});

test("yerine geçen şüphe, öncekinin sorulmamış istasyonlarını da sorar", () => {
  const eng = motor(), p = key => ({ key, ph: 0, t: 5 });
  eng.suspect({ lat: 38.3, lon: 24.25, depth: 10, t0: 0 }, [p("HA.ELEO"), p("HA.KARY"), p("HA.MRTH")], 2.1);
  eng.suspect({ lat: 38.7, lon: 23.25, depth: 10, t0: 2 }, [p("HA.ERTR"), p("HA.KARY"), p("HL.ATH")], 5.5);
  assert.equal(eng.doubts.length, 1);
  assert.ok(["HA.ELEO", "HA.MRTH", "HA.ERTR"].every(k => eng.doubts[0].keys.has(k)), [...eng.doubts[0].keys].join());
});

test("yalnız iki komşu istasyonda açık P varsa çevrelerine bakılır (Marmara M1,7)", () => {
  const t0 = 1797972948, look = rows => { const eng = motor(); eng.alive = () => true; eng.associate(readings(eng, t0, rows), t0 + 320); return eng.doubts.map(d => [d.sol.lat, d.sol.lon]); };
  assert.deepEqual(look([["NMR9", 0, 2, .92, 308], ["NMR8", 0, 4.1, .88, 15]]), [[INV["KO.NMR9"].lat, INV["KO.NMR9"].lon]]);
  assert.deepEqual(look([["NMR9", 0, 2, .92, 308], ["NMR8", 0, 14, .88, 15]]), []);                                                         // 21 km için çok geç
  assert.deepEqual(look([["NMR9", 0, 2, .92, 308], ["VANB", 0, 4.1, .88, 15]]), []);
  assert.deepEqual(look([["NMR9", 0, 2, .55, 7], ["NMR8", 0, 4.1, .52, 7]]), []);                                                           // ikisi de belirsiz
});

test("yalnız düşeyle zayıf görülen deprem 100 km yanlış yerde yayımlanmaz, yataylarla yerine oturur (Girit M3,6)", () => {
  const t0 = 1797807627.8, feed = load("girit"), s = new Sim(subset(feed));
  s.play(feed.filter(vertical).map(r => [t0 + 100, r]), t0 + 400);
  assert.deepEqual(s.log.map(l => [l[2].smaj, km(l[2], 34.36, 26)]), []);        // beş P, kuzeyde ve aynı yanda: konum 300 km belirsiz
  assert.ok(s.eng.wanted("noa", s.t)[0].length);
  const e = s.play(feed.filter(r => !vertical(r)).map(r => [s.t, r]), s.t + 40).at(-1);
  assert.ok(e, "yayımlanmadı"); assert.ok(km(e, 34.36, 26) < 15, `${km(e, 34.36, 26)} km`);
});

test("aynı anda 117 km arayla olan iki küçük deprem ayrı ayrı bulunur (Evia ve Néa Stíra)", () => {
  const t0 = 1797972330, eng = motor(); eng.alive = () => true;
  const evia = [["HL.LKR", 0, 13.2, .92, 34], ["HA.ATAL", 0, 13.2, .92, 16], ["HT.ACHL", 0, 14.9, .78, 3], ["HL.LKR", 1, 14.9, .69, 0], ["HA.ATAL", 1, 14.9, .98, 0], ["HA.MRKA", 0, 17.2, .7, 2], ["HA.PSAH", 0, 17.8, .4, 4], ["HA.AMPE", 0, 18.8, .74, 3]];
  const stira = [["HA.ELEO", 0, 9.4, .64, 26], ["HA.ELEO", 1, 10.7, .99, 0], ["HA.KARY", 0, 12.6, .87, 27], ["HA.KARY", 1, 16.1, .97, 0], ["HA.MRTH", 0, 13.5, .91, 10], ["HA.MRTH", 1, 18.2, .84, 0]];
  eng.alive = key => [...evia, ...stira].some(r => r[0] === key);
  eng.associate(readings(eng, t0, evia), t0 + 400); assert.equal(eng.events.length, 1);
  eng.associate(readings(eng, t0, stira), t0 + 410); assert.equal(eng.events.length, 2);
  assert.ok(km(eng.events[1].sol, 38.225, 24.28) < 5, `${km(eng.events[1].sol, 38.225, 24.28)} km`);
});

test("uzaktaki bozuk istasyon küçük depremi M5 yapmaz: yakındakilerin görmediği ölçüm sayılmaz (HT.NESN)", () => {
  const eng = motor(), magnitude = rows => { const ev = makeEvent({ t0: 0, lat: 38.771, lon: 23.106, depth: 15, dist: [] }, [], 4.8, 0); rows.forEach(([d, ml, cap], i) => ev.sta.set("X." + i, { stage: "S", final: true, n: 3, hp: 1, d, ml, ...cap != null && { cap } })); eng.measure(ev); return ev.ml[0]; };
  const unseen = [[11, null, .7], [16, null, .5], [29, null, .66], [39, null, 1.32], [42, null, 1.1], [52, null, 1.28]];
  near(magnitude([...unseen, [117, 5.2]]), 0.7, 0.3);
  near(magnitude([...unseen.slice(0, 3), [35, 1.6], [64, 1.74], [70, 1.5]]), 1.6, 0.1);                                                      // birkaç istasyonda sönük kalan gerçek deprem
  near(magnitude([[10, null, -1], [20, null, -1], [30, null, -1], [40, 5.1], [60, 5], [80, 5.3]]), 5.13, 0.05);                              // en yakın üç istasyon ölü
  near(magnitude([[60, null, 1.33], [110, 2.73], [150, null, 1.19]]), 1.2, 0.15);                                                       // tek istasyondaki gürültü patlaması, yalnız üç canlı istasyon varken (Yenice M0,9)
  near(magnitude([[20, 2.1], [70, null, 0.8], [90, null, 0.9]]), 2.1, 0.01);                                                            // çok daha uzaktakilerin görmemesi yakındaki ölçümü yalanlamaz
});

test("küçük depremde kaba moment tensörü büyüklüğün yerini almaz", () => {
  const ev = makeEvent(null, [], 1, 0), mt = (quality, mw) => ({ quality, mw, used: [1, 2, 3] });
  Object.assign(ev, { early: false, ml: [3.4, 0.3, 10], mt: mt("C", 3.9) });
  assert.deepEqual(magOf(ev).slice(0, 2), [3.4, "ML"]);
  ev.mt = mt("B", 3.6); assert.deepEqual(magOf(ev).slice(0, 2), [3.6, "Mw"]);
  ev.ml = [5, 0.3, 10]; ev.mt = mt("C", 5.4); assert.deepEqual(magOf(ev).slice(0, 2), [5.4, "Mw"]);
});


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
  for (const [k, ml] of [["A", 2.5], ["B", null], ["C", null]]) ev.sta.set(k, { stage: "S", final: true, d: 60, ml, n: 3 });
  ev.members = ["A", "B", "C"].map(k => pick(k, 0, 0, .8)).concat(pick("A", 1, 5, .6));
  assert.ok(!eng.felt(ev));
  ev.sta.get("C").n = 1; assert.ok(eng.felt(ev)); ev.sta.get("C").n = 3;        // yatay kaydı henüz gelmemiş istasyon "görmedi" sayılmaz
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
