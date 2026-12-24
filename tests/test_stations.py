import math
import re
import time

import pytest
from deprem import config, stations

HDR = "#Network|Station|Location|Channel|Latitude|Longitude|Elevation|Depth|Azimuth|Dip|SensorDescription|Scale|ScaleFreq|ScaleUnits|SampleRate|StartTime|EndTime\n"
def row(net, sta, loc, ch, az, dip, sens, scale, unit, sps, start="2015-01-01T00:00:00", end=""):
    return f"{net}|{sta}|{loc}|{ch}|39.65|27.86|120.0|0.0|{az}|{dip}|{sens}|{scale}|1.0|{unit}|{sps}|{start}|{end}\n"

G40 = "GURALP CMG-40T (1s - 100Hz, 2000) / CMG-DM24 (Mk3)"
G5 = "GURALP CMG-5T (100 Hz) / CMG-DM24 (Mk3)"
BALB = HDR + "".join(row("KO", "BALB", "", "EH" + c, a, d, G40, 620475319.1, "m/s", 100) for c, a, d in (("E", 90, 0), ("N", 0, 0), ("Z", 0, -90))) \
           + "".join(row("KO", "BALB", "", "HN" + c, a, d, G5, 320364.6, "m/s**2", 100) for c, a, d in (("E", 90, 0), ("N", 0, 0), ("Z", 0, -90)))


@pytest.mark.parametrize("text,band,expect", [
    (G40, "EH", 1), ("GURALP CMG-6T (30s - 100Hz, 2400) / CMG-CD24", "HH", 30), ("CMG-3T, 120 s, 2000 V/m/s-DM-24", "HH", 120),
    ("Nanometrics T120SPH", "HH", 120), ("TrilliumCompact.120.749", "SH", 120), ("GFZ:GE1993:Trillium-240/g=1200", "BH", 240),
    ("GFZ:GE1993:STS-2/N/g=1500", "SH", 120), ("Guralp CMG-3ESP/30 seismometer", "SH", 30), ("TRILLIUM-40", "BH", 40),
    ("L4-3D/g=170", "EH", 1), ("Trillium Compact PH 20", "HH", 20), ("LE-3Dlite MkII, 1 s, 400 V/m/s-RT130", "HH", 1),
    ("120s", "HH", 120), ("", "HH", 60), ("", "EH", 1), ("GEObit GEOtiny, 10 s, 195 V/M/S", "HH", 10),
    ("S13 seismometer", "HH", 1), ("Guralp 3ESP/120BS seismometer", "HH", 120), ("Guralp CMG40T/30BS seismometer", "HH", 30), ("REFTEK 151B 30 seismometer", "HH", 30)])
def test_corner_period_parsed_from_sensor_text(text, band, expect):
    assert stations.corner_period(text, band) == expect


def test_station_groups_velocity_and_acceleration():
    st = stations.parse(BALB, "koeri")["KO.BALB"]
    assert st["vel"]["codes"] == ["EHZ", "EHN", "EHE"] and st["vel"]["T0"] == 1
    assert st["acc"]["codes"] == ["HNZ", "HNN", "HNE"]
    assert st["vel"]["sens"][0] == pytest.approx(620475319.1)
    assert (st["lat"], st["lon"]) == (39.65, 27.86)


def test_known_metadata_faults_are_corrected_and_broken_sensors_left_out():
    def of(net, sta, src):
        return stations.parse(HDR + "".join(row(net, sta, "", "HH" + c, a, d, "T", 9e8, "M/S", 100) for c, a, d in (("Z", 0, -90), ("N", 0, 0), ("E", 90, 0))), src)
    assert of("TU", "ANDN", "orfeus")["TU.ANDN"]["vel"]["sens"] == pytest.approx([1.8e9] * 3)
    assert of("TU", "BORA", "orfeus")["TU.BORA"]["vel"]["sens"] == [9e8] * 3
    assert of("BS", "LOZB", "niep") == {}


def three(net, sta, band="HH", scale=1e9, unit="M/S", loc="", lat=39.65, lon=27.86):
    return "".join(row(net, sta, loc, band + c, a, d, "120 s", scale, unit, 100) for c, a, d in (("Z", 0, -90), ("N", 0, 0), ("E", 90, 0))).replace("39.65|27.86", f"{lat}|{lon}")


