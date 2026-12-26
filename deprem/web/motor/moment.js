/* Bölgesel yüzey dalgalarının tam dalga biçiminden moment tensörü: Mw, derinlik ve fay düzlemleri. Python sürümü ve açıklaması: deprem/moment.py */
import { butter, eigen, quantile, solve, sosfilt } from "./dsp.js";
import { RAD } from "./geo.js";
import { SCALE, T_LEAD, coefficients, density, series, spectra } from "./greens.js";
import { TENSORS, TRIALS, kagan, planes } from "./mechanism.js";
import { MODEL as VELOCITY, interp } from "./ttimes.js";

export const PRE = 90;                                                          // s; kayıtlar oluş zamanından bu kadar önce başlar (1 Hz)
const DOF = 2.7, FLOOR = 0.15;                                                  // bir bileşenin bağımsız ölçüm sayısı; en iyi düzlemde bile açıklanamayan pay (yapı modeli)
const FMAX = 0.2, LAG = 14, UNIT = 1 / SCALE, GROUP = [0, 0, 1];                // Z ve R birlikte, T ayrı kayar
/* büyüklük üst sınırı, süzgeç bandı (Hz), kullanılacak uzaklıklar (km) */
export const BANDS = [[3.8, .08, .16, 10, 150], [4.3, .04, .09, 30, 260], [5.0, .03, .08, 50, 400], [5.8, .02, .06, 80, 600], [6.25, .015, .045, 120, 900], [7.3, .008, .03, 200, 1200], [11, .005, .012, 200, 1200]];
/* Bu büyüklükten sonra kırık bir nokta sayılmaz: süresi sentetik kayda katılır, ağırlık merkezinin yeri ve zamanı da aranır. 2020 Sisam ve Elazığ, 2023 Kahramanmaraş ve Hatay depremlerinde denendi */
export const GREAT = 6.25;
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
/* Yarı süresi h olan üçgen kaynağın kaydı: iki kez ortalı kayan ortalama */
function smooth(y, h) {
  const n = y.length, m = h >> 1, k = 2 * m + 1;
  for (let round = 0; round < 2; round++) { const c = new Float64Array(n + 1); for (let i = 0; i < n; i++) c[i + 1] = c[i] + y[i]; y = y.map((_, i) => (c[Math.min(n, i + m + 1)] - c[Math.max(0, i - m)]) / k); }
  return y;
}
function* rng(seed = 1) { for (;;) { seed = seed * 48271 % 2147483647; yield seed / 2147483647; } }

/* records: [{ key, dist, az, x: [Z, R, T] (m/s, 1 Hz, oluş zamanı − PRE'den başlar), ok, T0, end }].
   { mt, wave }: moment tensörü ya da null; A ya da B nitelikli değilse wave.fit: her denenen düzlemin wave.n istasyonun dalga biçimine uyumu (firstMotion yönlerle birleştirir).
   Üreteç: hesap dilimleri arasında durur. */
