/* Motorun kendi depremlerinden öğrenmesi: istasyon gecikmeleri ve depremlerin yoğunlaştığı yerler (deprem/web/motor/learn.js). Çalıştırma: node --test tests/motor/ */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Associator } from "../../deprem/web/motor/associate.js";
import { REV, makeEvent } from "../../deprem/web/motor/engine.js";
import { RAD, azimuth, dist } from "../../deprem/web/motor/geo.js";
import { Learner } from "../../deprem/web/motor/learn.js";
import { sigma } from "../../deprem/web/motor/locate.js";
import { Service } from "../../deprem/web/motor/service.js";
import { Memory } from "../../deprem/web/motor/store.js";
import { P, SG, lookup } from "../../deprem/web/motor/ttimes.js";
import { CALIBRATION, INV, PICKER, PLACES, TABLE, km, motor, near } from "./ortak.mjs";

const T0 = 1797859988, VAN = { lat: 38.9, lon: 43.5 }, AROUND = Object.keys(INV).filter(k => INV[k].vel?.codes.length === 3 && dist(VAN.lat, VAN.lon, INV[k].lat, INV[k].lon) < 260);
/* İstasyonların modele göre gecikmesi (s). late: tek istasyon; crust: doğuda yavaş, batıda hızlı kabuk */
const late = by => key => key === "KO.AKDM" ? by : 0;
const crust = (key, ph) => (ph ? 1.7 : 1) * 1.1 * Math.sin(azimuth(VAN.lat, VAN.lon, INV[key].lat, INV[key].lon) * RAD);
const arrival = (e, key, ph) => e.t0 + lookup(TABLE, dist(e.lat, e.lon, INV[key].lat, INV[key].lon), e.depth, ph ? SG : P);
/* Yeri kesin bilinen, kapanmış bir deprem (engine.view biçiminde) */
function quake(lat, lon, delay = crust, more = {}) {
  const e = { id: `${lat}${lon}`, t0: T0, lat, lon, depth: 10, nsta: AROUND.length, npick: 2 * AROUND.length, gap: 60, dmin: 12, rms: 0.3, smaj: 2, mag: 2.5, ...more };
  return { ...e, stations: AROUND.map(key => ({ key, lat: INV[key].lat, lon: INV[key].lon, d: dist(lat, lon, INV[key].lat, INV[key].lon), p: arrival(e, key, 0) + delay(key, 0), pprob: 0.9, s: arrival(e, key, 1) + delay(key, 1), sprob: 0.8 })) };
}
const swarm = (n, make) => Array.from({ length: n }, (_, i) => make(VAN.lat + 0.04 * (i % 3 - 1), VAN.lon + 0.05 * (i % 4 - 1.5), i));
const taught = events => { const l = new Learner(TABLE); for (const e of events) l.add(e); return l; };
const picks = (e, keys, delay = crust) => keys.map((key, id) => ({ id, key, ph: 0, t: arrival(e, key, 0) + delay(key, 0), prob: 0.9, snr: 20, ev: null }));

test("başlangıç kalibrasyonu hemen kullanılır; bilinmeyen yolun okumasına daha geniş pay verilir", () => {
  const l = new Learner(TABLE, { stations: { "KO.AKDM": { p: [77087, 90, 5, 60050, 0, 5], s: [77087, 150, 5] } } }), at = [VAN.lat, VAN.lon];       // hücre: 38,5–39 K, 43,5–44 D
  near(l.delay("KO.AKDM", 0, ...at), 0.85, 0.1); near(l.delay("KO.AKDM", 1, ...at), 1.45, 0.1); assert.equal(l.delay("KO.VANB", 0, ...at), 0);
  assert.ok(l.path("KO.AKDM", 0, ...at)[1] < 0.35 && l.path("KO.AKDM", 0, 37, 29)[1] > 0.95 && l.path("KO.VANB", 0, ...at)[1] === 1);
  assert.ok(sigma(50, 0, 1) > 1.4 * sigma(50, 0, 0.1));
});

