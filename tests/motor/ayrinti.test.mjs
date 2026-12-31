/* Deprem ayrıntısı telefonda: dalga kayıtlarına bakınca ekranı karartan tek parça büyük çizim ve gereksiz baştan çizim geri gelmesin. Sahte öğelerle çalışır */
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { El, open, settle } from "./sayfa.mjs";

class Item extends El {
  constructor(tag) { super(); this.tag = tag; this.on = {}; this.words = []; }
  addEventListener(k, f) { this.on[k] = f; }
  get children() { return this.kids.filter(k => k instanceof Item); }
  get id() { return this.attrs.id; } get open() { return "open" in this.attrs; }
  walk() { return this.children.flatMap(k => [k, ...k.walk()]); }
  all(tag) { return this.walk().filter(n => n.tag === tag); }
  contains(n) { return this === n || this.walk().includes(n); }
  querySelectorAll(q) { return this.walk().filter(n => (q[0] === "#" ? `#${n.id}` : n.tag) === q.replace("[open]", "") && (!q.includes("[open]") || n.open)); }
  querySelector(q) { return this.querySelectorAll(q)[0] ?? null; }
  focus() {}
  /* Kalem: yazılan sözcükler ve çizilen noktalar sayılır */
  getContext() { return new Proxy({}, { get: (_, k) => (...a) => { if (k === "fillText") this.words.push(a[0]); if (k === "lineTo") this.points = (this.points ?? 0) + 1; }, set: () => true }); }
}
const T0 = 1.7e9, waves = [...Array(24)].map((_, i) => ({ key: `KO.S${i}`, d: 10 * i, t: T0 - 5, sps: 20, p: T0 + 3, s: T0 + 5, x: [0, 1, 2].map(() => [...Array(2600)].map((_, k) => Math.round(900 * Math.sin(k * 1.9)))) }));
const quake = { id: "1", updated: 5, t0: T0, lat: 39, lon: 30, depth: 7, dur: 4.2, zerr: 2, mag: 2.1, magtype: "ML", magerr: .1, nmag: 4, smaj: 2, smin: 1, saz: 0, nsta: 24, npick: 30, gap: 90, dmin: 5, rms: .2, status: "kesin", mech: [], stations: [], history: [],
  place: { name: "Emet (Kütahya)", near: "Emet", km: 2, dir: "kuzey" }, intensity: { radii: {}, roman: "II", max: 2, towns: [] }, first: { delay: 20, mag: 2, nsta: 5 } };
let resize; const watch = new Map(), asked = [], seen = (target, isIntersecting) => watch.get(target)?.([{ target, isIntersecting }]);
const { page } = open({}, { innerWidth: 375, devicePixelRatio: 3, setInterval() {}, WebSocket: class {}, ResizeObserver: class { observe() {} }, IntersectionObserver: class { constructor(f) { this.f = f; } observe(t) { watch.set(t, this.f); } disconnect() { for (const [t, f] of watch) if (f === this.f) watch.delete(t); } },
  addEventListener: (k, f) => { if (k === "resize") resize = f; }, fetch: async url => { asked.push(String(url)); return { ok: true, json: async () => String(url).includes("/waves") ? waves : quake }; } });
page.createElement = page.createElementNS = (...a) => new Item(a.at(-1));
mock.timers.enable({ apis: ["setTimeout"] });
const { section, thin } = await import("../../deprem/web/charts.js"), detail = await import("../../deprem/web/detail.js");
const show = async () => { const pane = new Item("div"); Object.assign(pane, { shown: true, clientWidth: 351 }); detail.open(pane, "1"); await settle(); return { pane, fold: () => pane.querySelector("#dalga") }; };

