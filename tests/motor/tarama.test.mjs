/* İkinci tarama (rescan.js): canlı motorun kaçırdığı deprem, arşiv sonradan baştan okununca bulunur. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeEvent } from "../../deprem/web/motor/engine.js";
import { dist } from "../../deprem/web/motor/geo.js";
import { Second } from "../../deprem/web/motor/rescan.js";
import { Service } from "../../deprem/web/motor/service.js";
import { Memory } from "../../deprem/web/motor/store.js";
import { P, SG, lookup } from "../../deprem/web/motor/ttimes.js";
import { CALIBRATION, INV, PICKER, PLACES, TABLE, km, load, near, record, subset } from "./ortak.mjs";

const T0 = 1797953106, FEED = load("germencik"), PLACE = [37.86, 27.60], WAIT = 1e5;                        // Germencik, 22.12.2026, M1,6
const WHOLE = 1240, wide = r => Math.round(r.b - r.a) === WHOLE;                // s; bir dilimin isteği: 20 dakika ve öncekinin son 40 saniyesi
/* Kayıtları arşivden yanıtlayan sahte sunucuyla ikinci tarama; canlı motora hiç veri gitmez. until: saatin ilerleyeceği son an; slow: bir isteğin süresi (s); ready(servis): başlamadan önce;
   each(servis, istekler): her istekten sonra; broken(istek, an): sunucu bu isteğe hata mı verir */
async function scan({ store = new Memory(), start = T0 + 9000, until = start + 1200, from = T0 - 700, busy = false, slow = 3, ready = () => {}, each = () => {}, broken = null, inv = subset(FEED), feed = FEED } = {}) {
  let t = start;
  const asked = [], sent = [], stop = { on: false }, stamp = s => Date.parse(s + "Z") / 1000;
  if (from) store.scanned(from);
  const s = new Service({ inv, calibration: CALIBRATION, places: PLACES, picker: PICKER, table: TABLE, store, clock: () => t, rescan: true, warn: m => { if (!broken) assert.fail(m); }, send: m => sent.push(m), get: async (url, body) => {
    const rows = body.trim().split("\n").map(l => l.split(" ")).map(([net, sta, , cha, a, b]) => ({ key: `${net}.${sta}`, cha, a: stamp(a), b: stamp(b) }));
    asked.push(Object.assign(rows, { at: t })); t += slow; each(s, asked);
    if (broken?.(rows, t)) throw new Error("sunucu hatası");
    return rows.flatMap(q => feed.filter(r => r.key === q.key && r.cha === q.cha && r.end > q.a && r.t0 < q.b).map(r => r.bytes));
  } });
  if (busy) s.engine.events.push({ sol: { t0: t }, ml: [5.1, 0.1, 9] });
  ready(s);
  s.second.rest = async sec => { t += Math.max(sec, 0.1); for (let k = 0; k < 400 && s.second.step(); k++); if (t > until) stop.on = true; };
  await s.second.run(stop);
  return { s, store, asked, sent, now: () => t };
}

test("canlı motorun kaçırdığı küçük deprem ikinci taramada bulunur ve listeye eklenir (Germencik M1,6)", async () => {
  const { store, asked, sent, now, s } = await scan(), [e, ...more] = store.recent(0);
  assert.ok(e, "bulunamadı"); assert.equal(more.length, 0);
  assert.ok(km(e, ...PLACE) < 12, `${km(e, ...PLACE)} km`); near(e.mag, 1.6, 0.4); near(e.t0, T0, 3);
  const v = store.get(e.id);
  assert.equal(v.status, "kesin"); assert.ok(v.first.delay > 8000 && v.updated > T0 + 8000 && v.updated <= now(), "gerçek saatle yazılmamış");
  assert.ok(store.waves(e.id)?.length >= 3, "kayıtları saklanmamış");
  assert.deepEqual(sent.filter(m => m.type === "event").map(m => m.event.id), [e.id]);
  const first = asked[0], flat = asked.flat().filter(r => !r.cha.endsWith("Z"));
  assert.ok(first.every(r => r.cha.endsWith("Z") && wide(r)));
  assert.ok(asked.findIndex(q => q.some(r => !r.cha.endsWith("Z"))) >= asked.findLastIndex(q => q.some(r => r.a === first[0].a && wide(r))), "önce bütün düşeyler okunur"); assert.ok(asked.every(r => r.length <= 12), "tek istekte çok kanal");
  assert.ok(flat.length && flat.every(r => r.a > T0 - 100), "yataylar yalnız depremin çevresinde istenir");
  assert.equal(s.engine.windows, 0);                                            // canlı motora karışmaz
});

