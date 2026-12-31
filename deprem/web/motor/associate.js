/* Pikleri depremlere bağlar: tüm bölgede geriye izdüşüm araması, konumlama ve inandırıcılık sınaması. Python sürümü: deprem/associate.py */
import { RAD, azimuth, dist } from "./geo.js";
import { fit, quantile, std } from "./dsp.js";
import { Learner } from "./learn.js";
import { branch, locate, sigma } from "./locate.js";
import { P, SG, XMAX, at, interp, lookup, row } from "./ttimes.js";

/* Orta derinlikte (45 km'den derin) deprem üreten kuşaklar: Helen yayı, Kıbrıs yayı/Antalya, Vrancea */
const DEEP = [[34, 38, 22.5, 30], [34.4, 37.6, 29.5, 33.5], [45, 46.5, 26, 27.6]], SHALLOW = 45, GRID = [31.5, 45.5, 20, 50];
export const QMIN = 1.3, SNR3 = 6, VAGUE = 100, FAR = [900, 350];                            // inandırıcılık eşiği; az pikli olayda en güçlü üçüncü P'nin sinyal/gürültü alt sınırı; on ikiden az pikli olayda konum belirsizliğinin üst sınırı (km; gerçek depremlerin ilk çözümünde 4–36); bir P, S pikinin bağlanabileceği en büyük uzaklık (km)
const WIDE = 2.2 + 0.006 * FAR[0], CELL = WIDE / 2, REACH = 135 + 2 * WIDE, R = 6371;                        // s; aramada pikler arası en büyük oluş zamanı farkı, eleme dilimi, aynı depremin pikleri arasındaki en büyük süre

const deepZone = (lat, lon) => DEEP.some(([a, b, c, d]) => a <= lat && lat <= b && c <= lon && lon <= d);
const closeness = (d, scale) => 1 / (1 + (d / scale) ** 2);                     // yakın istasyonun tanıklığı daha değerlidir
export const keysOf = picks => new Set(picks.map(p => p.key));
const unit = (lat, lon) => [Math.cos(lat * RAD) * Math.cos(lon * RAD), Math.cos(lat * RAD) * Math.sin(lon * RAD), Math.sin(lat * RAD)];
const ends = a => { let lo = Infinity, hi = -Infinity; for (const v of a) { if (v < lo) lo = v; if (v > hi) hi = v; } return [lo, hi]; }, range = a => { const [lo, hi] = ends(a); return hi - lo; };

export class Associator {
  constructor(inv, tab, learned = new Learner(tab)) {
    this.inv = inv; this.tab = tab; this.learned = learned; this.keys = Object.keys(inv); this.idx = new Map(this.keys.map((k, i) => [k, i]));
    this.slat = this.keys.map(k => inv[k].lat); this.slon = this.keys.map(k => inv[k].lon); this.sensitive = this.keys.map(k => inv[k].vel?.codes.length > 1);        // ivmeölçerin ve okuldaki tek düşeyin susması kanıt değildir
    const polar = this.keys.map((_, i) => [dist(39, 32, this.slat[i], this.slon[i]), azimuth(39, 32, this.slat[i], this.slon[i]) * RAD]);
    this.x = polar.map(([d, a]) => d * Math.sin(a)); this.y = polar.map(([d, a]) => d * Math.cos(a));       // km, ağın ortasına göre
    this.sta = Float64Array.from(this.keys.flatMap((_, i) => unit(this.slat[i], this.slon[i])));
    const [a, b, c, d] = GRID, la = [], lo = [], node = [], z = [];
    for (let i = 0; a + 0.2 * i < b + .01; i++) for (let j = 0; c + 0.25 * j < d + .01; j++) { la.push(a + 0.2 * i); lo.push(c + 0.25 * j); }
    la.forEach((_, i) => { node.push(i); z.push(0); });
    la.forEach((v, i) => { if (deepZone(v, lo[i])) { node.push(i, i); z.push(1, 2); } });
    this.la = la; this.lo = lo; this.node = Int32Array.from(node); this.z = Uint8Array.from(z);
    this.units = Float64Array.from(la.flatMap((v, i) => unit(v, lo[i])));
    this.depths = [10, 60, 120].map(q => ({ z: q, p: row(tab, q, P), s: row(tab, q, SG) }));
    this.near = new Array(la.length);                                           // ızgara noktası → yakından uzağa istasyonlar (gerektikçe hesaplanır)
    this.nearBuf = new Uint32Array(this.keys.length);                           // sıralama için tek geçici tampon (çöp bellek üretmez)
    this.doubts = [];                                                           // kanıtı yetmeyen adaylar: [[çözüm, pikler, kalite]]; okuyan boşaltır
  }
  /* Izgara noktasının bütün istasyonlara küresel uzaklığı (elipsoitten farkı %0,3): yalnız kaba arama için */
  reach(g, out) {
    const [a, b, c] = this.units.subarray(3 * g, 3 * g + 3), v = this.sta;
    for (let s = 0, i = 0; s < out.length; s++, i += 3) { const x = v[i] - a, y = v[i + 1] - b, z = v[i + 2] - c, h = (x * x + y * y + z * z) / 4; out[s] = 2 * R * Math.sqrt(h) * (1 + h * (1 / 6 + h * (3 / 40 + h * 5 / 112))); }
  }
  /* İstasyonun gecikmesi düşülmüş varış anı; yer verilirse oradaki bir deprem için */
  time(p, lat = null, lon = null) { return p.t - this.learned.delay(p.key, p.ph, lat, lon); }
  gap(s, i) { return dist(s.lat, s.lon, this.slat[i], this.slon[i]); }