test("uzun dalga çizimi küçük parçalardır: parça ekrana yaklaşınca boyanır, uzaklaşınca belleği bırakır", () => {
  const parts = section(waves, quake, 0, 351).all("canvas"), high = c => parseFloat(c.style.height);
  assert.equal(parts.reduce((sum, c) => sum + high(c), 0), 22 + 46 * 24 + 6);
  assert.ok(parts.every(c => high(c) <= 220 && !c.width), "görünmeyen parça boyanmaz");
  seen(parts[1], true);
  assert.deepEqual([parts[1].width, parts[1].height, parts.filter(c => c.width).length], [1053, 3 * high(parts[1]), 1]);
  assert.deepEqual(parts[1].words.filter(x => /^KO/.test(x)), waves.slice(4, 8).map(r => r.key));
  assert.ok(parts[1].points < 4 * 2 * 351, `${parts[1].points} nokta`);
  seen(parts[1], false);
  assert.equal(parts[1].width, 0);
  parts[1].words = []; for (const c of parts) seen(c, true);
  assert.deepEqual(parts.flatMap(c => c.words).filter(x => /^KO/.test(x)), waves.map(r => r.key));
});
test("seyreltilen çizgi görüntüyü bozmaz: her pikselin en küçük ve en büyük değeri kalır, sırası bozulmaz", () => {
  const d = waves[0].x[0].map((v, i) => Math.round(v * Math.sin(i / 300))), x = i => i / 7.3, keep = thin(d, x), range = list => { const out = {}; for (const i of list) (out[Math.floor(x(i))] ??= []).push(d[i]); return Object.values(out).map(v => [Math.min(...v), Math.max(...v)]); };
  assert.deepEqual(range(keep), range(d.keys())); assert.ok(keep.every((i, k) => !k || i > keep[k - 1]));
  assert.ok(keep.length <= 2 * Math.ceil(d.length / 7.3), `${keep.length}`);
  assert.deepEqual(thin([5, 1, 9], i => 10 * i), [0, 1, 2]);                    // geniş ekranda bütün örnekler kalır
});
test("ayrıntıda paylaşım metni, belirsizlik aralığı (±), kullanılan veri, nitelik, kapsama, ilk çözüm ve durum yoktur; derinliğin hemen altında kesin ölçülen süre (sn) gösterilir", async () => {
  const { pane } = await show(), words = n => (n.kids ?? []).flatMap(k => k?.kids ? words(k) : [String(k)]);
  const all = words(pane);
  assert.ok(!all.some(t => t.includes("Paylaşım metni")), "Paylaşım metni kaldırılmış olmalı");
  assert.ok(!all.some(t => /tahmini|~|±|Kullanılan veri|Nitelik|Kapsama|İlk çözüm|Durum/.test(t)), "İstenmeyen alanlar olmamalı");
  const dts = pane.all("dt").map(d => words(d).join(""));
  for (const ban of ["Nitelik", "Kullanılan veri", "Kapsama", "İlk çözüm", "Durum"]) assert.ok(!dts.includes(ban), ban);
  const di = dts.indexOf("Derinlik");
  assert.ok(di >= 0 && dts[di + 1] === "Süre", `dt sırası: ${dts.join(", ")}`);
  const dds = pane.all("dd").map(d => words(d).join(""));
  assert.equal(dds[dts.indexOf("Büyüklük")], "ML 2.1");
  assert.equal(dds[di], "7.0 km");
  assert.equal(dds[di + 1], "4.2 sn");
  assert.equal(dds[dts.indexOf("Konum")], "39.0000 K, 30.0000 D");
});

test("gelen dalgalar yalnız kendi bölümünü yeniler; adres çubuğu gizlenince (genişlik aynı) sayfa baştan çizilmez", async () => {
  const { pane, fold } = await show();
  let drawn = 0; const whole = pane.replaceChildren; pane.replaceChildren = (...kids) => { drawn++; whole.apply(pane, kids); };
  const turn = width => { pane.clientWidth = width; resize(); mock.timers.tick(300); };
  fold().attrs.open = ""; fold().on.toggle(); await settle();
  assert.ok(fold().all("canvas").length > 1); assert.equal(drawn, 0, "dalgalar gelince bütün sayfa yenilendi");
  const [first] = fold().all("canvas"), east = fold().all("button")[2];
  turn(351); assert.equal(drawn, 0, "yükseklik değişince bütün sayfa yenilendi"); assert.equal(fold().all("canvas")[0], first);
  east.on.click(); assert.equal(drawn, 0); assert.deepEqual(fold().all("button").map(b => b.attrs["aria-pressed"]), ["false", "false", "true"]);
  turn(700); assert.equal(drawn, 1); assert.ok(fold().all("canvas").length > 1, "ekran dönünce dalgalar yeni genişlikte kalır");
});
test("dalgalar başlığı ekrana girince bir kez istenir: dokunulduğunda hazırdır, oraya inmeyen indirmez", async () => {
  asked.length = 0;
  const { fold } = await show(), count = () => asked.filter(url => url.includes("/waves")).length;
  seen(fold(), false); assert.equal(count(), 0);
  seen(fold(), true); await settle(); assert.equal(count(), 1);
  fold().attrs.open = ""; fold().on.toggle(); assert.ok(fold().all("canvas").length > 1, "açılır açılmaz çizilir");
  await settle(); assert.equal(count(), 1);
});

