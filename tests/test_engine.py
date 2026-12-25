"""Motor, 16 Aralık 2026 Elazığ M4,7 depreminin gerçek KOERI kayıtlarıyla canlı akış gibi sınanır.
Referans konum (AFAD/EMSC): 38,2825 K 38,797 D, 10:45:38.7; yayımlanan büyüklükler ML/Mw 4,4–4,7."""
import copy
import json
import time
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest
from deprem import associate, geo, mechanism, seedlink, stations
from deprem.associate import Pick
from deprem.engine import Engine, Event
from deprem.ttimes import SG, P, lookup

T0, LAT, LON = 1797417938.7, 38.2825, 38.797
PACKETS = list(seedlink.decode((Path(__file__).parent / "data/elazig.mseed").read_bytes()))
KEYS = {f"{p.net}.{p.sta}" for p in PACKETS}
ALL = stations.load()
INV = {k: v for k, v in ALL.items() if k in KEYS}


class Sim:
    def __init__(self, inv=INV, **kw):
        self.t, self.log = 0.0, []
        self.eng = Engine(inv, clock=lambda: self.t, notify=self.hear, **kw)

    def hear(self, kind, data):
        if kind == "waves":
            self.waves = data
        else:
            self.log.append((self.t, kind, data))

    def play(self, feed, until):
        """feed: [(varış anı, paket)]; motor her saniye bir adım atar."""
        feed = sorted(feed, key=lambda f: f[0])
        self.t, i = feed[0][0], 0
        while self.t < until:
            while i < len(feed) and feed[i][0] <= self.t:
                self.eng.add(feed[i][1]); i += 1
            self.eng.step()
            self.t += 1
        return [e for _, k, e in self.log if k == "event"]


def live(p, delay=4.0):
    return p.t0 + len(p.data) / p.sps + delay, p


@pytest.fixture(scope="module")
def streamed():
    s = Sim()
    s.play([live(p) for p in PACKETS], T0 + 95)
    return s


def test_nothing_is_published_before_the_earthquake():
    s = Sim()
    assert s.play([live(p) for p in PACKETS if p.t0 + len(p.data) / p.sps < T0 + 5], T0 + 20) == []


def test_first_solution_appears_within_seconds_of_the_waves(streamed):
    t, _, e = streamed.log[0]
    assert t - T0 < 40
    assert geo.dist_az(e["lat"], e["lon"], LAT, LON)[0] < 25
    assert e["first"]["delay"] == pytest.approx(t - e["t0"], abs=3)


def test_solution_converges_to_the_true_location_and_magnitude(streamed):
    e = streamed.log[-1][2]
    assert {x["id"] for _, _, x in streamed.log} == {e["id"]}
    assert geo.dist_az(e["lat"], e["lon"], LAT, LON)[0] < 5
    # Katalog zamanı ~2,5 s geçtir (47 km'deki SVRC'ye P'nin 5,7 s'de varması 8,2 km/s gerektirir)
    p = min(x["p"] for x in e["stations"] if x["key"] == "KO.MLTY")
    assert 4.8 < 33 / (p - e["t0"]) < 6.5 and abs(e["t0"] - T0) < 3
    assert e["mag"] == pytest.approx(4.5, abs=0.25) and e["magtype"] == "Mw"
    assert e["ml"]["value"] == pytest.approx(4.5, abs=0.35) and e["ml"]["n"] >= 8
    assert e["nsta"] >= 10 and e["rms"] < 1.0


def test_solution_carries_intensity_and_station_detail(streamed):
    e = streamed.log[-1][2]
    assert 4 <= e["intensity"]["max"] <= 7
    s = {x["key"]: x for x in e["stations"]}
    assert s["KO.MLTY"]["p"] and s["KO.MLTY"]["d"] == pytest.approx(31, abs=5)
    assert s["KO.SVRC"]["mmi"] > s["KO.LICE"]["mmi"]


def test_late_vertical_only_archive_data_also_yields_the_earthquake():
    """Arşiv verisi ~5 dk geç, istasyon istasyon ve yalnız düşey bileşenle gelir."""
    order = sorted(KEYS)
    feed = [(T0 + 380 + 3 * order.index(f"{p.net}.{p.sta}"), p) for p in PACKETS if p.cha.endswith("Z")]
    e = Sim().play(feed, T0 + 430)[-1]
    assert geo.dist_az(e["lat"], e["lon"], LAT, LON)[0] < 8
    assert e["mag"] == pytest.approx(4.5, abs=0.5)


@pytest.fixture(scope="module")
def late_horizontals():
    """Arşiv taraması önce yalnız düşeyi getirir; yataylar iki dakika sonra istasyon istasyon, topluca gelir."""
    s, order = Sim(), sorted(KEYS)
    bulk = lambda p: (max(live(p)[0], T0 + 130 + 2 * order.index(f"{p.net}.{p.sta}")), p)
    s.play([live(p) if p.cha.endswith("Z") else bulk(p) for p in PACKETS], T0 + 300)
    return s


def test_late_horizontals_complete_the_station_record(late_horizontals):
    first, last = ([x for x in e["stations"] if x["d"] < 150 and x.get("ml") is not None] for e in (late_horizontals.log[0][2], late_horizontals.log[-1][2]))
    assert not any("pga" in x for x in first)
    assert len(last) >= 5 and all("pga" in x for x in last)


def test_late_horizontals_enter_the_moment_tensor(late_horizontals):
    fits = late_horizontals.log[-1][2]["mech"][0]["fits"]
    assert sum(any(f["data"][2]) for f in fits) >= 5                           # teğetsel bileşen yalnız yataylardan oluşur


def test_late_horizontals_are_searched_for_s_waves(late_horizontals):
    last = late_horizontals.log[-1][2]["stations"]
    assert sum("s" in x for x in last) >= 6


