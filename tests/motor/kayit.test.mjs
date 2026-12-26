/* Buluttaki kalıcı kayıt (bulut/src/kayit.js), Durable Object SQLite'ı yerine node:sqlite ile. Bellekteki kayıtla aynı davranmalı. */
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { Store, inflate } from "../../bulut/src/kayit.js";
import { Memory } from "../../deprem/web/motor/store.js";

const db = () => { const d = new DatabaseSync(":memory:"); return { databaseSize: 0, exec(q, ...a) { if (!a.length && q.includes(";")) { d.exec(q); return { toArray: () => [] }; } const rows = d.prepare(q).all(...a); return { toArray: () => rows }; } }; };
const NOW = 1.797e9, quake = (id, t0, mag, more = {}) => ({ id, t0, lat: 38, lon: 39, depth: 8, mag, npick: 9, place: { name: "Yer (İl)" }, first: { delay: 20 }, intensity: { max: 4, roman: "IV", radii: {} }, mech: [], stations: [1, 2, 3], updated: t0 + 60, ...more });
const open = (sql = db(), more = {}) => new Store(sql, { clock: () => NOW, ...more }), read = async w => w && JSON.parse(await inflate(w));
/* Yazmaları sayan, sınır dolunca reddeden veritabanı */
function limited() { const d = db(), sql = { writes: 0, full: false, exec(q, ...a) { if (/^(INSERT|UPDATE|DELETE)/.test(q)) { if (sql.full) throw new Error("Exceeded allowed rows written"); sql.writes++; } return d.exec(q, ...a); } }; return sql; }

