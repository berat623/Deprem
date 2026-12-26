/* Motorun tarayıcıda çalışan hâli (Web Worker): sayfa açık kaldıkça canlı istasyonları dinler, depremi bu cihazda çözer; iletileri sunucudakilerle aynıdır.
   Tarayıcı ham TCP ve şifresiz bağlantı açamadığından yalnız EarthScope'un canlı istasyonlarını kullanır (GEOFON ile KOERI ve Atina arşivleri yoktur). */
import { Picker } from "./picker.js";
import { Places } from "./places.js";
import { Service } from "./service.js";
import { Memory } from "./store.js";
import { SERVERS, socket } from "./seedlink.js";
import { buildTable } from "./ttimes.js";

const file = async name => { const r = await fetch(new URL(`../data/${name}`, import.meta.url)); if (!r.ok) throw new Error(`${name} alınamadı (${r.status})`); return r; };
const unzip = async name => new Response((await file(name)).body.pipeThrough(new DecompressionStream("gzip"))).json();

/* Cihazın saati yanlış olabilir: sitenin sunucusundaki saatle düzeltilir */
async function skew() {
  const r = await fetch(new URL("../data/stations.json.gz", import.meta.url), { method: "HEAD", cache: "no-store" }).catch(() => null), d = Date.parse(r?.headers.get("date")) / 1000 + 0.5 - Date.now() / 1000;
  return Math.abs(d) > 3 ? d : 0;
}

try {
  const [all, places, calibration, off, ...models] = await Promise.all([...["stations", "places", "calibration"].map(f => unzip(`${f}.json.gz`)), skew(), ...["instance.onnx", "geofon.onnx", "stead.onnx", "polar.bin"].map(async f => [f.split(".")[0], new Uint8Array(await (await file(f)).arrayBuffer())])]);
  const inv = Object.fromEntries(Object.entries(all).filter(([, s]) => s.live === "earthscope"));
  const service = new Service({ inv, calibration, places: new Places(places), picker: new Picker(Object.fromEntries(models)), table: buildTable(), store: new Memory(), open: socket, servers: SERVERS.filter(s => s.name === "earthscope"), clock: () => Date.now() / 1000 + off, send: m => postMessage(m) });
  onmessage = ({ data }) => { const r = service.route(data.path); postMessage({ reply: data.id, body: r?.status === 200 ? r.body : null }); };
  service.start();
  postMessage(service.hello());
} catch (e) { postMessage({ type: "fail", error: e.message }); }
