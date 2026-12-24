"""Motorun kendi depremlerinden öğrenmesi: istasyon gecikmeleri ve depremlerin yoğunlaştığı yerler."""
import math

import numpy as np
from deprem import app, geo, stations, ttimes
from deprem.associate import Associator, Pick
from deprem.engine import Engine, Event
from deprem.learn import Learner
from deprem.store import Store

INV, TAB, T0, VAN = stations.load(), ttimes.build_table(), 1797859988.0, (38.9, 43.5)
AROUND = [k for k, s in INV.items() if len(s.get("vel", {}).get("codes", ())) == 3 and geo.dist_az(*VAN, s["lat"], s["lon"])[0] < 260]


def late(by):
    return lambda key, ph: by if key == "KO.AKDM" else 0.0


def crust(key, ph):
    """Doğuda yavaş, batıda hızlı kabuk: istasyonların modele göre gecikmesi (s)"""
    return (1.7 if ph else 1) * 1.1 * math.sin(math.radians(geo.dist_az(*VAN, INV[key]["lat"], INV[key]["lon"])[1]))


def arrival(lat, lon, key, ph, t0=T0):
    return t0 + ttimes.lookup(TAB, geo.dist_az(lat, lon, INV[key]["lat"], INV[key]["lon"])[0], 10.0, ttimes.SG if ph else ttimes.P)


def quake(lat, lon, delay=crust, t0=T0, **more):
    """Yeri kesin bilinen, kapanmış bir deprem (Engine.view biçiminde)"""
    rows = [dict(key=k, lat=INV[k]["lat"], lon=INV[k]["lon"], p=arrival(lat, lon, k, 0, t0) + delay(k, 0), pprob=0.9, s=arrival(lat, lon, k, 1, t0) + delay(k, 1), sprob=0.8) for k in AROUND]
    return dict(id=f"{lat}{lon}{t0}", t0=t0, lat=lat, lon=lon, depth=10.0, nsta=len(AROUND), npick=2 * len(AROUND), gap=60, dmin=12.0, rms=0.3, smaj=2.0, mag=2.5, stations=rows) | more


def swarm(n, make=quake, at=VAN):
    return [make(at[0] + 0.04 * (i % 3 - 1), at[1] + 0.05 * (i % 4 - 1.5)) for i in range(n)]


def taught(events, known=None):
    learned = Learner(TAB, known)
    for e in events:
        learned.add(e)
    return learned


def test_a_repeated_delay_is_learned_and_holds_only_for_that_region():
    west, make = (38.6, 42.2), lambda by: lambda a, b: quake(a, b, late(by))
    assert taught([], {("KO.AKDM", 0): 0.3}).delay("KO.AKDM", 0, *VAN) == 0.3
    learned = taught(swarm(12, make(1.2)) + swarm(12, make(-0.6), west), {("KO.AKDM", 0): 0.3})
    assert abs(learned.delay("KO.AKDM", 0, *VAN) - 1.2) < 0.2 and abs(learned.delay("KO.AKDM", 0, *west) + 0.6) < 0.35
    assert -0.3 < learned.delay("KO.AKDM", 0) < 0.9                              # yeri bilinmeyen kaynakta ikisinin arası
    assert abs(learned.delay("KO.VANB", 0, *VAN)) < 0.02


def test_nothing_is_learned_from_a_poor_solution_or_a_wrong_reading():
    def learnt(by, prob=0.9, **more):
        events = swarm(6, lambda a, b: quake(a, b, late(by), **more))
        for e in events:
            for r in e["stations"]:
                r["pprob"] = prob
        return taught(events).delay("KO.AKDM", 0, *VAN)
    assert learnt(0.9) > 0.6
    assert all(learnt(0.9, **bad) == 0 for bad in (dict(gap=230), dict(nsta=6), dict(dmin=90.0), dict(rms=1.3)))
    assert learnt(6.0) == 0 and learnt(0.9, prob=0.3) == 0