def test_unsupported_event_is_withdrawn():
    """Yakın istasyonlar çalıştığı hâlde hiçbir şey görmüyorsa ilk çözüm geri çekilir."""
    s = Sim()
    s.play([live(p) for p in PACKETS if p.t0 < T0 + 40], T0 + 46)
    assert s.eng.events
    s.eng.assoc.quality = lambda *_: 0.0
    for _ in range(90):
        s.t += 1
        s.eng.step()
    assert s.log[-1][1] == "cancel" and not s.eng.events


def unmeasured(streamed):
    """Bütün kaydı içeren yeni bir motor ve henüz ölçülmemiş deprem."""
    eng, ev = Engine(INV, clock=lambda: T0 + 200), copy.copy(streamed.eng.events[0])
    for p in PACKETS:
        eng.waves.add(p)
    ev.sta, ev.ml, ev.mt, ev.mt_at, ev.mt_n = {}, None, None, 0.0, 0
    return eng, ev


def test_a_well_witnessed_aftershock_survives_in_the_coda_of_a_larger_one(streamed):
    """21 Aralık 2026 Van M3,3: S'si M5,4'ün kuyruğunu hiçbir istasyonda aşmadığı için 11 istasyonlu deprem siliniyordu."""
    ev = copy.copy(streamed.eng.events[0])
    ev.sta = {k: r | dict(stage="S", final=True, ml=None) for k, r in ev.sta.items()}
    ev.members = [p for p in ev.members if p.ph == 0]
    ev.q = 5.3
    assert streamed.eng._felt(ev)
    ev.q = 2.0
    assert not streamed.eng._felt(ev)
    ev.sol = copy.copy(ev.sol)
    ev.sol.t0 += 240                                                           # motorun bildiği M4,5'in dört dakika sonrası
    assert streamed.eng._felt(ev)
    ev.sol.t0 += 900
    assert not streamed.eng._felt(ev)


def test_magnitude_comes_from_the_tightest_limits_when_no_s_wave_stands_out(streamed):
    eng, ev = unmeasured(streamed)
    s = ev.sol
    for (key, _, _), slot in eng.waves.where.items():                          # P'den hemen önceye iki kat güçlü S dalgaları koy
        d = geo.dist_az(s.lat, s.lon, INV[key]["lat"], INV[key]["lon"])[0]
        tp, ts = (s.t0 + lookup(eng.tab, d, s.depth, ph) for ph in (P, SG))
        if ring := eng.waves.rings.get(slot):
            ring.add(tp - 18, 2 * np.nan_to_num(ring.get(ts, ts + 16)))
    eng._measure(ev)
    assert all(r["ml"] is None for r in ev.sta.values() if r["stage"] == "S")
    assert ev.ml[0] == pytest.approx(4.5, abs=0.4) and not ev.early


def test_a_small_earthquake_is_measured_above_the_sea_noise_from_the_start(streamed):
    """23.12.2026 Pérama M0,9: ilk saniyesinde M2,6 yayımlandı. Binde birine küçültülmüş deprem, üstünde 4 saniyelik dalgalar."""
    eng, ev = unmeasured(streamed)
    for slot in eng.waves.where.values():
        key, kind, i = slot
        if ring := eng.waves.rings.get(slot):
            t0, t1 = ring.end - 200, ring.end
            x = np.nan_to_num(ring.get(t0, t1))
            ring.add(t0, np.round(x / 1000 + 1e-5 * INV[key][kind]["sens"][i] * np.sin(np.arange(len(x)) / ring.sps * np.pi / 2)))
    eng._measure(ev)
    first = ev.ml[0]
    eng._measure(ev)
    assert first == pytest.approx(ev.ml[0], abs=.05) and first == pytest.approx(1.5, abs=.5)          # yinelenince değişmez


def test_stations_with_a_wrong_published_gain_serve_for_timing_only_and_dead_verticals_stay_out_of_the_moment_tensor(streamed, monkeypatch):
    bad, deaf = (f[0] for f in streamed.eng.events[0].mt.fits[:2])
    monkeypatch.setitem(INV[bad], "timing", 1)
    eng, ev = unmeasured(streamed)
    monkeypatch.setattr(eng, "blind", {deaf})
    eng._measure(ev)
    eng._moment(ev)
    assert bad not in ev.sta and len(ev.sta) > 5 and not any(r["town"] for r in ev.sta.values())
    assert ev.mt and deaf in ev.sta and not {bad, deaf} & {f[0] for f in ev.mt.fits}


def test_horizontals_left_from_an_earlier_earthquake_do_not_break_the_moment_tensor(streamed):
    """Arşivden yataylar yalnız deprem için istenir; art arda depremlerde öncekinden kalan yatay veri bu depremden önce biter."""
    eng, ev = unmeasured(streamed)
    fresh = Engine(INV, clock=eng.clock)
    for p in PACKETS:
        if p.cha.endswith("Z") or p.t0 + len(p.data) / p.sps < T0 - 5:
            fresh.waves.add(p)
    fresh._measure(ev)
    fresh._moment(ev)
    assert ev.mt_n >= 3


def test_a_failure_in_one_earthquake_does_not_hold_back_the_others(streamed):
    s = Sim()
    s.play([live(p) for p in PACKETS if p.t0 < T0 + 40], T0 + 46)
    bad, measure = s.eng.events[0], s.eng._measure
    good = copy.copy(bad)
    good.id, good.shown = "saglam", None
    s.eng.events.append(good)
    s.eng._measure = lambda ev: 1 / 0 if ev is bad else measure(ev)
    s.t += 5
    s.eng.step()
    assert s.log[-1][2]["id"] == "saglam"


