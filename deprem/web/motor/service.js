/* Motoru canlı verilerle besler, sonuçları kaydeder ve siteye sunar. Barındıran ortamdan bağımsızdır: Cloudflare (bulut/), test. */
import { ARCHIVES, Archive } from "./archive.js";
import { Engine, REV, superseded } from "./engine.js";
import { dist } from "./geo.js";
import { SERVERS, selection, stream } from "./seedlink.js";
import { brief, reported } from "./store.js";
import { LATEST } from "./twin.js";

const TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png", STALE = 300;    // s; en taze canlı veri bundan eskiyse hizmet sağlıksız sayılır
const FIRST = 100, PAGE = 500, SITE_SPAN = 72 * 3600;                           // sayfa açılışta son 72 saatten en yeni bu kadar depremi alır; eskiler istendikçe gelir, geçmiş kayıtlar rapor ve API için saklanır
const REPORTS = 400;                                                            // saklanan en çok rapor (yaklaşık 350 MB): bulutta 1 GB yer var
const rest = s => new Promise(r => setTimeout(r, 1000 * s)), number = (q, name, preset, lo, hi) => { const v = q?.has(name) ? Number(q.get(name) || NaN) : preset; return v >= lo && v <= hi ? v : null; };

export class Service {
  /* open, web: SeedLink taşıyıcısı ve yedeği (seedlink.js), get: arşiv isteği (archive.js; yoksa arşiv taranmaz), send(ileti): açık sayfalara duyuru, clients(): açık sayfa sayısı,
     breath(sakin): motorun her adımından ve her rapordan önce beklenir (Cloudflare'de işlemci hakkını yeniler); sakin: son adımda yapılacak iş yoktu,
     print(deprem, { near, since, now, waves }): analiz raporunu hazırlar, → { name, data } (yoksa rapor yapılmaz); format: raporun biçimi son değiştiği an */
  constructor({ store, send = () => {}, clients = () => 0, open, web = null, get = null, print = null, breath = null, format = 0, servers = SERVERS, clock = () => Date.now() / 1000, warn = console.warn, info = () => {}, ...parts }) {
    Object.assign(this, { store, send, clients, open, web, print, breath, servers, clock, warn, status: {}, stop: { on: false }, saving: null, born: clock(), past: clock() - 365 * 86400, moved: new Set(), stepGap: 0.015 });
    this.done = new Map(store.reports().map(r => [r.id, r]));                   // hazır raporlar
    this.due = new Map(print ? store.recent(clock() - 7 * 86400, 2.95).filter(e => e.fault).slice(0, REPORTS).filter(e => !this.done.has(e.id)).map(e => [e.id, { t: 0 }]) : []);       // sıradakiler: kimlik → { t: en erken ne zaman, near: yalnız çevresinde deprem oldu diye mi }
    this.turn = 0;                                                              // çevresi için yenilenen son raporun zamanı
    for (const e of print ? store.recent(clock() - 7 * 86400) : []) this.touch(e);
    for (const r of print ? this.done.values() : []) if (r.at < format) this.due.set(r.id, { t: 0, near: true });                // eski biçimdekiler dakikada bir yenilenir
    this.halted = new Map(store.attempts().map(r => [r.id, r.at + 6 * 3600]));                       // motor bunları hazırlarken durmuş (belki bellek yetmedi): bu saate dek yeniden denenmez
    this.engine = new Engine({ ...parts, clock, warn, info, notify: (kind, data) => this.publish(kind, data), known: (...a) => store.known(...a) });
    this.archives = get ? Object.entries(ARCHIVES).map(([name, cfg]) => new Archive(name, cfg, this.engine, { get, clock, warn })) : [];
    this.sweepDuplicates();
  }