  /* [artık, uzaklık]: çözüm s'e göre pik p */
  residual(s, p) { const d = this.gap(s, this.idx.get(p.key)); return [branch(this.tab, d, s.depth, p.ph, this.time(p, s.lat, s.lon) - s.t0)[0], d]; }

  /* Çözüme uyan pikler: istasyon-faz başına en uygun olan */
  match(s, pool, base = 1) {
    const best = new Map(), slack = base + Math.min(2, s.smaj / 12), first = new Map();
    for (const p of pool) {
      if (!(p.t - s.t0 > -5 && p.t - s.t0 < 135)) continue;                     // FAR uzaklıklarında en uzun yol süresi 125 s
      const [r, d] = this.residual(s, p), id = `${p.key}|${p.ph}`, c = Math.abs(r) / (0.3 + p.prob);
      if (Math.abs(r) < slack + (p.ph ? 0.008 : 0.004) * d && d < FAR[p.ph] && c < (best.get(id)?.[0] ?? 9e9)) best.set(id, [c, p]);
    }
    const out = [...best.values()].map(v => v[1]);
    for (const p of out) if (!p.ph) first.set(p.key, p.t);
    return out.filter(p => !p.ph || p.t > (first.get(p.key) ?? 0) + 0.5);
  }

  /* mt: depremin nitelikli moment tensörü. Dalga biçiminin derinliğe göre uyumu, yakınında istasyon olmayan depremde derinliği varış zamanlarından iyi bağlar: %1'lik uyum kaybı = −log olasılıkta 1 */
  solve(members, start = null, depth = null, mt = null) {
    const top = mt && Math.max(...mt.curve.map(c => c[1])), deep = !mt ? this.learned.deep : (...at) => { const f = this.learned.deep(...at); return z => f(z) + top - interp(mt.curve, Math.max(z, mt.curve[0][0]), 1); };
    for (let k = 1; ; k++) {
      const at = start ?? [], picks = members.map(p => { const i = this.idx.get(p.key), [late, dark] = this.learned.path(p.key, p.ph, ...at); return { la: this.slat[i], lo: this.slon[i], ph: p.ph, t: p.t - late, w: 0.3 + 0.7 * p.prob, dark }; });
      const s = locate(picks, this.tab, start, depth, !start || deepZone(...start) ? 200 : SHALLOW, this.learned.pull, deep);
      if (k === 3 || members.every(p => Math.abs(this.time(p, s.lat, s.lon) - this.time(p, ...at)) < 0.1)) return s;          // yeni yerde gecikmeler başkaysa onlarla yinelenir
      start = [s.lat, s.lon];
    }
  }

