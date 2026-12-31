/* Depremin X'te paylaşılması: ne zaman, bir kez, geri çekilince düzeltme; Buffer'a giden istek */
import assert from "node:assert/strict";
import test from "node:test";
import { Share, buffer } from "../../bulut/src/paylas.js";
import { text } from "../../bulut/src/metin.js";

const VAN = { id: "20261224093221", t0: 1798104741, lat: 38.97, lon: 43.7, depth: 8.7, dur: 4.2, mag: 3.1, magtype: "ML", nsta: 26, place: "Muradiye (Van)", near: "Açıkyol" };
/* Kayıt gerçek depo gibi kopya tutar; saat ve Buffer elde */
function kur(saved = new Map()) {
  if (!saved.has("acilis")) saved.set("acilis", true);
  const s = { now: VAN.t0 + 60, posts: [], tried: 0, fail: null, warned: [] };
  s.share = new Share({ storage: { get: async k => structuredClone(saved.get(k)), put: async (k, v) => void saved.set(k, structuredClone(v)) }, clock: () => s.now, warn: m => s.warned.push(m),
    link: { find: async () => { if (s.fail) throw new Error(s.fail); }, post: async t => { s.tried++; if (s.fail) throw new Error(s.fail); s.posts.push(t); } } });
  s.event = (e = {}) => s.share.see({ type: "event", event: { ...VAN, ...e } });
  s.cancel = (id = VAN.id) => s.share.see({ type: "cancel", id });
  s.tick = sec => { s.now += sec; return s.share.see({ type: "status" }); };
  return s;
}

