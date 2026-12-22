import numpy as np
import pytest
from deprem import mechanism as mc


def test_auxiliary_plane_of_known_solution():
    """Van 21.12.2026 (NEIC): 287/68/162 ↔ 25/73/24"""
    s, d, r = mc.auxiliary(287, 68, 162)
    assert (s, d, r) == (pytest.approx(24.6, abs=1.5), pytest.approx(73, abs=1.5), pytest.approx(23, abs=1.5))
    back = mc.auxiliary(s, d, r)
    assert back == (pytest.approx(287, abs=.5), pytest.approx(68, abs=.5), pytest.approx(162, abs=.5))


def test_tensor_roundtrip_and_fault_type():
    for sdr in [(35, 60, -90), (120, 45, 90), (287, 68, 162), (18, 71, 17), (200, 85, -5)]:
        a, b = mc.planes(mc.tensor(*sdr))
        assert min(mc.kagan(sdr, a), mc.kagan(sdr, b)) < 1.0


def test_fault_type_does_not_depend_on_which_plane_comes_first():
    kind = lambda *sdr: mc.style(mc.tensor(*sdr))
    assert kind(35, 60, -90) == "Normal" and kind(120, 45, 90) == "Ters" and kind(200, 85, -5) == "Doğrultu atımlı"
    assert kind(287, 68, 162) == kind(*mc.auxiliary(287, 68, 162)) == "Doğrultu atımlı"
    assert kind(60, 45, -40) == "Normal (yanal bileşenli)" and kind(207, 75, 34) == "Doğrultu atımlı (ters bileşenli)"


def test_radiation_signs_for_vertical_strike_slip():
    """Doğrultu 0°, eğim 90°, rake 0° (sol yanal): KD kadranı sıkışma (+), KB açılma (−)."""
    p, sv, sh = mc.radiation(mc.tensor(0, 90, 0), np.array([45.0, 135.0]), np.array([90.0, 90.0]))
    assert p[0] == pytest.approx(1, abs=1e-6) and p[1] == pytest.approx(-1, abs=1e-6)


def synth(sdr, n, seed=0, flip=0.0, ratio=True):
    g = np.random.default_rng(seed); az = g.uniform(0, 360, n); ih = np.degrees(np.arccos(g.uniform(-.75, .75, n)))
    p, sv, sh = mc.radiation(mc.tensor(*sdr), az, ih)
    pol = np.sign(p); pol[g.random(n) < flip] *= -1
    sp = np.log10(np.hypot(sv, sh) * mc.VP3VS3 / np.abs(p)) + g.normal(0, .15, n) if ratio else np.full(n, np.nan)
    return az, ih, pol, sp


@pytest.mark.parametrize("sdr", [(287, 68, 162), (40, 50, -80), (100, 40, 95)])
def test_recovers_mechanism_from_polarities_and_amplitude_ratios(sdr):
    az, ih, pol, sp = synth(sdr, 24, seed=1, flip=0.08)
    m = mc.first_motion(az, ih, pol, np.full(24, .8), sp)
    assert min(mc.kagan(sdr, m.plane1), mc.kagan(sdr, m.plane2)) < 20
    assert m.quality in "AB" and m.misfit < 0.25 and m.n == 24


def test_few_polarities_are_refused():
    az, ih, pol, sp = synth((287, 68, 162), 5)
    assert mc.first_motion(az, ih, pol, np.ones(5), sp) is None


def test_random_polarities_get_poor_quality():
    g = np.random.default_rng(3); n = 20
    m = mc.first_motion(g.uniform(0, 360, n), g.uniform(40, 140, n), g.choice([-1, 1], n), np.ones(n), np.full(n, np.nan))
    assert m is None or m.quality in "CD"


def test_polarity_from_waveform():
    g = np.random.default_rng(0); t = np.arange(3000) / 100
    for sign in (1, -1):
        x = g.normal(0, .02, 3000) + sign * np.where(t >= 15, np.sin(2 * np.pi * 4 * (t - 15)) * np.exp(-(t - 15)), 0)
        pol, w = mc.polarity(x, 1503)                                    # pik 30 ms geç
        assert pol == sign and w > .5
    assert mc.polarity(g.normal(0, 1, 3000), 1500)[1] < .3
