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
