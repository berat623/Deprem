/* Bellek: ücretsiz sunucuda bütün motora 128 MB düşer; sakin zamanda eski kayıt tutulmaz, depremin çevresi baştan beri durur. */
import assert from "node:assert/strict";
import { test } from "node:test";
import v8 from "node:v8";
import vm from "node:vm";
import { makeEvent } from "../../deprem/web/motor/engine.js";
import { firstMotion } from "../../deprem/web/motor/mechanism.js";
import { header, records } from "../../deprem/web/motor/mseed.js";
import { Waves } from "../../deprem/web/motor/waves.js";
import { INV, motor, record } from "./ortak.mjs";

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
test("bellek sınırı zorlanınca önce depremin uzağındaki kayıtlar bırakılır", () => {
  const { eng } = quarter(eng => { eng.review = () => {}; eng.aim = () => {}; eng.events.push(Object.assign(makeEvent({ t0: T + 400, lat: S.lat + 2.5, lon: S.lon, depth: 10, smaj: 5, dist: [] }, [], 5, T + 430), { ml: [3, 0.2, 5] })); });
  const held = eng.waves.bytes;
  eng.tidy(T + 900, held / 2);
  assert.ok(eng.waves.bytes < 0.75 * held, `${held} → ${eng.waves.bytes}`); assert.ok(header(record("KO", "A", "", "HHZ", T, 100, [1, 2])).n === 2);
});
test("fay düzlemi araması bittikten sonra bellekte yer tutmaz", () => {
  v8.setFlagsFromString("--expose-gc");
  const gc = vm.runInNewContext("gc"), used = () => { gc(); const m = process.memoryUsage(); return m.heapUsed + m.arrayBuffers; };
  const rows = Array.from({ length: 12 }, (_, i) => [30 * i + 10, 60, (30 * i + 10) % 180 < 90 ? 1 : -1, 1, NaN]), before = used(), fm = firstMotion(rows), grown = used() - before;
  assert.ok(fm.misfit < 0.05 && fm.plane1[1] > 60, JSON.stringify(fm)); assert.ok(grown < 3e6, `${(grown / 1e6).toFixed(1)} MB`);
});
