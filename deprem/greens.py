"""Yatay katmanlı ortamda moment tensör kaynağının yüzey hareketi (yansıtırlık + ayrık dalga sayısı).

Hareket-gerilme vektörü (U_R, U_S, P_R, P_S) her katmanda yukarı/aşağı giden P ve SV genliklerine ayrılır;
yansıma matrisleri kaynağın altından ve üstünden özyinelemeyle taşınır (yalnız sönümlenen üsteller, kararlı).
Çıktı: birim basamak moment için yer hızı. Uzunluk km, yoğunluk g/cm³; SCALE ile (m/s)/(N·m).
"""
import math

import numpy as np
from numba import njit, prange
from scipy.special import jv

ZA, ZB, ZC, ZD, RA, RB, RC, RD, TC, TD = range(10)     # A: Mzz, B: Mxx=Myy, C: Mxz (azimut 0), D: Mxx=-Myy
SCALE = 1e-15
T_LEAD = 20.0                                          # s; çıktı oluş zamanından bu kadar önce başlar


def density(vp):
    """Brocher (2005) Vp → yoğunluk (g/cm³)."""
    return 1.6612 * vp - 0.4721 * vp**2 + 0.0671 * vp**3 - 0.0043 * vp**4 + 0.000106 * vp**5


@njit(cache=True, nogil=True, inline="always")
def _mul(a, b):
    return a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3]


@njit(cache=True, nogil=True, inline="always")
def _inv(a):
    d = 1 / (a[0] * a[3] - a[1] * a[2])
    return a[3] * d, -a[1] * d, -a[2] * d, a[0] * d


@njit(cache=True, nogil=True)
def _waves(f, nu, ga, x, mu, k, rw):
    """Hareket-gerilme vektörü f → (yukarı P, yukarı S, aşağı P, aşağı S) genlikleri (E⁻¹ f, simplektik ters)."""
    ur, us, pr, ps = f
    a, b = 1 / (2 * nu * rw), 1 / (2 * ga * rw)
    p2n, p2g = 2 * mu * k * nu, 2 * mu * k * ga
    return (a * ((-nu * pr + k * ps) - (x * ur - p2n * us)), b * ((k * pr - ga * ps) - (-p2g * ur + x * us)),
            -a * ((nu * pr + k * ps) - (x * ur + p2n * us)), -b * ((k * pr + ga * ps) - (p2g * ur + x * us)))


@njit(cache=True, nogil=True)
def _state(w, nu, ga, x, mu, k):
    """Genlikler → hareket-gerilme vektörü (E w)."""
    pu, su, pd, sd = w
    p2n, p2g = 2 * mu * k * nu, 2 * mu * k * ga
    return (nu * (pu - pd) + k * (su + sd), k * (pu + pd) + ga * (su - sd),
            x * (pu + pd) + p2g * (su - sd), p2n * (pu - pd) + x * (su + sd))