test("istasyonlar uzaksa derinliği yörenin depremleri, tepede istasyon varsa okumalar belirler", () => {
  const quakes = Array.from({ length: 40 }, (_, i) => [3870 + i % 9, 4340 + i % 7, 14 + i % 3]).flat(), known = new Learner(TABLE, { quakes }), e = { t0: T0, lat: 38.55, lon: 43.42, depth: 6 }, d = k => dist(e.lat, e.lon, INV[k].lat, INV[k].lon);
  const solve = (keys, noise) => { const p = keys.flatMap((key, i) => [0, 1].map(ph => ({ id: 2 * i + ph, key, ph, t: arrival(e, key, ph) + noise(i, ph), prob: 0.9, snr: 20, ev: null }))); return [new Learner(TABLE), known].map(l => new Associator(INV, TABLE, l).solve(p, [38.6, 43.3])); };
  const far = AROUND.filter(k => d(k) > 60).sort((a, b) => d(a) - d(b)).slice(0, 5), [plain, tied] = solve(far, (i, ph) => (i % 2 ? 0.25 : -0.25) * (1 + ph));
  near(tied.depth, 15, 3, "uzak istasyonlar"); assert.ok(Math.abs(plain.depth - 15) > 4, `bilgisiz ${plain.depth}`);
  assert.ok(d("KO.VANB") < 8); for (const s of solve(AROUND, () => 0)) near(s.depth, 6, 1.5, "tepede istasyon");
});

test("derinlik dağılımına yalnız tepesinde istasyon olan ya da moment tensörü çözülen depremler katılır", () => {
  const count = more => { const l = new Learner(TABLE); l.add(quake(VAN.lat, VAN.lon, () => 0, { zerr: 1, ...more })); return l.quakes.length / 3; };
  assert.deepEqual([count({ dmin: 6 }), count({ dmin: 30 }), count({ dmin: 14, depth: 20 }), count({ dmin: 6, zerr: 5 })], [1, 0, 1, 0]);
  assert.deepEqual(["A", "B", "C"].map(quality => count({ dmin: 30, mech: [{ kind: "mt", quality }] })), [1, 1, 0]); assert.equal(count({ dmin: 30, mech: [{ kind: "fm", quality: "A" }] }), 0);
  assert.equal(count({ dmin: 6, twin: "b" }), 0, "ikizlerin okumaları karışıktır");
});

test("yinelenen gecikme öğrenilir ve yalnız o bölgenin depremlerinde geçerlidir", () => {
  const l = new Learner(TABLE, { stations: { "KO.AKDM": { p: [77087, 30, 1] } } }), WEST = [38.6, 42.2], at = [VAN.lat, VAN.lon];
  for (const e of swarm(12, (a, b) => quake(a, b, late(1.2)))) l.add(e);
  for (const e of swarm(12, (a, b) => quake(a + WEST[0] - VAN.lat, b + WEST[1] - VAN.lon, late(-0.6)))) l.add(e);
  near(l.delay("KO.AKDM", 0, ...at), 1.2, 0.2, "Van");
  near(l.delay("KO.AKDM", 0, ...WEST), -0.6, 0.35, "110 km batısı: komşu bölge de biraz ağır basar");
  const mean = l.delay("KO.AKDM", 0);
  assert.ok(mean > -0.3 && mean < 0.9, `yeri bilinmeyen kaynakta ikisinin arası: ${mean}`);
  near(l.delay("KO.VANB", 0, ...at), 0, 0.02, "gecikmesiz istasyon");
});

test("kötü çözülmüş depremden ve yanlış okumadan öğrenilmez", () => {
  const learnt = (by, more, prob = 0.9) => taught(swarm(6, (a, b) => { const e = quake(a, b, late(by), more); for (const r of e.stations) r.pprob = prob; return e; })).delay("KO.AKDM", 0, VAN.lat, VAN.lon);
  assert.ok(learnt(0.9) > 0.6, "iyi çözülmüş deprem öğretir");
  for (const bad of [{ gap: 230 }, { nsta: 6 }, { dmin: 90 }, { rms: 1.3 }]) assert.equal(learnt(0.9, bad), 0, JSON.stringify(bad));
  assert.equal(learnt(6), 0, "6 s'lik sapma başka bir dalgadır");
  assert.equal(learnt(0.9, {}, 0.3), 0, "güvensiz okuma");
});

