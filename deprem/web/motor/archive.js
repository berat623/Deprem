/* Gecikmeli dalga arşivleri (FDSN dataselect): düşey kanalların sürekli taranması ve deprem anının üç bileşenli verisi. Python sürümü: deprem/archive.py */
import { config } from "./engine.js";
import { dist } from "./geo.js";
import { header } from "./mseed.js";

/* batch: istek başına istasyon; lines: aynı anda açık istek; first: motor açılırken arşivin güncel ucundan ne kadar geriye bakılacağı (s; bir tur ve bir depremin çözümü kadar).
   lag: verinin arşive düşme gecikmesi (s; yazılmamışsa config.lag); pause: istekler arası (s; yazılmamışsa 1).
   KOERI her kanalı, istenen süreden bağımsız, 1–4 s bekletir: iki bağlantı turu yarıya indirir, altısını birden reddeder.
   shortcut: orfeus'a (AFAD'ın açık istasyonları) veri 335 s'de bir topluca düşer, 28–363 s geridendir; en geç hâli beklenir. Canlı erişim alınınca SERVERS'a geçilir */
export const ARCHIVES = {
  koeri: { url: "http://eida.koeri.boun.edu.tr/fdsnws", batch: 12, lines: 2, first: 600 }, noa: { url: "http://eida.gein.noa.gr/fdsnws", batch: 45, lines: 1, first: 420 },
  orfeus: { url: "https://www.orfeus-eu.org/fdsnws", batch: 45, lines: 1, first: 420, lag: 365, pause: 10 }, niep: { url: "https://eida-sc3.infp.ro/fdsnws", batch: 45, lines: 1, first: 420, lag: 280, pause: 10 },
};
const LONGEST = 1200, stamp = t => new Date(1000 * t).toISOString().slice(0, 19);                                                                   // s; kesintiden sonra en çok bu kadar geriye gidilir
/* Baştaki tam kayıtların toplam boyu */
const whole = b => { let i = 0; for (let r; (r = header(b, i)) && i + r.size <= b.length;) i += r.size; return i; };

/* Batıdan doğuya, komşu istasyonları bir arada tutan istek grupları: deprem tek grupla yakalanabilsin */
export function neighbours(inv, keys, size) {
  let left = [...keys].sort((a, b) => inv[a].lon - inv[b].lon);
  const out = [];
  while (left.length) {
    const s = inv[left[0]], near = left.map(k => [dist(s.lat, s.lon, inv[k].lat, inv[k].lon), k]).sort((a, b) => a[0] - b[0]).slice(0, size).map(v => v[1]);
    out.push(near);
    left = left.filter(k => !near.includes(k));
  }
  return out;
}

/* Arşivi sürekli dolaşır. get(url, gövde) → yanıtın parçaları (Uint8Array), geldikçe */
export class Archive {
  constructor(name, cfg, engine, { get, clock = () => Date.now() / 1000, warn = () => {}, pause = cfg.pause ?? 1, rest = s => new Promise(r => setTimeout(r, 1000 * s)) } = {}) {
    Object.assign(this, { name, cfg, engine, get, clock, warn, pause, rest, lag: cfg.lag ?? config.lag });
    const { inv } = engine;
    this.groups = neighbours(inv, Object.keys(inv).filter(k => inv[k].src === name && "vel" in inv[k]), cfg.batch);           // canlı istasyona ancak akışı susunca sıra gelir
    this.empty = new Map(); this.turn = 0; this.ok = 0;                         // art arda veri vermeyen istasyonlar; son başarılı isteğin anı
  }

  /* Sıradaki grubun, son alınan veriden arşivin güncel ucuna kadarki istek satırları */
  scan(now) {
    const group = this.groups[this.turn++ % this.groups.length] ?? [], end = now - this.lag, n = this.groups.length, rows = [];
    this.begin ??= end - this.cfg.first;                                                 // ilk turda sırası geç gelen istasyon da motorun açılışından öncesine bakar
    for (const key of group) {
      if ((this.empty.get(key) ?? 0) >= 3 && this.turn % (8 * n) >= n) continue;                                // kapalı istasyon seyrek yoklanır
      const a = Math.max(this.engine.waves.ends(key)[0] || this.begin, end - LONGEST), g = this.engine.inv[key].vel;
      if (end - a > 15) for (const cha of g.codes.slice(0, this.engine.blind.has(key) ? 3 : 1)) rows.push({ key, cha, loc: g.loc, a, b: end });
    }
    return rows;
  }
  event(now) {
    const job = this.engine.wanted(this.name, now, this.lag);
    if (!job) return null;
    const [keys, a, b] = job, { inv, waves } = this.engine;
    return keys.flatMap(key => ["vel", "acc"].filter(kind => kind in inv[key] && (kind === "vel" || !("vel" in inv[key]))).flatMap(kind => inv[key][kind].codes.filter((_, i) => waves.missing(key, kind, i, a, b)).map(cha => ({ key, cha, loc: inv[key][kind].loc, a, b }))));
  }
  body(rows) { return rows.map(r => `${r.key.replace(".", " ")} ${r.loc || "--"} ${r.cha} ${stamp(r.a)} ${stamp(r.b)}\n`).join(""); }
  take(rows, got) { for (const k of new Set(rows.map(r => r.key))) this.empty.set(k, got.has(k) ? 0 : (this.empty.get(k) ?? 0) + 1); this.ok = this.clock(); }

  /* Gelen kayıtlar beklemeden motora verilir: istek yarıda kesilse de boşa gitmez. got: kaydı gelen istasyonlar */
  async fetch(rows, got) {
    let left = new Uint8Array(0);
    for await (const part of await this.get(this.cfg.url + "/dataselect/1/query", this.body(rows))) {
      const b = new Uint8Array(left.length + part.length);
      b.set(left); b.set(part, left.length);
      if (b.length >= 48 && !header(b)) throw new Error("yanıt dalga kaydı değil");                                    // ör. ağın giriş sayfası
      const n = whole(b);
      if (n) for (const k of this.engine.add(b.subarray(0, n))) got.add(k);
      left = b.subarray(n);
    }
  }

  /* stop.on verilene dek dönmez */
  run(stop = {}) { return Promise.all(Array.from({ length: this.cfg.lines }, () => this.line(stop))); }

  /* Tek bağlantı, art arda istekler. Deprem istekleri taramadan önce gelir; başarısız isteğin gelmeyen istasyonları bir kez daha istenir */
  async line(stop) {
    let wait = this.pause, retry = null;
    while (!stop.on) {
      const now = this.clock(), again = retry, event = again ?? this.event(now), rows = event?.length ? event : this.scan(now), got = new Set();
      retry = null;
      if (rows.length) try {
        await this.fetch(rows, got);
        this.take(rows, got);
        wait = this.pause;
      } catch (e) {
        this.warn(`${this.name} arşivi: ${e.message}`);
        if (!again) retry = rows === event ? rows : rows.filter(r => !got.has(r.key));
        wait = Math.min(Math.max(2 * wait, this.pause), 60);
      }
      await this.rest(wait);
    }
  }
}
