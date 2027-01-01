/* Cloudflare'de 7/24 çalışan motor: tek bir Durable Object canlı akışlara bağlı kalır, depremleri çözer, kaydeder ve siteye sunar.
   Kurulum ve ücretsiz plan sınırları: README.md */
import { connect } from "cloudflare:sockets";
import { DurableObject } from "cloudflare:workers";
import calibration from "../../deprem/data/calibration.json.gz";
import conv from "../../deprem/data/conv.wasm";
import geofon from "../../deprem/data/geofon.onnx";
import instance from "../../deprem/data/instance.onnx";
import places from "../../deprem/data/places.json.gz";
import polar from "../../deprem/data/polar.bin";
import rapor from "../../deprem/data/rapor.bin";
import stations from "../../deprem/data/stations.json.gz";
import stead from "../../deprem/data/stead.onnx";
import { wavesDuration } from "../../deprem/web/motor/magnitude.js";
import { Picker } from "../../deprem/web/motor/picker.js";
import { Places } from "../../deprem/web/motor/places.js";
import { socket } from "../../deprem/web/motor/seedlink.js";
import { Service } from "../../deprem/web/motor/service.js";
import { buildTable } from "../../deprem/web/motor/ttimes.js";
import { MAX_HOURS, MAX_URL, SEC_HEADERS, busy, fail, gate, ipKey, limited, preflight } from "./kapi.js";
import { Store, inflate } from "./kayit.js";
import { Quota, price, shelve } from "./kota.js";
import { cleanDetail, greeting, gzipBytes, packDetail, packHello, packList, packWaves } from "./paket.js";
import { LATE, Share, buffer } from "./paylas.js";
import { FORMAT, filename, report, unzip } from "./rapor.js";

const BREATH = 20000;                                                           // ms; motor, nesneye istek gelmeden en çok bu kadar çalışır: açılışta birikmiş veri işlenirken nabız kuyrukta kalıp 30 s'lik işlemci hakkı bitiyor, nesne iki dakikada bir düşüyordu (31.12.2026)
const BEAT = 60000;                                                             // ms; kayıtların diske yazıldığı uyanma aralığı. İşlemci hakkını nefes yeniler
const SITE = "https://berat623.github.io/Deprem/";
const HEADERS = { ...SEC_HEADERS, "Cache-Control": "no-cache" };
const MAX_WS_PER_IP = 25, SNAP_TTL = 30000, PACK_TTL = 120000;                  // tek IP'den en çok açık WebSocket; sıcak liste / ayrıntı-dalga önbellek süresi
/* s; yanıtın veri merkezinde ve tarayıcıda saklanma süresi (kapi.js). v: sayfanın bildiği sürüm numarası, çözüm değişince o da değişir */
function keep(path, q) {
  let maxAge = 30;
  if (q.has("v")) return { ...HEADERS, "Cache-Control": "public, max-age=86400, immutable" };
  if (path.endsWith(".pdf")) maxAge = 300;
  else if (path === "api/events" && q.has("before") && Number(q.get("before")) < Date.now() / 1000 - 600) maxAge = 300;
  else if (path === "api/events" && q.has("hours") && Number(q.get("hours")) > 24) maxAge = 60;
  return { ...HEADERS, "Cache-Control": `public, max-age=${maxAge}${maxAge <= 60 ? ", stale-while-revalidate=60" : ""}` };
}
const AGENT = { "User-Agent": "seismic-monitor/1.0" }, OWN = "motor";             // OWN: motorun kendi nabzının adresi, ziyaretçiyle karışmaz