def test_distant_stations_alone_give_no_first_motion_mechanism(streamed, monkeypatch):
    """Van M5,4 ve M5,7: hepsi 150 km'den uzak istasyonların Pn ışınları benzer açıyla çıkar; çözüm 75–95° yanlıştı."""
    monkeypatch.setattr(mechanism, "first_motion", lambda az, *_: len(az))
    ev = copy.copy(streamed.eng.events[0])
    ev.fm = None
    streamed.eng._first_motion(ev)
    assert ev.fm >= mechanism.MIN_POL
    ev.fm, ev.sol = None, copy.copy(ev.sol)
    ev.sol.dist = np.maximum(ev.sol.dist, 160)
    streamed.eng._first_motion(ev)
    assert ev.fm is None


def test_archive_requests_ask_for_nearest_stations_first():
    inv = stations.load()
    s = Sim(inv)
    s.play([live(p) for p in PACKETS], T0 + 60)
    assert s.eng.wanted("koeri", T0 + 200) is None                             # veri arşive henüz düşmedi
    keys, a, b = s.eng.wanted("koeri", T0 + 420)
    d = [geo.dist_az(LAT, LON, inv[k]["lat"], inv[k]["lon"])[0] for k in keys]
    assert keys and max(d) < 150 and a < T0 - 60 and b > T0 + 60
    assert not set(keys) & set(s.eng.wanted("koeri", T0 + 420)[0])             # aynı istasyon iki kez istenmez


def test_archive_stations_around_a_clear_unexplained_pick_or_a_new_earthquake_do_not_wait_their_turn():
    inv, src = stations.load(), "koeri"
    s = Sim(inv)
    s.t, far = T0 + 320, lambda k, la, lo: geo.dist_az(la, lo, inv[k]["lat"], inv[k]["lon"])[0]
    p = Pick("KO.MLTY", 0, T0, 0.9, 12.0)
    s.eng.picks[p.key].append(p)
    assert s.eng.nearby(src, T0 + 3) == []                                     # dalga daha en yakın istasyona varmadı
    keys = s.eng.nearby(src, T0 + 20)
    d = [far(k, inv[p.key]["lat"], inv[p.key]["lon"]) for k in keys]
    assert 3 <= len(keys) <= 6 and p.key not in keys and d == sorted(d) and d[-1] < 90 and all(inv[k]["src"] == src and "live" not in inv[k] for k in keys)
    for weak in ({"prob": 0.3}, {"snr": 2.0}, {"ev": s.eng.far}, {"t": T0 - 300}):
        s.eng.picks[p.key] = [replace(p, **weak)]
        assert s.eng.nearby(src, T0 + 20) == [], weak
    s.eng.picks.clear()
    s.eng.events.append(SimpleNamespace(sol=SimpleNamespace(lat=LAT, lon=LON, depth=10.0, t0=T0)))
    keys = s.eng.nearby(src, T0 + 16)
    assert 3 <= len(keys) <= 8 and max(far(k, LAT, LON) for k in keys) < 75 and s.eng.nearby(src, T0 + 900) == []


def test_stations_that_saw_the_earthquake_are_asked_even_when_the_first_location_is_wrong():
    """Yalnız P ile konum yüzlerce km şaşabilir; onu düzeltecek S, depremi ilk gören istasyonların yatay kayıtlarındadır."""
    s = Sim(stations.load())
    s.play([live(p) for p in PACKETS], T0 + 60)
    ev = s.eng.events[0]
    first = sorted({p.key: p.t for p in ev.members if p.ph == 0}.items(), key=lambda x: x[1])[:4]
    ev.sol = replace(ev.sol, lat=ev.sol.lat + 3.5)
    assert {k for k, _ in first} == set(s.eng.wanted("koeri", T0 + 700)[0])


def test_horizontal_components_lagging_behind_the_vertical():
    """Canlı akışta bileşenler farklı anlarda gelir; düşey varken büyüklük yine P'den hesaplanabilmeli."""
    feed = [live(p, 4.0 if p.cha.endswith("Z") else 34.0) for p in PACKETS]
    e = Sim().play(feed, T0 + 40)
    assert e and e[0]["magtype"] == "MLp" and e[0]["mag"] == pytest.approx(4.5, abs=0.6)


def test_waveforms_for_drawing_are_saved(streamed):
    import gzip
    import json
    id, blob = streamed.waves
    w = json.loads(gzip.decompress(blob))
    assert id == streamed.log[-1][2]["id"] and w[0]["key"] == "KO.MLTY" and len(w) >= 8
    assert max(map(max, w[0]["x"])) <= 999 and w[0]["p"] < w[0]["s"] and len(w[0]["x"][0]) > 300


def test_data_from_a_station_whose_clock_runs_ahead_is_ignored():
    """KO.SNOP, 23 Aralık 2026: saati dört dakika ilerideydi."""
    sim = Sim({"KO.SNOP": stations.load()["KO.SNOP"]})
    sim.t = T0
    for t0 in (T0 + 260, T0 - 12):
        sim.eng.add(seedlink.Packet("KO", "SNOP", "", "HHZ", t0, 100.0, np.full(900, 7, np.float32)))
        sim.eng.step()
    assert sim.eng.last("KO.SNOP") == T0 - 3


def test_restart_does_not_publish_a_poorer_copy_of_a_stored_earthquake():
    s = Sim(known=lambda t0, lat, lon, named: None if "eski" in named else ("eski", 15))
    e = s.play([live(p) for p in PACKETS], T0 + 45)
    assert e and {x["id"] for x in e} == {"eski"} and min(x["npick"] for x in e) >= 15


