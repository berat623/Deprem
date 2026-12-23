/* Bölgesel yüzey dalgalarının tam dalga biçiminden moment tensörü: Mw, derinlik ve fay düzlemleri. Python sürümü ve açıklaması: deprem/moment.py */
import { butter, eigen, quantile, solve, sosfilt } from "./dsp.js";
import { SCALE, T_LEAD, coefficients, density, series, spectra } from "./greens.js";
import { kagan, planes } from "./mechanism.js";
import { MODEL as VELOCITY, interp } from "./ttimes.js";

export const PRE = 90;                                                          // s; kayıtlar oluş zamanından bu kadar önce başlar (1 Hz)
const FMAX = 0.2, LAG = 14, UNIT = 1 / SCALE, GROUP = [0, 0, 1];                // Z ve R birlikte, T ayrı kayar
/* büyüklük üst sınırı, süzgeç bandı (Hz), kullanılacak uzaklıklar (km) */
export const BANDS = [[3.8, .05, .11, 20, 200], [4.3, .04, .09, 30, 260], [5.0, .03, .08, 50, 400], [5.8, .02, .06, 80, 600], [6.8, .015, .045, 120, 900], [11, .008, .03, 200, 1200]];
const DEPTHS = [2, 4, 6, 8, 10, 12, 14, 17, 20, 24, 28, 33, 38, 45, 55, 70, 90, 110, 140, 170];
const TOPS = [0, 2, 5, 10, 15, 20, 25, 30, 39, 60, 90, 130, 170, 210];          // konum modelinin Green fonksiyonları için ince katmanları
export const LAYERS = TOPS.map((z, i) => { const m = (z + (TOPS[i + 1] ?? 250)) / 2, vp = interp(VELOCITY, m, 1); return [z, vp, interp(VELOCITY, m, 2), density(vp)]; });

/* Yakından uzağa, her 45°'lik dilimden en çok 6 istasyon */
function select(records, f0, d0, d1) {
  const count = {};
  return [...records].sort((a, b) => a.dist - b.dist).filter(r => {
    const s = Math.floor(r.az / 45), good = d0 <= r.dist && r.dist <= d1 && r.T0 * f0 >= 0.55 && r.ok[0] && r.end >= r.dist / 2.6 + 15 && (count[s] ?? 0) < 6;
    if (good) count[s] = (count[s] ?? 0) + 1;
    return good;
  });
}
const sum = a => { let s = 0; for (const v of a) s += v; return s; };
function* rng(seed = 1) { for (;;) { seed = seed * 48271 % 2147483647; yield seed / 2147483647; } }

/* records: [{ key, dist, az, x: [Z, R, T] (m/s, 1 Hz, oluş zamanı − PRE'den başlar), ok, T0, end }]. Güvenilir çözüm yoksa null.
   Üreteç: hesap dilimleri arasında durur. */
