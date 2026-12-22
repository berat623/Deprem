"""Bölgesel yüzey dalgalarının tam dalga biçiminden moment tensörü: Mw, derinlik ve fay düzlemleri.

Her aday derinlikte 5 bilinmeyenli (hacim değişimsiz) doğrusal çözüm yapılır. Bir boyutlu hız modelinin hatasını
karşılamak için her istasyonda Rayleigh (Z, R) ve Love (T) dalgaları birkaç saniye kaydırılabilir; uymayan istasyon atılır.
"""
import math
from dataclasses import dataclass

import numpy as np
from scipy.signal import butter, sosfilt

from . import greens, ttimes
from .mechanism import kagan, planes

PRE = 90                    # s; kayıtlar oluş zamanından bu kadar önce başlar (1 Hz)
FMAX = 0.2
LAG = 14                    # s; en büyük kaydırma
UNIT = 1e15                 # N·m; doğrusal bilinmeyenlerin birimi (greens.SCALE ile sadeleşir)
# büyüklük üst sınırı, süzgeç bandı (Hz), kullanılacak uzaklıklar (km)
BANDS = ((3.8, .05, .11, 20, 200), (4.3, .04, .09, 30, 260), (5.0, .03, .08, 50, 400),
         (5.8, .02, .06, 80, 600), (6.8, .015, .045, 120, 900), (11., .008, .03, 200, 1200))
DEPTHS = np.array([2, 4, 6, 8, 10, 12, 14, 17, 20, 24, 28, 33, 38, 45, 55, 70, 90, 110, 140, 170.])
_B = np.array([[1, 0, 0, 0, 0], [0, 1, 0, 0, 0], [-1, -1, 0, 0, 0], [0, 0, 1, 0, 0], [0, 0, 0, 1, 0], [0, 0, 0, 0, 1.]])
_GROUP = np.array([0, 0, 1])                                                   # Z ve R birlikte, T ayrı kayar


def _layers():
    """Konum modelini Green fonksiyonları için ince katmanlara böler."""
    top = np.array([0, 2, 5, 10, 15, 20, 25, 30, 39, 60, 90, 130, 170, 210.])
    mid = (top + np.append(top[1:], 250)) / 2
    vp, vs = (np.interp(mid, ttimes.MODEL[:, 0], ttimes.MODEL[:, i]) for i in (1, 2))
    return np.c_[top, vp, vs, greens.density(vp)]


MODEL = _layers()


@dataclass
class Record:
    key: str
    dist: float               # km
    az: float                 # kaynaktan istasyona azimut
    x: np.ndarray             # (3, N) düşey-ışınsal-teğet hız, m/s, 1 Hz; oluş zamanı − PRE'den başlar
    ok: tuple                 # kullanılabilir bileşenler
    T0: float                 # sensörün köşe periyodu (s)
    end: float                # verinin bittiği an (oluş zamanına göre s)


@dataclass
class Moment:
    plane1: tuple
    plane2: tuple
    m: np.ndarray             # N·m, x = kuzey, y = doğu, z = aşağı
    mw: float
    depth: float
    dc: float                 # çift-kuvvet payı (%)
    vr: float                 # dalga biçimi uyumu (%)
    shift: float              # ağırlık merkezi zamanının oluş zamanından farkı (s)
    spread: float             # istasyon örneklemesiyle fay düzlemi belirsizliği (°)
    quality: str              # A (çok iyi) – D (zayıf)
    used: list
    gap: float
    curve: list               # (derinlik, uyum %)
    fits: list                # istasyon başına (anahtar, uzaklık, azimut, uyum %, kaymalar, veri, sentetik)