def test_faults_of_one_band_or_component_leave_the_rest_alone(monkeypatch):
    """Ölçülen kat tek banda, tek bileşene (ters bağlıysa eksi) ait olabilir; bozuk algılayıcının yanındaki sağlamı kalır."""
    monkeypatch.setattr(config, "GAIN", {"KO.A.HN": 0.5, "KO.B.HH": (1, 0.5, -2)})
    monkeypatch.setattr(config, "BROKEN", {"KO.C.HN"})
    monkeypatch.setattr(config, "TURN", {"KO.B": -62})
    st = stations.parse("".join(three("KO", x) + three("KO", x, "HN", 4e5, "M/S**2") for x in "ABC"), "koeri")
    assert st["KO.A"]["vel"]["sens"] == [1e9] * 3 and st["KO.A"]["acc"]["sens"] == [2e5] * 3
    assert st["KO.B"]["vel"]["sens"] == [1e9, 5e8, -2e9] and st["KO.B"]["vel"]["az"] == [0, 298, 28]
    assert "acc" not in st["KO.C"] and "vel" in st["KO.C"]


def test_velocity_channel_that_really_records_acceleration(monkeypatch):
    monkeypatch.setattr(config, "ACCEL", {"A0.X": 3.5e5})
    st = stations.parse(three("A0", "X"), "earthscope")["A0.X"]
    assert "vel" not in st and st["acc"]["codes"] == ["HHZ", "HHN", "HHE"] and st["acc"]["sens"] == [3.5e5] * 3 and st["acc"]["T0"] == 0


def xml(sta, period, freq, unit="LAPLACE (RADIANS/SECOND)"):
    w = 2 * math.pi / period if "RADIANS" in unit else 1 / period
    pole = "".join(f"<Pole number='{i}'><Real>{-0.707 * w}</Real><Imaginary>{s * 0.707 * w}</Imaginary></Pole>" for i, s in enumerate((1, -1)))
    zero = "".join(f"<Zero number='{i}'><Real>0</Real><Imaginary>0</Imaginary></Zero>" for i in range(2))
    return (f"<FDSNStationXML xmlns='http://www.fdsn.org/xml/station/1'><Network code='HT'><Station code='{sta}'><Channel code='HHZ' locationCode=''><Response><InstrumentSensitivity><Value>1</Value>"
            f"<Frequency>{freq}</Frequency></InstrumentSensitivity><Stage number='1'><PolesZeros><PzTransferFunctionType>{unit}</PzTransferFunctionType>{zero}{pole}</PolesZeros></Stage></Response></Channel></Station></Network></FDSNStationXML>")


@pytest.mark.parametrize("period,freq,unit,times", [
    (1, 0.05, "LAPLACE (RADIANS/SECOND)", 401), (1, 1, "LAPLACE (HERTZ)", 1.414), (120, 1, "LAPLACE (RADIANS/SECOND)", 1), (120, 0.02, "LAPLACE (RADIANS/SECOND)", 1.01)])
def test_corner_and_flat_sensitivity_come_from_the_instrument_response(period, freq, unit, times):
    """Kısa periyotlu sensörün duyarlılığı köşesinin altındaki bir frekansta yayımlanmışsa düz banttaki değeri bunun yüzlerce katıdır."""
    (key, (t0, k)), = stations.flat(xml("DMLN", period, freq, unit)).items()
    assert key == ("HT.DMLN", "", "HHZ") and t0 == pytest.approx(period, rel=0.02) and k == pytest.approx(times, rel=0.01)


def streams(text, end):
    return [(*x[:4], end) for x in (r.split("|") for r in text.splitlines())]


def composed(meta, lists):
    names = [*config.ARCHIVES, *config.METADATA]
    return stations.compose({n: meta.get(n, "") for n in names}, {s["name"]: lists.get(s["name"], []) for s in config.SERVERS})


def test_owner_of_a_station_is_trusted_before_the_copy_in_washington():
    copy, own = three("GE", "CSS", "SH", 2.5e9), three("GE", "CSS", "SH", 6.3e8)
    out = composed({"earthscope": copy, "geofon": own}, {"geofon": streams(own, time.time())})
    assert out["GE.CSS"]["vel"]["sens"][0] == 6.3e8 and out["GE.CSS"]["live"] == "geofon"


