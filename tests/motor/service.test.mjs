/* Canlı veri bağlantıları ve site iletileri: SeedLink v3/v4, arşiv taraması, kayıt, hizmet yolları. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { ARCHIVES, Archive } from "../../deprem/web/motor/archive.js";
import { superseded } from "../../deprem/web/motor/engine.js";
import { dist } from "../../deprem/web/motor/geo.js";
import { header, records } from "../../deprem/web/motor/mseed.js";
import { SERVERS, selection, stream } from "../../deprem/web/motor/seedlink.js";
import { Service } from "../../deprem/web/motor/service.js";
import { Memory } from "../../deprem/web/motor/store.js";
import { P, SG, lookup } from "../../deprem/web/motor/ttimes.js";
import { CALIBRATION, INV, PICKER, PLACES, Sim, TABLE, km, load, near, record, subset } from "./ortak.mjs";

const text = b => Buffer.from(b).toString("latin1"), join = (...p) => Uint8Array.from(p.flatMap(x => [...(typeof x === "string" ? Buffer.from(x) : x)]));

/* Betiğe göre yanıt veren sahte sunucu; her bağlantıda yazılanları toplar. single: bir kerede yazılan komutların yalnız ilkini yanıtlar */
function fake(replies, packets, single = false) {
  const log = [], links = [];
  return { log, end: () => links.forEach(l => l.close()), open: async server => {
    const lines = [], queue = []; let wake = null, closed = false;
    const push = b => { queue.push(b); wake?.(); }, c = { server, lines };
    log.push(c);
    const link = {
      write(t) { for (const [i, line] of t.split("\r\n").filter(l => l).entries()) { lines.push(line); const r = replies(line); if (r && !(single && i)) push(join(r)); if (line === "END") for (const p of packets(server, log.length)) push(p); } },
      async read() { while (!queue.length) { if (closed) return null; await new Promise(r => { wake = r; }); } const b = queue.shift(); return b === null ? null : b; },
      close() { closed = true; wake?.(); },
    };
    links.push(link);
    return link;
  } };
}
const ok = line => line === "HELLO" ? "SeedLink v3.1\r\nTest\r\n" : line === "END" ? "" : "OK\r\n";
const rec = (t0, n = 100) => record("KO", "AAA", "", "HHZ", t0, 100, Array.from({ length: n }, (_, i) => i)).subarray(0, 512);
const until = async test => { for (let k = 0; k < 200 && !test(); k++) await new Promise(r => setTimeout(r, 5)); assert.ok(test(), "zaman aşımı"); };

test("SeedLink v3: kanallar istenir, bölünerek gelen paketler birleştirilir, kopunca kaldığı yerden sürer", async () => {
  const t = 1.797e9, got = [], stop = { on: false }, server = { name: "x", host: "h", proto: 3 }, one = join("SL000001", rec(t)), two = join("SL000002", rec(t + 1));
  const f = fake(ok, (_, n) => n === 1 ? [one.subarray(0, 100), join(one.subarray(100), two), null] : []);
  stream({ open: f.open, server, stations: new Map([["KO.AAA", [["", "HH"], ["00", "HN"]]]]), onData: b => got.push(header(b)), clock: () => t + 20, backlog: 180, retry: 0.01, stop });
  await until(() => f.log.length === 2 && f.log[1].lines.includes("END"));
  stop.on = true; f.end();
  assert.deepEqual(got.map(r => [r.key, r.t0 - t, r.n]), [["KO.AAA", 0, 100], ["KO.AAA", 1, 100]]);
  assert.deepEqual(f.log[0].lines, ["HELLO", "STATION AAA KO", "SELECT HH?.D", "SELECT 00HN?.D", `TIME ${"2026,12,11,14,37,20"}`, "END"].map((l, i) => i === 4 ? f.log[0].lines[4] : l));
  assert.match(f.log[0].lines[4], /^TIME 20\d\d(,\d\d){5}$/);
  assert.notEqual(f.log[0].lines[4], f.log[1].lines[4]);                        // ikinci bağlantı son verinin sonundan ister
});

test("SeedLink v3: bir kerede tek komut yanıtlayan eski sunucuya komutlar sırayla sorulur", async () => {
  const t = 1.797e9, got = [], stop = { on: false }, f = fake(ok, () => [join("SL000001", rec(t))], true);
  stream({ open: f.open, server: { name: "x", host: "h", proto: 3, single: true }, stations: new Map([["KO.AAA", [["", "HH"]]], ["KO.BBB", [["", "HH"]]]]), onData: b => got.push(header(b).key), clock: () => t + 20, retry: 0.01, stop });
  try { await until(() => got.length); } finally { stop.on = true; f.end(); }
  assert.deepEqual(f.log[0].lines.map(l => l.split(" ")[0]), ["HELLO", "STATION", "SELECT", "TIME", "STATION", "SELECT", "TIME", "END"]);
});

test("kapısı açılmayan sunucuya WebSocket'li kapısından bağlanılır, çeyrek saatte bir asıl kapı yeniden denenir; yedekten yalnız düşey kanallar ve günde sayılı ileti alınır (26.12.2026, EarthScope)", async () => {
  const run = async (shut, enough, web = "wss://h", data = () => {}) => {
    let t = 20800 * 86400; const tries = [], stop = { on: false }, f = fake(ok, () => [join("SL000001", rec(t)), join("SL000002", rec(t + 1))]), door = (name, closed) => async s => { tries.push(name); if (closed()) throw new Error("kapı kapalı"); return f.open(s); };
    stream({ open: door("asıl", () => shut(tries)), web: door("yedek", () => false), server: { name: "x", host: "h", proto: 3, web }, stations: new Map([["KO.AAA", [["", "HH"], ["00", "HN"]]]]), onData: () => { if (tries.at(-1) === "yedek") t += 500; data(tries); }, clock: () => t + (tries.length > 8 ? 86400 : 0), quota: 4, retry: 0.001, stop });
    try { await until(() => enough(tries)); } finally { stop.on = true; f.end(); }
    return { tries: tries.map(x => x[0]).join(""), asked: f.log.map(c => c.lines.filter(l => /^SELECT/.test(l)).join()) };
  };
  let seen = 0; assert.deepEqual(await run(v => v.length < 3, () => seen === 2, "wss://h", v => { if (v.length === 3) seen++; }), { tries: "aya", asked: ["SELECT HHZ.D", "SELECT HH?.D,SELECT 00HN?.D"] });                  // asıl kapı açılınca orada kalır
  assert.equal((await run(() => true, v => v.length >= 10)).tries.slice(0, 10), "ayayaaaaay");                                                                   // 4 ileti dolunca yedek biter, ertesi gün yeniden açılır
  assert.equal((await run(() => true, v => v.length >= 4, null)).tries.slice(0, 4), "aaaa");
});

