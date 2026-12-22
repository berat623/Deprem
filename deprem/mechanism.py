"""Odak mekanizması: fay düzlemleri (doğrultu/eğim/kayma), ilk hareket yönü ve S/P genlik oranından çözüm.
Eksenler: x = kuzey, y = doğu, z = aşağı (Aki ve Richards)."""
import math
from dataclasses import dataclass

import numpy as np
from numba import njit, prange

VP3VS3 = 5.2            # uzak alan S/P genlik çarpanı, (Vp/Vs)³
MIN_POL = 8


@njit(cache=True, nogil=True)
def _tensor6(s, d, r):
    s, d, r = math.radians(s), math.radians(d), math.radians(r)
    sd, cd, s2d, c2d = math.sin(d), math.cos(d), math.sin(2 * d), math.cos(2 * d)
    sr, cr, ss, cs, s2s, c2s = math.sin(r), math.cos(r), math.sin(s), math.cos(s), math.sin(2 * s), math.cos(2 * s)
    return (-(sd * cr * s2s + s2d * sr * ss * ss), sd * cr * s2s - s2d * sr * cs * cs, s2d * sr,
            sd * cr * c2s + 0.5 * s2d * sr * s2s, -(cd * cr * cs + c2d * sr * ss), -(cd * cr * ss - c2d * sr * cs))


def tensor(strike, dip, rake):
    a, b, c, d, e, f = _tensor6(strike, dip, rake)
    return np.array([[a, d, e], [d, b, f], [e, f, c]])


def _sdr(n, u):
    """Fay normali ve kayma vektöründen (doğrultu, eğim, kayma açısı)."""
    if n[2] > 0:
        n, u = -n, -u
    dip = math.acos(min(1.0, max(-1.0, -n[2])))
    s = math.atan2(-n[0], n[1]) if math.sin(dip) > 1e-6 else 0.0
    rake = math.atan2(-u[2] / max(math.sin(dip), 1e-9), u[0] * math.cos(s) + u[1] * math.sin(s))
    return math.degrees(s) % 360, math.degrees(dip), math.degrees(rake)


def axes(m):
    """Öz ayrışım: (özdeğerler, P, B, T birim vektörleri)."""
    w, v = np.linalg.eigh(np.asarray(m, float))
    return w, v[:, 0], v[:, 1], v[:, 2]


def planes(m):
    """Moment tensörünün en iyi çift-kuvvet düzlemleri."""
    _, p, _, t = axes(m)
    n, u = (t + p) / math.sqrt(2), (t - p) / math.sqrt(2)
    return _sdr(n, u), _sdr(u, n)


def auxiliary(strike, dip, rake):
    a, b = planes(tensor(strike, dip, rake))
    e = lambda q: abs((q[0] - strike + 180) % 360 - 180) + abs(q[1] - dip)
    return a if e(a) > e(b) else b


def plunge(v):
    """Eksenin (azimut, dalım) değeri, alt yarıküre."""
    v = -v if v[2] < 0 else v
    return math.degrees(math.atan2(v[1], v[0])) % 360, math.degrees(math.asin(min(1.0, v[2])))


def kagan(a, b):
    """İki çift-kuvvet çözümü arasındaki en küçük dönme açısı (°)."""
    def basis(q):
        _, p, _, t = axes(tensor(*q))
        return np.c_[t, p, np.cross(t, p)]
    r = basis(a).T @ basis(b)
    return min(math.degrees(math.acos(min(1.0, max(-1.0, (np.trace(r * np.array(d)) - 1) / 2))))
               for d in ((1, 1, 1), (1, -1, -1), (-1, 1, -1), (-1, -1, 1)))


def style(m):
    """Fay türü, en dik eksene göre. İki düzlemden hangisinin gerçek fay olduğuna bağlı değildir."""
    p, b, t = (abs(v[2]) for v in axes(m)[1:])                 # dalımların sinüsü
    if b > max(p, t):
        return "Doğrultu atımlı" + ("" if b > 0.866 else f" ({'normal' if p > t else 'ters'} bileşenli)")
    return ("Normal" if p > t else "Ters") + ("" if b < 0.5 else " (yanal bileşenli)")


def radiation(m, az, ih):
    """P, SV, SH ışınım katsayıları; ih: çıkış açısı (0 = aşağı)."""
    a, i = np.radians(az), np.radians(ih)
    g = np.array([np.sin(i) * np.cos(a), np.sin(i) * np.sin(a), np.cos(i)])
    v = np.array([np.cos(i) * np.cos(a), np.cos(i) * np.sin(a), -np.sin(i)])
    h = np.array([-np.sin(a), np.cos(a), np.zeros_like(a)])
    q = np.asarray(m) @ g
    return (g * q).sum(0), (v * q).sum(0), (h * q).sum(0)


