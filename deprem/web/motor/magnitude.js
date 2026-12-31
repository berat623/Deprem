/* Yerel büyüklük (ML, Wood-Anderson) ve ilk saniyelerin P dalgasından erken büyüklük. Python sürümü: deprem/magnitude.py */
import { absmax, butter, mean, quantile, sosfilt } from "./dsp.js";

const W0 = 2 * Math.PI / 0.8, H = 0.7, GAIN = 2080, C = 200;                   // IASPEI standart Wood-Anderson; C = 2 × 100 Hz
export const SNR = 3;
const Z_TO_H = 1.5;                                                             // yalnız düşey kayıtta S genliğinden yatay genliğe
const P_TO_S = [[8, .57], [5, .66], [3, .78], [2, .90]];                        // P'nin ilk n saniyesindeki düşey genlikten yatay S genliğine log10 fark
const A0 = C * C + 2 * H * W0 * C + W0 * W0, POLES = [(2 * W0 * W0 - 2 * C * C) / A0, (C * C - 2 * H * W0 * C + W0 * W0) / A0];
const WA = { vel: [[GAIN * C / A0, 0, -GAIN * C / A0, ...POLES]], acc: [[GAIN / A0, 2 * GAIN / A0, GAIN / A0, ...POLES]] };
const HP = {};
export const highpass = (x, f) => sosfilt(HP[f] ??= butter(2, f, 100), x);
const wood = (x, kind, hp) => highpass(sosfilt(WA[kind], x.map(v => v - x[0])), hp).map(v => Math.abs(v) * 1e3);

/* S dalgasının Wood-Anderson genliği (mm, iki yatayın ortalaması) ve sinyal/gürültü oranı */
export function waAmplitude(x, kind, ip, is, ie, hp, ok) {
  const c = [1, 2].filter(i => ok[i]), k = c.length ? 1 : Z_TO_H, y = (c.length ? c : [0]).map(i => wood(x[i], kind, hp));
  const a = Math.min(Math.trunc(400 / hp), Math.max(0, ip - 200)), amp = mean(y.map(v => absmax(v, is, ie))) * k;         // a: süzgecin ilk 4/hp saniyelik sarsıntısını atla
  return [amp, amp / Math.max(mean(y.map(v => absmax(v, a, Math.max(ip - 50, a + 1)))) * k, 1e-12)];
}

/* S gelmeden önce, P'nin ilk saniyelerinden ML tahmini */
export function pMl(z, kind, ip, seconds, hp, rhyp) {
  const add = P_TO_S.find(([s]) => seconds >= s)?.[1];
  return add == null ? null : ml(absmax(wood(z, kind, hp), ip, ip + Math.trunc(seconds * 100)), rhyp) + add;
}

/* Uzaklık azalımı: Hutton ve Boore'un (1987) biçimi, katsayı bölgenin 46 bin S genliğinden (ISC bülteni 2022–2024). Kaliforniya'nın 0,00189'u 300 km'de 0,16 birim eksik verir */
export const ml = (mm, rhyp) => Math.log10(Math.max(mm, 1e-9)) + 1.11 * Math.log10(rhyp / 100) + 0.0027 * (rhyp - 100) + 3;
/* İstasyonun zemin düzeltmesi ve bir ölçümünün belirsizliği. known: ölçülmüş düzeltme; yoksa yalnız ivmeölçeri ya da tek düşeyi olan (`town`) kasabanın yumuşak zeminindedir, yüksek ölçer */
export const site = (known, town) => known != null ? [known, 0.17] : town ? [-0.25, 0.3] : [0, 0.23];
/* Küçük depremde mikrosismik gürültü süzülür, büyükte uzun periyot korunur */
export const corner = m => m < 3 ? 1 : m < 4.5 ? 0.5 : 0.1;
/* Bu büyüklükteki depremin ölçülebildiği en büyük uzaklık (km) */
export const reach = m => Math.min(600, Math.max(100, 150 * (m - 1)));

/* Ölçüm depremin değil, bozuk bir istasyonun ya da o anki gürültünün mü? S'si seçilemeyen istasyonun `cap` değeri depremin en çok hangi büyüklükte olabileceğini söyler:
   benzer uzaklıkta ya da yakında olup bu büyüklüğü yalanlayanlar en az iki ve destekleyenlerin bir buçuk katından çoksa evet. Daha uzaktakiler desteklemez: yüzlerce istasyonun birkaçında her an gürültü vardır */
