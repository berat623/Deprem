/* JavaScript motoru: zayıf görülen, eksik ya da yanlış okunan depremler. Karşılıkları ve açıklamaları: tests/test_engine.py. Çalıştırma: node --test tests/motor */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Associator } from "../../deprem/web/motor/associate.js";
import { magOf, makeEvent } from "../../deprem/web/motor/engine.js";
import { SNR, chosen, ml, network, waAmplitude } from "../../deprem/web/motor/magnitude.js";
import { INV, Sim, TABLE, km, live, load, motor, near, record, subset, vertical } from "./ortak.mjs";

const readings = (eng, t0, rows) => rows.map(([k, ph, t, prob, snr]) => { const p = eng.pickAt(k.includes(".") ? k : "KO." + k, ph, t0 + t, prob, snr); eng.picksOf(p.key).push(p); return p; });

test("küçük deprem düşeylerle sezilir, istenen yataylarla yerine oturur (Germencik M1,6)", () => {
  const t0 = 1797953106, feed = load("germencik"), s = new Sim(subset(feed));
  s.play(feed.filter(vertical).map(r => [t0 + 390, r]), t0 + 395);
  assert.ok(s.log.length || s.eng.doubts.length); assert.ok(s.log.every(l => km(l[2], 37.86, 27.60) < 12));      // dört P'nin biri sönük: yayımlamaya yetmez, yatayları istemeye yeter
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
  const close = [[18, null, .94], [30, null, .81], [31, null, 1.22], [33, null, .93], [41, null, 1.13], [60, null, 1.52], [78, null, 1.23]];
  near(magnitude([...close, ...Array.from({ length: 80 }, (_, i) => [140 + 2 * i, null, 1.6 + i / 80])]), 0.95, 0.15);                      // Pérama M0,9: göremeyecek kadar uzaktakilerin sınırı sayılmaz
  const kea = [[48, null, 1.1], [50, null, 2.5], [58, null, 1.1], [62, null, 1.1], [63, null, 1.2], [64, null, 1.1]], noise = [[322, 2.82], [330, 2.6], [340, 2.7], [350, 2.9], [361, 2.5]];
  near(magnitude([...kea, ...noise]), 1.1, 0.15);                                                                                      // Kea M1,1: beş uzak istasyonun gürültüsü birbirini doğrulamış, listede M2,8 yazmıştı
  near(magnitude([[30, null, 0.7], [36, null, 1], [40, null, 0.7], [45, null, 1], [60, null, 1.2], [67, null, 1.2], [105, 1.9], [242, 2.6], [250, 2.5], [260, 2.4]]), 0.9, 0.2);         // Ayvacık M1: uzaktakiler, daha yakındaki gürültüyü destekleyemez
  near(magnitude([[230, 2.5], [260, 2.45], [300, null, 2.9]]), 2.48, 0.05);                                                             // yakınında istasyon olmayan gerçek deprem
  near(magnitude([[60, null, 2.9], [80, null, 3], [200, 2.3], [210, 2.25], [230, 2.35]]), 2.3, 0.05);                                   // yakındaki gürültülü istasyonların gevşek sınırı bu ölçümü yalanlamaz
});

test("uzaktaki çok sayıda istasyon büyüklüğü aşağı çekmez: en yakın on ikisi sayılır (Muradiye, Kandilli 3,3)", () => {
  const close = [[28, 3.5], [56, 3.2], [91, 3], [94, 2.9], [101, 3.4], [123, 3.1], [151, 3], [170, 3.4], [190, 3]], far = [2.8, 2.5, 2.7, 2.8, 2.7, 2.6, 2.5, 2.8, 2.8, 2.4].map((m, i) => [205 + 9 * i, m]);
  const [m, , n] = network([...far, ...close]);
  near(m, 3.05, 0.05); assert.equal(n, 12);
});

test("uzaklık azalımı ölçülen kadardır: aynı deprem 80 km'de de 300 km'de de aynı büyüklüğü verir", () => {
  for (const [r, drop] of [[185, -0.75], [240, -1.11], [300, -1.29], [365, -1.58]]) near(ml(10 ** drop, r), ml(1, 80), 0.16, `${r} km`);        // KOERI'nin aynı depremde okuduğu genlikler: 80 km'dekine göre ortanca log10 fark (ISC bülteni 2024, 21 deprem)
  near(ml(1, 100), 3, 1e-9);
});

test("istasyonun zemin düzeltmesi büyüklüğe eklenir; düzeltmesi bilinenin sözü daha ağırdır", () => {
  const feed = load("elazig"), all = subset(feed), run = calibration => { const s = new Sim(all, { calibration }); s.play(feed.map(r => live(r)), 1797417938.7 + 60); return s.eng.events[0]; };
  const plain = run({}), [key, row] = [...plain.sta].find(([, r]) => r.stage === "S" && r.ml !== null), fixed = run({ stations: { [key]: { ml: 0.4 } } }).sta.get(key);
  near(fixed.ml, row.ml + 0.4, 0.02); assert.ok(fixed.err < row.err, `${fixed.err} ${row.err}`);
  near(network([[50, 3, 0.17], [60, 3.4, 0.3]])[0], 3.1, 0.03);
});

test("süzgecin ilk sarsıntısı gürültü sayılmaz: deniz dalgaları üstünde açıkça görünen S ölçülür", () => {
  const x = Float64Array.from({ length: 5000 }, (_, i) => 1e-6 * Math.sin(Math.PI / 2 * i / 100) + (i > 3000 && i < 3300 ? 4e-7 * Math.sin(6 * Math.PI * i / 100) : 0));
  for (const hp of [0.5, 1]) assert.ok(waAmplitude([x, x, x], "vel", 2000, 2900, 4000, hp, [true, true, true])[1] > SNR, `hp ${hp}`);
});