test("öğrenen motor ilk beş okumayla depremi yerine koyar", () => {
  const e = { t0: T0, lat: 38.95, lon: 43.45, depth: 10 }, west = AROUND.filter(k => INV[k].lon < 43.2).sort((a, b) => arrival(e, a, 0) - arrival(e, b, 0)).slice(0, 5), p = picks(e, west);
  const off = learned => { const s = new Associator(INV, TABLE, learned).solve(p, [39.3, 42.6], 10); return km(s, e.lat, e.lon); };
  const before = off(new Learner(TABLE)), after = off(taught(swarm(12, (a, b) => quake(a, b))));
  assert.ok(before > 5, `öğrenmeden ${before.toFixed(1)} km`);
  assert.ok(after < 2, `öğrenince ${after.toFixed(1)} km (önce ${before.toFixed(1)})`);
});

test("az okumalı deprem, depremlerin yoğunlaştığı yere yakın aranır; çok okumalı deprem yerinde kalır", () => {
  const l = taught(swarm(20, (a, b) => quake(a, b, () => 0))), blank = new Learner(TABLE);
  const e = { t0: T0, lat: 38.92, lon: 43.52, depth: 10 }, far = AROUND.filter(k => INV[k].lon < 42.3).sort((a, b) => arrival(e, a, 0) - arrival(e, b, 0)).slice(0, 4);
  const shaky = picks(e, far, key => [0.25, -0.25, 0.2, -0.2][far.indexOf(key)]), solve = (learned, p) => new Associator(INV, TABLE, learned).solve(p, [38.9, 42.9], 10);
  const [before, after] = [blank, l].map(v => km(solve(v, shaky), e.lat, e.lon));
  assert.ok(before > 12 && after < 0.6 * before, `${before.toFixed(1)} → ${after.toFixed(1)} km`);
  const lone = { t0: T0, lat: 38.45, lon: 43.0, depth: 10 }, sure = picks(lone, AROUND, () => 0);
  assert.ok(km(solve(l, sure), lone.lat, lone.lon) < 1, "iyi kaydedilmiş deprem yoğunluğa çekilmez");
  const [a, b] = [blank, l].map(v => solve(v, shaky).smaj);
  near(a, b, 0.35 * a, "belirsizlik yalnız okumalardan hesaplanır");
});

test("yoğunluk haritası Python motorundakiyle aynıdır", () => {
  /* Aynı sayılar tests/test_learn.py'de: iki motor aynı yeri kayırmalı */
  const l = taught([{ ...quake(38.9, 43.5), t0: T0 - 60 * 86400 }, quake(38.95, 43.6)]);
  [[38.9, 43.5, -0.308], [38.9, 43, 1.083], [36, 30, 1.204]].forEach(([a, b, v]) => near(l.pull(a, b), v, 0.002, `${a} ${b}`));
});

test("kapanan deprem motora öğretilir; yeniden açılışta kayıtlı depremlerden bir kez daha öğrenilir", () => {
  const eng = motor(INV, { calibration: {}, clock: () => T0 + 1600 }), e = quake(VAN.lat, VAN.lon), members = AROUND.flatMap((key, i) => [0, 1].map(ph => ({ id: 2 * i + ph, key, ph, t: arrival(e, key, ph) + late(0.8)(key), prob: 0.9, snr: 20, ev: null })));
  const ev = makeEvent(eng.assoc.solve(members, [VAN.lat, VAN.lon], 10), members, 5, T0 + 60);
  Object.assign(ev, { id: "1", shown: "x", checked: T0 + 1600, ml: [2.5, 0.1, 5], first: { delay: 60 } });
  eng.events.push(ev);
  eng.review(ev, T0 + 1600);
  assert.equal(eng.events.length, 0);
  assert.ok(eng.learned.delay("KO.AKDM", 0, VAN.lat, VAN.lon) > 0.15, "kapanan depremden öğrendi");

  const store = new Memory(), full = e => ({ ...e, rev: REV, npick: 40, place: { name: "Van", near: "" }, first: { delay: 60 }, mech: [], ml: { value: 2.5, err: 0.1, n: 5 } });
  swarm(50, (a, b, i) => store.save(full({ ...quake(a, b), id: `g${i}`, t0: T0 - 86400 + 60 * i, stations: quake(a, b, late(0.8)).stations.map(r => ({ ...r, p: r.p - 86400 + 60 * i, s: r.s - 86400 + 60 * i })) })));
  store.save(full({ ...quake(VAN.lat, VAN.lon, () => 9), id: "süren", t0: T0 - 300 }));            // henüz kapanmadı: kapanınca öğretilecek
  const s = new Service({ inv: INV, places: PLACES, picker: PICKER, table: TABLE, store, clock: () => T0 }), told = [], add = s.engine.learned.add.bind(s.engine.learned);
  s.engine.learned.add = e => { told.push(e.id); return add(e); };
  let turns = 0;
  while (s.recall()) turns++;
  assert.deepEqual([told.length, new Set(told).size, told[0], told.at(-1)], [50, 50, "g0", "g49"]);
  assert.ok(turns > 1 && turns < 20, `${turns} dilim: açılışta motor beklemez`);
  near(s.engine.learned.delay("KO.AKDM", 0, VAN.lat, VAN.lon), 0.8, 0.1);
  store.between = () => assert.fail("geçmiş bitince veri tabanı boşuna okunmaz");
  assert.equal(s.recall(), false);
});