@njit(cache=True, nogil=True, parallel=True)
def _spectra(h, al, be, rho, src, omega, ks, dk, bess, nr):
    """Her frekans için dalga sayısı toplamı. src: kaynağın oturduğu arayüz numaraları."""
    n, nf, nk, nz = len(al), len(omega), len(ks), len(src)
    out = np.zeros((nf, nz, nr, 10), np.complex128)
    for f in prange(nf):
        w2 = omega[f] ** 2
        nu, ga, x, mu, rw, sd, su, st = np.empty((8, n), np.complex128)
        rd, ru, tt = np.empty((3, n, 4), np.complex128)
        for q in range(nk):
            k = ks[q]
            for j in range(n):
                a2, b2 = al[j] ** 2, be[j] ** 2
                nu[j], ga[j], mu[j], rw[j] = np.sqrt(k * k - w2 / a2), np.sqrt(k * k - w2 / b2), rho[j] * b2, rho[j] * w2
                x[j] = 2 * mu[j] * k * k - rw[j]
            # aşağıdan yukarı: kaynağın altındaki ortamın yansıması
            for c in range(4):
                rd[n - 1, c] = 0
            sd[n - 1] = 0
            for j in range(n - 2, -1, -1):
                i = j + 1
                r = rd[i]
                c1 = _waves(_state((r[0], r[2], 1 + 0j, 0j), nu[i], ga[i], x[i], mu[i], k), nu[j], ga[j], x[j], mu[j], k, rw[j])
                c2 = _waves(_state((r[1], r[3], 0j, 1 + 0j), nu[i], ga[i], x[i], mu[i], k), nu[j], ga[j], x[j], mu[j], k, rw[j])
                m = _mul((c1[0], c2[0], c1[1], c2[1]), _inv((c1[2], c2[2], c1[3], c2[3])))
                ep, es = np.exp(-nu[j] * h[j]), np.exp(-ga[j] * h[j])
                rd[j, 0], rd[j, 1], rd[j, 2], rd[j, 3] = m[0] * ep * ep, m[1] * ep * es, m[2] * es * ep, m[3] * es * es
                z = (1 + sd[i]), mu[i] * ga[i] * (sd[i] - 1)                        # SH: yer değiştirme, gerilme
                u, d = (z[0] + z[1] / (mu[j] * ga[j])) / 2, (z[0] - z[1] / (mu[j] * ga[j])) / 2
                sd[j] = u / d * es * es
            # yukarıdan aşağı: serbest yüzey yansıması ve yüzeye iletim
            p2n, p2g = 2 * mu[0] * k * nu[0], 2 * mu[0] * k * ga[0]
            r0 = _mul(_inv((x[0], -p2g, -p2n, x[0])), (-x[0], -p2g, -p2n, -x[0]))
            ru[0, 0], ru[0, 1], ru[0, 2], ru[0, 3] = r0
            tt[0, 0], tt[0, 1], tt[0, 2], tt[0, 3] = 1, 0, 0, 1
            su[0], st[0] = 1, 1
            for j in range(n - 1):
                i = j + 1
                ep, es = np.exp(-nu[j] * h[j]), np.exp(-ga[j] * h[j])
                r = ru[j, 0] * ep * ep, ru[j, 1] * ep * es, ru[j, 2] * es * ep, ru[j, 3] * es * es
                c1 = _waves(_state((1 + 0j, 0j, r[0], r[2]), nu[j], ga[j], x[j], mu[j], k), nu[i], ga[i], x[i], mu[i], k, rw[i])
                c2 = _waves(_state((0j, 1 + 0j, r[1], r[3]), nu[j], ga[j], x[j], mu[j], k), nu[i], ga[i], x[i], mu[i], k, rw[i])
                ai = _inv((c1[0], c2[0], c1[1], c2[1]))
                m = _mul((c1[2], c2[2], c1[3], c2[3]), ai)
                ru[i, 0], ru[i, 1], ru[i, 2], ru[i, 3] = m
                m = _mul((tt[j, 0] * ep, tt[j, 1] * es, tt[j, 2] * ep, tt[j, 3] * es), ai)
                tt[i, 0], tt[i, 1], tt[i, 2], tt[i, 3] = m
                rs = su[j] * es * es
                z = (1 + rs), mu[j] * ga[j] * (1 - rs)
                u, d = (z[0] + z[1] / (mu[i] * ga[i])) / 2, (z[0] - z[1] / (mu[i] * ga[i])) / 2
                su[i], st[i] = d / u, st[j] * es / u
            for s in range(nz):
                j = src[s]
                lam2 = rho[j] * al[j] ** 2
                lam = lam2 - 2 * mu[j]
                D, U, T = (rd[j, 0], rd[j, 1], rd[j, 2], rd[j, 3]), (ru[j, 0], ru[j, 1], ru[j, 2], ru[j, 3]), (tt[j, 0], tt[j, 1], tt[j, 2], tt[j, 3])
                du = _mul(D, U)
                g = _mul(T, _inv((1 - du[0], -du[1], -du[2], 1 - du[3])))
                amp = np.empty((4, 2), np.complex128)
                for c in range(4):                                                    # kaynak süreksizlikleri
                    if c == 0:
                        jump = (1 / lam2, 0j, 0j, -lam * k / lam2)
                    elif c == 1:
                        jump = (0j, 0j, 0j, k + 0j)
                    elif c == 2:
                        jump = (0j, 1 / (2 * mu[j]), 0j, 0j)
                    else:
                        jump = (0j, 0j, 0j, -k / 2 + 0j)
                    e = _waves(jump, nu[j], ga[j], x[j], mu[j], k, rw[j])
                    v0, v1 = D[0] * e[2] + D[1] * e[3] - e[0], D[2] * e[2] + D[3] * e[3] - e[1]
                    a, b = g[0] * v0 + g[1] * v1, g[2] * v0 + g[3] * v1
                    pd, sv = r0[0] * a + r0[1] * b, r0[2] * a + r0[3] * b
                    y = _state((a, b, pd, sv), nu[0], ga[0], x[0], mu[0], k)
                    amp[c, 0], amp[c, 1] = y[0], y[1]
                sh = np.empty(2, np.complex128)                                       # SH: C ve D kaynakları
                for c in range(2):
                    ut, pt = (1 / (2 * mu[j]), 0j) if c == 0 else (0j, k / 2 + 0j)
                    eu, ed = (ut + pt / (mu[j] * ga[j])) / 2, (ut - pt / (mu[j] * ga[j])) / 2
                    sh[c] = 2 * st[j] * (sd[j] * ed - eu) / (1 - sd[j] * su[j])
                kk = k * dk
                for r in range(nr):
                    b = bess[:, q, r]
                    j0, j1, j2, d1, d2, i1, i2 = b[0] * kk, b[1] * kk, b[2] * kk, b[3] * kk, b[4] * kk, b[5] * kk, b[6] * kk
                    o = out[f, s, r]
                    o[ZA] -= amp[0, 0] * j0 / 2; o[RA] -= amp[0, 1] * j1 / 2           # düşey: yukarı pozitif
                    o[ZB] -= amp[1, 0] * j0 / 2; o[RB] -= amp[1, 1] * j1 / 2
                    o[ZC] -= amp[2, 0] * j1; o[RC] += amp[2, 1] * d1 + sh[0] * i1; o[TC] += amp[2, 1] * i1 + sh[0] * d1
                    o[ZD] -= amp[3, 0] * j2; o[RD] += amp[3, 1] * d2 - 2 * sh[1] * i2; o[TD] += 2 * amp[3, 1] * i2 - sh[1] * d2
    return out / math.pi


