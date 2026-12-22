"""Kanal tamponları ve fiziksel birimde (m/s veya m/s²) Z-K-D pencereleri."""
import math

import numpy as np
from scipy.signal import resample_poly

SECONDS = 1200      # tampon süresi; arşiv verisi ~5 dk geç geldiği için uzun tutulur


class Ring:
    """Tek kanal dairesel tampon. Mutlak örnek numarasıyla adreslenir, boşluklar NaN'dır."""

    def __init__(self, sps, seconds):
        self.sps, self.n, self.i1 = sps, int(sps * seconds), None
        self.a = np.full(self.n, np.nan, np.float32)

    @property
    def end(self):
        return self.i1 / self.sps if self.i1 is not None else 0.0

    def _idx(self, i0, i1):
        return np.arange(i0, i1) % self.n

    def add(self, t0, data):
        """→ ilk yeni örneğin zamanı (yeni veri yoksa sonsuz)"""
        i0 = round(t0 * self.sps)
        i1 = i0 + len(data)
        if self.i1 is None:
            self.i1 = i0
        if i1 > self.i1:                                        # ilerlerken üstüne yazılacak eski veriyi sil
            self.a[self._idx(max(self.i1, i1 - self.n), i1)] = np.nan
            self.i1 = i1
        keep = max(i0, self.i1 - self.n)
        if keep >= i1:
            return math.inf
        at = self._idx(keep, i1)
        new = np.flatnonzero(np.isnan(self.a[at]))
        self.a[at] = data[keep - i0:]
        return (keep + new[0]) / self.sps if len(new) else math.inf

    def get(self, t0, t1):
        i0 = round(t0 * self.sps)
        i1 = i0 + round((t1 - t0) * self.sps)
        out = np.full(i1 - i0, np.nan, np.float32)
        if self.i1 is not None:
            a, b = max(i0, self.i1 - self.n), min(i1, self.i1)
            if a < b:
                out[a - i0:b - i0] = self.a[self._idx(a, b)]
        return out


class Waves:
    """Tüm istasyonların tamponları."""

    def __init__(self, inventory, seconds=SECONDS):
        self.inv, self.seconds, self.rings, self.where = inventory, seconds, {}, {}
        for key, s in inventory.items():
            for kind in ("vel", "acc"):
                for i, code in enumerate(s.get(kind, {}).get("codes", ())):
                    self.where[(key, s[kind]["loc"], code)] = (key, kind, i)

    def add(self, p):
        """Paketi yerleştirir. → (istasyon anahtarı, ilk yeni örneğin zamanı); tanınmıyorsa None"""
        slot = self.where.get((f"{p.net}.{p.sta}", p.loc, p.cha))
        if slot is None:
            return None
        r = self.rings.get(slot)
        if r is None or abs(r.sps - p.sps) > 1e-3 * r.sps:
            r = self.rings[slot] = Ring(p.sps, self.seconds)
        return slot[0], r.add(p.t0, p.data)

    def ends(self, key, kind="vel"):
        """Bileşenlerin veri sonu zamanları (veri yoksa 0)."""
        return [self.rings[(key, kind, i)].end if (key, kind, i) in self.rings else 0.0
                for i in range(len(self.inv[key].get(kind, {}).get("codes", ())))]

    def dead(self, key):
        """Geniş bantlı düşey sensör, yeryüzünün en sessiz yerindeki mikrosismin (3e-8 m/s) yarısını bile görmüyor: kilitli ya da kopuk."""
        g, r = self.inv[key].get("vel", {}), self.rings.get((key, "vel", 0))
        if r is None or g["T0"] < 60:
            return False
        x = r.get(r.end - 60, r.end)
        return bool(np.isfinite(x).mean() > 0.5 and np.nanstd(x) < 1.5e-8 * g["sens"][0])

    def missing(self, key, kind, i, t0, t1):
        """Bileşenin bu aralıktaki verisi eksik mi?"""
        r = self.rings.get((key, kind, i))
        return r is None or np.isfinite(r.get(t0, t1)).mean() < 0.95

    def window(self, key, t0, t1, kind="vel", sps=100):
        """(3, N) Z-K-D penceresi, ortalaması alınmış fiziksel birimde; ok: bileşen verisi yeterli mi."""
        g = self.inv[key][kind]
        n = round((t1 - t0) * sps)
        x, ok = np.zeros((3, n), np.float32), np.zeros(3, bool)
        for i, sens in enumerate(g["sens"]):
            r = self.rings.get((key, kind, i))
            if r is None:
                continue
            d = r.get(t0, t1)
            good = np.isfinite(d)
            if good.mean() < 0.6:
                continue
            m = d[good].mean(dtype=np.float64)
            d = np.where(good, d - m, 0) / sens
            if abs(r.sps - sps) > 1e-3:
                k = math.gcd(round(sps * 10), round(r.sps * 10))
                d = resample_poly(d, round(sps * 10) // k, round(r.sps * 10) // k, padtype="line")
            m = min(n, len(d))
            x[i, :m], ok[i] = d[:m], True
        if ok[1] and ok[2] and g["az"][1:] != [0, 90]:
            a, b = np.radians(g["az"][1:])
            x[1], x[2] = x[1] * np.cos(a) + x[2] * np.cos(b), x[1] * np.sin(a) + x[2] * np.sin(b)
        return x, ok

    def peak(self, key, t0, t1, kind="vel"):
        """Aralıktaki en büyük ham sayım (kırpılma denetimi için)."""
        rows = [np.abs(self.rings[(key, kind, i)].get(t0, t1)) for i in range(3) if (key, kind, i) in self.rings]
        return max((float(np.nanmax(r)) for r in rows if np.isfinite(r).any()), default=0.0)
