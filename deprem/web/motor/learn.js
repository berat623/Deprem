/* Motorun depremlerden öğrendikleri: istasyonların, kaynağın bölgesine göre gecikmesi, depremlerin yoğunlaştığı yerler ve derinlikler. Başlangıç bilgisi data/calibration.json.gz'dedir;
   her kapanan deprem bir sonrakini düzeltir. Kurumların çözümleri kullanılmaz. Python sürümü: deprem/learn.py */
import { RAD, dist } from "./geo.js";
import { branch, broad } from "./locate.js";

const CELL = 0.5, MEMORY = 15, STEP = 0.6, SMOOTH = [[150, 3], [60, 2]], ITEM = 5;     // gecikme: kaynak hücresi (°); yürüyen ortalamanın uzunluğu (deprem); bir okumanın en büyük etkisi (s); [çekirdek (km), sönüm]; hücrede [numara, enlem, boylam, gecikme, deprem sayısı]
const LAT = 31.5, LON = 20, GRID = 0.1, ROWS = 141, COLS = 301;                 // yoğunluk ızgarası (°)
const SPREAD = 15, EDGE = 120, HALF = 60 * 86400, FLOOR = 0.3;                  // bir depremin çevresine yayılması ve kesildiği uzaklık (km), etkisinin yarılanması (s), depremsiz yerin payı
const PAST = 3000, SAME = 0.5;                                                  // varışları saklanan deprem sayısı; aynı yerdeki iki depremin varış farkları arasındaki en büyük ayrım (s, yaklaşık 4 km)
const NEAR = 50, BROAD = 3, MOST = 9000;                                        // derinlik dağılımı: çekirdek (km), genel dağılımın ağırlığı (deprem), tutulan deprem sayısı

/* S'nin ilk yükselişi 3.1'den beri okunuyor; daha eskiler tepeye yakındı, ortalama bu kadar (s) geç */
const SHARP = 3.1, LATE = 0.28;

export class Learner {
  /* tab: seyahat süreleri; stations: { istasyon: { p, s } } başlangıç gecikmeleri [hücre, 0,01 s, deprem sayısı, …]; quakes: [enlem ve boylam (0,01°), derinlik (km), …] */
  constructor(tab, { stations = {}, quakes = [] } = {}) { Object.assign(this, { tab, stations, quakes: [...quakes], past: [], terms: new Map(), map: new Float64Array(ROWS * COLS), latest: -Infinity }); }

  /* Kapanan deprem (engine.view). Gecikme yalnız iyi çözülmüş depremin güvenilir okumalarından öğrenilir */
  add(e) {
    if (e.twin) return;                                                         // ikizlerin okumaları karışıktır
    if (e.rev < SHARP) e = { ...e, stations: e.stations.map(r => r.s ? { ...r, s: r.s - LATE } : r) };
    if (e.smaj <= SPREAD) this.remember(e);
    if (e.nsta >= 4 && e.smaj <= 10) {
      const rows = e.stations.filter(r => r.p && r.s && r.pprob >= 0.5 && r.sprob >= 0.5).flatMap(r => [r.key, r.p, r.s]);
      if (rows.length > 3 && this.past.push({ lat: e.lat, lon: e.lon, rows }) > PAST) this.past.shift();
    }
    if (!(e.nsta >= 8 && e.gap < 180 && e.dmin < 60 && e.rms < 1.1)) return;
    if (e.zerr < 3 && (e.dmin < Math.max(10, e.depth) || e.mech?.some(m => m.kind === "mt" && m.quality < "C"))) { this.quakes.push(Math.round(e.lat * 100), Math.round(e.lon * 100), Math.round(e.depth)); if (this.quakes.length > 3 * MOST) this.quakes.splice(0, 3); }
    for (const r of e.stations) for (const [c, ph] of [["p", 0], ["s", 1]]) {
      if (!(r[c + "prob"] >= 0.4)) continue;
      const d = dist(e.lat, e.lon, r.lat, r.lon), old = this.delay(r.key, ph, e.lat, e.lon), left = branch(this.tab, d, e.depth, ph, r[c] - e.t0 - old)[0];
      if (Math.abs(left) < 2 + ph + 0.004 * d) this.teach(r.key, ph, e.lat, e.lon, old + left);
    }
  }
  /* İstasyon-fazın hücreleri; ilk kullanımda başlangıç bilgisinden açılır */
  term(key, ph) {
    const id = `${key}|${ph}`;
    let g = this.terms.get(id);
    if (!g) {
      const c = this.stations[key]?.["ps"[ph]] ?? [], cells = new Float32Array(c.length / 3 * ITEM);
      for (let i = 0, k = 0; i < c.length; i += 3, k += ITEM) cells.set([c[i], (Math.floor(c[i] / 1000) + 0.5) * CELL, (c[i] % 1000 + 0.5) * CELL, c[i + 1] / 100, c[i + 2]], k);
      this.terms.set(id, g = { cells, memo: new Map() });
    }
    return g;
  }
  teach(key, ph, lat, lon, late) {
    const g = this.term(key, ph), at = Math.floor(lat / CELL) * 1000 + Math.floor(lon / CELL);
    let k = 0;
    while (k < g.cells.length && g.cells[k] !== at) k += ITEM;
    g.memo.clear();
    if (k === g.cells.length) { const more = new Float32Array(k + ITEM); more.set(g.cells); more.set([at, lat, lon, late, 1], k); g.cells = more; return; }
    const c = g.cells, w = 1 / (Math.min(c[k + 4]++, MEMORY) + 1);
    c[k + 1] += (lat - c[k + 1]) * w; c[k + 2] += (lon - c[k + 2]) * w; c[k + 3] += Math.max(-STEP, Math.min(STEP, late - c[k + 3])) * w;
  }

