/* Odak konumu: aykırı değere dayanıklı (Student-t) olasılık üzerinde daralan ızgara araması ve belirsizlik. Python sürümü: deprem/locate.py */
import { RAD, arc, azimuth, dist, meridian, parallel } from "./geo.js";
import { P, PG, S, SG, at, lookup, row, takeoff } from "./ttimes.js";

const NU = 2.5, Z0 = [3, 7, 11, 16, 23, 32, 45, 65, 90, 125, 165], DEFAULT_DEPTH = 10;
/* Okuma ve hız modeli belirsizliği (s). dark: yolun bilinmezliği (Learner.path) */
export const sigma = (d, ph, dark = 1) => (ph ? 0.15 + Math.min(0.006 * d, 2.5) : 0.1 + Math.min(0.003 * d, 1.5)) * (1 + 0.7 * dark);

/* Kabuk depremlerinin genel derinlik dağılımı: zayıf ön bilgi (−log olasılık, sabitsiz) */
export const broad = z => { const u = Math.log(Math.max(z, 0.5) / 10); return 0.5 * (u / (u < 0 ? 0.6 : 0.9)) ** 2; };

/* Gözlenen seyahat süresine en yakın faz dalı: [artık, sütun]. Uzakta ilk varış Pn, sonra güçlü Pg; S'de çoğunlukla Sg seçilir */
export function branch(tab, x, z, ph, tt) {
  const [ca, cb] = ph ? [SG, S] : [P, PG], a = tt - lookup(tab, x, z, ca), b = tt - lookup(tab, x, z, cb);
  return x > 120 && Math.abs(b) + 0.7 < Math.abs(a) ? [b, cb] : [a, ca];
}

/* Izgaranın her (konum, derinlik) düğümünde en iyi oluş zamanı ve maliyet (−log olasılık) */
function grid({ la: lats, lo: lons, n: side }, zs, q, tab, deep) {
  const n = q.t.length, nz = zs.length, cost = new Float64Array(lats.length * nz), t0 = new Float64Array(cost.length);
  const par = Array.from({ length: side }, (_, i) => parallel(lats[i * side])), mer = Float64Array.from({ length: side * n }, (_, i) => meridian(q.lo[i % n] - lons[Math.floor(i / n)]));
  const { t: qt, w, ph, sin, cos } = q, x = new Float64Array(n), a = new Float64Array(n), b = new Float64Array(n), r = new Float64Array(n), o = new Int32Array(n), is2 = q.sig.map(s => 1 / (s * s)), wf = w.map((v, j) => v * (NU + 1) * is2[j]), wl = w.map(v => v * (NU + 1) / 2);
  const rows = zs.map(z => [P, SG, PG, S].map(c => row(tab, z, c))), half = w.reduce((s, v) => s + v, 0) / 2;
  const mid = lats.length >> 1, prior = zs.map(deep(lats[mid], lons[mid]));
  for (let j = 0; j < n; j++) o[j] = j;
  for (let h = 0; h < lats.length; h++) {
    const [s1, c1] = par[Math.floor(h / side)], g = (h % side) * n;
    for (let j = 0; j < n; j++) x[j] = arc(s1, c1, sin[j], cos[j], mer[g + j]);
    for (let k = 0; k < nz; k++) {
      const rp = rows[k][0], rsg = rows[k][1], rpg = rows[k][2], rs = rows[k][3];
      let two = false;
      for (let j = 0; j < n; j++) {
        r[j] = a[j] = qt[j] - at(ph[j] ? rsg : rp, x[j]);
        if (x[j] > 120) { b[j] = qt[j] - at(ph[j] ? rs : rpg, x[j]); two = true; } else b[j] = Infinity;
      }
      for (let m = 1; m < n; m++) { const i = o[m], v = r[i]; let p = m; while (p > 0 && r[o[p - 1]] > v) { o[p] = o[p - 1]; p--; } o[p] = i; }    // komşu düğümün sırası neredeyse aynıdır
      let c = 0, t = r[o[n >> 1]], sum = 0;
      for (let m = 0; m < n; m++) if ((c += w[o[m]]) >= half) { t = r[o[m]]; break; }              // ağırlıklı ortanca başlangıcı
      for (let it = 0; it < 4; it++) {
        let num = 0, den = 0;
        for (let j = 0; j < n; j++) {
          let e = a[j] - t;
          if (two) { const e2 = b[j] - t; if (Math.abs(e2) + 0.7 < Math.abs(e)) e = e2; }
          const f = wf[j] / (NU + e * e * is2[j]);
          den += f; num += f * e;
        }
        t += num / den;
      }
      for (let j = 0; j < n; j++) {
        let e = a[j] - t;
        if (two) { const e2 = b[j] - t; if (Math.abs(e2) + 0.7 < Math.abs(e)) e = e2; }
        sum += wl[j] * Math.log(1 + e * e * is2[j] / NU);
      }
      cost[h * nz + k] = sum + prior[k];
      t0[h * nz + k] = t;
    }
  }
  return [cost, t0];
}

