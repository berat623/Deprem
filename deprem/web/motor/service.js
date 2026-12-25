/* Motoru canlı verilerle besler, sonuçları kaydeder ve siteye sunar. Barındıran ortamdan bağımsızdır: Cloudflare (bulut/), tarayıcı işçisi (isci.js), test. Python karşılığı: deprem/app.py */
import { ARCHIVES, Archive } from "./archive.js";
import { Engine } from "./engine.js";
import { dist } from "./geo.js";
import { SERVERS, selection, stream } from "./seedlink.js";
import { brief, reported } from "./store.js";

const TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png", STALE = 300;    // s; en taze canlı veri bundan eskiyse hizmet sağlıksız sayılır
const rest = s => new Promise(r => setTimeout(r, 1000 * s)), number = (q, name, preset, lo, hi) => { const v = q?.has(name) ? Number(q.get(name) || NaN) : preset; return v >= lo && v <= hi ? v : null; };

export class Service {
  /* open: SeedLink taşıyıcısı (seedlink.js), get: arşiv isteği (archive.js; yoksa arşiv taranmaz), send(ileti): açık sayfalara duyuru, clients(): açık sayfa sayısı,
     print(deprem, { near, since, now, waves }): analiz raporunu hazırlar, → { name, data } (yoksa rapor yapılmaz) */
  constructor({ store, send = () => {}, clients = () => 0, open, get = null, print = null, servers = SERVERS, clock = () => Date.now() / 1000, warn = console.warn, info = () => {}, ...parts }) {
    Object.assign(this, { store, send, clients, open, print, servers, clock, warn, status: {}, stop: { on: false }, saving: null, born: clock(), past: clock() - 365 * 86400 });
    this.done = new Map(store.reports().map(r => [r.id, r]));                   // hazır raporlar
    this.due = new Map(print ? store.recent(clock() - 7 * 86400, 2.95).filter(e => e.fault && !this.done.has(e.id)).map(e => [e.id, 0]) : []);       // sıradakiler: kimlik → en erken ne zaman
    this.halted = new Map(store.attempts().map(r => [r.id, r.at + 6 * 3600]));                       // motor bunları hazırlarken durmuş (belki bellek yetmedi): bu saate dek yeniden denenmez
    this.engine = new Engine({ ...parts, clock, warn, info, notify: (kind, data) => this.publish(kind, data), known: (...a) => store.known(...a) });
    this.archives = get ? Object.entries(ARCHIVES).map(([name, cfg]) => new Archive(name, cfg, this.engine, { get, clock, warn })) : [];
  }

  publish(kind, data) {
    if (kind === "waves") { const text = JSON.stringify(data.data); this.saving = Promise.resolve(this.store.saveWaves(data.id, JSON.parse(text))).catch(e => this.warn(`dalga kaydı: ${e.message}`)); return this.renew(this.done.get(data.id)); }
    if (kind === "cancel") { this.store.cancel(data.id); this.due.delete(data.id); this.done.delete(data.id); return this.send({ type: "cancel", id: data.id }); }
    this.store.save(data);
    this.queue(data);
    this.send({ type: "event", event: this.mark(brief(data)) });
  }

  /* ---------- analiz raporu: M 3.0 ve üzeri depremin fay düzlemi çözülünce hazırlanır, çözüm değiştikçe ve artçılar geldikçe yenilenir ---------- */
  mark(e) { return this.done.has(e.id) ? { ...e, pdf: 1 } : e; }
  /* Son hazırlanışından en az on dakika sonra; deprem eskidikçe seyrekleşir */
  renew(r) { if (r) this.due.set(r.id, r.at + Math.max(600, (this.clock() - r.t0) / 10)); }
  queue(e) {
    if (!this.print) return;
    if (!reported(e)) { this.due.delete(e.id); if (this.done.delete(e.id)) this.store.saveReport(e.id, null); }
    else if (this.done.has(e.id)) this.renew(this.done.get(e.id)); else this.due.set(e.id, 0);
    for (const r of this.done.values()) if (r.id !== e.id && e.t0 > r.t0 && e.t0 < r.t0 + 7 * 86400 && dist(e.lat, e.lon, r.lat, r.lon) <= 50) this.renew(r);
  }
  /* Sırası gelen bir raporu hazırlar */
  async prints() {
    const now = this.clock(), [id] = [...this.due].find(([id, t]) => t <= now && !(this.halted.get(id) > now)) ?? [];
    if (!id) return;
    this.due.delete(id);
    try {
      await this.store.attempt(id, now);
      const good = () => { const v = this.store.get(id); return v && reported(v) ? v : null; }, e = good(), since = e?.t0 - 30 * 86400;
      const file = e && await this.print(e, { near: this.store.recent(since).filter(q => q.id !== id && dist(q.lat, q.lon, e.lat, e.lon) <= 50), since, now, waves: this.store.waves(id) }), last = good();
      if (file && last) {                                                       // hazırlanırken geri çekilmiş ya da küçülmüş olabilir
        const first = !this.done.has(id);
        this.store.saveReport(id, file, now); this.done.set(id, { id, at: now, t0: e.t0, lat: e.lat, lon: e.lon });
        if (first) this.send({ type: "event", event: this.mark(brief(last)) });
      }
      await this.store.attempt(id, null);
    } catch (err) { this.due.set(id, now + 300); this.warn(`rapor ${id}: ${err.stack}`); }
  }
  async settle() { await this.saving; }

