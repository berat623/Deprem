import numpy as np
import pytest
from deprem import geo, ttimes

HALF = np.array([[0.0, 6.0, 3.5]])                       # tek katman: derinlik, Vp, Vs
TWO = np.array([[0.0, 6.0, 3.5], [30.0, 8.0, 4.6]])


def test_distance_matches_vincenty_reference():
    gps2dist_azimuth = pytest.importorskip("obspy.geodetics").gps2dist_azimuth
    for a in [(41.0, 29.0, 36.9, 30.7), (38.97, 43.71, 41.96, 34.0), (35.0, 24.0, 43.0, 46.0), (39.0, 35.0, 39.0, 35.5)]:
        d, az, _ = gps2dist_azimuth(*a)
        km, azi = geo.dist_az(*a)
        assert abs(km - d / 1000) < 0.05 + 1e-4 * km
        assert abs((azi - az + 180) % 360 - 180) < 0.25


def test_homogeneous_halfspace_is_straight_ray():
    t, toff = ttimes.first_arrival(40.0, 10.0, HALF[:, 0], HALF[:, 1])
    assert t == pytest.approx(np.hypot(40, 10) / 6.0, abs=1e-3)
    assert toff == pytest.approx(180 - np.degrees(np.arctan2(40, 10)), abs=0.1)   # yukarı çıkan ışın > 90°


def test_head_wave_matches_analytic_two_layer():
    x, h, v1, v2 = 250.0, 30.0, 6.0, 8.0
    z = 10.0
    ic = np.arcsin(v1 / v2)
    expect = x / v2 + (2 * h - z) * np.cos(ic) / v1
    t, toff = ttimes.first_arrival(x, z, TWO[:, 0], TWO[:, 1])
    assert t == pytest.approx(expect, abs=1e-3)
    assert toff == pytest.approx(np.degrees(ic), abs=0.1)


def test_matches_taup_for_spherical_earth():
    """ak135 ile TauP referansı: küresel Dünya düzeltmesi 1500 km'ye kadar doğru olmalı."""
    TauPyModel = pytest.importorskip("obspy.taup").TauPyModel
    m = TauPyModel("ak135")
    ak = np.array([[0, 5.8, 3.46], [20, 5.8, 3.46], [20, 6.5, 3.85], [35, 6.5, 3.85], [35, 8.04, 4.48], [77.5, 8.045, 4.49],
                   [120, 8.05, 4.50], [165, 8.175, 4.509], [210, 8.30, 4.518], [260, 8.4825, 4.609], [310, 8.665, 4.696],
                   [360, 8.8475, 4.783], [410, 9.03, 4.87], [410, 9.36, 5.08], [460, 9.528, 5.186], [510, 9.696, 5.292],
                   [560, 9.864, 5.398], [610, 10.032, 5.504], [660, 10.2, 5.61], [660, 10.79, 5.96], [760, 11.056, 6.21]])
    tab = ttimes.build_table(ak)
    for z in (5.0, 15.0, 100.0):
        for x in (30.0, 180.0, 450.0, 1000.0):
            for ph, col in (("P", 0), ("S", 1)):
                ref = min(a.time for a in m.get_travel_times(z, x / 111.195, [f"tt{ph.lower()}"]) if a.name[0].upper() == ph and a.name in
                          (ph, ph.lower(), ph + "n", ph + "g", ph + "b", ph + "ndiff"))
                assert ttimes.lookup(tab, x, z, col) == pytest.approx(ref, abs=0.25 if col == 0 else 0.4), (z, x, ph)
