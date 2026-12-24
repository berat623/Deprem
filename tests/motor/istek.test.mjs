/* JavaScript motoru: arşivden istenecekler ve ilk yayım. Karşılıkları ve açıklamaları: tests/test_engine.py. Çalıştırma: node --test tests/motor */
import assert from "node:assert/strict";
import { test } from "node:test";
import { dist } from "../../deprem/web/motor/geo.js";
import { INV, Sim, live, load, motor, near, record, subset, vertical } from "./ortak.mjs";

const T0 = 1797417938.7, LAT = 38.2825, LON = 38.797, FEED = load("elazig"), HERE = subset(FEED);
const copy = ev => ({ ...ev, sta: new Map(ev.sta), sol: { ...ev.sol }, members: [...ev.members] });

test("arşivden önce en yakın istasyonlar istenir", () => {
  const s = new Sim(INV);
  s.play(FEED.map(r => live(r)), T0 + 60);
  assert.equal(s.eng.wanted("koeri", T0 + 200), null); assert.equal(s.eng.wanted("koeri", T0 + 420, 500), null);                // daha geç düşen arşiv daha geç sorulur
  const [keys, a, b] = s.eng.wanted("koeri", T0 + 420);
  assert.ok(keys.length && keys.every(k => dist(LAT, LON, INV[k].lat, INV[k].lon) < 150)); assert.ok(a < T0 - 60 && b > T0 + 60);
  assert.ok(!s.eng.wanted("koeri", T0 + 420)[0].some(k => keys.includes(k)));
});

test("ilk konum yanlışsa da depremi ilk gören istasyonlar istenir", () => {
  const s = new Sim(INV);
  s.play(FEED.map(r => live(r)), T0 + 60);
  const ev = s.eng.events[0], first = ev.members.filter(p => !p.ph).sort((a, b) => a.t - b.t).slice(0, 4).map(p => p.key);
  ev.sol = { ...ev.sol, lat: ev.sol.lat + 3.5, near: null };
  assert.deepEqual(new Set(s.eng.wanted("koeri", T0 + 700)[0]), new Set(first));
});

test("yataylar düşeyin gerisindeyken büyüklük P'den hesaplanır", () => {
  const e = new Sim(HERE).play(FEED.map(r => live(r, vertical(r) ? 4 : 34)), T0 + 40);
  assert.ok(e.length); assert.equal(e[0].magtype, "MLp"); near(e[0].mag, 4.5, 0.6);
});

test("yeniden başlatma, kayıtlı depremin daha yoksul bir kopyasını yayımlamaz", () => {
  const e = new Sim(HERE, { known: () => ["eski", 15] }).play(FEED.map(r => live(r)), T0 + 45);
  assert.ok(e.length && e.every(x => x.id === "eski" && x.npick >= 15));
});

test("deprem ilk yayımlandığı oluş zamanıyla adlandırılır", () => {
  const s = new Sim(HERE), measure = s.eng.measure.bind(s.eng);
  s.eng.measure = () => false;
  s.play(FEED.filter(r => r.t0 < T0 + 40).map(r => live(r)), T0 + 36);
  const [ev] = s.eng.events;
  assert.equal(s.log.length, 0);
  ev.sol.t0 += 30; ev.ml = [4.4, 0.2, 5];
  s.eng.publish(ev, s.t);
  assert.equal(s.log[0][2].id, new Date(ev.sol.t0 * 1000).toISOString().replace(/\D/g, "").slice(0, 14));
});

test("saati ileri kaymış istasyonun gelecekten gelen kaydı alınmaz (KO.SNOP)", () => {
  const eng = motor(INV, { clock: () => 1.797e9 }), g = INV["KO.SNOP"].vel, at = t => eng.add(record("KO", "SNOP", g.loc, g.codes[0], t, 100, Array(900).fill(7)));
  assert.equal(at(1.797e9 + 260).size, 0); assert.equal(eng.last("KO.SNOP"), 0);
  assert.ok(at(1.797e9 - 12).has("KO.SNOP")); assert.equal(eng.last("KO.SNOP"), 1.797e9 - 3);
});
test("açılışta toplu gelen arşiv kaydının seçici çağrıları atılmaz, sonsuza dek de birikmez", () => {
  const eng = motor(INV, { warn: () => {} }), fill = n => { eng.calls = Array.from({ length: n }, (_, i) => ({ key: "KO.MLTY", t: i, ends: [i + 4, i + 24], rank: 2 })); };
  eng.end = () => 1e9; eng.look = (_, e) => [e];
  fill(1500); eng.pick(0); assert.ok(eng.calls.length >= 1490, `${eng.calls.length}`);
  fill(9000); eng.pick(0); assert.ok(eng.calls.length <= 2000 && eng.calls.some(c => c.t === 8900), `${eng.calls.length}`);
});
test("deprem olmasa da eski pikler unutulur", () => {
  const s = new Sim(HERE);
  s.t = T0;
  s.eng.merge("KO.MLTY", 0, T0 - 5, 0.9, 10); s.eng.step();
  assert.equal(s.eng.picks.get("KO.MLTY").length, 1);
  s.t += 3600; s.eng.step();
  assert.ok(![...s.eng.picks.values()].some(p => p.length));
});

test("şüphe pikleri kadar hatırlanır", () => {
  const s = new Sim(HERE);
  s.t = T0 + 1000; s.eng.doubts = [{ sol: { t0: T0, lat: LAT, lon: LON, depth: 10 }, keys: new Set(), q: 1 }];
  s.eng.step(); assert.equal(s.eng.doubts.length, 1);
  s.t = T0 + 3600; s.eng.step(); assert.equal(s.eng.doubts.length, 0);
});
