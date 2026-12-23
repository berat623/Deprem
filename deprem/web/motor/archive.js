/* Gecikmeli dalga arşivleri (FDSN dataselect): düşey kanalların sürekli taranması ve deprem anının üç bileşenli verisi. Python sürümü: deprem/archive.py */
import { config } from "./engine.js";
import { dist } from "./geo.js";
import { header } from "./mseed.js";

export const ARCHIVES = { koeri: { url: "http://eida.koeri.boun.edu.tr/fdsnws", batch: 12 }, noa: { url: "http://eida.gein.noa.gr/fdsnws", batch: 45 } };        // batch: istek başına istasyon
const FIRST = 420, LONGEST = 600, stamp = t => new Date(1000 * t).toISOString().slice(0, 19);                                                                    // s; ilk istekte ve kesinti sonrasında geriye dönük süre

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

/* Sunucuya tek bağlantıyla, art arda istek yapar (KOERI eşzamanlı bağlantıları reddeder). get(url, gövde) → Uint8Array */
export class Archive {
  constructor(name, cfg, engine, { get, clock = () => Date.now() / 1000, warn = () => {}, pause = 1, rest = s => new Promise(r => setTimeout(r, 1000 * s)) } = {}) {
    Object.assign(this, { name, cfg, engine, get, clock, warn, pause, rest });
    const { inv } = engine;
    this.groups = neighbours(inv, Object.keys(inv).filter(k => inv[k].src === name && !("live" in inv[k]) && "vel" in inv[k]), cfg.batch);
    this.empty = new Map(); this.turn = 0; this.ok = 0;                         // art arda veri vermeyen istasyonlar; son başarılı isteğin anı
  }

  /* Sıradaki grubun, son alınan veriden arşivin güncel ucuna kadarki istek satırları */
  scan(now) {
    const group = this.groups[this.turn++ % this.groups.length] ?? [], end = now - config.lag, n = this.groups.length, rows = [];
    for (const key of group) {
      if ((this.empty.get(key) ?? 0) >= 3 && this.turn % (8 * n) >= n) continue;                                // kapalı istasyon seyrek yoklanır
      const have = this.engine.waves.ends(key)[0], a = have ? Math.max(have, end - LONGEST) : end - FIRST, g = this.engine.inv[key].vel;
      if (end - a > 15) for (const cha of g.codes.slice(0, this.engine.blind.has(key) ? 3 : 1)) rows.push({ key, cha, loc: g.loc, a, b: end });
    }
    return rows;
  }
  event(now) {
    const job = this.engine.wanted(this.name, now);
    if (!job) return null;
    const [keys, a, b] = job, { inv, waves } = this.engine;
    return keys.flatMap(key => ["vel", "acc"].filter(kind => kind in inv[key] && (kind === "vel" || !("vel" in inv[key]))).flatMap(kind => inv[key][kind].codes.filter((_, i) => waves.missing(key, kind, i, a, b)).map(cha => ({ key, cha, loc: inv[key][kind].loc, a, b }))));
  }
  body(rows) { return rows.map(r => `${r.key.replace(".", " ")} ${r.loc || "--"} ${r.cha} ${stamp(r.a)} ${stamp(r.b)}\n`).join(""); }
  take(rows, got) { for (const k of new Set(rows.map(r => r.key))) this.empty.set(k, got.has(k) ? 0 : (this.empty.get(k) ?? 0) + 1); this.ok = this.clock(); }

  /* stop.on verilene dek dönmez. Deprem istekleri taramadan önce gelir; başarısız deprem isteği bir kez yinelenir */
  async run(stop = {}) {
    let wait = this.pause, retry = null;
    while (!stop.on) {
      const now = this.clock(), again = retry, event = again ?? this.event(now), rows = event?.length ? event : this.scan(now);
      retry = null;
      if (rows.length) try {
        const data = await this.get(this.cfg.url + "/dataselect/1/query", this.body(rows));
        if (data.length && !header(data)) throw new Error("yanıt dalga kaydı değil");                                  // ör. ağın giriş sayfası
        this.take(rows, this.engine.add(data));
        wait = this.pause;
      } catch (e) {
        this.warn(`${this.name} arşivi: ${e.message}`);
        if (event?.length && !again) retry = event;
        wait = Math.min(Math.max(2 * wait, this.pause), 60);
      }
      await this.rest(wait);
    }
  }
}
