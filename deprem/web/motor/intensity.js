/* Şiddet (MMI): kayıtlardan ölçülen ve büyüklükten tahmin edilen. Python sürümü: deprem/intensity.py */
const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"], clip = v => Math.min(10, Math.max(1, v));

/* Allen, Wald ve Worden (2012), odak uzaklığı (km) ile; aktif kabuk bölgeleri */
export const predict = (mag, rhyp) => clip(2.085 + 1.428 * mag - 1.402 * Math.log(Math.hypot(rhyp, -0.209 + 2.042 * Math.exp(mag - 5))) + (rhyp > 50 ? 0.078 * Math.log(rhyp / 50) : 0));

/* Bilal ve Askan (2014), Türkiye verisi; zayıf harekette Worden vd. (2012) alt kolu. PGA cm/s², PGV cm/s */
export function fromMotion(pga, pgv) {
  const v = [[pga, 0.132, 3.884, 1.78, 1.55], [pgv, 2.673, 4.340, 3.78, 1.47]].filter(([x]) => x > 0).map(([x, a, b, c, d]) => Math.max(a + b * Math.log10(x), c + d * Math.log10(x)));
  return v.length ? clip(v.reduce((a, b) => a + b) / v.length) : null;
}

/* Şiddetin `level` değerine düştüğü dışmerkez uzaklığı (km); hiç ulaşmıyorsa 0 */
export function radius(mag, depth, level) {
  if (predict(mag, Math.max(depth, 1)) < level) return 0;
  let lo = 0, hi = 1500;
  for (let k = 0; k < 40; k++) { const m = (lo + hi) / 2; if (predict(mag, Math.hypot(m, depth)) > level) lo = m; else hi = m; }
  return lo;
}
export const roman = i => ROMAN[Math.min(9, Math.max(0, Math.round(i) - 1))];
