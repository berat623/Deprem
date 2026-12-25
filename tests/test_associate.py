import json
from pathlib import Path

import numpy as np
import pytest
from deprem import geo, stations, ttimes
from deprem.associate import Associator, Pick
from deprem.learn import Learner

INV = stations.load()
TAB = ttimes.build_table()
LIVE = {k: v for k, v in INV.items() if "live" in v and len(v.get("vel", {}).get("codes", ())) == 3}
REAL, NET, VAN, CHANCE = (json.loads((Path(__file__).parent / f"data/{name}.json").read_text()) for name in ("picks", "network", "van", "rastlanti"))
T0 = 1_797_000_000.0


@pytest.fixture(scope="module")
def live():
    return Associator(LIVE, TAB)


def alive(*_):
    return True


def test_silence_of_accelerometers_and_single_verticals_in_schools_is_no_evidence():
    s = {"lat": 39, "lon": 27}
    inv = {"A.A": s | {"vel": {"codes": ["HHZ", "HHN", "HHE"]}}, "B.B": s | {"vel": {"codes": ["EHZ"]}}, "C.C": s | {"acc": {"codes": ["HNZ", "HNN", "HNE"]}}}
    assert list(Associator(inv, TAB).sensitive) == [True, False, False]


def event(src, t0, inv=LIVE, rmax=350, seed=0, p_miss=0.1, s_prob=0.4):
    g = np.random.default_rng(seed); out = []
    for k, s in inv.items():
        d = geo.dist_az(src[0], src[1], s["lat"], s["lon"])[0]
        if d < rmax and g.random() > p_miss:
            out.append(Pick(k, 0, t0 + ttimes.lookup(TAB, d, src[2], ttimes.P) + g.normal(0, .25), g.uniform(.5, .95)))
            if d < 250 and g.random() < s_prob:
                out.append(Pick(k, 1, t0 + ttimes.lookup(TAB, d, src[2], ttimes.SG) + g.normal(0, .6), g.uniform(.35, .8)))
    return out


def noise(n, t0, span, inv=LIVE, seed=0):
    g = np.random.default_rng(seed); k = list(inv)
    return [Pick(k[g.integers(len(k))], int(g.random() < .3), t0 + g.uniform(0, span), g.uniform(.3, .7)) for _ in range(n)]


def test_finds_real_van_and_elazig_earthquakes():
    for name, (la, lo) in {"van54": (38.971, 43.708), "elz47": (38.2825, 38.797)}.items():
        inv = {k: INV[k] for k, *_ in REAL[name]}
        pk = [Pick(k, int(p == "S"), t, q) for k, p, t, q in REAL[name]]
        found = Associator(inv, TAB).run(pk, alive)
        big = max(found, key=lambda f: len(f[1]))
        assert geo.dist_az(big[0].lat, big[0].lon, la, lo)[0] < 6, name
        assert len(big[1]) >= 25
        assert 4 <= big[0].depth <= 25, name                          # dalga biçimi çözümleri: Van 10–20 km, Elazığ 4–11 km


def test_two_overlapping_earthquakes_in_noise_are_separated(live):
    a, b = (38.4, 38.9, 9.0), (39.9, 27.9, 11.0)
    pk = event(a, T0, seed=1) + event(b, T0 + 25, seed=2) + noise(12, T0 - 20, 130, seed=3)
    f = sorted(live.run(pk, alive), key=lambda s: s[0].t0)
    assert len(f) == 2
    for (s, *_), src, t in zip(f, (a, b), (T0, T0 + 25)):
        assert geo.dist_az(s.lat, s.lon, *src[:2])[0] < 15 and abs(s.t0 - t) < 2.5


def test_random_noise_picks_do_not_make_earthquakes(live):
    false = sum(bool(live.run(noise(14, T0, 100, seed=k), alive)) for k in range(40))
    assert false <= 1