export function* invert(records, depth, mag, zerr = 3) {
  const [, f0, f1, d0, d1] = BANDS.find(b => mag < b[0]), rs = select(records, f0, d0, d1), ns = rs.length;
  if (ns < 2) return {};
  const dist = rs.map(r => r.dist), az = rs.map(r => r.az), depths = DEPTHS.filter(z => z <= Math.max(45, depth + 40) && z >= depth - 45), nd = depths.length;
  const nt = Math.ceil((Math.max(...dist) / 2.3 + 45 + T_LEAD) / 32) * 32, sos = butter(4, [f0, f1], 1);
  const great = mag >= GREAT, back = great ? 50 : LAG, ahead = great ? 110 : LAG, nl = back + ahead + 1, half = Math.round(1.05e-8 * 10 ** (0.5 * mag + 5.37));         // s; kayma aralığı ve kırılmanın yarı süresi (Küresel CMT'nin bağıntısı)
  const spec = yield* spectra(LAYERS, depths, dist, { nt, fmax: Math.min(FMAX, 2.5 * f1) });

  const data = [], noise = [], span = [], C = [];                               // C[s][c][kayma]: gözlenen enerji
  rs.forEach((r, i) => {
    const x = r.x.map(v => { const m = sum(v.subarray(0, 30)) / 30; return sosfilt(sos, v.map(a => a - m)); });
    noise.push(x.map(v => sum(v.subarray(30, PRE - 5).map(a => a * a)) / (PRE - 35)));
    data.push(x.map(v => { const y = new Float64Array(nt + back + ahead); y.set(v.subarray(PRE - T_LEAD - back).subarray(0, y.length)); return y; }));
    span.push([Math.max(0, T_LEAD + Math.trunc(r.dist / 8) - 5), Math.min(nt, T_LEAD + Math.trunc(Math.min(r.dist / 2.3 + 25, r.end - (great ? 60 : LAG))))]);
    C.push(data[i].map(v => Float64Array.from({ length: nl }, (_, l) => { let s = 0; for (let t = span[i][0]; t < span[i][1]; t++) s += v[l + t] ** 2; return s; })));
  });
  /* Bir derinlik ve istasyon için G[bileşen][bilinmeyen]: 5 bağımsız moment bileşeninin (hacim değişimsiz) kayıtları */
  const coef = az.map(a => coefficients(a).map(g => g.map(([xx, yy, zz, xy, xz, yz]) => [xx - zz, yy - zz, xy, xz, yz])));
  const loss = rs.map(r => r.T0 * f0 < 4 ? butter(2, 1 / r.T0, 1) : null);      // sensörün uzun periyot kaybı sentetiğe de uygulanır
  function green(d, s) {
    const g = series(spec, d, s).map(y => { y = sosfilt(sos, y); if (loss[s]) y = sosfilt(loss[s], y); return great ? smooth(y, half) : y; });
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
  const length = span.map(([a, b]) => Math.max(b - a, 1)), power = C.map((c, s) => (c[0][back] + c[1][back] + c[2][back]) / length[s]);
  /* Genliği uzaklığa göre beklenenden 4 kattan çok sapan istasyon (yanlış kazanç, arızalı sensör) hiç kullanılmaz */
  let expect = power.map((p, s) => Math.log10(Math.max(p, 1e-30) * dist[s] ** 2));
  const mid = quantile(expect, 0.5);
  expect = expect.map(v => v - mid);
  const W = rs.map((r, s) => r.ok.map((ok, c) => power[s] < 1.7 * sum(noise[s]) || Math.abs(expect[s]) > 1.2 ? 0 :
    (ok ? 1 : 0) / (noise[s][c] * length[s] + 0.12 * length[s] * power[s] * 10 ** Math.max(0, -expect[s]) + 1e-30))), W0 = [...W];               // düğüm yönündeki zayıf kayıt aşırı ağırlık almasın
  const cent = Math.min(6, 10 ** ((mag - 5) / 2)), limit = dist.map(d => Math.min(1.5 + 0.015 * d, 0.3 / Math.sqrt(f0 * f1)));                  // yarım periyottan az: işaret dönmesin

  /* Verilen kaymalar ve ağırlıklarla 5 bilinmeyen */
  function best(d, lag, w) {
    const a = Array.from({ length: 5 }, () => [0, 0, 0, 0, 0]), b = [0, 0, 0, 0, 0];
    for (let s = 0; s < ns; s++) for (let c = 0; c < 3; c++) if (w[s][c]) {
      const Q = A[d][s][c], R = B[d][s][c], l = 5 * (lag[s][GROUP[c]] + back), v = w[s][c];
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
  const misfit = (d, lag, p, s) => { let e = 0; for (let c = 0; c < 3; c++) if (W[s][c]) e += W[s][c] * left(d, s, c, lag[s][GROUP[c]] + back, p); return e; };

  /* Denenen her düzlemin uyumu: moment bütün istasyonlarda ortak, her istasyonun Z–R ve T kaymaları serbest. Bir istasyonun katkısı, açıklanamayan enerji payının günlüğüdür: bozuk istasyon hiçbir düzlemi ötekine yeğletmez.
     Derinlikler, konumun derinliğine yakınlıklarıyla ağırlıklı toplanır; moment, yerel büyüklükten çok sapamaz */
  function* grid() {
    const on = rs.map((_, s) => s).filter(s => sum(W0[s]) > 0).slice(0, 12), out = new Float64Array(TRIALS).fill(-Infinity), mu0 = 10 ** (1.5 * mag + 9.1) / UNIT;
    if (on.length < 2) return null;
    const lim = on.map(s => Math.floor(limit[s] + cent)), total = on.map(s => Math.max(1e-30, sum(W0[s].map((w, c) => w * C[s][c][LAG])))), dof = on.map(s => DOF / 2 * W0[s].filter(w => w).length), a = new Float64Array(on.length * 3), b = on.map((s, i) => [0, 1, 2].map(() => new Float64Array(2 * lim[i] + 1))), q = new Float64Array(5);
    for (let d = 0; d < nd; d++) {
      const prior = -0.5 * ((depths[d] - depth) / Math.hypot(zerr, 5)) ** 2;
      if (prior < -4 && depths.some(z => Math.abs(z - depth) < Math.abs(depths[d] - depth))) continue;
      for (let n = 0; n < TRIALS; n++) {
        q[0] = TENSORS[6 * n]; q[1] = TENSORS[6 * n + 1]; q[2] = TENSORS[6 * n + 3]; q[3] = TENSORS[6 * n + 4]; q[4] = TENSORS[6 * n + 5];
        for (let i = 0; i < on.length; i++) for (let c = 0; c < 3; c++) if (W0[on[i]][c]) {
          const Q = A[d][on[i]][c], R = B[d][on[i]][c], y = b[i][c];
          let v = 0;
          for (let j = 0; j < 5; j++) { v += Q[6 * j] * q[j] * q[j]; for (let m = j + 1; m < 5; m++) v += 2 * Q[5 * j + m] * q[j] * q[m]; }
          a[3 * i + c] = v;
          for (let l = 0, p = 5 * (LAG - lim[i]); l < y.length; l++, p += 5) y[l] = R[p] * q[0] + R[p + 1] * q[1] + R[p + 2] * q[2] + R[p + 3] * q[3] + R[p + 4] * q[4];
        }
        let mu = mu0, score = 0;
        for (let round = 0; round < 3; round++) {
          let num = 0, den = 0;
          score = prior;
          for (let i = 0; i < on.length; i++) {
            const s = on[i], w = W0[s];
            let left = 0, up = 0, down = 0;
            for (let g = 0; g < 2; g++) {
              let low = Infinity, at = 0;
              for (let l = 0; l < b[i][0].length; l++) { let v = 0; for (let c = g ? 2 : 0; c < (g ? 3 : 2); c++) if (w[c]) v += w[c] * (C[s][c][l - lim[i] + LAG] - 2 * mu * b[i][c][l] + mu * mu * a[3 * i + c]); if (v < low) { low = v; at = l; } }
              left += low;
              for (let c = g ? 2 : 0; c < (g ? 3 : 2); c++) if (w[c]) { up += w[c] * b[i][c][at]; down += w[c] * a[3 * i + c]; }
            }
            const share = Math.max(0, left / total[i]) + FLOOR;
            score -= dof[i] * Math.log(share);
            num += up / (share * total[i]); den += down / (share * total[i]);
          }
          if (round < 2 && num > 0) mu = Math.min(Math.max(num / den, mu0 / 8), mu0 * 8);
        }
        score -= 0.5 * (Math.log10(mu / mu0) / 1.5 / 0.3) ** 2;
        const top = Math.max(out[n], score);
        out[n] = top + Math.log(Math.exp(out[n] - top) + Math.exp(score - top));
        if (n % 2000 === 1999) yield;
      }
    }
    return out;
  }
  const mt = yield* linear();
  if (great || mt && mt.quality < "C") return { mt };
  const fit = yield* grid();
  return { mt, wave: fit && { fit, n: Math.min(12, W0.filter(w => sum(w) > 0).length) } };

  /* Ağırlık merkezinin gecikmesi (s) ile kuzeye ve doğuya uzaklığı (km): kaba ızgara, sonra en iyisinin çevresi. Uzaklık kırığın boyunu (Wells ve Coppersmith), gecikme yarı sürenin üç katını aşmaz */
  function centroid(attempt) {
    const dt = half / 5, dx = (10 ** (0.62 * mag - 2.57) + 20) / 5, ray = az.map(a => [Math.cos(a * RAD) / 3.8, Math.sin(a * RAD) / 3.8]);
    let top = [0, 0, 0];
    const place = (t, x, y) => { if (attempt(ray.map(([c, s]) => Math.min(ahead, Math.max(-back, Math.round(t - x * c - y * s)))))) top = [t, x, y]; };
    for (let i = 0; i < 16; i++) for (let j = -5; j < 6; j++) for (let n = -5; n < 6; n++) { const r = Math.hypot(j, n); if (r <= 5 && r * dx < 5 * i * dt + 30) place(i * dt, j * dx, n * dx); }
    for (const f of [1, 0.5]) { const [t, x, y] = top; for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (let n = -1; n < 2; n++) place(t + i * f * dt, x + j * f * dx, y + n * f * dx); }
  }

  function* linear() {
  let sols, k, fit;
  for (let round = 0; round < 5; round++) {
    if (W.filter(w => sum(w) > 0).length < 3) return null;
    const total = C.map((c, s) => sum(c.map((v, i) => v[back] * W[s][i])));
    sols = [];
    for (let d = 0; d < nd; d++) {
      let base, low = Infinity;                                                 // istasyonların başlangıç kaymaları
      const attempt = at => { const lag = at.map(s => [s, s]), p = best(d, lag, W), cost = sum(rs.map((_, i) => misfit(d, lag, p, i))); if (cost < low) { low = cost; base = at; return true; } };
      if (great) { centroid(attempt); yield; }
      else for (let s = -Math.ceil(2 + cent); s <= Math.ceil(2 + 2 * cent); s++) attempt(rs.map(() => s));                            // ortak kayma: oluş zamanı ve kaynak süresi
      let lag = base.map(b => [b, b]), w = W, p;
      for (let it = 0; it < 6; it++) {
        p = best(d, lag, w);
        lag = rs.map((_, s) => [0, 1].map(g => {
          let at = 0, min = Infinity;
          for (let l = 0; l < nl; l++) if (Math.abs(l - back - base[s]) <= limit[s]) { let e = 0; for (let c = 0; c < 3; c++) if (GROUP[c] === g && W[s][c]) e += W[s][c] * left(d, s, c, l, p); if (e < min) { min = e; at = l; } }
          return at - back;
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
  const spread = angles.length ? Math.sqrt(sum(angles.map(a => a * a)) / angles.length) : 90, ring = live.map(s => az[s]).sort((a, b) => a - b), gap = Math.max(...ring.map((a, i) => (ring[i + 1] ?? ring[0] + 360) - a)), n = live.length, shift = quantile(live.flatMap(s => lag[s]), 0.5);
  const rank = Math.max(vr >= .6 ? 0 : vr >= .5 ? 1 : vr >= .4 ? 2 : 3, spread <= 12 ? 0 : spread <= 20 ? 1 : spread <= 35 ? 2 : 3, n >= 8 ? 0 : n >= 5 ? 1 : 2, gap <= 150 ? 0 : gap <= 220 ? 1 : great ? 3 : 2, great && shift < 0 ? 3 : 0);                 // büyük depremde istasyonlar bir yandaysa düzlem 50–70°, kırık başlamadan bitmiş görünüyorsa 96° yanılıyor
  const fits = live.slice(0, 16).map(s => {
    const G = green(k, s), [a, b] = span[s];
    return { key: rs[s].key, d: dist[s], az: az[s], vr: 100 * fit[s], lag: lag[s], data: data[s].map((y, c) => y.slice(a + lag[s][GROUP[c]] + back, b - 1 + lag[s][GROUP[c]] + back)), syn: G.map(g => Float64Array.from({ length: b - 1 - a }, (_, t) => g.reduce((v, x, i) => v + x[a + t] * p[i], 0))) };
  });
  return { plane1, plane2, m, mw: (Math.log10((lam[2] - lam[0]) / 2) - 9.1) / 1.5, depth: depths[k], dc: 100 * (1 - 2 * Math.abs(lam[1]) / Math.max(...lam.map(Math.abs))), vr: 100 * vr, shift,
    spread, quality: "ABCD"[rank], used: live.map(s => rs[s].key), gap, curve: depths.map((z, d) => [z, 100 * sols[d].vr]), fits };
  }
}