test("istekler dakikalarca sürse de okunanlar unutulmaz; her istasyonun dilimi baştan sona okunur", async () => {
  const { store, asked } = await scan({ start: T0 + WAIT, slow: 1500, until: T0 + WAIT + 20000 }), [e, ...more] = store.recent(0);
  assert.ok(e, "bulunamadı"); assert.equal(more.length, 0); assert.ok(km(e, ...PLACE) < 12, `${km(e, ...PLACE)} km`);
  const first = asked[0][0].a, whole = asked.flat().filter(r => r.a === first && wide(r)).map(r => r.key);
  assert.deepEqual([...new Set(whole)].sort(), Object.keys(subset(FEED)).filter(k => "vel" in INV[k] && ["koeri", "noa", "orfeus", "niep", "gsi"].includes(INV[k].src)).sort()); assert.equal(new Set(whole).size, whole.length);
});

test("iki dilimin sınırındaki deprem bir kez, bütün okumalarıyla bulunur", async () => {
  const [whole] = (await scan()).store.recent(0);
  for (const past of [30, 100]) {
    const [e, ...more] = (await scan({ from: T0 - 900 + past, until: T0 + 9000 + 1800 })).store.recent(0);
    assert.ok(e, `${past}: bulunamadı`); assert.equal(more.length, 0); assert.ok(e.npick >= whole.npick - 1, `${past}: ${e.npick} okuma, ortadakinde ${whole.npick}`);
  }
});

test("büyük bir deprem başlayınca ikinci tarama yarıda bırakılır, belleği boşalır; bitince aynı yerden baştan okunur", async () => {
  const big = { sol: { t0: T0 }, ml: [5.1, 0.1, 9] }, last = (await scan({ until: T0 + 9400 })).asked.findIndex((q, i) => i && wide(q[0]));
  for (const n of [2, last]) {                                                  // istekler sürerken; dilimin son isteğinden sonra
    let held = null, back = null;
    const { store, asked } = await scan({ until: T0 + 9000 + 2400, each: (s, asked) => {
      if (asked.length !== n) return;
      const { rest } = s.second;
      let k = 0;
      s.engine.events.push(big);
      s.second.rest = async sec => { await rest(sec); if (++k === 20) { held = [s.second.engine.waves.bytes, s.second.engine.picks.size, s.store.scanned().tries]; back = asked.length; s.engine.events.pop(); } };
    } });
    assert.deepEqual(held, [0, 0, 0], `${n}`); assert.equal(back, n, "beklerken istek yapıldı");
    assert.equal(asked[n][0].a, asked[0][0].a); assert.equal(store.recent(0).length, 1);
  }
});

test("Kandilli kapalıyken başlayan büyük deprem de ikinci taramanın belleğini hemen boşaltır", async () => {
  let old = null, began = 0, freed = 0;
  await scan({ until: T0 + 12000, broken: () => true, each: (s, asked) => {
    if (asked.length !== 6) return;
    const { rest } = s.second;
    old = s.second.engine; began = s.clock(); s.engine.events.push({ sol: { t0: T0 }, ml: [5.1, 0.1, 9] });
    s.second.rest = async sec => { await rest(sec); if (!freed && s.second.engine !== old) freed = s.clock(); };
  } });
  assert.ok(freed && freed - began < 60, `${freed - began} s`);
});

test("motoru üç kez yarıda bırakan dilim atlanır; tarama hatadan sonra sürer", async () => {
  const first = async tries => { const store = new Memory(); store.scanned(T0 - 700, tries); return Math.round((await scan({ store, from: null, until: T0 + 9310, broken: () => false })).asked[0][0].a); };
  near(await first(2), T0 - 1040, 1); near(await first(3), T0 + 160, 1);
  const { store } = await scan({ until: T0 + 9000 + 2400, broken: () => false, ready: s => { s.second.found = () => { throw new Error("bozuk"); }; } });
  assert.ok(store.scanned().at > T0 + 1000, "aynı dilimde kaldı"); assert.equal(store.recent(0).length, 0);
  let k = 0;
  const hurt = await scan({ until: T0 + 9000 + 2400, broken: () => false, ready: s => { const { store } = s, { scanned } = store; store.scanned = (...a) => { if (++k < 4) throw new Error("sınır doldu"); return scanned.apply(store, a); }; } });
  assert.equal(hurt.store.recent(0).length, 1);
});