  /* Depremi gören ya da o an çalışan istasyonlar, yakından uzağa: [sıra numaraları, uzaklıklar, yakınlık ölçeği] */
  around(s, members, alive) {
    const hit = keysOf(members), d = this.keys.map((_, i) => this.gap(s, i)), up = [], far = Math.max(0, ...[...hit].map(k => d[this.idx.get(k)]));
    for (const i of d.map((_, i) => i).sort((a, b) => d[a] - d[b])) {
      if (d[i] > far && up.length >= 3) break;                                  // son görenin ötesindeki sessizler sonucu değiştirmez
      if (this.sensitive[i] && (hit.has(this.keys[i]) || alive(this.keys[i], s.t0 + lookup(this.tab, d[i], s.depth, P)))) up.push(i);
    }
    return [up, d, up.length ? Math.max(250, 1.5 * d[up[Math.min(2, up.length - 1)]]) : 250];                  // seyrek ağda "yakın" daha uzaktır
  }

  /* Depremin görüldüğü uzaklığın ötesindeki rastlantısal pikleri ayıklar: orada istasyonların çoğu sessizdir */
  witnesses(s, members, alive) {
    const [up, d, scale] = this.around(s, members, alive), gain = new Map();
    if (!up.length) return members;
    for (const p of members) gain.set(p.key, (gain.get(p.key) ?? 0) + p.prob * (p.ph ? 0.6 : 1));
    let sum = 0, top = -Infinity, limit = 0;
    for (const i of up) { sum += (gain.get(this.keys[i]) ?? -0.3) * closeness(d[i], scale); if (sum > top) { top = sum; limit = d[i]; } }
    return members.filter(p => d[this.idx.get(p.key)] <= limit);
  }

  /* Tanıklık puanı: gören yakın istasyonlar artı, görmesi gerekirken sessiz kalanlar eksi */
  quality(s, members, alive) {
    const [up, d, scale] = this.around(s, members, alive), hit = members.filter(p => !p.ph).map(p => d[this.idx.get(p.key)]);
    if (hit.length < 3) return 0;
    const reach = quantile(hit, 0.75), seen = keysOf(members), q = members.reduce((a, p) => a + p.prob * closeness(d[this.idx.get(p.key)], scale) * (p.ph ? 0.6 : 1), 0);
    return up.reduce((a, i) => a - (!seen.has(this.keys[i]) && d[i] < reach ? 0.6 * closeness(d[i], scale) : 0), q);
  }

  /* Düzlem dalga (> 9,3 km/s) yerel kaynaktan daha iyi açıklıyorsa uzak depremdir */
  isTeleseism(s, members) {
    const m = members.map((p, i) => [p, s.res[i]]).filter(([p]) => !p.ph), n = m.length, ns = members.length - n;
    if (n < 4 || ns >= 3 || ns && n < 6) return false;                          // az P'ye her düzlem uyar; uyan bir S yerelliğin kanıtıdır
    const i = m.map(([p]) => this.idx.get(p.key)), t = m.map(([p]) => p.t - s.t0), rows = i.map(k => [1, this.x[k], this.y[k]]), c = fit(rows, t), grow = Math.sqrt(n / Math.max(1, n - 3));
    const plane = std(t.map((v, k) => v - rows[k][0] * c[0] - rows[k][1] * c[1] - rows[k][2] * c[2])) * grow, local = std(m.map(v => v[1])) * grow;
    return Math.hypot(c[1], c[2]) < 1 / 9.3 && plane < 1.2 * local + 0.25 * Math.min(1, Math.hypot(range(i.map(k => this.x[k])), range(i.map(k => this.y[k]))) / 200);
  }

