/* Büyük depremler: tavana vuran kayıtlar, dakikalarca süren dalga, noktasal olmayan kırık. Beklentiler 6 Şubat 2023 depremlerinin (M7,8 ve M7,5) kayıtlarının motora oynatılmasından */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Archive } from "../../deprem/web/motor/archive.js";
import { makeEvent } from "../../deprem/web/motor/engine.js";
import { dist } from "../../deprem/web/motor/geo.js";
import { overall } from "../../deprem/web/motor/magnitude.js";
import { kagan } from "../../deprem/web/motor/mechanism.js";
import { P, SG, lookup } from "../../deprem/web/motor/ttimes.js";
import { INV, PICKER, TABLE, inverted, motor, near, record, synthetic } from "./ortak.mjs";

const AT = { lat: 37.2, lon: 37, depth: 10, t0: 1.79e9, dist: [], az: [], toff: [], res: [], smaj: 3, smin: 2, saz: 0, gap: 90, dmin: 20, rms: 0.3, zerr: 3 }, RAIL = { KO: 5.23e6, GE: 8.24e6 }, W = 6 * Math.PI;
const away = key => dist(AT.lat, AT.lon, INV[key].lat, INV[key].lon), when = (key, c) => AT.t0 + lookup(TABLE, away(key), AT.depth, c);
/* Bu büyüklükteki depremin istasyondaki 3 Hz'lik kaydı: S'den sonra tam, P'den sonra dörtte bir genlikte; aygıtın tavanını aşan yer kesilir. next: [büyüklük, gecikme], aynı yerde ardından gelen */
function shake(eng, key, mag, kind = "vel", gain = 1, next = null) {
  const s = INV[key][kind], [net, sta] = key.split("."), r = Math.hypot(away(key), AT.depth), [tp, ts] = [P, SG].map(c => when(key, c)), from = Math.floor(tp - 40), rail = RAIL[net];
  const amp = 10 ** (mag - 6 - 1.11 * Math.log10(r / 100) - 0.0027 * (r - 100)) / 2080 * W * (kind === "acc" ? W : 1) * gain, swell = t => t < tp ? 0 : t < ts ? 0.25 : 1, more = t => next ? 10 ** (next[0] - mag) * swell(t - next[1]) : 0;
  s.codes.forEach((cha, i) => eng.add(record(net, sta, s.loc, cha, from, 100, Array.from({ length: Math.round((ts + 12 + 0.1 * r - from) * 100) }, (_, k) => {
    const t = from + k / 100; return Math.round(Math.max(-rail, Math.min(rail, s.sens[i] * amp * (swell(t) + more(t)) * Math.sin(W * t) + 20 * Math.sin(k * 7.3))));
  }))));
}
function quake(keys, mag) {
  const eng = motor(Object.fromEntries(keys.map(k => [k, INV[k]])), { clock: () => AT.t0 + 400 }), members = keys.map(k => eng.pickAt(k, 0, when(k, P), 0.9, 50));
  if (mag) for (const k of keys) shake(eng, k, mag);
  return [eng, makeEvent({ ...AT, dist: keys.map(away), az: keys.map(() => 0), res: keys.map(() => 0) }, members, 5, AT.t0 + 60)];
}
const FAR = ["GE.CSS", "KO.GURO", "KO.SNOP", "KO.BZK"], CLOSE = ["KO.GAZ", "KO.BNN", "GE.ARPR"];                     // 413–588 km; 19, 209 ve 241 km

test("yakınında canlı istasyon yoksa büyüklük, depremi duyan uzak istasyonlardan ölçülür", () => {
  const [eng, ev] = quake(FAR, 7);
  eng.measure(ev);
  assert.ok(ev.ml, "ölçülmedi"); near(ev.ml[0], 7, 0.35); assert.ok(!ev.early);
});

test("tavana vuran kayıt büyüklüğün yalnız alt sınırını verir", () => {
  const [eng, ev] = quake(CLOSE, 7);
  eng.measure(ev);
  assert.ok(ev.early && ev.ml[0] > 6.1 && ev.ml[0] < 7, `${ev.ml} ${ev.early}`);
  const [all, both] = quake([...CLOSE, ...FAR], 7);
  all.measure(both); near(both.ml[0], 7, 0.35); assert.ok(!both.early);
  const row = all.view(Object.assign(both, { id: "a" })).stations.find(r => r.key === "KO.BNN");
  assert.ok(row && !("ml" in row) && !("pga" in row), "kesik kaydın değerleri ölçüm gibi gösterilmemeli");
});

