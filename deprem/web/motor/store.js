/* Depremlerin kaydı. Memory: tarayıcıda ve testte bellekte; Cloudflare'de aynı arayüzü SQLite karşılar (bulut/kayit.js). Python sürümü: deprem/store.py */
import { dist } from "./geo.js";

const KEYS = ["id", "t0", "lat", "lon", "depth", "mag", "magtype", "grade", "status", "nsta", "npick", "updated"];
/* Listenin kullandıkları; gerisi (hata payı, istasyonlar, şiddet, fay düzlemi) deprem açılınca istenir */
export function brief(e) {
  const out = Object.fromEntries(KEYS.filter(k => k in e).map(k => [k, e[k]])), m = e.mech.find(m => m.quality !== "D");
  Object.assign(out, { place: e.place.name, near: e.place.near, delay: e.first.delay });
  if (m) out.fault = m.style;
  return out;
}

export class Memory {
  constructor(events = []) { this.full = new Map(); this.plots = new Map(); this.list = new Map(events.map(e => [e.id, e])); }
  save(e) { this.full.set(e.id, e); this.list.set(e.id, brief(e)); }
  cancel(id) { for (const m of [this.full, this.plots, this.list]) m.delete(id); }
  recent(since, minmag = -9) { return [...this.list.values()].filter(e => e.t0 >= since && e.mag >= minmag).sort((a, b) => b.t0 - a.t0).slice(0, 5000); }
  get(id) { return this.full.get(id) ?? null; }
  saveWaves(id, data) { this.plots.set(id, data); }
  waves(id) { return this.plots.get(id) ?? null; }
  /* Aynı deprem daha önce kaydedilmiş mi: [kimlik, pik sayısı]. Yeniden başlatınca ikinci kez yayımlanmasın */
  known(t0, lat, lon) { const e = [...this.list.values()].find(e => Math.abs(e.t0 - t0) < 12 && dist(lat, lon, e.lat, e.lon) < 100); return e ? [e.id, e.npick] : null; }
}