for (const [name, make] of [["bellek", () => new Memory()], ["SQLite", () => open()]]) test(`kayıt (${name}): kaydet, listele, geri çek`, async () => {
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
for (const [name, make] of [["bellek", () => new Memory()], ["SQLite", () => open()]]) test(`rapor (${name}): saklanır, yenisi eskisinin yerine geçer, depremle birlikte silinir`, () => {
  const s = make(), pdf = (name, ...data) => ({ name, data: Uint8Array.from(data) });
  s.save(quake("a", NOW - 900, 3.4)); s.save(quake("b", NOW - 100, 3, { lat: 39 }));
  s.saveReport("a", pdf("a.pdf", 1, 2), NOW - 800); s.saveReport("b", pdf("b.pdf", 5), NOW); s.saveReport("a", pdf("a2.pdf", 3, 4), NOW - 200);
  assert.deepEqual(s.report("a"), pdf("a2.pdf", 3, 4)); assert.equal(s.report("yok"), null);
  assert.deepEqual(s.reports().sort((x, y) => x.at - y.at), [{ id: "a", at: NOW - 200, t0: NOW - 900, lat: 38, lon: 39, mag: 3.4 }, { id: "b", at: NOW, t0: NOW - 100, lat: 39, lon: 39, mag: 3 }]);
  s.cancel("a"); assert.equal(s.report("a"), null);
  s.saveReport("b", null); assert.equal(s.report("b"), null); assert.deepEqual(s.reports(), []);
});
for (const [name, make] of [["bellek", () => new Memory()], ["SQLite", () => open()]]) test(`rapor denemesi (${name}): başlarken yazılır, bitince silinir`, async () => {
  const s = make();
  s.save(quake("c", NOW - 50, 3)); for (const id of ["a", "b", "c"]) await s.attempt(id, NOW);
  await s.attempt("a", null); s.cancel("c");
  assert.deepEqual(s.attempts(), [{ id: "b", at: NOW }]);
});
test("rapor denemesi diske yazılmadan hazırlığa geçilmez, yeniden açılışta durur", async () => {
  const sql = db(), steps = [], s = open(sql, { sync: async () => { await null; steps.push("yazıldı"); } });
  await s.attempt("a", NOW); steps.push("başladı");
  assert.deepEqual([steps, open(sql).attempts()], [["yazıldı", "başladı"], [{ id: "a", at: NOW }]]);
});
test("ikinci taramanın yeri ve o yerde kaç kez yarım kaldığı yeniden açılışta durur; günlük yazma ya da okuma sınırı dolunca tarama durmaz", () => {
  const sql = limited(), warned = [], s = open(sql, { warn: m => warned.push(m) }), memory = new Memory(), at = (at, tries = 0) => ({ at, tries });
  for (const v of [s, memory]) { assert.deepEqual(v.scanned(), at(0)); v.scanned(NOW - 900, 2); assert.deepEqual(v.scanned(), at(NOW - 900, 2)); assert.deepEqual(v.scanned(NOW), at(NOW)); }
  assert.deepEqual(open(sql).scanned(NOW, 1), at(NOW, 1)); assert.deepEqual(open(sql).scanned(), at(NOW, 1));
  sql.full = true;
  assert.deepEqual(s.scanned(NOW + 1200), at(NOW + 1200)); assert.equal(warned.length, 1); assert.deepEqual(open(sql).scanned(), at(NOW, 1));
  s.run = () => { throw new Error("okuma sınırı doldu"); };
  assert.deepEqual(s.scanned(), at(NOW + 1200));
});
test("liste bellekten gelir: sayfa açılışı ve rapor tabloyu okumaz, ücretsiz planın günlük okuma sınırı dolmaz", () => {
  const sql = db(), old = open(sql), day = 86400;
  for (const [id, days, mag] of [["a", .1, 1], ["b", 2, 3], ["c", 36, 2], ["cok-eski", 60, 4]]) old.save(quake(id, NOW - days * day, mag));
  let reads = 0; const s = open({ exec: (q, ...v) => { if (/SELECT/.test(q)) reads++; return sql.exec(q, ...v); } }), ids = (...a) => s.recent(...a).map(e => e.id);
  reads = 0;
  assert.deepEqual([ids(NOW - 7 * day), ids(NOW - 37 * day), ids(NOW - 37 * day, 2)], [["a", "b"], ["a", "b", "c"], ["b", "c"]]);       // bir haftalık raporun 30 gün öncesi de
  s.save(quake("yeni", NOW + 60, 1.2)); s.save(quake("b", NOW - 2 * day, 3.3)); s.cancel("a");
  assert.deepEqual([ids(NOW - 7 * day), s.recent(NOW - 7 * day)[1].mag, reads], [["yeni", "b"], 3.3, 0]);
  assert.deepEqual(ids(0), ["yeni", "b", "c", "cok-eski"]);                    // eskiler istenirse tablodan
  const before = (...a) => s.before(...a).map(e => e.id); reads = 0;
  assert.deepEqual([before(NOW, 2), before(NOW + 99, 1), reads], [["b", "c"], ["yeni"], 0]);                                               // listenin devamı da bellekten, bitince tablodan
  assert.deepEqual([before(NOW, 9), before(NOW - 50 * day, 9), before(NOW - 70 * day, 9)], [["b", "c", "cok-eski"], ["cok-eski"], []]);
});
test("etkin depremin değişen çözümü ve çizimi gittikçe seyrek yazılır, arada bellektekiler geçerlidir: büyük bir artçı dizisinde günlük yazma sınırı dolmaz", async () => {
  let t = NOW, n = 0; const sql = limited(), s = open(sql, { clock: () => t }), at = [];
  for (let k = 0; k <= 140; k++) {
    t = NOW + 10 * k; s.save(quake("a", NOW + k / 100, 3 + k / 100, { npick: 9 + k })); await s.saveWaves("a", [k]); s.flush();
    assert.deepEqual([s.get("a").mag, s.recent(NOW - 9)[0].mag, await read(s.waves("a")), s.known(NOW, 38, 39)], [3 + k / 100, 3 + k / 100, [k], ["a", 9 + k]]);
    if (sql.writes > n) { assert.equal(sql.writes, n + 2); n = sql.writes; at.push(10 * k); }
  }
  assert.deepEqual([at, open(sql).get("a").mag], [[0, 60, 180, 420, 900], 3.9]);
  s.save(quake("a", NOW, 6, { status: "kesin" })); assert.equal(open(sql).get("a").mag, 6);                                                     // son hâli beklemez
  for (let k = 0; k < 2; k++) { t += 2000; s.flush(); }
  assert.deepEqual([await read(open(sql).waves("a")), s.fresh.size], [[140], 0]);                                                                 // bellekte iz kalmaz
});
test("günlük yazma sınırı dolarsa motor sürer: depremler bellekten sunulur, sınır açılınca yazılır, geri çekilen silinir", async () => {
  let t = NOW; const sql = limited(), warned = [], warn = m => warned.push(m), s = open(sql, { clock: () => t, warn });
  s.save(quake("a", NOW - 900, 3)); s.flush(); sql.full = true;
  s.save(quake("b", NOW, 5)); await s.saveWaves("b", [1]); s.cancel("a"); s.flush();
  assert.deepEqual([s.recent(NOW - 1000).map(e => e.id), s.get("b").mag, await read(s.waves("b")), s.known(NOW, 38, 39), warned.length], [["b"], 5, [1], ["b", 9], 1]);
  assert.deepEqual(open(sql, { warn }).recent(0).map(e => e.id), ["a"]);        // sınır doluyken yeniden açılabilir
  sql.full = false; t += 900; s.flush();
  const again = open(sql); assert.deepEqual([again.recent(0).map(e => e.id), await read(again.waves("b"))], [["b"], [1]]);
});
test("yer azalınca 4.0'dan küçük en eski depremlerin çizimleri silinir: ücretsiz planda 1 GB var", async () => {
  let t = NOW; const sql = db(), s = open(sql, { clock: () => t }), left = () => ["buyuk", "eski", "orta", "yeni"].map(id => +!!s.waves(id)).join("");
  for (const [id, days, mag] of [["buyuk", 90, 4.5], ["eski", 60, 2], ["orta", 8, 3.9], ["yeni", 1, 2]]) { s.save(quake(id, NOW - 86400 * days, mag)); await s.saveWaves(id, [id]); }
  t += 4000; s.flush(); assert.equal(left(), "1111");
  sql.databaseSize = 8e8; s.flush(); assert.equal(left(), "1111"); t += 4000; s.flush(); assert.equal(left(), "1011");                     // saatte bir bakılır, her seferinde yirmide biri
  t += 4000; s.flush(); assert.equal(left(), "1001"); sql.databaseSize = 6e8; t += 4000; s.flush(); assert.equal(left(), "1001");
});
test("motorun günlük sınırlara ne kadar yaklaştığı görülür: açılalı yazılan ve okunan satırlar, kaplanan yer", () => {
  const d = db(), s = open({ databaseSize: 12.4e6, exec: (q, ...a) => { const c = d.exec(q, ...a); return { rowsWritten: /^INSERT/.test(q) ? 3 : 0, rowsRead: /^SELECT/.test(q) ? 1 : 0, toArray: c.toArray }; } }), { read } = s.usage();
  s.save(quake("a", NOW, 3)); s.save(quake("b", NOW, 3)); s.get("yok");
  assert.deepEqual(s.usage(), { since: NOW, written: 6, read: read + 1, mb: 12 });
});
test("çizimi sıkıştırılırken geri çekilen depremin çizimi yazılmaz", async () => {
  const sql = db(), s = open(sql); s.save(quake("a", NOW, 2));
  const saving = s.saveWaves("a", [1]); s.cancel("a"); await saving;
  assert.equal(s.waves("a"), null); assert.equal(open(sql).waves("a"), null);
});

test("aynı depremin yeniden başlatmadan kalan ikinci kaydı açılışta silinir, gerçek ikiz deprem kalır", async () => {
  const sql = db(), s = open(sql), rhodes = (id, t0, lon, npick = 17) => quake(id, t0, 2.4, { lat: 35.965, lon, npick });
  s.save(rhodes("161719", NOW - 900.9, 28.35)); s.save(rhodes("161733", NOW - 900, 28.416)); await s.saveWaves("161719", [1]);
  s.save(rhodes("artci", NOW - 892, 28.4)); s.save(rhodes("baska", NOW - 900, 30)); s.save(rhodes("yoksul", NOW - 899, 28.41, 9));
  s.save(quake("ilk", NOW - 500, 2, { twin: "ikiz" })); s.save(quake("ikiz", NOW - 498, 1.8, { twin: "ilk" }));                                // motorun ayırdığı iki deprem
  const again = open(sql);
  assert.deepEqual(again.recent(0).map(e => e.id).sort(), ["161733", "artci", "baska", "ikiz", "ilk"]); assert.deepEqual(again.known(NOW - 500, 38, 39), ["ilk", 9, "ikiz"]); assert.equal(again.waves("161719"), null);
});

test("yeniden açılışta kayıtlar ve çizimler durur", async () => {
  const sql = db(), s = open(sql);
  for (const [id, days] of [["eski", 60], ["yeni", 3]]) { s.save(quake(id, NOW - 86400 * days, 2)); await s.saveWaves(id, [id]); }
  const again = open(sql);
  assert.deepEqual([again.recent(0).map(e => e.id), await read(again.waves("eski")), await read(again.waves("yeni"))], [["yeni", "eski"], ["eski"], ["yeni"]]);
});