  /* Uzak bir depremin P dalgası ağı düz bir çizgi hâlinde 1–2 dakikada geçer: ona ait pikler (yoksa boş).
     Ayrılmazlarsa ülkenin her köşesinde ayrı bir küçük deprem gibi görünürler. slow: en büyük yavaşlık (s/km) */
  distant(picks, slow = 1 / 9.3) {
    picks = picks.filter(p => !p.ph);
    if (picks.length < 12) return [];
    const i = picks.map(p => this.idx.get(p.key)), t0 = Math.min(...picks.map(p => p.t)), x = i.map(k => this.x[k]), y = i.map(k => this.y[k]), t = picks.map(p => p.t - t0);
    /* 30 km ve 5 saniye içindekiler tek tanıktır: sık bir ağın (Kikladlar, Atina) yazdığı küçük deprem, rastgele birkaç P'yle bir düzleme oturur */
    const one = [...new Map(t.map((v, k) => [[x[k] / 30, y[k] / 30, v / 5].map(Math.floor).join(), k])).values()], [n, sx, sy, o] = plane(one.map(k => x[k]), one.map(k => y[k]), one.map(k => t[k]));
    if (Math.hypot(sx, sy) > slow || n < 12 + 8 * one.length / (range(t) + 60)) return [];                    // kabuk dalgası ya da rastlantı: binlerce düzlemden biri gürültüden de 10 + 8 × (saniyedeki P) tanık toplar
    const A = x.map((v, k) => [1, v, y[k], v * v / 1e3, v * y[k] / 1e3, y[k] * y[k] / 1e3]);
    let r = t.map((v, k) => v - o - sx * x[k] - sy * y[k]);
    for (let q = 0; q < 4; q++) {                                               // dalga cephesi 2000 km'de hafifçe eğridir
      const h = r.map(v => Math.abs(v) < 2.5), c = fit(A.filter((_, k) => h[k]), t.filter((_, k) => h[k]));
      r = t.map((v, k) => v - A[k].reduce((s, a, j) => s + a * c[j], 0));
    }
    const hit = picks.map((_, k) => k).filter(k => Math.abs(r[k]) < 2.5), mx = hit.reduce((s, k) => s + x[k], 0) / hit.length, my = hit.reduce((s, k) => s + y[k], 0) / hit.length;
    let xx = 0, xy = 0, yy = 0;
    for (const k of hit) { xx += (x[k] - mx) ** 2; xy += (x[k] - mx) * (y[k] - my); yy += (y[k] - my) ** 2; }
    const a = Math.atan2(2 * xy, xx - yy) / 2, along = hit.map(k => (x[k] - mx) * Math.cos(a) + (y[k] - my) * Math.sin(a));
    /* Yakın depremin yayı ancak dar bir alanda düz görünür ve piklerin çoğu düzlemin dışında kalır */
    return quantile(along, 0.85) - quantile(along, 0.15) > 500 && hit.length > 0.5 * r.filter(v => Math.abs(v) < 15).length ? hit.map(k => picks[k]) : [];
  }

  /* Çözüm, bu P'lerden seyahat süresi tablosunun erdiği (1600 km) olanların çoğunu açıklıyor mu? */
  explains(s, picks) {
    const near = picks.map(p => this.residual(s, p)).filter(v => v[1] < XMAX);
    return near.length > picks.length / 3 && near.filter(([r, d]) => Math.abs(r) < 4 + 0.006 * d).length > near.length / 2;
  }

  /* Konumdan bağımsız koşullar: istasyon ve P sayısı; az pikte sinyalin belirginliği ya da P ile S'nin üç istasyonda (ikisi de açıksa iki istasyonda) birden uyuşması */
  enough(members) {
    const nsta = keysOf(members).size, n = members.length, snr = members.filter(p => !p.ph).map(p => p.snr).sort((a, b) => b - a);
    const [p, s] = [0, 1].map(ph => keysOf(members.filter(p => p.ph === ph && p.prob >= 0.6))), clear = [...p].filter(k => s.has(k)).length;
    const sure = n > 4 || members.every(p => p.prob >= 0.6 || p.snr >= 20);     // dört okuma dört bilinmeyene hep uyar: biri gürültüyse konum yüzlerce km kayar
    return (nsta >= 4 || nsta === 3 && n >= 5) && snr.length >= 3 && (n >= 8 || n - nsta >= 3 || snr[2] >= SNR3 || clear > 1) && sure;
  }

  /* Çözüm yayımlanabilecek kadar inandırıcı mı? → kalite puanı ya da 0 */
  check(s, members, alive) {
    if (!this.enough(members) || s.rms > 1.4 || s.dmin >= 80 && keysOf(members).size < 4 || members.length < 12 && s.smaj > VAGUE) return 0;
    const q = this.quality(s, members, alive);
    return q >= QMIN && !this.isTeleseism(s, members) ? q : 0;
  }

