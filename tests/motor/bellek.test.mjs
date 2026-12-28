/* Bellek: ücretsiz sunucuda bütün motora 128 MB düşer; sakin zamanda eski kayıt tutulmaz, depremin çevresi baştan beri durur. */
import assert from "node:assert/strict";
import { test } from "node:test";
import v8 from "node:v8";
import vm from "node:vm";
import { makeEvent } from "../../deprem/web/motor/engine.js";
import { firstMotion } from "../../deprem/web/motor/mechanism.js";
import { header, records } from "../../deprem/web/motor/mseed.js";
import { Waves } from "../../deprem/web/motor/waves.js";
import { INV, PICKER, Sim, live, load, motor, record, subset } from "./ortak.mjs";

const T = 1.797e9, KEY = "KO.MLTY", g = INV[KEY].vel, noise = n => Array.from({ length: n }, (_, i) => ((i * 7919) % 1009) - 500);

test("atılan kayıt tampondan ve sayaçtan düşer, kalan bozulmaz", () => {
  const w = new Waves({ [KEY]: INV[KEY] }, () => 1000), x = noise(9000);
  for (const r of records(record("KO", "MLTY", g.loc, g.codes[0], T, 100, x))) w.add(r, record("KO", "MLTY", g.loc, g.codes[0], T, 100, x));
  const full = w.bytes, before = w.window(KEY, T + 60, T + 80)[0][0];
  w.trim(() => T + 45);
  assert.ok(w.bytes < 0.6 * full && w.bytes > 0.4 * full, `${full} → ${w.bytes}`);
  assert.ok(w.missing(KEY, "vel", 0, T, T + 30)); assert.ok(!w.missing(KEY, "vel", 0, T + 46, T + 90)); assert.equal(w.ends(KEY)[0], T + 90);
  assert.deepEqual(w.window(KEY, T + 60, T + 80)[0][0], before);
  w.trim(() => T + 500);                                                        // istasyon sustu: tampon boşalır, son veri anı unutulmaz
  assert.equal(w.bytes, 0); assert.equal(w.ends(KEY)[0], T + 90); assert.ok(w.missing(KEY, "vel", 0, T, T + 90));
});

