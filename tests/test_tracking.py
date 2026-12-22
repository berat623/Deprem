"""Depremlerin pikler geldikçe izlenmesi. Pikler, gerçek canlı akışta motora düştükleri anlarıyla kayıtlıdır (dalga biçimi yok)."""
import json
from pathlib import Path

import pytest
from deprem import geo, stations
from deprem.engine import Engine

INV = stations.load()
STREAMS = json.loads((Path(__file__).parent / "data/streams.json").read_text())


def track(name, mag, seconds):
    """→ her saniye için [(olay, enlem, boylam, istasyon sayısı)]"""
    active, feed = set(STREAMS[name]["active"]), STREAMS[name]["picks"]
    now, i, out = [feed[0][0]], 0, []
    eng = Engine(INV, clock=lambda: now[0])
    eng.alive = lambda key, t: key in active
    eng._review = lambda ev, _: setattr(ev, "ml", (mag, 0.2, 5))
    for _ in range(seconds):
        fresh = []
        while i < len(feed) and feed[i][0] <= now[0]:
            fresh.append(eng._merge(*feed[i][1:]))
            i += 1
        eng._pick = lambda: [p for p in fresh if p]
        eng.step()
        out.append([(e, e.sol.lat, e.sol.lon, len({p.key for p in e.members})) for e in eng.events])
        now[0] += 1
    return out


def test_one_earthquake_is_not_split_into_two_places():
    """16 Aralık 2026 Sındırgı M4,0: BUAD'daki hatalı bir P, ilk üç istasyonu 110 km ötede buluşturuyordu."""
    steps = track("sindirgi", 4.0, 160)
    off = [[geo.dist_az(la, lo, 39.193, 28.187)[0] for _, la, lo, _ in s] for s in steps if s]
    assert all(len(s) == 1 for s in off)
    assert off[0][0] < 60 and off[-1][0] < 25
    assert steps[-1][0][3] >= 12


def test_later_waves_of_a_strong_earthquake_do_not_become_new_earthquakes():
    """21 Aralık 2026 Van M5,4: Kafkas istasyonlarına gelen Pg, S ve Lg dalgaları iki sahte deprem üretiyordu."""
    steps = track("van", 5.3, 170)
    assert len({e for s in steps for e, *_ in s}) == 1
    assert geo.dist_az(*steps[-1][0][1:3], 38.971, 43.708)[0] < 35


def test_a_good_solution_is_not_traded_for_one_seen_by_fewer_stations():
    """19 Aralık 2026 Van M5,7: Garni'de P'nin ardındaki sahte S, doğru ilk çözümü 40 sn boyunca 140 km uzağa taşıyordu."""
    steps = [s for s in track("van57", 5.7, 170) if s]
    assert all(len(s) == 1 for s in steps)
    assert max(geo.dist_az(la, lo, 38.94, 43.76)[0] for s in steps for _, la, lo, _ in s) < 50
