/* Çözülen depremi X'te paylaşır. X'in kendi arayüzü ücretli olduğundan gönderi Buffer'ın ücretsiz hesabından gider (kurulum: README.md).
   Buffer yayımlanan gönderiyi silemez: bu yüzden büyüklüğün oturması beklenir, geri çekilen deprem için düzeltme paylaşılır */
import { dist } from "../../deprem/web/motor/geo.js";

/* [son 24 saatteki, son 30 gündeki gönderi sayısı, paylaşılacak en küçük büyüklük]. X tiksiz hesapta günde 50 gönderiye, Buffer ücretsiz planda 30 günde 1.000 isteğe izin verir:
   büyük bir artçı dizisinde küçükler payı bitirmesin diye sınır yükselir */
const STEPS = [[40, 800, 2], [48, 950, 3], [Infinity, Infinity, 4]];
const FRESH = 1200, DOUBT = 180;                                                // s: bundan eski deprem paylaşılmaz; geri çekilen deprem bu sürede dönmezse düzeltme yapılır
const LIST = "paylasilan", OPEN = "acilis";
const HELLO = "SİSMAR otomatik deprem paylaşımı açıldı.\nTürkiye ve yakın çevresinde M 2.0 ve üzeri depremler, çözüldüğü anda burada.\n#deprem";      // ilk bağlantıda bir kez: kurulumun çalıştığı görülsün

const local = t => new Date((t + 10800) * 1000).toISOString(), date = (t, n = 19) => `${local(t).slice(0, 10).split("-").reverse().join(".")} ${local(t).slice(11, n)}`;
const spot = e => e.near && !e.place.startsWith(e.near) ? `${e.near}–${e.place}` : e.place;
const worth = (e, min) => Math.round(e.mag * 10) >= 10 * min && e.magtype !== "MLp" && e.grade !== "D" && e.nsta >= 8;      // MLp: ilk saniyelerin ön büyüklüğü, çoğu kez yüksek çıkar

export function text(e) {
  const area = e.place.match(/\((.+)\)$/)?.[1].replace(/[^\p{L}\d]/gu, "");
  return `DEPREM\n${spot(e)}\nBüyüklük: ${(Math.round(e.mag * 10) / 10).toFixed(1)} ${e.magtype}\nTarih: ${date(e.t0)} (TSİ)\nDerinlik: ${e.depth} km\nİlk çözüm, güncellenebilir.\n#deprem${area ? ` #${area}` : ""}`;
}
const correction = p => `DÜZELTME\n${date(p.t0, 16)} için paylaştığımız ${p.place} depremi sonraki verilerle doğrulanmadı, çözüm geri çekildi.`;

export class Share {
  /* link: { find(), post(metin) } (buffer), storage: paylaşılanların listesi motor yeniden açılınca da durur */
  constructor({ link, storage, clock = () => Date.now() / 1000, warn = console.warn }) { Object.assign(this, { link, storage, clock, warn, due: new Map(), sent: [], wait: 0, fails: 0, busy: false, state: { ready: false, error: null, last: null } }); }
  keep() { return this.storage.put(LIST, this.sent = this.sent.filter(p => this.clock() - p.at < 30 * 86400)); }
  least(now) { const count = days => this.sent.filter(p => now - p.at < days * 86400).length, day = count(1), month = count(30); return STEPS.find(([a, b]) => day < a && month < b)[2]; }

  /* Sayfalara giden her ileti buradan da geçer; beş saniyede bir gelen durum iletisi bekleyenleri yürütür */
  async see(m) {
    await (this.loaded ??= Promise.all([LIST, OPEN].map(k => this.storage.get(k))).then(([v, o]) => { this.sent = v ?? []; this.opened = o; }));
    const now = this.clock(), e = m.event;
    if (m.type === "event") {
      const p = this.sent.find(p => p.id === e.id || Math.abs(p.t0 - e.t0) < 20 && dist(p.lat, p.lon, e.lat, e.lon) < 150);
      if (p?.gone) { p.id = e.id; p.gone = 0; await this.keep(); }
      if (!p && worth(e, this.least(now)) && now - e.t0 < FRESH) this.due.set(e.id, e); else this.due.delete(e.id);
    } else if (m.type === "cancel") {
      this.due.delete(m.id);
      const p = this.sent.find(p => p.id === m.id);
      if (p) { p.gone = now; await this.keep(); }
    }
    if (this.busy || now < this.wait) return;
    this.busy = true;
    try {
      if (!this.state.ready) { await this.link.find(); this.state.ready = true; }
      if (!this.opened) { await this.send(HELLO, now); await this.storage.put(OPEN, this.opened = true); }
      for (const p of this.sent.filter(p => p.gone && now - p.gone > DOUBT)) { await this.send(correction(p), now); this.sent = this.sent.filter(q => q !== p); await this.keep(); }
      for (const e of this.due.values()) await this.tell(e, now);
      this.state.error = null; this.fails = 0;
    } catch (err) { this.state.error = err.message.slice(0, 120); this.wait = now + (this.state.ready ? 30 * 2 ** this.fails++ : 600); this.warn(`paylaşım: ${err.message}`); }
    this.busy = false;
  }
  async send(text, now) { await this.link.post(text); this.state.last = Math.round(now); }
  /* Gönderi yoldayken gelen güncelleme yinelenmesin, geri çekilme de unutulmasın diye listeye önceden yazılır */
  async tell(e, now) {
    this.due.delete(e.id);
    if (now - e.t0 >= FRESH) return;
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
    async find() {
      const { account } = await ask("{ account { organizations { id } } }");
      for (const { id } of account.organizations) channelId ??= (await ask("query($input: ChannelsInput!) { channels(input: $input) { id service } }", { input: { organizationId: id } })).channels.find(c => c.service === "twitter")?.id;
      if (!channelId) throw new Error("Buffer'a bağlı X hesabı yok");
    },
    async post(text) {
      const { createPost: r } = await ask("mutation($input: CreatePostInput!) { createPost(input: $input) { ... on PostActionSuccess { post { id } } ... on MutationError { message } } }", { input: { text, channelId, schedulingType: "automatic", mode: "shareNow" } });
      if (!r?.post) throw new Error(`Buffer: ${r?.message ?? "gönderi oluşmadı"}`);
    },
  };
}
