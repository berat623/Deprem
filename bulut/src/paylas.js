/* Çözülen depremi X'te paylaşır. X'in kendi arayüzü ücretli olduğundan gönderi Buffer'ın ücretsiz hesabından gider (kurulum: README.md).
   Buffer yayımlanan gönderiyi silemez: bu yüzden büyüklüğün oturması beklenir, geri çekilen deprem için düzeltme paylaşılır */
import { date, spot, text } from "./metin.js";
import { dist } from "../../deprem/web/motor/geo.js";

/* [son 24 saatteki, son 30 gündeki gönderi sayısı, paylaşılacak en küçük büyüklük]. X tiksiz hesapta günde 50 gönderiye, Buffer ücretsiz planda 30 günde 1.000 isteğe izin verir:
   büyük bir artçı dizisinde küçükler payı bitirmesin diye sınır yükselir */
const STEPS = [[42, 850, 3], [Infinity, Infinity, 4]];
export const LATE = 6 * 3600;                                                   // s: 4.0 ve üzeri, geç çözülse de bu süre içinde paylaşılır
const FRESH = 1200, DOUBT = 180;                                                // s: bundan eski küçük deprem paylaşılmaz; geri çekilen deprem bu sürede dönmezse düzeltme yapılır
const LIST = "paylasilan", OPEN = "acilis", CHAN = "kanal";
const HELLO = "SİSMAR otomatik deprem paylaşımı açıldı.\nTürkiye ve yakın çevresinde M 3.0 ve üzeri depremler, çözüldüğü anda burada.\n#deprem";      // ilk bağlantıda bir kez: kurulumun çalıştığı görülsün

const worth = (e, min) => Math.round(e.mag * 10) >= 10 * min && e.magtype !== "MLp" && e.nsta >= 8;      // MLp: ilk saniyelerin ön büyüklüğü, çoğu kez yüksek çıkar
const fresh = (e, now) => now - e.t0 < (Math.round(e.mag * 10) >= 40 ? LATE : FRESH);
const correction = p => `DÜZELTME\n${date(p.t0, 16)} için paylaştığımız ${p.place} depremi sonraki verilerle doğrulanmadı, çözüm geri çekildi.`;

export class Share {
  /* link: { find(), post(metin) } (buffer), storage: paylaşılanların listesi motor yeniden açılınca da durur */
  constructor({ link, storage, clock = () => Date.now() / 1000, warn = console.warn }) { Object.assign(this, { link, storage, clock, warn, due: new Map(), sent: [], wait: 0, fails: 0, busy: false, state: { ready: false, error: null, last: null, today: 0, month: 0, min: STEPS[0][2] } }); }
  sync(now = this.clock()) {
    const count = days => this.sent.filter(p => now - p.at < days * 86400).length, day = count(1), month = count(30);
    this.state.today = day; this.state.month = month; this.state.min = STEPS.find(([a, b]) => day < a && month < b)[2];
    if (this.sent.length) this.state.last = Math.round(this.sent.reduce((m, p) => Math.max(m, p.at ?? 0), this.state.last ?? 0));
    return this.state.min;
  }
  keep() { this.sent = this.sent.filter(p => this.clock() - p.at < 30 * 86400); this.sync(); return this.storage.put(LIST, this.sent); }
  least(now) { return this.sync(now); }