def test_archived_station_goes_live_but_keeps_its_archive():
    now, noa = time.time(), three("HT", "KAVA") + three("HT", "SRS") + three("HT", "OLD")
    out = composed({"noa": noa}, {"niggg": streams(three("HT", "KAVA"), now) + streams(three("HT", "OLD"), now - 2 * 86400), "geofon": streams(three("HT", "SRS"), now)})
    assert {k: (v.get("live"), v["src"]) for k, v in out.items()} == {"HT.KAVA": ("niggg", "noa"), "HT.SRS": ("geofon", "noa"), "HT.OLD": (None, "noa")}


def test_open_servers_give_only_the_checked_stations():
    now, everything = time.time(), three("SJ", "ZAGS") + three("TU", "ELBA") + three("AM", "RGF1A", "EH", loc="00") + three("AM", "R7C7B", "EH", loc="00")
    out = composed({"snac": everything, "niep": three("SJ", "ZAGS")}, {"niggg": streams(everything, now), "snac": streams(everything, now)})
    assert set(out) == {"TU.ELBA", "AM.RGF1A"} and out["AM.RGF1A"]["live"] == "snac"


def test_afad_stations_without_published_metadata_are_described_by_hand():
    out = composed({}, {"niggg": streams(three("TU", "ELBA") + three("TU", "KAND"), time.time())})
    assert (out["TU.ELBA"]["lat"], out["TU.ELBA"]["live"], out["TU.ELBA"]["vel"]["T0"]) == (41.1469, "niggg", 120) and out["TU.ELBA"]["vel"]["sens"][0] == pytest.approx(1.874e9, rel=1e-3)
    assert "timing" not in out["TU.ELBA"] and out["TU.KAND"]["timing"]                     # düşeyi sıkışık


def test_both_engines_listen_to_the_same_servers():
    js = (config.ASSETS.parent / "web/motor/seedlink.js").read_text(encoding="utf-8")
    assert re.findall(r'name: "(\w+)", host: "([^"]+)", port: 18000, proto: (\d)(, single: true)?', js) == [(s["name"], s["host"], str(s["proto"]), ", single: true" if s.get("single") else "") for s in config.SERVERS]
    assert {s["name"] for s in config.SERVERS if s.get("single")} == {"niggg", "snac"}


def test_station_file_ships_the_corrections():
    """Sürümle gelen dosya, ayarlardaki düzeltmelerle kurulmuş olmalı."""
    inv = stations.load()
    assert {k for k, v in inv.items() if v.get("timing")} == {k for k in config.TIMING_ONLY if k in inv} and len(config.TIMING_ONLY & set(inv)) > 8
    assert not {k for k in config.BROKEN if k in inv} and not config.ACCEL.keys() & {k for k, v in inv.items() if "vel" in v}
    assert {v["live"] for v in inv.values() if "live" in v} == {s["name"] for s in config.SERVERS}
    assert inv["HT.DMLN"]["vel"]["sens"][0] > 1e9 and inv["HA.ATHR"]["vel"]["T0"] != 60 and inv["KO.KARA"]["vel"]["az"][1] == 180


def test_expired_epoch_and_zero_scale_are_ignored():
    txt = HDR + row("KO", "OLD", "", "HHZ", 0, -90, G40, 1e9, "m/s", 100, end="2020-01-01T00:00:00") \
              + row("CQ", "BAD", "", "HNZ", 0, -90, "", "", "", 100)
    assert stations.parse(txt, "koeri") == {}


def test_prefers_broadband_highest_rate_and_borehole_12_components():
    txt = HDR + "".join(row("GE", "X", "", "BH" + c, a, d, "STS-2", 6e8, "M/S", 20) for c, a, d in (("Z", 0, -90), ("N", 0, 0), ("E", 90, 0))) \
              + "".join(row("GE", "X", "", "HH" + c, a, d, "STS-2", 6e8, "M/S", 100) for c, a, d in (("Z", 0, -90), ("1", 20, 0), ("2", 110, 0)))
    v = stations.parse(txt, "geofon")["GE.X"]["vel"]
    assert v["codes"] == ["HHZ", "HH1", "HH2"] and v["az"][1:] == [20.0, 110.0]


def test_live_streams_restrict_band_to_what_server_really_sends():
    st = stations.parse(HDR + "".join(row("GE", "ARPR", "", b + c, a, d, "STS-2", 6e8, "M/S", s) for b, s in (("HH", 100), ("SH", 50), ("BH", 20))
                                      for c, a, d in (("Z", 0, -90), ("N", 0, 0), ("E", 90, 0))), "geofon", allow={"GE.ARPR": {"SH", "BH"}})
    assert st["GE.ARPR"]["vel"]["codes"][0] == "SHZ"
