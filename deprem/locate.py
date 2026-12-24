"""Odak konumu: aykırı değere dayanıklı (Student-t) olasılık üzerinde daralan ızgara araması ve belirsizlik."""
import math
from dataclasses import dataclass

import numpy as np
from numba import njit, prange

from .geo import dist_az
from .ttimes import P, PG, S, SG, lookup, takeoff

NU = 2.5                                       # Student-t serbestlik derecesi: küçük = aykırıya daha hoşgörülü
Z0 = np.array([3, 7, 11, 16, 23, 32, 45, 65, 90, 125, 165.0])
DEFAULT_DEPTH = 10.0


@dataclass
class Solution:
    lat: float
    lon: float
    depth: float
    t0: float
    rms: float
    smaj: float           # %90 güven elipsi yarı eksenleri (km) ve büyük eksen azimutu
    smin: float
    saz: float
    zerr: float           # derinlik belirsizliği, 1 sigma (km)
    fixed: bool           # derinlik veriden çözülemedi, varsayılan değere sabitlendi
    gap: float
    dmin: float
    res: np.ndarray       # pik başına artık (s)
    dist: np.ndarray
    az: np.ndarray
    toff: np.ndarray      # kaynaktan çıkış açısı (°), 0 = aşağı
    col: np.ndarray       # kullanılan faz dalı (ttimes sütunu)


@njit(cache=True, nogil=True)
def _branch(tab, x, z, ph, tt):
    """Gözlenen seyahat süresine en yakın faz dalı: (artık, sütun). Beklenen dal hafifçe kayrılır."""
    if ph == 0:
        a, b, ca, cb = lookup(tab, x, z, P), lookup(tab, x, z, PG), P, PG      # uzakta ilk varış Pn, sonra güçlü Pg
    else:
        a, b, ca, cb = lookup(tab, x, z, SG), lookup(tab, x, z, S), SG, S      # S'de çoğunlukla Sg seçilir
    if x > 120 and abs(tt - b) + 0.7 < abs(tt - a):
        return tt - b, cb
    return tt - a, ca


