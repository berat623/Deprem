/* Motorun kendi depremlerinden öğrendikleri: istasyonların, kaynağın bölgesine göre gecikmesi ve depremlerin yoğunlaştığı yerler.
   Her kapanan deprem bir sonrakini düzeltir; resmî liste kullanılmaz. Python sürümü: deprem/learn.py */
import { RAD, dist } from "./geo.js";
import { branch } from "./locate.js";

const CELL = 0.5, MEMORY = 15, STEP = 0.6, SMOOTH = [[150, 3], [60, 2]];        // gecikme: kaynak hücresi (°); yürüyen ortalamanın uzunluğu (deprem); bir okumanın en büyük etkisi (s); [çekirdek (km), sönüm]
const LAT = 31.5, LON = 20, GRID = 0.1, ROWS = 141, COLS = 301;                 // yoğunluk ızgarası (°)
const SPREAD = 15, EDGE = 120, HALF = 60 * 86400, FLOOR = 0.3;                  // bir depremin çevresine yayılması ve kesildiği uzaklık (km), etkisinin yarılanması (s), depremsiz yerin payı

export class Learner {
  /* tab: seyahat süreleri; known: başlangıçta bilinen gecikmeler { istasyon: [P, S] } (s) */
  constructor(tab, known = {}) { Object.assign(this, { tab, known, terms: new Map(), map: new Float64Array(ROWS * COLS), latest: -Infinity }); }

  /* Kapanan deprem (engine.view). Gecikme yalnız iyi çözülmüş depremin güvenilir okumalarından öğrenilir */
  add(e) {
    if (e.smaj <= SPREAD) this.remember(e);
    if (!(e.nsta >= 8 && e.gap < 180 && e.dmin < 60 && e.rms < 1.1)) return;
    for (const r of e.stations) for (const [c, ph] of [["p", 0], ["s", 1]]) {
      if (!(r[c + "prob"] >= 0.4)) continue;
      const d = dist(e.lat, e.lon, r.lat, r.lon), old = this.delay(r.key, ph, e.lat, e.lon), left = branch(this.tab, d, e.depth, ph, r[c] - e.t0 - old)[0];
      if (Math.abs(left) < 2 + ph + 0.004 * d) this.teach(`${r.key}|${ph}`, e.lat, e.lon, old + left);
    }
  }
  teach(id, lat, lon, late) {
    if (!this.terms.has(id)) this.terms.set(id, { cells: new Map(), memo: new Map() });
    const { cells, memo } = this.terms.get(id), at = Math.floor(lat / CELL) * 1000 + Math.floor(lon / CELL), c = cells.get(at);
    memo.clear();
    if (!c) return void cells.set(at, { lat, lon, late, n: 1 });
    const w = 1 / (Math.min(c.n++, MEMORY) + 1);
    c.lat += (lat - c.lat) * w; c.lon += (lon - c.lon) * w; c.late += Math.max(-STEP, Math.min(STEP, late - c.late)) * w;
  }

  /* İstasyonda fazın (0 = P, 1 = S) modele göre gecikmesi (s): yeri verilen kaynak için, yer bilinmiyorsa istasyonun geneli */
  delay(key, ph, lat = null, lon = null) {
    const g = this.terms.get(`${key}|${ph}`), known = this.known[key]?.[ph] ?? 0;
    if (!g) return known;
    const y = Math.round(lat * 10), x = Math.round(lon * 10), at = lat === null ? 0 : y * 1e4 + x;             // 0,1° içinde değişmez sayılır
    let late = g.memo.get(at);
    if (late !== undefined) return late;
    const cells = [...g.cells.values()], blend = (from, damp, weight) => { let sum = 0, all = damp; for (const c of cells) { const w = Math.min(c.n, 5) * weight(c); sum += w * (c.late - from); all += w; } return from + sum / all; };
    if (at) { late = this.delay(key, ph); for (const [size, damp] of SMOOTH) late = blend(late, damp, c => Math.exp(-(((c.lat - y / 10) * 111.2) ** 2 + ((c.lon - x / 10) * 111.32 * Math.cos(y / 10 * RAD)) ** 2) / size ** 2)); }
    else late = blend(known, 2, () => 1);
    if (g.memo.size > 300) g.memo.clear();
    g.memo.set(at, late);
    return late;
  }

  /* Depremi yoğunluk haritasına ekler; eskilerin etkisi zamanla azalır */
  remember({ t0, lat, lon }) {
    if (t0 > this.latest) { const fade = 2 ** ((this.latest - t0) / HALF); for (let i = 0; i < this.map.length; i++) this.map[i] *= fade; this.latest = t0; }
    const w = 2 ** ((t0 - this.latest) / HALF), kx = 111.32 * Math.cos(lat * RAD) * GRID, ky = 111.2 * GRID, y = (lat - LAT) / GRID, x = (lon - LON) / GRID;
    for (let i = Math.max(0, Math.ceil(y - EDGE / ky)); i < Math.min(ROWS, y + EDGE / ky); i++) for (let j = Math.max(0, Math.ceil(x - EDGE / kx)); j < Math.min(COLS, x + EDGE / kx); j++)
      this.map[i * COLS + j] += w / (1 + (((i - y) * ky) ** 2 + ((j - x) * kx) ** 2) / SPREAD ** 2) ** 1.5;
  }
  /* Konum aramasının ön bilgisi: −log(yoğunluk). Az okumalı depremde yolu gösterir, okuma çoksa sonucu değiştirmez */
  pull = (lat, lon) => {
    const y = Math.min(Math.max((lat - LAT) / GRID, 0), ROWS - 1.001), x = Math.min(Math.max((lon - LON) / GRID, 0), COLS - 1.001), i = y | 0, j = x | 0, u = y - i, v = x - j, k = i * COLS + j, m = this.map;
    return -Math.log(FLOOR + (1 - u) * ((1 - v) * m[k] + v * m[k + 1]) + u * ((1 - v) * m[k + COLS] + v * m[k + COLS + 1]));
  };
}