def test_stored_earthquake_is_recognised_once_the_location_settles():
    """Yeniden başlayan motorun ilk konumu yanlış olabilir (Rodos, 24 Aralık 2026: 110 km): yeni kayıt silinir, eskisi sürer."""
    for npick, after in (5, ["cancel", "event"]), (99, ["cancel"]):               # kayıtlıdan yoksul çözüm eskisinin yerine geçmez
        def known(t0, lat, lon, named):
            return ("eski", npick) if "eski" not in named and abs(t0 - T0) < 12 and geo.dist_az(lat, lon, LAT, LON)[0] < 100 else None
        s = Sim(known=known)
        s.eng._measure = lambda ev: False
        s.play([live(p) for p in PACKETS if p.t0 < T0 + 40], T0 + 36)
        ev = s.eng.events[0]
        ev.ml, right = (4.4, 0.2, 5), ev.sol
        ev.sol = copy.copy(right)
        ev.sol.lat += 1.5
        s.eng._publish(ev, s.t)
        new = s.log[0][2]["id"]
        ev.sol = right
        for dt in 5, 10:
            s.eng._publish(ev, s.t + dt)
        assert new != "eski" and [(k, e["id"]) for _, k, e in s.log[1:]] == [(k, new if k == "cancel" else "eski") for k in after]


def test_stored_neighbours_and_late_picks_do_not_change_the_list():
    """Yeniden başlayan motor arka arkaya iki gerçek depremden yalnız birini bulursa öteki silinmez; kapanan depremin geç pikleri onu ikinci kez listelemez."""
    for stored in {"ikinci": 5, "ilk": 5}, {}:
        s = Sim(known=lambda t0, lat, lon, named: next((x for x in stored.items() if x[0] not in named), None))
        s.eng._measure = lambda ev: False
        s.play([live(p) for p in PACKETS if p.t0 < T0 + 40], T0 + 36)
        ev = s.eng.events[0]
        ev.ml = (4.4, 0.2, 5)
        for dt in 0, 5, 10:
            s.eng._publish(ev, s.t + dt)
        assert {(k, e["id"]) for _, k, e in s.log} == {("event", ev.id)} and ev.id in (stored or {ev.id})
        if not stored:
            stored[ev.id] = len(ev.members)
            s.eng.events.remove(ev)
            late = Event("", replace(ev.sol, t0=ev.sol.t0 + 1), ev.members[:-2], ev.q, s.t)
            late.ml = ev.ml
            s.eng.events.append(late)
            s.eng._publish(late, s.t + 15)
            assert {e["id"] for _, _, e in s.log} == {ev.id}


def test_live_trace_of_a_station(streamed):
    t = streamed.eng.trace("KO.MLTY", 60)
    assert len(t["x"]) == 600 and max(map(abs, t["x"])) == 999
    assert streamed.eng.trace("YOK.YOK") is None


def test_an_earthquake_is_named_when_first_published():
    """İlişkilendirme, yayından önce çözümü başka bir ana taşıyabilir; kimlik yayımlanan oluş zamanından gelmeli."""
    s = Sim()
    s.eng._measure = lambda ev: False                                          # büyüklük yokken yayımlanmaz
    s.play([live(p) for p in PACKETS if p.t0 < T0 + 40], T0 + 36)
    ev = s.eng.events[0]
    assert not s.log
    ev.sol.t0 += 30
    ev.ml = (4.4, 0.2, 5)
    s.eng._publish(ev, s.t)
    assert s.log[0][2]["id"] == time.strftime("%Y%m%d%H%M%S", time.gmtime(ev.sol.t0))


def test_old_picks_are_forgotten_even_without_earthquakes():
    s = Sim()
    s.t = T0
    s.eng._merge("KO.MLTY", 0, T0 - 5, 0.9, 10.0)
    s.eng.step()
    assert s.eng.picks["KO.MLTY"]
    s.t += 3600
    s.eng.step()
    assert not any(s.eng.picks.values())


def test_a_suspected_small_earthquake_is_confirmed_with_requested_horizontals():
    """22 Aralık 2026 Germencik M1,6 (AFAD 37,86 K 27,60 D, 15:25:06): arşivin düşey taraması tek başına yetmiyordu."""
    t0, packets = 1797953106.0, list(seedlink.decode((Path(__file__).parent / "data/germencik.mseed").read_bytes()))
    keys = {f"{p.net}.{p.sta}" for p in packets}
    s = Sim({k: v for k, v in stations.load().items() if k in keys})
    s.play([(t0 + 390, p) for p in packets if p.cha.endswith("Z")], t0 + 395)
    assert not s.log
    assert s.eng.wanted("koeri", t0 + 320) is None                             # S'nin geçtiği kayıt arşive henüz düşmedi
    ask, a, b = s.eng.wanted("koeri", s.t)
    assert {"KO.AYDB", "KO.ODEM"} <= set(ask) and a < t0 + 5 and b > t0 + 40
    assert s.eng.wanted("koeri", s.t) is None                                  # aynı şüphe iki kez sorulmaz
    e = s.play([(s.t, p) for p in packets if f"{p.net}.{p.sta}" in ask and not p.cha.endswith("Z")], s.t + 5)[-1]
    assert geo.dist_az(e["lat"], e["lon"], 37.86, 27.60)[0] < 12 and e["mag"] == pytest.approx(1.6, abs=0.4)


def crete():
    """20 Aralık 2026 Girit güneyi M3,6 (Atina 34,36 K 26,00 D): yalnız düşey kayıtlar işlenmiş; yataylar ayrı döner."""
    t0, packets = 1797807627.8, list(seedlink.decode((Path(__file__).parent / "data/girit.mseed").read_bytes()))
    keys = {f"{p.net}.{p.sta}" for p in packets}
    s = Sim({k: v for k, v in stations.load().items() if k in keys})
    s.play([(t0 + 100, p) for p in packets if p.cha[2] == "Z"], t0 + 400)
    return s, [p for p in packets if p.cha[2] != "Z"]


def test_weakly_witnessed_earthquake_waits_for_horizontals_instead_of_appearing_100_km_off():
    s, rest = crete()
    keys, *_ = s.eng.wanted("noa", s.t)
    assert s.eng.events == [] and len(keys) == 3
    e = s.play([(s.t, p) for p in rest], s.t + 40)[-1]
    assert geo.dist_az(e["lat"], e["lon"], 34.36, 26.00)[0] < 15