export function stray(r, all) {
  const near = all.filter(o => o.d <= 1.5 * r.d), against = near.filter(o => o.cap < r.ml - 0.7).length;
  return against >= 2 && against > 1.5 * near.filter(o => o.stage === "S" && o.ml !== null && o.ml > r.ml - 0.7).length;
}

/* Kesik kaydı bu deprem mi kesti? Ondan yakındaki altı istasyonun en az yarısı böyle bir büyüklüğü yalanlıyorsa kesen, o sırada geçen başka bir depremdir */
function denied(r, all) {
  const near = all.filter(o => o.d <= r.d && o.stage === "S" && (o.ml !== null || "cap" in o)).sort((a, b) => a.d - b.d).slice(0, 6), against = near.filter(o => !o.low && (o.ml ?? o.cap) < r.ml - 0.7).length;
  return against > 1 && against >= near.length / 2;
}

/* Büyüklüğe giren S ölçümleri: [uzaklık, büyüklük, belirsizlik]. Kasaba istasyonu 200 km içinde üç hızölçer varsa alınmaz */
export function chosen(all) {
  const s = all.filter(r => r.stage === "S" && r.ml !== null && !r.stray), rock = s.filter(r => !r.town);
  return (rock.filter(r => r.d < 200).length >= 3 ? rock : s).map(r => [r.d, r.ml, r.err]);
}

/* [uzaklık, büyüklük, belirsizlik] ölçümlerinden [büyüklük, saçılım, sayı]: bulunan büyüklükteki depremin görünemeyeceği uzaklıktakiler atılıp yinelenir.
   Hepsi atılıyor ve o uzaklıktaki en az iki sessiz istasyonun sınırı (`mute`: [uzaklık, sınır]) bulunandan küçükse null: ölçülen, uzaktaki gürültüdür */
function settle(sta, estimate, mute = []) {
  let best = null, far = Infinity;
  for (let k = 0; k < 4; k++) {
    const near = list => list.filter(([d, m]) => d <= far && Number.isFinite(m)), v = near(sta).sort((a, b) => a[0] - b[0]);
    if (!v.length) return near(mute).filter(([, cap]) => cap < best?.[0]).length > 1 ? null : best;
    best = estimate(v);
    far = reach(best[0]);
  }
  return best;
}
/* En yakın on iki ölçümün belirsizliklerine göre ağırlıklı ortalaması. Ötekilerden uzak düşenin ağırlığı farkıyla azalır: bozuk istasyon sonucu değiştirmez */
export const network = (sta, mute) => settle(sta, all => {
  const v = all.slice(0, 12).map(([, m, s = 0.2]) => [m, s]);
  let mid = quantile(v.map(o => o[0]), 0.5), w;
  const avg = f => v.reduce((a, o, i) => a + w[i] * f(o[0]), 0) / w.reduce((a, b) => a + b);
  for (let k = 0; k < 8; k++) { w = v.map(([m, s]) => 1 / (s * s + ((m - mid) / 2) ** 2)); mid = avg(m => m); }
  return [mid, Math.sqrt(avg(m => (m - mid) ** 2)), v.filter(([m, s]) => Math.abs(m - mid) < 4 * s).length];
}, mute);
/* S hiçbir yerde seçilemiyorsa büyüklüğü en sıkı sınırlar (`cap`) söyler */
const ceiling = caps => settle(caps, v => [quantile(v.map(c => c[1]), 0.25), 0.3, v.length]);

/* İstasyonlardan depremin büyüklüğü: { ml: [değer, saçılım, sayı] ya da null; early: ilk kestirim mi }. all: { d, stage, ml, cap, err, town, low }.
   low: tavana vuran kayıt, büyüklüğün alt sınırıdır. En az ikisi varsa ve sağlam ölçümleri aşıyorlarsa (ya da sağlam ölçüm yoksa) büyüklüğü sınırların büyük yarısı söyler */
