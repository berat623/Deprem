/* Sahte öğelerle çalışan sayfa: bulut motoru tanımlı değilken depodaki çözümler (backup.js), haritanın ilk çizimi */
import assert from "node:assert/strict";
import { mock, test } from "node:test";

class El {
  kids = []; attrs = {}; style = {}; className = ""; textContent = "";
  get rows() { return this.kids; }
  append(...kids) { this.kids.push(...kids); }
  replaceChildren(...kids) { this.kids = kids; }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener() {} contains() { return false; } remove() { this.shown = false; } after(x) { this.next = x; x.shown = true; } querySelector() { return null; } querySelectorAll() { return []; }
}

test("depodaki bildirim eskiyse motor kapalı görünür; yeni bildirim gelince düzelir", async () => {
  const start = 1798070400, nodes = {}, node = q => nodes[q] ??= new El();
  mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: start * 1000 });
  const quake = { id: "a", t0: start - 26 * 3600 - 300, delay: 200, lat: 38.2, lon: 24.3, depth: 9, mag: 1.3, magtype: "ML", grade: "C", nsta: 5, place: "Néa Stíra (Yunanistan)", updated: 1 };
  let file = { now: start - 26 * 3600, tiles: "", bell: "https://zil.invalid/k", events: [quake], status: { online: 60, delayed: 300, live_age: 1 } };
  const page = { documentElement: { dataset: { depo: "a/b", motor: "" } }, querySelector: node, createElement: () => new El(), createElementNS: () => new El(), addEventListener() {} };
  for (const [k, value] of Object.entries({ document: page, localStorage: {}, history: {}, location: { hash: "" }, scrollY: 0, scrollTo() {}, addEventListener() {}, CSS: { escape: s => s },
    EventSource: class {}, IntersectionObserver: class { observe() {} disconnect() {} }, fetch: async () => ({ ok: true, json: async () => file }) })) Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(setImmediate); };

  await import("../../deprem/web/app.js");
  await settle();
  const box = node(".top").next;
  assert.match(box.kids[0], /^Motor şu an kapalı, son bildirim 26 saat önce\. /);
  assert.equal(node("#list tbody").kids[0].attrs.class, "m0");

  file = { ...file, now: start + 1 };
  mock.timers.tick(60000);
  await settle();
  assert.equal(box.shown, false);
});

test("liste gelmeden ya da bağlantı kopukken istenen eski depremler sonradan yine gelir", async () => {
  const { S, ON, more } = await import("../../deprem/web/app.js"), now = Date.now() / 1000, all = Array.from({ length: 1200 }, (_, i) => ({ id: `e${i}`, t0: now - 300 * i - 60, lat: 38, lon: 39, depth: 5, mag: 2, magtype: "ML", grade: "B", nsta: 9, place: "Yer (İl)", near: "" }));
  let down = true;
  S.events = new Map(); S.ask = async path => down ? null : all.filter(e => e.t0 < +path.split("=")[1]).slice(0, 500);
  assert.equal(await more(), 0);
  ON.hello({ now, events: all.slice(0, 300), total: all.length, tiles: "" });
  assert.equal(await more(), 0); down = false;
  assert.deepEqual([await more(), await more(), await more(), S.events.size], [500, 400, 0, 1200]);
});

test("harita ilk çizimden önce yenilenirse (sekme arkada açılınca) başlangıç görünümünü yitirmez", async () => {
  globalThis.ResizeObserver = class { observe() {} };
  const { OsmMap } = await import("../../deprem/web/map.js"), map = new OsmMap([[38, 26], [39, 27]], () => []);
  Object.assign(map.box, { clientWidth: 600, clientHeight: 400 });
  map.repaint();
  assert.equal(map.z, 8); assert.ok(map.lat > 38 && map.lat < 39);
});
