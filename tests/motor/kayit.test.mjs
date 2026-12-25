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
  assert.equal(s.known(NOW - 95, 38.5, 39, new Set(["b"])), null);              // bakılmayacak kimlik
  s.save(quake("ikiz", NOW - 91, 2)); assert.deepEqual(s.known(NOW - 92, 38, 39), ["ikiz", 9]); s.cancel("ikiz");                 // arka arkaya iki depremden zamanca yakın olan
  await s.saveWaves("b", [{ key: "KO.A", x: [[1, 2]] }]);
  const w = s.waves("b");
  assert.deepEqual(w instanceof Uint8Array ? JSON.parse(await inflate(w)) : w, [{ key: "KO.A", x: [[1, 2]] }]); assert.equal(s.waves("c"), null);
  assert.deepEqual([s.between(0, NOW - 50, 5).map(e => [e.id, e.stations.length]), s.between(NOW - 9e5, NOW, 1).map(e => e.id)], [[["a", 3], ["b", 3]], ["b"]]);               // eskiden yeniye, uçlar dışarıda
  s.cancel("b");
  assert.equal(s.get("b"), null); assert.equal(s.waves("b"), null); assert.deepEqual(s.recent(0).map(e => e.id), ["c", "a"]);
});
for (const [name, make] of [["bellek", () => new Memory()], ["SQLite", () => new Store(db(), NOW)]]) test(`rapor (${name}): saklanır, yenisi eskisinin yerine geçer, depremle birlikte silinir`, () => {
  const s = make(), pdf = (name, ...data) => ({ name, data: Uint8Array.from(data) });
  s.save(quake("a", NOW - 900, 3.4)); s.save(quake("b", NOW - 100, 3, { lat: 39 }));
  s.saveReport("a", pdf("a.pdf", 1, 2), NOW - 800); s.saveReport("b", pdf("b.pdf", 5), NOW); s.saveReport("a", pdf("a2.pdf", 3, 4), NOW - 200);
  assert.deepEqual(s.report("a"), pdf("a2.pdf", 3, 4)); assert.equal(s.report("yok"), null);
  assert.deepEqual(s.reports().sort((x, y) => x.at - y.at), [{ id: "a", at: NOW - 200, t0: NOW - 900, lat: 38, lon: 39 }, { id: "b", at: NOW, t0: NOW - 100, lat: 39, lon: 39 }]);
  s.cancel("a"); assert.equal(s.report("a"), null);
  s.saveReport("b", null); assert.equal(s.report("b"), null); assert.deepEqual(s.reports(), []);
});
for (const [name, make] of [["bellek", () => new Memory()], ["SQLite", () => new Store(db(), NOW)]]) test(`rapor denemesi (${name}): başlarken yazılır, bitince silinir`, async () => {
  const s = make();
  s.save(quake("c", NOW - 50, 3)); for (const id of ["a", "b", "c"]) await s.attempt(id, NOW);
  await s.attempt("a", null); s.cancel("c");
  assert.deepEqual(s.attempts(), [{ id: "b", at: NOW }]);
});
test("rapor denemesi diske yazılmadan hazırlığa geçilmez, yeniden açılışta durur", async () => {
  const sql = db(), steps = [], s = new Store(sql, NOW, async () => { await null; steps.push("yazıldı"); });
  await s.attempt("a", NOW); steps.push("başladı");
  assert.deepEqual([steps, new Store(sql, NOW).attempts()], [["yazıldı", "başladı"], [{ id: "a", at: NOW }]]);
});
test("liste bellekten gelir: sayfa açılışı ve rapor tabloyu okumaz, ücretsiz planın günlük okuma sınırı dolmaz", () => {
  const sql = db(), old = new Store(sql, NOW), day = 86400;
  for (const [id, days, mag] of [["a", .1, 1], ["b", 2, 3], ["c", 20, 2], ["cok-eski", 60, 4]]) old.save(quake(id, NOW - days * day, mag));
  let reads = 0; const s = new Store({ exec: (q, ...v) => { if (/SELECT/.test(q)) reads++; return sql.exec(q, ...v); } }, NOW), ids = (...a) => s.recent(...a).map(e => e.id);
  reads = 0;
  assert.deepEqual([ids(NOW - 7 * day), ids(NOW - 30 * day), ids(NOW - 30 * day, 2)], [["a", "b"], ["a", "b", "c"], ["b", "c"]]);
  s.save(quake("yeni", NOW + 60, 1.2)); s.save(quake("b", NOW - 2 * day, 3.3)); s.cancel("a");
  assert.deepEqual([ids(NOW - 7 * day), s.recent(NOW - 7 * day)[1].mag, reads], [["yeni", "b"], 3.3, 0]);
  assert.deepEqual(ids(0), ["yeni", "b", "c", "cok-eski"]);                    // eskiler istenirse tablodan
});
test("raporların en yeni 400'ü saklanır, ücretsiz plandaki yer dolmaz", () => {
  const sql = db(), s = new Store(sql, NOW);
  for (let i = 0; i < 403; i++) { s.save(quake(`e${i}`, NOW - 1e6 + 1000 * i, 3.1)); s.saveReport(`e${i}`, { name: "r.pdf", data: Uint8Array.of(1) }, NOW - 1e6 + 1000 * i); }
  const again = new Store(sql, NOW);
  assert.equal(again.reports().length, 400); assert.deepEqual(["e2", "e3"].map(id => !!again.report(id)), [false, true]);
});

