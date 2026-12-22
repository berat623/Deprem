"""Uzaklık ve azimut (WGS84)."""
import math

import numpy as np
from numba import njit

A, F, RAD = 6378.137, 1 / 298.257223563, math.pi / 180


@njit(cache=True, nogil=True)
def dist_az(lat1, lon1, lat2, lon2):
    """1 → 2 uzaklığı (km) ve azimutu (°): Lambert elipsoit düzeltmesi, 1000 km'de ~10 m hassas."""
    b1, b2 = math.atan((1 - F) * math.tan(lat1 * RAD)), math.atan((1 - F) * math.tan(lat2 * RAD))
    dl = (lon2 - lon1) * RAD
    h = math.sin((b2 - b1) / 2) ** 2 + math.cos(b1) * math.cos(b2) * math.sin(dl / 2) ** 2
    if h < 1e-18:
        return 0.0, 0.0
    s = 2 * math.asin(min(1.0, math.sqrt(h)))
    p, q = (b1 + b2) / 2, (b2 - b1) / 2
    x = (s - math.sin(s)) * (math.sin(p) * math.cos(q) / math.cos(s / 2)) ** 2
    y = (s + math.sin(s)) * (math.cos(p) * math.sin(q) / math.sin(s / 2)) ** 2
    az = math.atan2(math.sin(dl) * math.cos(b2), math.cos(b1) * math.sin(b2) - math.sin(b1) * math.cos(b2) * math.cos(dl))
    return A * (s - F / 2 * (x + y)), (az / RAD) % 360


@njit(cache=True, nogil=True)
def dist_matrix(lat, lon, slat, slon):
    out = np.empty((len(lat), len(slat)), np.float32)
    for i in range(len(lat)):
        for j in range(len(slat)):
            out[i, j] = dist_az(lat[i], lon[i], slat[j], slon[j])[0]
    return out


def offset(lat, lon, east_km, north_km):
    """Küçük yer değiştirme (km) → yeni enlem/boylam."""
    return lat + north_km / 111.2, lon + east_km / (111.32 * math.cos(lat * RAD))
