"""Sitenin yazı tiplerini ve logosunu küçültür: python deprem/hafif.py (fontTools ve brotli gerekir).
Asılları (poppins-*.woff2, logo.svg) uygulama ve analiz raporu kullanır; site yalnız burada üretilen -hafif dosyalarını indirir."""
import gzip
import json
import os
import re
import tempfile
from pathlib import Path

from fontTools.merge import Merger
from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont

ROOT = Path(__file__).parent
WEB = ROOT / "web"


def font(weight):
    """Ağırlık başına tek dosya: temel Latin, arayüzün simgeleri ve yer adlarında geçen harfler."""
    places = json.dumps(json.load(gzip.open(ROOT / "data/places.json.gz")), ensure_ascii=False)
    need = {*map(chr, range(32, 127)), *"\xa0©°²·×–’…−ÇĞİIÖŞÜçğıiöşü", *places}
    with tempfile.TemporaryDirectory() as tmp:
        parts = []
        for name in (f"poppins-{weight}", f"poppins-{weight}-ext"):
            f = TTFont(WEB / f"{name}.woff2")
            f.flavor = None
            parts.append(os.path.join(tmp, f"{name}.ttf"))
            f.save(parts[-1])
        both = Merger().merge(parts)
    o = Options(name_IDs=[], notdef_outline=False, glyph_names=False, hinting=False, layout_features=["kern"], drop_tables=["GSUB", "GPOS", "GDEF", "DSIG"])
    s = Subsetter(o)
    s.populate(unicodes=map(ord, need))
    s.subset(both)
    lost = sorted(c for c in {*"aZ09ğĞıİşŞöÖüÜçÇâ±°·–−", *places} if ord(c) not in both.getBestCmap() and c.isalpha())
    print(weight, "kapsanmayan harfler (sistem yazı tipiyle görünür):", lost)
    both.flavor = "woff2"
    both.save(WEB / f"poppins-{weight}-hafif.woff2")


def thin(points, eps):
    """Ramer-Douglas-Peucker: eğriden eps'ten az sapan ara noktaları atar."""
    keep, stack = {0, len(points) - 1}, [(0, len(points) - 1)]
    while stack:
        a, b = stack.pop()
        (x0, y0), (x1, y1) = points[a], points[b]
        dx, dy, far, at = x1 - x0, y1 - y0, eps, None
        n = (dx * dx + dy * dy) ** .5
        for i in range(a + 1, b):
            x, y = points[i]
            d = abs(dx * (y - y0) - dy * (x - x0)) / n if n else ((x - x0) ** 2 + (y - y0) ** 2) ** .5
            if d > far:
                far, at = d, i
        if at:
            keep.add(at)
            stack += [(a, at), (at, b)]
    return [points[i] for i in sorted(keep)]


def logo(eps, grid):
    """Logo 1000 birimlik; en çok 188 pikselde gösterilir. Noktalar grid birimlik ızgaraya oturur."""
    text = (WEB / "logo.svg").read_text()
    d, out, pen = re.search(r' d="([^"]+)"', text)[1], [], (0, 0)
    for sub in re.findall(r"[Mm][^Mm]+", d):
        points, at = [], (0, 0)
        for cmd, args in re.findall(r"([A-Za-z])([^A-Za-z]*)", sub):
            v = [float(x) for x in re.findall(r"-?\d*\.?\d+", args)]
            if cmd in "Zz":
                continue
            step = 1 if cmd in "HhVv" else 2
            for k in range(0, len(v), step):
                if cmd in "Hh":
                    at = (v[k] + (at[0] if cmd == "h" else 0), at[1])
                elif cmd in "Vv":
                    at = (at[0], v[k] + (at[1] if cmd == "v" else 0))
                elif cmd in "MmLl":
                    at = (v[k] + at[0], v[k + 1] + at[1]) if cmd.islower() and points else (v[k], v[k + 1])
                else:
                    raise ValueError(f"beklenmeyen komut: {cmd}")
                points.append(at)
        half = max(range(len(points)), key=lambda i: (points[i][0] - points[0][0]) ** 2 + (points[i][1] - points[0][1]) ** 2)
        points = thin(points[: half + 1], eps) + thin([*points[half:], points[0]], eps)[1:-1]
        points = [(round(x / grid), round(y / grid)) for x, y in points]
        points = [p for i, p in enumerate(points) if p != points[i - 1]]
        if len(points) < 3:
            continue
        x, y = points[0]
        s = f"m{x - pen[0]}" + ("" if y < pen[1] else " ") + f"{y - pen[1]}" if out else f"M{x} {y}"
        pen, cmd = (x, y), "m"
        for a, b in points[1:]:
            last = "h" if b == y else "v" if a == x else "l"
            s += (last if last != cmd else "" if (a if last != "v" else b) < (x if last != "v" else y) else " ") + {"h": f"{a - x}", "v": f"{b - y}", "l": f"{a - x}" + ("" if b < y else " ") + f"{b - y}"}[last]
            cmd = last
            x, y = a, b
        out.append(s + "z")
    (WEB / "logo-hafif.svg").write_text(text.replace(d, "".join(out)).replace("0 0 1000 1000", f"0 0 {1000 / grid:g} {1000 / grid:g}"), newline="\n")


if __name__ == "__main__":
    for w in (400, 600):
        font(w)
    logo(1, 2)