@njit(cache=True, nogil=True)
def _node(x, z, ph, t, sig, w, tab):
    """Tek düğüm: en iyi oluş zamanı ve maliyet (−log olasılık)."""
    n = len(t)
    r = np.empty(n)
    for j in range(n):
        r[j] = t[j] - lookup(tab, x[j], z, P if ph[j] == 0 else SG)
    o = np.argsort(r)
    c, half, t0 = 0.0, w.sum() / 2, r[o[n // 2]]
    for j in o:                                                    # ağırlıklı ortanca başlangıcı
        c += w[j]
        if c >= half:
            t0 = r[j]
            break
    cost = 0.0
    for it in range(5):
        a = b = cost = 0.0
        for j in range(n):
            e = _branch(tab, x[j], z, ph[j], t[j] - t0)[0]
            q = (e / sig[j]) ** 2
            cost += w[j] * (NU + 1) / 2 * math.log(1 + q / NU)
            k = w[j] * (NU + 1) / (NU + q) / sig[j] ** 2
            a += k
            b += k * e
        if it < 4:
            t0 += b / a
    # Zayıf ön bilgi: kabuk depremlerinin derinlik dağılımı (ortanca 10 km). Yerel hız farkı, yakın istasyon yokken
    # derinliği yüzeye yapıştırır; veri gerçekten sığ ya da derin olduğunu gösteriyorsa bu terim yenilir.
    u = math.log(max(z, 0.5) / 10)
    return cost + 0.5 * (u / (0.6 if u < 0 else 0.9)) ** 2, t0


@njit(cache=True, nogil=True, parallel=True)
def _grid(lats, lons, zs, sla, slo, ph, t, sig, w, tab):
    nh, nz = len(lats), len(zs)
    cost, t0 = np.empty((nh, nz)), np.empty((nh, nz))
    for h in prange(nh):
        x = np.empty(len(t))
        for j in range(len(t)):
            x[j] = dist_az(lats[h], lons[h], sla[j], slo[j])[0]
        for k in range(nz):
            cost[h, k], t0[h, k] = _node(x, zs[k], ph, t, sig, w, tab)
    return cost, t0


def _mesh(lat, lon, half, n):
    y, x = np.meshgrid(np.linspace(-half, half, n), np.linspace(-half, half, n), indexing="ij")
    return lat + y.ravel() / 111.2, lon + x.ravel() / (111.32 * math.cos(math.radians(lat))), x.ravel(), y.ravel()


def sigma(dist, ph):
    """Pik + hız modeli belirsizliği (s)."""
    return np.where(ph == 0, 0.15 + np.minimum(0.0035 * dist, 1.5), 0.35 + np.minimum(0.006 * dist, 2.5))


def _dists(lat, lon, sla, slo):
    return np.array([dist_az(lat, lon, a, b) for a, b in zip(sla, slo)]).reshape(-1, 2).T


def locate(sla, slo, ph, t, tab, w=None, start=None, depth=None, zmax=200.0, pull=None):
    """sla/slo: pik istasyon konumları; ph: 0 = P, 1 = S; t: varış zamanları (istasyon düzeltmesi uygulanmış). pull(enlem, boylam): yerin ön bilgisi (−log olasılık)."""
    sla, slo, ph, t = np.asarray(sla, float), np.asarray(slo, float), np.asarray(ph, np.int64), np.asarray(t, float)
    w = np.ones(len(t)) if w is None else np.asarray(w, float)
    ref = t.min()
    tr = t - ref
    first = np.argmin(np.where(ph == 0, tr, np.inf))
    lat, lon = (start[0], start[1]) if start else (sla[first], slo[first])

    def lean(cost, la, lo):
        return cost + pull(la, lo)[:, None] if pull else cost

    def descend(lat, lon, half, depth):
        zs = np.array([depth]) if depth is not None else Z0[Z0 <= zmax]
        sig, k = sigma(_dists(lat, lon, sla, slo)[0], ph) * 1.5, 0
        while half > 0.6:
            la, lo, _, _ = _mesh(lat, lon, half, 15)
            cost = lean(_grid(la, lo, zs, sla, slo, ph, tr, sig, w, tab)[0], la, lo)
            h, d = np.unravel_index(cost.argmin(), cost.shape)
            edge = abs(la[h] - lat) * 111.2 > 0.95 * half or abs(lo[h] - lon) * 111.32 * math.cos(math.radians(lat)) > 0.95 * half
            lat, lon, z = float(la[h]), float(lo[h]), float(zs[d])
            k += 1
            if not (edge and k < 12):                               # en iyi düğüm kenardaysa daraltma, kaydır
                half *= 0.42
            sig = sigma(_dists(lat, lon, sla, slo)[0], ph)
            if depth is None and half < 60:
                span = max(1.2, half * 0.8)
                zs = np.unique(np.clip(z + np.linspace(-span, span, 9), 0.5, zmax))
        return cost.min() + w @ np.log(sig), lat, lon, z, sig       # log σ: uzak kaynak, belirsizliği büyük diye daha iyi görünmesin
    # Kaba ızgara yakındaki dar çukuru atlayıp uzaktaki geniş çukura düşebilir: başlangıcın çevresi ayrıca ince aranır
    score, lat, lon, z, sig = min((descend(lat, lon, half, depth) for half in ((120.0, 40.0) if start else (300.0,))), key=lambda r: r[0])
    # Belirsizlik: çözüm çevresinde, olasılığın sığdığı genişlikte, yalnız okumalardan
    half = 6.0
    for _ in range(7):
        la, lo, x, y = _mesh(lat, lon, half, 17)
        zz = np.array([z]) if depth is not None else np.unique(np.clip(np.linspace(z - 1.5 * half, z + 1.5 * half, 15), 0.5, zmax))
        cost, t0 = _grid(la, lo, zz, sla, slo, ph, tr, sig, w, tab)
        p = np.exp(-(cost - cost.min()))
        ph_, pz = p.sum(1), p.sum(0)
        border = ph_[np.maximum(np.abs(x), np.abs(y)) > 0.99 * half].sum() / ph_.sum()
        if border > 0.02 and half < 200:
            half *= 2
        elif (ph_ > 0.05 * ph_.max()).sum() < 9 and half > 1:
            half /= 2.5
        else:
            break
    ph_, pz = ph_ / ph_.sum(), pz / pz.sum()
    mx, my = (ph_ * x).sum(), (ph_ * y).sum()
    cell = (2 * half / 16) ** 2 / 12
    cov = np.array([[(ph_ * (x - mx) ** 2).sum() + cell, (ph_ * (x - mx) * (y - my)).sum()], [0, (ph_ * (y - my) ** 2).sum() + cell]])
    cov[1, 0] = cov[0, 1]
    ev, vec = np.linalg.eigh(cov)
    zerr = float(np.sqrt((pz * (zz - (pz * zz).sum()) ** 2).sum()))
    if depth is None and zerr > 9 and z < 45 and descend(lat, lon, 120.0, DEFAULT_DEPTH)[0] < score + 3:       # derinliği veri belirlemiyor
        return locate(sla, slo, ph, t, tab, w, (lat, lon), DEFAULT_DEPTH, zmax, pull)
    h, d = np.unravel_index(lean(cost, la, lo).argmin(), cost.shape)
    lat, lon, z, o = float(la[h]), float(lo[h]), float(zz[d]), float(t0[h, d])
    dist, az = _dists(lat, lon, sla, slo)
    res, col = np.array([_branch(tab, x_, z, p_, t_ - o) for x_, p_, t_ in zip(dist, ph, tr)]).T
    col = col.astype(int)
    k = np.abs(res) < 4 * sig
    a = np.sort(np.unique(np.round(az[k], 1))) if k.any() else np.zeros(1)
    return Solution(lat, lon, z, ref + o, float(np.sqrt(np.average(res[k] ** 2, weights=w[k] / sig[k] ** 2))) if k.any() else 99.0,
                    float(np.sqrt(4.605 * ev[1])), float(np.sqrt(4.605 * ev[0])), float(np.degrees(np.arctan2(vec[0, 1], vec[1, 1])) % 180),
                    zerr, depth is not None, float(np.max(np.diff(np.r_[a, a[0] + 360]))), float(dist[k].min()) if k.any() else 999.0,
                    res, dist, az, np.array([takeoff(tab, x_, z, c) for x_, c in zip(dist, col)]), col)