test("küçük depremde kaba moment tensörü büyüklüğün yerini almaz", () => {
  const ev = makeEvent(null, [], 1, 0), mt = (quality, mw) => ({ quality, mw, used: [1, 2, 3] });
  Object.assign(ev, { early: false, ml: [3.4, 0.3, 10], mt: mt("C", 3.9) });
  assert.deepEqual(magOf(ev).slice(0, 2), [3.4, "ML"]);
  ev.mt = mt("B", 3.6); assert.deepEqual(magOf(ev).slice(0, 2), [3.6, "Mw"]);
  ev.ml = [5, 0.3, 10]; ev.mt = mt("C", 5.4); assert.deepEqual(magOf(ev).slice(0, 2), [5.4, "Mw"]);
});


test("iki S−P farkı, yalnız P gören çok istasyondan ağır basar", () => {
  const t0 = 1797859988, seen = new Set("CLDR VANB AGRB AKDM MLAZ TASB GURO KARS CUKT KOPR".split(" ").map(k => "KO." + k)), eng = motor(INV, { calibration: {} });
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
  ev.sol = { t0: 0, dist: [60, 60, 60, 60] };
  for (const [k, ml] of [["A", 2.5], ["B", null], ["C", null]]) ev.sta.set(k, { stage: "S", final: true, d: 60, ml, n: 3 });
  ev.members = ["A", "B", "C"].map(k => pick(k, 0, 0, .8)).concat(pick("A", 1, 5, .6));
  assert.ok(!eng.felt(ev));
  ev.sta.get("C").n = 1; assert.ok(eng.felt(ev)); ev.sta.get("C").n = 3;        // yatay kaydı henüz gelmemiş istasyon "görmedi" sayılmaz
  ev.members.push(pick("B", 1, 9, .64)); assert.ok(eng.felt(ev));
});

test("büyüklüğünün görülemeyeceği uzaklıkta okunan deprem yayımlanmaz: veri yeni başlarken yakın istasyonların sustuğu bilinmez (sahte M1,9)", () => {
  const log = [], eng = motor(INV, { clock: () => 1000, notify: kind => log.push(kind) }), far = [201, 258, 283, 320, 324, 345];
  const shown = (mag, dist, q = 1.4) => {
    const zero = dist.map(() => 0), sol = { t0: 900, lat: 36.78, lon: 39.77, depth: 10, fixed: false, zerr: 5, smaj: 20, smin: 9, saz: 0, gap: 200, dmin: dist[0], rms: 0.5, dist, az: zero, res: zero };
    const members = Object.keys(INV).slice(0, dist.length).map(key => ({ key, ph: 0, t: 950, prob: 0.5, snr: 6, ev: null }));
    log.length = 0; eng.publish(Object.assign(makeEvent(sol, members, q, 950), { ml: [mag, 0.3, 4] }), 1000);
    return log.includes("event");
  };
  assert.ok(!shown(1.9, far));
  assert.ok(shown(3.5, far)); assert.ok(shown(1.9, far, 5)); assert.ok(shown(1.9, [102, 123, 150, 191, 203, 213, 226]));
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
test("kasaba zeminindeki ivmeölçerler büyüklüğü şişirmez: üç hızölçer varken alınmazlar", () => {
  const row = (d, ml, town = false) => ({ d, ml, town, stage: "S", stray: false }), town = [row(42, 3.9, true), row(42, 4, true), row(52, 3.7, true), row(54, 4, true)], rock = [row(60, 3.2), row(80, 3.1), row(120, 3.3)];
  near(network(chosen([...town, ...rock]))[0], 3.2, 0.05); assert.equal(chosen([...town, ...rock.slice(0, 2)]).length, 6);
  assert.equal(chosen([...town, ...[210, 230, 260].map(d => row(d, 2.8))]).length, 7); assert.deepEqual(chosen([{ ...row(50, 3), stage: "P" }, row(60, null), { ...row(70, 3), stray: true }]), []);
  const feed = load("elazig"), all = subset(feed), run = inv => { const s = new Sim(inv); s.play(feed.map(r => live(r)), 1797417938.7 + 60); return s.eng.events[0].sta; }, before = run(all), key = [...before.keys()][0], { vel, ...rest } = all[key];
  assert.equal(before.get(key).town, false); assert.equal(run({ ...all, [key]: { ...rest, acc: { ...vel, T0: 0 } } }).get(key).town, true);                    // aynı kayıt, yalnız ivmeölçeri olan istasyondan
  assert.equal(run({ ...all, [key]: { ...rest, vel: { ...vel, codes: vel.codes.slice(0, 1), sens: vel.sens.slice(0, 1), az: [0] } } }).get(key).town, true);        // okuldaki tek düşeyli istasyon
});
test("ivmeölçerin ve okuldaki tek düşeyli istasyonun susması depreme karşı kanıt sayılmaz", () => {
  const vel = codes => ({ lat: 39, lon: 27, vel: { codes } });
  assert.deepEqual(new Associator({ "A.A": vel(["HHZ", "HHN", "HHE"]), "B.B": vel(["EHZ"]), "C.C": { lat: 39, lon: 27, acc: { codes: ["HNZ", "HNN", "HNE"] } } }, TABLE).sensitive, [true, false, false]);
});
