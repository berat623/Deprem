/* Fay düzlemi: yönleri bilinen yapay depremler */
import assert from "node:assert/strict"; import test from "node:test";
import { TRIALS, firstMotion, kagan, tensor, trial } from "../../deprem/web/motor/mechanism.js";
import { RAD, dist } from "../../deprem/web/motor/geo.js";
import { P, PG, SG, lookup, takeoff } from "../../deprem/web/motor/ttimes.js";
import { makeEvent } from "../../deprem/web/motor/engine.js";
import { INV, PICKER, TABLE, inverted, motor, synthetic } from "./ortak.mjs";

const PLANE = [40, 65, -30];
function* rng(seed) { for (;;) { seed = seed * 48271 % 2147483647; yield seed / 2147483647; } }
/* Kürenin her yanına dağılmış n ışın; `bad` tanesinin yönü ters okunmuş */
function rays(n, bad = 0, e = 0.08) {
  const m = tensor(...PLANE);
  return Array.from({ length: n }, (_, i) => { const az = i * 137.5 % 360, ih = 48 + i * 29 % 60, a = az * RAD, h = ih * RAD, g = [Math.sin(h) * Math.cos(a), Math.sin(h) * Math.sin(a), Math.cos(h)], p = g.reduce((s, x, j) => s + x * (m[j][0] * g[0] + m[j][1] * g[1] + m[j][2] * g[2]), 0); return [az, ih, Math.sign(p) * (i % 7 === 3 && i / 7 < bad ? -1 : 1), e]; });
}

test("ızgaradaki her düzlemin eşi de ızgaraya yakındır", () => {
  const all = Array.from({ length: TRIALS }, (_, n) => trial(n));
  for (const q of [[10, 80, 170], [200, 35, 100], [330, 90, 180], [120, 20, -120]]) assert.ok(Math.min(...all.map(t => kagan(q, t))) < 9, q);
});

test("yönü tutarlı istasyonlar düzlemi bulur, birkaç yanlış okuma çözümü bozmaz", () => {
  const clean = firstMotion(rays(40)), dirty = firstMotion(rays(26, 3));
  assert.ok(kagan(clean.plane1, PLANE) < 10, clean.plane1); assert.ok(kagan(dirty.plane1, PLANE) < 20, dirty.plane1);
  assert.deepEqual([clean.quality, clean.misfit], ["A", 0]); assert.ok(dirty.misfit > 0.05 && dirty.spread > clean.spread);
});

test("beklenen hata dürüsttür: az ve şüpheli okuma nitelikli sayılmaz", () => {
  assert.equal(firstMotion(rays(7)), null);
  const weak = firstMotion(rays(9, 1, 0.3)); assert.equal(weak.quality, "D"); assert.ok(weak.spread > 38);
});

test("gürültüde yön okunmaz", () => {
  const next = rng(5); for (let k = 0; k < 3; k++) assert.deepEqual(PICKER.polar.read(Float32Array.from({ length: 1020 }, () => (next.next().value + next.next().value + next.next().value - 1.5) * 1e-8), 800), [0, 0.5]);
});
test("yönler sıra sıra okunur, okununca çözüm yenilenir; güveni depremle birlikte saklanır", () => {
  const spot = { lat: 38.3, lon: 39.3 }, keys = Object.keys(INV).filter(k => INV[k].vel).sort((a, b) => dist(spot.lat, spot.lon, INV[a].lat, INV[a].lon) - dist(spot.lat, spot.lon, INV[b].lat, INV[b].lon)).slice(0, 12), inv = Object.fromEntries(keys.map(k => [k, INV[k]])), T = 1.75e9, asked = [];
  const eng = motor(inv, { clock: () => T + 60 }), members = keys.map(key => ({ key, ph: 0, t: T + lookup(TABLE, dist(spot.lat, spot.lon, INV[key].lat, INV[key].lon), 10, P), prob: 0.9, snr: 20 })), sol = eng.assoc.solve(members, [spot.lat, spot.lon]), ev = makeEvent(sol, members, 10, T);
  eng.picker = { polar: { read: (x, i) => { asked.push(x[i]); return [asked.length % 2 ? 1 : -1, 0.1]; } } }; eng.waves.ends = () => [T + 60]; eng.waves.holds = () => true; eng.waves.window = (key, a, b) => [[new Float32Array(Math.round((b - a) * 100)).fill(7)], [true]];
  eng.firstMotion(ev); assert.equal(ev.fm, null); assert.ok(ev.unread); assert.equal(asked.length, 0);
  assert.equal(eng.step(), true); assert.equal(asked.length, 1); while (eng.step()); assert.equal(asked.length, 12); assert.ok(asked.every(v => v === 7));
  eng.firstMotion(ev); assert.ok(!ev.unread && ev.fm); assert.deepEqual([...new Set([...ev.sta.values()].map(r => r.pol))].sort(), [-0.9, 0.9]);
});