test("tavana vuran istasyonda sağlam ivmeölçer ölçer, ölü ivmeölçere güvenilmez", () => {
  const two = ["KO.KOZK", "KO.CMRD"], [eng, ev] = quake(two, 7.2);
  shake(eng, two[0], 7.2, "acc"); shake(eng, two[1], 7.2, "acc", 3e-4);         // 6 Şubat'ta GE.BALJ'ın ivmeölçeri böyleydi: M3,8 gösterdi
  eng.measure(ev);
  const [good, dead] = two.map(k => ev.sta.get(k));
  near(good.ml, 7.2, 0.4); assert.ok(!good.low && good.pga > 1); assert.ok(dead.low && dead.ml > 5.5 && !("pga" in dead), `${dead.ml}`);
});

test("alt sınırlar ancak en az ikisi sağlam ölçümleri aşıyorsa büyüklüğü değiştirir", () => {
  const firm = [6, 6.1, 5.9].map((ml, i) => ({ d: 300 + i, stage: "S", ml, err: 0.2 })), low = (...m) => m.map((ml, i) => ({ d: 100 + i, stage: "S", ml, err: 0.2, low: true })), value = all => overall(all).ml?.[0] ?? null;
  near(value([...firm, ...low(5.5, 5.7)]), 6, 0.05); near(value([...firm, ...low(7.4)]), 6, 0.05); near(value([...firm, ...low(7.4, 7.2, 5)]), 7.3, 0.05);
  assert.equal(value(low(7.4)), null); near(value(low(7.4, 7.2)), 7.4, 0.05);   // tek istasyonun sıçraması deprem değildir
});

/* 6 Şubat 2023, 01.27.00: Refahiye'deki küçük deprem, 350 km güneyindeki M6,0 ve M6,7'nin kestiği kayıtlar yüzünden 7,5 görünüyordu */
test("yakındaki istasyonlar yalanlıyorsa uzaktaki kesik kayıt depremin büyüklüğü sayılmaz", () => {
  const caps = (...c) => c.map(([d, cap]) => ({ d, stage: "S", ml: null, cap, err: 0.2 })), low = (...m) => m.map(([d, ml]) => ({ d, stage: "S", ml, err: 0.2, low: true })), far = low([231, 5.3], [361, 7.2], [385, 7.3], [423, 7.4], [467, 7.7]);
  const small = overall([...caps([16, 2.9], [69, 2.6], [107, 3.1], [112, 3.4]), ...far]); assert.ok(small.ml[0] < 3.5 && !small.early, `${small.ml}`);
  near(overall([...caps([16, 2.9]), ...far]).ml[0], 7.5, 0.1);                  // tek suskun istasyon arızalı olabilir
  near(overall([...caps([16, 2.9], [69, 2.6]), ...low([30, 7.2], [50, 7.4], [90, 7.3], [140, 7.5])]).ml[0], 7.45, 0.1);
});

const top = (key, v, rest = 0) => { const s = INV[key].vel, [net, sta] = key.split("."), eng = motor({ [key]: INV[key] }); eng.add(record(net, sta, s.loc, s.codes[0], AT.t0, 100, Array.from({ length: 3000 }, (_, k) => k === 500 ? -v : k % 7 - rest))); return eng.clipped(key, AT.t0, AT.t0 + 30); };
test("sensörü kaymış ya da kilitli istasyon sakinken tavanda sayılmaz (KO.DAT, KO.VANB)", () => {
  assert.deepEqual([top("KO.VANB", 5.18e6, 5.18e6), top("KO.DAT", 5.35e6, 5.34e6), top("KO.DAT", 5.4e6, 4.5e6)], [false, false, true]);
});
test("her aygıtın kendi tavanı vardır", () => {
  assert.deepEqual([["KO.GAZ", 5.2e6], ["TU.KAND", 5.2e6], ["GE.ARPR", 5.2e6], ["GE.ARPR", 8.2e6], ["GE.ARPR", 2e7], ["GE.ARPR", 3.95e7], ["IU.GNI", 8.2e6], ["IU.GNI", 3.95e7], ["IM.CY201", 1e9]].map(v => top(...v)), [true, true, false, true, false, true, false, true, false]);
});