def test_distant_teleseism_is_not_mapped_into_turkey(live):
    """Uzak depremin düzlem dalgası (15 km/s) ağı baştan başa geçer."""
    g = np.random.default_rng(5); pk = []
    for k, s in LIVE.items():
        x, y = (s["lon"] - 35) * 87, (s["lat"] - 39) * 111
        if g.random() < .7:
            pk.append(Pick(k, 0, T0 + 60 + (x * .9 + y * .43) / 15 + g.normal(0, .3), .7))
    assert live.run(pk, alive) == []


def test_silent_neighbours_veto_but_offline_neighbours_do_not(live):
    src = (38.4, 38.9, 9.0)
    pk = [p for p in event(src, T0, rmax=650, seed=1, p_miss=0) if geo.dist_az(*src[:2], LIVE[p.key]["lat"], LIVE[p.key]["lon"])[0] > 260 and p.ph == 0]
    pk = sorted(pk, key=lambda p: p.t)[:6]
    near = {k for k, s in LIVE.items() if geo.dist_az(*src[:2], s["lat"], s["lon"])[0] <= 260}
    assert live.run(pk, alive) == []                                  # yakındaki çalışan istasyonlar sessiz: inandırıcı değil
    assert len(live.run(pk, lambda k, t: k not in near)) == 1        # yakındakiler kapalı: kabul


def test_few_weak_signals_are_not_an_earthquake(live):
    """Az istasyonlu olayda en az üç P, gürültüden açıkça ayrılmalı (canlı kayıtlarda sahte olayların ayırt edici özelliği)."""
    src = (38.4, 38.9, 9.0)
    pk = sorted((p for p in event(src, T0, rmax=650, seed=1, p_miss=0) if p.ph == 0), key=lambda p: p.t)[:6]
    for p in pk:
        p.snr = 4.0
    assert live.run(pk, alive) == []
    for p in pk[:3]:
        p.snr = 9.0
    assert len(live.run(pk, alive)) == 1


def test_three_distant_stations_are_not_enough(live):
    """Yalnız 3 istasyon (P+S) ancak yakındaysa güvenilir; 180–280 km'den kurulan olay 360 km yanlış yere düşmüştü."""
    src = (38.27, 38.78, 9.0)
    d = {k: geo.dist_az(*src[:2], LIVE[k]["lat"], LIVE[k]["lon"])[0] for k in ("KO.GAZ", "KO.BNN", "KO.GURO")}
    pk = [Pick(k, ph, T0 + ttimes.lookup(TAB, x, src[2], (ttimes.P, ttimes.SG)[ph]), 0.7) for k, x in d.items() for ph in (0, 1)]
    assert live.run(pk, lambda k, t: False) == []


def test_three_near_stations_with_p_and_s_are_enough():
    """Küçük yerel deprem: üç yakın istasyonun P ve S okumaları tek bir yeri gösterir."""
    a, src = Associator(INV, TAB), (38.45, 38.95, 8.0)
    near = sorted((k for k in INV if k.startswith("KO.")), key=lambda k: geo.dist_az(src[0], src[1], INV[k]["lat"], INV[k]["lon"])[0])[:3]
    found = a.run(event(src, T0, {k: INV[k] for k in near}, p_miss=0, s_prob=1), lambda key, t: key in near)
    assert len(found) == 1 and geo.dist_az(found[0][0].lat, found[0][0].lon, *src[:2])[0] < 12


