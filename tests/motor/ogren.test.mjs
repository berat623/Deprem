/* Motorun kendi depremlerinden öğrenmesi: istasyon gecikmeleri ve depremlerin yoğunlaştığı yerler (deprem/web/motor/learn.js). Çalıştırma: node --test tests/motor/ */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Associator } from "../../deprem/web/motor/associate.js";
import { makeEvent } from "../../deprem/web/motor/engine.js";
import { RAD, azimuth, dist } from "../../deprem/web/motor/geo.js";
import { Learner } from "../../deprem/web/motor/learn.js";
import { Service } from "../../deprem/web/motor/service.js";
import { Memory } from "../../deprem/web/motor/store.js";
import { P, SG, lookup } from "../../deprem/web/motor/ttimes.js";
import { DELAYS, INV, PICKER, PLACES, TABLE, km, motor, near } from "./ortak.mjs";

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

test("yinelenen gecikme öğrenilir ve yalnız o bölgenin depremlerinde geçerlidir", () => {
  const l = new Learner(TABLE, { "KO.AKDM": [0.3, 0.5] }), WEST = [38.6, 42.2], at = [VAN.lat, VAN.lon];
  near(l.delay("KO.AKDM", 0, ...at), 0.3, 1e-9, "öğrenmeden");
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
  const eng = motor(INV, { delays: {}, clock: () => T0 + 1600 }), e = quake(VAN.lat, VAN.lon), members = AROUND.flatMap((key, i) => [0, 1].map(ph => ({ id: 2 * i + ph, key, ph, t: arrival(e, key, ph) + late(0.8)(key), prob: 0.9, snr: 20, ev: null })));
  const ev = makeEvent(eng.assoc.solve(members, [VAN.lat, VAN.lon], 10), members, 5, T0 + 60);
  Object.assign(ev, { id: "1", shown: "x", checked: T0 + 1600, ml: [2.5, 0.1, 5], first: { delay: 60 } });
  eng.events.push(ev);
  eng.review(ev, T0 + 1600);
  assert.equal(eng.events.length, 0);
  assert.ok(eng.learned.delay("KO.AKDM", 0, VAN.lat, VAN.lon) > 0.15, "kapanan depremden öğrendi");

  const store = new Memory(), full = e => ({ ...e, npick: 40, place: { name: "Van", near: "" }, first: { delay: 60 }, mech: [], ml: { value: 2.5, err: 0.1, n: 5 } });
  swarm(50, (a, b, i) => store.save(full({ ...quake(a, b), id: `g${i}`, t0: T0 - 86400 + 60 * i, stations: quake(a, b, late(0.8)).stations.map(r => ({ ...r, p: r.p - 86400 + 60 * i, s: r.s - 86400 + 60 * i })) })));
  store.save(full({ ...quake(VAN.lat, VAN.lon, () => 9), id: "süren", t0: T0 - 300 }));            // henüz kapanmadı: kapanınca öğretilecek
  const s = new Service({ inv: INV, delays: {}, places: PLACES, picker: PICKER, table: TABLE, store, clock: () => T0 }), told = [], add = s.engine.learned.add.bind(s.engine.learned);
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
    const picks = seen.map(([k, ph, t, prob, snr], id) => ({ id, key: `KO.${k}`, ph, t: T0 + t, prob, snr, ev: null })), keys = new Set(picks.map(p => p.key)), a = new Associator(INV, TABLE, new Learner(TABLE, DELAYS)), run = () => a.run(picks, k => keys.has(k));
    const [[s]] = run();
    assert.ok(dist(s.lat, s.lon, 38.97, 43.69) < 25);
    for (const p of picks) p.prob = Math.min(p.prob, 0.55);                     // açık değilse rastlantı olabilir
    assert.equal(run().length, 0);
  }
});
