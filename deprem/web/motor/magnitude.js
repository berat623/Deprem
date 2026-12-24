/* Yerel büyüklük (ML, Wood-Anderson) ve ilk saniyelerin P dalgasından erken büyüklük. Python sürümü: deprem/magnitude.py */
import { absmax, butter, mean, quantile, sosfilt, std } from "./dsp.js";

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

/* Hutton ve Boore (1987) uzaklık azalımı */
export const ml = (mm, rhyp) => Math.log10(Math.max(mm, 1e-9)) + 1.11 * Math.log10(rhyp / 100) + 0.00189 * (rhyp - 100) + 3;
/* Küçük depremde mikrosismik gürültü süzülür, büyükte uzun periyot korunur */
export const corner = m => m < 3 ? 1 : m < 4.5 ? 0.5 : 0.1;
/* Bu büyüklükteki depremin ölçülebildiği en büyük uzaklık (km) */
export const reach = m => Math.min(600, Math.max(100, 150 * (m - 1)));

/* Ölçüm depremin değil, bozuk bir istasyonun ya da o anki gürültünün mü? S'si seçilemeyen istasyonun `cap` değeri depremin en çok hangi büyüklükte olabileceğini söyler:
   benzer uzaklıkta ya da yakında olup bu büyüklüğü yalanlayanlar en az iki ve destekleyenlerin bir buçuk katından çoksa evet */
export function stray(r, all) {
  const against = all.filter(o => o.d <= 1.5 * r.d && o.cap < r.ml - 1).length;
  return against >= 2 && against > 1.5 * all.filter(o => o.stage === "S" && o.ml !== null && o.ml > r.ml - 1).length;
}

/* Büyüklüğe giren S ölçümleri: [uzaklık, büyüklük]. Yalnız ivmeölçeri ya da tek düşeyi olan istasyon (`town`) kasabanın yumuşak zeminindedir, 0,3 birim yüksek ölçer (Aralık 2026, 38 ölçüm):
   200 km içinde üç hızölçer varsa alınmaz */
export function chosen(all) {
  const s = all.filter(r => r.stage === "S" && r.ml !== null && !r.stray), rock = s.filter(r => !r.town);
  return (rock.filter(r => r.d < 200).length >= 3 ? rock : s).map(r => [r.d, r.ml]);
}

/* [uzaklık, büyüklük] çiftlerinden [büyüklük, saçılım, sayı]: bulunan büyüklükteki depremin görünemeyeceği uzaklıktakiler atılıp yinelenir */
function settle(sta, estimate) {
  let best = null, far = Infinity;
  for (let k = 0; k < 4; k++) {
    const v = sta.filter(([d, m]) => d <= far && Number.isFinite(m)).sort((a, b) => a[0] - b[0]).map(s => s[1]);
    if (!v.length) break;
    best = estimate(v);
    far = reach(best[0]);
  }
  return best;
}
/* En yakın sekiz ölçümün ortalaması; ortancadan uzak düşenler atılır. Azalım bağıntısı 200 km'den ötede yarım birime varan eksik verir (doğuda) */
export const network = sta => settle(sta, all => {
  const v = all.slice(0, 8);
  const mid = quantile(v, 0.5), lim = Math.max(0.5, 2.5 * 1.48 * quantile(v.map(m => Math.abs(m - mid)), 0.5)), keep = v.filter(m => Math.abs(m - mid) <= lim);
  return [mean(keep), std(keep), keep.length];
});
/* S hiçbir yerde seçilemiyorsa büyüklüğü en sıkı sınırlar (`cap`) söyler */
export const ceiling = caps => settle(caps, v => [quantile(v, 0.25), 0.3, v.length]);