export function overall(all) {
  const low = all.filter(r => r.low && r.ml !== null && !denied(r, all)).map(r => r.ml).sort((a, b) => b - a), got = firm(all.filter(r => !r.low)), least = mean(low.slice(0, Math.ceil(low.length / 2)));
  return low.length > 1 && (!got.ml || low[1] > got.ml[0] && least > got.ml[0] + 0.2) ? { ml: [least, 0.3, low.length], early: true } : got;
}
function firm(all) {
  for (const r of all) r.stray = r.stage === "S" && r.ml !== null && stray(r, all);
  const s = chosen(all), p = all.filter(r => r.stage === "P" && r.ml !== null).map(r => [r.d, r.ml, r.err]), caps = all.filter(r => "cap" in r).map(r => [r.d, r.cap]), full = network(s, caps);
  if (!full && caps.length >= (p.length && !s.length ? 3 : 2)) return { ml: ceiling(caps), early: false };
  const early = s.length < 3 && p.length > s.length;
  return { ml: early ? network(p) : full, early };
}

/* Sarsıntı süresi: Arias şiddetinin (∫a²dt) %5'inden %95'ine birikmesi için geçen zaman (s), 15 km uzaklığa indirgenmiş (Afshari ve Stewart 2016'nın yol terimi).
   Güçten gürültünün ortalaması çıkarılır (artı ve eksi sapmalar toplanırken birbirini götürür); gürültüye gömülen kuyruk koda yasasıyla, E(t) = A·t⁻²·e^(−bt) (Aki ve Chouet 1975), tamamlanır.
   65 temiz kayda gürültü eklenince: sinyal/gürültü 10'da kayma %−3, 6'da %−10; kuyruğu eşikle kesen önceki yöntemde %−39 ve %−64 */
const DUR_HP = {}, STEP = 0.5, UNSEEN = 0.2;                                    // güç bölmesi (s); modelle tamamlanan enerjinin en büyük payı
const durFilter = (f, sps) => DUR_HP[`${f}|${sps}`] ??= butter(2, f, sps);
const pathDisp = r => 13.5 * (1 - Math.exp(-r / 130));
const PATH_REF = pathDisp(15);

/* Büyüklüğe ve uzaklığa göre kırılma + yol dağılımını kesmeden kapsayan S penceresi uzunluğu (sn) */
export const durationTail = (mag, d) => Math.min(200, Math.max(25, 18 + 1.8 * 10 ** (0.48 * Math.max(1, (mag ?? 3.5) - 3)) + 0.12 * d));