test("tavana vuran kayıttan varış okunmaz", () => {
  for (const [mag, n] of [[5, 1], [7.5, 0]]) {
    const [eng] = quake(["KO.BNN"], mag), end = when("KO.BNN", SG) + 25, probs = [0, 1].map(() => new Float32Array(3001));
    for (let i = -20; i <= 20; i++) probs[0][1500 + i] = 0.9 - 0.04 * Math.abs(i);
    eng.picker = { ...PICKER, probs: () => probs };
    assert.equal(eng.look("KO.BNN", end, end).length, 1); assert.equal(eng.picksOf("KO.BNN").length, n, `M${mag}`);
  }
});

/* 6 Şubat 2023, 10.24.13: Türkoğlu'nda M2,1, 34 s sonra Elbistan'da M7,5. Uzak istasyonların penceresine büyüğün dalgası giriyor, küçük deprem 7,7 görünüyordu */
test("ardından gelen büyük depremin dalgası küçüğün büyüklüğüne karışmaz", () => {
  const keys = ["KO.GAZ", "KO.BNN", "GE.ARPR", "GE.CSS"], [eng, small] = quake(keys), big = makeEvent({ ...AT, t0: AT.t0 + 34 }, [], 5, AT.t0 + 90);
  for (const k of keys) shake(eng, k, 3.6, "vel", 1, [6, 34]);
  eng.measure(small); assert.ok(small.ml[0] > 5, `${small.ml}`);                  // büyüğü daha bulunmamışken
  eng.events.push(small, Object.assign(big, { ml: [6, 0.2, 5] })); eng.measure(small);
  near(small.ml[0], 3.6, 0.35); assert.notEqual(small.sta.get("GE.CSS").stage, "S", "S'si büyüğün dalgası altında kalan istasyon ölçülmemeli");
  big.ml = [3, 0.2, 5]; const [was] = small.ml; eng.measure(small); assert.ok(small.ml[0] > was + 1, "küçük artçı, büyük depremin penceresini kesmemeli");
});
test("daha iyi kanıtlı bir depremin dalgası, büyüklüğü ondan geliyorsa sayılmaz", () => {
  const keys = ["KO.BNN", "GE.ARPR", "GE.CSS"], [eng, faint] = quake(keys), real = Object.assign(makeEvent({ ...AT, t0: AT.t0 + 15 }, [], 5, AT.t0 + 90), { ml: [4.7, 0.2, 5] });
  for (const k of keys) shake(eng, k, 1.5, "vel", 1, [4.7, 15]);
  faint.q = 2; eng.events.push(faint); eng.measure(faint); near(faint.ml[0], 4.7, 0.3);
  eng.events.push(real); eng.measure(faint); assert.ok(faint.ml[0] < 3.7, `başkasının dalgası bu depremin sayıldı: ${faint.ml}`);
  assert.ok(keys.every(k => faint.sta.get(k).stage !== "S"), "ölçülemeyen istasyon depremi görmemiş sayılmamalı");
  real.q = 1; real.ml = [2, 0.2, 5]; eng.measure(faint); near(faint.ml[0], 4.7, 0.3);           // kanıtı zayıf ve küçük olan ötekini ölçümden çıkaramaz
});
test("başka bir büyük depremin dalgası geçerken istasyon moment tensöründe kullanılmaz", () => {
  const [eng, ev] = quake(FAR), big = Object.assign(makeEvent({ ...AT, t0: AT.t0 - 60 }, [], 5, AT.t0), { ml: [7, 0.2, 5] }), used = () => { let got = 0; eng.invert = (_, mag, ready) => { got = ready.length; return [][Symbol.iterator](); }; eng.task = null; Object.assign(ev, { mtAt: 0, mtN: 0 }); eng.moment(ev); return got; };
  eng.waves.ends = () => Array(3).fill(AT.t0 + 500);
  ev.ml = [5.9, 0.2, 5]; eng.events.push(ev); assert.ok(used() > 2); eng.events.push(big); assert.equal(used(), 0);
  big.sol = { ...big.sol, t0: AT.t0 - 900 }; assert.ok(used() > 2, "dalgası çoktan geçti");
});
test("ML'den çok uzak düşen moment tensörü alınmaz; ML yalnız alt sınırsa büyüğü alınır", () => {
  const mt = { quality: "B", mw: 7.6, vr: 70, used: Array(9).fill("a"), plane1: [1, 2, 3], plane2: [1, 2, 3], curve: [[5, 60], [10, 70], [15, 60]] }, got = (ml, early) => { const [eng, ev] = quake(FAR); Object.assign(ev, { ml: [ml, 0.2, 5], early }); eng.events.push(ev); eng.task = { ev, work: { next: () => ({ done: true, value: { mt } }) } }; eng.slice(); return !!ev.mt; };
  assert.deepEqual([got(5.7, false), got(7.1, false), got(6.4, true)], [false, true, true]);
});