def _select(records, f0, d0, d1):
    """Yakından uzağa, her 45°'lik dilimden en çok 6 istasyon."""
    out, count = [], {}
    for r in sorted(records, key=lambda r: r.dist):
        s = int(r.az // 45)
        if d0 <= r.dist <= d1 and r.T0 * f0 >= 0.55 and r.ok[0] and r.end >= r.dist / 2.6 + 15 and count.get(s, 0) < 6:
            out.append(r)
            count[s] = count.get(s, 0) + 1
    return out


def invert(records, depth, mag):
    """Yer hızı kayıtlarından moment tensörü; güvenilir çözüm yoksa None."""
    f0, f1, d0, d1 = next(b[1:] for b in BANDS if mag < b[0])
    rs = _select(records, f0, d0, d1)
    if len(rs) < 3:
        return None
    ns, dist, az = len(rs), np.array([r.dist for r in rs]), np.array([r.az for r in rs])
    depths = DEPTHS[(DEPTHS <= max(45, depth + 40)) & (DEPTHS >= depth - 45)]
    lead = int(greens.T_LEAD)
    nt = math.ceil((dist.max() / 2.3 + 45 + lead) / 32) * 32
    sos = butter(4, [f0, f1], "band", fs=1, output="sos")

    g = sosfilt(sos, greens.compute(MODEL, depths, dist, 1.0, nt, min(FMAX, 2.5 * f1)))
    data, noise, mask = np.zeros((ns, 3, nt + 2 * LAG)), np.empty((ns, 3)), np.zeros((ns, nt))
    for i, r in enumerate(rs):
        if r.T0 * f0 < 4:                                                       # sensörün uzun periyot kaybı sentetiğe de uygulanır
            g[:, i] = sosfilt(butter(2, 1 / r.T0, "hp", fs=1, output="sos"), g[:, i])
        x = sosfilt(sos, r.x - r.x[:, :30].mean(1, keepdims=True))
        noise[i] = np.square(x[:, 30:PRE - 5]).mean(1)
        x = x[:, PRE - lead - LAG:][:, :nt + 2 * LAG]
        data[i, :, :x.shape[1]] = x
        mask[i, max(0, lead + int(r.dist / 8) - 5):lead + int(min(r.dist / 2.3 + 25, r.end - LAG))] = 1
    coef = np.array([greens.coefficients(a) for a in az]) @ _B                  # (istasyon, bileşen, Green, 5)
    G = np.einsum("scgp,dsgt->dscpt", coef, g, optimize=True) * mask[None, :, None, None]
    D = np.lib.stride_tricks.sliding_window_view(data, nt, axis=-1) * mask[:, None, None]      # (istasyon, bileşen, kayma, t)
    A = np.einsum("dscpt,dscqt->dscpq", G, G, optimize=True)
    B = np.einsum("dscpt,sclt->dsclp", G, D, optimize=True)
    C = np.square(D).sum(-1)
    length = mask.sum(1)
    power = C[:, :, LAG].sum(1) / length
    # Genliği uzaklığa göre beklenenden 4 kattan çok sapan istasyon (yanlış kazanç, arızalı sensör) hiç kullanılmaz
    expect = np.log10(np.maximum(power, 1e-30) * dist**2)
    expect -= np.median(expect)
    P = length * power * 10 ** np.maximum(0, -expect)                            # düğüm yönündeki zayıf kayıt aşırı ağırlık almasın
    W = np.array([r.ok for r in rs], float) / (noise * length[:, None] + 0.12 * P[:, None] + 1e-30)
    W[(power < 1.7 * noise.sum(1)) | (np.abs(expect) > 1.2)] = 0

    nd, lags = len(depths), np.arange(-LAG, LAG + 1)
    di, si = np.arange(nd)[:, None, None], np.arange(ns)[None, :, None]
    cent = min(6.0, 10 ** ((mag - 5) / 2))
    limit = np.minimum(1.5 + 0.015 * dist, 0.3 / math.sqrt(f0 * f1))              # yarım periyottan az: işaret dönmesin

    def solve(lag, w):
        b = B[di, si, np.arange(3)[None, None], lag[:, :, _GROUP] + LAG]
        a = np.einsum("dscpq,dsc->dpq", A, w)
        a += 1e-6 * np.trace(a, axis1=1, axis2=2)[:, None, None] * np.eye(5) + 1e-30 * np.eye(5)
        p = np.linalg.solve(a, np.einsum("dscp,dsc->dp", b, w)[..., None])[..., 0]
        e = C[None] - 2 * np.einsum("dsclp,dp->dscl", B, p) + np.einsum("dp,dscpq,dq->dsc", p, A, p)[..., None]
        return p, e                                                             # e: her kaymadaki artık enerji

    def at(e, lag):
        return e[di, si, np.arange(3)[None, None], lag[:, :, _GROUP] + LAG]

    for _ in range(5):
        if (W.sum(1) > 0).sum() < 3:
            return None
        w0 = np.broadcast_to(W, (nd, ns, 3))
        best = None
        for s in range(-math.ceil(2 + cent), math.ceil(2 + 2 * cent) + 1):       # ortak kayma: oluş zamanı ve kaynak süresi
            lag = np.full((nd, ns, 2), s)
            p, e = solve(lag, w0)
            cost = (at(e, lag) * w0).sum((1, 2))
            if best is None:
                best = cost, np.full(nd, s)
            else:
                better = cost < best[0]
                best = np.where(better, cost, best[0]), np.where(better, s, best[1])
        base = best[1]
        lag, w = np.repeat(base[:, None, None], ns, 1).repeat(2, 2), w0
        allowed = np.abs(lags[None, None] - base[:, None, None]) <= limit[None, :, None]
        for _ in range(6):
            p, e = solve(lag, w)
            ew = e * w0[..., None]
            lag = np.stack([np.where(allowed, ew[:, :, _GROUP == q].sum(2), np.inf).argmin(-1) - LAG for q in (0, 1)], -1)
            r = np.sqrt((at(e, lag) * w0).sum(2) / np.maximum((C[None, :, :, LAG] * w0).sum(2), 1e-30))
            w = w0 / np.clip(r, 0.3, None)[..., None]                            # L1: aykırı istasyonun etkisi azalır
        p, e = solve(lag, w)
        left, total = at(e, lag) * w0, C[None, :, :, LAG] * w0
        vr = 1 - left.sum((1, 2)) / total.sum((1, 2))
        k = int(vr.argmax())
        fit = 1 - left[k].sum(1) / np.maximum(total[k].sum(1), 1e-30)
        bad = (fit < 0.2) & (W.sum(1) > 0)
        if not bad.any():
            break
        W[bad & (fit <= max(0.2 * 0.5, np.sort(fit[W.sum(1) > 0])[max(0, int(bad.sum() * 0.6))]))] = 0
    live = np.flatnonzero(W.sum(1) > 0)
    if len(live) < 3 or vr[k] < 0.3:
        return None

    full = lambda q: UNIT * np.array([[q[0], q[2], q[3]], [q[2], q[1], q[4]], [q[3], q[4], -q[0] - q[1]]])
    m = full(p[k])
    lam = np.linalg.eigvalsh(m)
    p1, p2 = planes(m)
    rng, angles = np.random.default_rng(0), []
    for _ in range(60):                                                         # istasyonları yeniden örnekle
        n = np.bincount(rng.choice(live, len(live)), minlength=ns)
        if (n > 0).sum() < 3:
            continue
        q, _ = solve(lag, w * n[None, :, None])
        angles.append(kagan(p1, planes(full(q[k]))[0]))
    spread = float(np.sqrt(np.mean(np.square(angles)))) if angles else 90.0
    s = np.sort(az[live])
    gap = float(np.max(np.diff(np.r_[s, s[0] + 360])))
    rank = max(0 if vr[k] >= .6 else 1 if vr[k] >= .5 else 2 if vr[k] >= .4 else 3,
               0 if spread <= 12 else 1 if spread <= 20 else 2 if spread <= 35 else 3,
               0 if len(live) >= 8 else 1 if len(live) >= 5 else 2, 0 if gap <= 150 else 1 if gap <= 220 else 2)
    syn = np.einsum("scpt,p->sct", G[k], p[k])
    fits = []
    for i in live:
        z = slice(*np.flatnonzero(mask[i])[[0, -1]])
        d = np.array([D[i, c, lag[k, i, _GROUP[c]] + LAG, z] for c in range(3)])
        fits.append((rs[i].key, float(dist[i]), float(az[i]), float(100 * fit[i]), [int(v) for v in lag[k, i]], d, syn[i][:, z]))
    return Moment(p1, p2, m, (math.log10((lam[2] - lam[0]) / 2) - 9.1) / 1.5, float(depths[k]),
                  float(100 * (1 - 2 * abs(lam[1]) / np.abs(lam).max())), float(100 * vr[k]), float(np.median(lag[k, live])), spread,
                  "ABCD"[rank], [rs[i].key for i in live], gap, [(float(z), float(100 * v)) for z, v in zip(depths, vr)], fits)
