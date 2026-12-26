/* Bilinen yerde tekrar: küçük deprem yalnız iki istasyonda açık görülse de, varışları aynı yerdeki eski bir depreminkiyle örtüşüyorsa bulunur (Van, Muradiye ve Çaldıran, 24–26 Aralık 2026). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeEvent } from "../../deprem/web/motor/engine.js";
import { dist } from "../../deprem/web/motor/geo.js";
import { P, SG, lookup } from "../../deprem/web/motor/ttimes.js";
import { INV, TABLE, km, motor } from "./ortak.mjs";

const T = 1.7982e9, SPOT = { lat: 38.95, lon: 43.73, depth: 8 }, PAIR = ["KO.CLDR", "KO.AGRB"];
const arrivals = (key, s, t0) => [P, SG].map(c => t0 + lookup(TABLE, dist(s.lat, s.lon, INV[key].lat, INV[key].lon), s.depth, c));
const quake = (spot, more = {}, keys = [...PAIR, "KO.VANB", "KO.MLAZ"]) => ({ id: "eski", t0: T - 90000, ...spot, smaj: 4, nsta: 4, npick: 8, gap: 150, dmin: 25, rms: 0.5, zerr: 5, stations: keys.map(key => { const [p, s] = arrivals(key, spot, T - 90000); return { key, p, s, pprob: 0.8, sprob: 0.8 }; }), ...more });
/* late: [istasyon, faz] → okumanın gecikmesi (s); stray: ilk istasyonun kaydında gerçek S'den bu kadar sonra, ondan önce bulunmuş sönük bir S; there: önceden bulunmuş depremler */
function seen({ pair = PAIR, past = [quake(SPOT), quake(SPOT, { t0: T - 2e5 })], late = {}, skip = [], prob = 0.6, snr = 10, quiet = [], spot = SPOT, stray = 0, there = [] } = {}) {
  let now = T + 60;
  const eng = motor(INV, { clock: () => now }); eng.alive = key => pair.includes(key) || quiet.includes(key); past.forEach(e => eng.learned.add(e));
  const picks = pair.flatMap(key => arrivals(key, spot, T).map((t, ph) => ({ id: `${key}|${ph}`, key, ph, t }))).filter(p => !skip.includes(p.id)).map(p => { const q = eng.pickAt(p.key, p.ph, p.t + (late[p.id] ?? 0), prob, p.ph ? 0 : snr); eng.picksOf(p.key).push(q); return q; });
  if (stray) { const q = eng.pickAt(pair[0], 1, arrivals(pair[0], spot, T)[1] + stray, 0.42, 0); eng.picksOf(pair[0]).unshift(q); picks.push(q); }
  eng.events.push(...there);
  eng.associate(picks, now);
  return { eng, wait: s => { for (const end = now + s; now < end; now += 5) for (const ev of [...eng.events]) eng.review(ev, now); return eng.events; } };
}

