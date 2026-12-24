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
    a = min(int(4 / hp * FS), max(0, ip - 200))                   # süzgecin ilk 4/hp saniyelik sarsıntısını atla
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


def chosen(rows):
    """Büyüklüğe giren S ölçümleri: (uzaklık, büyüklük). Yalnız ivmeölçeri ya da tek düşeyi olan istasyon (`town`) kasabanın yumuşak zeminindedir, 0,3 birim yüksek ölçer (Aralık 2026, 38 ölçüm):
    200 km içinde üç hızölçer varsa alınmaz."""
    s = [r for r in rows if r["stage"] == "S" and r["ml"] is not None and not r["stray"]]
    rock = [r for r in s if not r.get("town")]
    return [(r["d"], r["ml"]) for r in (rock if sum(r["d"] < 200 for r in rock) >= 3 else s)]


def _settle(sta, estimate):
    """(uzaklık, büyüklük) çiftlerinden (büyüklük, saçılım, sayı): bulunan büyüklükteki depremin görünemeyeceği uzaklıktakiler (başka depremin dalgası, uzaktaki gürültü) atılıp yinelenir."""
    best, far = None, math.inf
    for _ in range(4):
        v = np.array([m for d, m in sorted(sta) if d <= far and np.isfinite(m)])
        if not len(v):
            break
        best = estimate(v)
        far = reach(best[0])
    return best


def network(sta):
    """En yakın sekiz ölçümün ortalaması; ortancadan uzak düşenler atılır. Azalım bağıntısı 200 km'den ötede yarım birime varan eksik verir (doğuda)."""
    def estimate(v):
        v = v[:8]
        d = np.abs(v - np.median(v))
        k = v[d <= max(0.5, 2.5 * 1.48 * np.median(d))]
        return float(k.mean()), float(k.std()), len(k)
    return _settle(sta, estimate)


def ceiling(caps):
    """S hiçbir yerde seçilemiyorsa büyüklüğü en sıkı sınırlar (`cap`) söyler."""
    return _settle(caps, lambda v: (float(np.quantile(v, 0.25)), 0.3, len(v)))
