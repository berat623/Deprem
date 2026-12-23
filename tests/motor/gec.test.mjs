/* JavaScript motoru: geç, eksik ya da hatalı gelen veriyle Elazığ M4,7 depremi. Karşılıkları ve açıklamaları: tests/test_engine.py. Çalıştırma: node --test tests/motor */
import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { Sim, live, load, motor, subset, vertical } from "./ortak.mjs";

const T0 = 1797417938.7, LAT = 38.2825, LON = 38.797, FEED = load("elazig"), HERE = subset(FEED);
const copy = ev => ({ ...ev, sta: new Map(ev.sta), sol: { ...ev.sol }, members: [...ev.members] });

describe("yataylar dakikalar sonra gelir", () => {
  let first, last;
  before(() => {
    const s = new Sim(HERE), order = Object.keys(HERE).sort();
    s.play(FEED.map(r => vertical(r) ? live(r) : [Math.max(live(r)[0], T0 + 130 + 2 * order.indexOf(r.key)), r]), T0 + 300);
    [first, last] = [s.log[0][2], s.log.at(-1)[2]];
  });
  test("istasyon kaydı tamamlanır", () => {
    const sel = e => e.stations.filter(x => x.d < 150 && x.ml != null);
    assert.ok(!sel(first).some(x => "pga" in x)); assert.ok(sel(last).length >= 5 && sel(last).every(x => "pga" in x));
  });
  test("moment tensörüne girer", () => assert.ok(last.mech[0].fits.filter(f => f.data[2].some(v => v)).length >= 5));
  test("S dalgası aranır", () => assert.ok(last.stations.filter(x => "s" in x).length >= 6));
});

test("desteklenmeyen deprem geri çekilir", () => {
  const s = new Sim(HERE);
  s.play(FEED.filter(r => r.t0 < T0 + 40).map(r => live(r)), T0 + 46);
  assert.ok(s.eng.events.length);
  s.eng.assoc.quality = () => 0;
  for (let k = 0; k < 90; k++) { s.t++; s.run(); }
  assert.equal(s.log.at(-1)[1], "cancel"); assert.equal(s.eng.events.length, 0);
});

test("bir depremdeki hata ötekileri bekletmez", () => {
  const s = new Sim(HERE, { warn: () => {} });
  s.play(FEED.filter(r => r.t0 < T0 + 40).map(r => live(r)), T0 + 46);
  const bad = s.eng.events[0], good = { ...copy(bad), id: "saglam", shown: null, checked: 0 }, measure = s.eng.measure.bind(s.eng);
  s.eng.events.push(good);
  s.eng.measure = ev => { if (ev === bad) throw new Error("bozuk"); return measure(ev); };
  s.t += 5; s.run();
  assert.equal(s.log.at(-1)[2].id, "saglam");
});
