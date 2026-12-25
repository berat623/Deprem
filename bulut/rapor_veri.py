"""Analiz raporunun (src/rapor.js) verisi: yazı tipi, logo, harita çizgileri, kabartma ve geçmiş depremler → deprem/data/rapor.bin
Dosyanın düzeni: JSON'un sıkışık boyu (4 bayt), sıkışık JSON, kabartmanın JPEG'leri; JSON'da tiles her resmin [yeri, boyu].
Yenilemek için: python bulut/rapor_veri.py KLASÖR. Klasördekiler:
  LiberationSerif-{Regular,Bold,Italic}.ttf   Liberation 2 (SIL OFL 1.1), ölçüleri Times New Roman ile aynıdır
  land, islands, lakes, lakes_eu, border, adm1.geojson   Natural Earth 1:10m (kamu malı)
  fay.geojson   GEM Global Active Faults (CC BY-SA 4.0): Styron ve Pagani, 2020
  usgs.csv      USGS ANSS ComCat, 1900'den bu yana M 5.0 ve üzeri; noaa.json   NCEI/WDS önemli depremler, 1900 öncesi
  yukseklik/eDDnEE.tif   NOAA NCEI yükseklik mozaiği, 15 yay saniyesi
  networks.json   kaynakçada anılan istasyon ağları, FDSN kayıtlarından: {kod: [ad, doi]}"""
import base64
import csv
import gzip
import io
import json
import pathlib
import re
import struct
import sys
import zlib

import numpy as np
from fontTools import subset
from fontTools.ttLib import TTFont
from PIL import Image

ROOT = pathlib.Path(__file__).parent.parent
W, S, E, N = BOX = 16, 29.5, 54, 48.5                                          # çizgilerin alanı; kabartma 18–52 D, 31–47 K
PAPER = np.array([239, 223, 199])
KIND = {"Normal": 0, "Reverse": 1, "Dextral": 2, "Sinistral": 3, "Dextral-Normal": 4, "Dextral-Reverse": 5, "Sinistral-Normal": 6, "Sinistral-Reverse": 7, "Subduction_Thrust": 8, "Sinistral_Transform": 3}
b64 = lambda b: base64.b64encode(b).decode()


def font(path, chars):
    """Yalnız gereken harfler. chars[i] harfinin sıra numarası ids[i], genişliği (1/1000) widths[ids[i]]"""
    opt = subset.Options(hinting=False, layout_features=[], name_IDs=[], glyph_names=False, notdef_outline=True, drop_tables=["GPOS", "GSUB", "GDEF", "kern", "FFTM", "gasp", "DSIG"])
    f = TTFont(path)
    s = subset.Subsetter(opt)
    s.populate(unicodes=[ord(c) for c in chars])
    s.subset(f)
    out = io.BytesIO()
    f.save(out)
    f = TTFont(io.BytesIO(out.getvalue()))
    cmap, order = f.getBestCmap(), {g: i for i, g in enumerate(f.getGlyphOrder())}
    have = "".join(c for c in chars if ord(c) in cmap)
    if len(have) < len(chars):
        print("yazı tipinde yok:", set(chars) - set(have))
    raw = out.getvalue()
    return dict(data=b64(zlib.compress(raw, 9)), size=len(raw), chars=have, ids=[order[cmap[ord(c)]] for c in have], widths=[round(f["hmtx"][g][0] * 1000 / f["head"].unitsPerEm) for g in f.getGlyphOrder()],
                box=[round(v * 1000 / f["head"].unitsPerEm) for v in (f["head"].xMin, f["head"].yMin, f["head"].xMax, f["head"].yMax)])


def logo():
    """Sitedeki logonun çizgisi, PDF komutu olarak (0–2000 birimlik kare, y aşağı)"""
    d = re.search(r' d="([^"]+)"', (ROOT / "deprem/web/logo.svg").read_text())[1]
    out = []
    for part in d.split("z")[:-1]:
        head, rest = part[1:].split("l")
        v = [int(x) for x in re.findall(r"-?\d+", rest)]
        x, y = map(int, head.split())
        out.append(f"{x} {y} m")
        for i in range(0, len(v), 2):
            x, y = x + v[i], y + v[i + 1]
            out.append(f"{x} {y} l")
        out.append("h")
    return b64(zlib.compress(("\n".join(out) + "\nf*").encode(), 9))