test("iki istasyonun P ve S'si açıksa zayıf bir üçüncüyle deprem sayılır (24.12.2026 Muradiye M1,7 ve M1,8)", () => {
  for (const seen of [[["CLDR", 0, 5.4, 0.92, 67], ["CLDR", 1, 9.7, 0.85, 0], ["VANB", 0, 11.3, 0.41, 3], ["AGRB", 0, 16.4, 0.85, 22], ["AGRB", 1, 28.9, 0.75, 0]],
    [["CLDR", 0, 3, 0.98, 43], ["CLDR", 1, 7.4, 0.87, 0], ["AKDM", 0, 14.7, 0.38, 5], ["AGRB", 0, 14.7, 0.96, 22], ["AGRB", 1, 26.6, 0.73, 0]]]) {
    const picks = seen.map(([k, ph, t, prob, snr], id) => ({ id, key: `KO.${k}`, ph, t: T0 + t, prob, snr, ev: null })), keys = new Set(picks.map(p => p.key)), a = new Associator(INV, TABLE, new Learner(TABLE, CALIBRATION)), run = () => a.run(picks, k => keys.has(k));
    const [[s]] = run();
    assert.ok(dist(s.lat, s.lon, 38.97, 43.69) < 25);
    for (const p of picks) p.prob = Math.min(p.prob, 0.55);                     // açık değilse rastlantı olabilir
    assert.equal(run().length, 0);
  }
});