def test_horizontals_arriving_minutes_later_correct_a_wrong_first_location(monkeypatch):
    s, rest = crete()
    monkeypatch.setattr(associate, "VAGUE", 1e9)                 # belirsiz konum bekletilmeseydi
    picks = [p for ps in s.eng.picks.values() for p in ps]
    for p in picks:
        p.prob = max(p.prob, 0.6)                               # zayıf okumalar güvenilir görünseydi: konum 100 km şaşar
    s.eng._associate(picks, s.t)
    (ev,) = s.eng.events
    assert geo.dist_az(ev.sol.lat, ev.sol.lon, 34.36, 26.00)[0] > 50
    ev.born = s.t - 300
    e = s.play([(s.t, p) for p in rest], s.t + 40)[-1]
    assert geo.dist_az(e["lat"], e["lon"], 34.36, 26.00)[0] < 25


def test_a_rough_moment_tensor_does_not_replace_the_magnitude_of_a_small_earthquake():
    """21 Aralık 2026 Van M3,1: ML 3,4 iken uzun periyot gürültüsü C kalite tensörde Mw 3,9 vermişti. Büyük depremde ise ML doyar."""
    ev, mt = Event("", None, [], 1.0, 0.0), lambda quality, mw: SimpleNamespace(quality=quality, mw=mw, used=[1, 2, 3])
    ev.early, ev.ml, ev.mt = False, (3.4, 0.3, 10), mt("C", 3.9)
    assert ev.mag[:2] == (3.4, "ML")
    ev.mt = mt("B", 3.6)
    assert ev.mag[:2] == (3.6, "Mw")
    ev.ml, ev.mt = (5.0, 0.3, 10), mt("C", 5.4)
    assert ev.mag[:2] == (5.4, "Mw")


def readings(eng, t0, *rows):
    out = [Pick(k if "." in k else "KO." + k, ph, t0 + t, prob, snr) for k, ph, t, prob, snr in rows]
    for p in out:
        eng.picks[p.key].append(p)
    return out


def test_two_s_minus_p_times_outweigh_more_stations_with_p_waves_alone():
    """21 Aralık 2026 13:33:08 Van M2,5 (38,98 K 43,72 D): üç rastlantısal okumayla kurulan 7 istasyonlu çözüm 150 km doğudaydı; iki S gelince 3 istasyonlu doğrusu yerini almalı."""
    t0, seen = 1797859988.0, {"KO." + k for k in "CLDR VANB AGRB AKDM MLAZ TASB GURO KARS CUKT KOPR".split()}
    eng = Engine(stations.load())
    eng.alive, eng.learned.known = lambda key, t: key in seen, {}
    wrong = readings(eng, t0, ("CLDR", 0, 4.6, .96, 200), ("TASB", 0, 11.6, .55, 4.2), ("CUKT", 0, 14.7, .41, 3.8), ("AGRB", 0, 16.1, .77, 93), ("AKDM", 0, 16.4, .79, 42),
                     ("GURO", 0, 26.0, .46, 6.7), ("KOPR", 0, 36.0, .45, 5.8), ("GURO", 1, 57.3, .61, 0))
    ev = Event("", None, [], 2.15, t0 + 335)
    eng.events.append(ev)
    eng._assign(ev, eng.assoc.solve(wrong, (38.6, 45.4)), wrong)
    assert geo.dist_az(ev.sol.lat, ev.sol.lon, 38.98, 43.72)[0] > 100
    eng._rethink(readings(eng, t0, ("CLDR", 1, 8.9, .89, 0), ("AGRB", 1, 29.2, .76, 0)), t0 + 350)
    assert eng.events == [ev] and geo.dist_az(ev.sol.lat, ev.sol.lon, 38.98, 43.72)[0] < 12


def test_a_clear_s_reading_counts_even_if_the_noise_before_it_is_an_earlier_earthquake():
    eng, ev = Engine(INV), Event("", SimpleNamespace(t0=0.0, dist=[60.0] * 4), [], 2.0, 0.0)
    ev.sta = {k: dict(stage="S", final=True, d=60.0, ml=ml, n=3) for k, ml in (("A", 2.5), ("B", None), ("C", None))}
    ev.members = [Pick(k, 0, 0.0, .8) for k in "ABC"] + [Pick("A", 1, 5.0, .6)]
    assert not eng._felt(ev)
    ev.sta["C"]["n"] = 1                                                       # yatay kaydı henüz gelmemiş istasyon "görmedi" sayılmaz
    assert eng._felt(ev)
    ev.sta["C"]["n"] = 3
    ev.members.append(Pick("B", 1, 9.0, .64))
    assert eng._felt(ev)


def test_an_earthquake_read_only_where_its_magnitude_cannot_be_seen_is_not_published():
    """Veri yeni başlarken yakın istasyonların sustuğu bilinmez: 200 km'den yakını olmayan altı okumadan M1,9 kurulmuştu."""
    log, eng = [], Engine(INV, clock=lambda: 1000.0, notify=lambda kind, data: log.append(kind))
    far = [201, 258, 283, 320, 324, 345]

    def shown(mag, dist, q=1.4):
        sol = SimpleNamespace(t0=900.0, lat=36.78, lon=39.77, depth=10.0, fixed=False, zerr=5.0, smaj=20.0, smin=9.0, saz=0.0, gap=200.0, dmin=dist[0], rms=0.5, dist=np.array(dist, float),
                              az=np.zeros(len(dist)), res=np.zeros(len(dist)))
        ev = Event("", sol, [Pick(k, 0, 950.0, .5) for k in list(INV)[:len(dist)]], q, 950.0, ml=(mag, 0.3, 4))
        log.clear()
        eng._publish(ev, 1000.0)
        return "event" in log

    assert not shown(1.9, far)
    assert shown(3.5, far) and shown(1.9, far, 5.0) and shown(1.9, [102, 123, 150, 191, 203, 213, 226])


