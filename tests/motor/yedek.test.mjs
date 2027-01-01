/* Sahte öğelerle çalışan sayfa: 72 saatlik pencere ve haritanın ilk çizimi */
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { open } from "./sayfa.mjs";

test("liste gelmeden ya da bağlantı kopukken istenen eski depremler sonradan yalnız 72 saat içine dek gelir; yenisi gelince alttan eskisi düşer", async () => {
  mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 1798070400 * 1000 });
  open({ motor: "https://a.dev/" }, { WebSocket: class { close() {} }, fetch: async () => ({ ok: false }) });
  const { S, ON, WINDOW, more } = await import("../../deprem/web/app.js"), now = Date.now() / 1000;
  const all = Array.from({ length: 1200 }, (_, i) => ({ id: `e${i}`, t0: now - 300 * i - 60, lat: 38, lon: 39, depth: 5, mag: 2, magtype: "ML", grade: "B", nsta: 9, updated: now, place: "Yer (İl)", near: "" }));
  const in72h = all.filter(e => e.t0 >= now - WINDOW);
  let down = true;
  S.events = new Map(); S.ask = async path => down ? null : all.filter(e => e.t0 < parseFloat(path.split("=")[1])).slice(0, 500);
  assert.equal(await more(), 0);
  ON.hello({ now, events: in72h.slice(0, 100), total: in72h.length, tiles: "" });
  assert.equal(S.events.size, 100);
  assert.equal(await more(), 0);
  /* Yeni deprem gelince en eski satır alttan düşer, sayfa boyutu 100'de kalır */
  const tbody = document.querySelector("#list tbody");
  tbody.insertBefore = (tr, ref) => { const idx = ref ? tbody.kids.indexOf(ref) : -1; if (idx < 0) tbody.kids.push(tr); else tbody.kids.splice(idx, 0, tr); };
  ON.event({ event: { id: "yeni", t0: now - 5, lat: 38, lon: 39, depth: 5, mag: 3.1, magtype: "ML", grade: "A", nsta: 15, updated: now, place: "Yeni (İl)", near: "" } });
  assert.equal(S.events.size, 100); assert.ok(S.events.has("yeni")); assert.ok(!S.events.has("e99"));
  /* Aşağı inildikçe yalnız son 72 saat içindekiler yüklenir, 72 saatten eskisi gelmez */
  down = false;
  let added = 0, step;
  while ((step = await more()) > 0) added += step;
  assert.equal(S.events.size, in72h.length + 1);
  assert.ok([...S.events.values()].every(e => e.t0 >= now - WINDOW));
  assert.equal(await more(), 0);
});

test("harita ilk çizimden önce yenilenirse (sekme arkada açılınca) başlangıç görünümünü yitirmez", async () => {
  globalThis.ResizeObserver = class { observe() {} };
  const { OsmMap } = await import("../../deprem/web/map.js"), map = new OsmMap([[38, 26], [39, 27]], () => []);
  Object.assign(map.box, { clientWidth: 600, clientHeight: 400 });
  map.repaint();
  assert.equal(map.z, 8); assert.ok(map.lat > 38 && map.lat < 39);
});
