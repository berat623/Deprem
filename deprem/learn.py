"""Motorun kendi depremlerinden öğrendikleri: istasyonların, kaynağın bölgesine göre gecikmesi ve depremlerin yoğunlaştığı yerler.
Her kapanan deprem bir sonrakini düzeltir; resmî liste kullanılmaz."""
import math

import numpy as np

from . import geo
from .locate import _branch

CELL, MEMORY, STEP = 0.5, 15, 0.6                        # gecikme: kaynak hücresi (°); yürüyen ortalamanın uzunluğu (deprem); bir okumanın en büyük etkisi (s)
SMOOTH = (150.0, 3.0), (60.0, 2.0)                      # (çekirdek (km), sönüm)
LAT, LON, GRID, ROWS, COLS = 31.5, 20.0, 0.1, 141, 301  # yoğunluk ızgarası (°)
SPREAD, EDGE, HALF, FLOOR = 15.0, 120.0, 60 * 86400.0, 0.3        # bir depremin çevresine yayılması ve kesildiği uzaklık (km), etkisinin yarılanması (s), depremsiz yerin payı


class Learner:
    def __init__(self, tab, known=None):
        """tab: seyahat süreleri; known: başlangıçta bilinen gecikmeler {(istasyon, faz): s}"""
        self.tab, self.known, self.terms, self.map, self.latest = tab, known or {}, {}, np.zeros((ROWS, COLS)), -math.inf

    def add(self, e):
        """Kapanan deprem (Engine.view). Gecikme yalnız iyi çözülmüş depremin güvenilir okumalarından öğrenilir."""
        if e["smaj"] <= SPREAD:
            self._remember(e["t0"], e["lat"], e["lon"])
        if not (e["nsta"] >= 8 and e["gap"] < 180 and e["dmin"] < 60 and e["rms"] < 1.1):
            return
        for r in e["stations"]:
            for ph, c in enumerate("ps"):
                if r.get(c + "prob", 0) < 0.4:
                    continue
                d, old = geo.dist_az(e["lat"], e["lon"], r["lat"], r["lon"])[0], self.delay(r["key"], ph, e["lat"], e["lon"])
                left = _branch(self.tab, d, e["depth"], ph, r[c] - e["t0"] - old)[0]
                if abs(left) < 2 + ph + 0.004 * d:
                    self._teach((r["key"], ph), e["lat"], e["lon"], old + left)

    def _teach(self, id, lat, lon, late):
        cells, memo = self.terms.setdefault(id, ({}, {}))
        memo.clear()
        c = cells.setdefault((math.floor(lat / CELL), math.floor(lon / CELL)), [lat, lon, late, 0])
        w = 1 / (min(c[3], MEMORY) + 1)
        c[0] += (lat - c[0]) * w
        c[1] += (lon - c[1]) * w
        c[2] += max(-STEP, min(STEP, late - c[2])) * w
        c[3] += 1

    def delay(self, key, ph, lat=None, lon=None):
        """İstasyonda fazın (0 = P, 1 = S) modele göre gecikmesi (s): yeri verilen kaynak için, yer bilinmiyorsa istasyonun geneli."""
        known = self.known.get((key, ph), 0.0)
        if (key, ph) not in self.terms:
            return known
        cells, memo = self.terms[key, ph]
        at = None if lat is None else (round(lat, 1), round(lon, 1))             # 0,1° içinde değişmez sayılır
        if at in memo:
            return memo[at]

        def blend(start, damp, weight):
            w = [min(c[3], 5) * weight(c) for c in cells.values()]
            return start + sum(k * (c[2] - start) for k, c in zip(w, cells.values())) / (sum(w) + damp)
        if at:
            late, kx = self.delay(key, ph), 111.32 * math.cos(math.radians(at[0]))
            for size, damp in SMOOTH:
                late = blend(late, damp, lambda c: math.exp(-(((c[0] - at[0]) * 111.2) ** 2 + ((c[1] - at[1]) * kx) ** 2) / size ** 2))
        else:
            late = blend(known, 2.0, lambda c: 1.0)
        if len(memo) > 300:
            memo.clear()
        memo[at] = late
        return late

    def _remember(self, t0, lat, lon):
        """Depremi yoğunluk haritasına ekler; eskilerin etkisi zamanla azalır."""
        if t0 > self.latest:
            self.map *= 2 ** ((self.latest - t0) / HALF)
            self.latest = t0
        y = (np.arange(ROWS) * GRID + LAT - lat) * 111.2
        x = (np.arange(COLS) * GRID + LON - lon) * 111.32 * math.cos(math.radians(lat))
        i, j = np.flatnonzero(np.abs(y) < EDGE), np.flatnonzero(np.abs(x) < EDGE)
        self.map[np.ix_(i, j)] += 2 ** ((t0 - self.latest) / HALF) / (1 + (y[i, None] ** 2 + x[j] ** 2) / SPREAD ** 2) ** 1.5

    def pull(self, lat, lon):
        """Konum aramasının ön bilgisi: −log(yoğunluk). Az okumalı depremde yolu gösterir, okuma çoksa sonucu değiştirmez."""
        y, x = np.clip((lat - LAT) / GRID, 0, ROWS - 1.001), np.clip((lon - LON) / GRID, 0, COLS - 1.001)
        i, j, m = y.astype(int), x.astype(int), self.map
        u, v = y - i, x - j
        return -np.log(FLOOR + (1 - u) * ((1 - v) * m[i, j] + v * m[i, j + 1]) + u * ((1 - v) * m[i + 1, j] + v * m[i + 1, j + 1]))
