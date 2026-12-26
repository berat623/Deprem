/* Ziyaretçi seli: motorun günlük istek hakkı ziyaretçiyle tükenmez (bulut/src/kota.js, kapi.js), canlı bağlantı kuramayan sayfa listeyi kopyadan gösterir (backup.js) */
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mock, test } from "node:test";
import { gate } from "../../bulut/src/kapi.js";
import { Quota } from "../../bulut/src/kota.js";
import { open, settle } from "./sayfa.mjs";

const DAY = 86400, START = 20000 * DAY;                                         // UTC gece yarısı
const table = () => { const db = new DatabaseSync(":memory:"); return { exec(q, ...v) { const s = db.prepare(q), rows = s.columns().length ? s.all(...v) : (s.run(...v), []); return { toArray: () => rows }; } }; };

/* Bir gün: motorun kendi işi (10 s'de bir uyanma ve nabız, dakikada bir dış nabız), saniyede `rate` ziyaretçi; web: EarthScope'un yedek kapısı da açık */
function day(rate, web = 0) {
  let now = START, used = 0, served = 0;
  const q = new Quota(table(), () => now), spend = () => { q.spend(); used++; }, shut = {};
  for (let s = 0; s < DAY; s++, now++) {
    if (s % 10 === 0) { spend(); spend(); }
    if (s % 60 === 0) spend();
    if (web && q.spare()) { for (let k = 0; k < web; k++) q.frame(); used += web / 20; }
    for (let k = 0; k < rate; k++) {
      const path = k % 2 ? "ws" : "api/hello";
      if (shut[path] > now) continue;                                           // reddi kapı saklar (kapi.js)
      spend(); const wait = q.refuse(path, 0);
      if (wait) shut[path] = now + wait; else served++;
    }
  }
  return { used, served };
}

test("ziyaretçi ne kadar çok olursa olsun motorun günlük hakkı bitmez", () => {
  const calm = day(0); assert.ok(calm.used < 19500);
  for (const [rate, web] of [[1, 0], [6, 0], [6, 15]]) { const { used, served } = day(rate, web); assert.ok(used < 1e5, `${rate}/s: ${used}`); assert.ok(served > (web ? 5000 : 50000), `${served}`); }
});
test("yedek kapı açıkken yeni bağlantılar ona yer bırakır; hak azalınca önce ziyaretçi, sonra yedek kapı durur", () => {
  let now = START + DAY / 2;
  const q = new Quota(table(), () => now);
  q.spend(60000); assert.equal(q.refuse("ws", 5), 0);
  q.frame(); assert.ok(q.refuse("ws", 5) > 60); assert.equal(q.refuse("api/hello", 5), 0); assert.ok(q.spare());
  now += 700; assert.equal(q.refuse("ws", 5), 0);                              // yedek kapı kapanalı on dakikadan çok oldu
  q.spend(25500); assert.ok(q.refuse("ws", 5) && q.refuse("api/hello", 5) && !q.spare());
  now = START + DAY; assert.equal(q.refuse("ws", 5), 0);                       // 03.00'te sayaç sıfırlanır
});
test("bağlantılar birden gelirse saniyede elliden çoğu ve iki binden fazlası beklemeye alınır", () => {
  let now = START + 5; const q = new Quota(table(), () => now), waits = Array.from({ length: 60 }, () => q.refuse("ws", 10));
  assert.equal(waits.filter(w => !w).length, 50); assert.ok(waits.at(-1) > 0 && waits.at(-1) < 10);
  now++; assert.equal(q.refuse("ws", 10), 0); assert.ok(q.refuse("ws", 2000) > 60);
});
test("motor yeniden açılınca sayaç kaldığı yerden sürer", () => {
  let now = START + 3600; const sql = table(), q = new Quota(sql, () => now);
  q.spend(40000); q.save(); now += 30; q.spend(100); q.save();
  assert.equal(new Quota(sql, () => now).used, 40000);                         // dakikada birden sık yazılmaz
  now += 60; q.save(); assert.equal(new Quota(sql, () => now).used, 40100);
  now += DAY; const next = new Quota(sql, () => now); next.spend(); assert.equal(next.used, 1);
});