test("önceki sürümün geniş özetleri yeniden açılışta yenilenir", () => {
  const sql = db(), s = new Store(sql, NOW);
  s.save(quake("a", NOW - 100, 1.5, { place: { name: "Pütürge (Malatya)", near: "Söğütlü" } })); s.save(quake("b", NOW - 200, 2));
  sql.exec("UPDATE event SET brief = ? WHERE id = ?", JSON.stringify({ id: "a", t0: NOW - 100, front: [[1], [2]], place: "Pütürge (Malatya)" }), "a");
  const [a] = new Store(sql, NOW).recent(0);
  assert.deepEqual([a.id, a.near, a.mag, "front" in a], ["a", "Söğütlü", 1.5, false]);
});

test("aynı depremin yeniden başlatmadan kalan ikinci kaydı açılışta silinir, gerçek ikiz deprem kalır", async () => {
  const sql = db(), s = new Store(sql, NOW), rhodes = (id, t0, lon, npick = 17) => quake(id, t0, 2.4, { lat: 35.965, lon, npick });
  s.save(rhodes("161719", NOW - 900.9, 28.35)); s.save(rhodes("161733", NOW - 900, 28.416)); await s.saveWaves("161719", [1]);
  s.save(rhodes("artci", NOW - 892, 28.4)); s.save(rhodes("baska", NOW - 900, 30)); s.save(rhodes("yoksul", NOW - 899, 28.41, 9));
  const again = new Store(sql, NOW);
  assert.deepEqual(again.recent(0).map(e => e.id).sort(), ["161733", "artci", "baska"]); assert.equal(again.waves("161719"), null);
});

test("yeniden açılışta kayıtlar durur; küçük depremlerin eski dalga çizimleri silinir", async () => {
  const sql = db(), s = new Store(sql, NOW);
  for (const [id, days, mag] of [["eski-kucuk", 31, 2], ["eski-buyuk", 31, 4.5], ["yeni", 3, 2]]) { s.save(quake(id, NOW - 86400 * days, mag)); await s.saveWaves(id, [id]); }
  const again = new Store(sql, NOW);
  assert.equal(again.recent(0).length, 3);
  assert.deepEqual(["eski-kucuk", "eski-buyuk", "yeni"].map(id => !!again.waves(id)), [false, true, true]);
});