def test_chance_picks_at_distant_stations_do_not_hide_a_small_earthquake():
    """M1–2: 70 km içindeki istasyonlar görür; yüzlerce uzak istasyonun bazılarında o an rastlantısal gürültü piki vardır."""
    a, src, g = Associator(INV, TAB), (38.45, 38.95, 8.0), np.random.default_rng(3)
    pk = event(src, T0, rmax=70, inv=INV, p_miss=0, s_prob=0.7, seed=4)
    for k, s in INV.items():
        d = geo.dist_az(*src[:2], s["lat"], s["lon"])[0]
        if 200 < d < 850 and g.random() < 0.08:
            pk.append(Pick(k, 0, T0 + ttimes.lookup(TAB, d, src[2], ttimes.P) + g.uniform(-1, 1) * (0.8 + 0.004 * d), g.uniform(.3, .6)))
    found = a.run(pk, alive)
    assert len(found) == 1
    s, members, q = found[0]
    assert geo.dist_az(s.lat, s.lon, *src[:2])[0] < 5 and q > 2.5
    assert max(geo.dist_az(*src[:2], INV[p.key]["lat"], INV[p.key]["lon"])[0] for p in members) < 200


def test_an_s_reading_shows_that_the_earthquake_is_local():
    """Elazığ M4,7 canlı akışının ilk beş pikini (70. saniye) düz bir uzak deprem dalgası da açıklar; S okuması yerel olduğunu gösterir."""
    a, o = Associator(LIVE, TAB), 1797417936.1
    pk = [Pick(k, ph, o + t, q, snr) for k, ph, t, q, snr in (("KO.GAZ", 0, 29.9, .81, 14), ("KO.GAZ", 1, 56.2, .77, 5), ("KO.BNN", 0, 41.7, .80, 68), ("KO.GURO", 0, 42.8, .81, 35), ("GO.CHRK", 0, 68.3, .67, 16))]
    found = a.run(pk, lambda key, t: t < o + 60)
    assert len(found) == 1 and geo.dist_az(found[0][0].lat, found[0][0].lon, 38.2825, 38.797)[0] < 25


def test_a_near_miss_is_reported_for_a_closer_look():
    """Yalnız düşey kayıttan üç zayıf P: deprem denemez ama şüpheli olarak bildirilir; gürültü bildirilmez."""
    a, src = Associator(INV, TAB), (38.45, 38.95, 8.0)
    near = sorted((k for k in INV if k.startswith("KO.")), key=lambda k: geo.dist_az(src[0], src[1], INV[k]["lat"], INV[k]["lon"])[0])[:4]
    pk = event(src, T0, {k: INV[k] for k in near[:3]}, p_miss=0, s_prob=0)
    assert a.run(pk, lambda key, t: key in near) == []
    (s, m, _), *_ = a.doubts
    assert {p.key for p in m} == set(near[:3]) and geo.dist_az(s.lat, s.lon, *src[:2])[0] < 60
    a.doubts.clear()
    a.run(pk[:2], lambda key, t: key in near)
    assert a.doubts == []


def test_deep_earthquake_under_cyprus_is_not_moved_out_to_sea():
    """21.12.2026 16:18:55 M2,9, 46 km derin (EMSC 34,91 K 32,97 D). Yalnız P varken 200 km açıkta sığ bir kaynak da neredeyse aynı uyumu verir."""
    seen = {"LEF": (9.70, .98, 72), "AKIN": (11.58, .88, 32), "AKDN": (11.67, .95, 23), "HSY": (11.94, .98, 165),
            "LFK": (14.28, .94, 404), "MAGT": (16.92, .58, 14), "EREN": (22.90, .53, 36), "IKL": (24.63, .92, 16)}
    found = Associator(INV, TAB).run([Pick("KO." + k, 0, T0 + t, q, snr) for k, (t, q, snr) in seen.items()], lambda key, t: key[3:] in seen)
    assert len(found) == 1 and len(found[0][1]) == 8
    assert geo.dist_az(found[0][0].lat, found[0][0].lon, 34.91, 32.97)[0] < 20 and found[0][0].depth > 25