test("açılmayan kapı sonsuza dek beklenmez, geç açılan bağlantı kapatılır", async () => {
  const f = fake(ok, () => [join("SL000001", rec(1.797e9))]), stop = { on: false }; let answer, closed = 0, got = 0;
  stream({ open: () => new Promise(yes => { answer = yes; }), web: f.open, server: { name: "x", host: "h", proto: 3, web: "wss://h" }, stations: new Map([["KO.AAA", [["", "HH"]]]]), onData: () => got++, retry: 0.001, patience: 0.01, stop });
  try { await until(() => got); answer({ close: () => closed++ }); await until(() => closed); } finally { stop.on = true; f.end(); }
});

test("SeedLink v4: el sıkışma, veri ve bilgi paketleri", async () => {
  const t = 1.797e9, got = [], stop = { on: false }, frame = (fmt, id, body) => { const h = new Uint8Array(17), v = new DataView(h.buffer); h.set(Buffer.from("SE" + fmt)); v.setUint32(4, body.length, true); h[16] = id.length; return join(h, id, body); };
  const f = fake(ok, () => [join(frame("2D", "KO_AAA", rec(t)), frame("JI", "", "{}")), frame("2D", "KO_AAA", rec(t + 1))]);
  stream({ open: f.open, server: { name: "g", host: "h", proto: 4 }, stations: new Map([["KO.AAA", [["", "HH"]]]]), onData: b => got.push(header(b).t0 - t), clock: () => t + 20, retry: 0.01, stop });
  await until(() => got.length === 2);
  stop.on = true; f.end();
  assert.deepEqual(got, [0, 1]);
  assert.deepEqual(f.log[0].lines.slice(0, 4), ["HELLO", "SLPROTO 4.0", "STATION KO_AAA", "SELECT _H_H_*"]);
});

test("yalnız canlı istasyonların kanalları seçilir", () => {
  const s = selection(INV, "geofon");
  assert.ok(s.size > 5 && [...s.keys()].every(k => INV[k].live === "geofon"));
  assert.deepEqual(new Set(Object.values(INV).flatMap(v => v.live ?? [])), new Set(SERVERS.map(v => v.name)));                         // listedeki her canlı istasyonun sunucusu tanınıyor
});

const sta = (lat, lon, more = {}) => ({ lat, lon, src: "koeri", vel: { band: "HH", loc: "", codes: ["HHZ", "HHN", "HHE"], sens: [1, 1, 1], az: [0, 0, 90], sps: 100, T0: 120 }, ...more });
const FAKE = { ...Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`KO.S${i}`, sta(39 + (i % 4) * 0.4, 28 + Math.floor(i / 4) * 0.5)])), "KO.LIVE": sta(39, 28, { live: "earthscope" }), "HL.X": sta(38, 24, { src: "noa" }) };
const NOW = 1.797e9, engine = () => ({ inv: FAKE, blind: new Set(), jobs: [], have: { "KO.LIVE": NOW - 5 }, add: () => new Set(), wanted() { return this.jobs.shift() ?? null; }, nearby: () => [], waves: { ends(k) { return [k === "KO.LIVE" ? NOW - 5 : 0, 0, 0]; }, missing: () => true } });

