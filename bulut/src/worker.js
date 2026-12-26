/* Cloudflare'de 7/24 çalışan motor: tek bir Durable Object canlı akışlara bağlı kalır, depremleri çözer, kaydeder ve siteye sunar.
   Kurulum ve ücretsiz plan sınırları: README.md */
import { connect } from "cloudflare:sockets";
import { DurableObject } from "cloudflare:workers";
import calibration from "../../deprem/data/calibration.json.gz";
import geofon from "../../deprem/data/geofon.onnx";
import instance from "../../deprem/data/instance.onnx";
import places from "../../deprem/data/places.json.gz";
import polar from "../../deprem/data/polar.bin";
import rapor from "../../deprem/data/rapor.bin";
import stations from "../../deprem/data/stations.json.gz";
import stead from "../../deprem/data/stead.onnx";
import { Picker } from "../../deprem/web/motor/picker.js";
import { Places } from "../../deprem/web/motor/places.js";
import { socket } from "../../deprem/web/motor/seedlink.js";
import { Service } from "../../deprem/web/motor/service.js";
import { buildTable } from "../../deprem/web/motor/ttimes.js";
import { busy, gate } from "./kapi.js";
import { Store, inflate } from "./kayit.js";
import { Quota } from "./kota.js";
import { Share, buffer } from "./paylas.js";
import { FORMAT, filename, report, unzip } from "./rapor.js";

const BEAT = 10000;                                                             // ms; nesne hiç boşta kalmasın diye uyanma aralığı
const SITE = "https://berat623.github.io/Deprem/";
const HEADERS = { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff" };
/* s; yanıtın veri merkezinde ve tarayıcıda saklanma süresi (kapi.js). v: sayfanın bildiği sürüm numarası, çözüm değişince o da değişir */
const keep = (path, q) => ({ ...HEADERS, "Cache-Control": `public, max-age=${path.startsWith("api/trace/") ? 10 : q.has("v") || path.endsWith(".pdf") ? 300 : 30}` });
const AGENT = { "User-Agent": "seismic-monitor/1.0" }, OWN = "motor";             // OWN: motorun kendi nabzının adresi, ziyaretçiyle karışmaz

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
    ctx.blockConcurrencyWhile(async () => {
      await this.wake();
      const json = async f => JSON.parse(await inflate(f)), [inv, towns, known] = await Promise.all([stations, places, calibration].map(json));
      this.store = new Store(ctx.storage.sql, { sync: () => ctx.storage.sync() });
      const quota = this.quota = new Quota(ctx.storage.sql);
      /* Yedek kapının iletileri de günlük istekten gider: hak kalmayınca kapanır */
      const web = async server => { if (!quota.spare()) throw new Error("günlük istek hakkı azaldı"); const link = await socket(server); return { ...link, read: async () => { const b = quota.spare() ? await link.read() : null; if (b) quota.frame(); return b; } }; };
      if (env.BUFFER_KEY) this.share = new Share({ link: buffer(env.BUFFER_KEY), storage: ctx.storage });
      const town = new Places(towns);
      /* Haritaların verisi yalnız rapor hazırlanırken bellekte durur */
      const print = async (e, { waves, ...more }) => ({ name: filename(e), data: await report(e, { ...more, places: town, data: await unzip(rapor), waves: waves && await json(waves) }) });
      this.service = new Service({ inv, places: town, calibration: known, print, format: FORMAT, picker: new Picker(Object.fromEntries(Object.entries({ instance, geofon, stead, polar }).map(([k, f]) => [k, new Uint8Array(f)]))), table: buildTable(), rescan: true,
        store: this.store, open, web, get, send: m => this.tell(m), clients: () => ctx.getWebSockets().length, info: m => console.log(m) });
      this.service.start();
    });
  }
  /* Günlük yazma sınırı dolduysa uyanma kurulamaz: motor durmasın, dakikada bir gelen nabızda (scheduled) yeniden denensin */
  async wake() { this.awake = Date.now(); try { await this.ctx.storage.setAlarm(this.awake + BEAT); } catch (e) { console.warn(`uyanma kurulamadı: ${e.message}`); } }
  /* Açılan sayfaya giden ilk ileti. Sel sırasında her sayfa için yeniden hazırlanmaz; yeni bir çözüm gelince eskir */
  greet() { if (Date.now() - (this.greeted ?? 0) > 2000) { this.greeted = Date.now(); this.greeting = JSON.stringify(this.service.hello()); } return this.greeting; }
  tell(message) {
    if (message.type !== "status") this.greeted = 0;
    this.share?.see(message).catch(e => console.warn(`paylaşım: ${e.stack}`));
    const text = JSON.stringify(message);
    for (const ws of this.ctx.getWebSockets()) try { ws.send(text); } catch { /* sayfa kapanıyor */ }
  }

  async alarm() {
    this.quota.spend();
    await this.wake();
    this.store.flush();
    this.quota.save();
    await pulse(this.env).catch(e => console.warn(`nabız: ${e.message}`));
  }

  async fetch(req) {
    const { hostname, pathname, searchParams } = new URL(req.url), path = pathname.slice(1);
    this.quota.spend();
    if (Date.now() - this.awake > 50000) { await this.wake(); this.store.flush(); }
    const wait = hostname === OWN ? 0 : this.quota.refuse(path, this.ctx.getWebSockets().length);
    if (wait) return busy(wait);
    if (path === "ws") {
      if (req.headers.get("Upgrade") !== "websocket") return new Response("WebSocket bekleniyor", { status: 426 });
      const { 0: client, 1: server } = new WebSocketPair();
      this.ctx.acceptWebSocket(server);
      server.send(this.greet());
      return new Response(null, { status: 101, webSocket: client });
    }
    const r = this.service.route(path, searchParams);
    if (!r) return new Response("Bulunamadı", { status: 404 });
    if (path === "healthz") r.body.share = this.share?.state ?? null;
    const headers = r.status === 200 && path !== "healthz" ? keep(path, searchParams) : HEADERS;
    if (r.type) return new Response(r.body, { headers: { ...headers, "Content-Type": r.type, "Content-Disposition": `inline; filename="${r.name}"` } });
    return r.body instanceof Uint8Array ? new Response(r.body, { headers: { ...headers, "Content-Type": "application/json", "X-Packed": "gzip" } }) : Response.json(r.body, { status: r.status, headers });
  }
  webSocketMessage() {}                                                         // sayfadan gelen iletiler yok sayılır
  webSocketClose(ws) { ws.close(); }
}

const motor = env => env.MOTOR.get(env.MOTOR.idFromName("motor"), { locationHint: "weur" });
const pulse = async env => void await (await motor(env).fetch(`https://${OWN}/healthz`)).text();     // gelen her istek nesnenin işlemci hakkını (30 s) yeniler, nesne kapanmışsa yeniden açar
export default {
  fetch(req, env, ctx) {
    const { pathname } = new URL(req.url);
    if (pathname === "/") return Response.redirect(SITE);
    if (req.method !== "GET") return new Response(null, { status: 405 });
    if (!/^\/(ws$|healthz$|api\/)/.test(pathname)) return new Response("Bulunamadı", { status: 404 });
    return gate(req, { cache: caches.default, motor: motor(env), later: p => ctx.waitUntil(p) });
  },
  scheduled: (_, env) => pulse(env),                                            // dakikada bir: nesne bir nedenle durduysa yeniden açılsın
};
