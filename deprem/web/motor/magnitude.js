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

/* Gerçek sarsıntı süresi (Arias D5-95, sn): gürültü tabanı çıkarılmış S dalgası ivme enerjisi + durgun kuyruk kesimi +
   bölgesel yol dağılımı düzeltmesi (R_ref = 15 km; Afshari & Stewart 2016 / Boore & Thompson 2014 doygun eğrisi). Tahmini formül kullanılmaz */
const DUR_HP = {};
const durFilter = (f, sps) => DUR_HP[`${f}|${sps}`] ??= butter(2, f, sps);
const pathDisp = r => 13.5 * (1 - Math.exp(-r / 130));
const PATH_REF = pathDisp(15);

/* Büyüklüğe ve uzaklığa göre kırılma + yol dağılımını kesmeden kapsayan S penceresi uzunluğu (sn) */
export const durationTail = (mag, d) => Math.min(200, Math.max(25, 18 + 1.8 * 10 ** (0.48 * Math.max(1, (mag ?? 3.5) - 3)) + 0.12 * d));

/* Tek istasyondan ölçülen anlamlı sarsıntı süresi. complete=false iken sarsıntı hâlâ sürüyorsa (kuyruk durulmadıysa) erken kesilmiş değer döndürmez (null) */
export function stationDuration(x, sps, kind, tStart, tp, ts, d, depth, mag, { complete = true } = {}) {
  const h = !!(x[1] && x[2]), chans = h ? [x[1], x[2]] : x[0] ? [x[0]] : null;
  if (!chans || !(sps > 0)) return null;
  const n = Math.min(...chans.map(c => c.length));
  if (n < sps * 6) return null;
  const m = mag ?? 3.5, hp = m >= 5.5 ? 0.15 : m >= 4 ? 0.35 : 0.7, sos = durFilter(hp, sps);
  const accs = chans.map(c => {
    const sub = new Float64Array(n), m0 = c[0];
    for (let i = 0; i < n; i++) sub[i] = c[i] - m0;
    const f = sosfilt(sos, sub);
    if (kind === "acc") return f;
    const a = new Float64Array(n);
    for (let i = 1; i < n; i++) a[i] = (f[i] - f[i - 1]) * sps;
    return a;
  });
  const ip = Math.round((tp - tStart) * sps), is = Math.round((ts - tStart) * sps);
  const pwrAt = i => accs.length === 2 ? accs[0][i] * accs[0][i] + accs[1][i] * accs[1][i] : accs[0][i] * accs[0][i];
  const n0a = Math.max(Math.round(1.5 * sps), ip - Math.round(10 * sps)), n0b = Math.min(n - 1, ip - Math.round(0.8 * sps));
  let noisePwr = 0;
  if (n0b - n0a >= Math.round(0.8 * sps)) {
    const blks = [], step = Math.max(1, Math.round(0.5 * sps));
    for (let i = n0a; i + step <= n0b; i += step) {
      let sum = 0;
      for (let j = i; j < i + step; j++) sum += pwrAt(j);
      blks.push(sum / step);
    }
    if (blks.length) noisePwr = quantile(blks, 0.5);
  }
  const iStart = Math.max(0, d < 20 ? Math.max(0, ip - Math.round(0.5 * sps)) : Math.max(ip, is - Math.round(1.5 * sps)));
  const iMax = Math.min(n, is + Math.round(durationTail(m, d) * sps));
  if (iMax <= iStart + Math.round(1.5 * sps)) return null;
  const len = iMax - iStart, raw = new Float64Array(len);
  let peakPwr = 0;
  for (let i = 0; i < len; i++) { const p = pwrAt(iStart + i); raw[i] = p; if (p > peakPwr) peakPwr = p; }
  const snr = noisePwr > 0 ? Math.sqrt(peakPwr / noisePwr) : 999;
  if (snr < 6) return null;
  const win = Math.max(1, Math.round(sps)), env = new Float64Array(len);
  let run = 0, peakEnv = 0, peakIdx = 0;
  for (let i = 0; i < len; i++) {
    run += raw[i];
    if (i >= win) run -= raw[i - win];
    const e = Math.sqrt(run / Math.min(i + 1, win));
    env[i] = e;
    if (e > peakEnv) { peakEnv = e; peakIdx = i; }
  }
  const quietThr = Math.max(2.5 * Math.sqrt(noisePwr), 0.04 * peakEnv), holdNeed = Math.round((m >= 5 ? 6 : 3) * sps);
  let quietRun = 0, stopIdx = len;
  for (let i = peakIdx; i < len; i++) {
    if (env[i] < quietThr) { if (++quietRun >= holdNeed) { stopIdx = i - holdNeed + 1; break; } }
    else quietRun = 0;
  }
  if (!complete && stopIdx === len) return null;
  const floor = noisePwr * 3, sig = new Float64Array(stopIdx);
  let tot = 0;
  for (let i = 0; i < stopIdx; i++) { const p = raw[i] - floor; if (p > 0) { sig[i] = p; tot += p; } }
  if (tot <= 0) return null;
  let cur = 0, i5 = -1, i95 = stopIdx - 1;
  for (let i = 0; i < stopIdx; i++) {
    cur += sig[i];
    if (i5 < 0 && cur >= 0.05 * tot) i5 = i;
    if (cur >= 0.95 * tot) { i95 = i; break; }
  }
  const d595 = (i95 - i5) / sps;
  if (!(d595 > 0)) return null;
  const r = Math.hypot(d, depth ?? 10), excess = Math.max(0, pathDisp(r) - PATH_REF);
  const dur = Math.max(0.5, Math.min(180, d595 - Math.min(0.7 * d595, excess)));
  return { d, dur, snr, h };
}

/* İstasyon ölçümlerinden tek kesin sarsıntı süresi (sn): önce yakın, yüksek SNR yatay istasyonların ortancası */
export function combineDurations(rows) {
  if (!rows?.length) return null;
  const h = rows.filter(r => r.h), base = h.length >= 2 ? h : rows;
  const hi = base.filter(r => r.snr >= 12), good = hi.length >= 3 ? hi : base;
  const sorted = [...good].sort((a, b) => a.d - b.d);
  const near = sorted.filter(r => r.d <= 150), pick = (near.length >= 3 ? near : sorted).slice(0, 8);
  return Math.round(quantile(pick.map(r => r.dur), 0.5) * 10) / 10;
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
    const m = stationDuration([scale(0), scale(1), scale(2)], w.sps || 20, w.kind || "vel", w.t, tp, ts, w.d, depth, ev.mag, { complete: true });
    if (m) rows.push(m);
  }
  return combineDurations(rows);
}
