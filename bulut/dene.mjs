/* Çalışan motoru dışarıdan sınar: canlı veri, arşivler, ziyaretçi bağlantısı, sayfanın istekleri. node bulut/dene.mjs <adres> [en çok saniye] */
import assert from "node:assert/strict";

const base = process.argv[2].replace(/\/$/, ""), limit = Date.now() + 1000 * (+process.argv[3] || 420), rest = s => new Promise(r => setTimeout(r, 1000 * s));
const ask = async path => { const r = await fetch(`${base}/${path}`); return { status: r.status, cors: r.headers.get("access-control-allow-origin"), body: r.headers.get("content-type")?.includes("json") ? await r.json() : await r.text() }; };

for (let last = "";;) {
  const h = await ask("healthz").catch(e => ({ status: 0, body: { error: e.message } })), b = h.body, line = `durum ${h.status} · canlı ${b.online ?? 0} · gecikmeli dahil ${b.delayed ?? 0} · arşivler ${JSON.stringify(b.archives ?? {})}${b.error ? ` · ${b.error}` : ""}`;
  if (line !== last) console.log(new Date().toISOString().slice(11, 19), last = line);
  if (h.status === 200 && b.online >= 40 && b.delayed >= 150 && Object.values(b.archives).every(a => a !== null)) break;
  assert.ok(Date.now() < limit, "motor bu sürede veriye kavuşamadı");
  await rest(10);
}
const got = {}, ws = new WebSocket(`${base.replace("http", "ws")}/ws`);
await new Promise((yes, no) => { ws.onmessage = m => { const d = JSON.parse(m.data); got[d.type] ??= d; if (got.hello && got.status) yes(); }; ws.onerror = () => no(new Error("WebSocket açılamadı")); setTimeout(no, 30000, new Error("ileti gelmedi")); });
const { ages, clients } = (await ask("healthz")).body, live = Object.keys(ages).filter(k => ages[k] < 60), list = await ask("api/events");
assert.ok(got.hello.events.length <= 500 && got.hello.tiles && clients >= 1);
let trace;
for (let k = 0; k < 25 && !(trace?.body.x?.length > 100); k++) { if (k) await rest(2); trace = await ask(`api/trace/${live[k % live.length]}`); }                  // istasyonun kaydında açılıştan kalan boşluk olabilir: sıradakine bakılır
assert.ok(trace.status === 200 && trace.cors === "https://berat623.github.io" && trace.body.x.length > 100, "istasyon izi");
let same = false;
for (let k = 0; k < 3 && !same; k++) { const one = await ask("api/hello"); await rest(2); const two = await ask("api/hello"); same = Array.isArray(one.body.events) && one.body.now === two.body.now; }                  // ilkinin süresi tam arada dolabilir
assert.ok(same, "aynı yanıt önbellekten gelmeli");
assert.equal(list.status, 200); assert.equal((await ask("api/events/yok")).status, 404); assert.equal((await ask("baska")).status, 404);
for (const e of list.body.slice(0, 3)) { const full = await ask(`api/events/${e.id}`); assert.equal(full.body.id, e.id); const w = await ask(`api/events/${e.id}/waves`); await rest(1); assert.equal(w.body.length, (await ask(`api/events/${e.id}/waves`)).body.length); console.log(`deprem ${e.id} M${e.mag} ${e.place} · dalga çizimi ${w.status === 200 ? w.body.length + " istasyon" : "yok"}`); }
const printed = list.body.find(e => e.pdf);
if (printed) {
  const r = await fetch(`${base}/api/events/${printed.id}/rapor.pdf`), text = Buffer.from(await r.arrayBuffer()).toString("latin1");
  assert.ok(r.status === 200 && r.headers.get("content-type") === "application/pdf" && text.startsWith("%PDF-1.7") && text.endsWith("%%EOF\n"), "analiz raporu");
  console.log(`analiz raporu ${printed.id} · ${Math.round(text.length / 1024)} KB, ${text.match(/\/Count (\d+)/)[1]} sayfa`);
}
ws.close();
console.log(`TAMAM: ${got.status.online} canlı istasyon, ${got.status.delayed} istasyondan güncel veri, ${list.body.length} deprem kayıtlı`);
process.exit(0);