/* Üç bileşeni ve ivmeölçeri olan canlı istasyonun 15 dakikası; olay(motor) verilirse en başta deprem ya da şüpheli eklenir */
const LIVE = Object.keys(INV).find(k => "live" in INV[k] && "vel" in INV[k] && "acc" in INV[k]), S = INV[LIVE];
function quarter(before = () => {}) {
  let now = T;
  const eng = motor({ [LIVE]: S }, { clock: () => now }), [net, sta] = LIVE.split("."), x = noise(6000);
  before(eng);
  for (; now < T + 900; now += 60) {
    for (const kind of ["vel", "acc"]) for (const c of S[kind].codes) eng.add(record(net, sta, S[kind].loc, c, now, 100, x));
    now += 30; for (let k = 0; eng.step() && k < 50; k++); now -= 30;
  }
  const from = (kind, i) => Math.round((eng.waves.ring(LIVE, kind, i).have[0]?.[0] ?? 0) / 100 - T);
  return { eng, z: from("vel", 0), n: from("vel", 1), a: from("acc", 0) };
}
test("sakin zamanda yatay kayıtlar 5, ivmeölçer 2, düşey 10 dakika durur", () => {
  const { z, n, a } = quarter();
  assert.ok(z >= 200 && z <= 380, `düşey ${z}`); assert.ok(n >= 520 && n <= 660, `yatay ${n}`); assert.ok(a >= 700 && a <= 840, `ivme ${a}`);
});
test("süren depremin çevresindeki kayıtlar oluş anından öncesine kadar durur", () => {
  const near = { t0: T + 400, lat: S.lat + 0.5, lon: S.lon, depth: 10, smaj: 5, dist: [] }, hold = quarter(eng => { eng.review = () => {}; eng.aim = () => {}; eng.events.push(Object.assign(makeEvent(near, [], 5, T + 430), { ml: [3, 0.2, 5] })); });
  assert.ok(hold.n <= 300 && hold.a <= 300, `yatay ${hold.n}, ivme ${hold.a}`);
  const far = quarter(eng => { eng.review = () => {}; eng.aim = () => {}; eng.events.push(Object.assign(makeEvent({ ...near, lat: S.lat + 6 }, [], 5, T + 430), { ml: [3, 0.2, 5] })); });
  assert.ok(far.n >= 520, `uzaktaki deprem ${far.n}`);
});
test("yeniden açılışta dakikalar sonra bulunan depremin ve şüphelinin kaydı da çözülene kadar durur", () => {
  const x = noise(6000), sol = { t0: T + 60, lat: INV[KEY].lat, lon: INV[KEY].lon, depth: 10, smaj: 5, dist: [] };
  const held = (own, wait = 60) => {
    let now = T + 1100;
    const eng = motor({ [KEY]: INV[KEY] }, { clock: () => now });
    for (let t = T; t < T + 780; t += 60) eng.add(record("KO", "MLTY", g.loc, g.codes[0], t, 100, x));
    eng.calls = [];                                                             // seçicinin bekleyen çağrıları da kaydı tutar
    own(eng, now); eng.tidy(now += wait);
    return !eng.waves.missing(KEY, "vel", 0, T + 50, T + 110);
  };
  const quake = (eng, now) => eng.events.push(Object.assign(makeEvent(sol, [], 5, now), { ml: [1.5, 0.2, 5] }));
  assert.ok(!held(() => {}), "sahipsiz eski kayıt durmamalı"); assert.ok(held(eng => eng.suspect(sol, [], 1)), "şüphelinin kaydı"); assert.ok(held(quake), "depremin kaydı"); assert.ok(!held(quake, 600), "çözülen depremin kaydı bırakılmalı");
});
test("bellek sınırı zorlanınca önce depremin uzağındaki kayıtlar bırakılır, yine yetmezse sakin süreler daralır", () => {
  const { eng } = quarter(eng => { eng.review = () => {}; eng.aim = () => {}; eng.events.push(Object.assign(makeEvent({ t0: T + 400, lat: S.lat + 2.5, lon: S.lon, depth: 10, smaj: 5, dist: [] }, [], 5, T + 430), { ml: [3, 0.2, 5] })); });
  const held = eng.waves.bytes;
  eng.tidy(T + 900, held / 2);
  assert.ok(eng.waves.bytes < 0.75 * held, `${held} → ${eng.waves.bytes}`); assert.ok(header(record("KO", "A", "", "HHZ", T, 100, [1, 2])).n === 2);
  /* Deprem yokken bile bütçe sakin eşikten küçükse tampon orantılı daralır */
  const quiet = quarter();
  const full = quiet.eng.waves.bytes;
  quiet.eng.tidy(T + 900, full * 0.5);
  assert.ok(quiet.eng.waves.bytes < 0.7 * full, `sakin daralma: ${full} → ${quiet.eng.waves.bytes}`);
});
test("bir kez istenen yatay kayıt ve susan istasyonun kaydı sonsuza dek durmaz", () => {
  let now = T;
  const other = "KO.ELL2", eng = motor({ [KEY]: INV[KEY], [other]: { ...INV[KEY], lat: 36 } }, { clock: () => now }), x = noise(6000), put = (key, i) => eng.add(record("KO", key.slice(3), g.loc, g.codes[i], now - 360, 100, x));
  for (const i of [0, 1, 2]) { put(KEY, i); put(other, i); }                    // şüpheli için istenen tek pencere; öteki istasyon sonra susuyor
  for (; now < T + 1500; now += 60) { put(KEY, 0); for (let k = 0; eng.step() && k < 50; k++); }
  const held = (key, i) => eng.waves.ring(key, "vel", i).size;
  assert.ok(held(KEY, 0) > 0); assert.deepEqual([held(KEY, 1), held(KEY, 2), held(other, 0), held(other, 1)], [0, 0, 0, 0]);
});
v8.setFlagsFromString("--expose-gc");
const gc = vm.runInNewContext("gc");
test("seçici ağ bir pencerede az geçici bellek harcar", () => {
  const x = [0, 1, 2].map(c => Float32Array.from({ length: 3001 }, (_, i) => Math.sin(i / (7 + c)) * (i > 1500 ? 9 : 1))), total = () => v8.getHeapStatistics().total_allocated_bytes, run = n => { for (let k = 0; k < n; k++) PICKER.probs(x); };
  let spent = Infinity;
  for (let k = 0; k < 6 && spent >= 1e6; k++) { const before = total(); run(10); spent = (total() - before) / 10; }                          // derleyici yavaş makinede geç ısınır
  assert.ok(spent < 1e6, `pencere başına ${(spent / 1e6).toFixed(2)} MB`);
});
test("gelen kayıt yerleşirken neredeyse hiç geçici bellek harcanmaz", () => {
  const list = load("elazig"), total = () => v8.getHeapStatistics().total_allocated_bytes, run = () => { const w = new Waves(INV, () => 600); for (const { bytes } of list) w.add(header(bytes), bytes); };
  for (let k = 0; k < 6; k++) run();
  const before = total(); run(); const spent = (total() - before) / list.length;
  assert.ok(spent < 3000, `kayıt başına ${spent.toFixed(0)} bayt`);
});
test("fay düzlemi araması bittikten sonra bellekte yer tutmaz", () => {
  const used = () => { gc(); const m = process.memoryUsage(); return m.heapUsed + m.arrayBuffers; };
  const rows = Array.from({ length: 12 }, (_, i) => [30 * i + 10, 60, (30 * i + 10) % 180 < 90 ? 1 : -1, 0.1, 50]), before = used(), fm = firstMotion(rows), grown = used() - before;
  assert.ok(fm.misfit < 0.05 && fm.plane1[1] > 60, JSON.stringify(fm)); assert.ok(grown < 3e6, `${(grown / 1e6).toFixed(1)} MB`);
});
test("süren depremin dalga çizimleri bellekte sıkı durur: büyük depremin artçıları üst üste gelir", () => {
  const feed = load("elazig"), s = new Sim(subset(feed));
  s.play(feed.map(r => live(r)), Math.min(...feed.map(r => r.t0)) + 110);
  const kept = [...s.eng.events[0].plots.values()].flatMap(p => p.plot.x).filter(c => c), sent = s.waves.data.flatMap(p => p.x).filter(c => c);
  assert.ok(kept.length > 10 && kept.every(c => c.byteLength === 2 * c.length));
  assert.ok(sent.length > 10 && sent.every(c => Array.isArray(c) && Math.max(...c.map(Math.abs)) === 999), "sayfa düz dizi bekler");
});

test("yatay kayıt yoksa S modeli boşuna çalıştırılmaz, P değişmez", () => {
  const x = [Float32Array.from({ length: 3001 }, (_, i) => Math.sin(i / 7) * (i > 1500 ? 9 : 1)), new Float32Array(3001), new Float32Array(3001)], run = PICKER.stead.run.bind(PICKER.stead);
  let turns = 0;
  PICKER.stead.run = v => { turns++; return run(v); };
  try { const [p, s] = PICKER.probs(x, false); assert.equal(s, null); assert.equal(turns, 0); assert.deepEqual(p, PICKER.probs(x)[0]); assert.equal(turns, 1); } finally { delete PICKER.stead.run; }
});