  /* b diliminde çalışan en yakın üç istasyona göre yakınlık ölçeğinin karesi */
  scale(far, near, up, nb, b) {
    for (let q = 0, c = 0; q < near.length; q++) if (up[near[q] * nb + b] && ++c === 3) return Math.max(250, 1.5 * far[near[q]]) ** 2;
    return 250 ** 2;
  }

  /* Her düğümün en inandırıcı adayı: [kaba kalite, oluş zamanı]. Kalite: yakından uzağa gören istasyonların puanı, eksi çalıştığı hâlde sessiz kalanlarınki.
     Yeni pik içermeyen aday atlanır. up: istasyon × 10 s'lik dilim, çalışıyor muydu */
  search(picks, ref, up, nb, fresh) {
    if (fresh) { const [a, b] = ends([...fresh].map(p => p.t)); picks = picks.filter(p => p.t > a - REACH && p.t < b + REACH); }                 // daha eskisi yeni pikle aynı depremden olamaz
    const n0 = picks.length, ns = this.keys.length, nn = this.node.length, best = new Float64Array(nn), t0 = new Float64Array(nn), f64 = () => new Float64Array(n0), nc = Math.ceil(10 * nb / CELL) + 4;
    const si = Int32Array.from(picks, p => this.idx.get(p.key)), t = Float64Array.from(picks, p => this.time(p) - ref), w = Float64Array.from(picks, p => p.prob * (p.ph ? 0.6 : 1)), ph = Uint8Array.from(picks, p => p.ph), nw = Uint8Array.from(picks, p => !fresh || fresh.has(p));
    const raw = f64(), sort = f64(), o = f64(), dd = f64(), slope = f64(), tol = f64(), ww = f64(), wc = f64(), id = new Int32Array(n0), sid = new Int32Array(n0), isP = new Uint8Array(n0), isN = new Uint8Array(n0), cell = new Int32Array(n0), far = new Float64Array(ns), gain = new Float64Array(ns), tP = new Float64Array(ns);
    const cw = new Float64Array(nc), cp = new Int32Array(nc), cn = new Int32Array(nc), live = new Uint8Array(nc), need = new Uint8Array(nc);
    const ever = new Uint8Array(ns), always = new Uint8Array(ns).fill(1);
    for (let s = 0; s < ns; s++) for (let b = 0; b < nb; b++) { ever[s] |= up[s * nb + b]; always[s] &= up[s * nb + b]; }
    const news = fresh ? [...new Set(si.filter((_, j) => nw[j]))] : [];
    let old = -1, near = null, wide = 0, steady = true, useful = true;
    for (let k = 0; k < nn; k++) {
      const g = this.node[k], { p: rp, s: rs } = this.depths[this.z[k]];
      if (g !== old) {
        this.reach(g, far); old = g; wide = 0;
        if (!(near = this.near[g])) {
          if (ns <= 1024) {
            const tb = this.nearBuf;
            for (let s = 0; s < ns; s++) tb[s] = ((far[s] * 64 + 0.5) | 0) * 1024 + s;
            tb.sort();
            near = this.near[g] = new Uint16Array(ns);
            for (let s = 0; s < ns; s++) near[s] = tb[s] & 1023;
          } else near = this.near[g] = Uint16Array.from(Float64Array.from(far, (d, s) => Math.round(d * 64) * 4096 + s).sort(), v => v % 4096);
        }
        let r = 0, e = 0, q = 0;                                                // yakınlık ölçeği (karesi): hep çalışan üçüncü istasyon üst sınırdır; hiç çalışmış üçüncüyle aynıysa zamanla değişmez
        for (let c = 0; q < ns && c < 3; q++) { if (ever[near[q]] && ++e === 3) r = far[near[q]]; if (always[near[q]]) c++; }
        const last = q < ns || always[near[ns - 1]] ? far[near[q - 1]] : Infinity;
        steady = r === last; wide = last === Infinity ? 1e12 : Math.max(250, 1.5 * last) ** 2;
        useful = !fresh || news.some(s => far[s] * far[s] < 2.5 * wide);        // çok uzaktaki yeni pik tek başına yeni deprem kurduramaz
      }
      if (!useful) continue;
      cw.fill(0); cp.fill(0); cn.fill(0); need.fill(0);
      for (let j = 0; j < n0; j++) {
        const d = far[si[j]];
        if (d >= (ph[j] ? FAR[1] : FAR[0])) { cell[j] = -1; continue; }
        const v = raw[j] = t[j] - at(ph[j] ? rs : rp, d), c = cell[j] = (v / CELL | 0) + 2;
        cw[c] += w[j] * wide / (wide + d * d); cp[c] += 1 - ph[j]; cn[c] += nw[j];
      }
      let some = false;                                                         // toplamı eşiği aşamayacak zaman dilimleri sıralamadan elenir
      for (let c = 2; c < nc - 2; c++) {
        live[c] = 0;
        if (cw[c] && cw[c - 2] + cw[c - 1] + cw[c] + cw[c + 1] + cw[c + 2] > QMIN / 3 && cp[c - 2] + cp[c - 1] + cp[c] + cp[c + 1] + cp[c + 2] > 2 && cn[c - 2] + cn[c - 1] + cn[c] + cn[c + 1] + cn[c + 2])
          live[c] = need[c - 2] = need[c - 1] = need[c] = need[c + 1] = need[c + 2] = some = 1;
      }
      if (!some) continue;
      let n = 0;
      for (let j = 0; j < n0; j++) if (cell[j] >= 0 && need[cell[j]]) sort[n++] = Math.round((raw[j] + 2000) * 1e5) * 4096 + j;               // değer ve sıra no tek sayıda: hızlı sıralama
      if (n > 48) sort.subarray(0, n).sort();
      else for (let i = 1; i < n; i++) { const v = sort[i]; let j = i; while (j > 0 && sort[j - 1] > v) { sort[j] = sort[j - 1]; j--; } sort[j] = v; }
      for (let i = 0; i < n; i++) { const j = sort[i] % 4096, d = far[si[j]]; id[i] = j; sid[i] = si[j]; isP[i] = 1 - ph[j]; isN[i] = nw[j]; o[i] = raw[j]; dd[i] = d * d; tol[i] = 2.2 + 0.006 * d; slope[i] = 0.5 / tol[i]; ww[i] = w[j]; }
      let lo = 0, end = 0, timed = false, s2 = 0;
      for (let i = 0; i < n; i++) {
        const oi = o[i];
        while (o[lo] < oi - WIDE) lo++;
        while (end < n && o[end] <= oi + WIDE) end++;
        if (!live[cell[id[i]]]) continue;
        const now = steady ? wide : this.scale(far, near, up, nb, Math.min(Math.max(Math.trunc(oi / 10), 0), nb - 1));
        if (now !== s2) { s2 = now; for (let j = 0; j < n; j++) wc[j] = ww[j] * s2 / (s2 + dd[j]); }
        let tot = 0, seen = 0, any = 0;
        for (let j = lo; j < end; j++) {
          const e = Math.abs(o[j] - oi);
          if (e < tol[j]) { const v = wc[j] * (1 - e * slope[j]); tot += v; gain[sid[j]] += v; any |= isN[j]; seen += isP[j]; }
        }
        if (!any || seen < 3 || tot <= QMIN / 3 || tot <= best[k]) { for (let j = lo; j < end; j++) gain[sid[j]] = 0; continue; }                // üç P'si olmayan aday sonradan hep elenir
        if (!timed) { for (let s = 0; s < ns; s++) tP[s] = at(rp, far[s]); timed = true; }
        let c = 0, top = 0;
        for (let q = 0; q < ns; q++) {
          const s = near[q];
          if (gain[s] > 0) { c += gain[s]; tot -= gain[s]; if (c > top) top = c; }
          else {
            const m = (oi + tP[s]) / 10 | 0;
            if (m >= 0 && m < nb && up[s * nb + m]) c -= 0.6 * s2 / (s2 + far[s] * far[s]);
          }
          if (c + tot <= (top > best[k] ? top : best[k]) || tot < 1e-9) break;  // kalanlar sonucu değiştiremez
        }
        for (let j = lo; j < end; j++) gain[sid[j]] = 0;
        if (top > best[k]) { best[k] = top; t0[k] = oi; }
      }
    }
    return [best, t0];
  }

