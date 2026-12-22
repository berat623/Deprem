import numpy as np
import pytest
from deprem.seedlink import Packet
from deprem.waves import Ring, Waves

T = 1_797_000_000.0


def test_ring_returns_written_samples_and_nan_for_gaps():
    r = Ring(100.0, 10)
    r.add(T, np.arange(100, dtype="f4")); r.add(T + 2, np.arange(200, 300, dtype="f4"))
    x = r.get(T, T + 3)
    np.testing.assert_array_equal(x[:100], np.arange(100)); assert np.isnan(x[100:200]).all()
    np.testing.assert_array_equal(x[200:], np.arange(200, 300)); assert r.end == pytest.approx(T + 3)


def test_ring_accepts_late_packets_and_drops_expired_ones():
    r = Ring(100.0, 10)
    r.add(T + 5, np.ones(100, "f4")); r.add(T + 3, np.full(100, 2, "f4")); r.add(T - 60, np.full(100, 9, "f4"))
    assert (r.get(T + 3, T + 4) == 2).all() and r.end == pytest.approx(T + 6)
    assert np.isnan(r.get(T + 4, T + 5)).all()


def test_ring_wraps_without_leaking_old_data():
    r = Ring(100.0, 10)
    for k in range(35):
        r.add(T + k, np.full(100, k, "f4"))
    x = r.get(T + 20, T + 35)
    assert np.isnan(x[:500]).all() and (x[500:600] == 25).all() and (x[-100:] == 34).all()
    r.add(T + 60, np.full(100, 60, "f4"))                       # uzun kopma: aradaki eski veriler silinmiş olmalı
    assert np.isnan(r.get(T + 51, T + 60)).all()


INV = {"KO.A": {"lat": 39, "lon": 30, "vel": {"band": "HH", "loc": "", "codes": ["HHZ", "HH1", "HH2"], "sens": [2.0, 2.0, 4.0], "az": [0, 30, 120], "sps": 50.0, "T0": 120}}}


def test_window_is_physical_units_rotated_to_north_east_at_100hz():
    w = Waves(INV); n = 50 * 40; t = np.arange(n) / 50
    north, east = np.sin(2 * np.pi * 1.0 * t), np.cos(2 * np.pi * 0.7 * t)
    a = np.radians(30)
    h1, h2 = north * np.cos(a) + east * np.sin(a), -north * np.sin(a) + east * np.cos(a)
    for c, x, s in (("HHZ", north + east, 2), ("HH1", h1, 2), ("HH2", h2, 4)):
        assert w.add(Packet("KO", "A", "", c, T, 50.0, (x * s).astype("f4"))) == ("KO.A", T)
    x, ok = w.window("KO.A", T + 5, T + 35)
    assert x.shape == (3, 3000) and ok.all()
    tt = np.arange(3000) / 100 + 5
    np.testing.assert_allclose(x[1, 200:-200], np.sin(2 * np.pi * tt)[200:-200], atol=0.01)
    np.testing.assert_allclose(x[2, 200:-200], np.cos(2 * np.pi * 0.7 * tt)[200:-200], atol=0.01)


def test_unknown_channels_are_ignored_and_missing_component_is_flagged():
    w = Waves(INV)
    assert w.add(Packet("KO", "A", "", "LHZ", T, 1.0, np.ones(5, "f4"))) is None
    assert w.add(Packet("KO", "ZZZ", "", "HHZ", T, 50.0, np.ones(5, "f4"))) is None
    w.add(Packet("KO", "A", "", "HHZ", T, 50.0, np.ones(500, "f4")))
    x, ok = w.window("KO.A", T, T + 10)
    assert ok.tolist() == [True, False, False] and np.isfinite(x).all()


def test_adding_reports_where_the_new_data_begins():
    w = Waves(INV)
    add = lambda t, cha="HHZ": w.add(Packet("KO", "A", "", cha, t, 50.0, np.ones(500, "f4")))
    assert add(T) == ("KO.A", T)
    assert add(T + 4) == ("KO.A", pytest.approx(T + 10))        # başı eski veriyle örtüşen kayıt
    assert add(T + 4) == ("KO.A", np.inf)                       # yinelenen kayıt
    assert add(T, "HH1") == ("KO.A", T)                         # geç gelen yatay bileşen
    add(T + 30)
    assert add(T + 10) == ("KO.A", pytest.approx(T + 14))       # kopmayı dolduran kayıt


def test_peak_counts_reveal_clipping():
    w = Waves(INV)
    x = np.zeros(500, "f4"); x[200:210] = 8.3e6
    w.add(Packet("KO", "A", "", "HHZ", T, 50.0, x))
    assert w.peak("KO.A", T, T + 10) == pytest.approx(8.3e6)
    assert w.peak("KO.A", T + 5, T + 10) == 0


def test_a_vertical_quieter_than_the_quietest_place_on_earth_is_dead():
    """Geniş bantlı sensör en sessiz yerde bile mikrosismi görür (toplam ≥ 3e-8 m/s); kısa periyotlu sensör için bu söylenemez."""
    inv = {k: INV["KO.A"] | {"vel": INV["KO.A"]["vel"] | {"sens": [6e8] * 3, "T0": t0}} for k, t0 in (("KO.A", 120), ("KO.B", 120), ("KO.C", 1))}
    w, n = Waves(inv), 50 * 60
    noise, swell = np.random.default_rng(1).normal(0, 3, n).round(), (60 * np.sin(2 * np.pi * np.arange(n) / 50 / 5)).round()
    for sta, x in ("A", noise), ("B", noise + swell), ("C", noise):
        w.add(Packet("KO", sta, "", "HHZ", T, 50.0, x.astype("f4")))
    assert [w.dead(k) for k in inv] == [True, False, False]