  /* Kayıtlı depremlerden öğrenir, her çağrıda birkaçından: açılışta motor beklemesin. Son yarım saattekiler henüz kapanmadı. → sürüyor mu */
  recall() {
    if (this.past === this.born) return false;
    const past = this.store.between(this.past, this.born - 1800, 10);
    for (const e of past) this.engine.learned.add(e);
    this.past = past.at(-1)?.t0 ?? this.born;
    return past.length > 0;
  }

  hello() { return { type: "hello", now: this.clock(), events: this.store.recent(this.clock() - 7 * 86400).slice(0, 500).map(e => this.mark(e)), status: this.status, tiles: TILES }; }

  /* İstasyonların veri yaşı ve bağlantıların durumu */
  beat() {
    const now = this.clock(), ages = {}, { inv } = this.engine;
    for (const k in inv) { const e = this.engine.last(k); if (e) ages[k] = Math.round(now - e); }
    const live = Object.keys(ages).filter(k => "live" in inv[k]).map(k => ages[k]);
    this.status = { ages, online: live.filter(a => a < 60).length, delayed: Object.values(ages).filter(a => a < 1200).length, archives: Object.fromEntries(this.archives.map(a => [a.name, a.ok ? Math.round(now - a.ok) : null])), live_age: live.length ? Math.min(...live) : null, clients: this.clients() };
    const { online, delayed, live_age } = this.status;
    this.send({ type: "status", now, online, delayed, live_age });
  }

  /* Sayfanın veri istekleri. → { status, body } (dosyada type ve name da) ya da bu hizmetin yolu değilse null */
  route(path, query = null) {
    const [, id, part] = path.match(/^api\/events\/([\w.-]+)(\/waves|\/rapor\.pdf)?$/) ?? [], found = body => body ? { status: 200, body } : { status: 404, body: { error: "bulunamadı" } };
    if (path === "api/events") {
      const hours = number(query, "hours", 168, 0, 1e7), minmag = number(query, "minmag", -9, -9, 10);
      return hours === null || minmag === null ? { status: 400, body: { error: "hours ve minmag sayı olmalı" } } : { status: 200, body: this.store.recent(this.clock() - 3600 * hours, minmag).map(e => this.mark(e)) };
    }
    if (part === "/rapor.pdf") { const file = this.store.report(id); return file ? { status: 200, body: file.data, type: "application/pdf", name: file.name } : found(null); }
    if (id) { const e = part ? this.store.waves(id) : this.store.get(id); return found(e && !part ? this.mark(e) : e); }
    if (path.startsWith("api/trace/")) return found(this.engine.trace(decodeURIComponent(path.slice(10))));
    if (path === "healthz") { const good = this.status.live_age != null && this.status.live_age < STALE; return { status: good ? 200 : 503, body: { ok: good, ...this.status } }; }
    return null;
  }

  /* Bağlantıları, motoru ve durum iletilerini başlatır; stop.on ile durur */
  start() {
    const { stop, clock, warn, open } = this;
    for (const server of this.servers) stream({ open, server, stations: selection(this.engine.inv, server.name), onData: b => this.engine.add(b), clock, warn, stop });
    for (const a of this.archives) a.run(stop);
    (async () => {
      while (!stop.on) {
        let busy = false;
        try { busy = this.engine.step(); this.recall(); } catch (e) { warn(`motor adımı: ${e.stack}`); await rest(1); }        // tek bozuk veri bütün hizmeti durdurmasın
        await rest(busy ? 0 : 0.2);
      }
    })();
    (async () => { while (!stop.on) { await rest(5); this.beat(); } })();
    if (this.print) (async () => { while (!stop.on) { await rest(3); await this.prints(); } })();
  }
}
