/* Bulut motoru tanımlı değilken site, ev motorunun depoya yazdığı çözümleri gösterir (backup.js). Sayfa burada sahte öğelerle çalışır */
import assert from "node:assert/strict";
import { mock, test } from "node:test";

class El {
  kids = []; attrs = {}; className = ""; textContent = "";
  get rows() { return this.kids; }
  append(...kids) { this.kids.push(...kids); }
  replaceChildren(...kids) { this.kids = kids; }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener() {} contains() { return false; } remove() {} after() {} querySelector() { return null; } querySelectorAll() { return []; }
}

test("depodaki bildirim eskiyse motor kapalı görünür, eski deprem yeni sayılmaz; yeni bildirim gelince düzelir", async () => {
  const start = 1798070400, nodes = {}, node = q => nodes[q] ??= new El();
  mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: start * 1000 });
  const quake = { id: "a", t0: start - 26 * 3600 - 300, delay: 200, lat: 38.2, lon: 24.3, depth: 9, mag: 1.3, magtype: "ML", grade: "C", nsta: 5, place: "Néa Stíra (Yunanistan)", updated: 1 };
  let file = { now: start - 26 * 3600, tiles: "", bell: "https://zil.invalid/k", events: [quake], status: { online: 60, delayed: 300, live_age: 1 } };
  const page = { documentElement: { dataset: { depo: "a/b", motor: "" } }, querySelector: node, createElement: () => new El(), addEventListener() {} };
  for (const [k, value] of Object.entries({ document: page, localStorage: {}, history: {}, location: { hash: "" }, scrollY: 0, scrollTo() {}, addEventListener() {}, CSS: { escape: s => s },
    EventSource: class {}, fetch: async () => ({ ok: true, json: async () => file }) })) Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(setImmediate); };

  const { ON } = await import("../../deprem/web/app.js");
  await settle();
  assert.equal(node("#live").textContent, "Motor şu an kapalı · son bildirim 26 saat önce");
  assert.equal(node("#list tbody").kids[0].attrs.class, "m0");

  file = { ...file, now: start + 1 };
  mock.timers.tick(60000);
  await settle();
  assert.equal(node("#live").textContent, "Motor çalışıyor · son bildirim 1 dk önce");

  ON.status({ now: start + 60, online: 62, delayed: 300, live_age: -.7 });       // paketin sonu sunucu saatinden az ileride olabilir
  assert.match(node("#live").textContent, /son veri 0 sn önce$/);
});