  /* Açılışta son günlerde veritabanında kalmış eski/erken kopyaları dalga varış uyumuna göre temizler; gerçek ikiz depremler (twin) korunur */
  sweepDuplicates(days = 3) {
    for (const e of this.store.recent(this.clock() - 38 * 86400)) {             // eski kuralın saniyelerce sonrasına yazdığı ikiz: istasyonsuz kopya silinir, öbürü büyük olan büyüklüğü alır
      const other = e.twin && this.store.list.get(e.twin);
      if (!other || Math.abs(other.t0 - e.t0) <= LATEST + 0.5) continue;
      const pair = [e.id, other.id].map(id => this.store.get(id)), [copy, real] = pair[0]?.stations?.length ? [pair[1], pair[0]] : pair;
      if (!copy || !real?.stations?.length || copy.stations?.length) continue;
      const { twin, ...rest } = real;
      this.store.save({ ...rest, ...copy.mag > real.mag && { mag: copy.mag, intensity: copy.intensity } }); this.store.cancel(copy.id); this.due.delete(copy.id); this.done.delete(copy.id);
    }
    const recent = this.store.recent(this.clock() - days * 86400).sort((a, b) => a.t0 - b.t0);
    const dropped = new Set(), loaded = new Map(), tab = this.engine.tab;
    const full = id => { if (!loaded.has(id)) loaded.set(id, this.store.get(id)); return loaded.get(id); };
    for (let i = 0; i < recent.length; i++) {
      const a = recent[i];
      if (dropped.has(a.id)) continue;
      for (let j = i + 1, b; (b = recent[j]) && b.t0 - a.t0 <= 30; j++) {
        if (dropped.has(b.id) || a.twin === b.id || b.twin === a.id || dist(a.lat, a.lon, b.lat, b.lon) > 320) continue;
        const fa = full(a.id), fb = full(b.id);
        if (!fa || !fb) continue;
        const victim = superseded(fa, fb, tab) ? fa.id : superseded(fb, fa, tab) ? fb.id : null;
        if (!victim) continue;
        dropped.add(victim);
        this.store.cancel(victim);
        this.due.delete(victim);
        this.done.delete(victim);
        if (victim === a.id) break;
      }
    }
  }

  /* Kayıtlarda aynı depremin daha zayıf/erken kopyası varsa siler; gelen kayıt daha iyi bir kaydın kopyasıysa false döner */
  cleanDuplicates(data) {
    if (!data?.stations?.length) return true;
    const tab = this.engine.tab;
    for (const b of [...this.store.list.values()]) {
      if (b.id === data.id || b.id === data.twin || b.twin === data.id || Math.abs(b.t0 - data.t0) > 30 || dist(b.lat, b.lon, data.lat, data.lon) > 320) continue;
      const other = this.store.get(b.id);
      if (!other) continue;
      if (superseded(data, other, tab)) {
        if (this.store.list.has(data.id)) this.publish("cancel", { id: data.id });
        return false;
      }
      if (superseded(other, data, tab)) this.publish("cancel", { id: other.id });
    }
    return true;
  }

  publish(kind, data) {
    if (kind === "waves") { const text = JSON.stringify(data.data); this.saving = Promise.resolve(this.store.saveWaves(data.id, JSON.parse(text))).catch(e => this.warn(`dalga kaydı: ${e.message}`)); return this.renew(this.done.get(data.id)); }
    if (kind === "cancel") { const e = this.store.get(data.id); this.store.cancel(data.id); this.due.delete(data.id); this.done.delete(data.id); if (e) this.touch({ ...e, updated: this.clock() }); return this.send({ type: "cancel", id: data.id }); }
    if (!this.cleanDuplicates(data)) return;
    this.store.save(data);
    this.queue(data);
    this.send({ type: "event", event: this.mark(brief(data)) });
  }