/* Cloudflare önbelleğinin sınamadaki karşılığı */
function stage(answer) {
  let now = 0; const kept = new Map(), calls = [], jobs = [];
  const cache = { match: async k => { const r = kept.get(String(k.url ?? k)); return r && r.until > now ? r.copy.clone() : undefined; }, put: async (k, r) => void kept.set(String(k.url ?? k), { copy: r, until: now + +/max-age=(\d+)/.exec(r.headers.get("Cache-Control"))[1] }) };
  const ask = async path => { const r = await gate(new Request(`https://m.dev/${path}`), { cache, motor: { fetch: async q => { calls.push(new URL(q.url).pathname); return answer(q); } }, later: p => jobs.push(p) }); await Promise.all(jobs); return r; };
  return { ask, calls, wait: s => { now += s; } };
}
const list = () => Response.json([1], { headers: { "Cache-Control": "public, max-age=30", "Access-Control-Allow-Origin": "*" } });
test("aynı yanıt motora bir kez sorulur, süresi dolunca yenilenir; sağlık sorusu ve bulunamayan saklanmaz", async () => {
  const { ask, calls, wait } = stage(q => q.url.endsWith("hello") ? list() : new Response("x", { status: q.url.endsWith("yok") ? 404 : 200, headers: { "Cache-Control": "no-cache" } }));
  for (let k = 0; k < 5; k++) { const r = await ask("api/hello"); assert.deepEqual([r.status, await r.json(), r.headers.get("Access-Control-Allow-Origin")], [200, [1], "*"]); }
  assert.equal(calls.length, 1); wait(31); await ask("api/hello"); assert.equal(calls.length, 2);
  for (const path of ["healthz", "healthz", "api/events/yok", "api/events/yok"]) await ask(path);
  assert.equal(calls.length, 6);
});
test("motorun sıkıştırdığı yanıt önbellekten de aynı baytlarla çıkar; kopyası sıkışık diye işaretlenmez", async () => {
  const raw = new Uint8Array([31, 139, 8, 0, 7]), kept = [], motor = { fetch: async () => new Response(raw, { headers: { "Cache-Control": "public, max-age=30", "Content-Type": "application/json", "X-Packed": "gzip" } }) }, jobs = [];
  const cache = { match: async k => kept.find(x => x[0] === k)?.[1].clone(), put: async (k, r) => void kept.push([k, r]) };
  for (let k = 0; k < 2; k++) {
    const r = await gate(new Request("https://m.dev/api/events/a/waves"), { cache, motor, later: p => jobs.push(p) }); await Promise.all(jobs);
    assert.deepEqual([r.status, r.headers.get("Content-Encoding"), r.headers.get("X-Packed"), r.headers.get("Content-Type")], [200, "gzip", null, "application/json"]); assert.deepEqual(new Uint8Array(await r.arrayBuffer()), raw);
  }
  assert.equal(kept.length, 1); assert.equal(kept[0][1].headers.get("Content-Encoding"), null);
});
test("motor dolu deyince süresi dolana dek yeniden sorulmaz; eldeki kopya verilmeyi sürdürür", async () => {
  let full = false;
  const { ask, calls, wait } = stage(q => q.url.endsWith("/ws") || full ? new Response("dolu", { status: 503, headers: { "Retry-After": "300" } }) : list());
  await ask("api/hello"); full = true;
  for (let k = 0; k < 9; k++) assert.equal((await ask("ws")).status, 503);
  assert.deepEqual(calls, ["/api/hello", "/ws"]); assert.equal((await ask("api/hello")).status, 200);                                  // bağlantının reddi listeyi kapatmaz
  wait(40); for (let k = 0; k < 9; k++) assert.equal((await ask("api/hello")).status, 503);
  assert.equal(calls.length, 3); wait(301); full = false; assert.equal((await ask("api/hello")).status, 200);
});
test("günlük sınır dolduysa nesne hata verir: kapı bunu da hatırlar", async () => {
  const { ask, calls } = stage(() => { throw new Error("Exceeded allowed volume of requests in Durable Objects free tier."); });
  for (let k = 0; k < 5; k++) { const r = await ask("api/hello"); assert.equal(r.status, 503); assert.equal(r.headers.get("Access-Control-Allow-Origin"), "*"); }
  assert.equal(calls.length, 1);
});

