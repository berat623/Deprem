/* Sitenin hafif liste paketi ve canlı bağlantının tekrarsız selamı. */
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { canonical } from "../../bulut/src/kapi.js";
import { greeting, packHello, packList } from "../../bulut/src/paket.js";
import { place, unpackList } from "../../deprem/web/app.js";
import { open, settle } from "./sayfa.mjs";

const quakes = [
  { id: "20270101163614", t0: 1798821374.31, lat: 35.3572, lon: 26.6556, depth: 1.7, dur: 8.7, mag: 1.4, magtype: "ML", nsta: 5, updated: 1798821891, place: "Fry (Yunanistan)", near: "Fry", intensity: { max: 3.2, roman: "III" } },
  { id: "20270101163329", t0: 1798821210.08, lat: -5.4, lon: 26.65, depth: 0, mag: 4, magtype: "Mw", updated: 1798821872.9, place: "Pütürge (Malatya)", near: "Söğütlü", fault: "Ters", pdf: 1 },
  { id: "20270101163329a", t0: 1798821210.07, lat: 35, lon: 26, depth: 12.3, mag: -0.1, magtype: "MLp", updated: 1798821872.9, place: "Soma (Manisa)", twin: "20270101163329" },
];
test("liste paketi açılınca sitenin gösterdiği her şey aynı kalır, boyutu en çok yarısıdır", () => {
  const back = unpackList(JSON.parse(JSON.stringify(packList(quakes))));
  for (const [i, e] of quakes.entries()) {
    for (const k of ["id", "t0", "lat", "lon", "depth", "mag", "magtype", "updated", "place", "fault", "pdf"]) assert.equal(back[i][k] || undefined, e[k] || undefined, `${e.id} ${k}`);
    assert.equal(place(back[i]), place(e));
  }
  assert.deepEqual(unpackList(packList([])), []);
  const many = Array.from({ length: 100 }, (_, i) => ({ ...quakes[0], id: undefined, t0: 1798821374.31 - 700 * i })), size = x => JSON.stringify(x).length;
  assert.ok(size(packList(many)) < 0.5 * size(many), `${size(packList(many))} / ${size(many)}`);
});
test("selam: sayfa listeyi zaten aldıysa ve o günden beri değişmediyse yalnız saat gider", () => {
  const full = () => "TAM", slim = () => "HAFİF";
  assert.equal(greeting(null, 100, 200, full, slim), "TAM");                    // eski uygulamalar zaman bildirmez
  assert.equal(greeting(150, 100, 200, full, slim), JSON.stringify({ type: "status", now: 200 }));
  for (const t of [0, 99, 100]) assert.equal(greeting(t, 100, 200, full, slim), "HAFİF");
  const m = packHello({ type: "hello", now: 1, events: quakes, total: 3, status: { online: 1 }, tiles: "x" });
  assert.deepEqual([m.type, m.now, m.total, m.tiles, "events" in m, unpackList(m.e).length], ["hello", 1, 3, "x", false, 3]);
});
test("kapı hafif biçimleri tanır, fazlasını atar", () => {
  const url = p => canonical(`https://m.dev/${p}`).url.slice(14);
  assert.equal(url("api/hello?slim=1&x=2"), "api/hello?slim=1"); assert.equal(url("api/hello?slim=2"), "api/hello");
  assert.equal(url("api/events?before=5.123&slim=1"), "api/events?before=5.12&slim=1");
  assert.equal(url("ws?t=12.5&y"), "ws?t=12.5"); assert.equal(url("ws?t=abc"), "ws"); assert.equal(url("ws"), "ws");
});
test("sayfa önce listeyi alır, bağlantıya onun saatini bildirir; kopup bağlanınca son iletinin saatini", async () => {
  const now = 1798821400, sockets = [], asked = [];
  mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: now * 1000 });
  open({ depo: "x/y", motor: "https://a.dev/" }, { WebSocket: class { constructor(url) { this.url = url; sockets.push(this); } close() {} }, fetch: async url => { asked.push(String(url)); return { ok: true, json: async () => JSON.parse(JSON.stringify(packHello({ type: "hello", now: now - 7.5, events: quakes, total: 3, tiles: "" }))) }; } });
  const { S } = await import("../../deprem/web/app.js?liste"); await settle();
  assert.deepEqual(asked, ["https://a.dev/api/hello?slim=1"]); assert.equal(S.events.size, 3);
  assert.equal(sockets[0].url, `wss://a.dev/ws?t=${now - 7.5}`);
  sockets[0].onopen(); sockets[0].onmessage({ data: JSON.stringify({ type: "status", now: now + 3 }) }); assert.equal(S.events.size, 3);
  sockets[0].onclose(); mock.timers.tick(3000); await settle();
  assert.equal(sockets[1].url, `wss://a.dev/ws?t=${now + 3}`); mock.timers.reset();
});
