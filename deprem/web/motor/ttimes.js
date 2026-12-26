/* Bir boyutlu hız modelinde ilk varış zamanları ve kaynaktan çıkış açıları. Python sürümü: deprem/ttimes.py */
import { RAD } from "./geo.js";

const R = 6371, CRUST = 20;                             // km; Pg/Sg CRUST'tan derine inmez
/* derinlik (km), Vp, Vs (km/s); aynı derinliğin tekrarı süreksizliktir. Kabuk ve Moho, Türkiye ve çevresindeki 14.800 depremin 1,16 milyon okumasıyla (ISC bülteni) istasyon gecikmeleriyle birlikte çözüldü */
export const MODEL = [[0, 5.32, 2.64], [4, 5.91, 3.32], [8, 5.90, 3.43], [13, 6.02, 3.48], [20, 6.27, 3.66], [30, 6.86, 3.79], [38.3, 6.96, 3.88], [38.3, 7.87, 4.43], [90, 8.05, 4.51],
  [210, 8.30, 4.52], [410, 9.03, 4.87], [410, 9.36, 5.08], [660, 10.20, 5.61], [660, 10.79, 5.96], [760, 11.06, 6.21]];
export const XMAX = 1600, P = 0, S = 1, PG = 2, SG = 3, TOFF = 4;
const NX = XMAX + 1, NZ = 91, depth = i => i <= 50 ? i : 50 + 5 * (i - 50), level = z => Math.min(Math.max(z <= 50 ? z : 50 + (z - 50) / 5, 0), NZ - 1.001);
const flat = z => R * Math.log(R / (R - z));

export function interp(model, z, col) {
  let i = 0;
  while (i < model.length - 2 && !(z < model[i + 1][0])) i++;
  const [a, b] = [model[i], model[i + 1]];
  return b[0] === a[0] ? b[col] : a[col] + (b[col] - a[col]) * Math.min(1, (z - a[0]) / (b[0] - a[0]));
}

function thinLayers() {
  const edges = new Set(MODEL.map(m => m[0]));
  for (let z = 0; z < 60; z++) edges.add(z);
  for (let z = 60; z < 200; z += 2.5) edges.add(z);
  for (let z = 200; z <= 760; z += 5) edges.add(z);
  const e = [...edges].sort((a, b) => a - b), mid = e.slice(1).map((z, i) => (z + e[i]) / 2);
  return [Float64Array.from(e.slice(0, -1), flat), ...[1, 2].map(c => Float64Array.from(mid, m => interp(MODEL, m, c) * R / (R - m)))];
}

function arrivals(z, top, v, kmax, time, angle, at) {
  let js = 0, vmax = v[0];
  while (js + 1 < v.length && top[js + 1] <= z) js++;
  time.fill(Infinity, at, at + NX);
  for (let k = 1; k < kmax; k++) {                                              // k arayüzünde kırılan (baş) dalgalar
    if (k > js && v[k] > vmax) {
      const p = 1 / v[k];
      let tau = 0, xc = 0;
      for (let i = 0; i < k; i++) {
        const w = top[i + 1] - top[i], h = i === js ? w + top[i + 1] - z : i > js ? 2 * w : w, c = Math.sqrt(1 - (p * v[i]) ** 2);
        tau += h * c / v[i];
        xc += h * p * v[i] / c;
      }
      const a = Math.asin(p * v[js]) / RAD;
      for (let x = Math.ceil(xc); x < NX; x++) if (tau + p * x < time[at + x]) { time[at + x] = tau + p * x; angle[at + x] = a; }
    }
    vmax = Math.max(vmax, v[k]);
  }
  if (z <= 0) { for (let x = 0; x < NX; x++) if (x / v[0] <= time[at + x]) { time[at + x] = x / v[0]; angle[at + x] = 90; } return; }
  let u = 0, fast = 0, reach = 0;                                               // doğrudan dalga: en hızlı katmandaki açının tanjantı u, Newton ile
  const thick = i => (i === js ? z : top[i + 1]) - top[i];
  for (let i = 0; i <= js; i++) fast = Math.max(fast, v[i]);
  for (let i = 0; i <= js; i++) if (thick(i) > 0) reach += thick(i) * v[i] / fast / Math.sqrt(1 - (v[i] / fast) ** 2);       // kaynak hızlı katmanın tam üstündeyse ışın bundan uzağa sıyırarak gider
  for (let x = 0; x < NX; x++) {
    if (x / fast > time[at + x]) continue;
    for (let n = 0; n < 40 && x < reach; n++) {
      let f = -x, df = 0;
      for (let i = 0; i <= js; i++) {
        const h = thick(i), r = v[i] / fast, q = 1 + u * u * (1 - r * r), s = Math.sqrt(q);
        f += h * r * u / s;
        df += h * r / (q * s);
      }
      u -= f / df;
      if (Math.abs(f) < 1e-7) break;
    }
    const p = x < reach ? u / Math.sqrt(1 + u * u) / fast : 1 / fast;
    let t = p * x;
    for (let i = 0; i <= js; i++) t += thick(i) * Math.sqrt(Math.max(0, 1 - (p * v[i]) ** 2)) / v[i];
    if (t <= time[at + x]) { time[at + x] = t; angle[at + x] = 180 - Math.asin(Math.min(1, p * v[js])) / RAD; }
  }
}

/* [sütun][derinlik][uzaklık] sırasıyla tP, tS, tPg, tSg ve dört çıkış açısı */
export function buildTable() {
  const [top, vp, vs] = thinLayers(), out = new Float32Array(8 * NZ * NX), t = out.subarray(0, 4 * NZ * NX), a = out.subarray(4 * NZ * NX);
  for (let i = 0; i < NZ; i++) {
    const z = flat(depth(i)), deep = Math.max(flat(CRUST), z);
    let kc = top.findIndex(x => x >= deep);
    if (kc < 0) kc = top.length;
    for (const [c, v, k] of [[P, vp, vp.length], [S, vs, vs.length], [PG, vp, kc], [SG, vs, kc]]) arrivals(z, top, v, k, t, a, (c * NZ + i) * NX);
  }
  return out;
}

/* Tablodan çift doğrusal ara değer (menzil dışı uç değere sabitlenir) */
export function lookup(tab, x, z, col) {
  const q = Math.min(Math.max(x, 0), XMAX - 1e-3), zi = level(z), i = zi | 0, j = q | 0, a = zi - i, b = q - j, k = (col * NZ + i) * NX + j;
  return (1 - a) * ((1 - b) * tab[k] + b * tab[k + 1]) + a * ((1 - b) * tab[k + NX] + b * tab[k + NX + 1]);
}

/* Sabit derinlikte uzaklığa göre varış zamanı; `at` ile okunur (ızgara aramaları için) */
export function row(tab, z, col, out = new Float64Array(NX)) {
  const zi = level(z), i = zi | 0, a = zi - i, k = (col * NZ + i) * NX;
  for (let j = 0; j < NX; j++) out[j] = (1 - a) * tab[k + j] + a * tab[k + NX + j];
  return out;
}
export function at(r, x) {
  const q = x > XMAX - 1e-3 ? XMAX - 1e-3 : x, j = q | 0;
  return r[j] + (q - j) * (r[j + 1] - r[j]);
}

/* En yakın düğümün çıkış açısı (yukarı/aşağı ışınlar ortalanmaz) */
export const takeoff = (tab, x, z, col) => tab[((TOFF + col) * NZ + Math.min(Math.floor((z <= 50 ? z : 50 + (z - 50) / 5) + 0.5), NZ - 1)) * NX + Math.min(Math.floor(x + 0.5), XMAX)];
