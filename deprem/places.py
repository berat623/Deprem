"""Yer adları: en yakın yerleşim ve çevredeki ilçe/şehir merkezleri (GeoNames, CC BY 4.0).
Tabloyu yenilemek için: python -m deprem.places TR.zip cities500.zip admin1CodesASCII.txt"""
import collections
import functools
import gzip
import json

import numpy as np

from . import config, geo

FILE = config.ASSETS / "places.json.gz"
DIRS = ("kuzeyi", "kuzeydoğusu", "doğusu", "güneydoğusu", "güneyi", "güneybatısı", "batısı", "kuzeybatısı")
COUNTRY = dict(TR="Türkiye", GR="Yunanistan", BG="Bulgaristan", GE="Gürcistan", AM="Ermenistan", AZ="Azerbaycan", IR="İran", IQ="Irak", SY="Suriye", CY="Kıbrıs",
               RO="Romanya", RU="Rusya", UA="Ukrayna", LB="Lübnan", IL="İsrail", PS="Filistin", JO="Ürdün", EG="Mısır", LY="Libya", MK="Kuzey Makedonya", RS="Sırbistan",
               AL="Arnavutluk", XK="Kosova", MD="Moldova", ME="Karadağ", SA="Suudi Arabistan", TM="Türkmenistan", KZ="Kazakistan", IT="İtalya", HU="Macaristan")


@functools.cache
def _load():
    with gzip.open(FILE, "rt", encoding="utf-8") as f:
        d = json.load(f)
    return d["name"], d["area"], d["areas"], *(np.array(d[k]) for k in ("lat", "lon", "town", "pop"))


def _near(lat, lon, km):
    """Uzaklığa göre sıralı (km, sıra no); önce düzlem yaklaşımıyla eler."""
    _, _, _, la, lo, *_ = _load()
    x, y = (lo - lon) * 111.32 * np.cos(np.radians(lat)), (la - lat) * 111.2
    d = np.hypot(x, y)
    i = np.flatnonzero(d < km)
    return [(float(d[j]), int(j)) for j in i[np.argsort(d[i])]]


def describe(lat, lon):
    """{"name": "Sivrice (Elazığ)", "near": "Gözeli", "km": 2.1, "dir": "kuzeyi", "country": "Türkiye"}"""
    name, area, areas, la, lo, *_ = _load()
    near = _near(lat, lon, 30) or _near(lat, lon, 600)
    if not near:
        return dict(name=f"{lat:.2f} K, {lon:.2f} D", near="", km=None, dir="", country="")
    d, i = near[0]
    votes = collections.Counter(area[j] for _, j in near[:9] if areas[area[j]][0])         # tek yerleşimin yanlış il kaydı yanıltmasın
    district, region, country = areas[votes.most_common(1)[0][0] if votes and areas[area[i]][2] == "Türkiye" else area[i]]
    az = geo.dist_az(la[i], lo[i], lat, lon)[1]
    return dict(name=f"{district or name[i]} ({region or country})", near=name[i], km=round(d, 1), dir=DIRS[round(az / 45) % 8], country=country)


def around(lat, lon, km):
    """Çevredeki ilçe ve şehir merkezleri, yakından uzağa."""
    name, _, _, la, lo, town, pop = _load()
    return [dict(name=name[i], lat=float(la[i]), lon=float(lo[i]), d=round(d, 1), pop=int(pop[i])) for d, i in _near(lat, lon, km) if town[i]]


def build(tr_zip, cities_zip, admin1):
    import io
    import zipfile

    def rows(path, member):
        with zipfile.ZipFile(path) as z, z.open(member) as f:
            yield from (line.rstrip("\n").split("\t") for line in io.TextIOWrapper(f, encoding="utf-8"))
    with open(admin1, encoding="utf-8") as f:
        province = {r[0][3:]: r[1].replace(" Province", "").replace("Istanbul", "İstanbul").replace("Canakkale", "Çanakkale") for r in (x.split("\t") for x in f) if r[0].startswith("TR.")}
    tr = list(rows(tr_zip, "TR.txt"))
    district = {(r[10], r[11]): r[1].replace(" İlçesi", "").split(" / ")[0] for r in tr if r[7] == "ADM2"}
    out, areas = [], {}
    la0, la1, lo0, lo1 = config.GRID
    for r in tr:
        if r[6] == "P" and r[7] not in ("PPLQ", "PPLH", "PPLW", "PPLCH"):
            d, p = district.get((r[10], r[11]), ""), province.get(r[10], "")
            d = "Merkez" if d in (f"{p} Merkez", f"{p} Merkez Ilcesi") else d
            out.append((r[1].replace("Istanbul", "İstanbul"), (d, p, "Türkiye"), r, r[7] in ("PPLC", "PPLA", "PPLA2")))
    for r in rows(cities_zip, "cities500.txt"):
        if r[8] != "TR" and la0 <= float(r[4]) <= la1 and lo0 <= float(r[5]) <= lo1:
            out.append((r[1], ("", "", COUNTRY.get(r[8], r[8])), r, int(r[14] or 0) >= 20000))
    data = dict(name=[o[0] for o in out], area=[areas.setdefault(o[1], len(areas)) for o in out], areas=[], lat=[round(float(o[2][4]), 3) for o in out],
                lon=[round(float(o[2][5]), 3) for o in out], town=[int(o[3]) for o in out], pop=[int(o[2][14] or 0) for o in out])
    data["areas"] = list(areas)
    with gzip.open(FILE, "wt", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    return len(out)


if __name__ == "__main__":
    import sys
    print(build(*sys.argv[1:4]), "yer")
