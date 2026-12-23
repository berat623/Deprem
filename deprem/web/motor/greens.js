/* Yatay katmanlı ortamda moment tensör kaynağının yüzey hareketi (yansıtırlık + ayrık dalga sayısı). Python sürümü ve açıklaması: deprem/greens.py
   Karmaşık sayılar dizilerde (gerçek, sanal) çiftleridir; işlem fonksiyonları çift numarasıyla çalışır. */
import { RAD } from "./geo.js";

export const ZA = 0, ZB = 1, ZC = 2, ZD = 3, RA = 4, RB = 5, RC = 6, RD = 7, TC = 8, TD = 9;     // A: Mzz, B: Mxx=Myy, C: Mxz (azimut 0), D: Mxx=-Myy
export const SCALE = 1e-15, T_LEAD = 20;                                        // s; çıktı oluş zamanından bu kadar önce başlar
export const density = v => 1.6612 * v - 0.4721 * v ** 2 + 0.0671 * v ** 3 - 0.0043 * v ** 4 + 0.000106 * v ** 5;         // Brocher (2005), g/cm³

/* Bessel J0 ve J1: küçük x'te kuvvet serisi, büyükte Hankel açılımı (1e-10) */
export function bessel(x) {
  if (x < 12) {
    const q = -x * x / 4;
    let t = 1, a = 1, b = 1;
    for (let k = 1; k < 60; k++) { t *= q / (k * k); a += t; b += t / (k + 1); if (Math.abs(t) < 1e-17) break; }
    return [a, b * x / 2];
  }
  return [0, 1].map(n => {
    let p = 1, q = 0, t = 1;
    for (let k = 1; k < 24; k++) {
      const next = t * (4 * n * n - (2 * k - 1) ** 2) / (k * 8 * x);
      if (Math.abs(next) > Math.abs(t)) break;
      t = next;
      if (k % 2) q += k % 4 === 1 ? t : -t; else p += k % 4 === 2 ? -t : t;
    }
    const c = x - n * Math.PI / 2 - Math.PI / 4;
    return Math.sqrt(2 / (Math.PI * x)) * (p * Math.cos(c) - q * Math.sin(c));
  });
}

/* Çalışma belleği M'nin çiftleri üzerinde işlemler */
const M = new Float64Array(2 * 160);
const set = (d, r, i) => { M[2 * d] = r; M[2 * d + 1] = i; };
const mul = (d, a, b) => { const ar = M[2 * a], ai = M[2 * a + 1], br = M[2 * b], bi = M[2 * b + 1]; M[2 * d] = ar * br - ai * bi; M[2 * d + 1] = ar * bi + ai * br; };
const inv = (d, a) => { const r = M[2 * a], i = M[2 * a + 1], q = 1 / (r * r + i * i); M[2 * d] = r * q; M[2 * d + 1] = -i * q; };
/* 2×2 matrisler dört ardışık çifttir: d = a·b (d başka yerde olmalı), d = a⁻¹ */
function mul2(d, a, b) {
  for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
    const p = 2 * (a + 2 * i), q = 2 * (b + j), r = q + 4, o = 2 * (d + 2 * i + j);
    M[o] = M[p] * M[q] - M[p + 1] * M[q + 1] + M[p + 2] * M[r] - M[p + 3] * M[r + 1];
    M[o + 1] = M[p] * M[q + 1] + M[p + 1] * M[q] + M[p + 2] * M[r + 1] + M[p + 3] * M[r];
  }
}
function inv2(d, a) {
  a *= 2;
  const dr = M[a] * M[a + 6] - M[a + 1] * M[a + 7] - M[a + 2] * M[a + 4] + M[a + 3] * M[a + 5], di = M[a] * M[a + 7] + M[a + 1] * M[a + 6] - M[a + 2] * M[a + 5] - M[a + 3] * M[a + 4], q = 1 / (dr * dr + di * di), r = dr * q, i = -di * q;
  const [ar, ai, br, bi, cr, ci, er, ei] = [M[a], M[a + 1], M[a + 2], M[a + 3], M[a + 4], M[a + 5], M[a + 6], M[a + 7]];
  set(d, er * r - ei * i, er * i + ei * r); set(d + 1, -(br * r - bi * i), -(br * i + bi * r)); set(d + 2, -(cr * r - ci * i), -(cr * i + ci * r)); set(d + 3, ar * r - ai * i, ar * i + ai * r);
}