test("ikinci tarama listedeki depreme dokunmaz: aynısını da, aynı dalgaların başka yere oturtulmuş hâlini de yeniden eklemez", async () => {
  const { store } = await scan(), [{ id }] = store.recent(0), v = store.get(id);
  for (const more of [{ mag: 1.2, npick: 4 }, { lat: v.lat + 1.3, t0: v.t0 - 14 }]) {
    const old = { ...v, id: "eski", ...more }, list = new Memory();
    list.save(old);
    const { sent } = await scan({ store: list });
    assert.deepEqual(list.recent(0).map(e => e.id), ["eski"]); assert.deepEqual(list.get("eski"), old); assert.equal(sent.length, 0);
  }
});

test("ikinci tarama kaldığı yerden sürer: motor kapalıyken geçen süre de okunur, en çok üç gün geriye gidilir", async () => {
  const start = T0 + WAIT, first = async o => Math.round((await scan({ until: start + 310, ...o })).asked[0][0].a);
  near(await first({ start, from: T0 - 3000 }), T0 - 3340, 1);
  near(await first({ start, from: T0 - 9 * 86400 }), start - 3 * 86400 - 40, 1);
  near(await first({ start, from: null }), start - 3 * 86400 - 40, 1);
  const { store } = await scan({ from: T0 - 3000 });
  const { at: had } = store.scanned();
  assert.ok(had > T0 && had < T0 + 10200 - 2700, `${had - T0}`);                // son dilimin başı: depremleri henüz kapanmadı
  const again = await scan({ store, from: null, start: T0 + 9900 });
  near(again.asked[0][0].a, had - 340, 1); assert.equal(store.recent(0).length, 1);
});

test("ikinci tarama canlı motorun gerisinde kalır; büyük bir deprem sürerken bekler", async () => {
  const { asked } = await scan({ start: T0 + 3000, until: T0 + 3400, from: T0 });
  assert.equal(asked.length, 0);                                                // dilimin sonu henüz 45 dakika eski değil
  assert.equal((await scan({ busy: true })).asked.length, 0);
});

test("ikinci tarama, canlı motor açılıştaki açığını kapatsın diye beş dakika bekler; dilimler kırk saniye üst üste biner, düşeyi ölü istasyonun yatayı ilk dilimde de okunur", async () => {
  const { asked } = await scan({ feed: [], ready: s => s.engine.blind.add("KO.AYDB") });
  assert.ok(asked[0].at >= T0 + 9300); assert.equal(asked[1][0].a, asked[0][0].b - 40);
  for (const q of asked.slice(0, 2)) assert.deepEqual(q.filter(r => r.key === "KO.AYDB").map(r => r.cha), ["HHZ", "HHN", "HHE"]);
});

test("sunucu ayaktayken hep hata veren istek taramayı durdurmaz, yalnız o istasyon atlanır; sunucu kapalıysa açılması beklenir", async () => {
  const bad = r => r.key === "KO.KULA", up = s => { s.archives[0].ok = s.clock(); };
  const { store, asked } = await scan({ until: T0 + 12000, each: up, broken: rows => rows.some(bad) });
  assert.equal(store.recent(0).length, 1); assert.ok(asked.some(q => q.every(bad)), "tek başına sorulmadı"); assert.ok(store.scanned().at > T0 + 1000, "tarama takıldı");
  const down = await scan({ until: T0 + 15000, broken: (rows, t) => t < T0 + 13000 }), first = down.asked.find(q => q.at > T0 + 13000);
  assert.equal(down.store.recent(0).length, 1); assert.equal(first.length, 10); assert.equal(first[0].a, down.asked[0][0].a);
});

