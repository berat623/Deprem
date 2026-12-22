"""1B hız modelinde ilk varış zamanları ve kaynaktan çıkış açıları (P ve S)."""
import math

import numpy as np
from numba import njit

R = 6371.0
# Türkiye ortalama modeli: derinlik (km), Vp, Vs (km/s). Aynı derinliğin tekrarı süreksizliktir.
# Kabuk ve Moho, Aralık 2026'da KOERI/EarthScope kayıtlı 6 depremin kendi P/S piklerimizle uydurulmasından gelir.
MODEL = np.array([
    [0, 5.20, 2.93], [5, 5.75, 3.24], [20, 6.25, 3.52], [39, 6.55, 3.69],
    [39, 7.80, 4.38], [90, 8.00, 4.48], [210, 8.30, 4.52], [410, 9.03, 4.87],
    [410, 9.36, 5.08], [660, 10.2, 5.61], [660, 10.79, 5.96], [760, 11.06, 6.21]])
XMAX = 1600                       # km, 1 km adım
DEPTHS = np.r_[np.arange(0, 50, 1.0), np.arange(50, 251, 5.0)]
P, S, PG, SG, TOFF = 0, 1, 2, 3, 4   # ilk varış P/S, yalnız kabuktan gelen Pg/Sg; çıkış açıları TOFF + sütun
CRUST = 20.0                      # km; Pg/Sg bundan derine inmez


@njit(cache=True, nogil=True)
def _refractors(z, top, v):
    """z derinliğindeki kaynak için her arayüzün (tau, kritik uzaklık, p) değeri."""
    n = len(v)
    js = 0
    while js + 1 < n and top[js + 1] <= z:
        js += 1
    tau, xc, ps = np.full(n, 1e9), np.full(n, 1e9), np.zeros(n)
    vmax = v[0]
    for k in range(1, n):
        if k > js and v[k] > vmax:
            p, a, b = 1 / v[k], 0.0, 0.0
            for i in range(k):
                h = top[i + 1] - top[i]
                if i == js:
                    h += top[i + 1] - z
                elif i > js:
                    h *= 2
                c = math.sqrt(1 - (p * v[i]) ** 2)
                a += h * c / v[i]
                b += h * p * v[i] / c
            tau[k], xc[k], ps[k] = a, b, p
        vmax = max(vmax, v[k])
    return js, tau, xc, ps


@njit(cache=True, nogil=True)
def _direct(x, z, js, top, v):
    if z <= 0:
        return x / v[0], 90.0
    vmax = 0.0
    for i in range(js + 1):
        vmax = max(vmax, v[i])
    lo, hi = 0.0, 1 / vmax
    for _ in range(60):
        p, d = (lo + hi) / 2, 0.0
        for i in range(js + 1):
            h = (z if i == js else top[i + 1]) - top[i]
            s = p * v[i]
            d += h * s / math.sqrt(max(1e-18, 1 - s * s))
        if d < x:
            lo = p
        else:
            hi = p
    p, t = lo, lo * x
    for i in range(js + 1):
        h = (z if i == js else top[i + 1]) - top[i]
        t += h * math.sqrt(max(0.0, 1 - (p * v[i]) ** 2)) / v[i]
    return t, 180 - math.degrees(math.asin(min(1.0, p * v[js])))


@njit(cache=True, nogil=True)
def _arrivals(xs, z, top, v, kmax):
    js, tau, xc, ps = _refractors(z, top, v)
    t, a = np.empty(len(xs)), np.empty(len(xs))
    for n in range(len(xs)):
        t[n], a[n] = _direct(xs[n], z, js, top, v)
        for k in range(js + 1, kmax):
            if xs[n] >= xc[k] and tau[k] + ps[k] * xs[n] < t[n]:
                t[n], a[n] = tau[k] + ps[k] * xs[n], math.degrees(math.asin(ps[k] * v[js]))
    return t, a


def first_arrival(x, z, top, v):
    """Düz, sabit hızlı katmanlarda ilk varış: (saniye, çıkış açısı°; 0 = aşağı, 180 = yukarı)."""
    t, a = _arrivals(np.array([float(x)]), float(z), np.asarray(top, float), np.asarray(v, float), len(v))
    return float(t[0]), float(a[0])


def _thin_layers(model):
    """Parçalı doğrusal model → Dünya'yı düzleştiren dönüşümle ince katmanlar."""
    edges = np.unique(np.r_[np.arange(0, 60, 1.0), np.arange(60, 200, 2.5), np.arange(200, 761, 5.0), model[:, 0]])
    edges = edges[edges <= model[-1, 0]]
    mid = (edges[:-1] + edges[1:]) / 2
    f = R / (R - mid)
    # np.interp süreksizlikte sağ değeri verir; orta noktalar hiçbir zaman süreksizliğe denk gelmez
    return R * np.log(R / (R - edges[:-1])), np.interp(mid, model[:, 0], model[:, 1]) * f, np.interp(mid, model[:, 0], model[:, 2]) * f


def build_table(model=MODEL):
    """[derinlik, uzaklık, (tP, tS, tPg, tSg, çıkış açıları ×4)] tablosu."""
    top, vp, vs = _thin_layers(np.asarray(model, float))
    xs = np.arange(XMAX + 1.0)
    out = np.empty((len(DEPTHS), len(xs), 8), np.float32)
    for i, z in enumerate(DEPTHS):
        zf = R * math.log(R / (R - z))
        kc = int(np.searchsorted(top, max(R * math.log(R / (R - CRUST)), zf)))
        for c, v, k in ((P, vp, len(vp)), (S, vs, len(vs)), (PG, vp, kc), (SG, vs, kc)):
            out[i, :, c], out[i, :, TOFF + c] = _arrivals(xs, zf, top, v, k)
    return out


@njit(cache=True, nogil=True)
def lookup(tab, x, z, col):
    """Tablodan çift doğrusal aradeğer (menzil dışı uç değere sabitlenir)."""
    x = min(max(x, 0.0), XMAX - 1e-3)
    zi = min(max(z if z <= 50 else 50 + (z - 50) / 5, 0.0), tab.shape[0] - 1.001)
    i, j = int(zi), int(x)
    a, b = zi - i, x - j
    return ((1 - a) * ((1 - b) * tab[i, j, col] + b * tab[i, j + 1, col])
            + a * ((1 - b) * tab[i + 1, j, col] + b * tab[i + 1, j + 1, col]))


@njit(cache=True, nogil=True)
def takeoff(tab, x, z, col):
    """En yakın düğümün çıkış açısı (yukarı/aşağı ışınlar ortalanmaz)."""
    zi = z if z <= 50 else 50 + (z - 50) / 5
    return tab[min(int(zi + 0.5), tab.shape[0] - 1), min(int(x + 0.5), XMAX), TOFF + col]