  /* ---------- analiz raporu: M 3.0 ve üzeri depremin fay düzlemi çözülünce hazırlanır, çözüm değiştikçe ve artçılar geldikçe yenilenir ---------- */
  /* Dışa dönük API/liste özetinden gereksiz iç alanları (status, grade, npick, delay) ayıklar; iç store.list verisi korunur */
  mark(e) {
    const { status, grade, npick, delay, ...out } = e;
    if (!out.near) delete out.near;
    return this.done.has(e.id) ? { ...out, pdf: 1 } : out;
  }
  /* Son hazırlanışından en az on dakika sonra; deprem eskidikçe seyrekleşir */
  renew(r, near = false) { if (r) this.due.set(r.id, { t: r.at + Math.max(600, (this.clock() - r.t0) / 10), near: near && this.due.get(r.id)?.near !== false }); }
  queue(e) {
    if (!this.print) return;
    if (!this.done.has(e.id)) if (reported(e)) { this.due.set(e.id, { t: 0 }); this.wake?.(); } else this.due.delete(e.id);
    this.touch(e);
  }
  /* Bu depremden önce hazırlanmış raporlar yenilenir: kendisininki ve çevresinde ondan önce olmuş depremlerinki */
  touch(e) { for (const r of this.done.values()) if (e.updated >= r.at && (r.id === e.id || e.t0 > r.t0 && e.t0 < r.t0 + 7 * 86400 && dist(e.lat, e.lon, r.lat, r.lon) <= 50)) this.renew(r, r.id !== e.id); }
  /* Sırası gelen bir raporu hazırlar: önce ilk kez yapılacaklar ve depremi değişenler; çevresi değişenler dakikada bir, büyükten küçüğe (büyük bir artçı dizisinde yüzlercesi sıradadır).
     freshOnly: açılışta eski depremler yeniden okunurken (recall) yeni çözülen depremin raporu beklemesin */
  async prints(freshOnly = false) {
    const now = this.clock(), ready = [...this.due].filter(([id, r]) => r.t <= now && !(this.halted.get(id) > now) && (!freshOnly || !r.near && (this.store.list.get(id)?.t0 ?? 0) >= this.born - 1800)), size = ([id]) => this.done.get(id).mag;
    const [id, r] = ready.find(([, r]) => !r.near) ?? (now - this.turn < 60 ? [] : ready.sort((a, b) => size(b) - size(a))[0] ?? []);
    if (!id) return false;
    if (r.near) this.turn = now;
    this.due.delete(id);
    const first = !this.done.has(id), good = () => { const v = this.store.get(id); return v && reported(v) ? v : null; };
    try {
      await this.store.attempt(id, now); await this.saving;                     // dalgaları henüz yazılıyor olabilir
      const e = good(), since = e?.t0 - 30 * 86400;
      const file = e && await this.print(e, { near: this.store.recent(since).filter(q => q.id !== id && dist(q.lat, q.lon, e.lat, e.lon) <= 50), since, now, waves: this.store.waves(id) }), last = good();
      if (file && last) {                                                       // hazırlanırken geri çekilmiş ya da küçülmüş olabilir
        this.store.saveReport(id, file, now); this.done.set(id, { id, at: now, t0: e.t0, lat: e.lat, lon: e.lon, mag: e.mag });
        const extra = [...this.done.values()].filter(r => r.mag < 5).sort((a, b) => b.t0 - a.t0).slice(REPORTS);                                 // en eskiler; 5.0 ve üzerininki hep durur
        for (const { id } of extra) { this.done.delete(id); this.due.delete(id); this.store.saveReport(id, null); }
        if (first) this.send({ type: "event", event: this.mark(brief(last)) });
      } else if (this.done.delete(id)) {                                        // çözümü kaybolmuş ya da 3.0'ın altına inmiş. Hemen silinmez: ilk dakikalarda çözüm gidip gelir
        this.store.saveReport(id, null);
        this.send({ type: "event", event: brief(this.store.get(id)) });
      }
    } catch (err) { this.due.set(id, { ...r, t: now + 300 }); this.warn(`rapor ${id}: ${err.stack}`); }
    await this.store.attempt(id, null).catch(() => {});                         // yazılamıyorsa iz kalır: yeniden başlarsa altı saat bekler
    return true;
  }
  async settle() { await this.saving; }

  /* Kayıtlı depremlerden öğrenir, her çağrıda birkaçından: açılışta motor beklemesin. Eski sürümle çözülmüş olanı önce yeniden çözer (saniyenin onda biri: çağrı başına bir deprem).
     Son yarım saattekiler henüz kapanmadı. → sürüyor mu */
  recall() {
    if (this.past === this.born) return false;
    const batch = this.store.between(this.past, this.born - 1800, 25), past = batch.filter(e => !this.moved.has(e.id)), stale = e => Math.trunc(e.rev) !== Math.trunc(REV), old = past.findIndex(stale);
    if (old >= 0) past.length = old + 1;
    for (let e of past) {
      this.past = e.t0;
      try {
        if (stale(e)) {
          const now = this.engine.revise(e);
          if (!now) { this.publish("cancel", { id: e.id }); continue; }
          this.store.save(e = now);
          if (e.t0 > this.past) this.moved.add(e.id);                           // oluş zamanı ileri kaydı: bir daha karşılaşılınca atlanır
          if (this.done.has(e.id)) this.due.set(e.id, { t: 0, near: true });
          else if (this.print && e.t0 > this.born - 7 * 86400) if (reported(e)) this.due.set(e.id, { t: 0 }); else this.due.delete(e.id);
          this.send({ type: "event", event: this.mark(brief(e)) });
        }
        this.engine.learned.add(e);
      } catch (err) { this.warn(`eski deprem ${e.id}: ${err.stack}`); }
    }
    if (!past.length) this.past = batch.at(-1)?.t0 ?? this.born;
    return this.past !== this.born;
  }