const cfg = batch => ({ url: "http://x", batch, lines: 1, first: 600 });
test("arşiv: canlı akışı susan istasyon arşivden okunur", () => {
  const e = { ...engine(), inv: { "KO.LIVE": sta(39, 28, { live: "niggg" }) } }, a = new Archive("koeri", cfg(6), e);
  assert.equal(a.scan(NOW).length, 0);
  e.waves.ends = () => [NOW - 900, 0, 0];
  assert.deepEqual(a.scan(NOW).map(r => [r.key, r.a, r.b]), [["KO.LIVE", NOW - 900, NOW - 300]]);
});
test("arşiv: her istek ülkeye yayılmış istasyonlardan, dolu gider; turda herkese bir kez uğranır, canlı olanlar ve başka arşivler hariç", () => {
  const a = new Archive("koeri", cfg(5), engine()), tour = Array.from({ length: 4 }, () => a.scan(NOW)), rows = tour.flat(), wide = r => Math.min(...r.flatMap((x, i) => r.slice(i + 1).map(y => km(FAKE[x.key], FAKE[y.key].lat, FAKE[y.key].lon))));
  assert.deepEqual(tour.map(r => r.length), [5, 5, 5, 5]); assert.equal(new Set(rows.map(r => r.key)).size, 20);
  assert.ok(wide(tour[0]) > 85, `${wide(tour[0])} km`);                         // komşu istasyonlar 43 km arayla
  assert.ok(rows.every(r => r.cha === "HHZ" && r.key !== "KO.LIVE"));
  assert.match(a.body(rows.slice(0, 1)), /^KO S\d+ -- HHZ \d{4}-\d\d-\d\dT\d\d:\d\d:\d\d \d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\n$/);
});
test("arşiv: deprem isteği taramadan önce gelir, hata bir kez yinelenir", async () => {
  const e = engine(), sent = [], stop = { on: false };
  let fail = 1;
  e.jobs.push([["KO.S1"], NOW - 400, NOW - 300]);
  const a = new Archive("koeri", cfg(6), e, { clock: () => NOW, warn: () => {}, rest: () => new Promise(r => setTimeout(r, 1)), get: async (url, body) => { sent.push(body); if (fail-- > 0) throw new Error("HTTP 503"); if (sent.length > 3) stop.on = true; return new Uint8Array(0); } });
  await a.run(stop);
  assert.equal(sent[0], sent[1]); assert.equal(sent[0].split("\n").length, 4); assert.match(sent[2], /HHZ/); assert.ok(a.ok);
});
test("arşiv: veri yerine web sayfası gelirse istek başarısız sayılır, istasyonlar boş sanılmaz", async () => {
  const sent = [], warned = [], stop = { on: false }, page = Buffer.from(`<?xml version='1.0' encoding='UTF-8' ?>\n<!DOCTYPE html><title>Giriş</title>${" ".repeat(600)}`);
  const a = new Archive("koeri", cfg(20), engine(), { clock: () => NOW, warn: m => warned.push(m), rest: () => new Promise(r => setTimeout(r, 1)), get: async (_, body) => { if (sent.push(body) > 3) stop.on = true; return [new Uint8Array(page)]; } });
  await a.run(stop);
  assert.equal(a.ok, 0); assert.equal(warned.length, 4); assert.ok(![...a.empty.values()].some(v => v));
});
test("arşiv: yanıt geldikçe motora verilir; yarıda kesilirse yalnız gelmeyen istasyonlar, hem de hemen istenir", async () => {
  const e = engine(), sent = [], added = [], stop = { on: false }, wave = k => record("KO", k, "", "HHZ", NOW - 600, 100, [1, 2, 3]);
  e.add = b => { const keys = [...records(b)].map(r => r.key); added.push(...keys); return new Set(keys); };
  let turns = 0;
  const a = new Archive("koeri", cfg(6), e, { clock: () => NOW, warn: () => {}, rest: async () => { stop.on ||= ++turns > 9; }, get: async function* (_, body) {
    const keys = body.trim().split("\n").map(l => l.split(" ")[1]);
    if (sent.push(keys) > 2) { stop.on = true; return; }
    const two = join(wave(keys[0]), wave(keys[1]));
    yield two.subarray(0, 5000);                                                // ikinci kaydın ortasında bölünmüş parça
    if (sent.length === 1) assert.deepEqual(added, ["KO." + keys[0]]);
    yield two.subarray(5000);
    if (sent.length === 1) throw new Error("bağlantı koptu");
  } });
  await a.run(stop);
  assert.equal(sent.length, 3); assert.deepEqual(added.slice(0, 2), sent[0].slice(0, 2).map(k => "KO." + k));
  assert.deepEqual(sent[1], sent[0].slice(2)); assert.ok(!sent[2].some(k => sent[0].includes(k)), "aynı gruba üçüncü kez gidildi");
});
test("arşiv: sahipsiz bir pikin çevresindeki istasyonlar sırayı beklemez, isteğin başında gider; yoldaki istek yinelenmez", () => {
  const e = engine(), a = new Archive("koeri", cfg(6), e), hot = ["KO.S7", "KO.S6"], ends = [];
  e.nearby = (src, end) => { ends.push([src, end]); return hot; };
  assert.deepEqual(a.scan(NOW).slice(0, 2).map(r => r.key), hot); assert.deepEqual(ends[0], ["koeri", NOW - 300]);
  assert.ok(!a.scan(NOW + 3).some(r => hot.includes(r.key)));
  e.waves.ends = k => [hot.includes(k) ? NOW - 292 : 0, 0, 0];
  assert.deepEqual(a.scan(NOW + 15).slice(0, 2).map(r => r.key), hot);          // yeni verisi olağan taramaya yetmese de (7 s)
});
test("arşiv: Kandilli üç bağlantıyla, her biri ayrı istasyonlardan okunur (sunucu her kanalı saniyelerce bekletiyor)", async () => {
  const open = [], a = new Archive("koeri", ARCHIVES.koeri, engine(), { clock: () => NOW, get: (_, body) => { open.push(body.trim().split("\n")); return new Promise(() => {}); } });
  a.run(); await null;
  assert.equal(open.length, 3); assert.ok(open.every(b => b.length <= 10)); assert.equal(new Set(open.flat()).size, 20);
});
test("arşiv: AFAD ve Bulgaristan kayıtları kendi gecikmeleriyle istenir, deprem isteği de o gecikmeyi bekler, sunucu sık yoklanmaz", () => {
  for (const [name, lag] of [["orfeus", 365], ["niep", 280], ["noa", 300]]) {
    const asked = [], e = { ...engine(), inv: { "X.A": sta(39, 30, { src: name }) }, wanted: (...a) => { asked.push(a); return null; } }, a = new Archive(name, ARCHIVES[name], e);
    assert.equal(a.scan(NOW)[0].b, NOW - lag); a.event(NOW); assert.deepEqual(asked, [[name, NOW, lag]]);
    assert.equal(a.pause, name === "noa" ? 1 : 10);
  }
});
test("istasyon listesinde açık AFAD, Bulgaristan ve Yunan ivme istasyonları var; hepsi kendi arşivinden", () => {
  const from = (net, src) => Object.keys(INV).filter(k => k.startsWith(net + ".") && INV[k].src === src);
  for (const k of ["TU.ANDN", "TU.AYDN", "TU.BORA"]) assert.ok(from("TU", "orfeus").includes(k) && INV[k].vel, k);
  assert.ok(from("BS", "niep").filter(k => INV[k].vel).length >= 13); assert.ok(["HI.RDI1", "HI.MYT1", "HI.KOS2", "HI.KRL1"].every(k => from("HI", "noa").includes(k) && INV[k].acc));
});
test("arşiv: sırası geç gelen istasyondan da motor açılmadan öncesi istenir; uzun kesintiden sonra en çok 20 dakika geri gidilir", () => {
  const e = engine(), a = new Archive("koeri", cfg(6), e), first = a.scan(NOW), late = a.scan(NOW + 400);
  assert.ok(first[0].a <= NOW - 900 && first[0].b > NOW - 310); assert.ok(late.every(r => r.a === first[0].a && r.b === first[0].b + 400));
  e.waves.ends = () => [NOW - 5000, 0, 0];
  assert.ok(a.scan(NOW).every(r => r.b - r.a === 1200));
});
test("arşiv: yeniden açılan motor, sırası altı dakika sonra gelen istasyonlarda 11 dakika önceki depremi bulur", async () => {
  const t0 = 1797953106, feed = load("germencik"), s = new Sim(subset(feed)), stop = { on: false };
  const get = async function* (_, body) {
    for (const line of body.trim().split("\n")) {
      const [net, code, , cha, from, to] = line.split(" "), [a, b] = [from, to].map(x => Date.parse(x + "Z") / 1000);
      for (const r of feed) if (r.key === `${net}.${code}` && r.cha === cha && r.end > a && r.t0 < b) yield r.bytes;
    }
  };
  s.t = t0 + 660;
  const a = new Archive("koeri", cfg(12), s.eng, { get, clock: () => s.t, rest: async () => { s.run(); s.t += 2; stop.on = s.t > t0 + 1100; } });
  a.scan(s.t); s.t += 360;                                                      // tur önce başka istasyonları gezdi
  await a.run(stop);
  const e = s.log.filter(l => l[1] === "event").at(-1)?.[2];
  assert.ok(e, "yayımlanmadı"); assert.ok(km(e, 37.86, 27.60) < 12, `${km(e, 37.86, 27.60)} km`); near(e.mag, 1.6, 0.4);
});
test("arşiv: sürekli boş dönen istasyon seyrek yoklanır", () => {
  const { "KO.LIVE": _, ...inv } = FAKE, a = new Archive("koeri", cfg(20), { ...engine(), inv });
  for (let k = 0; k < 3; k++) a.take(a.scan(NOW + 60 * k), new Set());
  assert.equal(a.scan(NOW + 200).length, 0); assert.equal(a.scan(NOW + 1000).length, 0);
  assert.equal(a.scan(NOW + 1400).length, 20);
  a.take([{ key: "KO.S3" }], new Set(["KO.S3"]));                               // yeniden veri veren hemen sıraya girer
  assert.deepEqual(a.scan(NOW + 1420).map(r => r.key), ["KO.S3"]);
});