def test_after_learning_the_first_five_readings_put_the_earthquake_in_place():
    src = (38.95, 43.45)
    keys = sorted((k for k in AROUND if INV[k]["lon"] < 43.2), key=lambda k: arrival(*src, k, 0))[:5]
    picks = [Pick(k, 0, arrival(*src, k, 0) + crust(k, 0), 0.9) for k in keys]

    def off(learned):
        s = Associator(INV, TAB, learned).solve(picks, (39.3, 42.6), 10.0)
        return geo.dist_az(s.lat, s.lon, *src)[0]
    assert off(Learner(TAB)) > 5 and off(taught(swarm(12))) < 2


def test_few_readings_lean_on_past_seismicity_and_many_do_not():
    still = lambda key, ph: 0.0
    learned, src = taught(swarm(20, lambda a, b: quake(a, b, still))), (38.92, 43.52)
    keys = sorted((k for k in AROUND if INV[k]["lon"] < 42.3), key=lambda k: arrival(*src, k, 0))[:4]
    shaky = [Pick(k, 0, arrival(*src, k, 0) + e, 0.9) for k, e in zip(keys, (0.25, -0.25, 0.2, -0.2))]
    before, after = (Associator(INV, TAB, x).solve(shaky, (38.9, 42.9), 10.0) for x in (Learner(TAB), learned))
    a, b = (geo.dist_az(s.lat, s.lon, *src)[0] for s in (before, after))
    assert a > 12 and b < 0.6 * a
    assert abs(before.smaj - after.smaj) < 0.35 * before.smaj                    # belirsizlik yalnız okumalardan hesaplanır
    s = Associator(INV, TAB, learned).solve([Pick(k, 0, arrival(38.45, 43.0, k, 0), 0.9) for k in AROUND], (38.9, 42.9), 10.0)
    assert geo.dist_az(s.lat, s.lon, 38.45, 43.0)[0] < 1


def test_a_closed_earthquake_teaches_the_engine():
    eng = Engine(INV, clock=lambda: T0 + 1600)
    members = [Pick(k, ph, arrival(*VAN, k, ph) + late(0.8)(k, ph), 0.9) for k in AROUND for ph in (0, 1)]
    ev = Event("1", eng.assoc.solve(members, VAN, 10.0), members, 5.0, T0 + 60)
    ev.shown, ev.checked, ev.ml, ev.first = (1,), T0 + 1600, (2.5, 0.1, 5), {"delay": 60}
    eng.events.append(ev)
    before = eng.learned.delay("KO.AKDM", 0, *VAN)
    eng._review(ev, T0 + 1600)
    assert not eng.events and eng.learned.delay("KO.AKDM", 0, *VAN) > before + 0.15


def test_a_restarted_engine_learns_from_the_stored_earthquakes_once(tmp_path):
    store, told = Store(tmp_path / "a.db"), []
    full = dict(place={"name": "Van"}, first={"delay": 60}, mech=[])
    for i, e in enumerate(swarm(50, lambda a, b: quake(a, b, late(0.8)))):
        store.save(quake(e["lat"], e["lon"], late(0.8), T0 - 86400 + 60 * i) | full | {"id": f"g{i}"})
    store.save(quake(*VAN, late(9), T0 - 300) | full | {"id": "süren"})          # henüz kapanmadı: kapanınca öğretilecek

    class Listener(Learner):
        def add(self, e):
            told.append(e["id"])
            super().add(e)
    learned, past, turns = Listener(TAB), 0.0, 0
    while past < T0 - 1800:
        past, turns = app.recall(store, learned, past, T0 - 1800), turns + 1
    assert told == [f"g{i}" for i in range(50)] and 1 < turns < 20
    assert abs(learned.delay("KO.AKDM", 0, *VAN) - 0.8) < 0.1


def test_the_density_map_is_the_same_as_in_the_cloud_engine():
    """Aynı sayılar tests/motor/ogren.test.mjs'te: iki motor aynı yeri kayırmalı."""
    learned = taught([quake(38.9, 43.5, t0=T0 - 60 * 86400), quake(38.95, 43.6)])
    assert np.allclose(learned.pull(np.array([38.9, 38.9, 36.0]), np.array([43.5, 43.0, 30.0])), [-0.308, 1.083, 1.204], atol=0.002)