test("gönderi: X algoritmasına uygun biçim, süre (sn) içerir, ilk çözüm uyarısı yok, 280 harfe sığar", () => {
  const msg = text(VAN);
  assert.match(msg, /^🟡 #DEPREM \| 3\.1 ML\n📍 Açıkyol–Muradiye \(Van\)/);
  assert.match(msg, /📉 Derinlik: 8\.7 km\n⏱️ Süre: 4\.2 sn\n🕒 24\.12\.2026 12:32:21 \(TSİ\)/);
  assert.match(msg, /#SonDakika #Van$/); assert.doesNotMatch(msg, /Hissettiniz/);
  assert.ok(msg.includes(`\n🗺️ https://www.google.com/maps?q=${VAN.lat},${VAN.lon}\n`));
  assert.ok(!/İlk çözüm|güncellenebilir|değişebilir/i.test(msg));
  assert.ok(msg.length <= 280);
  const big = text({ ...VAN, place: "Ege Denizi", near: undefined, depth: 10, dur: undefined, mag: 4.5 });
  assert.match(big, /^🟠 #DEPREM \| 4\.5 ML\n📍 Ege Denizi/);
  assert.ok(!/Süre:|~/.test(big), "ölçülmeyen süre tahminle yazılmamalı");
  assert.match(big, /#SonDakika$/);
  assert.ok(text({ ...VAN, mag: 5.2 }).startsWith("🔴 #DEPREM | 5.2 ML"));
  assert.ok(text({ ...VAN, place: "Yukarı Karabağ yakınlarında uzun bir yer (Kuzey Makedonya)" }).length <= 280);
  assert.match(text({ ...VAN, place: "Gevgeli (Kuzey Makedonya)" }), /#KuzeyMakedonya$/);
});

test("ilk bağlantıda bir kez açılış gönderisi atılır, son gönderinin zamanı durumda görünür", async () => {
  const saved = new Map([["acilis", false]]), s = kur(saved);
  await s.tick(1); await s.tick(5);
  assert.equal(s.posts.length, 1); assert.match(s.posts[0], /^SİSMAR/); assert.equal(s.share.state.last, s.now - 5);
  const again = kur(saved); await again.tick(1);
  assert.equal(again.posts.length, 0);
});

test("bir deprem bir kez paylaşılır: güncellenince, kimliği değişince ve motor yeniden açılınca yinelenmez", async () => {
  const saved = new Map(), s = kur(saved);
  await s.event(); await s.event({ mag: 3.3 }); await s.event({ id: "20261224093223", t0: VAN.t0 + 2 });
  assert.deepEqual(s.posts, [text(VAN)]);
  const again = kur(saved);
  await again.event(); await again.event({ id: "20261224093219", t0: VAN.t0 - 2 });
  assert.equal(again.posts.length, 0);
  await s.event({ id: "x", t0: VAN.t0 + 40, mag: 3.6 });                          // bir dakika sonraki başka deprem
  assert.equal(s.posts.length, 2);
});

test("3.0 altı, ön büyüklükte, az istasyonlu ya da eski deprem paylaşılmaz; koşul sonradan sağlanınca paylaşılır", async () => {
  const s = kur();
  for (const e of [{ mag: 2.94 }, { magtype: "MLp" }, { nsta: 7 }]) await s.event(e);
  assert.equal(s.posts.length, 0);
  await s.event({ mag: 2.95 });
  assert.equal(s.posts.length, 1);
  const late = kur(); late.now = VAN.t0 + 1300;
  await late.event();
  assert.equal(late.posts.length, 0);
});

test("4.0 ve üzeri deprem gecikse de altı saat içinde paylaşılır (31.12.2026 Girit: kesin çözüm 25. dakikada geldi)", async () => {
  const s = kur(); s.now = VAN.t0 + 5 * 3600;
  await s.event({ mag: 3.9 }); assert.equal(s.posts.length, 0);
  await s.event({ mag: 4 }); assert.equal(s.posts.length, 1); await s.event({ mag: 4 }); assert.equal(s.posts.length, 1);
  const old = kur(); old.now = VAN.t0 + 7 * 3600; await old.event({ mag: 5 }); assert.equal(old.posts.length, 0);
});

test("büyük bir artçı dizisinde sınır yükselir: küçükler payı bitirmez, büyükler hep paylaşılır; pay açılınca sınır iner", async () => {
  const s = kur(), at = (n, mag) => { s.now = VAN.t0 + n * 60 + 50; return s.event({ id: `a${n}`, t0: VAN.t0 + n * 60, mag }); };
  for (let n = 0; n < 50; n++) await at(n, 3.1);
  assert.equal(s.posts.length, 42);
  await at(50, 4); assert.equal(s.posts.length, 43);
  await at(1600, 3.1); assert.equal(s.posts.length, 44);                         // ertesi gün
  const month = kur(new Map([["paylasilan", Array.from({ length: 850 }, (_, i) => ({ id: `b${i}`, t0: 0, lat: 0, lon: 0, at: VAN.t0 - 86400 * (2 + i / 40), gone: 0 }))]]));
  await month.event({ mag: 3.9 }); assert.equal(month.posts.length, 0);
  await month.event({ mag: 4 }); assert.equal(month.posts.length, 1);
});

test("geri çekilen deprem için üç dakika sonra düzeltme paylaşılır; deprem bu arada dönerse paylaşılmaz", async () => {
  const saved = new Map(), s = kur(saved);
  await s.event(); await s.cancel(); await s.tick(100);
  await s.event({ id: "20261224093222", t0: VAN.t0 + 1 }); await s.tick(100); await s.tick(100);
  assert.equal(s.posts.length, 1);
  await s.cancel("20261224093222");
  const again = kur(saved); again.now = s.now;                                   // beklerken motor yeniden açılsa da unutulmaz
  await again.tick(100); assert.equal(again.posts.length, 0);
  await again.tick(100); await again.tick(100);
  assert.deepEqual(again.posts, ["DÜZELTME\n24.12.2026 12:32 için paylaştığımız Açıkyol–Muradiye (Van) depremi sonraki verilerle doğrulanmadı, çözüm geri çekildi."]);
});

test("Buffer yanıt vermezse yarım dakika sonra yeniden denenir, geri çekilen deprem artık paylaşılmaz", async () => {
  const s = kur();
  await s.tick(1); s.fail = "sunucu sustu";
  await s.event(); await s.tick(10); s.fail = null; await s.tick(10);
  assert.equal(s.posts.length, 0); assert.equal(s.warned.length, 1); assert.match(s.share.state.error, /sunucu sustu/);
  await s.tick(20);
  assert.equal(s.posts.length, 1); assert.equal(s.share.state.error, null);
  const t = kur(); await t.tick(1); t.fail = "yok"; await t.event(); await t.cancel(); t.fail = null; await t.tick(60);
  assert.equal(t.posts.length, 0);
  const u = kur(); await u.tick(1); u.fail = "sınır doldu"; await u.event();      // her deneme aylık paydan gider
  for (let i = 0; i < 240; i++) await u.tick(5);
  assert.ok(u.tried > 3 && u.tried < 8, `${u.tried} deneme`);
});

test("Buffer: X kanalı bulunur, gönderi hemen paylaşılır; 200 ile gelen hata da hatadır", async () => {
  const sent = [], answers = [{ data: { account: { organizations: [{ id: "o1" }] } } }, { data: { channels: [{ id: "c0", service: "threads" }, { id: "c1", service: "twitter" }] } }, { data: { createPost: { post: { id: "p" } } } }, { data: { createPost: { message: "Invalid post" } } }];
  const link = buffer("ANAHTAR", async (url, req) => { sent.push([url, req.headers.Authorization, JSON.parse(req.body).variables]); return Response.json(answers.shift()); });
  await link.find(); await link.post("merhaba");
  assert.deepEqual(sent.at(-1), ["https://api.buffer.com", "Bearer ANAHTAR", { input: { text: "merhaba", channelId: "c1", schedulingType: "automatic", mode: "shareNow" } }]);
  await assert.rejects(link.post("x"), /Invalid post/);
  await assert.rejects(buffer("k", async () => Response.json({ data: { account: { organizations: [] } } })).find(), /X hesabı/);
  await assert.rejects(buffer("k", async () => new Response("hayır", { status: 401 })).find(), /401/);
  /* Kayıtlı kanal kimliği varsa yeniden açılışta iki Buffer API isteği harcanmaz */
  let calls = 0;
  const cached = buffer("K", async () => { calls++; return Response.json({ data: { createPost: { post: { id: "p2" } } } }); });
  assert.equal(await cached.find("c1"), "c1"); assert.equal(calls, 0);
  await cached.post("test"); assert.equal(calls, 1);
});

test("yeniden açılışta son paylaşım zamanı ve günlük/aylık sayaçlar kayıttan geri yüklenir", async () => {
  const saved = new Map(), s = kur(saved);
  await s.event();
  const again = kur(saved); again.now = s.now + 30;
  await again.tick(1);
  assert.deepEqual([again.share.state.today, again.share.state.month, again.share.state.min, again.share.state.last], [1, 1, 3, Math.round(s.now)]);
});
