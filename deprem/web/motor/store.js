/* Depremlerin kaydı. Memory: testte bellekte; Cloudflare'de aynı arayüzü SQLite karşılar (bulut/src/kayit.js). */
import { dist } from "./geo.js";
import { predict, roman } from "./intensity.js";

const KEYS = ["id", "t0", "lat", "lon", "depth", "dur", "mag", "magtype", "grade", "status", "nsta", "npick", "updated", "twin"];         // twin: aynı yerde saniyeler arayla olan öbür depremin kimliği
/* Her deprem için geriye dönük uyumlu şiddet tahmini (MMI) */
export function intensityOf(e) {
  if (e?.intensity?.max != null && e?.intensity?.roman) return { max: +Number(e.intensity.max).toFixed(1), roman: e.intensity.roman };
  if (e?.mag == null) return null;
  const max = +predict(e.mag, Math.max(e.depth ?? 10, 2)).toFixed(1);
  return { max, roman: roman(max) };
}
/* Listenin kullandıkları; gerisi (hata payı, istasyonlar, şiddet halkaları, fay düzlemi) deprem açılınca istenir */
export function brief(e) {
  const out = Object.fromEntries(KEYS.filter(k => k in e).map(k => [k, e[k]])), m = mechanism(e), inten = intensityOf(e);
  Object.assign(out, { place: e.place.name, near: e.place.near, delay: e.first.delay });
  if (inten) out.intensity = inten;
  if (m) out.fault = m.style;
  return out;
}

/* Gösterilen tek fay düzlemi çözümü: küçük depremde kaba moment tensörü gürültüden etkilenir, motor onu büyüklükte de kullanmaz */
export const mechanism = v => { const rank = m => m.kind === "fm" ? 1 : m.quality < "C" || v.magtype === "Mw" ? 0 : 2; return v.mech.filter(m => m.quality !== "D").sort((a, b) => rank(a) - rank(b))[0]; };
/* Analiz raporu (PDF) hazırlanacak deprem: sitede 3.0 ve üzeri görünen, fay düzlemi çözülmüş */
export const reported = e => Math.round(e.mag * 10) >= 30 && !!mechanism(e);

/* Özetler içinde aynı deprem, zamanca en yakını: [kimlik, pik sayısı, ikizinin kimliği] ya da null. skip: bakılmayacak kimlikler */
export function same(list, t0, lat, lon, skip) {
  let best = null, off = 12;
  for (const e of list.values()) if (Math.abs(e.t0 - t0) < off && !skip?.has(e.id) && dist(lat, lon, e.lat, e.lon) < 100) { best = e; off = Math.abs(e.t0 - t0); }
  return best && (best.twin ? [best.id, best.npick, best.twin] : [best.id, best.npick]);
}
/* Özetlerden since anından sonrakiler, en yenisi başta */
export const newest = (list, since, minmag) => [...list.values()].filter(e => e.t0 >= since && e.mag >= minmag).sort((a, b) => b.t0 - a.t0).slice(0, 5000);

/* t anından önceki en yeni n özet: listenin devamı */
export const earlier = (list, t, n) => [...list.values()].filter(e => e.t0 < t).sort((a, b) => b.t0 - a.t0).slice(0, n);

export class Memory {
  constructor(events = []) { this.full = new Map(); this.plots = new Map(); this.pdfs = new Map(); this.tried = new Map(); this.list = new Map(events.map(e => [e.id, e])); }
  save(e) { this.full.set(e.id, e); this.list.set(e.id, brief(e)); }
  cancel(id) { for (const m of [this.full, this.plots, this.pdfs, this.tried, this.list]) m.delete(id); }
  recent(since, minmag = -9) { return newest(this.list, since, minmag); }
  before(t, n) { return earlier(this.list, t, n); }
  get(id) { return this.full.get(id) ?? null; }
  /* a–b arasındaki depremler, eskiden yeniye en çok n tane, bütün ayrıntılarıyla */
  between(a, b, n) { return [...this.full.values()].filter(e => e.t0 > a && e.t0 < b).sort((x, y) => x.t0 - y.t0).slice(0, n); }
  saveWaves(id, data) { this.plots.set(id, data); }
  waves(id) { return this.plots.get(id) ?? null; }
  /* Analiz raporu: { name, data }. null verilirse silinir */
  saveReport(id, file, at) { if (file) this.pdfs.set(id, { file, at }); else this.pdfs.delete(id); }
  report(id) { return this.pdfs.get(id)?.file ?? null; }
  reports() { return [...this.pdfs].map(([id, { at }]) => { const { t0, lat, lon, mag } = this.list.get(id); return { id, at, t0, lat, lon, mag }; }); }
  /* Hazırlanmasına başlanan rapor; bitince at boş verilir ve izi silinir. İz kaldıysa motor o sırada durmuştur */
  async attempt(id, at) { if (at) this.tried.set(id, at); else this.tried.delete(id); }
  attempts() { return [...this.tried].map(([id, at]) => ({ id, at })); }
  /* Aynı deprem daha önce kaydedilmiş mi? Yeniden başlatınca ikinci kez yayımlanmasın */
  known(t0, lat, lon, skip) { return same(this.list, t0, lat, lon, skip); }
}
