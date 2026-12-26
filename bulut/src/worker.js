/* Cloudflare'de 7/24 çalışan motor: tek bir Durable Object canlı akışlara bağlı kalır, depremleri çözer, kaydeder ve siteye sunar.
   Kurulum ve ücretsiz plan sınırları: README.md */
import { connect } from "cloudflare:sockets";
import { DurableObject } from "cloudflare:workers";
import calibration from "../../deprem/data/calibration.json.gz";
import geofon from "../../deprem/data/geofon.onnx";
import instance from "../../deprem/data/instance.onnx";
import places from "../../deprem/data/places.json.gz";
import rapor from "../../deprem/data/rapor.bin";
import stations from "../../deprem/data/stations.json.gz";
import stead from "../../deprem/data/stead.onnx";
import { Picker } from "../../deprem/web/motor/picker.js";
import { Places } from "../../deprem/web/motor/places.js";
import { Service } from "../../deprem/web/motor/service.js";
import { buildTable } from "../../deprem/web/motor/ttimes.js";
import { Store, inflate } from "./kayit.js";
import { FORMAT, filename, report, unzip } from "./rapor.js";

const BEAT = 10000;                                                             // ms; nesne hiç boşta kalmasın diye uyanma aralığı
const SITE = "https://berat623.github.io/Deprem/", PAST = "https://raw.githubusercontent.com/berat623/Deprem/veri/";
const HEADERS = { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff" };
const AGENT = { "User-Agent": "seismic-monitor/1.0" };

async function open({ host, port }) {
  const s = connect({ hostname: host, port }), reader = s.readable.getReader(), writer = s.writable.getWriter(), text = new TextEncoder();
  await s.opened;
  return { read: async () => (await reader.read()).value ?? null, write: t => void writer.write(text.encode(t)).catch(() => {}), close: () => void s.close().catch(() => {}) };
}

/* Arşiv yanıtının parçaları. Yavaş ama süren yanıt kesilmez, sunucu susarsa bağlantı bırakılır */
async function* get(url, body) {
  const cut = new AbortController(), arm = () => setTimeout(() => cut.abort(new Error("sunucu sustu")), 30000);
  let timer = arm();
  try {
    const r = await fetch(url, { method: "POST", body, headers: AGENT, signal: cut.signal });
    if (r.status === 200) for await (const part of r.body) { clearTimeout(timer); yield part; timer = arm(); }
    else {
      await r.body?.cancel();
      if (r.status !== 204 && r.status !== 404) throw new Error(`HTTP ${r.status}`);                                   // 204: bu istasyonların o aralıkta verisi yok
    }
  } finally { clearTimeout(timer); }
}

export class Motor extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.past = [];
    ctx.blockConcurrencyWhile(async () => {
      await this.wake();
      const json = async f => JSON.parse(await inflate(f)), [inv, towns, known] = await Promise.all([stations, places, calibration].map(json));
      this.store = new Store(ctx.storage.sql, { sync: () => ctx.storage.sync() });
      const town = new Places(towns);
      /* Haritaların verisi yalnız rapor hazırlanırken bellekte durur */
      const print = async (e, { waves, ...more }) => ({ name: filename(e), data: await report(e, { ...more, places: town, data: await unzip(rapor), waves: waves && await json(waves) }) });
      this.service = new Service({ inv, places: town, calibration: known, print, format: FORMAT, picker: new Picker(Object.fromEntries(Object.entries({ instance, geofon, stead }).map(([k, f]) => [k, new Uint8Array(f)]))), table: buildTable(),
        store: this.store, open, get, send: m => this.tell(m), clients: () => ctx.getWebSockets().length, info: m => console.log(m) });
      this.service.start();
      this.history();
    });
  }
  /* Günlük yazma sınırı dolduysa uyanma kurulamaz: motor durmasın, dakikada bir gelen nabızda (scheduled) yeniden denensin */
  async wake() { this.awake = Date.now(); try { await this.ctx.storage.setAlarm(this.awake + BEAT); } catch (e) { console.warn(`uyanma kurulamadı: ${e.message}`); } }
  tell(message) {
    const text = JSON.stringify(message);
    for (const ws of this.ctx.getWebSockets()) try { ws.send(text); } catch { /* sayfa kapanıyor */ }
  }

  /* Bu motordan önce sitede yayımlanmış depremler de listede kalsın: her vuruşta birkaçı alınır (istek başına 50 bağlantı sınırı) */
  async history() {
    try { this.past = (await (await fetch(PAST + "ozet.json", { headers: AGENT })).json()).events.filter(e => !this.store.known(e.t0, e.lat, e.lon)); } catch (e) { console.warn(`geçmiş alınamadı: ${e.message}`); }
  }
  async adopt(e) {
    const file = async kind => { const r = await fetch(`${PAST}${kind}/${e.id}-${Math.round(e.updated * 10)}.json`, { headers: AGENT }); return r.ok ? r.json() : (await r.body?.cancel(), null); };
    const full = await file("deprem"), waves = full && await file("dalga");
    if (full && !this.store.known(e.t0, e.lat, e.lon)) this.store.save(full);
    if (waves?.length) await this.store.saveWaves(e.id, waves);
  }
  async alarm() {
    await this.wake();
    this.store.flush();
    await pulse(this.env).catch(e => console.warn(`nabız: ${e.message}`));
    for (const e of this.past.splice(0, 4)) try { await this.adopt(e); } catch (err) { console.warn(`geçmişteki deprem alınamadı: ${err.message}`); }
  }

  async fetch(req) {
    const { pathname, searchParams } = new URL(req.url), path = pathname.slice(1);
    if (Date.now() - this.awake > 50000) { await this.wake(); this.store.flush(); }
    if (path === "ws") {
      if (req.headers.get("Upgrade") !== "websocket") return new Response("WebSocket bekleniyor", { status: 426 });
      const { 0: client, 1: server } = new WebSocketPair();
      this.ctx.acceptWebSocket(server);
      server.send(JSON.stringify(this.service.hello()));
      return new Response(null, { status: 101, webSocket: client });
    }
    const r = this.service.route(path, searchParams);
    if (!r) return new Response("Bulunamadı", { status: 404 });
    if (r.type) return new Response(r.body, { headers: { ...HEADERS, "Content-Type": r.type, "Content-Disposition": `inline; filename="${r.name}"` } });
    return r.body instanceof Uint8Array ? new Response(r.body, { headers: { ...HEADERS, "Content-Type": "application/json", "Content-Encoding": "gzip" }, encodeBody: "manual" }) : Response.json(r.body, { status: r.status, headers: HEADERS });
  }
  webSocketMessage() {}                                                         // sayfadan gelen iletiler yok sayılır
  webSocketClose(ws) { ws.close(); }
}

const motor = env => env.MOTOR.get(env.MOTOR.idFromName("motor"), { locationHint: "weur" });
const pulse = async env => void await (await motor(env).fetch("https://motor/healthz")).text();     // gelen her istek nesnenin işlemci hakkını (30 s) yeniler, nesne kapanmışsa yeniden açar
export default {
  fetch(req, env) {
    if (new URL(req.url).pathname === "/") return Response.redirect(SITE);
    return req.method === "GET" ? motor(env).fetch(req) : new Response(null, { status: 405 });
  },
  scheduled: (_, env) => pulse(env),                                            // dakikada bir: nesne bir nedenle durduysa yeniden açılsın
};
