import time

import numpy as np
import pytest
from deprem import geo, locate, ttimes

TAB = ttimes.build_table()
SRC = (38.40, 38.90, 12.0)
T0 = 1_797_000_000.0


def picks(src=SRC, n=16, rmax=2.0, noise=0.1, seed=0, one_side=False):
    g = np.random.default_rng(seed)
    la = src[0] + g.uniform(-rmax, rmax, n); lo = src[1] + (g.uniform(0.6, 2 * rmax, n) if one_side else g.uniform(-rmax, rmax, n) * 1.2)
    d = np.array([geo.dist_az(src[0], src[1], a, b)[0] for a, b in zip(la, lo)])
    tp = T0 + np.array([ttimes.lookup(TAB, x, src[2], ttimes.P) for x in d]) + g.normal(0, noise, n)
    ts = T0 + np.array([ttimes.lookup(TAB, x, src[2], ttimes.SG) for x in d]) + g.normal(0, 2 * noise, n)
    return np.r_[la, la], np.r_[lo, lo], np.r_[np.zeros(n, int), np.ones(n, int)], np.r_[tp, ts]


def test_recovers_known_hypocentre():
    la, lo, ph, t = picks()
    s = locate.locate(la, lo, ph, t, TAB)
    assert geo.dist_az(s.lat, s.lon, *SRC[:2])[0] < 2.0
    assert abs(s.depth - SRC[2]) < 4 and abs(s.t0 - T0) < 0.4 and s.rms < 0.4 and not s.fixed


def test_survives_quarter_of_picks_being_wrong():
    la, lo, ph, t = picks(seed=3)
    bad = np.random.default_rng(1).choice(len(t), len(t) // 4, replace=False); t[bad] += 12
    s = locate.locate(la, lo, ph, t, TAB)
    assert geo.dist_az(s.lat, s.lon, *SRC[:2])[0] < 4.0
    assert (np.abs(s.res[bad]) > 6).all()                         # hatalı pikler ayıklanabilir durumda


def test_uncertainty_grows_and_depth_is_fixed_when_geometry_is_poor():
    good = locate.locate(*picks(), TAB)
    la, lo, ph, t = picks(n=4, one_side=True); keep = ph == 0      # tek tarafta 4 P: derinlik çözülemez
    poor = locate.locate(la[keep], lo[keep], ph[keep], t[keep], TAB)
    assert poor.smaj > 4 * good.smaj and poor.gap > 180 > good.gap and poor.fixed


def test_error_ellipse_contains_truth_about_as_often_as_claimed():
    inside = 0
    for k in range(20):
        la, lo, ph, t = picks(seed=100 + k, n=10, noise=0.25)
        s = locate.locate(la, lo, ph, t, TAB)
        d, az = geo.dist_az(s.lat, s.lon, *SRC[:2]); a = np.radians(az - s.saz)
        inside += (d * np.cos(a) / s.smaj) ** 2 + (d * np.sin(a) / s.smin) ** 2 < 1
    assert inside >= 15


def test_fast_enough_for_real_time():
    la, lo, ph, t = picks(n=40)
    locate.locate(la, lo, ph, t, TAB)
    a = time.perf_counter(); locate.locate(la, lo, ph, t, TAB)
    assert time.perf_counter() - a < 0.6


def test_crustal_branch_is_later_than_mantle_branch_far_away():
    assert ttimes.lookup(TAB, 300, 10, ttimes.SG) - ttimes.lookup(TAB, 300, 10, ttimes.S) > 4
    assert ttimes.lookup(TAB, 60, 10, ttimes.SG) == pytest.approx(ttimes.lookup(TAB, 60, 10, ttimes.S), abs=0.3)


def test_intermediate_depth_earthquake_is_not_pulled_to_the_crust():
    """Helen yayı: derinlik ön bilgisi 90 km'lik depremi sığlaştırmamalı."""
    la, lo, ph, t = picks(src=(36.4, 27.0, 90.0), n=16, noise=0.2, seed=4)
    s = locate.locate(la, lo, ph, t, TAB)
    assert abs(s.depth - 90) < 12 and geo.dist_az(s.lat, s.lon, 36.4, 27.0)[0] < 6