def test_two_small_simultaneous_earthquakes_far_apart_are_both_found():
    """22.12.2026 20:45:37 Evia ve Néa Stíra M1,0: ikincisi, 117 km ötedeki birincinin bölünmüş hâli sanılıyordu."""
    t0, eng = 1797972330.0, Engine(stations.load())
    evia = [("HL.LKR", 0, 13.2, .92, 34), ("HA.ATAL", 0, 13.2, .92, 16), ("HT.ACHL", 0, 14.9, .78, 3), ("HL.LKR", 1, 14.9, .69, 0), ("HA.ATAL", 1, 14.9, .98, 0), ("HA.MRKA", 0, 17.2, .7, 2), ("HA.PSAH", 0, 17.8, .4, 4), ("HA.AMPE", 0, 18.8, .74, 3)]
    stira = [("HA.ELEO", 0, 9.4, .64, 26), ("HA.ELEO", 1, 10.7, .99, 0), ("HA.KARY", 0, 12.6, .87, 27), ("HA.KARY", 1, 16.1, .97, 0), ("HA.MRTH", 0, 13.5, .91, 10), ("HA.MRTH", 1, 18.2, .84, 0)]
    eng.alive = lambda key, t: key in {r[0] for r in evia + stira}
    eng._associate(readings(eng, t0, *evia), t0 + 400)
    assert len(eng.events) == 1
    eng._associate(readings(eng, t0, *stira), t0 + 410)
    assert len(eng.events) == 2 and geo.dist_az(eng.events[1].sol.lat, eng.events[1].sol.lon, 38.225, 24.28)[0] < 5


def test_a_broken_distant_station_does_not_turn_a_small_earthquake_into_a_magnitude_5():
    """22.12.2026 20:45:39 Evia: 117 km ötedeki HT.NESN gürültüyü M5,2 ölçtü, yakındaki 40 istasyon hiçbir şey görmedi."""
    def mag(*rows):
        eng, ev = Engine(INV), Event("", SimpleNamespace(t0=0.0, lat=38.771, lon=23.106, depth=15.0), [], 4.8, 0.0)
        ev.sta = {i: dict(stage="S", final=True, d=d, ml=ml, n=3, hp=1) | ({} if cap is None else {"cap": cap}) for i, (d, ml, cap) in enumerate(rows)}
        eng._measure(ev)
        return ev.ml[0]
    unseen = [(11, None, .7), (16, None, .5), (29, None, .66), (39, None, 1.32), (42, None, 1.1), (52, None, 1.28)]
    assert mag(*unseen, (117, 5.2, None)) == pytest.approx(.7, abs=.3)
    assert mag(*unseen[:3], (35, 1.6, None), (64, 1.74, None), (70, 1.5, None)) == pytest.approx(1.6, abs=.1)       # birkaç istasyonda sönük kalan gerçek deprem
    assert mag((10, None, -1), (20, None, -1), (30, None, -1), (40, 5.1, None), (60, 5.0, None), (80, 5.3, None)) == pytest.approx(5.13, abs=.05)       # en yakın üç istasyon ölü
    assert mag((60, None, 1.33), (110, 2.73, None), (150, None, 1.19)) == pytest.approx(1.2, abs=.15)       # tek istasyondaki gürültü patlaması, yalnız üç canlı istasyon varken (Yenice M0,9)
    assert mag((20, 2.1, None), (70, None, .8), (90, None, .9)) == pytest.approx(2.1)       # çok daha uzaktakilerin görmemesi yakındaki ölçümü yalanlamaz
    close = [(18, None, .94), (30, None, .81), (31, None, 1.22), (33, None, .93), (41, None, 1.13), (60, None, 1.52), (78, None, 1.23)]
    assert mag(*close, *((140 + 2 * i, None, 1.6 + i / 80) for i in range(80))) == pytest.approx(.95, abs=.15)       # Pérama M0,9: göremeyecek kadar uzaktakilerin sınırı sayılmaz


def test_two_confident_neighbours_are_worth_a_closer_look():
    """22.12.2026 20:55:48 Marmara M1,7: düşeyde yalnız NMR9 ile NMR8 açık okunuyordu; motor üç istasyon beklediği için hiç bakmıyordu."""
    t0, inv = 1797972948.0, stations.load()
    def look(*rows):
        eng = Engine(inv)
        eng.alive = lambda key, t: True
        eng._associate(readings(eng, t0, *rows), t0 + 320)
        return [d[1:3] for d in eng.doubts]
    assert look(("NMR9", 0, 2.0, .92, 308), ("NMR8", 0, 4.1, .88, 15)) == [(inv["KO.NMR9"]["lat"], inv["KO.NMR9"]["lon"])]
    assert look(("NMR9", 0, 2.0, .92, 308), ("NMR8", 0, 14.0, .88, 15)) == []                    # 21 km için çok geç
    assert look(("NMR9", 0, 2.0, .92, 308), ("VANB", 0, 4.1, .88, 15)) == []
    assert look(("NMR9", 0, 2.0, .55, 7), ("NMR8", 0, 4.1, .52, 7)) == []                        # ikisi de belirsiz


def test_a_replacing_suspect_keeps_the_stations_not_asked_yet():
    eng, at = Engine(stations.load()), lambda lat, lon, t0: SimpleNamespace(t0=t0, lat=lat, lon=lon, depth=10.0)
    eng._suspect(at(38.3, 24.25, 0.0), [Pick(k, 0, 5.0, .8) for k in ("HA.ELEO", "HA.KARY", "HA.MRTH")], 2.1)
    eng._suspect(at(38.7, 23.25, 2.0), [Pick(k, 0, 5.0, .8) for k in ("HA.ERTR", "HA.KARY", "HL.ATH")], 5.5)
    assert len(eng.doubts) == 1 and {"HA.ELEO", "HA.MRTH", "HA.ERTR"} <= eng.doubts[0][3]