/* Bir katmanın o dalga sayısındaki özellikleri: nu, ga, x, 2μkν, 2μkγ, 1/(2νρω²), 1/(2γρω²) – L dizisinde 14 gerçel sayı */
const NL = 14;
/* (yukarı P, yukarı S, aşağı P, aşağı S) genlikleri w → hareket-gerilme vektörü y */
function state(L, j, k, w, y) {
  j *= NL; w *= 2; y *= 2;
  const nr = L[j], ni = L[j + 1], gr = L[j + 2], gi = L[j + 3], xr = L[j + 4], xi = L[j + 5], pr = L[j + 6], pi = L[j + 7], qr = L[j + 8], qi = L[j + 9];
  const ar = M[w] - M[w + 4], ai = M[w + 1] - M[w + 5], br = M[w] + M[w + 4], bi = M[w + 1] + M[w + 5], cr = M[w + 2] - M[w + 6], ci = M[w + 3] - M[w + 7], er = M[w + 2] + M[w + 6], ei = M[w + 3] + M[w + 7];
  M[y] = nr * ar - ni * ai + k * er; M[y + 1] = nr * ai + ni * ar + k * ei;
  M[y + 2] = k * br + gr * cr - gi * ci; M[y + 3] = k * bi + gr * ci + gi * cr;
  M[y + 4] = xr * br - xi * bi + qr * cr - qi * ci; M[y + 5] = xr * bi + xi * br + qr * ci + qi * cr;
  M[y + 6] = pr * ar - pi * ai + xr * er - xi * ei; M[y + 7] = pr * ai + pi * ar + xr * ei + xi * er;
}
/* Tersi: hareket-gerilme vektörü y → genlikler w */
function waves(L, j, k, y, w) {
  j *= NL; w *= 2; y *= 2;
  const nr = L[j], ni = L[j + 1], gr = L[j + 2], gi = L[j + 3], xr = L[j + 4], xi = L[j + 5], pr = L[j + 6], pi = L[j + 7], qr = L[j + 8], qi = L[j + 9], ar = L[j + 10], ai = L[j + 11], br = L[j + 12], bi = L[j + 13];
  const ur = M[y], ui = M[y + 1], vr = M[y + 2], vi = M[y + 3], rr = M[y + 4], ri = M[y + 5], sr = M[y + 6], si = M[y + 7];
  const nrr = nr * rr - ni * ri, nri = nr * ri + ni * rr, xur = xr * ur - xi * ui, xui = xr * ui + xi * ur, pvr = pr * vr - pi * vi, pvi = pr * vi + pi * vr;
  const gsr = gr * sr - gi * si, gsi = gr * si + gi * sr, xvr = xr * vr - xi * vi, xvi = xr * vi + xi * vr, qur = qr * ur - qi * ui, qui = qr * ui + qi * ur;
  let r = -nrr + k * sr - xur + pvr, i = -nri + k * si - xui + pvi;
  M[w] = ar * r - ai * i; M[w + 1] = ar * i + ai * r;
  r = k * rr - gsr + qur - xvr; i = k * ri - gsi + qui - xvi;
  M[w + 2] = br * r - bi * i; M[w + 3] = br * i + bi * r;
  r = -(nrr + k * sr - xur - pvr); i = -(nri + k * si - xui - pvi);
  M[w + 4] = ar * r - ai * i; M[w + 5] = ar * i + ai * r;
  r = -(k * rr + gsr - qur - xvr); i = -(k * ri + gsi - qui - xvi);
  M[w + 6] = br * r - bi * i; M[w + 7] = br * i + bi * r;
}
/* p, q sütunlarını (2 çiftlik iki genlik) 2×2 matrise dizer: [p0 q0; p1 q1] */
const pack = (d, p, q) => { p *= 2; q *= 2; set(d, M[p], M[p + 1]); set(d + 1, M[q], M[q + 1]); set(d + 2, M[p + 2], M[p + 3]); set(d + 3, M[q + 2], M[q + 3]); };

/* model: [[üst derinlik, Vp, Vs, yoğunluk], …]. Birim basamak momentin yer hızı izgesi; `series` ile zaman kaydına çevrilir.
   Üreteç: her frekanstan sonra durur, böylece uzun hesap başka işleri bekletmez. */
