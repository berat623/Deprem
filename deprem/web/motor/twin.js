/* Aynı yerde saniyeler arayla olan iki deprem. Seçici, ikinci P'yi ilkinin dalgaları içinde görmez ve ikisi tek deprem gibi çözülür; oysa ikincisi, kaydı her istasyonun her bileşeninde aynı gecikmeyle yineler.
   Beyazlatılmış özilintilerin yığınında bu gecikme birikir, yerin kendi yankıları istasyondan istasyona değiştiği için söner: 321 tek depremde yığın en çok 0,115; üçte biri büyüklüğünde bir ikizde bile 0,22.
   shortcut: yalnız dalga biçimi benzeyen (aynı kırıktaki) ikizi bulur; 20 saniyeden kısa arayla komşu bir yerde olan depremi seçici de çoğu istasyonda görmez, o iş ancak birden çok depremi ayırabilen bir seçiciyle olur */
import { quantile } from "./dsp.js";

const SPS = 20, N = 2048, BAND = [1.5, 9], NEAR = 200, MOST = 14;               // çizim kayıtlarının örnekleme hızı; Fourier boyu; Hz; km; istasyon
export const LATEST = 3;                                                        // s; daha geç gelen yankı ikiz sayılmaz: artık yerin kendi yankısıyla, S ve yüzey dalgasıyla karışır (canlıda 4–7 s'lik bütün ilanlar yanlıştı), gerçekse seçici ayrı deprem olarak görür
export const SURE = 0.17, WEAK = 0.13;                                          // ikizin ilan edildiği ve ilandan vazgeçildiği yığın değerleri

function fft(re, im) {
  for (let i = 1, j = 0; i < N; i++) {
    let b = N >> 1;
    for (; j & b; b >>= 1) j ^= b;
    j ^= b;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let L = 2; L <= N; L <<= 1) for (let k = 0; k < L / 2; k++) {
    const c = Math.cos(2 * Math.PI * k / L), s = -Math.sin(2 * Math.PI * k / L);
    for (let p = k; p < N; p += L) { const q = p + L / 2, x = re[q] * c - im[q] * s, y = re[q] * s + im[q] * c; re[q] = re[p] - x; im[q] = im[p] - y; re[p] += x; im[p] += y; }
  }
}

/* x'in a–b arasının özilintisi; güç tayfı 2,5 Hz genişlikte düzleştirilir ki depremin kendi titreşimi ikiz sanılmasın */
function auto(x, a, b) {
  const m = Math.min(b - a, N / 2), re = new Float64Array(N), im = new Float64Array(N), hz = k => k * SPS / N, half = Math.round(1.25 * N / SPS);
  if (m < 8 * SPS) return null;
  let mean = 0;
  for (let i = 0; i < m; i++) mean += x[a + i] / m;
  for (let i = 0; i < m; i++) re[i] = (x[a + i] - mean) * Math.min(1, i / 10, (m - i) / 40);
  fft(re, im);
  const power = Float64Array.from({ length: N / 2 }, (_, k) => re[k] ** 2 + im[k] ** 2), sum = new Float64Array(N / 2 + 1);
  power.forEach((v, k) => { sum[k + 1] = sum[k] + v; });
  re.fill(0); im.fill(0);
  for (let k = 1; k < N / 2; k++) if (hz(k) > BAND[0] && hz(k) < BAND[1]) {
    const lo = Math.max(0, k - half), hi = Math.min(N / 2, k + half);
    re[k] = re[N - k] = Math.min(1, hz(k) - BAND[0], BAND[1] - hz(k)) * power[k] / ((sum[hi] - sum[lo]) / (hi - lo) + 1e-30);
  }
  fft(re, im);
  return re.subarray(0, 10 * SPS).map(v => v / re[0]);
}

/* plots: engine.snapshot çıktısı; from: aranacak en kısa gecikme (s; depremin kendi kırılma süresi ikiz sanılmasın).
   → { lag: ikincinin gecikmesi (s), top: yığın değeri, share: küçüğün genliği / büyüğünki, late: büyük olan ikincisi mi } ya da yeterli kayıt yoksa null */
export function echo(plots, from = 0.8) {
  const use = plots.filter(w => w.p && w.d < NEAR).slice(0, MOST), stack = new Float64Array(10 * SPS), ends = w => [w.p - w.t, (w.s ?? w.p + w.d / 8) - w.t].map(v => Math.round(v * SPS));
  let n = 0, sta = 0;
  for (const w of use) {
    const [p, s] = ends(w), rows = w.x.map(c => c && auto(c, Math.max(0, p - 10), Math.min(c.length, s + Math.round((14 + 0.05 * w.d) * SPS)))).filter(r => r);
    for (const r of rows) r.forEach((v, k) => { stack[k] += v; });
    n += rows.length; sta += rows.length > 0;
  }
  if (sta < 5 || n < 10) return null;
  let k = Math.max(Math.round(0.8 * SPS), Math.ceil(from * SPS));
  if (k > LATEST * SPS) return null;
  for (let i = k + 1; i <= LATEST * SPS; i++) if (stack[i] > stack[k]) k = i;
  const [a, b, c] = [-1, 0, 1].map(i => stack[k + i] / n), top = b, r = Math.min(0.5, top / 0.92), bend = 2 * b - a - c;
  /* Büyük olan ikincisiyse P'den ve S'den sonraki ilk gecikme süresinin enerjisi ikinciden çok azdır; tek depremde dalga tersine söner */
  const energy = (x, i) => { let e = 0; for (let j = i; j < i + k; j++) e += (x[j] - 1.2 * x[j - 1] + 0.4 * x[j - 2]) ** 2 || 0; return e; }, grow = [];
  for (const w of use) { const [p, s] = ends(w); if (p > 2 && p + 2 * k < s) grow.push(Math.log((energy(w.x[0], p + k) + 1) / (energy(w.x[0], p) + 1))); for (const x of w.x.slice(1)) if (x && w.s && s + 2 * k < x.length) grow.push(Math.log((energy(x, s + k) + 1) / (energy(x, s) + 1))); }
  return { lag: (k + (bend > 0 ? (c - a) / (2 * bend) : 0)) / SPS, top, share: (1 - Math.sqrt(1 - 4 * r * r)) / (2 * r), late: grow.length > 2 && quantile(grow, 0.5) > 0.6 };
}
