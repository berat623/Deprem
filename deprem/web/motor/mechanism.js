/* Odak mekanizması: fay düzlemleri, ilk hareket yönü ve S/P genlik oranından çözüm. Eksenler: x = kuzey, y = doğu, z = aşağı. Python sürümü: deprem/mechanism.py */
import { RAD } from "./geo.js";
import { absmax, eigen, mean, std } from "./dsp.js";

const VP3VS3 = 5.2, STEP = 5;                                                   // uzak alan S/P genlik çarpanı, (Vp/Vs)³; ızgara adımı (°)
export const MIN_POL = 8;
const { sin, cos, atan2, abs, sqrt, hypot } = Math, clip = v => Math.min(1, Math.max(-1, v));

/* [xx, yy, zz, xy, xz, yz] */
function tensor6(s, d, r) {
  s *= RAD; d *= RAD; r *= RAD;
  const sd = sin(d), cd = cos(d), s2d = sin(2 * d), c2d = cos(2 * d), sr = sin(r), cr = cos(r), ss = sin(s), cs = cos(s), s2s = sin(2 * s), c2s = cos(2 * s);
  return [-(sd * cr * s2s + s2d * sr * ss * ss), sd * cr * s2s - s2d * sr * cs * cs, s2d * sr, sd * cr * c2s + 0.5 * s2d * sr * s2s, -(cd * cr * cs + c2d * sr * ss), -(cd * cr * ss - c2d * sr * cs)];
}
const full = ([a, b, c, d, e, f]) => [[a, d, e], [d, b, f], [e, f, c]];
export const tensor = (s, d, r) => full(tensor6(s, d, r));

/* Fay normali ve kayma vektöründen (doğrultu, eğim, kayma açısı) */
function sdr(n, u) {
  if (n[2] > 0) [n, u] = [n.map(v => -v), u.map(v => -v)];
  const dip = Math.acos(clip(-n[2])), s = sin(dip) > 1e-6 ? atan2(-n[0], n[1]) : 0;
  return [(s / RAD + 360) % 360, dip / RAD, atan2(-u[2] / Math.max(sin(dip), 1e-9), u[0] * cos(s) + u[1] * sin(s)) / RAD];
}
/* { p, b, t }: birim eksenler */
export function axes(m) { const [, [p, b, t]] = eigen(m); return { p, b, t }; }
export function planes(m) {
  const { p, t } = axes(m), n = t.map((v, i) => (v + p[i]) / Math.SQRT2), u = t.map((v, i) => (v - p[i]) / Math.SQRT2);
  return [sdr(n, u), sdr(u, n)];
}
/* Eksenin [azimut, dalım] değeri, alt yarıküre */
export function plunge(v) { const w = v[2] < 0 ? v.map(x => -x) : v; return [(atan2(w[1], w[0]) / RAD + 360) % 360, Math.asin(Math.min(1, w[2])) / RAD]; }

const basis = q => { const { p, t } = axes(tensor(...q)); return [t, p, [t[1] * p[2] - t[2] * p[1], t[2] * p[0] - t[0] * p[2], t[0] * p[1] - t[1] * p[0]]]; };
/* İki çift-kuvvet çözümü arasındaki en küçük dönme açısı (°) */
export function kagan(a, b) {
  const x = basis(a), y = basis(b), r = x.map((u, i) => u.reduce((s, v, k) => s + v * y[i][k], 0));
  return Math.min(...[[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]].map(d => Math.acos(clip((r[0] * d[0] + r[1] * d[1] + r[2] * d[2] - 1) / 2)) / RAD));
}

/* Fay türü, en dik eksene göre */
export function style(m) {
  const { p, b, t } = axes(m), [P, B, T] = [p, b, t].map(v => abs(v[2]));
  if (B > Math.max(P, T)) return "Doğrultu atımlı" + (B > 0.866 ? "" : ` (${P > T ? "normal" : "ters"} bileşenli)`);
  return (P > T ? "Normal" : "Ters") + (B < 0.5 ? "" : " (yanal bileşenli)");
}