def test_a_station_with_a_dead_vertical_is_read_from_its_horizontals():
    """Van'daki KO.VANB'nin düşey sensörü ölü: 22.12.2026 07:28:09 M2,7 depremi 46 km ötesinde."""
    q = SimpleNamespace(lat=38.90183, lon=43.55617, depth=13.27, t0=1797924489.0)
    feed = list(seedlink.decode((Path(__file__).parent / "data/vanb.mseed").read_bytes()))
    s = Sim(inv=stations.load())
    s.t = q.t0 + 95
    for p in feed:
        if p.cha == "HHZ":
            s.eng.add(p)
    s.eng.step()
    assert not s.eng.picks["KO.VANB"] and not s.eng.alive("KO.VANB", q.t0 + 30)               # yalnız ölü düşey: ne pik ne "sessiz tanık"
    for p in feed:
        if p.cha != "HHZ":
            s.eng.add(p)
    s.eng.step()
    seen = [p.ph for p in s.eng.picks["KO.VANB"] if p.prob > 0.5 and abs(s.eng.assoc.residual(q, p)[0]) < 2.5]
    assert sorted(seen) == [0, 1] and s.eng.alive("KO.VANB", q.t0 + 30)


def test_known_station_delays_sharpen_the_location():
    """22.12.2026 07:28:09 Van M2,7: Van Gölü çevresinde S dalgası modelden 1–2 s geç gelir; düzeltmesiz çözüm 9 km kayıyordu."""
    eng = Engine(stations.load())
    seen = [("CLDR", 0, 7.6, .92), ("VANB", 0, 8.4, .94), ("AKDM", 0, 13.7, .91), ("CLDR", 1, 15.0, .53), ("AGRB", 0, 15.3, .85), ("MLAZ", 0, 15.8, .81), ("VANB", 1, 16.6, .56),
            ("GURO", 0, 22.6, .84), ("AGRB", 1, 27.9, .81), ("MLAZ", 1, 29.0, .75), ("GURO", 1, 40.1, .46)]
    s = eng.assoc.solve([Pick("KO." + k, ph, 1797924489.0 + t, prob) for k, ph, t, prob in seen], (38.9, 43.5))
    assert geo.dist_az(s.lat, s.lon, 38.902, 43.556)[0] < 5


def network(name):
    net = json.loads((Path(__file__).parent / f"data/{name}.json").read_text())
    t0, picks = net["t0"], [Pick(k, ph, net["t0"] + t, prob, snr) for k, ph, t, prob, snr in net["picks"] if k in ALL]
    eng, log = Engine(ALL, clock=lambda: t0 + 400, notify=lambda *x: log.append(x)), []
    eng.alive = lambda key, t: any(a <= t - t0 <= b for a, b in net["working"].get(key, ()))
    for p in picks:
        eng.picks[p.key].append(p)
    return SimpleNamespace(eng=eng, picks=picks, t0=t0, log=log)


@pytest.fixture
def noisy():
    """22.12.2026 17:47–17:53, bütün ağın 630 piki: gürültü, İzlanda M5,4'ün geçen dalgası ve 17:49:37 Muradiye M1,9."""
    return network("network")


def test_the_most_convincing_suspect_in_a_noisy_network_is_the_real_earthquake(noisy):
    noisy.eng._associate(noisy.picks, noisy.t0 + 400)
    keys, a, b = noisy.eng.wanted("koeri", noisy.t0 + 400)
    assert noisy.eng.events == [] and len(noisy.eng.doubts) <= 4
    assert {"KO.VANB", "KO.AGRB", "KO.AKDM"} <= set(keys) and a < noisy.t0 < b


def test_an_earthquake_built_from_a_distant_wave_is_withdrawn(noisy):
    """Canlıda 17:50:43 için 37,97 K 33,71 D M1,4 yayımlanmıştı; o pikler İzlanda depreminindi."""
    eng, near = noisy.eng, lambda p: geo.dist_az(37.97, 33.71, eng.inv[p.key]["lat"], eng.inv[p.key]["lon"])[0]
    mine = sorted(eng.assoc.distant(noisy.picks), key=near)[:5]
    fake = Event("20261222175043", None, [], 1.5, noisy.t0 + 380, shown=(1,))
    eng.events.append(fake)
    eng._assign(fake, eng.assoc.solve(mine, (37.97, 33.71)), mine)
    eng._associate(noisy.picks, noisy.t0 + 400)
    assert eng.events == [] and ("cancel", {"id": fake.id}) in noisy.log


def test_an_earthquake_with_two_s_minus_p_times_survives_a_passing_wave(noisy):
    eng, near = noisy.eng, lambda p: geo.dist_az(37.97, 33.71, eng.inv[p.key]["lat"], eng.inv[p.key]["lon"])[0]
    mine = sorted(eng.assoc.distant(noisy.picks), key=near)[:5]
    s = eng.assoc.solve(mine, (37.97, 33.71))
    both = [Pick(p.key, 1, s.t0 + lookup(eng.tab, geo.dist_az(s.lat, s.lon, eng.inv[p.key]["lat"], eng.inv[p.key]["lon"])[0], s.depth, SG), .8) for p in mine[:2]]
    real = Event("gercek", None, [], 1.5, noisy.t0 + 380, shown=(1,))
    eng.events.append(real)
    eng._assign(real, s, mine + both)
    eng._set_apart(noisy.picks, 1 / 9.3)
    assert eng.events == [real]