def test_small_earthquake_inside_a_dense_cluster_is_not_taken_for_a_distant_one():
    """22.12.2026 04:06:04 Tekirdağ M1,5: 19 km içindeki 8 istasyonun P'leri 1,6 s içinde gelir; yalnız düşey taramada bu, uzak deprem sanılıyordu."""
    seen = {"NMR5": 3.3, "KUMB": 3.6, "GAZK": 4.0, "NMR3": 4.1, "NMR2": 4.3, "NMR8": 4.4, "NMR7": 4.8, "NMR6": 4.9}
    found = Associator(INV, TAB).run([Pick("KO." + k, 0, T0 + t, .97, 50) for k, t in seen.items()], lambda key, t: key[3:] in seen)
    assert len(found) == 1 and geo.dist_az(found[0][0].lat, found[0][0].lon, 40.7575, 27.461)[0] < 6


def test_three_stations_with_both_p_and_s_are_enough_even_if_the_signal_is_weak():
    """21.12.2026 14:56:29 Bolu M1,5: üç istasyonun P ve S'si 0,5 s içinde uyuşuyor; üçüncü P zayıf (gürültünün 4,9 katı) diye eleniyordu."""
    seen = {"YUVA": (9.1, .93, 81.6, 15.6, .88), "MDUB": (10.8, .64, 4.9, 18.0, .89), "UVEZ": (12.0, .96, 83.4, 20.7, .96)}
    picks = [x for k, (p, a, snr, s, b) in seen.items() for x in (Pick("KO." + k, 0, T0 + p, a, snr), Pick("KO." + k, 1, T0 + s, b))]
    working = {"KO." + k for k in (*seen, "GOYN", "SAFT", "YALI")}
    found = Associator(INV, TAB).run(picks, lambda key, t: key in working)
    assert len(found) == 1 and geo.dist_az(found[0][0].lat, found[0][0].lon, 40.8317, 31.6935)[0] < 10


def test_two_stations_with_clear_p_and_s_and_a_weak_third_are_enough():
    """24.12.2026 Muradiye M1,7 (17:13:13) ve M1,8 (06:12:39): iki istasyonun P ve S'si açık; üçüncünün P'si zayıf (gürültünün 3–5 katı) diye kaçıyordu."""
    for near, seen in (("VANB", [("CLDR", 0, 5.4, .92, 67), ("CLDR", 1, 9.7, .85, 0), ("VANB", 0, 11.3, .41, 3), ("AGRB", 0, 16.4, .85, 22), ("AGRB", 1, 28.9, .75, 0)]),
                       ("AKDM", [("CLDR", 0, 3.0, .98, 43), ("CLDR", 1, 7.4, .87, 0), ("AKDM", 0, 14.7, .38, 5), ("AGRB", 0, 14.7, .96, 22), ("AGRB", 1, 26.6, .73, 0)])):
        picks, working = [Pick("KO." + k, ph, T0 + t, prob, snr) for k, ph, t, prob, snr in seen], {"KO." + k for k, *_ in seen}
        a = Associator(INV, TAB, Learner(TAB, stations.delays()))
        found = a.run(picks, lambda key, t: key in working)
        assert len(found) == 1 and geo.dist_az(found[0][0].lat, found[0][0].lon, 38.97, 43.69)[0] < 25, near
        for p in picks:
            p.prob = min(p.prob, .55)                                            # açık değilse rastlantı olabilir
        assert a.run(picks, lambda key, t: key in working) == []


def test_the_coarse_search_grid_does_not_decide_the_fate_of_a_small_aftershock():
    """21.12.2026 12:46:22 Van M2,4: 4 P + 3 S uyuşuyor ama kaba düğümde VANB'nin S'si 3,7 s saptığından konum hiç hesaplanmadan eleniyordu."""
    seen = [("CLDR", 0, 4.5, .96, 43.6), ("CLDR", 1, 9.0, .88, 0), ("VANB", 0, 9.9, .76, 3.2), ("AKDM", 0, 15.6, .59, 3.8), ("AGRB", 0, 16.0, .78, 4.2), ("VANB", 1, 19.2, .58, 0), ("AGRB", 1, 29.4, .71, 0)]
    working = {"KO." + k for k in ("CLDR", "VANB", "AKDM", "AGRB", "MLAZ", "TASB", "GURO", "CUKT")}
    found = Associator(INV, TAB).run([Pick("KO." + k, ph, T0 + t, prob, snr) for k, ph, t, prob, snr in seen], lambda key, t: key in working)
    assert len(found) == 1 and geo.dist_az(found[0][0].lat, found[0][0].lon, 38.94, 43.77)[0] < 15