export function* invert(records, depth, mag) {
  const [, f0, f1, d0, d1] = BANDS.find(b => mag < b[0]), rs = select(records, f0, d0, d1), ns = rs.length;
  if (ns < 3) return null;
  const dist = rs.map(r => r.dist), az = rs.map(r => r.az), depths = DEPTHS.filter(z => z <= Math.max(45, depth + 40) && z >= depth - 45), nd = depths.length;
  const nt = Math.ceil((Math.max(...dist) / 2.3 + 45 + T_LEAD) / 32) * 32, sos = butter(4, [f0, f1], 1), nl = 2 * LAG + 1;
  const spec = yield* spectra(LAYERS, depths, dist, { nt, fmax: Math.min(FMAX, 2.5 * f1) });

  const data = [], noise = [], span = [], C = [];                               // C[s][c][kayma]: gözlenen enerji
  rs.forEach((r, i) => {
    const x = r.x.map(v => { const m = sum(v.subarray(0, 30)) / 30; return sosfilt(sos, v.map(a => a - m)); });
    noise.push(x.map(v => sum(v.subarray(30, PRE - 5).map(a => a * a)) / (PRE - 35)));
    data.push(x.map(v => { const y = new Float64Array(nt + 2 * LAG); y.set(v.subarray(PRE - T_LEAD - LAG).subarray(0, y.length)); return y; }));
    span.push([Math.max(0, T_LEAD + Math.trunc(r.dist / 8) - 5), Math.min(nt, T_LEAD + Math.trunc(Math.min(r.dist / 2.3 + 25, r.end - LAG)))]);
    C.push(data[i].map(v => Float64Array.from({ length: nl }, (_, l) => { let s = 0; for (let t = span[i][0]; t < span[i][1]; t++) s += v[l + t] ** 2; return s; })));
  });
  /* Bir derinlik ve istasyon için G[bileşen][bilinmeyen]: 5 bağımsız moment bileşeninin (hacim değişimsiz) kayıtları */
  const coef = az.map(a => coefficients(a).map(g => g.map(([xx, yy, zz, xy, xz, yz]) => [xx - zz, yy - zz, xy, xz, yz])));
  const loss = rs.map(r => r.T0 * f0 < 4 ? butter(2, 1 / r.T0, 1) : null);      // sensörün uzun periyot kaybı sentetiğe de uygulanır
  function green(d, s) {
    const g = series(spec, d, s).map(y => { y = sosfilt(sos, y); return loss[s] ? sosfilt(loss[s], y) : y; });
    return coef[s].map(k => [0, 1, 2, 3, 4].map(p => { const y = new Float64Array(nt); k.forEach((q, i) => { if (q[p]) for (let t = 0; t < nt; t++) y[t] += q[p] * g[i][t]; }); return y; }));
  }
  const A = [], B = [];                                                         // [d][s][c]: 25 ve (kayma × 5) iç çarpım
  for (let d = 0; d < nd; d++) {
    A.push([]); B.push([]);
    for (let s = 0; s < ns; s++) {
      const G = green(d, s), [t0, t1] = span[s];
      A[d].push(G.map(g => { const a = new Float64Array(25); for (let p = 0; p < 5; p++) for (let q = p; q < 5; q++) { let v = 0; const x = g[p], y = g[q]; for (let t = t0; t < t1; t++) v += x[t] * y[t]; a[5 * p + q] = a[5 * q + p] = v; } return a; }));
      B[d].push(G.map((g, c) => { const b = new Float64Array(5 * nl), y = data[s][c]; for (let l = 0; l < nl; l++) for (let p = 0; p < 5; p++) { let v = 0; const x = g[p]; for (let t = t0; t < t1; t++) v += x[t] * y[l + t]; b[5 * l + p] = v; } return b; }));
      if (s % 8 === 7) yield;
    }
    yield;
  }
  const length = span.map(([a, b]) => Math.max(b - a, 1)), power = C.map((c, s) => (c[0][LAG] + c[1][LAG] + c[2][LAG]) / length[s]);
  /* Genliği uzaklığa göre beklenenden 4 kattan çok sapan istasyon (yanlış kazanç, arızalı sensör) hiç kullanılmaz */
  let expect = power.map((p, s) => Math.log10(Math.max(p, 1e-30) * dist[s] ** 2));
  const mid = quantile(expect, 0.5);
  expect = expect.map(v => v - mid);
  const W = rs.map((r, s) => r.ok.map((ok, c) => power[s] < 1.7 * sum(noise[s]) || Math.abs(expect[s]) > 1.2 ? 0 :
    (ok ? 1 : 0) / (noise[s][c] * length[s] + 0.12 * length[s] * power[s] * 10 ** Math.max(0, -expect[s]) + 1e-30)));                          // düğüm yönündeki zayıf kayıt aşırı ağırlık almasın
  const cent = Math.min(6, 10 ** ((mag - 5) / 2)), limit = dist.map(d => Math.min(1.5 + 0.015 * d, 0.3 / Math.sqrt(f0 * f1)));                  // yarım periyottan az: işaret dönmesin

  /* Verilen kaymalar ve ağırlıklarla 5 bilinmeyen */
  function best(d, lag, w) {
    const a = Array.from({ length: 5 }, () => [0, 0, 0, 0, 0]), b = [0, 0, 0, 0, 0];
    for (let s = 0; s < ns; s++) for (let c = 0; c < 3; c++) if (w[s][c]) {
      const Q = A[d][s][c], R = B[d][s][c], l = 5 * (lag[s][GROUP[c]] + LAG), v = w[s][c];
      for (let p = 0; p < 5; p++) { b[p] += v * R[l + p]; for (let q = 0; q < 5; q++) a[p][q] += v * Q[5 * p + q]; }
    }
    const tr = a.reduce((s, r, i) => s + r[i], 0);
    a.forEach((r, i) => { r[i] += 1e-6 * tr + 1e-30; });
    return solve(a, b);
  }
  /* Bir bileşenin l kaymasındaki artık enerjisi */
  function left(d, s, c, l, p) {
    const Q = A[d][s][c], R = B[d][s][c];
    let e = C[s][c][l];
    for (let i = 0; i < 5; i++) { e -= 2 * R[5 * l + i] * p[i]; for (let j = 0; j < 5; j++) e += p[i] * Q[5 * i + j] * p[j]; }
    return e;
  }
  const misfit = (d, lag, p, s) => { let e = 0; for (let c = 0; c < 3; c++) if (W[s][c]) e += W[s][c] * left(d, s, c, lag[s][GROUP[c]] + LAG, p); return e; };

  let sols, k, fit;
  for (let round = 0; round < 5; round++) {
    if (W.filter(w => sum(w) > 0).length < 3) return null;
    const total = C.map((c, s) => sum(c.map((v, i) => v[LAG] * W[s][i])));
    sols = [];
    for (let d = 0; d < nd; d++) {
      let base = 0, low = Infinity;
      for (let s = -Math.ceil(2 + cent); s <= Math.ceil(2 + 2 * cent); s++) {   // ortak kayma: oluş zamanı ve kaynak süresi
        const lag = rs.map(() => [s, s]), p = best(d, lag, W), cost = sum(rs.map((_, i) => misfit(d, lag, p, i)));
        if (cost < low) { low = cost; base = s; }
      }
      let lag = rs.map(() => [base, base]), w = W, p;
      for (let it = 0; it < 6; it++) {
        p = best(d, lag, w);
        lag = rs.map((_, s) => [0, 1].map(g => {
          let at = 0, min = Infinity;
          for (let l = 0; l < nl; l++) if (Math.abs(l - LAG - base) <= limit[s]) { let e = 0; for (let c = 0; c < 3; c++) if (GROUP[c] === g && W[s][c]) e += W[s][c] * left(d, s, c, l, p); if (e < min) { min = e; at = l; } }
          return at - LAG;
        }));
        w = W.map((v, s) => { const r = Math.max(0.3, Math.sqrt(Math.max(0, misfit(d, lag, p, s)) / Math.max(total[s], 1e-30))); return v.map(x => x / r); });          // L1: aykırı istasyonun etkisi azalır
      }
      p = best(d, lag, w);
      const e = rs.map((_, s) => misfit(d, lag, p, s));
      sols.push({ p, lag, w, e, vr: 1 - sum(e) / sum(total) });
    }
    yield;
    k = sols.reduce((b, s, d) => s.vr > sols[b].vr ? d : b, 0);
    fit = sols[k].e.map((e, s) => 1 - e / Math.max(total[s], 1e-30));
    const on = fit.map((_, s) => s).filter(s => sum(W[s]) > 0), bad = on.filter(s => fit[s] < 0.2);
    if (!bad.length) break;
    const cut = Math.max(0.1, on.map(s => fit[s]).sort((a, b) => a - b)[Math.max(0, Math.trunc(bad.length * 0.6))]);
    for (const s of bad) if (fit[s] <= cut) W[s] = [0, 0, 0];
  }
  const live = rs.map((_, s) => s).filter(s => sum(W[s]) > 0), { p, lag, w, vr } = sols[k];
  if (live.length < 3 || vr < 0.3) return null;

  const full = q => [[q[0], q[2], q[3]], [q[2], q[1], q[4]], [q[3], q[4], -q[0] - q[1]]].map(r => r.map(v => v * UNIT)), m = full(p), [lam] = eigen(m), [plane1, plane2] = planes(m);
  const draw = rng(), angles = [];
  for (let n = 0; n < 60; n++) {                                                // istasyonları yeniden örnekle
    const times = rs.map(() => 0);
    live.forEach(() => { times[live[Math.floor(draw.next().value * live.length)]]++; });
    if (times.filter(v => v).length >= 3) angles.push(kagan(plane1, planes(full(best(k, lag, w.map((v, s) => v.map(x => x * times[s])))))[0]));
  }
  const spread = angles.length ? Math.sqrt(sum(angles.map(a => a * a)) / angles.length) : 90, ring = live.map(s => az[s]).sort((a, b) => a - b), gap = Math.max(...ring.map((a, i) => (ring[i + 1] ?? ring[0] + 360) - a)), n = live.length;
  const rank = Math.max(vr >= .6 ? 0 : vr >= .5 ? 1 : vr >= .4 ? 2 : 3, spread <= 12 ? 0 : spread <= 20 ? 1 : spread <= 35 ? 2 : 3, n >= 8 ? 0 : n >= 5 ? 1 : 2, gap <= 150 ? 0 : gap <= 220 ? 1 : 2);
  const fits = live.slice(0, 16).map(s => {
    const G = green(k, s), [a, b] = span[s];
    return { key: rs[s].key, d: dist[s], az: az[s], vr: 100 * fit[s], lag: lag[s], data: data[s].map((y, c) => y.slice(a + lag[s][GROUP[c]] + LAG, b - 1 + lag[s][GROUP[c]] + LAG)), syn: G.map(g => Float64Array.from({ length: b - 1 - a }, (_, t) => g.reduce((v, x, i) => v + x[a + t] * p[i], 0))) };
  });
  return { plane1, plane2, m, mw: (Math.log10((lam[2] - lam[0]) / 2) - 9.1) / 1.5, depth: depths[k], dc: 100 * (1 - 2 * Math.abs(lam[1]) / Math.max(...lam.map(Math.abs))), vr: 100 * vr, shift: quantile(live.flatMap(s => lag[s]), 0.5),
    spread, quality: "ABCD"[rank], used: live.map(s => rs[s].key), gap, curve: depths.map((z, d) => [z, 100 * sols[d].vr]), fits };
}