/* Düşey hız kaydında ilk hareketin yönü (+1 yukarı, −1 aşağı) ve güveni (0–1) */
export function polarity(x, i) {
  if (i < 330 || i + 60 > x.length) return [0, 0];
  const n = x.slice(i - 300, i - 30), m = mean(n), sd = std(n) + 1e-30, y = Array.from(x.slice(i - 25, i + 45), v => (v - m) / sd);
  for (let j = 0; j < y.length - 3; j++) if (abs(y[j]) > 4 && Math.sign(y[j + 1]) === Math.sign(y[j]) && Math.sign(y[j + 2]) === Math.sign(y[j])) {
    let k = j;
    while (k < y.length && y[k] * y[j] > 0) k++;
    return [Math.sign(y[j]), Math.min(1, Math.max(0, (absmax(y, j, k) - 4) / 14))];
  }
  return [0, 0];
}

const R = 360 / STEP, D = 90 / STEP, TRIALS = R * D * R;                        // denenen düzlemler; tensörleri saklanmaz (17 MB tutar), her aramada hesaplanır
const trial = n => [Math.floor(n / (D * R)) * STEP, (Math.floor(n / R) % D + 1) * STEP, n % R * STEP - 180];
/* rows: [azimut, çıkış açısı, yön, ağırlık, log10 S/P ya da NaN]. Yetersiz veride null */
export function firstMotion(rows) {
  rows = rows.filter(r => r[2] && r[3] > 0.05);
  if (rows.length < MIN_POL) return null;
  const rays = rows.map(([az, ih, pol, w, sp]) => { const a = az * RAD, i = ih * RAD; return { g: [sin(i) * cos(a), sin(i) * sin(a), cos(i)], v: [cos(i) * cos(a), cos(i) * sin(a), -sin(i)], h: [-sin(a), cos(a)], pol, w, sp }; });
  const wt = rows.reduce((s, r) => s + r[3], 0), nsp = rows.filter(r => r[4] === r[4]).length, cost = new Float64Array(TRIALS);
  let low = Infinity;
  for (let n = 0; n < TRIALS; n++) {
    const [m0, m1, m2, m3, m4, m5] = tensor6(...trial(n));
    let e = 0, q = 0;
    for (const { g, v, h, pol, w, sp } of rays) {
      const t0 = m0 * g[0] + m3 * g[1] + m4 * g[2], t1 = m3 * g[0] + m1 * g[1] + m5 * g[2], t2 = m4 * g[0] + m5 * g[1] + m2 * g[2], p = g[0] * t0 + g[1] * t1 + g[2] * t2;
      if (pol * p < 0) e += w * Math.min(1, 0.25 + 1.5 * abs(p));               // düğüm düzlemine yakın hata hoş görülür
      if (sp === sp) q += Math.min(1, abs(sp - Math.log10((hypot(v[0] * t0 + v[1] * t1 + v[2] * t2, h[0] * t0 + h[1] * t1) * VP3VS3 + 0.05) / (abs(p) + 0.05))));
    }
    cost[n] = e / wt + (nsp ? 0.35 * q / nsp : 0);
    if (cost[n] < low) low = cost[n];
  }
  const ok = [];
  cost.forEach((c, n) => { if (c <= low + 0.04) ok.push(n); });
  const sols = ok.sort((a, b) => cost[a] - cost[b]).slice(0, 600).map(trial), sum = [0, 0, 0, 0, 0, 0];
  for (const q of sols) tensor6(...q).forEach((v, i) => { sum[i] += v; });
  const [plane1, plane2] = planes(full(sum)), skip = Math.max(1, Math.floor(sols.length / 150)), m = tensor(...plane1);
  const spread = sqrt(mean(sols.filter((_, i) => i % skip === 0).map(q => kagan(plane1, q) ** 2)));
  const wrong = rays.reduce((s, { g, pol, w }) => s + (pol * g.reduce((a, x, i) => a + x * (m[i][0] * g[0] + m[i][1] * g[1] + m[i][2] * g[2]), 0) < 0 ? w : 0), 0) / wt;
  const az = rows.map(r => r[0]).sort((a, b) => a - b), gap = Math.max(...az.map((a, i) => (az[i + 1] ?? az[0] + 360) - a)), n = rows.length;
  const rank = Math.max(spread <= 25 && wrong <= .15 ? 0 : spread <= 35 && wrong <= .2 ? 1 : spread <= 45 && wrong <= .3 ? 2 : 3, gap <= 110 ? 0 : gap <= 150 ? 1 : gap <= 210 ? 2 : 3, n >= 14 ? 0 : n >= 10 ? 1 : 2);
  return { plane1, plane2, m, misfit: wrong, spread, quality: "ABCD"[rank], n };
}