test("hizmet: sayfa açılışta son 72 saatten yalnız listenin kullandıklarını, en yeni 100 depremi alır; geçmiş kayıtlar rapor ve API için saklanır", () => {
  const store = new Memory(), full = (i, t0 = NOW - 60 * i) => ({ id: `2026${i}`, t0, lat: 38.2178, lon: 38.62, depth: 16.5, mag: 1.3, magtype: "ML", grade: "C", status: "otomatik", nsta: 6, npick: 11, updated: NOW, smaj: 3, front: [[1.5], [2.5]],
    place: { name: "Pütürge (Malatya)", near: "Söğütlü", km: 3.2, dir: "doğusu" }, first: { delay: 341 }, intensity: { max: 2, roman: "II", radii: {} }, stations: [{ key: "KO.MLTY" }], mech: i ? [] : [{ style: "Ters", quality: "B", planes: [] }, { style: "Normal", quality: "C" }] });
  for (let i = 0; i < 620; i++) store.save(full(i));
  store.save(full("eski", NOW - 5 * 86400));                                    // 72 saatten eski kayıt: hello'da gelmez ama silinmez (API + rapor için kalır)
  const s = new Service({ inv: {}, places: PLACES, picker: PICKER, table: TABLE, store, clock: () => NOW });
  s.status = { ages: { "KO.MLTY": 4 }, online: 42, delayed: 190, live_age: 4 };
  const h = s.hello();
  assert.deepEqual(Object.keys(h).sort(), ["events", "now", "status", "tiles", "total", "type"]);
  assert.deepEqual([h.events.length, h.total, h.events[0].id], [100, 620, "20260"]);
  assert.deepEqual(h.status, { online: 42, delayed: 190, live_age: 4 });        // kullanılmayan istasyon yaşları (ages) hello'da taşınmaz
  const next = t => s.route("api/events", new URLSearchParams({ before: t })), rest = next(h.events.at(-1).t0).body, tail = next(rest.at(-1).t0).body;
  assert.deepEqual([rest.length, rest[0].id, rest.at(-1).id, tail.length, tail[0].id, tail.at(-1).id, next("x").status], [500, "2026100", "2026599", 21, "2026600", "2026eski", 400]);
  assert.equal(s.route("api/events/2026eski").status, 200);
  assert.equal(s.route("api/events", new URLSearchParams({ hours: "168" })).body.length, 621);
  assert.deepEqual([h.events[0].place, h.events[0].near, h.events[0].fault, h.events[1].fault], ["Pütürge (Malatya)", "Söğütlü", "Ters", undefined]);
  assert.deepEqual(h.events[0].intensity, { max: 2, roman: "II" });
  for (const ban of ["grade", "status", "npick", "delay"]) assert.equal(ban in h.events[0], false, ban);
  assert.ok(JSON.stringify(h).length < 100 * 300, `${JSON.stringify(h).length} B`);
});