test("dilimin sonuna yakın depremin sonraki dilime taşan dalgası sahiplidir: listedekinin de, sınır ötesindekinin de", async () => {
  const store = new Memory(), key = "KO.AYDB", border = T0 + 200, big = { t0: border - 125, lat: 38, lon: 32.2, depth: 10 }, far = { t0: border - 125, lat: 41.6, lon: 32.2, depth: 10, rms: 0.5, dist: [900], az: [0], res: [0] }, late = d => ({ key, ph: 1, t: border - 125 + d / 3.2 });
  store.save({ ...big, id: "büyük", mag: 5, npick: 40, place: {}, first: {}, mech: [] });
  const seen = [], gap = s => dist(s.lat, s.lon, INV[key].lat, INV[key].lon);
  await scan({ feed: [], from: border - 900, store, until: T0 + 9600, ready: s => { s.second.engine.review = () => {}; }, each: (s, asked) => {
    const e = s.second.engine;
    if (asked.length === 1) e.events.push(makeEvent(far, [], 3, T0));
    seen.push([e.busy(late(gap(big))), e.events.length]);
  } });
  assert.deepEqual([0, 1, 3].map(k => seen[k]), [[true, 1], [true, 1], [false, 0]]);
});

test("büyüklüğü ölçülmeyen yabancı depremin S'si, P'sinin görüldüğü uzaklığa kadar sahiplidir (Vrancea)", () => {
  const T = 1.797e9, e = new Second({ inv: INV, calibration: CALIBRATION, places: PLACES, picker: PICKER, table: TABLE, clock: () => T + 1500 }), s = { t0: T, lat: 45.7, lon: 26.6, depth: 100, rms: 0.5 };
  const at = Object.keys(INV).map(key => ({ key, d: dist(s.lat, s.lon, INV[key].lat, INV[key].lon) })).filter(v => v.d < 700), arrives = (v, col) => T + lookup(TABLE, v.d, s.depth, col);
  e.events.push(makeEvent({ ...s, dist: at.map(v => v.d) }, at.map(v => e.pickAt(v.key, 0, arrives(v, P), 0.8, 20)), 3, T));
  const thrace = at.filter(v => v.d > 375);
  assert.ok(thrace.length > 50); assert.deepEqual(thrace.filter(v => !e.busy({ key: v.key, ph: 1, t: arrives(v, SG) })), []);
});

test("önceki dilimde kapanmış deprem yeniden sınanmaz, yalnız dalgasına sahip çıkar", () => {
  const T = 1.797e9, e = new Second({ inv: INV, calibration: CALIBRATION, places: PLACES, picker: PICKER, table: TABLE, clock: () => T + 1500 }), at = t0 => makeEvent({ t0, lat: 38, lon: 28, depth: 10, rms: 0.5, dist: [], az: [], res: [] }, [], 1, T);
  const [closed, open] = e.events = [at(T - 200), at(T + 100)];
  Object.assign(e, { from: T, edge: T + 1080 });
  for (const ev of [...e.events]) e.review(ev, T + 1500);
  assert.equal(closed.checked, 0); assert.equal(open.checked, T + 1500);
});

test("listedeki deprem de bölge dışındaki de her yeni okumada baştan ilişkilendirilmez: canlı motor beklemesin", () => {
  const T = 1.797e9, e = new Second({ inv: INV, calibration: CALIBRATION, places: PLACES, picker: PICKER, table: TABLE, clock: () => T + 1500, old: s => s.lat === 40 ? { mag: 4.1 } : null }), done = [], keys = Object.keys(INV).filter(k => k.startsWith("KO."));
  const at = (t0, lat, n = 3) => { const picks = keys.slice(0, n).map(k => e.pickAt(k, 0, t0 + 20, 0.9, 20)); return makeEvent({ t0, lat, lon: 28, depth: 10, rms: 0.5, dist: [], az: [], res: [] }, picks, 1, T); };
  const [, fresh, vague] = e.events = [at(T, 40), at(T + 300, 38, 30), at(T + 600, 45.6), at(T + 900, 45.6, 30)];                  // listedeki; bölgedeki yeni; bölge dışında, yeri belirsiz; bölge dışında, yeri kesin
  e.assoc.run = (picks, alive, { fresh }) => { done.push(fresh); return []; };
  e.rethink([50, 350, 650, 950].map(s => e.pickAt("KO.AYDB", 1, T + s, 0.9, 0)), T + 1500);
  assert.deepEqual(done.map(m => m[0].t), [fresh, vague].map(v => v.members[0].t));
});