def test_the_readings_of_a_withdrawn_earthquake_bring_it_back_once_another_station_has_seen_it():
    eng = Engine(ALL, clock=lambda: T0 + 60)
    far = {k: geo.dist_az(39.0, 28.2, v["lat"], v["lon"])[0] for k, v in ALL.items() if len(v.get("vel", {}).get("codes", ())) > 1}
    picks = [Pick(k, 0, T0 + lookup(eng.tab, far[k], 10.0, P), .9, 20.0) for k in sorted(far, key=far.get)[:7]]
    for p in picks:
        eng.picks[p.key].append(p)
    ev = Event("", None, [], 5.0, T0)
    eng.events.append(ev)
    eng._assign(ev, eng.assoc.solve(picks[:6], (39.0, 28.2)), picks[:6])
    eng._withdraw(ev)
    eng._associate(picks[6:], T0 + 60)
    assert [len(e.members) for e in eng.events] == [7]


def test_a_better_founded_suspect_replaces_a_weaker_one_nearby(noisy):
    eng, at = noisy.eng, lambda lat, lon: SimpleNamespace(t0=noisy.t0, lat=lat, lon=lon, depth=10.0)
    eng._suspect(at(38.5, 43.3), noisy.picks[:3], 0.6)
    eng._suspect(at(39.0, 43.7), noisy.picks[3:6], 2.0)
    eng._suspect(at(38.8, 43.5), noisy.picks[6:9], 1.0)
    assert [d[1] for d in eng.doubts] == [39.0]


def test_a_suspect_is_remembered_as_long_as_its_picks():
    """Unutulup yeniden bildirilen şüphe, aynı yatayları 20 dakika boyunca tekrar tekrar istetiyordu."""
    s = Sim()
    s.t = T0 + 1000
    s.eng.doubts = [(T0, LAT, LON, set(), 1.0)]
    s.eng.step()
    assert s.eng.doubts
    s.t = T0 + 3600
    s.eng.step()
    assert not s.eng.doubts


def van():
    """21.12.2026 12:40:36 Van M5,4, bütün ağ; deprem en yakın istasyonlarla kurulmuş."""
    n = network("van")
    near = [p for p in n.picks if geo.dist_az(38.97, 43.71, n.eng.inv[p.key]["lat"], n.eng.inv[p.key]["lon"])[0] < 250 and 0 < p.t - n.t0 < 45 and p.ph == 0 and p.prob > .6]
    n.ev = Event("van", None, [], 5.0, n.t0 + 41, shown=(1,), ml=(5.2, 0.2, 9))
    n.eng.events.append(n.ev)
    n.eng._assign(n.ev, n.eng.assoc.solve(near, (38.9, 43.6)), near)
    return n


def test_a_large_earthquake_makes_no_false_ones_a_thousand_km_away():
    n = van()
    assert geo.dist_az(n.ev.sol.lat, n.ev.sol.lon, 38.971, 43.708)[0] < 25
    n.eng._attach()
    n.eng._associate(n.picks, n.t0 + 400)
    west = [e.sol for e in n.eng.events if e.sol.lon < 40 and e.sol.t0 > n.t0 + 60]              # dalga varmadan önceki Korint depremi gerçek: 11 P, rms 0,14
    assert n.ev in n.eng.events and not west, [(s.lat, s.lon, s.t0 - n.t0) for s in west]


def test_an_earthquake_whose_far_stations_arrive_first_is_still_found():
    """Arşiv batıdan doğuya taranır: Van M5,4'ün 36° D'nin batısındaki pikleri önce gelirse sahte deprem kurmamalı, kaynağı bulununca da ona dönmeli."""
    n = network("van")
    west, east = ([p for p in n.picks if (n.eng.inv[p.key]["lon"] < 36) == side] for side in (True, False))
    n.eng.picks.clear()
    for part in west, east:
        for p in part:
            n.eng.picks[p.key].append(p)
        n.eng._attach()
        n.eng._associate(part, n.t0 + 400)
        assert not [e for e in n.eng.events if e.sol.lon < 40 and e.sol.t0 > n.t0 + 60]
    n.eng._attach()
    (e,) = [e for e in n.eng.events if abs(e.sol.t0 - n.t0) < 5]                # ardından gelen artçılar ayrı olaylardır
    assert geo.dist_az(e.sol.lat, e.sol.lon, 38.971, 43.708)[0] < 8
    assert sum(n.eng.inv[p.key]["lon"] < 36 for p in e.members) >= 5            # ayrılmış batı pikleri geri döndü


def test_an_unexplained_regional_wave_withdraws_the_false_earthquake_but_not_the_real_one():
    n = van()
    false = sorted((p for p in n.picks if p.ph == 0 and 165 < p.t - n.t0 < 200), key=lambda p: geo.dist_az(39.15, 27.23, n.eng.inv[p.key]["lat"], n.eng.inv[p.key]["lon"])[0])[:8]
    bergama = Event("bergama", None, [], 1.5, n.t0 + 380, shown=(1,), ml=(1.6, 0.2, 5))
    n.eng.events.append(bergama)
    n.eng._assign(bergama, n.eng.assoc.solve(false, (39.15, 27.23)), false)
    n.eng._set_apart(n.picks, 1 / 7.6)
    assert n.eng.events == [n.ev]


def test_the_rush_of_picks_after_a_large_earthquake_is_searched_quickly():
    """M5,4'ün bütün ağdaki 850 piki aynı anda gelse bile (kopan bağlantı dönünce olur) canlı akış beklememeli: 626 konumlama 26 s sürüyordu."""
    n, count = network("van"), []
    solve = n.eng.assoc.solve
    n.eng.assoc.solve = lambda *a, **k: count.append(1) or solve(*a, **k)
    n.eng._associate(n.picks, n.t0 + 400)
    assert len(n.eng.events) >= 3 and len(count) < 100