test("hizmet: çözüm kaydedilir, ziyaretçilere duyurulur, sayfanın istediği yollar yanıtlanır", async () => {
  const feed = load("elazig"), T0 = 1797417938.7, sent = [], store = new Memory(), inv = subset(feed);
  let now = 0;
  inv["KO.MLTY"] = { ...inv["KO.MLTY"], live: "earthscope" };
  const s = new Service({ inv, calibration: CALIBRATION, places: PLACES, picker: PICKER, table: TABLE, store, clock: () => now, send: m => sent.push(m) });
  const list = feed.map(r => [r.end + 4, r]).sort((a, b) => a[0] - b[0]);
  for (now = list[0][0]; now < T0 + 40; now++) { while (list.length && list[0][0] <= now) s.engine.add(list.shift()[1].bytes); for (let k = 0; s.engine.step() && k < 60; k++); }
  await s.settle();
  const h = s.hello(), id = h.events[0]?.id;
  assert.equal(h.type, "hello"); assert.equal(h.events.length, 1); assert.ok(h.events[0].place && !h.events[0].stations);
  assert.ok(sent.some(m => m.type === "event" && m.event.id === id)); assert.deepEqual([...new Set(sent.map(m => m.type))], ["event"]);
  assert.equal(s.route(`api/events/${id}`).body.stations.length > 3, true);
  assert.equal("grade" in s.route(`api/events/${id}`).body, false);
  for (const ban of ["grade", "status", "npick", "delay"]) assert.equal(ban in s.route("api/events").body[0], false, ban);
  assert.deepEqual(s.route("api/events").body.map(e => e.id), [id]); assert.deepEqual(s.route("api/events", new URLSearchParams("minmag=9")).body, []);
  assert.equal(s.route(`api/events/${id}/waves`).body.id ?? "dizi", "dizi"); assert.ok(s.route(`api/events/${id}/waves`).body.length > 3);
  const key = s.route(`api/events/${id}`).body.stations[0].key;
  assert.equal(s.route(`api/trace/${key}`).body.key, key);
  assert.equal(s.route("api/events/yok").status, 404); assert.equal(s.route("api/events", new URLSearchParams("hours=abc")).status, 400); assert.equal(s.route("api/baska"), null);
  s.beat(); assert.deepEqual(Object.keys(sent.at(-1)).sort(), ["delayed", "live_age", "now", "online", "type"]);
  assert.equal(s.route("healthz").status, 200); assert.ok(s.route("healthz").body.ages[key] >= 0);
  assert.equal(store.known(h.events[0].t0 + 3, h.events[0].lat, h.events[0].lon)[0], id); assert.equal(store.known(h.events[0].t0 + 60, h.events[0].lat, h.events[0].lon), null);
});