def polarity(x, i):
    """Düşey hız kaydında ilk hareketin yönü (+1 yukarı, −1 aşağı) ve güveni (0–1)."""
    if i < 330 or i + 60 > len(x):
        return 0, 0.0
    n = x[i - 300:i - 30]
    m, sd = n.mean(), n.std() + 1e-30
    y = (x[i - 25:i + 45] - m) / sd
    for j in range(len(y) - 3):
        if abs(y[j]) > 4 and (np.sign(y[j:j + 3]) == np.sign(y[j])).all():
            k = j
            while k < len(y) and y[k] * y[j] > 0:
                k += 1
            return int(np.sign(y[j])), float(np.clip((np.abs(y[j:k]).max() - 4) / 14, 0, 1))
    return 0, 0.0


@dataclass
class Mechanism:
    plane1: tuple
    plane2: tuple
    m: np.ndarray             # birim çift-kuvvet tensörü
    misfit: float             # ağırlıklı ters polarite oranı
    spread: float             # kabul edilen çözümlerin ortalamadan sapması (°)
    quality: str              # A (çok iyi) – D (zayıf)
    n: int


@njit(cache=True, nogil=True, parallel=True)
def _grid(g, v, h, pol, w, sp, step):
    ns, nd, nr = 360 // step, 90 // step, 360 // step
    fp, fs = np.empty((ns, nd, nr)), np.empty((ns, nd, nr))
    wt = w.sum()
    for a in prange(ns):
        for b in range(nd):
            for c in range(nr):
                m0, m1, m2, m3, m4, m5 = _tensor6(a * step, (b + 1) * step, c * step - 180)
                e = q = 0.0
                k = 0
                for j in range(len(pol)):
                    t0 = m0 * g[0, j] + m3 * g[1, j] + m4 * g[2, j]
                    t1 = m3 * g[0, j] + m1 * g[1, j] + m5 * g[2, j]
                    t2 = m4 * g[0, j] + m5 * g[1, j] + m2 * g[2, j]
                    p = g[0, j] * t0 + g[1, j] * t1 + g[2, j] * t2
                    if pol[j] * p < 0:
                        e += w[j] * min(1.0, 0.25 + 1.5 * abs(p))          # düğüm düzlemine yakın hata hoş görülür
                    if not math.isnan(sp[j]):
                        s = math.hypot(v[0, j] * t0 + v[1, j] * t1 + v[2, j] * t2, h[0, j] * t0 + h[1, j] * t1)
                        q += min(1.0, abs(sp[j] - math.log10((s * VP3VS3 + 0.05) / (abs(p) + 0.05))))
                        k += 1
                fp[a, b, c], fs[a, b, c] = e / wt, q / k if k else 0.0
    return fp, fs


def first_motion(az, ih, pol, w, logsp, step=5):
    """Polarite ve (varsa) S/P oranlarıyla ızgara araması. Yetersiz veride None."""
    az, ih, pol, w, sp = (np.asarray(x, float) for x in (az, ih, pol, w, logsp))
    k = (pol != 0) & (w > 0.05)
    if k.sum() < MIN_POL:
        return None
    az, ih, pol, w, sp = az[k], ih[k], pol[k], w[k], sp[k]
    a, i = np.radians(az), np.radians(ih)
    g = np.array([np.sin(i) * np.cos(a), np.sin(i) * np.sin(a), np.cos(i)])
    v = np.array([np.cos(i) * np.cos(a), np.cos(i) * np.sin(a), -np.sin(i)])
    fp, fs = _grid(g, v, np.array([-np.sin(a), np.cos(a), np.zeros_like(a)]), pol, w, sp, step)
    cost = fp + 0.35 * fs
    ok = np.argwhere(cost <= cost.min() + 0.04)
    ok = ok[np.argsort(cost[tuple(ok.T)])[:600]]
    sols = [(x * step, (y + 1) * step, z * step - 180) for x, y, z in ok]
    mean = sum(tensor(*q) for q in sols)
    p1, p2 = planes(mean)
    spread = float(np.sqrt(np.mean([kagan(p1, q) ** 2 for q in sols[::max(1, len(sols) // 150)]])))
    p, _, _ = radiation(tensor(*p1), az, ih)
    misfit = float(w[p * pol < 0].sum() / w.sum())
    s = np.sort(az)
    gap = np.max(np.diff(np.r_[s, s[0] + 360]))
    rank = max(0 if spread <= 25 and misfit <= .15 else 1 if spread <= 35 and misfit <= .2 else 2 if spread <= 45 and misfit <= .3 else 3,
               0 if gap <= 110 else 1 if gap <= 150 else 2 if gap <= 210 else 3, 0 if len(az) >= 14 else 1 if len(az) >= 10 else 2)
    return Mechanism(p1, p2, tensor(*p1), misfit, spread, "ABCD"[rank], int(k.sum()))