export function* spectra(model, depths, dists, { dt = 1, nt = 512, fmax = 0.15, qp = 600, qs = 300 } = {}) {
  const tops = [...new Set([...model.map(m => m[0]), ...depths])].sort((a, b) => a - b), m = tops.map(z => model.findLast(r => r[0] <= z)), n = tops.length, src = depths.map(z => tops.indexOf(z));
  const T = nt * dt, sig = 2 / T, nf = Math.trunc(fmax * T + 1e-9), nz = depths.length, nr = dists.length;
  const dk = 2 * Math.PI / (Math.max(...dists) + 1.2 * Math.max(...m.map(r => r[1])) * T + 100), kmax = 3 * Math.PI * fmax / Math.min(...m.map(r => r[2])) + 0.3, nk = Math.trunc(kmax / dk) - 1;
  const bess = new Float64Array(7 * nr * nk);                                   // J0, J1, J2, J1', J2', J1/kr, J2/kr
  for (let q = 0; q < nk; q++) {
    const k = (q + 1) * dk, u = (q + 1) / nk, taper = u > 0.75 ? 0.5 + 0.5 * Math.cos(Math.PI * (u - 0.75) / 0.25) : 1;
    dists.forEach((x, r) => { const y = k * x, [a, b] = bessel(y), c = 2 * b / y - a; bess.set([a, b, c, a - b / y, b - 2 * c / y, b / y, c / y].map(v => v * taper * k * dk / Math.PI), 7 * (q * nr + r)); });
    if (q % 200 === 199) yield;
  }
  const spec = new Float64Array(20 * nf * nz * nr), L = new Float64Array(NL * n), mu = new Float64Array(2 * n), mg = new Float64Array(2 * n), ex = new Float64Array(4 * n), up = new Float64Array(8 * n), dn = new Float64Array(8 * n), tr = new Float64Array(8 * n), sd = new Float64Array(2 * n), su = new Float64Array(2 * n), st = new Float64Array(2 * n);
  m.forEach((r, j) => { const a = 0.5 / qs, v = r[3] * r[2] * r[2]; mu[2 * j] = v * (1 - a * a); mu[2 * j + 1] = 2 * v * a; });                      // μ = ρβ²(1 + i/2Q)²
  const root = (r, i) => { const h = Math.hypot(r, i), a = Math.sqrt((h + r) / 2); return a > 1e-150 ? [a, i / (2 * a)] : [0, Math.sqrt(h)]; };
  const load = (from, j, at) => { for (let c = 0; c < 8; c++) M[2 * at + c] = from[8 * j + c]; }, keep = (to, j, at) => { for (let c = 0; c < 8; c++) to[8 * j + c] = M[2 * at + c]; };
  const amp = new Float64Array(20);
  for (let f = 0; f < nf; f++) {
    const wr = 2 * Math.PI * (f + 1) / T, wi = -sig, w2r = wr * wr - wi * wi, w2i = 2 * wr * wi;
    const inv2q = m.map(r => [r[1], r[2]].map((v, c) => { const a = 0.5 / (c ? qs : qp), re = v * v * (1 - a * a), im = 2 * v * v * a, q = 1 / (re * re + im * im); return [(w2r * re + w2i * im) * q, (w2i * re - w2r * im) * q]; }));        // ω²/α², ω²/β²
    for (let q = 0; q < nk; q++) {
      const k = (q + 1) * dk, k2 = k * k;
      for (let j = 0; j < n; j++) {
        const [[ar, ai], [br, bi]] = inv2q[j], [nr0, ni0] = root(k2 - ar, -ai), [gr, gi] = root(k2 - br, -bi), mr = mu[2 * j], mi = mu[2 * j + 1], rwr = m[j][3] * w2r, rwi = m[j][3] * w2i, o = NL * j, h = j < n - 1 ? tops[j + 1] - tops[j] : 0;
        L[o] = nr0; L[o + 1] = ni0; L[o + 2] = gr; L[o + 3] = gi; L[o + 4] = 2 * mr * k2 - rwr; L[o + 5] = 2 * mi * k2 - rwi;
        L[o + 6] = 2 * k * (mr * nr0 - mi * ni0); L[o + 7] = 2 * k * (mr * ni0 + mi * nr0); L[o + 8] = 2 * k * (mr * gr - mi * gi); L[o + 9] = 2 * k * (mr * gi + mi * gr);
        for (const [e, xr, xi] of [[10, nr0, ni0], [12, gr, gi]]) { const re = 2 * (xr * rwr - xi * rwi), im = 2 * (xr * rwi + xi * rwr), s = 1 / (re * re + im * im); L[o + e] = re * s; L[o + e + 1] = -im * s; }
        mg[2 * j] = mr * gr - mi * gi; mg[2 * j + 1] = mr * gi + mi * gr;
        const ep = Math.exp(-nr0 * h), es = Math.exp(-gr * h);
        ex[4 * j] = ep * Math.cos(ni0 * h); ex[4 * j + 1] = -ep * Math.sin(ni0 * h); ex[4 * j + 2] = es * Math.cos(gi * h); ex[4 * j + 3] = -es * Math.sin(gi * h);
      }
      /* aşağıdan yukarı: kaynağın altındaki ortamın yansıması (dn: PSV, sd: SH) */
      for (let c = 0; c < 8; c++) dn[8 * (n - 1) + c] = 0;
      sd[2 * n - 2] = sd[2 * n - 1] = 0;
      for (let j = n - 2; j >= 0; j--) {
        const i = j + 1;
        for (let c = 0; c < 2; c++) {
          M[0] = dn[8 * i + 2 * c]; M[1] = dn[8 * i + 2 * c + 1]; M[2] = dn[8 * i + 4 + 2 * c]; M[3] = dn[8 * i + 5 + 2 * c]; M[4] = 1 - c; M[5] = 0; M[6] = c; M[7] = 0;
          state(L, i, k, 0, 4); waves(L, j, k, 4, 8 + 4 * c);
        }
        pack(16, 8, 12); pack(20, 10, 14); inv2(24, 20); mul2(28, 16, 24);
        M[0] = ex[4 * j]; M[1] = ex[4 * j + 1]; M[2] = ex[4 * j + 2]; M[3] = ex[4 * j + 3];
        mul(2, 0, 0); mul(3, 0, 1); mul(4, 1, 1);
        mul(28, 28, 2); mul(29, 29, 3); mul(30, 30, 3); mul(31, 31, 4); keep(dn, j, 28);
        love(mg, i, j, sd[2 * i], sd[2 * i + 1], -1, 5);                        // 5: yukarı, 6: aşağı giden SH
        inv(7, 6); mul(8, 5, 7); mul(8, 8, 4); sd[2 * j] = M[16]; sd[2 * j + 1] = M[17];
      }
      /* yukarıdan aşağı: serbest yüzey yansıması (up, su) ve yüzeye iletim (tr, st) */
      set(0, L[4], L[5]); set(1, -L[8], -L[9]); set(2, -L[6], -L[7]); set(3, L[4], L[5]); inv2(4, 0);
      set(0, -L[4], -L[5]); set(3, -L[4], -L[5]); mul2(150, 4, 0);              // 150–153: serbest yüzey matrisi
      keep(up, 0, 150);
      set(0, 1, 0); set(1, 0, 0); set(2, 0, 0); set(3, 1, 0); keep(tr, 0, 0);
      su[0] = st[0] = 1; su[1] = st[1] = 0;
      for (let j = 0; j < n - 1; j++) {
        const i = j + 1;
        M[60] = ex[4 * j]; M[61] = ex[4 * j + 1]; M[62] = ex[4 * j + 2]; M[63] = ex[4 * j + 3];        // 30: ep, 31: es
        mul(32, 30, 30); mul(33, 30, 31); mul(34, 31, 31);
        load(up, j, 36); mul(36, 36, 32); mul(37, 37, 33); mul(38, 38, 33); mul(39, 39, 34);
        for (let c = 0; c < 2; c++) {
          set(0, 1 - c, 0); set(1, c, 0); set(2, M[72 + 2 * c], M[73 + 2 * c]); set(3, M[76 + 2 * c], M[77 + 2 * c]);
          state(L, j, k, 0, 4); waves(L, i, k, 4, 8 + 4 * c);
        }
        pack(16, 8, 12); pack(20, 10, 14); inv2(24, 16); mul2(28, 20, 24); keep(up, i, 28);
        load(tr, j, 40); M[60] = ex[4 * j]; M[61] = ex[4 * j + 1]; M[62] = ex[4 * j + 2]; M[63] = ex[4 * j + 3];
        mul(40, 40, 30); mul(41, 41, 31); mul(42, 42, 30); mul(43, 43, 31); mul2(44, 40, 24); keep(tr, i, 44);
        set(48, su[2 * j], su[2 * j + 1]); mul(48, 48, 34);
        love(mg, j, i, M[96], M[97], 1, 5);
        inv(7, 5); mul(8, 6, 7); su[2 * i] = M[16]; su[2 * i + 1] = M[17];
        set(9, st[2 * j], st[2 * j + 1]); mul(9, 9, 31); mul(9, 9, 7); st[2 * i] = M[18]; st[2 * i + 1] = M[19];
      }
      for (let s = 0; s < nz; s++) {
        const j = src[s], rho = m[j][3], a = 0.5 / qp, l2r = rho * m[j][1] ** 2 * (1 - a * a), l2i = 2 * rho * m[j][1] ** 2 * a, mr = mu[2 * j], mi = mu[2 * j + 1];       // λ + 2μ
        load(dn, j, 50); load(up, j, 54); load(tr, j, 58);
        mul2(62, 50, 54);
        for (let c = 0; c < 8; c++) M[124 + c] = (c === 0 || c === 6 ? 1 : 0) - M[124 + c];
        inv2(66, 62); mul2(70, 58, 66);                                         // T (1 − D U)⁻¹
        const li = 1 / (l2r * l2r + l2i * l2i), ir = l2r * li, ii = -l2i * li, lr = l2r - 2 * mr, lm = l2i - 2 * mi, mm = 0.5 / (mr * mr + mi * mi);
        for (let c = 0; c < 4; c++) {                                           // kaynak süreksizlikleri
          set(0, 0, 0); set(1, 0, 0); set(2, 0, 0); set(3, 0, 0);
          if (c === 0) { set(0, ir, ii); set(3, -k * (lr * ir - lm * ii), -k * (lr * ii + lm * ir)); }
          else if (c === 1) set(3, k, 0);
          else if (c === 2) set(1, mr * mm, -mi * mm);
          else set(3, -k / 2, 0);
          waves(L, j, k, 0, 4);
          for (let r = 0; r < 2; r++) { mul(8, 50 + 2 * r, 6); mul(9, 51 + 2 * r, 7); set(10 + r, M[16] + M[18] - M[2 * (4 + r)], M[17] + M[19] - M[2 * (4 + r) + 1]); }
          for (let r = 0; r < 2; r++) { mul(8, 70 + 2 * r, 10); mul(9, 71 + 2 * r, 11); set(12 + r, M[16] + M[18], M[17] + M[19]); }
          for (let r = 0; r < 2; r++) { mul(8, 150 + 2 * r, 12); mul(9, 151 + 2 * r, 13); set(14 + r, M[16] + M[18], M[17] + M[19]); }
          state(L, 0, k, 12, 16);
          amp[4 * c] = M[32]; amp[4 * c + 1] = M[33]; amp[4 * c + 2] = M[34]; amp[4 * c + 3] = M[35];
        }
        set(0, mg[2 * j], mg[2 * j + 1]); inv(1, 0);
        set(20, sd[2 * j], sd[2 * j + 1]); set(21, su[2 * j], su[2 * j + 1]); mul(22, 20, 21); set(22, 1 - M[44], -M[45]); inv(23, 22); set(24, 2 * st[2 * j], 2 * st[2 * j + 1]); mul(25, 24, 23);
        for (let c = 0; c < 2; c++) {                                           // SH: C ve D kaynakları
          if (c) { const r = k / 2 * M[2], i = k / 2 * M[3]; set(2, r / 2, i / 2); set(3, -r / 2, -i / 2); }
          else { set(2, mr * mm / 2, -mi * mm / 2); set(3, mr * mm / 2, -mi * mm / 2); }
          mul(4, 20, 3); set(5, M[8] - M[4], M[9] - M[5]); mul(6, 25, 5);
          amp[16 + 2 * c] = M[12]; amp[17 + 2 * c] = M[13];
          if (!c) { set(0, mg[2 * j], mg[2 * j + 1]); inv(1, 0); }
        }
        for (let r = 0, b = 7 * q * nr, o = 20 * (f * nz + s) * nr; r < nr; r++, b += 7, o += 20) {
          const j0 = bess[b], j1 = bess[b + 1], j2 = bess[b + 2], d1 = bess[b + 3], d2 = bess[b + 4], i1 = bess[b + 5], i2 = bess[b + 6];
          for (let c = 0; c < 2; c++) {                                         // gerçel ve sanal kısım
            spec[o + c] -= amp[c] * j0 / 2; spec[o + 8 + c] -= amp[2 + c] * j1 / 2;                            // düşey: yukarı pozitif
            spec[o + 2 + c] -= amp[4 + c] * j0 / 2; spec[o + 10 + c] -= amp[6 + c] * j1 / 2;
            spec[o + 4 + c] -= amp[8 + c] * j1; spec[o + 12 + c] += amp[10 + c] * d1 + amp[16 + c] * i1; spec[o + 16 + c] += amp[10 + c] * i1 + amp[16 + c] * d1;
            spec[o + 6 + c] -= amp[12 + c] * j2; spec[o + 14 + c] += amp[14 + c] * d2 - 2 * amp[18 + c] * i2; spec[o + 18 + c] += 2 * amp[14 + c] * i2 - amp[18 + c] * d2;
          }
        }
      }
      if (q % 100 === 99) yield;
    }
    yield;
  }
  /* zaman kaydına çevirirken kullanılacak çarpan: uç yumuşatma, T_LEAD gecikmesi, 2/(nt·dt) */
  const gain = Array.from({ length: nf }, (_, f) => {
    const u = (f + 1) / T / fmax, a = (u > 0.8 ? 0.5 + 0.5 * Math.cos(Math.PI * (u - 0.8) / 0.2) : 1) * Math.exp(-sig * T_LEAD) * 2 / T, p = -2 * Math.PI * (f + 1) / T * T_LEAD;
    return [a * Math.cos(p), a * Math.sin(p)];
  });
  return { spec, gain, nf, nz, nr, nt, grow: Float64Array.from({ length: nt }, (_, t) => Math.exp(sig * t * dt)), cos: Float64Array.from({ length: nt }, (_, t) => Math.cos(2 * Math.PI * t / nt)), sin: Float64Array.from({ length: nt }, (_, t) => Math.sin(2 * Math.PI * t / nt)) };
}
/* SH yer değiştirme-gerilmesi: `from` katmanındaki yansıma r → `to` katmanında yukarı (at) ve aşağı (at + 1) genlik. sign: +1 yukarı giden dalga birim, −1 aşağı giden */
function love(mg, from, to, r, i, sign, at) {
  const ur = 1 + r, ui = i, vr = sign * (1 - r), vi = -sign * i, ar = mg[2 * from], ai = mg[2 * from + 1], br = mg[2 * to], bi = mg[2 * to + 1], q = 1 / (br * br + bi * bi), cr = (ar * br + ai * bi) * q, ci = (ai * br - ar * bi) * q;
  const zr = vr * cr - vi * ci, zi = vr * ci + vi * cr;
  set(at, (ur + zr) / 2, (ui + zi) / 2); set(at + 1, (ur - zr) / 2, (ui - zi) / 2);
}