  /* İki istasyonun okumaları ([istasyon, P, S] ikişer kez) eski bir depreminkiyle aynı farkları mı veriyor? → en benzerinin yeri ya da undefined */
  repeat([a, pa, sa], [b, pb, sb]) {
    let best, off = SAME;
    for (const q of this.past) {
      const i = q.rows.indexOf(a), j = q.rows.indexOf(b);
      if (i < 0 || j < 0) continue;
      const [, p, s] = q.rows.slice(i), [, u, v] = q.rows.slice(j), e = Math.max(Math.abs(sa - pa - s + p), Math.abs(sb - pb - v + u), Math.abs(pb - pa - u + p));
      if (e < off) { off = e; best = q; }
    }
    return best;
  }

  /* İstasyonda fazın (0 = P, 1 = S) modele göre [gecikmesi (s), yolun bilinmezliği 0…1]: yeri verilen kaynak için, yer bilinmiyorsa istasyonun geneli */
  path(key, ph, lat = null, lon = null) {
    const g = this.term(key, ph), c = g.cells, y = Math.round(lat * 10), x = Math.round(lon * 10), at = lat === null ? 0 : y * 1e4 + x;             // 0,1° içinde değişmez sayılır
    let got = g.memo.get(at);
    if (got) return got;
    if (at) {
      const kx = 111.32 * Math.cos(y / 10 * RAD);
      let [late, dark] = this.path(key, ph);
      for (const [size, damp] of SMOOTH) {
        let sum = 0, all = damp;
        for (let k = 0; k < c.length; k += ITEM) { const h = (((c[k + 1] - y / 10) * 111.2) ** 2 + ((c[k + 2] - x / 10) * kx) ** 2) / size ** 2; if (h < 9) { const w = Math.min(c[k + 4], 5) * Math.exp(-h); sum += w * (c[k + 3] - late); all += w; } }
        late += sum / all; dark = damp / all;
      }
      got = [late, dark];
    } else {
      let sum = 0, all = 2;
      for (let k = 0; k < c.length; k += ITEM) { const w = Math.min(c[k + 4], 5); sum += w * c[k + 3]; all += w; }
      got = [sum / all, 1];
    }
    if (g.memo.size > 40) g.memo.clear();
    g.memo.set(at, got);
    return got;
  }
  delay(key, ph, lat, lon) { return this.path(key, ph, lat, lon)[0]; }

  /* Yörenin depremlerinin derinlik dağılımı: (derinlik) → −log olasılık. İstasyonlar uzaksa derinliği okumalar değil bu belirler */
  deep = (lat, lon) => {
    const kx = 1.1132 * Math.cos(lat * RAD), q = this.quakes, at = new Map();
    let all = BROAD;
    for (let i = 0; i < q.length; i += 3) { const h = (((q[i] - lat * 100) * 1.112) ** 2 + ((q[i + 1] - lon * 100) * kx) ** 2) / NEAR ** 2; if (h < 6) { const w = Math.exp(-h); at.set(q[i + 2], (at.get(q[i + 2]) ?? 0) + w); all += w; } }
    return z => { const s = 2.5 + 0.05 * z; let f = BROAD * Math.exp(-broad(z)); for (const [d, w] of at) f += w * 19 / (s * 2.507) * Math.exp(-0.5 * ((z - d) / s) ** 2); return -Math.log(f / all); };       // 19 km: genel dağılımın etkin genişliği
  };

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
