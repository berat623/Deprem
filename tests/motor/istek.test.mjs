/* JavaScript motoru: arşivden istenecekler ve ilk yayım. Karşılıkları ve açıklamaları: tests/test_engine.py. Çalıştırma: node --test tests/motor */
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeEvent } from "../../deprem/web/motor/engine.js";
import { dist } from "../../deprem/web/motor/geo.js";
import { SG, lookup } from "../../deprem/web/motor/ttimes.js";
import { Memory } from "../../deprem/web/motor/store.js";
import { INV, Sim, TABLE, live, load, motor, near, record, subset, vertical } from "./ortak.mjs";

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

test("belirgin, sahipsiz bir P'nin çevresindeki arşiv istasyonları dalga arşive düşer düşmez istenir, yakından uzağa", () => {
  const eng = motor(INV, { clock: () => T0 + 320 }), p = eng.pickAt("KO.MLTY", 0, T0, 0.9, 12), far = k => dist(INV["KO.MLTY"].lat, INV["KO.MLTY"].lon, INV[k].lat, INV[k].lon);
  eng.picksOf(p.key).push(p);
  assert.deepEqual(eng.nearby("koeri", T0 + 3), []);
  const keys = eng.nearby("koeri", T0 + 20), d = keys.map(far);
  assert.ok(keys.length >= 3 && keys.length <= 6 && !keys.includes(p.key)); assert.ok(d.every((v, i) => v < 90 && v >= (d[i - 1] ?? 0)));
  assert.ok(keys.every(k => INV[k].src === "koeri" && !("live" in INV[k])));
  eng.end = k => k === keys[0] ? T0 + 40 : 0;                                   // kaydı alınmış
  assert.ok(!eng.nearby("koeri", T0 + 20).includes(keys[0]));
  for (const weak of [{ prob: 0.3 }, { snr: 2 }, { ev: eng.farEvent }, { t: T0 - 300 }]) { const old = { ...p }; Object.assign(p, weak); assert.deepEqual(eng.nearby("koeri", T0 + 20), [], JSON.stringify(Object.keys(weak))); Object.assign(p, old); }
});
test("canlı bulunan depremin çevresindeki arşiv istasyonları da sırayı beklemez", () => {
  const eng = motor(INV, { clock: () => T0 + 320 });
  eng.events.push(makeEvent({ lat: LAT, lon: LON, depth: 10, t0: T0 }, [], 2, T0 + 50));
  const keys = eng.nearby("koeri", T0 + 16);
  assert.ok(keys.length >= 3 && keys.length <= 8 && keys.every(k => dist(LAT, LON, INV[k].lat, INV[k].lon) < 75));             // P + 5 s
  assert.deepEqual(eng.nearby("koeri", T0 + 900), []);
});

test("küçük depremin üç bileşeni, S dalgasının ölçüm penceresi arşive düşer düşmez istenir", () => {
  const eng = motor(INV), ev = Object.assign(makeEvent({ lat: LAT, lon: LON, depth: 10, t0: T0 }, [], 2, T0), { ml: [2, 0.2, 5] }), at = dt => { ev.asked.clear(); return eng.wanted("koeri", T0 + 300 + dt); };
  eng.events.push(ev);
  const [keys] = at(200), far = Math.max(...keys.map(k => dist(LAT, LON, INV[k].lat, INV[k].lon))), full = lookup(TABLE, far, 10, SG) + 8 + 0.1 * far;
  assert.ok(keys.length === 4 && far < 90, `${far}`); assert.equal(at(full), null); assert.ok(at(full + 5));
});

test("yataylar düşeyin gerisindeyken büyüklük P'den hesaplanır", () => {
  const e = new Sim(HERE).play(FEED.map(r => live(r, vertical(r) ? 4 : 34)), T0 + 40);
  assert.ok(e.length); assert.equal(e[0].magtype, "MLp"); near(e[0].mag, 4.5, 0.6);
});