  /* Bağlanmamış piklerden yeni depremler: [[çözüm, üyeler, kalite]]. fresh verilirse yalnız onlardan en az birini içerenler aranır.
     tried: sonuç vermeyen pik kümeleri; art arda aramalarda aynısı yeniden konumlanmasın diye çağıran verebilir */
  run(picks, alive, { limit = 8, fresh = null, tried = new Set() } = {}) {
    let pool = [...picks].sort((a, b) => b.t - a.t).slice(0, 2000);
    const out = [], isNew = fresh && new Set(fresh);
    if (pool.length < 3 || isNew && !pool.some(p => isNew.has(p))) return out;
    const ref = 10 * Math.floor(pool.at(-1).t / 10) - 130, nb = Math.trunc((pool[0].t - ref) / 10) + 14, up = new Uint8Array(this.keys.length * nb);
    this.keys.forEach((k, i) => { if (this.sensitive[i]) for (let m = 0; m < nb; m++) up[i * nb + m] = alive(k, ref + 10 * m + 10); });
    while (pool.length >= 3 && out.length < limit) {
      const [q, t0] = this.search(pool, ref, up, nb, isNew), seen = [], left = [];
      let found = null;
      q.forEach((v, k) => { if (v > QMIN / 3) left.push(k); });
      for (const k of left.sort((a, b) => q[b] - q[a] || a - b)) {
        if (seen.length >= 40) break;
        const la = this.la[this.node[k]], lo = this.lo[this.node[k]];
        if (seen.some(([a, b, c]) => Math.abs(t0[k] - a) < 8 && dist(la, lo, b, c) < 90)) continue;
        seen.push([t0[k], la, lo]);
        found = this.refine({ lat: la, lon: lo, depth: this.depths[this.z[k]].z, t0: ref + t0[k], smaj: 18 }, pool, alive, tried);
        if (found && keysOf(found[1]).size < 7) found = this.across(found, pool, alive);
        if (found && keysOf(found[1]).size === 3 && this.ambiguous(found[0], found[1], ref, nb)) found = null;
        if (found) break;
      }
      if (!found) break;
      out.push(found);
      const used = new Set(found[1]);
      pool = pool.filter(p => !used.has(p));
    }
    return out;
  }

