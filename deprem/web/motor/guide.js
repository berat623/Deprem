/* Yeri bilinen depremin bir istasyondaki P ve S'si: seçicinin olasılığı, dalganın beklendiği anla birleştirilir; tek başına eşiğin altında kalan sönük varış da böyle okunur.
   Uzmanların 580 okumasında (ISC bülteni, 2024) P'nin %97'sini, S'nin %95'ini bulur; deprem öncesinin gürültüsünde P'nin %4'ünü, S'nin %1'ini uydurur.
   Konuma girmez: beklenen an ondan türemiştir, geri beslenirse yanlış yeri doğrular */
import { RISE, onset } from "./picker.js";

const FLOOR = 0.02, LEAST = [0.1, 0.05];                                        // seçicinin hiç görmediği varışın olasılığı; kabul edilen en küçük olasılık (P, S)
export const spread = (d, ph) => ph ? 0.7 + 0.009 * d : 0.5 + 0.006 * d;         // s; beklenen anın belirsizliği (konum, hız modeli)

/* p: 100 Hz olasılık eğrisi; t: beklenen an (s, eğrinin başından); d: uzaklık (km). → [an, olasılık] ya da null */
export function seek(p, t, d, ph) {
  const s = spread(d, ph), b = Math.min(p.length - 50, (t + 2.5 * s) * 100);
  let best = -Infinity, k = -1;
  for (let i = Math.max(100, Math.ceil((t - 2.5 * s) * 100)); i < b; i++) { const v = Math.log(p[i] + FLOOR) - 0.5 * ((i / 100 - t) / s) ** 2; if (v > best) { best = v; k = i; } }
  return k < 0 || p[k] < LEAST[ph] ? null : [(ph ? onset(p, k, RISE) : k) / 100, p[k]];
}
