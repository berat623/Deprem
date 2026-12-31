/* Saniyeler arayla olan iki deprem tek deprem gibi gösterilmez. Kayıt: Elazığ M4,7 + aynı kaydın gecikmiş, ölçeklenmiş kopyası */
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeEvent } from "../../deprem/web/motor/engine.js";
import { SURE, echo } from "../../deprem/web/motor/twin.js";
import { Sim, km, live, load, motor, near, record, subset } from "./ortak.mjs";

const T0 = 1797417938.7, FEED = load("elazig"), HERE = subset(FEED);
const RAW = (() => { const eng = motor(HERE, { clock: () => T0 + 300 }); eng.waves.seconds = () => 3600; for (const r of FEED) eng.add(r.bytes); return [...eng.waves.where].map(([id, [key, kind, i]]) => ({ id, key, c: eng.waves.ring(key, kind, i) })).filter(r => r.c).map(({ id, key, c }) => ({ id, key, sps: c.sps, from: c.have[0][0] / c.sps, x: Array.from(c.get(c.have[0][0] / c.sps, c.end), v => v || 0) })); })();

/* Kayda, dt saniye sonra aynı yerde olmuş, genliği f katı ikinci bir deprem ekler */
function twin(dt, f) {
  return RAW.flatMap(({ id, key, sps, from, x }) => {
    const [net, sta] = key.split("."), [, loc, cha] = id.split("|"), k = Math.round(dt * sps), mean = x.slice(0, 500).reduce((s, v) => s + v, 0) / 500, y = x.map((v, j) => Math.round(v + f * ((x[j - k] ?? mean) - mean))), out = [];
    for (let j = 0; j < y.length; j += 500) { const part = y.slice(j, j + 500), t0 = from + j / sps; out.push({ key, cha, t0, end: t0 + part.length / sps, bytes: record(net, sta, loc, cha, t0, sps, part) }); }
    return out;
  });
}
const play = (feed, more) => { const s = new Sim(HERE, more); s.play(feed.map(r => live(r)), T0 + 110); const left = new Map(); for (const [, kind, e] of s.log) if (kind === "cancel") left.delete(e.id); else if (kind !== "waves") left.set(e.id, e); return { s, list: [...left.values()].sort((a, b) => a.t0 - b.t0) }; };

test("tek deprem ikiye ayrılmaz", () => {
  const { s, list } = play(FEED);
  assert.equal(list.length, 1); assert.ok(!list[0].twin);
  const e = echo(s.waves.data); assert.ok(e.top < SURE, `${e.top}`);
});
test("aynı yerde iki saniye arayla iki deprem ayrı ayrı listelenir", () => {
  const { s, list: [a, b, ...rest] } = play(twin(2, 0.5));
  assert.equal(rest.length, 0); assert.ok(b, "ikinci deprem yok"); assert.notEqual(a.id, b.id);
  near(b.t0 - a.t0, 2, 0.15, "ara"); assert.ok(km(b, a.lat, a.lon) < 1); near(a.mag - b.mag, 0.3, 0.15, "büyüklük farkı");
  assert.equal(b.twin, a.id); assert.equal(a.twin, b.id); assert.deepEqual([b.mech, b.stations], [[], []]);
  /* ilki geri çekilirse ikincisi de çekilir; kapanınca ikisi de kesinleşir */
  const ev = s.eng.events[0], from = s.log.length; s.eng.withdraw(ev);
  assert.deepEqual(s.log.slice(from).map(l => [l[1], l[2].id]).sort(), [["cancel", a.id], ["cancel", b.id]].sort());
});
test("ikincisi daha büyükse büyüklükler yer değiştirir", () => {
  const { list: [a, b] } = play(twin(2.5, 2.5));
  near(b.t0 - a.t0, 2.5, 0.15); near(b.mag - a.mag, 0.4, 0.2, "büyüklük farkı"); assert.ok(a.intensity.max < b.intensity.max);
});
test("saniyelerce sonraki yankı ikiz sayılmaz, seçicinin ayrı çözdüğü deprem ikinci kez ikiz olarak yazılmaz", () => {
  const { list } = play(twin(5, 0.6));
  assert.ok(list.every(e => !e.twin), JSON.stringify(list.map(e => [e.id, e.twin])));
  const eng = motor(HERE, { clock: () => T0 }), sol = { lat: 38.2, lon: 38.8, t0: T0 }, make = (t, more) => Object.assign(makeEvent({ ...sol, t0: T0 + t }, [], 5, T0), more), ev = make(0, { id: "a" }), s = play(twin(2, 0.5)).s;
  eng.events.push(ev); eng.pair(ev, s.waves.data); assert.ok(ev.mate);
  eng.events.push(make(2.2, { id: "b" })); eng.pair(ev, s.waves.data); assert.equal(ev.mate, null); assert.equal(ev.twin, null);
});
test("ilkinin dalgaları sürerken aynı yerde olan ikinci deprem ayrı bulunur", () => {
  const { list } = play(twin(17, 1));
  assert.equal(list.length, 2, JSON.stringify(list.map(e => [e.id, e.nsta]))); near(list[1].t0 - list[0].t0, 17, 1); assert.ok(km(list[1], list[0].lat, list[0].lon) < 12); assert.ok(list[1].nsta >= 4);
});
test("yeniden başlayan motor, sürdürdüğü depremi çekerse ikizini de çeker", () => {
  const sent = [], eng = motor(HERE, { clock: () => T0, notify: (k, d) => sent.push([k, d.id]) }), ev = Object.assign(makeEvent({ lat: 38.2, lon: 38.8, t0: T0 }, [], 5, T0), { id: "a", mate: "b", shown: " " });
  eng.events.push(ev); eng.withdraw(ev); assert.deepEqual(sent, [["cancel", "a"], ["cancel", "b"]]);
});