def test_four_picks_without_redundancy_must_all_be_reliable():
    """21.12.2026 12:40:36 Van M5,4: dört okumanın biri gürültüydü (TOVZ, 0,49); hatasız görünen ilk çözüm 218 km uzaktaydı. Beşinci okuma 2 s sonra geldi."""
    first = [Pick("AB.TOVZ", 0, T0 + 23.4, .49, 6.2), Pick("IU.GNI", 0, T0 + 26.5, .92, 1190), Pick("A0.ALV3", 0, T0 + 35.6, .9, 1474), Pick("A0.SRT3", 0, T0 + 38.3, .84, 21)]
    working = {p.key for p in first} | {"KO.GURO", "A0.LUS3"}
    a = Associator(INV, TAB)
    assert a.run(first, lambda key, t: key in working and t < T0 + 25) == []
    (s, _, _), *_ = a.run(first + [Pick("KO.GURO", 0, T0 + 24.5, .87, 1833), Pick("A0.LUS3", 0, T0 + 39.4, .87, 502)], lambda key, t: key in working)
    assert geo.dist_az(s.lat, s.lon, 38.971, 43.708)[0] < 40


def test_a_location_uncertain_by_hundreds_of_kilometres_is_not_an_earthquake_yet():
    """20 Aralık 2026 Girit güneyi M3,6'nın yalnız düşeydeki beş P'si, hepsi depremin kuzeyinde."""
    rows = [("IDI", 23.86, .31, 28.9), ("HERG", 24.87, .51, 7), ("IACM", 23.33, .36, 3.5), ("ZKR", 13.54, .97, 333.6), ("AGNA", 15.04, .56, 11.1)]
    picks, seen = [Pick("HL." + k, 0, T0 + t, prob, snr) for k, t, prob, snr in rows], {"HL." + r[0] for r in rows}
    assert Associator(INV, TAB).run(picks, lambda key, t: key in seen) == []


def network(net=NET):
    """NET: 22.12.2026 17:47–17:53, bütün ağın 630 P piki (hemen hepsi gürültü) ve istasyonların çalıştığı aralıklar; içindeki katalog depremi 17:49:37 Muradiye M1,9.
    VAN: 21.12.2026 12:40:36 Van M5,4'ün 1500 km uzağa kadar bütün pikleri."""
    return [Pick(k, ph, net["t0"] + t, prob, snr) for k, ph, t, prob, snr in net["picks"] if k in INV], lambda key, t: any(a <= t - net["t0"] <= b for a, b in net["working"].get(key, ()))


def test_noise_across_the_whole_network_does_not_hide_a_small_earthquake():
    """Canlıda kaçan deprem: yalnız en yeni 150 pike ve en kalabalık 6 adaya bakılıyordu, gerçek deprem 273. sıradaydı."""
    a = Associator(INV, TAB, Learner(TAB, stations.delays()))
    a.run(*network())
    assert [s for s, *_ in a.doubts if abs(s.t0 - NET["t0"]) < 3 and geo.dist_az(s.lat, s.lon, 38.981, 43.724)[0] < 15]      # üç P: yataylar istenince kesinleşir


