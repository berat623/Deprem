/* Yer adları: en yakın yerleşim ve çevredeki ilçe/şehir merkezleri (GeoNames, CC BY 4.0). Python sürümü: deprem/places.py */
import { RAD, azimuth } from "./geo.js";

const DIRS = ["kuzeyi", "kuzeydoğusu", "doğusu", "güneydoğusu", "güneyi", "güneybatısı", "batısı", "kuzeybatısı"], r1 = x => Math.round(x * 10) / 10;

export class Places {
  /* Adlar tek metinde durur: on binlerce ayrı metin birkaç MB yer tutuyor */
  constructor(d) {
    let end = 0;
    Object.assign(this, { areas: d.areas, lat: Float32Array.from(d.lat), lon: Float32Array.from(d.lon), area: Uint16Array.from(d.area), town: Uint8Array.from(d.town), pop: Uint32Array.from(d.pop), names: d.name.join(""), ends: Uint32Array.from(d.name, n => end += n.length) });
  }
  name(i) { return this.names.slice(i ? this.ends[i - 1] : 0, this.ends[i]); }

  /* Uzaklığa göre sıralı [km, sıra no] */
  near(lat, lon, km) {
    const out = [], kx = 111.32 * Math.cos(lat * RAD), dlat = km / 111.2, dlon = km / (kx || 1e-6), km2 = km * km;
    const loLat = lat - dlat, hiLat = lat + dlat, loLon = lon - dlon, hiLon = lon + dlon, lats = this.lat, lons = this.lon;
    for (let i = 0, n = lats.length; i < n; i++) {
      const la = lats[i];
      if (la < loLat || la > hiLat) continue;
      const lo = lons[i];
      if (lo < loLon || lo > hiLon) continue;
      const dx = (lo - lon) * kx, dy = (la - lat) * 111.2, d2 = dx * dx + dy * dy;
      if (d2 < km2) out.push([Math.sqrt(d2), i]);
    }
    return out.sort((a, b) => a[0] - b[0]);
  }

  describe(lat, lon) {
    let near = this.near(lat, lon, 30);
    if (!near.length) near = this.near(lat, lon, 600);
    if (!near.length) return { name: `${lat.toFixed(2)} K, ${lon.toFixed(2)} D`, near: "", km: null, dir: "", country: "" };
    const [d, i] = near[0], votes = new Map();
    for (const [, j] of near.slice(0, 9)) if (this.areas[this.area[j]][0]) votes.set(this.area[j], (votes.get(this.area[j]) ?? 0) + 1);          // tek yerleşimin yanlış il kaydı yanıltmasın
    const top = [...votes].sort((a, b) => b[1] - a[1])[0], [district, region, country] = this.areas[top && this.areas[this.area[i]][2] === "Türkiye" ? top[0] : this.area[i]];
    return { name: `${district || this.name(i)} (${region || country})`, near: this.name(i), km: r1(d), dir: DIRS[Math.round(azimuth(this.lat[i], this.lon[i], lat, lon) / 45) % 8], country };
  }

  /* Çevredeki ilçe ve şehir merkezleri, yakından uzağa */
  around(lat, lon, km) { return this.near(lat, lon, km).filter(([, i]) => this.town[i]).map(([d, i]) => ({ name: this.name(i), lat: r1(this.lat[i] * 100) / 100, lon: r1(this.lon[i] * 100) / 100, d: r1(d), pop: this.pop[i] })); }
}