  /* Sayfalara giden her ileti buradan da geçer; beş saniyede bir gelen durum iletisi bekleyenleri yürütür */
  async see(m) {
    await (this.loaded ??= Promise.all([LIST, OPEN, CHAN].map(k => this.storage.get(k))).then(([v, o, c]) => { this.sent = v ?? []; this.opened = o; this.channel = c ?? null; this.sync(); }));
    const now = this.clock(), e = m.event;
    if (m.type === "event") {
      const p = this.sent.find(p => p.id === e.id || Math.abs(p.t0 - e.t0) < 20 && dist(p.lat, p.lon, e.lat, e.lon) < 150);
      if (p?.gone) { p.id = e.id; p.gone = 0; await this.keep(); }
      if (!p && worth(e, this.least(now)) && fresh(e, now)) this.due.set(e.id, e); else this.due.delete(e.id);
    } else if (m.type === "cancel") {
      this.due.delete(m.id);
      const p = this.sent.find(p => p.id === m.id);
      if (p) { p.gone = now; await this.keep(); }
    } else if (m.type === "status") {
      this.sync(now);
    }
    if (this.busy || now < this.wait) return;
    this.busy = true;
    try {
      if (!this.state.ready) {
        const id = await this.link.find(this.channel);
        if (id && id !== this.channel) await this.storage.put(CHAN, this.channel = id);
        this.state.ready = true;
      }
      if (!this.opened) { await this.send(HELLO, now); await this.storage.put(OPEN, this.opened = true); }
      for (const p of this.sent.filter(p => p.gone && now - p.gone > DOUBT)) { await this.send(correction(p), now); this.sent = this.sent.filter(q => q !== p); await this.keep(); }
      for (const e of this.due.values()) await this.tell(e, now);
      this.state.error = null; this.fails = 0; this.sync(now);
    } catch (err) {
      if (this.state.ready && this.channel && /channel|404|401/i.test(err.message)) { this.channel = null; this.state.ready = false; await this.storage.put(CHAN, null).catch(() => {}); }
      this.state.error = err.message.slice(0, 120); this.wait = now + (this.state.ready ? 30 * 2 ** this.fails++ : 300); this.warn(`paylaşım: ${err.message}`);
    }
    this.busy = false;
  }
  async send(text, now) { await this.link.post(text); this.state.last = Math.round(now); }
  /* Gönderi yoldayken gelen güncelleme yinelenmesin, geri çekilme de unutulmasın diye listeye önceden yazılır */
  async tell(e, now) {
    this.due.delete(e.id);
    if (!fresh(e, now)) return;
    const p = { id: e.id, t0: e.t0, lat: e.lat, lon: e.lon, place: spot(e), at: now, gone: 0 };
    this.sent.push(p);
    try { await this.send(text(e), now); }
    catch (err) { this.sent = this.sent.filter(q => q !== p); if (!p.gone) this.due.set(e.id, e); throw err; }
    finally { await this.keep(); }
  }
}

/* Buffer'ın GraphQL arayüzü; hatayı çoğu kez 200 yanıtının içinde bildirir */
export function buffer(key, send = fetch) {
  let channelId;
  const ask = async (query, variables) => {
    const r = await send("https://api.buffer.com", { method: "POST", signal: AbortSignal.timeout(20000), headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "User-Agent": "seismic-monitor/1.0" }, body: JSON.stringify({ query, variables }) });
    const { data, errors } = await r.json().catch(() => ({}));
    if (!r.ok || !data) throw new Error(`Buffer HTTP ${r.status} ${errors?.[0]?.message ?? ""}`);
    return data;
  };
  return {
    async find(saved = null) {
      if (saved) return channelId = saved;                                      // yeniden açılışta iki Buffer API isteğinden tasarruf
      const { account } = await ask("{ account { organizations { id } } }");
      for (const { id } of account.organizations) channelId ??= (await ask("query($input: ChannelsInput!) { channels(input: $input) { id service } }", { input: { organizationId: id } })).channels.find(c => c.service === "twitter")?.id;
      if (!channelId) throw new Error("Buffer'a bağlı X hesabı yok");
      return channelId;
    },
    async post(text) {
      const { createPost: r } = await ask("mutation($input: CreatePostInput!) { createPost(input: $input) { ... on PostActionSuccess { post { id } } ... on MutationError { message } } }", { input: { text, channelId, schedulingType: "automatic", mode: "shareNow" } });
      if (!r?.post) throw new Error(`Buffer: ${r?.message ?? "gönderi oluşmadı"}`);
    },
  };
}