def test_three_stations_are_enough_even_if_the_rest_of_the_network_is_noisy():
    """"Bu deprem başka yerde de olabilir miydi?" sorusu yalnız kendi pikleriyle sorulur, ağın öbür ucundaki gürültüyle değil."""
    (picks, up), a, src = network(), Associator(INV, TAB), (38.45, 38.95, 8.0)
    d = {k: geo.dist_az(*src[:2], INV[k]["lat"], INV[k]["lon"])[0] for k in INV}
    near = sorted((k for k in INV if k.startswith("KO.")), key=d.get)[:3]
    picks = [p for p in picks if d[p.key] > 300] + event(src, NET["t0"], {k: INV[k] for k in near}, p_miss=0, s_prob=1)
    found = a.run(picks, lambda key, t: key in near or d[key] > 300 and up(key, t))
    assert [s for s, *_ in found if geo.dist_az(s.lat, s.lon, *src[:2])[0] < 12]


def test_only_earthquakes_with_a_new_reading_are_sought(live):
    """Eski pikler geldiklerinde denenmiştir; her adımda yeniden aramak hem yavaştır hem yeni depremin sırasını alır."""
    a, b = (38.4, 38.9, 9.0), (39.9, 27.9, 11.0)
    old, new = event(a, T0, seed=1), event(b, T0 + 25, seed=2)
    (s, *_), = live.run(old + new, alive, fresh=new[-1:])
    assert geo.dist_az(s.lat, s.lon, *b[:2])[0] < 15


def test_the_wave_of_a_distant_earthquake_is_set_apart():
    """Aynı dakikalarda İzlanda M5,4'ün (17:43:31) P dalgası ağı 12 km/s ile geçti; 3 saniyeye 5 yerine 83 pik düşürüp Anadolu'nun her köşesinde küçük deprem gibi göründü."""
    picks, _ = network()
    wave = Associator(INV, TAB).distant(picks)
    assert 80 < len(wave) < 140 and all(20 < p.t - NET["t0"] < 135 for p in wave)               # Muradiye'nin ilk pikleri 5–17. saniyede


def test_the_wave_of_an_earthquake_beyond_the_network_is_set_apart():
    """Van M5,4'ün 33° D'nin batısına vuran dalgası: bölge dışındaki (İran, İtalya…) bir depremden farkı yok. 8,7 km/s ile geçerken Bergama'da sahte bir M1,6 kurmuştu."""
    picks = [p for p in network(VAN)[0] if INV[p.key]["lon"] < 33]
    wave = Associator(INV, TAB).distant(picks, 1 / 7.6)
    assert 100 < len(wave) < 160 and all(120 < p.t - VAN["t0"] < 270 for p in wave)


@pytest.mark.parametrize("pool", CHANCE, ids=["rastlantı", "sık küme"])
@pytest.mark.parametrize("speed", [9.3, 7.6])
def test_readings_that_line_up_by_chance_are_not_a_distant_wave(pool, speed):
    """24.12.2026'nın 13:42 ve 01:57 havuzları yarı doluyken: bölgeye dalga gönderen bir deprem yok. İlkinde 144 P'nin 17'si bir düzleme oturuyor, ikincisinde birkaç adaya sıkışmış
    istasyonların aynı anda yazdığı Amorgos depremi 22 P'lik bir düzlem veriyor; yerel depremler bu dalgalarla siliniyordu."""
    assert Associator(INV, TAB).distant([Pick(k, 0, pool["t0"] + t, .6, 5.0) for k, t in pool["picks"]], 1 / speed) == []


@pytest.mark.parametrize("src", [(38.9, 43.6, 10.0), (36.3, 36.1, 10.0), (40.8, 28.5, 12.0), (35.0, 26.5, 20.0), (40.3, 21.5, 10.0), (42.0, 34.0, 10.0)])
def test_a_large_earthquake_in_the_region_is_never_taken_for_a_distant_one(src):
    a = Associator(INV, TAB)
    for reach in (400, 900, 1550):
        assert a.distant(event(src, T0, INV, rmax=reach, seed=2, p_miss=.3) + noise(600, T0 - 130, 380, INV, seed=3)) == []
