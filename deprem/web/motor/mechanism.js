/* Odak mekanizması: fay düzlemleri; ilk hareket yönleri ve dalga biçimlerinden olasılıklı çözüm. Eksenler: x = kuzey, y = doğu, z = aşağı */
import { RAD } from "./geo.js";
import { absmax, eigen, mean, std } from "./dsp.js";

const GRADES = [18, 27, 38];                                                    // beklenen hata (°): A, B, C; fazlası D, gösterilmez
export const MIN_POL = 8;
const { sin, cos, atan2, abs, sqrt } = Math, clip = v => Math.min(1, Math.max(-1, v));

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
function turn(x, y) {
  const [a, b, c] = x.map((u, i) => u[0] * y[i][0] + u[1] * y[i][1] + u[2] * y[i][2]);
  return Math.acos(clip((Math.max(a + b + c, a - b - c, b - a - c, c - a - b) - 1) / 2)) / RAD;
}
export const kagan = (a, b) => turn(basis(a), basis(b));

/* Fay türü, en dik eksene göre */
export function style(m) {
  const { p, b, t } = axes(m), [P, B, T] = [p, b, t].map(v => abs(v[2]));
  if (B > Math.max(P, T)) return "Doğrultu atımlı" + (B > 0.866 ? "" : ` (${P > T ? "normal" : "ters"} bileşenli)`);
  return (P > T ? "Normal" : "Ters") + (B < 0.5 ? "" : " (yanal bileşenli)");
}

/* Düşey hız kaydında (100 Hz) seçilen P'nin çevresindeki ilk hareket: yönü (+1 yukarı, −1 aşağı, 0 okunamadı) ve yanlış okunmuş olma olasılığı.
   Olasılık, fay düzlemi bilinen depremlerde ölçüldü: gürültünün çok üstünde ve seçilen ana yakın olan okuma güvenilirdir */
export function polarity(x, i) {
  if (i < 330 || i + 60 > x.length) return [0, 0.5];
  const n = x.slice(i - 300, i - 30), m = mean(n), sd = std(n) + 1e-30, y = Array.from(x.slice(i - 25, i + 60), v => (v - m) / sd);
  for (let j = 0; j < 70; j++) {
    const s = Math.sign(y[j]);
    if (abs(y[j]) < 5 || y[j + 1] * s < 2.5 || y[j + 2] * s < 2.5) continue;
    let k = j;
    while (k < y.length && y[k] * s > 0) k++;
    return [s, Math.min(0.42, 0.03 + 1 / absmax(y, j, k) + (j < 13 || j > 45 ? 0.15 : 0))];
  }
  return [0, 0.5];
}

/* Denenen düzlemler: 10°'lik ızgara. Kayma açısı −90…90: her çift-kuvvetin iki düzleminden biri bu aralıktadır */
export const TRIALS = 36 * 9 * 19, trial = n => [Math.floor(n / 171) * 10, (Math.floor(n / 19) % 9 + 1) * 10, n % 19 * 10 - 90];
export const TENSORS = Float64Array.from({ length: 6 * TRIALS }, ((q, last) => (_, i) => { const n = Math.floor(i / 6); if (n !== last) { last = n; q = tensor6(...trial(n)); } return q[i % 6]; })(null, -1));
const SOFT = 0.12;                                                              // düğüm düzlemine bu kadar yakın ışında yön belirsizdir (hız modeli ve derinlik hatası)

/* rows: [azimut, çıkış açısı, yön, yanlış okunma olasılığı]; wave: her deneme için dalga biçiminin log olabilirliği (moment.js) ya da null. Yetersiz veride null.
   Her düzlemin olasılığı, yönlere ve dalgalara uyumundan gelir. Sonuç, öteki olası düzlemlere en yakın olandır; `spread` onlara olasılıkla ağırlıklı uzaklığıdır (°), yani beklenen hata.
   S/P genlik oranı kullanılmaz: çözümü bilinen depremlerde beklenen değerle ilişkisi yok denecek kadar azdı (0,1), çözümü bozuyordu */
export function firstMotion(rows, wave = null) {
  rows = rows.filter(r => r[2]);
  if (!wave && rows.length < MIN_POL) return null;
  const rays = rows.map(([az, ih, pol, e]) => { const a = az * RAD, i = ih * RAD, x = sin(i) * cos(a), y = sin(i) * sin(a), z = cos(i); return [x * x, y * y, z * z, 2 * x * y, 2 * x * z, 2 * y * z, pol, e]; });
  const amp = (r, k) => r[0] * TENSORS[k] + r[1] * TENSORS[k + 1] + r[2] * TENSORS[k + 2] + r[3] * TENSORS[k + 3] + r[4] * TENSORS[k + 4] + r[5] * TENSORS[k + 5];
  const score = new Float64Array(TRIALS);
  let top = -Infinity;
  for (let n = 0; n < TRIALS; n++) {
    let l = Math.log(sin((Math.floor(n / 19) % 9 + 1) * 10 * RAD)) + (wave ? wave[n] : 0);
    for (const r of rays) l += Math.log(r[7] + (1 - 2 * r[7]) * 0.5 * (1 + Math.tanh(r[6] * amp(r, 6 * n) / SOFT)));
    score[n] = l;
    if (l > top) top = l;
  }
  const thin = (a, n) => { const k = Math.max(1, Math.floor(a.length / n)); return a.filter((_, i) => i % k === 0); };
  const list = [...score.keys()].filter(n => score[n] > top - 7).sort((a, b) => score[b] - score[a]), pick = thin(list, 400).map(n => ({ w: Math.exp(score[n] - top), n, b: basis(trial(n)) })), wide = pick.reduce((s, t) => s + t.w, 0);
  const near = b => pick.reduce((s, t) => s + t.w * Math.min(60, turn(b, t.b)), 0), best = thin(list.slice(0, 240), 48).map(n => { const b = basis(trial(n)); return [near(b), b]; }).sort((a, b) => a[0] - b[0])[0][1], sum = [0, 0, 0, 0, 0, 0];
  for (const t of pick) if (turn(best, t.b) < 30) for (let i = 0; i < 6; i++) sum[i] += t.w * TENSORS[6 * t.n + i];
  const [plane1, plane2] = planes(full(sum)), six = tensor6(...plane1), b = basis(plane1), spread = sqrt(pick.reduce((s, t) => s + t.w * turn(b, t.b) ** 2, 0) / wide + 144);            // 12°: hız modeli ve derinlik hatasının bütün ışınlardaki ortak payı
  const sure = rays.reduce((s, r) => s + 1 - 2 * r[7], 0), wrong = rays.reduce((s, r) => s + (r[6] * six.reduce((p, v, i) => p + v * r[i], 0) < 0 ? 1 - 2 * r[7] : 0), 0) / (sure || 1);
  return { plane1, plane2, m: full(six), misfit: wrong, spread, quality: "ABCD"[GRADES.filter(g => spread > g).length], n: rows.length };
}
