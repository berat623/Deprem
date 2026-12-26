import pytest
from deprem import places


def test_epicentre_is_named_by_district_and_province():
    p = places.describe(38.35, 27.15)
    assert p["name"].endswith("(İzmir)") and p["country"] == "Türkiye"
    assert places.describe(38.5, 43.38)["name"] == "İpekyolu (Van)" or places.describe(38.5, 43.38)["name"].endswith("(Van)")


def test_distance_and_direction_are_relative_to_nearest_settlement():
    a = places.describe(41.0, 28.0)                                    # Marmara Denizi, Tekirdağ–Silivri açığı
    assert a["km"] > 1 and a["dir"] in places.DIRS and a["near"]


def test_neighbouring_country_is_named():
    assert places.describe(35.34, 25.14)["country"] == "Yunanistan"
    assert places.describe(41.72, 44.79)["country"] == "Gürcistan"


def test_towns_around_carry_distance_and_population():
    t = places.around(39.93, 32.86, 60)
    assert t[0]["d"] <= t[-1]["d"] <= 60
    big = max(t, key=lambda x: x["pop"])
    assert big["name"] == "Ankara" and big["pop"] > 3e6


def test_single_mislabelled_village_does_not_decide_the_province():
    """GeoNames'te Karşıkaya köyü yanlışlıkla Batman'da görünür; çevresindeki yerleşimler Pütürge'dedir."""
    p = places.describe(38.2825, 38.797)
    assert p["name"] == "Pütürge (Malatya)" and p["near"] == "Karşıkaya"
    assert places.describe(38.971, 43.708)["name"] == "Muradiye (Van)"


def test_foreign_cities_carry_their_turkish_names():
    for lat, lon, name in ((37.98, 23.73, "Atina"), (40.64, 22.94, "Selanik"), (39.1, 26.55, "Midilli"), (41.69, 44.83, "Tiflis"), (40.18, 44.51, "Erivan"), (39.21, 45.41, "Nahçıvan"), (38.55, 44.95, "Hoy"),
                           (37.55, 45.07, "Urmiye"), (36.2, 37.16, "Halep"), (36.51, 40.75, "Haseke"), (36.34, 43.13, "Musul"), (35.17, 33.36, "Lefkoşa"), (42.7, 23.32, "Sofya")):
        assert name in {t["name"] for t in places.around(lat, lon, 12)}, name
    assert places.describe(38.552, 44.952)["name"] == "Hoy (İran)"


def test_transliteration_marks_are_dropped_except_in_latin_alphabets():
    assert places.turkish("Ţayyibat al Imām", "SY") == "Tayyibat al Imam" and places.turkish("Néa Mákri", "GR") == "Nea Makri"
    assert places.turkish("Băileşti", "RO") == "Băileşti" and places.turkish("Göyçay", "AZ") == "Göyçay"
    name, area, areas, *_ = places._load()
    assert not [n for n in name if any("\u0370" <= c <= "\u052f" for c in n) or "," in n]          # Yunan ve Kiril harfli kayıtlar
    assert not [n for n, a in zip(name, area) if areas[a][2] in ("İran", "Irak", "Suriye", "Yunanistan", "Gürcistan") and set(n) & set("‘’'ĀāĪīŪūḨḩŢţáéíóúý")]


def test_districts_of_a_foreign_city_are_not_listed_as_towns():
    assert not {t["name"] for t in places.around(40.18, 44.51, 15)} & {"Kentron", "Shengavit", "Avan"}
    assert {a[2] for a in places._load()[2]} <= {*places.COUNTRY.values()}


def test_turkish_districts_and_villages_are_spelled_correctly():
    """GeoNames'te il merkezlerinin çoğu Usak, Elazig, Kutahya diye yazılıdır."""
    name, area, areas, _, _, town, _ = places._load()
    assert places.describe(38.67, 29.41)["name"] == "Uşak (Uşak)" and places.describe(39.42, 29.98)["name"] == "Kütahya (Kütahya)"
    tr = [a for a in areas if a[2] == "Türkiye"]
    fold = lambda s: s.replace("ı", "i").replace("İ", "I").translate(str.maketrans("çğöşüâîûÇĞÖŞÜ", "cgosuaiuCGOSU")).lower()
    assert not [a for a in tr if a[0] != a[1] and fold(a[0]) == fold(a[1])]
    assert not {"Beypazari", "Selcuklu", "Ulukisla", "Yesilhisar", "Yahyali", "Incesu", "Cihanbeyli District", "Lâpseki", "Şebin Karahisar"} & {a[0] for a in tr}
    centre = {(areas[a][1], n) for n, a, t in zip(name, area, town) if t and areas[a][2] == "Türkiye"}
    assert not [(a, n) for a in tr for p, n in centre if p == a[1] and n != a[0] and fold(n) == fold(a[0])]
    assert places.tidy("Işıldar,Tuk") == "Işıldar" and places.tidy("Akçakale / Πλατάνα") == "Akçakale" and places.tidy("Yeṣilyurt") == "Yeşilyurt" and places.tidy("Korukōy") == "Koruköy"