/* z'inci derinlik ve r'inci uzaklık için 10 temel Green fonksiyonu: Float64Array(nt) dizisi */
export function series({ spec, gain, nf, nz, nr, nt, grow, cos, sin }, z, r) {
  return Array.from({ length: 10 }, (_, g) => {
    const y = new Float64Array(nt);
    for (let f = 0; f < nf; f++) {
      const o = 20 * ((f * nz + z) * nr + r) + 2 * g, [gr, gi] = gain[f], a = spec[o] * gr - spec[o + 1] * gi, b = spec[o] * gi + spec[o + 1] * gr;
      for (let t = 0, i = 0; t < nt; t++) { y[t] += a * cos[i] - b * sin[i]; i += f + 1; if (i >= nt) i -= nt; }
    }
    for (let t = 0; t < nt; t++) y[t] *= grow[t];
    return y;
  });
}

/* [bileşen Z (yukarı), R, T][Green fonksiyonu][Mxx, Myy, Mzz, Mxy, Mxz, Myz] katsayıları */
export function coefficients(az) {
  const a = az * RAD, c = Math.cos(a), s = Math.sin(a), c2 = Math.cos(2 * a), s2 = Math.sin(2 * a), k = [0, 1, 2].map(() => Array.from({ length: 10 }, () => [0, 0, 0, 0, 0, 0]));
  [[ZA, ZB, ZC, ZD], [RA, RB, RC, RD]].forEach(([A, B, C, D], i) => { k[i][A] = [0, 0, 1, 0, 0, 0]; k[i][B] = [.5, .5, 0, 0, 0, 0]; k[i][C] = [0, 0, 0, 0, c, s]; k[i][D] = [c2 / 2, -c2 / 2, 0, s2, 0, 0]; });
  k[2][TC] = [0, 0, 0, 0, -s, c]; k[2][TD] = [-s2 / 2, s2 / 2, 0, c2, 0, 0];
  return k;
}
