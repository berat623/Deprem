/* `wrangler dev` içindeki motorun belleğini hata ayıklama kapısından ölçer (çöp toplandıktan sonra). Ücretsiz planda bütün nesneye 128 MB düşer.
   node bulut/bellek.mjs <kapı> <dakika> [üst sınır MB] */
const [port, minutes, most = 110] = process.argv.slice(2).map(Number), rest = s => new Promise(r => setTimeout(r, 1000 * s));
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json(), ws = new WebSocket(targets[0].webSocketDebuggerUrl, { headers: { Origin: "http://localhost" } }), waiting = new Map();
await new Promise((yes, no) => { ws.onopen = yes; ws.onerror = () => no(new Error("hata ayıklama kapısı açılmadı")); });
ws.onmessage = m => { const d = JSON.parse(m.data); waiting.get(d.id)?.(d.result); waiting.delete(d.id); };
let id = 0, top = 0;
const call = method => new Promise(yes => { waiting.set(++id, yes); ws.send(JSON.stringify({ id, method })); });
for (let k = 0; k <= minutes; k++) {
  const lazy = await call("Runtime.getHeapUsage");
  await call("HeapProfiler.collectGarbage");
  const u = await call("Runtime.getHeapUsage"), sum = v => (v.usedSize + (v.backingStorageSize ?? 0)) / 1e6;
  top = Math.max(top, sum(u));
  console.log(`${String(k).padStart(3)}. dk  yığın ${(u.usedSize / 1e6).toFixed(1)} + tampon ${((u.backingStorageSize ?? NaN) / 1e6).toFixed(1)} = ${sum(u).toFixed(1)} MB  (toplanmadan önce ${sum(lazy).toFixed(1)})`);
  if (k < minutes) await rest(60);
}
console.log(`en çok ${top.toFixed(1)} MB`);
process.exit(top <= most ? 0 : 1);
