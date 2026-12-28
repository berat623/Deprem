/* JavaScript motoru: canlıymış gibi oynatılan Elazığ M4,7 depremi. Karşılıkları ve açıklamaları: tests/test_engine.py. Çalıştırma: node --test tests/motor */
import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { RAD, dist } from "../../deprem/web/motor/geo.js";
import { P, SG, lookup } from "../../deprem/web/motor/ttimes.js";
import { PICKER, Sim, km, live, load, motor, near, record, subset, vertical } from "./ortak.mjs";

const T0 = 1797417938.7, LAT = 38.2825, LON = 38.797, FEED = load("elazig"), HERE = subset(FEED);
const copy = ev => ({ ...ev, sta: new Map(ev.sta), sol: { ...ev.sol }, members: [...ev.members] });

describe("Elazığ M4,7 canlı akış gibi", () => {
  let s, last;
  before(() => { s = new Sim(HERE); s.play(FEED.map(r => live(r)), T0 + 95); last = s.log.at(-1)[2]; });

  test("deprem olmadan önce hiçbir şey yayımlanmaz", () => assert.deepEqual(new Sim(HERE).play(FEED.filter(r => r.end < T0 + 5).map(r => live(r)), T0 + 20), []));
  test("ilk çözüm dalgalar geldikten saniyeler sonra", () => {
    const [t, , e] = s.log[0];
    assert.ok(t - T0 < 40, `${t - T0} s`); assert.ok(km(e, LAT, LON) < 25, `${km(e, LAT, LON)} km`); near(e.first.delay, t - e.t0, 3);
  });
  test("çözüm gerçek konuma ve büyüklüğe oturur", () => {
    assert.equal(new Set(s.log.map(l => l[2].id)).size, 1);
    assert.ok(km(last, LAT, LON) < 5, `${km(last, LAT, LON)} km`); near(last.t0, T0, 3);
    near(last.mag, 4.5, 0.25, "Mw"); assert.equal(last.magtype, "Mw"); near(last.ml.value, 4.5, 0.35, "ML"); assert.ok(last.ml.n >= 8);
    assert.ok(last.nsta >= 10 && last.rms < 1, `${last.nsta} ist, rms ${last.rms}`);
    assert.ok(last.dur >= 5 && last.dur <= 12, `ölçülen süre ${last.dur} sn (M 4.7 için 5–12 sn beklenir)`);
  });
  test("modelin okuduğu ilk hareketler, dalga biçiminden çözülen fay düzlemiyle uyuşur; ters çevrilen kayıtta yön de tersine döner", () => {
    const [ev] = s.eng.events, m = ev.mt.m, top = Math.max(...m.flat().map(Math.abs)), rows = [];
    ev.members.forEach((p, i) => {
      const a = ev.sol.az[i] * RAD, h = ev.sol.toff[i] * RAD, g = [Math.sin(h) * Math.cos(a), Math.sin(h) * Math.sin(a), Math.cos(h)], amp = g.reduce((q, x, j) => q + x * (m[j][0] * g[0] + m[j][1] * g[1] + m[j][2] * g[2]), 0) / top;
      if (!p.ph && ev.sta.get(p.key).pol && Math.abs(amp) > 0.25) rows.push(ev.sta.get(p.key).pol * amp > 0);                                    // düğüm düzleminin yakınında yön belirsizdir
    });
    assert.ok(rows.length >= 7 && rows.every(Boolean), rows.join());
    const p = ev.members.find(p => p.key === "KO.MLTY" && !p.ph), x = s.eng.waves.window(p.key, p.t - 8, p.t + 2.2)[0][0], [way, doubt] = PICKER.polar.read(x, 800);
    assert.ok(way === 1 && doubt < 0.1); assert.deepEqual(PICKER.polar.read(x.map(v => -v), 800), [-1, doubt]);
  });
  test("şiddet ve istasyon ayrıntısı", () => {
    assert.ok(last.intensity.max >= 4 && last.intensity.max <= 7);
    const x = Object.fromEntries(last.stations.map(v => [v.key, v]));
    assert.ok(x["KO.MLTY"].p); near(x["KO.MLTY"].d, 31, 5); assert.ok(x["KO.SVRC"].mmi > x["KO.LICE"].mmi);
  });
  test("çizim için dalga kayıtları", () => {
    const { id, data } = s.waves, w = data[0];
    assert.equal(id, last.id); assert.equal(w.key, "KO.MLTY"); assert.ok(data.length >= 8 && w.p < w.s && w.x[0].length > 300); assert.ok(Math.max(...w.x.flat().map(Math.abs)) <= 999);
  });
  test("istasyonun canlı izi", () => {
    const t = s.eng.trace("KO.MLTY", 60);
    assert.equal(t.x.length, 600); assert.equal(Math.max(...t.x.map(Math.abs)), 999); assert.equal(s.eng.trace("YOK.YOK"), null);
  });
  test("kuyrukta S'si seçilmeyen ama çok tanıklı artçı silinmez", () => {
    const ev = copy(s.eng.events[0]);
    for (const [k, r] of ev.sta) ev.sta.set(k, { ...r, stage: "S", final: true, ml: null });
    ev.members = ev.members.filter(p => !p.ph);
    ev.q = 5.3; assert.ok(s.eng.felt(ev));
    ev.q = 2; assert.ok(!s.eng.felt(ev));
    ev.sol.t0 += 240; assert.ok(s.eng.felt(ev));
    ev.sol.t0 += 900; assert.ok(!s.eng.felt(ev));
  });
  test("yalnız uzak istasyonlar ilk hareket mekanizması vermez", () => {
    const ev = copy(s.eng.events[0]);
    ev.fm = null; ev.rows = ""; s.eng.firstMotion(ev); assert.ok(ev.fm);
    ev.fm = null; ev.rows = ""; ev.sol.dist = ev.sol.dist.map(d => Math.max(d, 160)); s.eng.firstMotion(ev); assert.equal(ev.fm, null);
  });
  const unmeasured = (feed = FEED) => {
    const eng = motor(HERE, { clock: () => T0 + 200 }), ev = { ...copy(s.eng.events[0]), sta: new Map(), ml: null, mt: null, mtAt: 0, mtN: 0 };
    for (const r of feed) eng.add(r.bytes);
    return [eng, ev];
  };
  const finish = (eng, ev) => { eng.events.push(ev); eng.moment(ev); while (eng.task) eng.slice(); };
  test("S hiçbir yerde seçilmiyorsa büyüklük en sıkı sınırlardan gelir", () => {
    const [eng, ev] = unmeasured(), z = ev.sol, quiet = motor(HERE, { clock: () => T0 + 200 });
    for (const [id, [key, kind, i]] of eng.waves.where) {                       // P'den hemen önceye iki kat güçlü S dalgaları koy
      const c = eng.waves.ring(key, kind, i), [net, sta] = key.split("."), [, loc, cha] = id.split("|");
      if (!c) continue;
      const d = dist(z.lat, z.lon, HERE[key].lat, HERE[key].lon), [tp, ts] = [P, SG].map(ph => z.t0 + lookup(eng.tab, d, z.depth, ph)), from = c.have[0][0] / c.sps, x = Array.from(c.get(from, c.end), v => v || 0);
      Array.from(c.get(ts, ts + 16)).forEach((v, k) => { const at = Math.round((tp - 18 - from) * c.sps) + k; if (at >= 0) x[at] = Math.round(2 * (v || 0)); });
      quiet.add(record(net, sta, loc, cha, from, c.sps, x));
    }
    quiet.measure(ev);
    assert.ok([...ev.sta.values()].filter(r => r.stage === "S").every(r => r.ml === null));
    near(ev.ml[0], 4.5, 0.4); assert.ok(!ev.early);
  });
  test("küçük deprem daha ilk ölçümde deniz gürültüsünden arınmış süzgeçle ölçülür", () => {        // 23.12.2026 Pérama M0,9: ilk saniyesinde M2,6 yayımlandı
    const [eng, ev] = unmeasured(), small = motor(HERE, { clock: () => T0 + 200 });
    for (const [id, [key, kind, i]] of eng.waves.where) {                       // binde birine küçültülmüş deprem, üstünde 4 saniyelik dalgalar
      const c = eng.waves.ring(key, kind, i), [net, sta] = key.split("."), [, loc, cha] = id.split("|");
      if (!c) continue;
      const from = c.have[0][0] / c.sps, sea = 1e-5 * HERE[key][kind].sens[i];
      small.add(record(net, sta, loc, cha, from, c.sps, Array.from(c.get(from, c.end), (v, k) => Math.round((v || 0) / 1000 + sea * Math.sin(k / c.sps * Math.PI / 2)))));
    }
    small.measure(ev); const [first] = ev.ml;
    small.measure(ev); near(first, ev.ml[0], 0.05, "yinelenince değişti"); near(first, 1.5, 0.5);
  });
  test("kazancı yanlış yayımlanmış istasyonun yalnız zamanı kullanılır, düşeyi ölü istasyon moment tensörüne girmez", () => {
    const [bad, deaf] = s.eng.events[0].mt.fits.map(f => f.key);
    HERE[bad].timing = 1;
    const [eng, ev] = unmeasured();
    eng.blind.add(deaf); eng.measure(ev); finish(eng, ev);
    delete HERE[bad].timing;
    assert.ok(!ev.sta.has(bad) && ev.sta.has(deaf) && ev.sta.size > 5); assert.ok(ev.mt && !ev.mt.fits.some(f => [bad, deaf].includes(f.key)));
  });
  test("önceki depremden kalan yataylar moment tensörünü bozmaz", () => {
    const [eng, ev] = unmeasured(FEED.filter(r => vertical(r) || r.end < T0 - 5));
    eng.measure(ev); finish(eng, ev);
    assert.ok(ev.mtN >= 3);
  });
});

test("düşey arşiv verisi dakikalar sonra gelince de deprem bulunur", () => {
  const order = Object.keys(HERE).sort(), e = new Sim(HERE).play(FEED.filter(vertical).map(r => [T0 + 380 + 3 * order.indexOf(r.key), r]), T0 + 430).at(-1);
  assert.ok(km(e, LAT, LON) < 8, `${km(e, LAT, LON)} km`); near(e.mag, 4.5, 0.5);
});