test("canlı bağlantı kurulamıyorsa liste motorun saklanan yanıtından, o da yoksa sitenin kendi kopyasından gelir", async () => {
  const start = 1798070400, quake = (id, ago) => ({ id, t0: start - ago, lat: 38.2, lon: 38.3, depth: 9, mag: 5.1, magtype: "ML", grade: "B", nsta: 25, place: "Pütürge (Malatya)", updated: start }), sockets = [], asked = [];
  mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: start * 1000 });
  let up = false, files = { "https://b.dev/api/hello": { now: start - 20, tiles: "", total: 1, events: [quake("a", 900)] } };
  const { node, page, fire } = open({ depo: "x/y", motor: "https://a.dev/ https://b.dev/" }, { WebSocket: class { constructor(url) { this.url = url; sockets.push(this); setImmediate(() => up ? this.onopen() : this.onclose()); } close() {} }, fetch: async url => { asked.push(url = String(url)); return { ok: url in files, json: async () => files[url] }; } });
  const { S } = await import("../../deprem/web/app.js"), box = () => node(".top").next, pass = async s => { for (let k = 0; k < s; k += 5) { mock.timers.tick(5000); await settle(); } };
  await settle(); assert.equal(sockets[0].url, "wss://a.dev/ws");
  assert.deepEqual([...S.events.keys()], ["a"]); assert.match(box().kids.join(""), /^Son güncelleme 02:59:40$/);                                    // Türkiye saati
  files["https://b.dev/api/hello"] = { now: start + 50, tiles: "", total: 2, events: [quake("b", -30), quake("a", 900)] };
  await pass(70); assert.deepEqual([...S.events.keys()], ["b", "a"]); assert.deepEqual(sockets.map(s => s.url), ["wss://a.dev/ws", "wss://b.dev/ws"], "kopya varken motor sık aranmamalı");
  page.hidden = true; await pass(1200); const n = asked.length; await pass(1200); assert.equal(asked.length, n, "arkadaki sekme istek harcamamalı");
  assert.ok(sockets.length > 5); page.hidden = false; fire("visibilitychange"); await settle(); assert.ok(asked.length > n);

  files = { "son.json": { now: start + 2500, tiles: "", total: 1, events: [quake("c", -2400)] } };
  await pass(660); assert.deepEqual([...S.events.keys()].slice(0, 1), ["c"]);
  up = true; await pass(400); assert.equal(box().shown, false);
  const last = asked.length; await pass(1300); assert.equal(asked.length, last, "canlı bağlantı varken kopya sorulmamalı");
  mock.timers.reset();
});
test("hiçbir kopya yoksa ve bağlantı da kurulamıyorsa motoru bu cihazda çalıştırma seçeneği çıkar", async () => {
  const { S } = await import("../../deprem/web/app.js"), { copy, stop } = await import("../../deprem/web/backup.js"), box = document.querySelector(".top").next; globalThis.fetch = async () => ({ ok: false }); stop();
  await copy(["https://a.dev/"], false); assert.equal(box.shown, false); assert.ok(!S.copy);
  await copy(["https://a.dev/"], true); assert.equal(box.shown, true); assert.match(box.kids[0], /^Ana motora şu an ulaşılamıyor/); stop(); assert.equal(box.shown, false);
});
test("ayrıntı, listedeki sürümün numarasıyla istenir: saklanan eski yanıt yeni çözümün yerine geçmez", async () => {
  const { S } = await import("../../deprem/web/app.js"), asked = []; globalThis.fetch = async url => { asked.push(String(url)); return { ok: false }; };
  S.events = new Map([["q", { id: "q", updated: 12.5 }]]); await S.ask("api/events/q"); await S.ask("api/events/q/waves"); await S.ask("api/events?before=5");
  assert.deepEqual(asked.map(u => u.replace(/^https:\/\/..?dev\//, "").replace(/^https:\/\/[ab]\.dev\//, "")), ["api/events/q?v=12.5", "api/events/q/waves?v=12.5", "api/events?before=5"]);
});
