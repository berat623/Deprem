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