def compute(model, depths, dists, dt=1.0, nt=512, fmax=0.15, qp=600.0, qs=300.0):
    """model: [[üst derinlik, Vp, Vs, yoğunluk], ...]. → (derinlik, uzaklık, 10, nt)"""
    model, depths, dists = np.asarray(model, float), np.asarray(depths, float), np.asarray(dists, float)
    tops = np.unique(np.r_[model[:, 0], depths])                                      # kaynaklar yapay arayüzlere oturur
    m = model[np.searchsorted(model[:, 0], tops, side="right") - 1]
    al, be = m[:, 1] * (1 + 0.5j / qp), m[:, 2] * (1 + 0.5j / qs)
    T = nt * dt
    sig = 2.0 / T
    freq = np.arange(1, int(fmax * T) + 1) / T
    omega = 2 * math.pi * freq - 1j * sig
    dk = 2 * math.pi / (dists.max() + 1.2 * m[:, 1].max() * T + 100)
    kmax = 1.5 * 2 * math.pi * fmax / m[:, 2].min() + 0.3
    ks = np.arange(1, int(kmax / dk)) * dk
    kr = ks[:, None] * dists[None]
    j0, j1, j2 = jv(0, kr), jv(1, kr), jv(2, kr)
    taper = np.where(ks > 0.75 * ks[-1], 0.5 + 0.5 * np.cos(np.pi * (ks / ks[-1] - 0.75) / 0.25), 1.0)[:, None]
    bess = np.array([j0, j1, j2, j0 - j1 / kr, j1 - 2 * j2 / kr, j1 / kr, j2 / kr]) * taper
    spec = _spectra(np.diff(tops, append=0.0), al, be, m[:, 3] + 0j, np.searchsorted(tops, depths), omega, ks, dk, bess, len(dists))
    spec *= np.where(freq > 0.8 * fmax, 0.5 + 0.5 * np.cos(np.pi * (freq / fmax - 0.8) / 0.2), 1.0)[:, None, None, None]
    spec *= np.exp(-1j * omega * T_LEAD)[:, None, None, None]
    full = np.zeros((nt // 2 + 1, *spec.shape[1:]), complex)
    full[1:len(freq) + 1] = spec
    return (np.fft.irfft(full, nt, axis=0) / dt * np.exp(sig * np.arange(nt) * dt)[:, None, None, None]).transpose(1, 2, 3, 0)


def synthetic(g, m, az):
    """10 temel Green fonksiyonu (10, nt) + moment tensörü (x=K, y=D, z=aşağı) → (3, nt) Z (yukarı), R, T."""
    return np.einsum("cgk,k,gt->ct", coefficients(az), np.array([m[0][0], m[1][1], m[2][2], m[0][1], m[0][2], m[1][2]]), g)


def coefficients(az):
    """(bileşen ZRT, Green fonksiyonu, Mxx Myy Mzz Mxy Mxz Myz) katsayıları."""
    a = math.radians(az)
    c, s, c2, s2 = math.cos(a), math.sin(a), math.cos(2 * a), math.sin(2 * a)
    k = np.zeros((3, 10, 6))
    for comp, (A, B, C, D) in enumerate(((ZA, ZB, ZC, ZD), (RA, RB, RC, RD))):
        k[comp, A, 2] = 1
        k[comp, B, :2] = 0.5
        k[comp, C, 4:] = c, s
        k[comp, D, 0], k[comp, D, 1], k[comp, D, 3] = c2 / 2, -c2 / 2, s2
    k[2, TC, 4:] = -s, c
    k[2, TD, 0], k[2, TD, 1], k[2, TD, 3] = -s2 / 2, s2 / 2, c2
    return k
