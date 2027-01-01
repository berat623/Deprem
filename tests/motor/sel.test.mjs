/* Ziyaretçi seli: motorun günlük istek hakkı ziyaretçiyle tükenmez (bulut/src/kota.js, kapi.js), canlı bağlantı kuramayan sayfa listeyi kopyadan gösterir (backup.js) */
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mock, test } from "node:test";
import { ALLOWED_ORIGIN, canonical, gate, ipKey, preflight } from "../../bulut/src/kapi.js";
import { Quota, breathless, price, shelve } from "../../bulut/src/kota.js";
import { open, settle } from "./sayfa.mjs";

const DAY = 86400, START = 20000 * DAY;                                         // UTC gece yarısı
const table = () => { const db = new DatabaseSync(":memory:"); return { exec(q, ...v) { const s = db.prepare(q), rows = s.columns().length ? s.all(...v) : (s.run(...v), []); return { toArray: () => rows }; } }; };

/* Bir gün: motorun kendi işi (20 s'de bir nefes, dakikada bir uyanma ve dış nabız), saniyede `rate` ziyaretçi; web: EarthScope'un yedek kapısı da açık */
function day(rate, web = 0) {
  let now = START, used = 0, served = 0;
  const q = new Quota(table(), () => now), spend = () => { q.spend(); used++; }, shut = {};
  for (let s = 0; s < DAY; s++, now++) {
    if (s % 20 === 0) spend();
    if (s % 60 === 0) { spend(); spend(); }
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
  const calm = day(0); assert.ok(calm.used < 7500);
  for (const [rate, web] of [[1, 0], [6, 0], [6, 15]]) { const { used, served } = day(rate, web); assert.ok(used < 1e5, `${rate}/s: ${used}`); assert.ok(served > (web ? 10000 : 60000), `${served}`); }
});
test("yedek kapı açıkken yeni bağlantılar ona yer bırakır; hak azalınca önce ziyaretçi, sonra yedek kapı durur", () => {
  let now = START + DAY / 2;
  const q = new Quota(table(), () => now);
  q.spend(60000); assert.equal(q.refuse("ws", 5), 0);
  q.frame(); assert.ok(q.refuse("ws", 5) > 60); assert.equal(q.refuse("api/hello", 5), 0); assert.ok(q.spare());
  now += 700; assert.equal(q.refuse("ws", 5), 0);                              // yedek kapı kapanalı on dakikadan çok oldu
  q.spend(34600); assert.ok(q.refuse("ws", 5) && q.refuse("api/hello", 5) && !q.spare());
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
const list = () => Response.json([1], { headers: { "Cache-Control": "public, max-age=30", "Access-Control-Allow-Origin": ALLOWED_ORIGIN } });
test("aynı yanıt motora bir kez sorulur, süresi dolunca yenilenir; sağlık sorusu ve bulunamayan saklanmaz", async () => {
  const { ask, calls, wait } = stage(q => q.url.endsWith("hello") ? list() : new Response("x", { status: q.url.endsWith("yok") ? 404 : 200, headers: { "Cache-Control": "no-cache" } }));
  for (let k = 0; k < 5; k++) { const r = await ask("api/hello"); assert.deepEqual([r.status, await r.json(), r.headers.get("Access-Control-Allow-Origin")], [200, [1], ALLOWED_ORIGIN]); }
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
  for (let k = 0; k < 5; k++) { const r = await ask("api/hello"); assert.equal(r.status, 503); assert.equal(r.headers.get("Access-Control-Allow-Origin"), ALLOWED_ORIGIN); }
  assert.equal(calls.length, 1);
});

test("canlı bağlantı kurulamıyorsa liste motorun saklanan yanıtından, o da yoksa sitenin kendi kopyasından gelir", async () => {
  const start = 1798070400, quake = (id, ago) => ({ id, t0: start - ago, lat: 38.2, lon: 38.3, depth: 9, mag: 5.1, magtype: "ML", nsta: 25, place: "Pütürge (Malatya)", updated: start }), sockets = [], asked = [];
  mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: start * 1000 });
  let up = false, files = { "https://b.dev/api/hello?slim=1": { now: start - 20, tiles: "", total: 1, events: [quake("a", 900)] } };
  const { node, page, fire } = open({ depo: "x/y", motor: "https://a.dev/ https://b.dev/" }, { WebSocket: class { constructor(url) { this.url = url; sockets.push(this); setImmediate(() => up ? this.onopen() : this.onclose()); } close() {} }, fetch: async url => { asked.push(url = String(url)); return { ok: url in files, json: async () => files[url] }; } });
  const { S } = await import("../../deprem/web/app.js"), box = () => node(".top").next, pass = async s => { for (let k = 0; k < s; k += 5) { mock.timers.tick(5000); await settle(); } };
  await settle(); assert.equal(sockets[0].url, "wss://a.dev/ws?t=0");
  assert.deepEqual([...S.events.keys()], ["a"]); assert.match(box().kids.join(""), /^Son güncelleme 02:59:40$/);                                    // Türkiye saati
  files["https://b.dev/api/hello?slim=1"] = { now: start + 50, tiles: "", total: 2, events: [quake("b", -30), quake("a", 900)] };
  await pass(70); assert.deepEqual([...S.events.keys()], ["b", "a"]); assert.deepEqual(sockets.map(s => s.url.split("?")[0]), ["wss://a.dev/ws", "wss://b.dev/ws"], "kopya varken motor sık aranmamalı");
  page.hidden = true; await pass(1200); const n = asked.length; await pass(1200); assert.equal(asked.length, n, "arkadaki sekme istek harcamamalı");
  assert.ok(sockets.length > 5); page.hidden = false; fire("visibilitychange"); await settle(); assert.ok(asked.length > n);

  files = { "son.json": { now: start + 2500, tiles: "", total: 1, events: [quake("c", -2400)] } };
  await pass(660); assert.deepEqual([...S.events.keys()].slice(0, 1), ["c"]);
  up = true; await pass(400); assert.equal(box().shown, false);
  const last = asked.length; await pass(1300); assert.equal(asked.length, last, "canlı bağlantı varken kopya sorulmamalı");
  mock.timers.reset();
});
test("ayrıntı, listedeki sürümün numarasıyla istenir: saklanan eski yanıt yeni çözümün yerine geçmez", async () => {
  const { S } = await import("../../deprem/web/app.js"), asked = []; globalThis.fetch = async url => { asked.push(String(url)); return { ok: false }; };
  S.events = new Map([["q", { id: "q", updated: 12.5 }]]); await S.ask("api/events/q"); await S.ask("api/events/q/waves"); await S.ask("api/events?before=5");
  assert.deepEqual(asked.map(u => u.replace(/^https:\/\/..?dev\//, "").replace(/^https:\/\/[ab]\.dev\//, "")), ["api/events/q?v=12.5", "api/events/q/waves?v=12.5", "api/events?before=5"]);
});

test("harici API kotası EarthScope yedeğini ve api/hello'yu tüketmez; saniyedeki önbellek dışı API sınırı çalışır", () => {
  let now = START + DAY / 2;
  const q = new Quota(table(), () => now);
  q.spend(88750);                                                               // kalan ~1250: harici API durur, EarthScope yedeği (>1000) ve api/hello sürer
  assert.ok(q.refuse("api/events", 0) > 60);
  assert.equal(q.refuse("api/hello", 0), 0); assert.equal(q.refuse("healthz", 0), 0); assert.ok(q.spare());
  now = START + DAY + 5;
  const burst = Array.from({ length: 65 }, () => q.refuse("api/events", 0));
  assert.equal(burst.filter(w => !w).length, 30); assert.equal(burst.at(-1), 2);
  now++; assert.equal(q.refuse("api/events", 0), 0);
});

test("API kenar koruması: önbellek delme engellenir, geçersiz yol/parametre ve bozuk kodlama motora ulaşmaz", async () => {
  const { ask, calls } = stage(q => Response.json([{ id: "1" }], { headers: { "Cache-Control": "public, max-age=30", ETag: 'W/"e-1"' } }));
  /* Aynı sorgunun farklı yazımları ve bilinmeyen parametreler tek önbellek anahtarına iner */
  for (const p of ["api/events", "api/events?_=1&utm_source=x", "api/events?hours=168&minmag=-9"]) assert.equal((await ask(p)).status, 200);
  assert.equal(calls.length, 1);
  for (const p of ["api/events?minmag=2.01&hours=24.0001", "api/events?hours=24&minmag=2&foo=bar"]) assert.equal((await ask(p)).status, 200);
  assert.equal(calls.length, 2);
  /* Sınır dışı saat (SQLite tarama saldırısı), geçersiz sayı, bozuk URL kodlaması ve prototip adları motora ulaşmaz */
  assert.equal((await ask("api/events?hours=999999")).status, 400);
  assert.equal((await ask("api/events?hours=abc")).status, 400);
  assert.equal((await ask("api/events?before=-1")).status, 400);
  assert.equal((await ask("api/trace/%ZZ")).status, 404);
  assert.equal((await ask("api/trace/KO.MLTY")).status, 404);
  assert.equal((await ask("api/trace/toString")).status, 404);
  assert.equal((await ask("api/trace/__proto__")).status, 404);
  assert.equal((await ask("api/bilinmeyen")).status, 404);
  assert.equal((await ask(`api/events/${"a".repeat(80)}`)).status, 404);
  assert.equal(calls.length, 2);
  assert.equal(canonical("https://m.dev/api/events?before=100.123&hours=999999").url, "https://m.dev/api/events?before=100.12");
  assert.equal(canonical("https://m.dev/api/events/e1?slim=1&v=12.5&foo=bar").url, "https://m.dev/api/events/e1?slim=1&v=12.5");
  assert.equal(canonical("https://m.dev/api/events/e1/waves?c=0&v=12.5&foo=bar").url, "https://m.dev/api/events/e1/waves?c=0&v=12.5");
  assert.equal(canonical("https://m.dev/api/events/e1/rapor.pdf?v=12.5&foo=bar").url, "https://m.dev/api/events/e1/rapor.pdf?v=12.5");
  assert.equal(canonical("https://m.dev/api/events/e1/waves?c=9").error?.status, 400);
  assert.equal(preflight().status, 204);
  assert.equal(preflight().headers.get("Access-Control-Allow-Methods"), "GET, HEAD, OPTIONS");
});

test("IP hız sınırı: önbellek isabetleri miss sınırını harcamaz, sınır aşılınca 429 döner ve motor çağrılmaz", async () => {
  const counts = { api: 0, miss: 0, ws: 0 }, make = (name, max) => ({ limit: async () => ({ success: ++counts[name] <= max }) });
  const kept = new Map(), calls = [], jobs = [];
  const cache = { match: async k => kept.get(String(k))?.clone(), put: async (k, r) => void kept.set(String(k), r) };
  const motor = { fetch: async q => { calls.push(q.url); return Response.json([1], { headers: { "Cache-Control": "public, max-age=30" } }); } };
  const opts = { cache, motor, later: p => jobs.push(p), limits: { api: make("api", 6), miss: make("miss", 2), ws: make("ws", 1) } };
  const send = (path, ip = "1.2.3.4") => gate(new Request(`https://m.dev/${path}`, { headers: { "CF-Connecting-IP": ip } }), opts);
  for (let k = 0; k < 4; k++) { const r = await send("api/events"); await Promise.all(jobs); assert.equal(r.status, 200); }
  assert.deepEqual([calls.length, counts.miss], [1, 1]);                        // 3 önbellek isabeti miss kotasından düşmedi
  assert.equal((await send("api/events?hours=4")).status, 200);                 // miss=2
  const blocked = await send("api/events?hours=5");                             // miss=3 > 2 -> 429
  assert.equal(blocked.status, 429); assert.equal(blocked.headers.get("Retry-After"), "60"); assert.equal(blocked.headers.get("Access-Control-Allow-Origin"), ALLOWED_ORIGIN);
  const shared = await send("api/events");                                      // api=7 > 6: hazır yanıt motoru yormaz, aynı operatör adresini paylaşan gerçek ziyaretçi onu yine alır
  assert.deepEqual([shared.status, shared.headers.get("X-Cache")], [200, "HIT"]);
  assert.equal((await send("api/events?hours=6")).status, 429);
  assert.equal(calls.length, 2);
  assert.equal((await send("ws")).status, 200);
  assert.equal((await send("ws")).status, 429);                                 // ws=2 > 1 -> 429
});

test("ETag 304, HEAD, güvenlik başlıkları ve motor çökerse ya da doluysa /api/events bayat yedekten sürer", async () => {
  let now = 0, down = false;
  const kept = new Map(), calls = [], jobs = [];
  const cache = { match: async k => { const r = kept.get(String(k)); return r && r.until > now ? r.copy.clone() : undefined; }, put: async (k, r) => void kept.set(String(k), { copy: r, until: now + +/max-age=(\d+)/.exec(r.headers.get("Cache-Control"))[1] }) };
  const motor = { fetch: async q => { calls.push(q.url); if (down) return new Response("dolu", { status: 503, headers: { "Retry-After": "300" } }); return Response.json([{ id: "e1" }], { headers: { "Cache-Control": "public, max-age=30", ETag: 'W/"e-1"' } }); } };
  const req = (path, init) => gate(new Request(`https://m.dev/${path}`, init), { cache, motor, later: p => jobs.push(p) });
  const first = await req("api/events"); await Promise.all(jobs);
  assert.equal(first.status, 200); assert.equal(first.headers.get("X-Cache"), "MISS"); assert.equal(first.headers.get("X-Frame-Options"), "DENY");
  assert.deepEqual(await first.json(), [{ id: "e1" }]);
  const second = await req("api/events");
  assert.equal(second.status, 200); assert.equal(second.headers.get("X-Cache"), "HIT"); assert.equal(calls.length, 1);
  /* If-None-Match -> 304, HEAD -> boş gövde */
  const notMod = await req("api/events", { headers: { "If-None-Match": 'W/"e-1"' } });
  assert.equal(notMod.status, 304); assert.equal(await notMod.text(), "");
  const head = await req("api/events", { method: "HEAD" });
  assert.equal(head.status, 200); assert.equal(await head.text(), ""); assert.equal(head.headers.get("X-Content-Type-Options"), "nosniff");
  /* 40 sn sonra ana önbellek doldu ve motor 503 döndü: /api/events bayat yedekten 200 verir */
  now += 40; down = true;
  const stale = await req("api/events"); await Promise.all(jobs);
  assert.equal(stale.status, 200); assert.equal(stale.headers.get("X-Cache"), "STALE"); assert.equal(stale.headers.get("Cache-Control"), "public, max-age=15");
  assert.deepEqual(await stale.json(), [{ id: "e1" }]);
  /* Sonraki istek devre kesiciye takılır ama yine motora gitmeden bayat yedekten döner */
  const stale2 = await req("api/events");
  assert.equal(stale2.status, 200); assert.equal(stale2.headers.get("X-Cache"), "STALE"); assert.equal(calls.length, 2);
});

test("CORS kısıtı: yabancı sitelerin tarayıcı istekleri kenarda 403 alır, kendi sitemiz ve sunucudan API çağrıları geçer", async () => {
  const kept = new Map(), calls = [], jobs = [];
  const cache = { match: async k => kept.get(String(k))?.clone(), put: async (k, r) => void kept.set(String(k), r) };
  const motor = { fetch: async q => { calls.push(q.url); return Response.json([1], { headers: { "Cache-Control": "public, max-age=30" } }); } };
  const req = (path, headers = {}) => gate(new Request(`https://m.dev/${path}`, { headers }), { cache, motor, later: p => jobs.push(p) });
  /* Yabancı siteden tarayıcı fetch / WS / OPTIONS -> 403, motora hiç değmez */
  for (const [path, origin] of [["api/events", "https://depremharitasi.org"], ["api/events", "https://turkiyedepremharitasi.com"], ["ws", "https://depremharitasi.org"], ["api/events", "null"]]) {
    const r = await req(path, { Origin: origin });
    assert.equal(r.status, 403);
    assert.equal(r.headers.get("Access-Control-Allow-Origin"), ALLOWED_ORIGIN);
  }
  assert.equal(preflight(new Request("https://m.dev/api/events", { method: "OPTIONS", headers: { Origin: "https://depremharitasi.org" } })).status, 403);
  assert.equal(calls.length, 0);
  /* Kendi sitemiz (Origin: https://berat623.github.io) ve sunucudan (Origin'siz) API çağrıları 200 alır */
  const own = await req("api/events", { Origin: ALLOWED_ORIGIN }); await Promise.all(jobs);
  assert.equal(own.status, 200); assert.equal(own.headers.get("Access-Control-Allow-Origin"), ALLOWED_ORIGIN);
  assert.equal(preflight(new Request("https://m.dev/api/events", { method: "OPTIONS", headers: { Origin: ALLOWED_ORIGIN } })).status, 204);
  const backend = await req("api/events");
  assert.equal(backend.status, 200); assert.equal(backend.headers.get("X-Cache"), "HIT");
  assert.equal(calls.length, 1);
});

test("geçici Durable Object sıfırlaması 5 dakika yerine 10 sn bekler; bu sırada api/hello ve deprem ayrıntısı bayat kopyadan döner", async () => {
  let reset = false;
  const { ask, calls, wait } = stage(() => { if (reset) throw new Error("Durable Object exceeded its memory limit"); return list(); });
  assert.equal((await ask("api/hello")).status, 200);
  assert.equal((await ask("api/events/e1?slim=1")).status, 200);
  wait(40); reset = true;
  const during = await ask("api/hello");
  assert.equal(during.status, 200); assert.equal(during.headers.get("X-Cache"), "STALE");
  const det = await ask("api/events/e1?slim=1");
  assert.equal(det.status, 200); assert.equal(det.headers.get("X-Cache"), "STALE");
  const hz = await ask("healthz");
  assert.equal(hz.status, 503); assert.equal(hz.headers.get("Retry-After"), "10");
  assert.equal(calls.length, 3);                                                // 10 sn boyunca motora tekrar yüklenmez
  wait(11); reset = false;
  assert.equal((await ask("healthz")).status, 200);
  assert.equal((await ask("api/hello")).status, 200);
  assert.equal(calls.length, 5);
});
test("motor düşünce iç nedeni ziyaretçiye gösterilmez, günlüğe yazılır", async () => {
  const cache = { match: async () => undefined, put: async () => {} }, r = await gate(new Request("https://m/healthz"), { cache, motor: { fetch: async () => { throw new Error("Durable Object exceeded its memory limit\nand was reset."); } }, later: () => {} });
  assert.equal(r.status, 503); assert.equal(r.headers.get("X-Why"), null); assert.doesNotMatch(await r.text(), /memory/);
});

test("tek kişi sahte sürüm numaralarıyla önbelleği delse de günün hakkını bitiremez: hak saate yayılır, liste ve canlı bağlantı sürer", () => {
  let now = START; const q = new Quota(table(), () => now), full = q.left();
  for (let s = 0; s < DAY - 60; s++, now++) {
    for (let k = 0; k < 5; k++) if (!q.refuse("api/events/x", 0)) q.spend();
    if (s === DAY / 2) assert.ok(q.left() > 0.6 * full, `öğlen ${q.left()}`);
  }
  assert.equal(q.refuse("api/hello", 5), 0);
  now = START + DAY / 2; const p = new Quota(table(), () => now); let first = 0;
  for (let s = 0; s < 3600; s++, now++) for (let k = 0; k < 20; k++) if (!p.refuse("api/events/x", 0)) { p.spend(); first++; }
  assert.ok(first < 7000, `bir saatte ${first}`); assert.equal(p.refuse("ws", 5), 0); assert.equal(p.refuse("api/hello", 5), 0);
});
test("canlı bağlantı seli de saate yayılır", () => {
  let now = START, n = 0; const q = new Quota(table(), () => now);
  for (let s = 0; s < 3600; s++, now++) for (let k = 0; k < 50; k++) if (!q.refuse("ws", 5)) { q.spend(); n++; }
  assert.ok(n >= 4000 && n < 7000, `${n}`);
});
test("ağır sorgu hakkı çok harcar", () => {
  const cost = (path, q = "") => price(path, new URLSearchParams(q));
  assert.equal(cost("api/events/a"), 1); assert.equal(cost("api/events", "hours=24"), 1); assert.ok(cost("api/events", "hours=720") >= 5); assert.ok(cost("api/events") >= 2); assert.ok(cost("api/events/a/waves", "c=0") >= 3);
  const q = new Quota(table(), () => START + 5); let n = 0; while (!q.refuse("api/events", 0, 5)) n++;
  assert.equal(n, 6);
});
test("nesnenin belleğindeki hazır yanıtlar sayıyla ve boyutla sınırlı: 30 günlük listeler belleği dolduramaz", () => {
  const m = new Map(); for (let k = 0; k < 50; k++) shelve(m, `ev${k}`, { text: "ç".repeat(1e6) });
  assert.ok(m.size <= 4 && m.has("ev49"));
  const n = new Map(); for (let k = 0; k < 50; k++) shelve(n, `d${k}`, { packed: new Uint8Array(1000) }); assert.equal(n.size, 24);
  shelve(n, "dev", { text: "ç".repeat(9e6) }); assert.ok(!n.has("dev"));           // tek başına sığmayan hiç saklanmaz
});
test("IPv6 ziyaretçisi adresini değiştirerek sınırı aşamaz: /64 öbeği tek kişidir", async () => {
  assert.equal(ipKey("85.1.2.3"), "85.1.2.3"); assert.equal(ipKey("2a00:1:2:3:aaaa::1"), ipKey("2A00:0001:2:3:bbbb:cccc:dddd:2")); assert.notEqual(ipKey("2a00:1:2:3::1"), ipKey("2a00:1:2:4::1"));
  assert.equal(ipKey("2a00::5"), ipKey("2a00:0:0:0:9::")); assert.equal(ipKey("::ffff:85.1.2.3"), "85.1.2.3"); assert.equal(ipKey(""), "anon");
  const keys = [], limit = { limit: async ({ key }) => (keys.push(key), { success: true }) };
  for (const ip of ["2a00:1:2:3::1", "2a00:1:2:3::2"]) await gate(new Request("https://m.dev/healthz", { headers: { "CF-Connecting-IP": ip } }), { cache: { match: async () => {}, put: async () => {} }, motor: { fetch: async () => new Response("x") }, later: () => {}, limits: { api: limit } });
  assert.equal(new Set(keys).size, 1);
});
test("önbelleğin süresi dolunca aynı anda gelenlerden yalnız biri motora gider, ötekiler eldeki kopyayı alır", async () => {
  let hold = null; const { ask, calls, wait } = stage(async () => { await hold; return list(); });
  await ask("api/hello"); wait(31);
  let open; hold = new Promise(y => { open = y; });
  const first = ask("api/hello"); await settle();
  for (const r of await Promise.all(Array.from({ length: 50 }, () => Promise.race([ask("api/hello"), new Promise(y => setTimeout(y, 500))])))) assert.deepEqual([r?.status, r?.headers.get("X-Cache")], [200, "STALE"]);
  open(); assert.equal((await first).status, 200); assert.equal(calls.length, 2);
});
test("binlerce ayrı adresten gelen saldırı kenarda durur; listenin ilk açılışı bu sınıra takılmaz", async () => {
  const calls = [], count = {}, limits = { colo: { limit: async ({ key }) => ({ success: (count[key] = (count[key] ?? 0) + 1) <= 10 }) } }, send = (path, k) => gate(new Request(`https://m.dev/${path}`, { headers: { "CF-Connecting-IP": `9.9.${k}.1` } }), { cache: { match: async () => {}, put: async () => {} }, motor: { fetch: async r => { calls.push(r.url); return list(); } }, later: () => {}, limits });
  for (let k = 0; k < 100; k++) { await send(`api/events/r${k}`, k); await send("ws", k); }
  assert.equal(calls.length, 20); assert.equal((await send("api/events/z", 5)).status, 429); assert.equal((await send("api/hello", 5)).status, 200);
});
test("önbellek arızası siteyi düşürmez; sınırlayıcı arızası da", async () => {
  const bad = async () => { throw new Error("cache"); }, jobs = [], r = await gate(new Request("https://m.dev/api/events"), { cache: { match: bad, put: bad }, motor: { fetch: async () => list() }, later: p => jobs.push(p), limits: { api: { limit: bad }, miss: { limit: bad } } });
  assert.equal(r.status, 200); await Promise.all(jobs);
});
test("yanıtlar tarayıcı korumalarını taşır", async () => {
  const r = await gate(new Request("https://m.dev/api/hello"), { cache: { match: async () => {}, put: async () => {} }, motor: { fetch: async () => list() }, later: () => {} });
  for (const [k, v] of [["Strict-Transport-Security", /max-age=\d{8}/], ["Cross-Origin-Resource-Policy", /same-origin/], ["Permissions-Policy", /geolocation=\(\)/], ["X-Content-Type-Options", /nosniff/], ["X-Frame-Options", /DENY/]]) assert.match(r.headers.get(k) ?? "", v, k);
});
test("sayfanın güvenlik ilkesi yalnız gereken kaynaklara izin verir, yayın adımları sabit sürümlüdür", async () => {
  const fs = await import("node:fs"), at = f => fs.readFileSync(new URL(`../../${f}`, import.meta.url), "utf8"), csp = /Content-Security-Policy" content="([^"]+)"/.exec(at("deprem/web/index.html"))[1];
  for (const rule of ["default-src 'none'", "script-src 'self'", "require-trusted-types-for 'script'", "trusted-types 'none'", "base-uri 'none'", "form-action 'none'", "img-src 'self' data: https://tile.openstreetmap.org"]) assert.ok(csp.split("; ").includes(rule), rule);
  assert.doesNotMatch(at("deprem/web/motor/service.js").match(/TILES = "([^"]+)"/)[1].replace("https://tile.openstreetmap.org/", ""), /:/);
  for (const [, ref] of at(".github/workflows/site.yml").matchAll(/uses: \S+@(\S+)/g)) assert.match(ref, /^[0-9a-f]{40}$/);
  assert.doesNotMatch(at(".github/site.sh"), /esbuild(?!@\d+\.\d+\.\d+)[" ]/);
});
test("nefes: aralıksız çalışan motor 8 s'de, sakin motor 20 s'de bir işlemci hakkını yeniler", () => {
  assert.ok(breathless(5)=== false && breathless(99000)); assert.ok(!breathless(107000, 100000, 0)); assert.ok(breathless(108001, 100000, 0));
  assert.ok(!breathless(119000, 100000, 118900)); assert.ok(breathless(120001, 100000, 120001)); assert.ok(breathless(113001, 100000, 105000));
});
