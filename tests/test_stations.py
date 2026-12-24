import pytest
from deprem import stations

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