test("yeniden başlatma, kayıtlı depremin daha yoksul bir kopyasını yayımlamaz", () => {
  const e = new Sim(HERE, { known: (t0, lat, lon, named) => named.has("eski") ? null : ["eski", 15] }).play(FEED.map(r => live(r)), T0 + 45);
  assert.ok(e.length && e.every(x => x.id === "eski" && x.npick >= 15));
});
/* Büyüklüğü elle verilmiş, henüz yayımlanmamış deprem */
function unnamed(store) {
  const s = new Sim(HERE, { known: (...a) => store.known(...a) });
  s.eng.measure = () => false;
  s.play(FEED.filter(r => r.t0 < T0 + 40).map(r => live(r)), T0 + 36);
  s.eng.events[0].ml = [4.4, 0.2, 5];
  return s;
}
test("yeniden başlayan motorun ilk konumu yanlışsa, konum düzelince kayıtlı deprem tanınır: yeni kayıt silinir, eskisi sürer", () => {
  /* Rodos, 24 Aralık 2026: ilk çözüm 110 km uzaktaydı, aynı deprem listede iki kez kaldı */
  for (const [npick, after] of [[5, [["cancel"], ["event", "eski"]]], [99, [["cancel"]]]]) {               // kayıtlıdan yoksul çözüm eskisinin yerine geçmez
    const s = unnamed(new Memory([{ id: "eski", t0: T0, lat: LAT, lon: LON, npick }])), [ev] = s.eng.events, right = ev.sol;
    ev.sol = { ...right, lat: right.lat + 1.5, near: null };
    s.eng.publish(ev, s.t);
    const [[, kind, { id }]] = s.log;
    assert.ok(kind === "event" && id !== "eski");
    ev.sol = right;
    for (const dt of [5, 10]) s.eng.publish(ev, s.t + dt);
    assert.deepEqual(s.log.slice(1).map(l => [l[1], l[2].id]), after.map(([kind, name = id]) => [kind, name]));
  }
});
/* Yayımladıkları kayda işlenen motor. publish(dt, taşı): depremi dt saniye sonra, enlemi kaydırılmış olarak yayımlar */
function recorded(...events) {
  const store = new Memory(events.map(([id, dt]) => ({ id, t0: T0 + dt, lat: LAT, lon: LON, npick: 5, mag: 3 }))), s = unnamed(store);
  s.eng.notify = (kind, data) => { if (kind === "event") store.save(JSON.parse(JSON.stringify(data))); if (kind === "cancel") store.cancel(data.id); };
  const [ev] = s.eng.events, second = dt => { const e = Object.assign(makeEvent({ ...ev.sol, t0: ev.sol.t0 + dt }, ev.members.slice(0, -2).map(p => ({ ...p, t: p.t + dt })), ev.q, s.t), { ml: [4, 0.2, 5] }); s.eng.events.push(e); return e; };
  const publish = (e, dt, shift = 0) => { e.sol = { ...e.sol, lat: e.sol.lat + shift, near: null }; s.eng.publish(e, s.t + dt); };
  return { eng: s.eng, ev, second, publish, ids: () => store.recent(0).map(e => e.id).sort() };
}
test("arka arkaya iki gerçek deprem, ilki kapanınca da birbirine karışmaz", () => {
  const { eng, ev, second, publish, ids } = recorded();
  publish(ev, 0);
  const next = second(8);
  publish(next, 1); assert.equal(ids().length, 2);
  eng.drop(ev); publish(next, 5, 0.05); assert.equal(ids().length, 2);
});
test("yeniden başlayan motor arka arkaya iki gerçek depremden yalnız birini bulursa öteki silinmez", () => {
  const { ev, publish, ids } = recorded(["ilk", -8], ["ikinci", 0]);
  for (const [dt, shift] of [[0, 0], [5, 0.05], [10, 0]]) publish(ev, dt, shift);
  assert.equal(ev.id, "ikinci"); assert.deepEqual(ids(), ["ikinci", "ilk"]);
});
test("kapanmış depremin geç gelen pikleri onu ikinci kez listelemez", () => {
  const { eng, ev, second, publish, ids } = recorded();
  publish(ev, 0); eng.drop(ev);
  publish(second(1), 5);
  assert.deepEqual(ids(), [ev.id]);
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

test("yayımlanan depremin yeri düzelince bölgenin dışına çıkarsa güncellemeleri sürer; baştan dışarıda olan yayımlanmaz (31.12.2026 Girit batısı M4,0)", () => {
  for (const [seen, count] of [[true, 2], [false, 0]]) {
    const s = unnamed(new Memory()), [ev] = s.eng.events, right = ev.sol, out = { ...right, lon: 22.81, near: null };
    if (seen) s.eng.publish(ev, s.t);
    ev.sol = out; s.eng.publish(ev, s.t + 5);
    assert.deepEqual(s.log.filter(l => l[1] === "event").length, count); if (seen) assert.equal(s.log.filter(l => l[1] === "event").at(-1)[2].lon, 22.81);
  }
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
