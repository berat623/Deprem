"""Yerel büyüklük (ML, Wood-Anderson) ve ilk saniyelerin P dalgasından erken büyüklük."""
import math

import numpy as np
from scipy.signal import bilinear, butter, lfilter, sosfilt

FS = 100
W0, H, GAIN = 2 * math.pi / 0.8, 0.7, 2080.0           # IASPEI standart Wood-Anderson
SNR = 3.0
_WA = {"vel": bilinear([GAIN, 0], [1, 2 * H * W0, W0 * W0], FS), "acc": bilinear([GAIN], [1, 2 * H * W0, W0 * W0], FS)}
_HP = {}


def highpass(x, f, order=2):
    sos = _HP.setdefault((f, order), butter(order, f, "hp", fs=FS, output="sos"))
    return sosfilt(sos, x, axis=-1)


def wa_amplitude(x, kind, ip, is_, ie, hp, ok=(True, True, True)):
    """(3, N) pencerede S dalgasının Wood-Anderson genliği (mm, iki yatayın ortalaması) ve sinyal/gürültü oranı."""
    y = np.abs(highpass(lfilter(*_WA[kind], x - x[:, :1], axis=-1), hp)) * 1e3
    c = [i for i in (1, 2) if ok[i]]
    k = 1.0 if c else Z_TO_H
    c = c or [0]
    amp = float(np.mean([y[i, is_:ie].max() for i in c])) * k
    a = min(int(4 / hp), max(0, ip - 200))                        # süzgeç geçişini atla
    noise = float(np.mean([y[i, a:max(ip - 50, a + 1)].max() for i in c])) * k
    return amp, amp / max(noise, 1e-12)


Z_TO_H = 1.5        # yalnız düşey kayıtta S genliğinden yatay genliğe (Aralık 2026 kayıtlarında ölçülen ortanca)
# P'nin ilk n saniyesindeki düşey genlikten yatay S genliğine log10 fark (aynı kayıtlardan; istasyon başına saçılım ±0,35)
P_TO_S = ((8, .57), (5, .66), (3, .78), (2, .90))


def p_ml(z, kind, ip, seconds, hp, rhyp):
    """S gelmeden önce, P'nin ilk saniyelerinden ML tahmini."""
    add = next((c for s, c in P_TO_S if seconds >= s), None)
    if add is None:
        return None
    y = np.abs(highpass(lfilter(*_WA[kind], z - z[0]), hp)[ip:ip + int(seconds * FS)]) * 1e3
    return ml(float(y.max()), rhyp) + add


def ml(amp_mm, rhyp):
    """Hutton ve Boore (1987) uzaklık azalımı, IASPEI standart ML."""
    return math.log10(max(amp_mm, 1e-9)) + 1.11 * math.log10(rhyp / 100) + 0.00189 * (rhyp - 100) + 3.0


def corner(mag):
    """Küçük depremde mikrosismik gürültü süzülür, büyükte uzun periyot korunur."""
    return 1.0 if mag < 3 else 0.5 if mag < 4.5 else 0.1


def reach(mag):
    """Bu büyüklükteki depremin ölçülebildiği en büyük uzaklık (km)."""
    return min(600, max(100, 150 * (mag - 1)))


def stray(r, rows):
    """Ölçüm depremin değil, bozuk bir istasyonun ya da o anki gürültünün mü? S'si seçilemeyen istasyonun `cap` değeri depremin en çok hangi büyüklükte olabileceğini söyler:
    benzer uzaklıkta ya da yakında olup bu büyüklüğü yalanlayanlar en az iki ve destekleyenlerin bir buçuk katından çoksa evet."""
    against = sum(o["d"] <= 1.5 * r["d"] and o.get("cap", math.inf) < r["ml"] - 1 for o in rows)
    return against >= 2 and against > 1.5 * sum(o["stage"] == "S" and o["ml"] is not None and o["ml"] > r["ml"] - 1 for o in rows)


def network(sta):
    """(uzaklık, büyüklük) çiftlerinden (ortalama, saçılım, sayı): ortancadan uzak düşenler ve depremin görünemeyeceği uzaklıkta ölçülenler (başka depremin dalgası) atılır."""
    best, far = None, math.inf
    for _ in range(4):
        v = np.array([m for d, m in sta if d <= far and np.isfinite(m)])
        if not len(v):
            break
        d = np.abs(v - np.median(v))
        k = v[d <= max(0.5, 2.5 * 1.48 * np.median(d))]
        best = float(k.mean()), float(k.std()), len(k)
        far = reach(best[0])
    return best