/* Tek istasyonun süresi: { d, dur, snr, h: yataydan mı, err: ln(süre) belirsizliği } ya da ölçülemiyorsa null. Kayıt [Z, K, D] (yok: null) tStart'ta başlar; tp, ts: varışlar; t0: oluş anı */
export function stationDuration(x, sps, kind, tStart, tp, ts, d, depth, mag, t0) {
  const h = !!(x[1] && x[2]), chans = h ? [x[1], x[2]] : x[0] ? [x[0]] : null;
  if (!chans || !(sps > 0)) return null;
  const n = Math.min(...chans.map(c => c.length)), m = mag ?? 3.5, sos = durFilter(m >= 5.5 ? 0.15 : m >= 4 ? 0.35 : 0.7, sps), power = new Float64Array(n), B = Math.round(STEP * sps);
  if (n < sps * 6) return null;
  for (const c of chans) {
    const f = sosfilt(sos, Float64Array.from(c.subarray(0, n), v => v - c[0]));
    for (let i = 1; i < n; i++) power[i] += (kind === "acc" ? f[i] : (f[i] - f[i - 1]) * sps) ** 2;
  }
  const sum = i => { let v = 0; for (let j = i; j < i + B; j++) v += power[j]; return v / B; }, ip = Math.round((tp - tStart) * sps), is = Math.round((ts - tStart) * sps), quiet = [];
  for (let i = Math.max(Math.round(1.5 * sps), ip - 10 * sps); i + B <= Math.min(n - 1, ip - Math.round(0.5 * sps)); i += B) quiet.push(sum(i));
  if (quiet.length < 3) return null;
  const noise = quantile(quiet, 0.5), rough = Math.max(0.25 * noise, (quantile(quiet, 0.84) - quantile(quiet, 0.16)) / 2);
  const a = Math.max(0, d < 20 ? ip - Math.round(0.5 * sps) : Math.max(ip, is - Math.round(1.5 * sps))), K = Math.floor((Math.min(n, is + Math.round(durationTail(m, d) * sps)) - a) / B);
  if (K < 8) return null;
  const e = Float64Array.from({ length: K }, (_, k) => sum(a + k * B) - noise), top = e.reduce((q, v, k) => v > e[q] ? k : q, 0), snr = noise > 0 ? Math.sqrt(Math.max(0, e[top]) / noise) : 999;
  if (!(snr >= 4)) return null;
  const smooth = k => { let v = 0, c = 0; for (let j = Math.max(0, k - 2); j <= Math.min(K - 1, k + 2); j++) { v += e[j]; c++; } return v / c; }, age = k => tStart - t0 + a / sps + (k + 0.5) * STEP;
  /* Kuyruğun görülen sonu: güç gürültüye iner ya da belirgin biçimde yeniden yükselir (başka bir deprem) */
  let end = K, low = Infinity, at = 0;
  for (let k = top + 2; k < end; k++) {
    const v = smooth(k);
    if (v < Math.max(1.2 * noise, 1.35 * rough)) end = k;
    else if (k > top + 2 && v < low) { low = v; at = k; }
    else if (v > 4 * low && k - at > 4) end = at;
  }
  let c = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let k = top + 2; k < end; k++) { const v = smooth(k), t = age(k); if (!(v > 0 && t > 0)) continue; const y = Math.log(v) + 2 * Math.log(t); c++; sx += t; sy += y; sxx += t * t; sxy += t * y; }
  const all = [...e.subarray(0, end)];
  let seen = 0, total = 0;
  for (const v of all) seen += v;
  if (c >= 5) { const b = Math.max(0, -(c * sxy - sx * sy) / (c * sxx - sx * sx)), A = (sy + b * sx) / c; for (let k = end; k < end + 400; k++) all.push(Math.exp(A - 2 * Math.log(age(k)) - b * age(k))); }
  for (const v of all) total += v;
  if (!(seen > 0) || total - seen > UNSEEN * total) return null;
  let run = 0, from = null, to = null;
  for (let k = 0; k < all.length && to === null; k++) {
    const next = run + all[k];
    if (from === null && next >= 0.05 * total) from = k + (0.05 * total - run) / all[k];
    if (next >= 0.95 * total) to = k + (0.95 * total - run) / all[k];
    run = next;
  }
  if (from === null || !(to > from)) return null;
  const raw = (to - from) * STEP, more = Math.max(0, pathDisp(Math.hypot(d, depth ?? 10)) - PATH_REF);
  return { d, dur: Math.max(0.5, raw - Math.min(0.7 * raw, more)), snr, h, err: Math.hypot(0.12, 18 / snr ** 2, 1 - seen / total) };
}

/* İstasyonların tek süresi (s): logaritmaların, belirsizliğe ve uzaklığa göre ağırlıklı sağlam (Huber) ortalaması */
export function combineDurations(rows) {
  if (!rows?.length) return null;
  const flat = rows.filter(r => r.h), use = (flat.length >= 2 ? flat : rows).map(r => [Math.log(r.dur), 1 / (r.err ** 2 + 0.04 + (Math.max(0, r.d - 60) / 200) ** 2)]);
  let m = quantile(use.map(u => u[0]), 0.5);
  for (let k = 0; k < 20; k++) { let s = 0, w = 0; for (const [v, u] of use) { const g = u * Math.min(1, 0.35 / Math.max(1e-9, Math.abs(v - m))); s += g * v; w += g; } m = s / w; }
  return Math.round(Math.exp(m) * 10) / 10;
}

/* Saklanmış 20 Hz dalga çizimlerinden (store.waves) gerçek sarsıntı süresi */
export function wavesDuration(waves, ev) {
  if (!Array.isArray(waves) || !waves.length || !ev) return null;
  const rows = [], depth = ev.depth ?? 10;
  for (const w of waves) {
    if (!w?.x || w.t == null || w.d == null) continue;
    const scale = c => {
      const a = w.x[c];
      if (!a?.length) return null;
      const pk = w.peak?.[c] || 1, out = new Float64Array(a.length);
      for (let i = 0; i < a.length; i++) out[i] = a[i] * pk / 999;
      return out;
    };
    const r = Math.hypot(w.d, depth), tp = w.p ?? ev.t0 + r / 6, ts = w.s ?? ev.t0 + r / 3.45;
    const m = stationDuration([scale(0), scale(1), scale(2)], w.sps || 20, w.kind || "vel", w.t, tp, ts, w.d, depth, ev.mag, ev.t0);
    if (m) rows.push(m);
  }
  return combineDurations(rows);
}