test("saklanan deprem bugünkü modelle yeniden çözülür; kimliği, ölçümleri ve nitelikli moment tensörü aynı kalır", () => {
  const eng = motor(INV, { calibration: { stations: { "KO.AKDM": { ml: 0.4 } } }, clock: () => T0 + 1600 }), e = quake(VAN.lat, VAN.lon), members = AROUND.flatMap((key, i) => [0, 1].map(ph => ({ id: 2 * i + ph, key, ph, t: arrival(e, key, ph), prob: 0.9, snr: 20, ev: null })));
  const ev = makeEvent(eng.assoc.solve(members, [VAN.lat, VAN.lon]), members, 5, T0 + 60), first = { delay: 60 };
  Object.assign(ev, { id: "1", ml: [2.5, 0.1, 5], first });
  const past = { ...eng.view(ev, "kesin"), rev: undefined, depth: 25, lat: VAN.lat + 0.1, mech: [{ kind: "mt", quality: "B", curve: [[2, 50], [10, 60], [20, 50]] }, { kind: "fm", quality: "B" }] };
  for (const r of past.stations) r.ml = 2.7;
  const now = eng.revise(past);
  near(now.depth, e.depth, 2); assert.ok(km(now, VAN.lat, VAN.lon) < 2); assert.deepEqual([now.id, now.first, now.mech, now.status], ["1", first, past.mech.slice(0, 1), "kesin"]);                      // eski yöntemin ilk hareket çözümü kalkar
  assert.ok(now.stations.every(r => r.ml === 2.7)); assert.deepEqual([now.mag, now.ml], [2.5, past.ml]);
  assert.equal(now.rev, REV); assert.equal(eng.view(ev).rev, REV);
  assert.equal(eng.revise({ ...past, magtype: "Mw", mag: 4.1 }).mag, 4.1); assert.deepEqual(eng.revise({ ...past, twin: "2" }), { ...past, twin: "2", rev: REV });
});
test("yeniden çözülen depremin büyüklüğü olduğu gibi kalır; P'den kestirim ölçüm gibi saklanmışsa son yayımlanan alınır", () => {
  const eng = motor(INV, { calibration: {}, clock: () => T0 + 1600 }), past = full(eng, "1", T0, { mag: 2.9, magtype: "ML", ml: { value: 2.95, err: 0.2, n: 4 } }), got = (more, ...history) => { const { mag, magtype, ml } = eng.revise({ ...past, ...more, history }); return [mag, magtype, ml.value]; };
  assert.deepEqual(got({}), [2.9, "ML", 2.95]);                                 // yuvarlanmış değer bir daha yuvarlanmaz
  assert.deepEqual(got({}, { mag: 2.3, type: "ML" }), [2.9, "ML", 2.95]);       // bozuk bir istasyonun aşağı çektiği ara değer geri gelmez (22.12.2026 Dmanisi)
  assert.deepEqual(got({}, { mag: 3, type: "MLp" }, { mag: 1.21, type: "ML" }), [1.2, "ML", 1.21]);
  assert.deepEqual(got({ mag: 4.8, magtype: "Mw", ml: { value: 5.9, err: 0.1, n: 12 } }, { mag: 5.9, type: "ML" }, { mag: 4.8, type: "Mw" }), [4.8, "Mw", 5.9]);
});
test("S'nin eski tanımıyla okunmuş depremler öğretilirken S'leri yeni tanıma kaydırılır; yalnız okuma tanımı değiştiyse deprem yeniden çözülmez", () => {
  const delay = rev => { const store = new Memory(), told = motor(INV, { calibration: {}, clock: () => T0 }); for (let i = 0; i < 40; i++) store.save(full(told, `g${i}`, T0 - 80000 + 60 * i, { rev, gap: 90, dmin: 10, nsta: 9 }));
    const s = new Service({ inv: INV, places: PLACES, picker: PICKER, table: TABLE, store, clock: () => T0, warn: assert.fail }); s.engine.revise = () => assert.fail("yeniden çözülmez"); while (s.recall()); return [0, 1].map(ph => s.engine.learned.delay("KO.AKDM", ph, VAN.lat, VAN.lon)); };
  const [p, s] = delay(3), [q, r] = delay(REV);
  near(p, q, 0.01); near(s - r, -0.28, 0.06);
});
/* eng'in çözdüğü, kaydedilmiş tam bir deprem */
const full = (eng, id, t0, more) => { const e = quake(VAN.lat, VAN.lon), members = AROUND.flatMap((key, i) => [0, 1].map(ph => ({ id: 2 * i + ph, key, ph, t: arrival(e, key, ph) + t0 - T0, prob: 0.9, snr: 20, ev: null }))), ev = makeEvent(eng.assoc.solve(members, [VAN.lat, VAN.lon]), members, 5, t0 + 60); Object.assign(ev, { id, ml: [2.5, 0.1, 5], first: { delay: 60 } }); return { ...eng.view(ev, "kesin"), ...more }; };

test("eski çözümler açılışta birer birer yenilenir, kaydedilir ve öğretilir; bozuk kayıt ötekileri durdurmaz", () => {
  const store = new Memory(), eng = motor(INV, { calibration: {}, clock: () => T0 }), sent = [];
  store.save(full(eng, "eski", T0 - 9000, { rev: undefined, depth: 30 })); store.save({ ...full(eng, "bozuk", T0 - 8000, { rev: undefined }), stations: null }); store.save(full(eng, "yeni", T0 - 7000, { depth: 31 }));
  const s = new Service({ inv: INV, places: PLACES, picker: PICKER, table: TABLE, store, clock: () => T0, warn: () => {}, send: m => sent.push(m) }), told = [], add = s.engine.learned.add.bind(s.engine.learned);
  s.engine.learned.add = e => { told.push(e.id); add(e); };
  let turns = 0;
  while (s.recall()) turns++;
  assert.deepEqual([told, turns], [["eski", "yeni"], 3]);
  near(store.get("eski").depth, quake(VAN.lat, VAN.lon).depth, 2); assert.equal(store.get("yeni").depth, 31);                                    // bugünkü sürümle çözülmüşe dokunulmaz
  assert.deepEqual(sent.map(m => [m.type, m.event.id]), [["event", "eski"]]);
});