test("iki istasyonun P ve S'si bilinen bir yerdeki depremle örtüşüyorsa deprem oradadır", () => {
  const { eng, wait } = seen({ late: { "KO.CLDR|1": 0.2, "KO.AGRB|0": -0.2 } }), [e, ...more] = eng.events;
  assert.ok(e, "bulunamadı"); assert.equal(more.length, 0); assert.ok(km(e.sol, SPOT.lat, SPOT.lon) < 8, `${km(e.sol, SPOT.lat, SPOT.lon)} km`); assert.ok(Math.abs(e.sol.t0 - T) < 1.5);
  assert.equal(wait(90).length, 1, "kanıtı azalmadığı hâlde geri çekildi");
});
test("tekrar kuralı, farklar tutmuyorsa, bir okuma eksik ya da belirsizse, orada bilinen deprem yoksa deprem uydurmaz", () => {
  for (const no of [{ late: { "KO.CLDR|1": 1 } }, { late: { "KO.AGRB|0": -0.8, "KO.AGRB|1": -0.8 } }, { skip: ["KO.AGRB|1"] }, { prob: 0.5 }, { snr: 4 }, { past: [] }, { past: [quake(SPOT, { nsta: 3 })] }, { past: [quake(SPOT, { smaj: 14 })] }, { spot: { lat: 39.3, lon: 43.3, depth: 8 } }]) assert.equal(seen(no).eng.events.length, 0, JSON.stringify(no).slice(0, 80));
});
test("sonradan bulunan sönük bir S gerçek S'yi, dolayısıyla tekrarı gizlemez", () => assert.equal(seen({ stray: 5 }).eng.events.length, 1));
test("yan yana iki istasyon yön göstermez: öbür yandaki deprem eskisinin yerine oturtulmaz", () => {
  const pair = ["KO.ISK", "KO.KAVV"], { lat, lon } = INV[pair[0]], [north, south] = [0.27, -0.27].map(d => ({ lat: lat + d, lon, depth: 8 }));
  assert.equal(seen({ pair, past: [quake(north, {}, pair)], spot: south }).eng.events.length, 0);
});
test("istasyonları birleştiren doğrunun öbür yakasındaki deprem, eskisinin yerine yazılmaz: iki S−P farkı ikisine de uyar", () => {
  const rad = Math.PI / 180, other = (s, [a, b]) => {                           // s'nin a–b doğrusuna göre aynası
    const A = INV[a], B = INV[b], kx = 111.32 * Math.cos(A.lat * rad), ky = 111.2, bx = (B.lon - A.lon) * kx, by = (B.lat - A.lat) * ky, x = (s.lon - A.lon) * kx, y = (s.lat - A.lat) * ky, k = (x * bx + y * by) / (bx * bx + by * by);
    return { ...s, lat: A.lat + (2 * k * by - y) / ky, lon: A.lon + (2 * k * bx - x) / kx };
  };
  for (const pair of [PAIR, ["KO.AGRB", "KO.VANB"]]) {
    const twin = other(SPOT, pair), three = s => [1, 2, 3].map(k => quake(s, { t0: T - 90000 * k }));
    assert.ok(km(twin, SPOT.lat, SPOT.lon) > 40);
    assert.equal(seen({ pair, spot: twin, past: [...three(SPOT), ...three(twin)] }).eng.events.length, 0, "iki yakada da deprem olur");
    const [e] = seen({ pair, past: three(SPOT) }).eng.events;
    assert.ok(e && km(e.sol, SPOT.lat, SPOT.lon) < 8, "deprem olan yakadaki bulunamadı");
  }
});
test("okumaları sonradan değişip farkları tutmaz olan tekrar geri çekilir", () => {
  const { eng, wait } = seen(), s = eng.picksOf(PAIR[0]).find(p => p.ph);
  for (const prob of [0.65, 0.7, 0.75]) eng.merge(s.key, 1, s.t + 1.2, prob, 0);
  assert.equal(wait(90).length, 0);
});
test("aynı anda yanlış yere oturtulmuş bir deprem varken tekrar ikinci bir deprem kurmaz", () => {
  const sol = { t0: T - 1, lat: SPOT.lat - 0.6, lon: SPOT.lon, depth: 10, rms: 0.4, dist: [], az: [], res: [] };
  assert.equal(seen({ there: [Object.assign(makeEvent(sol, [], 1.5, T + 30), { ml: [1.4, 0.2, 3] })] }).eng.events.length, 1);
});
test("bilinen yere daha yakın, çalışan bir istasyon suskunsa tekrar sayılmaz", () => {
  const pair = ["KO.AGRB", "KO.VANB"];                                          // en yakını KO.CLDR (29 km)
  assert.equal(seen({ pair }).wait(90).length, 1); assert.equal(seen({ pair, quiet: ["KO.CLDR"] }).wait(90).length, 0);
  assert.equal(seen({ pair, quiet: ["KO.MLAZ"] }).wait(90).length, 1);          // daha uzaktakinin suskunluğu kanıt değildir
});