test("sıkışık ayrıntı (?slim=1) ve tek bileşenlik ikili dalga akışı (SW1) kayıpsız/piksel-altı doğrulukla açılır", async () => {
  const { cleanDetail, packDetail, packWaves } = await import("../../bulut/src/paket.js");
  const full = {
    ...quake,
    mech: [
      { kind: "mt", quality: "B", style: "Ters", planes: [[10, 45, 90], [190, 45, 90]], axes: { P: [100, 0], T: [100, 90], B: [10, 0] }, m: [1, -1, 0, 0, 0, 0], mw: 4.5, depth: 8, dc: 85, vr: 70, gap: 90, curve: [[4, 60], [8, 70]], fits: [{ key: "KO.S0", d: 50, az: 10, vr: 70, data: [[1, 2]], syn: [[1, 2]] }] },
      { kind: "fm", quality: "D", style: "Normal", planes: [[0, 45, -90], [180, 45, -90]], axes: { P: [0, 90], T: [90, 0], B: [0, 0] }, m: [0, 0, 0, 0, 0, 0] },
    ],
    stations: [{ key: "KO.S0", d: 12.3, az: 45, p: T0 + 2, pres: 0.1, pprob: 0.9, s: T0 + 4, sres: -0.2, sprob: 0.8, ml: 2.1, pga: 1.5, pgv: 0.1, mmi: 3.2, pol: 1, lat: 39.123456, lon: 30.654321 }],
  };
  const slim = packDetail({ ...full, grade: "B", status: "otomatik", born: 1, rev: 3 }), opened = detail.unpackDetail(slim);
  assert.equal(slim._s, 1);
  for (const ban of ["grade", "status", "born", "rev", "fixed", "zerr", "gap", "dmin", "rms", "npick", "magerr", "nmag", "first"]) assert.equal(ban in slim, false, ban);
  assert.equal(slim.mech.length, 1); assert.equal(slim.mech[0].fits, undefined); assert.equal(slim.mech[0].hasFits, 1);
  assert.equal(opened.stations[0].key, "KO.S0"); assert.equal(opened.stations[0].p, T0 + 2); assert.equal(opened.stations[0].pga, 1.5); assert.equal(opened.stations[0].lat, 39.1235);
  const apiFull = cleanDetail({ ...full, grade: "B", status: "otomatik", born: 1, rev: 3 });
  for (const ban of ["grade", "status", "born", "rev", "fixed", "zerr", "gap", "dmin", "rms", "npick", "magerr", "nmag", "first"]) assert.equal(ban in apiFull, false, ban);
  assert.equal("pprob" in apiFull.stations[0], false); assert.equal("pol" in apiFull.stations[0], false);
  assert.equal(apiFull.stations[0].key, "KO.S0"); assert.equal(apiFull.stations[0].p, T0 + 2); assert.equal(apiFull.stations[0].pga, 1.5);

  const sampleWaves = [
    { key: "KO.S0", d: 15.2, t: T0 - 5, sps: 20, p: T0 + 3, s: T0 + 6, x: [[-999, -500, 0, 500, 999, -999, 123], [10, -20, 30, -40, 50, -60, 70], null] },
    { key: "KO.S1", d: 42.0, t: T0 - 5, sps: 20, p: T0 + 7, s: null, x: [[0, 100, -100, 250, -250], null, [400, -400, 800, -800, 0]] },
  ];
  for (const c of [0, 1, 2]) {
    const bin = packWaves(sampleWaves, c);
    const out = detail.unpackWaves(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength), c);
    assert.equal(out.length, 2);
    for (let i = 0; i < 2; i++) {
      assert.equal(out[i].key, sampleWaves[i].key);
      assert.equal(out[i].p, sampleWaves[i].p);
      const orig = sampleWaves[i].x[c], got = out[i].x[c];
      if (!orig) assert.equal(got, null);
      else {
        assert.equal(got.length, orig.length);
        for (let k = 0; k < orig.length; k++) assert.ok(Math.abs(got[k] - orig[k]) <= 4, `c=${c} i=${i} k=${k}: ${got[k]} vs ${orig[k]}`);
      }
    }
  }
});

test("ayrıntı 503/geçici hatada 'bulunamadı' demez, kendiliğinden yeniden dener; yalnız 404'te bulunamadı yazar", async () => {
  const prevFetch = globalThis.fetch, pane = new Item("div"), words = n => (n.kids ?? []).flatMap(k => k?.kids ? words(k) : [String(k)]);
  Object.assign(pane, { shown: true, clientWidth: 351 });
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    if (calls === 1) return { ok: false, status: 503, headers: { get: k => k === "Retry-After" ? "2" : null } };
    return { ok: true, status: 200, json: async () => quake };
  };
  try {
    detail.open(pane, "1");
    await settle();
    assert.ok(words(pane).some(t => t.includes("yeniden deneniyor")), words(pane).join("|"));
    assert.ok(!words(pane).some(t => t.includes("bulunamadı")));
    mock.timers.tick(2500);
    await settle();
    assert.equal(calls, 2);
    assert.ok(words(pane).some(t => t.includes("Emet (Kütahya)")));

    const pane404 = new Item("div"); Object.assign(pane404, { shown: true, clientWidth: 351 });
    globalThis.fetch = async () => ({ ok: false, status: 404, headers: { get: () => null } });
    detail.open(pane404, "yok");
    await settle();
    assert.ok(words(pane404).some(t => t.includes("bulunamadı")));
  } finally {
    globalThis.fetch = prevFetch;
  }
});