  hello() {
    const span = this.store.recent(this.clock() - SITE_SPAN), { online, delayed, live_age } = this.status;
    return { type: "hello", now: this.clock(), events: span.slice(0, FIRST).map(e => this.mark(e)), total: span.length, status: online == null && delayed == null && live_age == null ? {} : { online, delayed, live_age }, tiles: TILES };
  }

  /* İstasyonların veri yaşı ve bağlantıların durumu */
  beat() {
    const now = this.clock(), ages = {}, { inv } = this.engine;
    for (const k in inv) { const e = this.engine.last(k); if (e) ages[k] = Math.round(now - e); }
    const live = Object.keys(ages).filter(k => "live" in inv[k]).map(k => ages[k]);
    this.status = { ages, online: live.filter(a => a < 60).length, delayed: Object.values(ages).filter(a => a < 1200).length, archives: Object.fromEntries(this.archives.map(a => [a.name, a.ok ? Math.round(now - a.ok) : null])), live_age: live.length ? Math.min(...live) : null, clients: this.clients(), kb: Math.round(this.engine.waves.bytes / 1e3) };
    const { online, delayed, live_age } = this.status;
    this.send({ type: "status", now, online, delayed, live_age });
  }

  /* Sayfanın veri istekleri. → { status, body } (dosyada type ve name da) ya da bu hizmetin yolu değilse null */
  route(path, query = null) {
    const [, id, part] = path.match(/^api\/events\/([\w.-]+)(\/waves|\/rapor\.pdf)?$/) ?? [], found = body => body ? { status: 200, body } : { status: 404, body: { error: "bulunamadı" } };
    if (path === "api/events") {
      const before = number(query, "before", 0, 0, 1e11), hours = number(query, "hours", 168, 0, 1e7), minmag = number(query, "minmag", -9, -9, 10);
      if (before) return { status: 200, body: this.store.before(before, PAGE).map(e => this.mark(e)) };
      return before === null || hours === null || minmag === null ? { status: 400, body: { error: "before, hours ve minmag sayı olmalı" } } : { status: 200, body: this.store.recent(this.clock() - 3600 * hours, minmag).map(e => this.mark(e)) };
    }
    if (part === "/rapor.pdf") { const file = this.store.report(id); return file ? { status: 200, body: file.data, type: "application/pdf", name: file.name } : found(null); }
    if (id) { const e = part ? this.store.waves(id) : this.store.get(id); return found(e && !part ? this.mark(e) : e); }
    if (path === "api/hello") return { status: 200, body: this.hello() };
    if (path.startsWith("api/trace/")) return found(this.engine.trace(decodeURIComponent(path.slice(10))));
    if (path === "healthz") { const good = this.status.live_age != null && this.status.live_age < STALE; return { status: good ? 200 : 503, body: { ok: good, ...this.status, usage: this.store.usage?.() } }; }
    return null;
  }

  /* Bağlantıları, motoru ve durum iletilerini başlatır; stop.on ile durur */
  start() {
    const { stop, clock, warn, open, web } = this;
    for (const server of this.servers) stream({ open, web, server, stations: selection(this.engine.inv, server.name), onData: b => this.engine.add(b), clock, warn, stop });
    for (const a of this.archives) a.run(stop);
    (async () => {
      let calm = false;
      while (!stop.on) {
        let busy = false;
        try { await this.breath?.(calm); calm = false; busy = this.engine.step(); calm = !busy && !this.recall(); } catch (e) { warn(`motor adımı: ${e.stack}`); await rest(1); }        // tek bozuk veri bütün hizmeti durdurmasın; yoğunlukta HTTP isteklerine nefes bırakılır
        await rest(busy ? (this.engine.events.length ? Math.min(this.stepGap, 0.025) : this.stepGap) : 0.2);
      }
    })();
    (async () => { while (!stop.on) { await rest(5); this.beat(); } })();
    if (this.print) (async () => {
      while (!stop.on) {
        await this.breath?.();
        const ran = await this.prints(this.past !== this.born);
        if (!ran) await new Promise(r => { this.wake = r; setTimeout(r, 3000); });
        else await rest(0.35);                                                  // art arda raporlarda V8 çöp toplama ve canlı HTTP/WS isteklerine nefes bırakır
      }
    })();
  }
}