def lines(name, keep=lambda p: True):
    for f in json.loads((SRC / f"{name}.geojson").read_text(encoding="utf-8"))["features"]:
        g = f.get("geometry")
        if g and keep(f["properties"]):
            c = g["coordinates"]
            yield from ((f["properties"], np.array(l, float)[:, :2]) for l in {"LineString": [c], "MultiLineString": c, "Polygon": c}.get(g["type"]) or [r for p in c for r in p])


def clip(ring):
    """Çokgeni alana kırpar (Sutherland–Hodgman)"""
    for axis, limit, sign in ((0, W, 1), (0, E, -1), (1, S, 1), (1, N, -1)):
        if not len(ring):
            return ring
        out, d = [], sign * (ring[:, axis] - limit)
        for i in range(len(ring)):
            a, b, p, q = d[i - 1], d[i], ring[i - 1], ring[i]
            if (a >= 0) != (b >= 0):
                out.append(p + (q - p) * a / (a - b))
            if b >= 0:
                out.append(q)
        ring = np.array(out)
    return ring


def thin(p, tol):
    """Douglas–Peucker"""
    keep, stack = np.zeros(len(p), bool), [(0, len(p) - 1)]
    keep[[0, -1]] = True
    while stack:
        i, j = stack.pop()
        if j - i > 1:
            d, q = p[j] - p[i], p[i + 1:j] - p[i]
            n = np.hypot(*d)
            far = np.hypot(q[:, 0], q[:, 1]) if n < 1e-9 else np.abs(d[0] * q[:, 1] - d[1] * q[:, 0]) / n
            k = i + 1 + int(np.argmax(far))
            if far[k - i - 1] > tol:
                keep[k] = True
                stack += [(i, k), (k, j)]
    return p[keep]


def pack(p, tol=.002):
    """1/1000 derece, ilk noktadan sonra farklar: [boylam, enlem, …]"""
    q = np.round(thin(p, tol) * 1000).astype(int)
    return np.vstack([q[:1], np.diff(q, axis=0)]).ravel().tolist()


def rings(*names):
    out = []
    for name in names:
        for _, r in lines(name):
            if r[:, 0].max() > W and r[:, 0].min() < E and r[:, 1].max() > S and r[:, 1].min() < N:
                r = clip(r)
                if len(r) > 3:
                    out.append(pack(np.vstack([r, r[:1]])))
    return [r for r in out if len(r) >= 8]


def inside(name, keep=lambda p: True, tol=.002):
    return [(p, pack(l, tol)) for p, l in lines(name, keep) if ((l[:, 0] > W) & (l[:, 0] < E) & (l[:, 1] > S) & (l[:, 1] < N)).any()]


def first(text):
    m = re.search(r"-?[\d.]+", str(text or ""))
    return float(m[0]) if m else None