const linspace = (a, b, n) => Array.from({ length: n }, (_, i) => a + (b - a) * i / (n - 1));
const depths = (z, span, n, zmax) => [...new Set(linspace(z - span, z + span, n).map(v => Math.min(Math.max(v, 0.5), zmax)))].sort((a, b) => a - b);
function mesh(lat, lon, half, n) {
  const s = linspace(-half, half, n), x = [], y = [];
  for (const v of s) for (const u of s) { y.push(v); x.push(u); }
  const kx = 111.32 * Math.cos(lat * RAD);
  return { n, x, y, la: y.map(v => lat + v / 111.2), lo: x.map(v => lon + v / kx) };
}
const lowest = a => { let k = 0; for (let i = 1; i < a.length; i++) if (a[i] < a[k]) k = i; return k; };

/* picks: [{ la, lo, ph, t, w, dark }]: istasyon konumu, faz (0 = P, 1 = S), varış anı (istasyon düzeltmesi uygulanmış), ağırlık, yolun bilinmezliği. pull(enlem, boylam): yerin, deep(enlem, boylam)(derinlik): derinliğin ön bilgisi (−log olasılık) */
export function locate(picks, tab, start = null, depth = null, zmax = 200, pull = null, deep = () => broad) {
  const n = picks.length, col = k => Float64Array.from(picks, p => p[k]), q = { la: col("la"), lo: col("lo"), ph: col("ph"), t: col("t"), w: col("w"), sin: Float64Array.from(picks, p => parallel(p.la)[0]), cos: Float64Array.from(picks, p => parallel(p.la)[1]), sig: null };
  const ref = Math.min(...q.t);
  for (let j = 0; j < n; j++) q.t[j] -= ref;
  let first = 0;
  const early = j => q.ph[j] ? Infinity : q.t[j];
  for (let j = 1; j < n; j++) if (early(j) < early(first)) first = j;
  const sig = (lat, lon) => Float64Array.from(q.la, (la, j) => sigma(dist(lat, lon, la, q.lo[j]), q.ph[j], picks[j].dark));

  const lean = (cost, m) => { const nz = cost.length / m.la.length; if (pull) m.la.forEach((la, h) => { const c = pull(la, m.lo[h]); for (let k = h * nz; k < (h + 1) * nz; k++) cost[k] += c; }); return cost; };

  function descend(lat, lon, half, fixed) {
    let zs = fixed != null ? [fixed] : Z0.filter(z => z <= zmax), z = zs[0], low = Infinity;
    q.sig = sig(lat, lon).map(s => 1.5 * s);
    for (let k = 1; half > 0.6; k++) {
      const m = mesh(lat, lon, half, 15), cost = lean(grid(m, zs, q, tab, deep)[0], m), i = lowest(cost), h = Math.floor(i / zs.length);
      const edge = Math.abs(m.la[h] - lat) * 111.2 > 0.95 * half || Math.abs(m.lo[h] - lon) * 111.32 * Math.cos(lat * RAD) > 0.95 * half;
      [lat, lon, z, low] = [m.la[h], m.lo[h], zs[i % zs.length], cost[i]];
      if (!(edge && k < 12)) half *= 0.42;                                      // en iyi düğüm kenardaysa daraltma, kaydır
      q.sig = sig(lat, lon);
      if (fixed == null && half < 60) zs = depths(z, Math.max(1.2, half * 0.8), 9, zmax);
    }
    return { score: low + q.sig.reduce((s, v, j) => s + q.w[j] * Math.log(v), 0), lat, lon, z, sig: q.sig };      // log σ: uzak kaynak, belirsizliği büyük diye daha iyi görünmesin
  }
  const from = start ?? [q.la[first], q.lo[first]];
  let best = null;                                                              // kaba ızgara yakındaki dar çukuru atlayabilir: başlangıcın çevresi ayrıca ince aranır
  for (const half of start ? [120, 40] : [300]) { const d = descend(...from, half, depth); if (!best || d.score < best.score) best = d; }
  q.sig = best.sig;

  let half = 6, m, zz, cost, t0, ph, pz;                                        // belirsizlik: olasılığın sığdığı genişlikte, yalnız okumalardan
  for (let k = 0; k < 7; k++) {
    m = mesh(best.lat, best.lon, half, 17);
    zz = depth != null ? [best.z] : depths(best.z, 1.5 * half, 15, zmax);
    [cost, t0] = grid(m, zz, q, tab, deep);
    const low = cost[lowest(cost)];
    ph = new Float64Array(m.x.length); pz = new Float64Array(zz.length);
    cost.forEach((c, i) => { const p = Math.exp(low - c); ph[Math.floor(i / zz.length)] += p; pz[i % zz.length] += p; });
    const sum = ph.reduce((a, b) => a + b), top = Math.max(...ph), border = ph.reduce((s, p, i) => s + (Math.max(Math.abs(m.x[i]), Math.abs(m.y[i])) > 0.99 * half ? p : 0), 0) / sum;
    if (border > 0.02 && half < 200) half *= 2;
    else if (ph.filter(p => p > 0.05 * top).length < 9 && half > 1) half /= 2.5;
    else break;
  }
  const mean = (p, v) => { let a = 0, b = 0; for (let i = 0; i < p.length; i++) { a += p[i] * v(i); b += p[i]; } return a / b; };
  const mx = mean(ph, i => m.x[i]), my = mean(ph, i => m.y[i]), mz = mean(pz, i => zz[i]), cell = (2 * half / 16) ** 2 / 12;
  const cxx = mean(ph, i => (m.x[i] - mx) ** 2) + cell, cyy = mean(ph, i => (m.y[i] - my) ** 2) + cell, cxy = mean(ph, i => (m.x[i] - mx) * (m.y[i] - my));
  const zerr = Math.sqrt(mean(pz, i => (zz[i] - mz) ** 2)), mid = (cxx + cyy) / 2, dev = Math.hypot((cxx - cyy) / 2, cxy), turn = Math.atan2(2 * cxy, cxx - cyy) / 2;
  if (depth == null && zerr > 9 && best.z < 45 && descend(best.lat, best.lon, 120, DEFAULT_DEPTH).score < best.score + 3)       // derinliği veri belirlemiyor
    return locate(picks, tab, [best.lat, best.lon], DEFAULT_DEPTH, zmax, pull, deep);
  const i = lowest(lean(cost, m)), h = Math.floor(i / zz.length), lat = m.la[h], lon = m.lo[h], z = zz[i % zz.length], o = t0[i], sg = best.sig;
  const d = Float64Array.from(q.la, (la, j) => dist(lat, lon, la, q.lo[j])), az = Float64Array.from(q.la, (la, j) => azimuth(lat, lon, la, q.lo[j]));
  const res = new Float64Array(n), toff = new Float64Array(n), good = [];
  for (let j = 0; j < n; j++) {
    const [r, c] = branch(tab, d[j], z, q.ph[j], q.t[j] - o);
    res[j] = r;
    toff[j] = takeoff(tab, d[j], z, c);
    if (Math.abs(r) < 4 * sg[j]) good.push(j);
  }
  const rays = [...new Set(good.map(j => Math.round(az[j] * 10) / 10))].sort((a, b) => a - b);
  if (!rays.length) rays.push(0);
  const wt = j => q.w[j] / sg[j] ** 2, total = good.reduce((s, j) => s + wt(j), 0);
  return { lat, lon, depth: z, t0: ref + o, rms: good.length ? Math.sqrt(good.reduce((s, j) => s + res[j] ** 2 * wt(j), 0) / total) : 99,
    smaj: Math.sqrt(4.605 * (mid + dev)), smin: Math.sqrt(4.605 * Math.max(0, mid - dev)), saz: (90 - turn / RAD + 360) % 180, zerr, fixed: depth != null,      // %90 güven elipsi; derinlik belirsizliği 1 sigma
    gap: Math.max(...rays.map((v, k) => (rays[k + 1] ?? rays[0] + 360) - v)), dmin: good.length ? Math.min(...good.map(j => d[j])) : 999, res, dist: d, az, toff };
}