  /* İstasyonların (varsa S okuyanların) dizildiği doğrunun öbür yakasındaki yer: iki S−P farkı ikisine de uyar → [enlem, boylam] */
  mirror(s, m) {
    const two = keysOf(m.filter(p => p.ph)), i = [...(two.size > 1 ? two : keysOf(m))].map(k => this.idx.get(k)), kx = 111.32 * Math.cos(s.lat * RAD), x = i.map(k => (this.slon[k] - s.lon) * kx), y = i.map(k => (this.slat[k] - s.lat) * 111.2), mean = v => v.reduce((a, b) => a + b) / v.length, mx = mean(x), my = mean(y);
    const a = Math.atan2(2 * mean(x.map((v, k) => (v - mx) * (y[k] - my))), mean(x.map(v => (v - mx) ** 2)) - mean(y.map(v => (v - my) ** 2))) / 2, off = 2 * (mx * Math.sin(a) - my * Math.cos(a));
    return [s.lat - off * Math.cos(a) / 111.2, s.lon + off * Math.sin(a) / kx];
  }
  /* Az istasyonlu çözüm ile öbür yakadaki ikizinden aramada hangisinin önce çıkacağı rastlantıdır: kanıtı güçlü olan kalır */
  across(found, pool, alive) {
    const [s, m] = found, [lat, lon] = this.mirror(s, m), n = this.doubts.length, other = this.refine({ ...s, lat, lon, smaj: 18 }, pool, alive, new Set());
    this.doubts.length = n;
    return other && this.evidence(other[0], other[1], alive) > this.evidence(s, m, alive) ? other : found;
  }
  /* Aynı kayıtları açıklayan iki konumun kıyası (log olasılık): kesin okumayı açıklamak çok, sönüğü açıklamak az değerlidir; uyumsuzluk ve suskun yakın istasyon eksiltir */
  evidence(s, members, alive) {
    const [up, d] = this.around(s, members, alive), seen = keysOf(members), reach = quantile(members.map(p => d[this.idx.get(p.key)]), 0.75);
    return members.reduce((a, p, j) => { const q = Math.min(Math.max(p.prob, p.snr >= 20 ? 0.9 : 0.3), 0.97), e = s.res[j] / sigma(s.dist[j], p.ph); return a + 2 + Math.log(q / (1 - q)) - 1.75 * Math.log(1 + e * e / 2.5); }, 0) - 0.6 * up.filter(i => !seen.has(this.keys[i]) && d[i] < reach).length;
  }