/* 150–250 km'de ilk varış Moho'da kırılan zayıf dalgadır, okunan yön çoğunlukla arkasından gelen kabuk dalgasınındır */
test("uzak istasyonun yönü, kabuktan gelen dalganın çıkış açısıyla değerlendirilir", () => {
  const eng = motor(), z = 8, all = rays(36).map(([az], i) => { const d = 150 + i * 37 % 100, ih = takeoff(TABLE, d, z, PG), m = tensor(...PLANE), a = az * RAD, h = ih * RAD, g = [Math.sin(h) * Math.cos(a), Math.sin(h) * Math.sin(a), Math.cos(h)]; return [az, takeoff(TABLE, d, z, P), Math.sign(g.reduce((s, x, j) => s + x * (m[j][0] * g[0] + m[j][1] * g[1] + m[j][2] * g[2]), 0)), 0.05, d]; });
  const flat = new Float64Array(TRIALS), [both, first] = [eng.focal(all, z, flat), firstMotion(all, flat)].map(f => kagan(f.plane1, PLANE)); assert.ok(both < 20 && both < first - 5, `${both} ${first}`);
});

/* 3,3 büyüklüğünde yapay deprem: altı istasyonun hesaplanan yer hareketi, üstünde gürültü */
test("küçük depremde dalga biçimleri ve ilk hareketler birlikte düzlemi bulur", () => {
  const next = rng(11), hiss = () => next.next().value + next.next().value + next.next().value - 1.5, MW = 3.3, spots = [[35, 20], [60, 80], [75, 150], [90, 215], [110, 290], [130, 340]];
  const shake = (noise, seen) => synthetic(PLANE, MW, 10, spots.slice(0, seen)).map(r => ({ ...r, x: r.x.map(c => c.map(v => v + noise * hiss())) })), run = recs => inverted(recs, 9, MW + 0.1);
  const { mt } = run(shake(2e-9, 6)); assert.ok(mt.quality < "C" && kagan(mt.plane1, PLANE) < 12, `${mt.quality} ${mt.plane1}`); assert.ok(Math.abs(mt.mw - MW) < 0.1);
  const { mt: rough, wave } = run(shake(2e-9, 3)), few = rays(7), alone = firstMotion(few, wave.fit), both = firstMotion(rays(14, 1, 0.15), wave.fit), polar = firstMotion(rays(14, 1, 0.15));
  assert.ok(!rough || rough.quality > "B"); assert.equal(wave.n, 3);
  assert.ok(kagan(both.plane1, PLANE) < 15, both.plane1); assert.ok(both.spread < polar.spread, `${both.spread} ${polar.spread}`); assert.ok(kagan(alone.plane1, PLANE) < 30, alone.plane1);
});

