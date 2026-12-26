/* Motorun tarayıcıda çalışan hâli (Web Worker): sayfa açık kaldıkça canlı istasyonları dinler, depremi bu cihazda çözer; iletileri sunucudakilerle aynıdır.
   Tarayıcı ham TCP ve şifresiz bağlantı açamadığından yalnız EarthScope'un canlı istasyonlarını kullanır (GEOFON ile KOERI ve Atina arşivleri yoktur). */
import { Picker } from "./picker.js";
import { Places } from "./places.js";
import { Service } from "./service.js";
import { Memory } from "./store.js";
import { SERVERS } from "./seedlink.js";
import { buildTable } from "./ttimes.js";

const file = async name => { const r = await fetch(new URL(`../data/${name}`, import.meta.url)); if (!r.ok) throw new Error(`${name} alınamadı (${r.status})`); return r; };
const unzip = async name => new Response((await file(name)).body.pipeThrough(new DecompressionStream("gzip"))).json();

/* SeedLink'in WebSocket'li hâli */
const open = () => new Promise((yes, no) => {
  const ws = new WebSocket("wss://rtserve.earthscope.org/seedlink", "SeedLink3.1"), queue = [], text = new TextEncoder();
  let wake = () => {}, over = false;
  ws.binaryType = "arraybuffer";
  ws.onopen = () => yes({
    async read() { while (!queue.length) { if (over) return null; await new Promise(r => { wake = r; }); } return queue.shift(); },
    write: t => ws.send(text.encode(t)), close: () => ws.close(),
  });
  ws.onmessage = m => { queue.push(typeof m.data === "string" ? text.encode(m.data) : new Uint8Array(m.data)); wake(); };
  ws.onclose = () => { over = true; wake(); no(new Error("bağlanılamadı")); };
});

/* Cihazın saati yanlış olabilir: sitenin sunucusundaki saatle düzeltilir */
async function skew() {
  const r = await fetch(new URL("../data/stations.json.gz", import.meta.url), { method: "HEAD", cache: "no-store" }).catch(() => null), d = Date.parse(r?.headers.get("date")) / 1000 + 0.5 - Date.now() / 1000;
  return Math.abs(d) > 3 ? d : 0;
}

try {
  const [all, places, calibration, off, ...models] = await Promise.all([...["stations", "places", "calibration"].map(f => unzip(`${f}.json.gz`)), skew(), ...["instance", "geofon", "stead"].map(async k => [k, new Uint8Array(await (await file(`${k}.onnx`)).arrayBuffer())])]);
  const inv = Object.fromEntries(Object.entries(all).filter(([, s]) => s.live === "earthscope"));
  const service = new Service({ inv, calibration, places: new Places(places), picker: new Picker(Object.fromEntries(models)), table: buildTable(), store: new Memory(), open, servers: SERVERS.filter(s => s.name === "earthscope"), clock: () => Date.now() / 1000 + off, send: m => postMessage(m) });
  onmessage = ({ data }) => { const r = service.route(data.path); postMessage({ reply: data.id, body: r?.status === 200 ? r.body : null }); };
  service.start();
  postMessage(service.hello());
} catch (e) { postMessage({ type: "fail", error: e.message }); }