  /* Üç istasyonlu çözüm: aynı pikleri 60 km'den uzakta neredeyse aynı iyilikte açıklayan başka bir yer var mı? */
  ambiguous(s, members, ref, nb) {
    const [q] = this.search(members, ref, new Uint8Array(this.keys.length * nb), nb, null);
    let near = 0, far = 0;
    q.forEach((v, k) => { const g = this.node[k]; if (Math.hypot((this.la[g] - s.lat) * 111.2, (this.lo[g] - s.lon) * 85) > 60) far = Math.max(far, v); else near = Math.max(near, v); });
    return far > 0.85 * near;
  }

  refine(s, pool, alive, tried) {
    let m = this.witnesses(s, this.match(s, pool, 1.5), alive);
    const q = this.quality(s, m, alive), id = m.map(p => p.id).sort((a, b) => a - b).join(), same = (a, b) => a.length === b.length && a.every(p => b.includes(p));
    this.doubt(s, m, q);
    /* Gürültü adayı pahalı konumlamadan önce elenir: en geniş payla toplanan pikler bile yetmiyorsa konumlayınca da yetmez */
    if (q < QMIN / 2 || tried.has(id) || !this.enough(this.witnesses(s, this.match(s, pool, 4), alive))) return null;
    tried.add(id);
    for (let k = 0; k < 3; k++) {
      if (keysOf(m).size < 3) return null;
      s = this.solve(m, [s.lat, s.lon]);
      const next = this.match(s, pool);
      if (same(next, m)) break;
      m = next;
      if (k === 2) { if (keysOf(m).size < 3) return null; s = this.solve(m, [s.lat, s.lon]); }
    }
    const keep = this.witnesses(s, m, alive);
    if (keep.length < m.length) { if (keysOf(keep).size < 3) return null; s = this.solve(keep, [s.lat, s.lon]); m = keep; }
    const good = this.check(s, m, alive);
    if (good) return [s, m, good];
    this.doubt(s, m, this.quality(s, m, alive));
    return null;
  }

  /* Yakındaki üç istasyonun P'si uyuşuyor ama kanıt yetmiyor: S dalgasıyla yeniden bakmaya değer mi? */
  doubt(s, m, q) {
    const d = m.filter(p => !p.ph).map(p => this.gap(s, this.idx.get(p.key))).sort((a, b) => a - b);
    if (d.length >= 3 && d.length <= 6 && d[2] < 150 && q > QMIN / 3) this.doubts.push([s, m, q]);
  }
}

/* En çok piki aynı 3 saniyeye toplayan düzlem dalga: [sayı, doğu ve kuzey yavaşlığı (s/km), orijinden geçiş anı].
   Yavaş (yerel) dalgalar da denenir ki yakın bir deprem daha iyi uyuyorsa o seçilsin */
function plane(x, y, t) {
  const span = 0.14 * (Math.max(...x.map(Math.abs)) + Math.max(...y.map(Math.abs))), lo = Math.min(...t) - span, h = new Int32Array(Math.trunc((Math.max(...t) + span - lo) / 1.5) + 3);
  let best = [0, 0, 0, 0];
  for (let i = -28; i <= 28; i++) for (let j = -28; j <= 28; j++) if (i * i + j * j <= 784) {
    h.fill(0);
    for (let k = 0; k < t.length; k++) h[Math.trunc((t[k] - 0.005 * (i * x[k] + j * y[k]) - lo) / 1.5)]++;
    for (let b = 0; b < h.length - 1; b++) if (h[b] + h[b + 1] > best[0]) best = [h[b] + h[b + 1], 0.005 * i, 0.005 * j, lo + 1.5 * (b + 1)];
  }
  return best;
}