function eventsTag(list) {
  let maxU = 0;
  for (let i = 0; i < list.length; i++) if (list[i].updated > maxU) maxU = list[i].updated;
  return `W/"e-${list.length}-${list[0]?.id ?? 0}-${Math.round(maxU * 10)}"`;
}
function helloTag(h) {
  let maxU = 0;
  for (let i = 0; i < h.events.length; i++) if (h.events[i].updated > maxU) maxU = h.events[i].updated;
  return `W/"h-${h.total}-${h.events[0]?.id ?? 0}-${Math.round(maxU * 10)}"`;
}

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
      /* Haritaların verisi art arda raporlarda yeniden açılmasın diye 45 sn tutulur, sonra boşaltılır (128 MB RAM güvenliği) */
      let mapData = null, dropMap = null;
      const maps = async () => {
        clearTimeout(dropMap);
        mapData ??= await unzip(rapor);
        dropMap = setTimeout(() => { mapData = null; }, 45000);
        return mapData;
      };
      const print = async (e, { waves, ...more }) => ({ name: filename(e), data: await report(e, { ...more, places: town, data: await maps(), waves: waves && await json(waves) }) });
      this.service = new Service({ inv, places: town, calibration: known, print, breath: () => this.breath(), format: FORMAT, picker: new Picker({ conv, ...Object.fromEntries(Object.entries({ instance, geofon, stead, polar }).map(([k, f]) => [k, new Uint8Array(f)])) }), table: buildTable(),
        store: this.store, open, web, get, send: m => this.tell(m), clients: () => ctx.getWebSockets().length, info: m => console.log(m) });
      this.service.engine.work = 1;                                             // tek adımda 1 pencere: yoğunlukta HTTP/WS ve SeedLink gecikmesin
      this.service.stepGap = 0.08;                                              // sakin taramada 80 ms, etkin depremde 25 ms nefes: Cloudflare CPU kısıtını ve olay döngüsü donmasını önler
      this.service.engine.budget = 14e6;                                        // 14 MB ham dalga bütçesi: 128 MB Durable Object bellek sıfırlanmalarını önler
      this.snaps = new Map();
      this.durs = new Map();
      this.service.start();
      this.changed = Date.now() / 1000;                                         // s; listenin son değiştiği an
      for (const e of this.store.recent(Date.now() / 1000 - LATE, 4)) this.share?.see({ type: "event", event: e }).catch(e => console.warn(`paylaşım: ${e.stack}`));         // motor kapalıyken ya da takılmışken kaçan büyük deprem
    });
  }
  /* Son istekten beri BREATH geçtiyse nesne kendine istek gönderir ve işlenmesini bekler; bu sırada biriken paketler ve ziyaretçiler de sıraya girer */
  async breath() { if (Date.now() - (this.fed ?? 0) > BREATH) await (this.feeding ??= pulse(this.env).catch(async e => { console.warn(`nefes: ${e.message}`); await new Promise(r => setTimeout(r, 1000)); }).finally(() => { this.feeding = null; })); }
  /* Günlük yazma sınırı dolduysa uyanma kurulamaz: motor durmasın, dakikada bir gelen nabızda (scheduled) yeniden denensin */
  async wake() { this.awake = Date.now(); try { await this.ctx.storage.setAlarm(this.awake + BEAT); } catch (e) { console.warn(`uyanma kurulamadı: ${e.message}`); } }
  /* Açılış listesi; HTTP yanıtıyla canlı bağlantının ilk iletisi aynı hazır metni paylaşır, yeni bir çözüm gelince eskir */
  hello(slim) { return this.snap(slim ? "hello1" : "hello", () => { const body = this.service.hello(); return { text: JSON.stringify(slim ? packHello(body) : body), etag: helloTag(body) }; }); }
  /* Sıcak uç noktaların seri hâlini kısa süre nesne belleğinde tutar: onlarca veri merkezinin önbelleği aynı anda dolunca JSON yeniden üretilmez */
  snap(key, build, ttl = SNAP_TTL) {
    const now = Date.now(), cur = this.snaps?.get(key);
    if (cur && now - cur.at < ttl) return cur;
    return shelve(this.snaps ??= new Map(), key, { at: now, ...build() });
  }
  async snapAsync(key, build, ttl = PACK_TTL) {
    const now = Date.now(), cur = this.snaps?.get(key);
    if (cur && now - cur.at < ttl) return cur;
    return shelve(this.snaps ??= new Map(), key, { at: now, ...(await build()) });
  }
  /* Eskiden kaydedilmiş depremlerde `dur` yoksa ya da eski yöntemle ölçülmüşse saklı 20 Hz dalgalardan bir kez gerçek sarsıntı süresini ölçer */
  async withDur(ev) {
    if (!ev || ev.dur != null && ev.rev >= 3.1) return ev;
    const key = `${ev.id}:${Math.round((ev.updated ?? 0) * 10)}`;
    if (this.durs?.has(key)) { const d = this.durs.get(key); return d != null ? { ...ev, dur: d } : ev; }
    const wb = this.store.waves(ev.id);
    let d = null;
    if (wb) { try { d = wavesDuration(JSON.parse(await inflate(wb)), ev); } catch {} }
    if (d != null || Date.now() / 1000 - ev.t0 > 1800) {
      (this.durs ??= new Map()).set(key, d);
      if (this.durs.size > 500) this.durs.delete(this.durs.keys().next().value);
    }
    return d != null ? { ...ev, dur: d } : ev;
  }
  tell(message) {
    if (message.type !== "status") { this.snaps?.clear(); this.changed = Date.now() / 1000; }
    this.share?.see(message).catch(e => console.warn(`paylaşım: ${e.stack}`));
    if (message.type === "status" && (this.skip = !this.skip)) return;          // durum sayfalara 10 s'de bir gider (20 s susan bağlantıyı sayfa koparır)
    const sockets = this.ctx.getWebSockets();
    if (!sockets.length) return;
    const text = JSON.stringify(message);
    for (const ws of sockets) try { ws.send(text); } catch { /* sayfa kapanıyor */ }
  }

  async alarm() {
    this.quota.spend();
    await this.wake();
    this.store.flush();
    this.quota.save();
  }

  async fetch(req) {
    const { hostname, pathname, searchParams } = new URL(req.url), path = pathname.slice(1);
    this.quota.spend(); this.fed = Date.now();
    if (Date.now() - this.awake > 1.5 * BEAT) { await this.wake(); this.store.flush(); }
    if (hostname === OWN && path === "nabiz") return new Response(null, { status: 204 });
    const wait = hostname === OWN ? 0 : this.quota.refuse(path, this.ctx.getWebSockets().length, price(path, searchParams));
    if (wait) { console.warn(`kota reddi (${path}): wait=${wait} used=${Math.round(this.quota.used)} left=${Math.round(this.quota.left())} open=${this.ctx.getWebSockets().length}`); return busy(wait); }
    if (path === "ws") {
      if (req.headers.get("Upgrade")?.toLowerCase() !== "websocket") return fail(426, "WebSocket bekleniyor");
      const ip = req.headers.get("CF-Connecting-IP"), tag = ip ? `ip:${ipKey(ip)}` : null;
      if (tag && this.ctx.getWebSockets(tag).length >= MAX_WS_PER_IP) return limited(60, "Bu IP adresinden çok fazla açık bağlantı var.");
      const { 0: client, 1: server } = new WebSocketPair();
      this.ctx.acceptWebSocket(server, tag ? [tag] : []);
      const t = searchParams.get("t");
      server.send(greeting(t && Number(t), this.changed, Date.now() / 1000, () => this.hello().text, () => this.hello(true).text));
      return new Response(null, { status: 101, webSocket: client });
    }
    try {
      if (path === "api/events") {
        if (!searchParams.has("before") && searchParams.has("hours")) {
          const h = Number(searchParams.get("hours"));
          if (!Number.isFinite(h) || h < 0 || h > MAX_HOURS) return fail(400, `hours en fazla ${MAX_HOURS} (30 gün) olabilir; daha eski kayıtlar için before parametresini kullanın`);
        }
        const qs = searchParams.toString(), sk = `ev:${qs}`;
        const hit = this.snaps?.get(sk);
        if (hit && Date.now() - hit.at < SNAP_TTL) {
          return new Response(hit.text, { status: 200, headers: { ...keep(path, searchParams), "Content-Type": "application/json", ETag: hit.etag } });
        }
        const ev = this.service.route("api/events", searchParams);
        if (ev.status !== 200) return Response.json(ev.body, { status: ev.status, headers: HEADERS });
        const s = this.snap(sk, () => ({ text: JSON.stringify(searchParams.has("slim") ? packList(ev.body) : ev.body), etag: eventsTag(ev.body) }));
        return new Response(s.text, { status: 200, headers: { ...keep(path, searchParams), "Content-Type": "application/json", ETag: s.etag } });
      }
      if (path === "api/hello") {
        const s = this.hello(searchParams.has("slim"));
        return new Response(s.text, { status: 200, headers: { ...keep(path, searchParams), "Content-Type": "application/json", ETag: s.etag } });
      }
      const r = this.service.route(path, searchParams);
      if (!r) return fail(404, "Bulunamadı");
      if (path === "healthz") {
        r.body.share = this.share?.state ?? null;
        r.body.quota = { used: Math.round(this.quota.used), left: Math.round(this.quota.left()), web: Date.now() / 1000 - this.quota.web < 600 };
      }
      const headers = r.status === 200 && path !== "healthz" ? keep(path, searchParams) : r.status === 200 ? { ...HEADERS, "Cache-Control": "public, max-age=10" } : HEADERS;
      if (r.type) return new Response(r.body, { headers: { ...headers, "Content-Type": r.type, "Content-Disposition": `inline; filename="${String(r.name).replace(/["\\\r\n]/g, "")}"` } });
      if (r.body instanceof Uint8Array) {
        if (searchParams.has("c") && path.endsWith("/waves")) {
          const c = Number(searchParams.get("c"));
          if (c === 0 || c === 1 || c === 2) {
            const evId = path.split("/")[2], ck = `w:${evId}:${c}:${r.body.byteLength}`;
            const { packed, etag } = await this.snapAsync(ck, async () => {
              const raw = JSON.parse(await inflate(r.body)), p = await gzipBytes(packWaves(raw, c));
              return { packed: p, etag: `W/"w-${evId}-${c}-${p.byteLength}"` };
            });
            return new Response(packed, { headers: { ...headers, "Content-Type": "application/octet-stream", "X-Packed": "gzip", ETag: etag } });
          }
        }
        return new Response(r.body, { headers: { ...headers, "Content-Type": "application/json", "X-Packed": "gzip" } });
      }
      if (r.status === 200 && /^api\/events\/[\w.-]+$/.test(path)) {
        const ver = `${r.body.id}:${Math.round((r.body.updated ?? 0) * 10)}:${r.body.pdf ?? 0}`;
        if (searchParams.get("slim") === "1") {
          const { packed, etag } = await this.snapAsync(`d2:${ver}`, async () => {
            const ev = await this.withDur(r.body), slim = packDetail(ev), p = await gzipBytes(new TextEncoder().encode(JSON.stringify(slim)));
            return { packed: p, etag: `W/"d2-${slim.id}-${Math.round((slim.updated ?? 0) * 10)}-${slim.pdf ?? 0}-${slim.dur ?? 0}"` };
          });
          return new Response(packed, { status: 200, headers: { ...headers, "Content-Type": "application/json", "X-Packed": "gzip", ETag: etag } });
        }
        const { text, etag } = await this.snapAsync(`df:${ver}`, async () => {
          const ev = cleanDetail(await this.withDur(r.body));
          return { text: JSON.stringify(ev), etag: `W/"df-${ev.id}-${Math.round((ev.updated ?? 0) * 10)}-${ev.pdf ?? 0}-${ev.dur ?? 0}"` };
        });
        return new Response(text, { status: 200, headers: { ...headers, "Content-Type": "application/json", ETag: etag } });
      }
      return Response.json(r.body, { status: r.status, headers });
    } catch (e) {
      console.warn(`istek hatası (${path}): ${e.message}`);
      return fail(500, "Geçici sunucu hatası");
    }
  }
  webSocketMessage(ws) { this.quota.spend(1 / 20); try { ws.close(1008, "Salt okunur"); } catch {} }   // salt okunur yayın: istemciden ileti gelirse kota suistimaline karşı kapatılır
  webSocketClose(ws) { try { ws.close(); } catch {} }
  webSocketError(ws) { try { ws.close(1011); } catch {} }
}