def relief(step=2, cell=240, edge=2):
    """Güneş kuzeybatıdan: düz yer sayfa renginde, gölge koyu, aydınlık açık. tiles: {"boylam,enlem" (sol üst köşe): JPEG}"""
    z = np.zeros((16 * cell, 34 * cell))
    for f in (SRC / "yukseklik").glob("e*n*.tif"):
        x, y = map(int, re.fullmatch(r"e(\d+)n(\d+)", f.stem).groups())
        a = np.asarray(Image.open(f), float)
        z[(47 - y) * cell - a.shape[0]:(47 - y) * cell, (x - 18) * cell:(x - 18) * cell + a.shape[1]] = a
    lat = np.radians(47 - (np.arange(z.shape[0]) + .5) / cell)[:, None]
    z = np.maximum(z, 0) * 1.7
    dy, dx = np.gradient(z)
    gx, gy = dx / (111320 / cell * np.cos(lat)), dy / (111320 / cell)           # doğuya ve güneye yükselme
    light = (1 + gx * .7071 + gy * .7071) / np.sqrt(1 + gx ** 2 + gy ** 2)      # güneş 45° yüksekte, düz yer 1
    v = np.clip(light, .5, 1.3)[..., None]
    img = np.where(v < 1, PAPER * (1 - .78 * (1 - v)), PAPER + (np.array([255, 250, 240]) - PAPER) * (v - 1) / .3 * .8)
    img = np.pad(img, ((edge, edge), (edge, edge), (0, 0)), mode="edge").clip(0, 255).astype(np.uint8)
    out, n = {}, step * cell + 2 * edge
    for i in range(0, 16 // step):
        for j in range(0, 34 // step):
            t = img[i * step * cell:i * step * cell + n, j * step * cell:j * step * cell + n]
            if z[i * step * cell:(i + 1) * step * cell, j * step * cell:(j + 1) * step * cell].max() > 0:
                b = io.BytesIO()
                Image.fromarray(t).save(b, "JPEG", quality=QUALITY, optimize=True)
                out[f"{18 + j * step},{47 - i * step}"] = b.getvalue()
    return dict(step=step, size=n, edge=edge, tiles=out)


def quakes():
    """[yılaygün saatdakika, enlem, boylam, derinlik, büyüklük]"""
    rows = sorted(csv.DictReader((SRC / "usgs.csv").open(encoding="utf-8")), key=lambda r: r["time"])
    return [[int(re.sub(r"\D", "", r["time"][:16])), round(float(r["latitude"]), 3), round(float(r["longitude"]), 3), round(float(r["depth"] or 0)), round(float(r["mag"]), 1)] for r in rows if r["type"] == "earthquake"]


def history():
    """[yıl, ay, gün, enlem, boylam, büyüklük, şiddet]"""
    rows = json.loads((SRC / "noaa.json").read_text(encoding="utf-8"))
    mag = lambda r: r.get("eqMagnitude") or next((r[k] for k in ("eqMagMw", "eqMagMs", "eqMagUnk", "eqMagMfa") if r.get(k)), 0)
    return sorted([r["year"], r.get("month") or 0, r.get("day") or 0, r["latitude"], r["longitude"], mag(r), r.get("intensity") or 0] for r in rows if r.get("latitude") is not None and r["year"] < 1900)


if __name__ == "__main__":
    SRC, QUALITY = pathlib.Path(sys.argv[1]), int(sys.argv[2]) if len(sys.argv) > 2 else 50
    places = json.loads(gzip.decompress((ROOT / "deprem/data/places.json.gz").read_bytes()))
    chars = "".join(sorted({*map(chr, range(32, 127)), *"ÇĞİÖŞÜçğıöşüÂâÎîÛû°±×·–—−‘’“”…•≥≤²³₀√≈§©ΔσμλM", *(c for t in places["name"] for c in t), *(c for a in places["areas"] for t in a for c in t or "")} - set("̧̱̄")))
    data = dict(fonts={k: font(SRC / f"LiberationSerif-{f}.ttf", chars) for k, f in dict(r="Regular", b="Bold", i="Italic").items()}, logo=logo(),
                land=rings("land", "islands"), lakes=rings("lakes", "lakes_eu"), border=[l for _, l in inside("border")], province=[l for _, l in inside("adm1", lambda p: p.get("ADM0_NAME") == "Turkey")],
                faults=[[KIND[p["slip_type"]], first(p.get("net_slip_rate")), first(p.get("average_dip")), l] for p, l in inside("fay", tol=.004)],
                quakes=quakes(), history=history(), networks=json.loads((SRC / "networks.json").read_text(encoding="utf-8")), relief=relief())
    tiles, at = data["relief"]["tiles"], 0
    images = b"".join(tiles.values())
    for k, v in tiles.items():
        tiles[k] = [at, len(v)]
        at += len(v)
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode()
    packed = gzip.compress(text, 9, mtime=0)
    (ROOT / "deprem/data/rapor.bin").write_bytes(struct.pack("<I", len(packed)) + packed + images)
    print("JSON", len(text), "sıkışık", len(packed), "resimler", len(images))
