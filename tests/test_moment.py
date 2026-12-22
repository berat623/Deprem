import numpy as np
import pytest
from deprem import greens, moment
from deprem.mechanism import kagan, tensor

TRUE, MW, DEPTH = (30, 70, 20), 4.5, 12.0
RNG = np.random.default_rng(3)


def records(noise=0.05, late=2, n=12):
    """Bilinen kaynaktan üretilmiş istasyon kayıtları: gürültülü ve istasyona göre birkaç saniye kaymış."""
    dist, az = np.linspace(80, 350, n), (np.arange(n) * 150 + 10) % 360
    g = greens.compute(moment.MODEL, [DEPTH], dist, dt=1.0, nt=320, fmax=moment.FMAX)[0]
    m = tensor(*TRUE) * 10 ** (1.5 * MW + 9.1)
    out = []
    for i in range(n):
        x = np.roll(greens.synthetic(g[i], m, az[i]) * greens.SCALE, int(RNG.integers(-late, late + 1)), axis=1)
        x = np.pad(x, ((0, 0), (moment.PRE - int(greens.T_LEAD), 0)))
        x += noise * np.abs(x).max() * RNG.standard_normal(x.shape)
        out.append(moment.Record(f"XX.S{i:02d}", dist[i], az[i], x, (True,) * 3, 120.0, 290.0))
    return out


def test_recovers_mechanism_magnitude_and_depth():
    s = moment.invert(records(), 8.0, 4.3)
    assert min(kagan(s.plane1, TRUE), kagan(s.plane2, TRUE)) < 8
    assert s.mw == pytest.approx(MW, abs=0.06)
    assert abs(s.depth - DEPTH) <= 4
    assert s.dc > 80 and s.vr > 70 and s.quality == "A"


@pytest.mark.parametrize("gain", [-15, 0.02])
def test_station_with_wrong_gain_is_rejected(gain):
    """Çok yüksek ya da çok düşük kazançlı istasyon çözümü çekmemeli (gerçek örnek: KO.SINE, 16 Aralık 2026)."""
    r = records()
    r[4].x *= gain
    s = moment.invert(r, 8.0, 4.3)
    assert min(kagan(s.plane1, TRUE), kagan(s.plane2, TRUE)) < 12
    assert s.mw == pytest.approx(MW, abs=0.1)
    assert r[4].key not in s.used and len(s.used) >= 9


def test_sensor_corner_period_is_corrected():
    """30 saniyelik sensör uzun periyodu bastırır; sentetik de aynı süzgeçten geçmeli."""
    from scipy.signal import butter, sosfilt
    r = records()
    for q in r:
        q.x, q.T0 = sosfilt(butter(2, 1 / 30, "hp", fs=1, output="sos"), q.x), 30.0
    s = moment.invert(r, 8.0, 4.3)
    assert min(kagan(s.plane1, TRUE), kagan(s.plane2, TRUE)) < 8
    assert s.mw == pytest.approx(MW, abs=0.06)


def test_noise_gives_no_solution():
    r = records()
    for q in r:
        q.x = 1e-7 * RNG.standard_normal(q.x.shape)
    assert moment.invert(r, 8.0, 4.3) is None


def test_too_few_stations_give_no_solution():
    assert moment.invert(records()[:2], 8.0, 4.3) is None