const motor = env => env.MOTOR.get(env.MOTOR.idFromName("motor"), { locationHint: "weur" });
const pulse = async env => void await (await motor(env).fetch(`https://${OWN}/nabiz`)).body?.cancel();     // gelen her istek nesnenin işlemci hakkını (30 s) yeniler, JSON üretmeden sıfır çöp bellek ile döner
export default {
  fetch(req, env, ctx) {
    if (req.url.length > MAX_URL) return fail(414, "İstek adresi çok uzun");
    const { hostname, pathname } = new URL(req.url);
    if (hostname === OWN) return fail(403, "Yasak");
    if (pathname === "/" && (req.method === "GET" || req.method === "HEAD")) return Response.redirect(SITE);
    if (req.method === "OPTIONS") return preflight(req);
    if (req.method !== "GET" && req.method !== "HEAD") return fail(405, "Yalnız GET, HEAD ve OPTIONS desteklenir", { Allow: "GET, HEAD, OPTIONS" });
    if (pathname === "/ws" && req.headers.get("Upgrade")?.toLowerCase() !== "websocket") return fail(426, "WebSocket bekleniyor");
    return gate(req, {
      cache: caches.default,
      motor: motor(env),
      later: p => ctx.waitUntil(p),
      limits: { api: env.RL_API, miss: env.RL_MISS, ws: env.RL_WS, colo: env.RL_COLO },
    }).catch(e => { console.warn(`kapı hatası: ${e?.stack ?? e}`); return busy(10); });
  },
  scheduled: (_, env) => pulse(env),                                            // dakikada bir: nesne bir nedenle durduysa yeniden açılsın
};