/* Rapor üreticisi yerine çağrıları toplayan hizmet */
const FM = { planes: [[85, 58, -180], [355, 90, -32]], style: "Doğrultu atımlı", quality: "C", kind: "fm" };
function press(events = [], print = null, store = new Memory(), format = 0) {
  const sent = [], calls = [], warned = [], at = { now: NOW };
  const quake = (id, mag, more = {}) => ({ id, t0: NOW - 300, lat: 38.98, lon: 43.73, depth: 7, mag, magtype: "ML", npick: 20, place: { name: "Muradiye (Van)", near: "Küçükköy" }, first: { delay: 40 }, mech: [FM], updated: at.now, ...more });
  for (const e of events) store.save(quake(...e));
  const s = new Service({ inv: {}, places: PLACES, picker: PICKER, table: TABLE, store, format, clock: () => at.now, send: m => sent.push(m), warn: m => warned.push(m), print: print ?? (async (e, more) => { calls.push({ id: e.id, mag: e.mag, ...more }); return { name: `${e.id}.pdf`, data: Uint8Array.of(calls.length) }; }) });
  return { s, store, sent, calls, warned, quake, at, later: async dt => { at.now += dt; await s.prints(); }, listed: id => s.hello().events.find(e => e.id === id) };
}
test("rapor: M 3.0 ve üzeri depremin fay düzlemi çözülünce hazırlanır, sayfaya duyurulur, adresinden verilir", async () => {
  const { s, sent, calls, quake, later, listed } = press();
  for (const e of [quake("kucuk", 2.9), quake("cozumsuz", 4, { mech: [] }), quake("van", 3.2)]) s.publish("event", e);
  assert.ok(!sent.some(m => m.event.pdf)); assert.equal(s.route("api/events/van/rapor.pdf").status, 404);
  for (let k = 0; k < 4; k++) await later(2);
  assert.deepEqual(calls.map(c => c.id), ["van"]);
  assert.deepEqual(s.route("api/events/van/rapor.pdf"), { status: 200, body: Uint8Array.of(1), type: "application/pdf", name: "van.pdf" });
  assert.deepEqual([sent.at(-1).type, sent.at(-1).event.id, sent.at(-1).event.pdf], ["event", "van", 1]);
  assert.deepEqual(["van", "kucuk", "cozumsuz"].map(id => listed(id).pdf), [1, undefined, undefined]); assert.equal(s.route("api/events").body.find(e => e.id === "van").pdf, 1); assert.equal(s.route("api/events/van").body.pdf, 1);
});
test("rapor: fay düzlemi çözüldüğü anda hazırlanır, sıradaki yoklama beklenmez", async () => {
  const { s, calls, quake } = press(), rest = ms => new Promise(r => setTimeout(r, ms));
  s.servers = []; s.start(); await rest(100);
  s.publish("event", quake("cozumsuz", 3.4, { mech: [] })); await rest(60); assert.equal(calls.length, 0);
  s.publish("event", quake("van", 3.2)); await rest(60); s.stop.on = true;
  assert.deepEqual(calls.map(c => c.id), ["van"]);
});
test("rapor: çözüm değişince en erken on dakika sonra yenilenir; büyüklük 3.0'ın altında kalırsa ya da deprem geri çekilirse kalkar", async () => {
  const { s, store, sent, calls, quake, later, listed } = press();
  s.publish("event", quake("van", 3.2)); await later(2);
  s.publish("event", quake("van", 3.4)); assert.equal(sent.at(-1).event.pdf, 1);
  await later(60); assert.equal(calls.length, 1);
  await later(600); assert.deepEqual(calls.map(c => c.mag), [3.2, 3.4]);
  await later(5000); assert.equal(calls.length, 2);                             // değişiklik yoksa yeniden yapılmaz
  s.publish("event", quake("van", 2.9)); await later(2); assert.deepEqual([sent.at(-1).event.mag, sent.at(-1).event.pdf, listed("van").pdf, s.route("api/events/van/rapor.pdf").status], [2.9, undefined, undefined, 404]);
  s.publish("event", quake("van", 3)); await later(2000); assert.equal(listed("van").pdf, 1);
  s.publish("cancel", { id: "van" }); assert.equal(store.report("van"), null); await later(2000); assert.equal(calls.length, 3);
});
test("rapor: fay çözümü ilk dakikalarda gidip gelirse PDF yanıp sönmez; on dakika sonra hâlâ yoksa kalkar", async () => {
  const { s, sent, calls, quake, later, listed } = press();
  s.publish("event", quake("van", 3.2)); await later(2);
  s.publish("event", quake("van", 3.2, { mech: [] })); await later(8); assert.deepEqual([listed("van").pdf, sent.at(-1).event.pdf], [1, 1]);
  s.publish("event", quake("van", 3.2)); await later(10); assert.deepEqual([listed("van").pdf, calls.length], [1, 1]);
  s.publish("event", quake("van", 3.2, { mech: [] })); await later(700);
  assert.deepEqual([listed("van").pdf, sent.at(-1).event.pdf, s.route("api/events/van/rapor.pdf").status, calls.length], [undefined, undefined, 404, 1]);
});
test("rapor: motor yeniden başlayınca, hazırlandıktan sonra depremi ya da çevresi değişmiş raporlar yenilenir", async () => {
  const { s, store, quake, later } = press();
  for (const [id, mag, lat] of [["a", 3.2, 38], ["b", 3.3, 39], ["c", 3.4, 40]]) s.publish("event", quake(id, mag, { lat }));
  for (let k = 0; k < 4; k++) await later(3);
  s.publish("event", quake("a", 3.5, { lat: 38 })); s.publish("event", quake("artci", 1.2, { lat: 39, t0: NOW }));
  const next = press([], null, store); await next.later(300); assert.equal(next.calls.length, 0);
  for (let k = 0; k < 4; k++) await next.later(400);
  assert.deepEqual(next.calls.map(c => [c.id, c.mag]), [["a", 3.5], ["b", 3.3]]);
});
test("rapor: biçimi değişmeden önce hazırlanmış bütün raporlar motor açılınca yenilenir", async () => {
  const store = new Memory(), { s, quake, later } = press([], null, store);
  s.publish("event", quake("a", 3.2)); s.publish("event", quake("b", 3.6, { lat: 37 })); await later(3); await later(3);
  const next = press([], null, store, NOW + 4); for (let k = 0; k < 4; k++) await next.later(100);
  assert.deepEqual(next.calls.map(c => c.id), ["a"]);                           // b, biçim değiştikten sonra hazırlandı
});
test("rapor: geri çekilen deprem, çevresindeki raporlardan da çıkar", async () => {
  const { s, calls, quake, later } = press();
  s.publish("event", quake("van", 3.2)); s.publish("event", quake("artci", 1.2, { t0: NOW })); await later(2); await later(5000);
  s.publish("cancel", { id: "artci" }); await later(2);
  assert.deepEqual(calls.map(c => c.near.map(e => e.id)), [["artci"], []]);
});
test("rapor: çevredeki artçılar rapora girer, uzaktakiler girmez; eski depremin raporu gittikçe seyrek yenilenir", async () => {
  const { s, calls, quake, later } = press([["onceki", 1.8, { t0: NOW - 9000 }], ["uzak", 2, { lat: 37 }], ["cokeski", 2, { t0: NOW - 40 * 86400 }]]);
  s.publish("event", quake("van", 3.2)); await later(2);
  assert.deepEqual([calls[0].near.map(e => e.id), calls[0].since, calls[0].now], [["onceki"], NOW - 300 - 30 * 86400, NOW + 2]);
  s.publish("event", quake("artci", 1.4, { t0: NOW + 10 })); s.publish("event", quake("baska", 1.4, { lat: 37 }));
  await later(700); assert.deepEqual(calls.map(c => c.near.length), [1, 2]);
  await later(86400); s.publish("event", quake("artci2", 1.1, { t0: NOW + 86000 })); await later(700); assert.equal(calls.length, 3);
  s.publish("event", quake("artci3", 1.1, { t0: NOW + 87000 })); await later(3600); assert.equal(calls.length, 3); await later(3 * 3600); assert.equal(calls.length, 4);
});
test("rapor: açılışta son haftanın raporsuz depremleri sıraya girer, hata olursa beş dakika sonra yeniden denenir", async () => {
  let fail = 1; const made = [], { store, warned, later, listed } = press([["a", 3.1], ["b", 2.2], ["eski", 4, { t0: NOW - 9 * 86400 }], ["cozumsuz", 5, { mech: [] }]], async e => { if (fail-- > 0) throw new Error("bellek"); made.push(e.id); return { name: "r.pdf", data: Uint8Array.of(7) }; });
  await later(2); assert.match(warned[0], /rapor.*a.*bellek/); assert.deepEqual(store.attempts(), []); await later(60); assert.deepEqual(made, []);
  await later(300); assert.deepEqual(made, ["a"]); assert.deepEqual(store.report("a"), { name: "r.pdf", data: Uint8Array.of(7) }); assert.equal(listed("a").pdf, 1);
});
test("rapor: motor bir raporu hazırlarken durduysa o rapor altı saat sonra yeniden denenir, ötekiler beklemez", async () => {
  const { store, later } = press([["a", 3.1], ["b", 3.2]], () => new Promise(() => {})), stuck = (later(2), await new Promise(r => setTimeout(r, 5)), store.attempts());
  assert.equal(stuck.length, 1);
  const [{ id }] = stuck, other = id === "a" ? "b" : "a", next = press([], null, store);
  next.s.publish("event", next.quake(id, 3.3)); for (let k = 0; k < 3; k++) await next.later(600);
  assert.deepEqual(next.calls.map(c => c.id), [other]);
  await next.later(6 * 3600); assert.deepEqual(next.calls.map(c => c.id), [other, id]); assert.deepEqual(store.attempts(), []);
});
test("rapor: yalnız çevresinde deprem oldu diye yenilenecekler dakikada bir, büyükten küçüğe; ilk raporlar ve depremi değişenler beklemez", async () => {
  const { s, calls, quake, later } = press();
  for (const [id, mag] of [["a", 3.1], ["b", 5.2], ["c", 3.4]]) s.publish("event", quake(id, mag));
  for (let k = 0; k < 3; k++) await later(3);
  s.publish("event", quake("artci", 1.2, { t0: NOW }));
  await later(700); await later(3);                                             // büyük bir artçı dizisinde yüzlerce rapor art arda yenilenmesin
  s.publish("event", quake("d", 3)); await later(3);
  s.publish("event", quake("a", 3.3)); s.publish("event", quake("artci2", 1.2, { t0: NOW + 1 })); await later(3); await later(3);
  assert.deepEqual(calls.slice(3).map(c => c.id), ["b", "d", "a"]);
  await later(60); assert.deepEqual(calls.slice(6).map(c => c.id), ["c"]);
});
test("rapor: en yeni 400 rapor ve 5.0'dan büyüklerin hepsi saklanır, silinen yeniden açılışta sıraya girmez: ücretsiz plandaki yer dolmaz", async () => {
  const day = 86400, old = Array.from({ length: 401 }, (_, i) => [`e${i}`, i ? 3.1 : 5.4, { t0: NOW - 5 * day + 60 * i, updated: NOW - 5 * day }]), store = new Memory(); press(old, null, store);
  for (const [id, , { t0 }] of old) store.saveReport(id, { name: "r.pdf", data: Uint8Array.of(1) }, t0 + 60);
  const { s, calls, quake, later } = press([], null, store), has = (...ids) => ids.map(id => +!!store.report(id)).join("");
  s.publish("event", quake("yeni", 3.2, { lat: 37 })); await later(3);
  assert.deepEqual([calls.map(c => c.id), store.reports().length, has("e0", "e1", "e2", "yeni"), s.hello().events.find(e => e.id === "e1")?.pdf], [["yeni"], 401, "1011", undefined]);
  const next = press([], null, store); for (let k = 0; k < 3; k++) await next.later(100); assert.deepEqual(next.calls.map(c => c.id), []);
});
test("rapor: üretici verilmemişse hiç hazırlanmaz", async () => {
  const s = new Service({ inv: {}, places: PLACES, picker: PICKER, table: TABLE, store: new Memory(), clock: () => NOW });
  s.publish("event", press().quake("van", 4)); await s.prints(); assert.equal(s.hello().events[0].pdf, undefined);
});