test("yeri belirlenemeyen deprem yayımlanmaz, eskiden yayımlanmışsa açılışta geri çekilir: bütün istasyonları bir yanda (22.12.2026, Shabla M2,8, ±425 km)", () => {
  const store = new Memory(), sent = [], t0 = T0 - 9000, read = [["CTYL", 38.38, .91, 65.04, .38], ["KLYT", 37.53, .75], ["BGKT", 37.75, .55], ["SLVT", 36.43, .89, 64.61, .83], ["KAVV", 39, .75], ["ISK", 41.53, .4]];
  const stations = read.map(([k, p, pprob, s, sprob]) => { const { lat, lon } = INV[`KO.${k}`]; return { key: `KO.${k}`, lat, lon, d: dist(43.46, 29.01, lat, lon), p: t0 + p, pprob, ...s && { s: t0 + s, sprob } }; });
  store.save({ ...full(motor(INV, { calibration: {}, clock: () => T0 }), "sahte", t0, { rev: undefined }), lat: 43.46, lon: 29.01, stations });
  const s = new Service({ inv: INV, places: PLACES, picker: PICKER, table: TABLE, calibration: CALIBRATION, store, clock: () => T0, warn: assert.fail, send: m => sent.push(m) });
  const read8 = stations.flatMap((r, i) => [["p", 0], ["s", 1]].filter(([c]) => r[c]).map(([c, ph]) => ({ id: 2 * i + ph, key: r.key, ph, t: r[c], prob: r[c + "prob"], snr: 20, ev: null }))), a = s.engine.assoc; assert.equal(a.check(a.solve(read8, [43.46, 29.01]), read8, k => stations.some(r => r.key === k)), 0);
  while (s.recall());
  assert.ok(!store.get("sahte")); assert.deepEqual(sent, [{ type: "cancel", id: "sahte" }]);
});

test("açılışta yeniden çözülen depremin raporu da yenilenir, yeni hak edeninki hazırlanır; oluş zamanı kayan deprem aradakini atlatmaz", async () => {
  const store = new Memory(), eng = motor(INV, { calibration: {}, clock: () => T0 }), old = { rev: undefined }, printed = [], FM = { kind: "fm", quality: "B", style: "Ters", planes: [[0, 45, 90], [180, 45, 90]] }, MT = { ...FM, kind: "mt", curve: [[5, 50], [10, 60], [15, 50]] };
  store.save({ ...full(eng, "a", T0 - 9000, old), t0: T0 - 9001.5, mag: 3.4, mech: [FM] }); store.saveReport("a", { name: "eski.pdf", data: Uint8Array.of(9) }, T0 - 4000);
  store.save({ ...full(eng, "b", T0 - 9000.6, old), t0: T0 - 9000.6 });
  store.save({ ...full(eng, "c", T0 - 8000, old), mag: 3.2 });
  const s = new Service({ inv: INV, places: PLACES, picker: PICKER, table: TABLE, store, clock: () => T0, warn: assert.fail, format: T0 - 5000, print: async e => { printed.push(e.id); return { name: e.id, data: Uint8Array.of(1) }; } }), solve = s.engine.revise.bind(s.engine);
  s.engine.revise = e => ({ ...solve(e), ...e.id === "c" && { mech: [MT] } });  // yeniden çözümde fay düzlemi de bulunuyor
  while (s.recall());
  for (let i = 0; i < 4; i++) await s.prints();
  assert.deepEqual(["a", "b", "c"].map(id => store.get(id).rev), [REV, REV, REV]); assert.deepEqual(printed, ["c"]); assert.equal(store.report("a"), null); assert.ok(store.report("c"));
});
