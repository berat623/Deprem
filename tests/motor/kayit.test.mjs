/* Buluttaki kalıcı kayıt (bulut/src/kayit.js), Durable Object SQLite'ı yerine node:sqlite ile. Bellekteki kayıtla aynı davranmalı. */
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { Store, inflate } from "../../bulut/src/kayit.js";
import { Memory } from "../../deprem/web/motor/store.js";

const db = () => { const d = new DatabaseSync(":memory:"); return { exec(q, ...a) { if (!a.length && q.includes(";")) { d.exec(q); return { toArray: () => [] }; } const rows = d.prepare(q).all(...a); return { toArray: () => rows }; } }; };
const NOW = 1.797e9, quake = (id, t0, mag, more = {}) => ({ id, t0, lat: 38, lon: 39, depth: 8, mag, npick: 9, place: { name: "Yer (İl)" }, first: { delay: 20 }, intensity: { max: 4, roman: "IV", radii: {} }, mech: [], stations: [1, 2, 3], updated: t0 + 60, ...more });

for (const [name, make] of [["bellek", () => new Memory()], ["SQLite", () => new Store(db(), NOW)]]) test(`kayıt (${name}): kaydet, listele, geri çek`, async () => {
  const s = make();
  s.save(quake("a", NOW - 9e5, 4.2)); s.save(quake("b", NOW - 100, 1.5)); s.save(quake("c", NOW - 50, 3)); s.save(quake("b", NOW - 99, 1.7, { npick: 12 }));
  assert.deepEqual(s.recent(NOW - 8e5).map(e => [e.id, e.mag]), [["c", 3], ["b", 1.7]]);
  assert.deepEqual(s.recent(0, 2).map(e => e.id), ["c", "a"]);
  assert.equal(s.recent(0)[0].place, "Yer (İl)"); assert.ok(!("stations" in s.recent(0)[0]));
  assert.deepEqual(s.get("b").stations, [1, 2, 3]); assert.equal(s.get("yok"), null);
  assert.deepEqual(s.known(NOW - 95, 38.5, 39), ["b", 12]); assert.equal(s.known(NOW - 95, 40, 39), null); assert.equal(s.known(NOW - 5, 38, 39), null);
  await s.saveWaves("b", [{ key: "KO.A", x: [[1, 2]] }]);
  const w = s.waves("b");
  assert.deepEqual(w instanceof Uint8Array ? JSON.parse(await inflate(w)) : w, [{ key: "KO.A", x: [[1, 2]] }]); assert.equal(s.waves("c"), null);
  s.cancel("b");
  assert.equal(s.get("b"), null); assert.equal(s.waves("b"), null); assert.deepEqual(s.recent(0).map(e => e.id), ["c", "a"]);
});

test("önceki sürümün geniş özetleri yeniden açılışta yenilenir", () => {
  const sql = db(), s = new Store(sql, NOW);
  s.save(quake("a", NOW - 100, 1.5, { place: { name: "Pütürge (Malatya)", near: "Söğütlü" } })); s.save(quake("b", NOW - 200, 2));
  sql.exec("UPDATE event SET brief = ? WHERE id = ?", JSON.stringify({ id: "a", t0: NOW - 100, front: [[1], [2]], place: "Pütürge (Malatya)" }), "a");
  const [a] = new Store(sql, NOW).recent(0);
  assert.deepEqual([a.id, a.near, a.mag, "front" in a], ["a", "Söğütlü", 1.5, false]);
});

test("yeniden açılışta kayıtlar durur; küçük depremlerin eski dalga çizimleri silinir", async () => {
  const sql = db(), s = new Store(sql, NOW);
  for (const [id, days, mag] of [["eski-kucuk", 31, 2], ["eski-buyuk", 31, 4.5], ["yeni", 3, 2]]) { s.save(quake(id, NOW - 86400 * days, mag)); await s.saveWaves(id, [id]); }
  const again = new Store(sql, NOW);
  assert.equal(again.recent(0).length, 3);
  assert.deepEqual(["eski-kucuk", "eski-buyuk", "yeni"].map(id => !!again.waves(id)), [false, true, true]);
});
