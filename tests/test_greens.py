import numpy as np
import pytest
from deprem import greens

UNI = np.array([[0.0, 6.0, 3.46, 2.7]])                                       # derinlik, Vp, Vs, yoğunluk
FAKE = np.array([[z, 6.0, 3.46, 2.7] for z in (0, 5, 12, 40, 70)])            # aynı ortam, yapay arayüzlerle


def test_explosion_pulse_has_ray_theory_amplitude_and_time():
    """60 km derinde basamak patlama: tam üstünde uzak alan genliği 2·M0/(4πρα³z) (serbest yüzey ×2).
    Hız kaydının varış anına göre birinci momenti bu genliği verir, yakın alan terimi momente katkı yapmaz."""
    dt, z = 0.25, 60.0
    g = greens.compute(UNI, [z], [2.0], dt=dt, nt=512, fmax=1.6, qp=1e5, qs=1e5)[0, 0]
    v = (g[greens.ZA] + g[greens.ZB]) * greens.SCALE                            # Mxx=Myy=Mzz=1 N·m; yukarı pozitif
    t = np.arange(512) * dt - greens.T_LEAD - z / 6
    k = np.abs(t) < 3
    expect = 2 / (4 * np.pi * 2700 * 6000**3 * z * 1e3)
    assert -(t[k] * v[k]).sum() * dt == pytest.approx(expect, rel=0.05)
    assert abs(t[np.argmax(v)]) < 0.6


def test_artificial_interfaces_do_not_change_the_answer():
    a = greens.compute(UNI, [15.0], [50.0, 200.0], dt=1.0, nt=256, fmax=0.15)
    b = greens.compute(FAKE, [15.0], [50.0, 200.0], dt=1.0, nt=256, fmax=0.15)
    np.testing.assert_allclose(a, b, atol=1e-3 * np.abs(a).max())


def test_strike_slip_transverse_wave_arrives_with_s_velocity():
    g = greens.compute(UNI, [10.0], [150.0], dt=0.5, nt=512, fmax=0.5)[0, 0, greens.TD]
    t = np.arange(512) * 0.5 - greens.T_LEAD
    assert abs(t[np.argmax(np.abs(g))] - 150.3 / 3.46) < 2.5


def test_synthetic_follows_radiation_pattern():
    """Düşey doğrultu atımda SH, KD ve GB yönlerinde ters işaretli; 45°'de sıfır."""
    from deprem.mechanism import tensor
    g = greens.compute(UNI, [10.0], [150.0], dt=1.0, nt=256, fmax=0.15)[0, 0]
    m = tensor(0, 90, 0)
    s = [greens.synthetic(g, m, az)[2] for az in (0, 90, 45)]
    np.testing.assert_allclose(s[0], -s[1], atol=1e-3 * np.abs(s[0]).max())
    assert np.abs(s[2]).max() < 1e-3 * np.abs(s[0]).max()