test("dalga, kırılma sürdüğü için büyük depremde daha geç biter", () => {
  const [eng, ev] = quake(["KO.GURO"]), busy = (mag, dt) => { ev.ml = [mag, 0.2, 5]; return eng.busy({ key: "KO.GURO", t: AT.t0 + dt }); };
  eng.events.push(ev);
  assert.deepEqual([busy(5, 160), busy(5, 200), busy(7.8, 200), busy(7.8, 240)], [true, false, true, false]);
});

test("hızölçeri tavana yaklaşan arşiv istasyonunun ivmeölçeri de istenir", () => {
  const key = "KO.CMRD", asked = mag => {
    const [eng] = quake([key], mag); eng.wanted = () => [[key], AT.t0 - 90, AT.t0 + 600];
    return new Set(new Archive("koeri", { url: "", batch: 10, lines: 1, first: 600 }, eng, {}).event(AT.t0 + 900).map(r => r.cha));
  };
  assert.ok(INV[key].acc.codes.every(c => asked(7).has(c))); assert.ok(!INV[key].acc.codes.some(c => asked(4).has(c)));
});

test("büyük depremde 1000 km ötedeki yatay kayıtlar da moment tensörü çözülene dek durur", () => {
  const key = "HL.RDO", s = INV[key].vel, held = mag => {
    let now = AT.t0 + 60;
    const eng = motor({ [key]: INV[key] }, { clock: () => now });
    eng.events.push(Object.assign(makeEvent(AT, [], 5, now), { ml: [mag, 0.2, 5] }));
    for (; now <= AT.t0 + 540; now += 60) for (const c of s.codes) eng.add(record("HL", "RDO", s.loc, c, now - 60, 100, Array.from({ length: 6000 }, (_, i) => ((i * 7919) % 1009) - 500)));
    eng.tidy(now); return !eng.waves.missing(key, "vel", 1, AT.t0, AT.t0 + 540);
  };
  assert.ok(away(key) > 1000); assert.ok(held(7)); assert.ok(!held(5));
});

/* Kırığın ağırlık merkezi odaktan 86 km uzakta ve 22 s geç; kaynak 30 s sürüyor */
const PLANE = [235, 80, 5], ring = [[260, 20], [340, 75], [420, 130], [510, 170], [600, 215], [680, 250], [760, 290], [850, 330], [950, 45]], wide = (mw, spots, at = [22, 50, 70]) => synthetic(PLANE, mw, 12, spots, { nt: 608, fmax: 0.05, end: 560, T0: 1e4, at, half: 15 });
test("büyük depremde fay düzlemi kırığın ağırlık merkeziyle birlikte aranır", () => {
  const { mt } = inverted(wide(7.6, ring), 10, 7.6);
  assert.ok(mt, "çözülmedi"); assert.ok(mt.quality < "C" && kagan(mt.plane1, PLANE) < 25, `${mt.quality} ${mt.plane1}`); near(mt.mw, 7.6, 0.08);
});
test("büyük depremde istasyonların hepsi bir yandaysa ya da kırık başlamadan bitmiş görünüyorsa fay düzlemi gösterilmez", () => {
  for (const [spots, at] of [[[[260, 100], [340, 115], [420, 130], [510, 150], [600, 170], [680, 185]]], [ring, [-6, 0, 0]]]) { const { mt } = inverted(wide(7.6, spots, at), 10, 7.6); assert.ok(!mt || mt.quality === "D", `${mt?.quality} ${mt?.shift}`); }
});