/* En yakını 45 km uzakta altı istasyon ve 18 km derindeki deprem: okumalar derinliği bağlamaz, dalga biçimi bağlar */
test("konum, moment tensörünün derinliğini kullanır", () => {
  const eng = motor(), at = [38.6, 33.2], z = 18, t0 = 1.8e9, near = Object.keys(INV).map(k => [k, dist(...at, INV[k].lat, INV[k].lon)]).filter(v => v[1] > 45 && v[1] < 190).sort((a, b) => a[1] - b[1]).slice(0, 6);
  const picks = near.flatMap(([key, d], i) => [P, SG].map((c, ph) => ({ id: 2 * i + ph, key, ph, prob: 0.8, snr: 20, ev: null, t: t0 + lookup(TABLE, d, z, c) + eng.learned.delay(key, ph, ...at) + (ph ? 0 : i % 2 ? 0.35 : 0.15) })));
  const curve = [2, 5, 8, 11, 14, 17, 20, 25, 30].map(q => [q, 70 - 0.25 * (q - z) ** 2]), alone = eng.assoc.solve(picks, at), both = eng.assoc.solve(picks, at, null, { curve });
  assert.ok(Math.abs(alone.depth - z) > 4, `yalnız okumalar: ${alone.depth}`); assert.ok(Math.abs(both.depth - z) < 2, `dalga biçimiyle: ${both.depth}`);
  assert.ok(dist(...at, both.lat, both.lon) < 6);
  /* çözülen moment tensörü konumu hemen yeniler; kaba (C) olanı değiştirmez */
  const ev = Object.assign(makeEvent(alone, picks, 5, t0 + 60), { ml: [4.6, 0.2, 5] }), solve = quality => { const mt = { quality, curve, mw: 4.6, vr: 70, used: ["a", "b", "c", "d", "e"], plane1: PLANE, plane2: PLANE }; eng.task = { ev, work: { next: () => ({ done: true, value: { mt } }) } }; eng.slice(); return ev.sol.depth; };
  eng.events.push(ev); assert.ok(Math.abs(solve("C") - alone.depth) < 0.5); assert.ok(Math.abs(solve("A") - z) < 2); assert.ok(ev.dirty && ev.members.length === picks.length);
  eng.withdraw(ev); solve("A"); assert.ok(picks.every(p => p.ev === null), "geri çekilmiş deprem okumaları geri alamaz");
});

test("yenilenen dalga biçimi fay düzlemini yeniler, sonuç vermeyen hesap eskisini silmez; gösterilen düzlem değişince yayımlanır", () => {
  const at = { lat: 38.6, lon: 33.2, depth: 10, t0: 1.8e9, dist: [], az: [], toff: [], res: [], smaj: 3, smin: 2, saz: 0, gap: 90, dmin: 20, rms: 0.3, zerr: 2, fixed: false }, sent = [], eng = motor(INV, { clock: () => at.t0 + 100, notify: (k, d) => sent.push([k, d]) }), OTHER = [130, 45, 90];
  const ev = Object.assign(makeEvent(at, [], 5, at.t0 + 60), { id: "a", ml: [3.3, 0.2, 5], first: { delay: 60 }, shown: " ", drawn: at.t0 + 100 }), fit = q => Float64Array.from({ length: TRIALS }, (_, n) => -((kagan(q, trial(n)) / 12) ** 2)), solve = value => { eng.task = { ev, work: { next: () => ({ done: true, value }) } }; eng.slice(); return ev.fm.plane1; };
  eng.events.push(ev); assert.ok(kagan(solve({ wave: { fit: fit(PLANE), n: 3 } }), PLANE) < 9); assert.ok(kagan(solve({ wave: { fit: fit(OTHER), n: 3 } }), OTHER) < 9);
  ev.rows = ""; assert.ok(kagan(solve({}), OTHER) < 9); eng.firstMotion(ev); assert.ok(kagan(ev.fm.plane1, OTHER) < 9);
  const count = quality => { ev.fm.quality = quality; eng.publish(ev, at.t0 + 100); return sent.length; }; assert.deepEqual(["D", "D", "B", "B"].map(count), [1, 1, 2, 2]);
});
test("aranarak bulunan P'nin yönü de çözüme girer, konuma girmez", () => {
  const eng = motor(), keys = eng.assoc.keys.filter(k => eng.kind[k] === "vel").map(k => [dist(38, 28, INV[k].lat, INV[k].lon), k]).sort((a, b) => a[0] - b[0]).slice(0, 9).map(v => v[1]), pick = (key, i) => ({ key, ph: 0, t: 1000 + i, prob: 0.9, snr: 9 });
  const members = keys.slice(0, 6).map(pick), ev = makeEvent({ t0: 990, lat: 38, lon: 28, depth: 8, dist: members.map(() => 50), az: members.map((_, i) => 60 * i), toff: members.map(() => 80) }, members, 5, 1000);
  for (const [i, key] of keys.slice(6).entries()) ev.reads.set(key, { times: [0, 0], have: 3, got: [1010 + i, null] });
  const all = [...members, ...keys.slice(6).map((key, i) => ({ key, t: 1010 + i }))];
  for (const p of all) eng.polar.set(`${p.key}|${p.t.toFixed(2)}`, [1, 0.05]);
  let n = 0; eng.focal = rows => { n = rows.length; return null; };
  eng.firstMotion(ev); assert.equal(n, 9); assert.equal(ev.members.length, 6);
});
