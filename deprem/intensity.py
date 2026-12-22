"""Şiddet (MMI): kayıtlardan ölçülen ve büyüklükten tahmin edilen."""
import math

ROMAN = ("I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X")


def predict(mag, rhyp):
    """Allen, Wald ve Worden (2012), odak uzaklığı (km) ile; aktif kabuk bölgeleri."""
    rm = -0.209 + 2.042 * math.exp(mag - 5)
    i = 2.085 + 1.428 * mag - 1.402 * math.log(math.hypot(rhyp, rm))
    if rhyp > 50:
        i += 0.078 * math.log(rhyp / 50)
    return min(10.0, max(1.0, i))


def from_motion(pga=None, pgv=None):
    """Bilal ve Askan (2014), Türkiye verisi; zayıf harekette Worden vd. (2012) alt kolu. PGA cm/s², PGV cm/s."""
    v = [max(a + b * math.log10(x), c + d * math.log10(x))
         for x, a, b, c, d in ((pga, 0.132, 3.884, 1.78, 1.55), (pgv, 2.673, 4.340, 3.78, 1.47)) if x and x > 0]
    return min(10.0, max(1.0, sum(v) / len(v))) if v else None


def radius(mag, depth, level):
    """Şiddetin `level` değerine düştüğü dışmerkez uzaklığı (km); hiç ulaşmıyorsa 0."""
    if predict(mag, max(depth, 1.0)) < level:
        return 0.0
    lo, hi = 0.0, 1500.0
    for _ in range(40):
        m = (lo + hi) / 2
        lo, hi = (m, hi) if predict(mag, math.hypot(m, depth)) > level else (lo, m)
    return lo


def roman(i):
    return ROMAN[min(9, max(0, round(i) - 1))]