test("aynı dilimdeki öteki deprem yüzünden yalnız düşeyden ölçülen deprem, bütün kaydı gelince üç bileşenden yeniden ölçülür", async () => {
  const { store } = await scan({ ready: ({ second: { engine: e } }) => { const { review } = e; e.review = (...a) => { review.apply(e, a); for (const ev of e.events) for (const r of ev.sta.values()) if (r.stage === "S") Object.assign(r, { final: true, n: 3, stop: 0, ml: 0.2, pga: null }); }; } }), [e] = store.recent(0);
  near(e.mag, 1.6, 0.4); assert.ok(store.get(e.id).stations.filter(r => r.pga > 0).length >= 3);
});

test("ilk hareket, düşeyi bellekten bırakılmışken okunamadı sayılmaz: kayıt yeniden gelince okunur", () => {
  const T = 1.797e9, key = "KO.AYDB", v = INV[key].vel, e = new Second({ inv: { [key]: INV[key] }, calibration: CALIBRATION, places: PLACES, picker: PICKER, table: TABLE, clock: () => T + 1500 }), p = e.pickAt(key, 0, T + 505, 0.9, 20);
  const wave = (from, n) => e.add(record("KO", "AYDB", v.loc, v.codes[0], T + from, 100, Array.from({ length: n * 100 }, (_, i) => ((i * 7919) % 1009) - 500)));
  const ev = makeEvent({ t0: T + 500, lat: 37.86, lon: 27.6, depth: 8, rms: 0.5, dist: [30], az: [0], toff: [90], res: [0] }, [p], 2, T);
  Object.assign(e, { from: T, edge: T + 1080 });
  wave(0, 1200); e.tidy(T + 1500); e.firstMotion(ev); assert.equal(e.unread.size, 0, "bellekte olmayan kayıt okunacak");
  wave(410, 200); e.firstMotion(ev); assert.equal(e.unread.size, 1, "gelen kayıt okunmayacak");
});

test("bellekten bırakılmış düşeye bakılmış sayılmaz: kayıt yeniden gelince P aranır", () => {
  const T = 1.797e9, key = "KO.AYDB", v = INV[key].vel, inv = { [key]: INV[key] }, e = new Second({ inv, calibration: CALIBRATION, places: PLACES, picker: PICKER, table: TABLE, clock: () => T + 1500 }), s = { t0: T + 500, lat: 37.86, lon: 27.6, depth: 8 };
  const wave = (from, n) => e.add(record("KO", "AYDB", v.loc, v.codes[0], T + from, 100, Array.from({ length: n * 100 }, (_, i) => ((i * 7919) % 1009) - 500)));
  Object.assign(e, { from: T, edge: T + 1080 });
  wave(0, 1200); e.tidy(T + 1500); e.calls.length = 0;
  e.aim(s, 2, []); assert.equal(e.calls.length, 0, "bellekte olmayan kayda bakılacak");
  wave(410, 200); e.calls.length = 0;
  e.aim(s, 2, []); assert.ok(e.calls.some(c => c.rank === 1), "P aranmadı");
});

test("ikinci motor okuduğu kaydı bırakır ama istasyonun o sırada çalıştığını unutmaz", () => {
  const T = 1.797e9, key = "KO.AYDB", v = INV[key].vel, inv = { [key]: INV[key] }, e = new Second({ inv, calibration: CALIBRATION, places: PLACES, picker: PICKER, table: TABLE, clock: () => T + 1500 });
  const wave = (from, n, f) => e.add(record("KO", "AYDB", v.loc, v.codes[0], T + from, 100, Array.from({ length: n * 100 }, (_, i) => f(i))));
  wave(0, 300, i => ((i * 7919) % 1009) - 500); wave(300, 100, () => 7); wave(400, 800, i => ((i * 7919) % 1009) - 500);
  for (let k = 0; k < 10; k++) e.step();
  e.tidy(T + 1500);
  assert.ok(e.waves.missing(key, "vel", 0, T + 900, T + 1100) && !e.waves.missing(key, "vel", 0, T + 1165, T + 1200), "yalnız son saniyeler durmalı");
  assert.deepEqual([100, 350, 800, 1190, 1210].map(t => e.alive(key, T + t)), [true, false, true, true, false]);           // 300–400: ölü kayıt; 1200'den sonrası gelmedi
  wave(1150, 520, i => ((i * 7919) % 1009) - 500); wave(-200, 400, i => ((i * 7919) % 1009) - 500);                       // dilimin sonundaki depremin kaydından sonra başındakinin kaydı istenir
  assert.ok(!e.waves.missing(key, "vel", 0, T - 200, T + 200), "dilimin başındaki kayıt alınmadı");
});