test("kopya çözüm temizliği: erken ve az istasyonlu çözüm, sonradan gelen güçlü çözümle (150 km açıkta bile) otomatik silinir; gerçek ikiz ve artçılar korunur", () => {
  const t0 = NOW - 600, strongPos = { lat: 34.95, lon: 25.35, depth: 15 };
  const staList = [
    ["AM.R1822", 35.85, 25.55], ["AM.RC057", 35.98, 25.60],
    ["AM.R4C5A", 36.75, 25.80], ["AM.R4EB6", 38.15, 25.90], ["AM.R4F38", 38.22, 25.85],
  ];
  const makeStations = (src, dtShift = 0, withLocalS = false) => staList.map(([key, lat, lon], i) => {
    const d = dist(src.lat, src.lon, lat, lon), p = src.t0 + dtShift + lookup(TABLE, d, src.depth, P) + (i % 2 ? 0.3 : -0.2);
    return { key, lat, lon, p, ...(withLocalS ? { s: src.t0 + dtShift + lookup(TABLE, d, src.depth, SG), sres: 0.1 } : {}) };
  });
  const base = (id, more) => ({
    id, t0, lat: 36.32, lon: 25.35, depth: 10, mag: 4.1, magtype: "MLp", grade: "D", status: "ilk",
    nsta: 5, npick: 5, updated: NOW, place: { name: "Girit Açıkları", near: "" }, first: { delay: 45 }, mech: [], stations: [], ...more,
  });
  const weak = base("20261230152704", { t0: t0 + 8.83, stations: makeStations({ ...strongPos, t0 }) });
  const strong = base("20261230152656", {
    t0, ...strongPos, mag: 4.2, magtype: "ML", grade: "A", status: "otomatik", nsta: 82, npick: 95,
    stations: [{ key: "HL.KAST", lat: 35.0, lon: 25.4, p: t0 + 3 }],
  });

  /* 1. Canlı yayın sırasında: güçlü çözüm gelince eski "ilk" çözüm silinip cancel duyurulur */
  const sent = [], store = new Memory();
  const s = new Service({ inv: {}, places: PLACES, picker: PICKER, table: TABLE, store, send: m => sent.push(m), clock: () => NOW });
  s.publish("event", weak);
  assert.deepEqual(store.recent(0).map(e => e.id), [weak.id]);
  s.publish("event", strong);
  assert.deepEqual(store.recent(0).map(e => e.id), [strong.id]);
  assert.ok(sent.some(m => m.type === "cancel" && m.id === weak.id));

  /* 2. Açılış temizliği: veritabanında önceden kalmış çift açılışta otomatik silinir */
  const pre = new Memory();
  pre.save(weak); pre.save(strong);
  new Service({ inv: {}, places: PLACES, picker: PICKER, table: TABLE, store: pre, clock: () => NOW });
  assert.deepEqual(pre.recent(0).map(e => e.id), [strong.id]);

  /* 3. Gerçek ikiz deprem (twin) ASLA silinmez */
  const twinA = base("twinA", { t0: t0 + 200, ...strongPos, status: "otomatik", nsta: 50, npick: 70, twin: "twinB", stations: makeStations({ ...strongPos, t0: t0 + 200 }) });
  const twinB = base("twinB", { t0: t0 + 202.5, ...strongPos, status: "otomatik", nsta: 50, npick: 70, twin: "twinA", stations: [] });
  assert.equal(superseded(twinA, twinB, TABLE), false);
  assert.equal(superseded(twinB, twinA, TABLE), false);
  const ts = new Memory();
  ts.save(twinA); ts.save(twinB);
  new Service({ inv: {}, places: PLACES, picker: PICKER, table: TABLE, store: ts, clock: () => NOW });
  assert.deepEqual(ts.recent(0).map(e => e.id).sort(), ["twinA", "twinB"]);

  /* 4. Aynı yerde 6 sn sonra olan gerçek artçı (varışlar 6 sn kayık) silinmez */
  const aftershock = base("artci", { t0: t0 + 6, ...strongPos, nsta: 5, npick: 5, stations: makeStations({ ...strongPos, t0 }, 6) });
  assert.equal(superseded(aftershock, strong, TABLE), false);

  /* 5. Yakındaki ayrı yerel deprem (kendi yerel S−P okumalarıyla çelişiyor) silinmez */
  const localPos = { lat: 36.32, lon: 25.35, depth: 8, t0: t0 + 8.83 };
  const localQuake = base("yerel", {
    t0: localPos.t0, lat: localPos.lat, lon: localPos.lon, depth: 8, nsta: 5, npick: 10,
    stations: staList.map(([key, lat, lon]) => {
      const dS = dist(strongPos.lat, strongPos.lon, lat, lon), dL = dist(localPos.lat, localPos.lon, lat, lon);
      const p = t0 + lookup(TABLE, dS, strongPos.depth, P);
      const sPick = p + (lookup(TABLE, dL, localPos.depth, SG) - lookup(TABLE, dL, localPos.depth, P));
      return { key, lat, lon, p, s: sPick, sres: 0.1 };
    }),
  });
  assert.equal(superseded(localQuake, strong, TABLE), false);
});
/* 27 Aralık 2026 22:23: M2,8'in S'lerinden 6 saniye sonrasına, birkaç yüz km içinde ikinci bir deprem kurulmuştu */
test("bir depremin kendi S'lerinden kurulmuş sahte ikinci deprem silinir, saniyeler sonraki gerçek komşusu kalır", () => {
  const t0 = NOW - 600, big = { lat: 38, lon: 28, depth: 8, t0 }, ghost = { lat: 38.5, lon: 28.4, depth: 10, t0: t0 + 6 }, spots = [[38.4, 28.1], [38.6, 28.9], [38.2, 28.8], [37.6, 28.5], [38.3, 27.6], [38.9, 28.2]];
  const base = (id, src, nsta, stations) => ({ id, ...src, mag: 2.5, magtype: "ML", status: "otomatik", nsta, npick: 2 * nsta, updated: NOW, place: { name: "Manisa", near: "" }, first: { delay: 45 }, mech: [], stations });
  const at = (src, ph, lat, lon) => src.t0 + lookup(TABLE, dist(src.lat, src.lon, lat, lon), src.depth, ph);
  const strong = base("a", big, 11, spots.map(([lat, lon], i) => ({ key: `KO.A${i}`, lat, lon, p: at(big, P, lat, lon) })));
  const fake = base("b", ghost, 6, spots.map(([lat, lon], i) => ({ key: `KO.B${i}`, lat, lon, ...i < 4 ? { p: at(big, SG, lat, lon) + 0.4 } : { p: at(ghost, P, lat, lon) } })));
  const true2 = base("c", { ...big, lat: 38.03, t0: t0 + 6.8 }, 6, spots.map(([lat, lon], i) => ({ key: `KO.C${i}`, lat, lon, p: at({ ...big, lat: 38.03, t0: t0 + 6.8 }, P, lat, lon), s: at({ ...big, lat: 38.03, t0: t0 + 6.8 }, SG, lat, lon) })));
  assert.equal(superseded(fake, strong, TABLE), true); assert.equal(superseded(strong, fake, TABLE), false); assert.equal(superseded(true2, strong, TABLE), false); assert.equal(superseded(strong, true2, TABLE), false);
  const store = new Memory(), parts = { inv: {}, places: PLACES, picker: PICKER, table: TABLE, store, clock: () => NOW };
  for (const e of [strong, fake, true2]) store.save(e);
  new Service(parts); assert.deepEqual(store.recent(0).map(e => e.id).sort(), ["a", "c"]);
});
test("eski kuralın saniyelerce sonrasına yazdığı ikiz açılışta kalkar, depremin kendisi büyük olan büyüklükle kalır", () => {
  const { quake } = press(), store = new Memory(), t0 = NOW - 5 * 86400;
  const seen = [{ key: "KO.A", lat: 38, lon: 28, p: t0 + 5 }];
  store.save({ ...quake("a", 2.1), t0, twin: "b", stations: seen }); store.save({ ...quake("b", 2.5), t0: t0 + 5.4, twin: "a", stations: [] });
  store.save({ ...quake("c", 2.6), t0: t0 + 900, twin: "d", stations: seen }); store.save({ ...quake("d", 2.2), t0: t0 + 902, twin: "c", stations: [] });
  new Service({ inv: {}, places: PLACES, picker: PICKER, table: TABLE, store, clock: () => NOW });
  assert.deepEqual(store.recent(0).map(e => e.id).sort(), ["a", "c", "d"]); assert.deepEqual([store.get("a").mag, store.get("a").twin, store.get("c").twin], [2.5, undefined, "d"]);
});
test("motor hiçbir adımı işlemci hakkı yenilenmeden atmaz: nefes sürerken durur, bitince sürer", async () => {
  let steps = 0, go = null, calls = 0;
  const s = new Service({ inv: {}, places: PLACES, picker: PICKER, table: TABLE, store: new Memory(), servers: [], clock: () => NOW, breath: () => ++calls === 3 ? new Promise(r => { go = r; }) : Promise.resolve() });
  s.stepGap = 0; s.engine.step = () => { steps++; return true; };
  s.start(); await until(() => go); await new Promise(r => setTimeout(r, 40)); assert.equal(steps, 2);
  go(); await until(() => steps > 4); s.stop.on = true;
});
test("nefese motorun sakin olup olmadığı bildirilir: iş varken ve eski depremler yeniden okunurken sakin sayılmaz", async () => {
  const told = [], s = new Service({ inv: {}, places: PLACES, picker: PICKER, table: TABLE, store: new Memory(), servers: [], clock: () => NOW, breath: calm => { told.push(calm); return Promise.resolve(); } });
  const work = [true, true, false, false, false], past = [true, false, false]; s.stepGap = 0.001;
  s.engine.step = () => { if (!work.length) s.stop.on = true; return work.shift() ?? false; }; s.recall = () => past.shift() ?? false;
  s.start(); await new Promise(r => setTimeout(r, 1000)); s.stop.on = true;
  assert.deepEqual(told.slice(0, 5), [false, false, false, false, true]);
});
