"""İstasyon envanteri: konum, bileşenler, duyarlılık. `python -m deprem.stations` ile yenilenir."""
import asyncio
import gzip
import json
import logging
import re
import time

from . import config, seedlink

log = logging.getLogger(__name__)
FILE = config.ASSETS / "stations.json.gz"
CORNER_DEFAULT = {"HH": 60, "BH": 60, "EH": 1, "SH": 1}
VEL, ACC = ("HH", "BH", "SH", "EH"), ("HN", "EN", "BN", "HL")          # tercih sırası


def corner_period(text, band):
    """Sensör açıklamasından köşe periyodu (s)."""
    t = text.replace(",", " ")
    if re.search(r"L-?4|G?S-?13\b|LE-3D|SP UL", t):
        return 1
    for pat in (r"(\d+(?:\.\d+)?)\s*s\b", r"\bT(\d+)SPH", r"(?:rillium|RILLIUM)\D{0,12}?[- .](\d+)", r"/(\d+)(?:BS)?\s*seismometer", r"151B (\d+)", r"/(\d+)$", r"PH (\d+)"):
        if m := re.search(pat, t):
            if 0.5 <= float(m[1]) <= 400:
                return float(m[1])
    return 120 if "STS-2" in t else CORNER_DEFAULT.get(band, 60)


def parse(text, src, allow=None, now=None):
    """FDSN kanal metni → {"AĞ.İST": {...}}. allow: canlı sunucunun gerçekten yolladığı bantlar."""
    now = now or time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime())
    raw = {}
    for line in text.splitlines():
        f = line.split("|")
        if line.startswith("#") or len(f) < 17 or (f[16].strip() and f[16] < now) or f[15] > now:
            continue
        net, sta, loc, cha = (x.strip() for x in f[:4])
        key, band = f"{net}.{sta}", cha[:2]
        try:
            sens, sps = float(f[11]) * config.GAIN.get(key, 1), float(f[14])
        except ValueError:
            continue
        if sens <= 0 or sps < 20 or cha[2] not in "ZNE12" or key in config.BROKEN or (allow is not None and band not in allow.get(key, ())):
            continue
        s = raw.setdefault(key, {"lat": float(f[4]), "lon": float(f[5]), "elev": float(f[6] or 0), "src": src, "g": {}})
        s["g"].setdefault((band, loc), {})[cha[2]] = dict(sens=sens, sps=sps, az=float(f[8] or 0), acc="**2" in f[13], T0=corner_period(f[10], band))
    out = {}
    for key, s in raw.items():
        groups = s.pop("g")
        for kind, bands in (("vel", VEL), ("acc", ACC)):
            best = None
            for (band, loc), c in groups.items():
                h = "NE" if "N" in c and "E" in c else "12" if "1" in c and "2" in c else ""
                if band not in bands or "Z" not in c or c["Z"]["acc"] != (kind == "acc"):
                    continue
                rank = (len(h), c["Z"]["T0"] >= 10 or kind == "acc", c["Z"]["sps"] >= 50, -bands.index(band), loc in ("", "00"))
                if best is None or rank > best[0]:
                    cs = ["Z", *h]
                    best = rank, dict(band=band, loc=loc, codes=[band + x for x in cs], sens=[c[x]["sens"] for x in cs],
                                      az=[c[x]["az"] for x in cs], sps=c["Z"]["sps"], T0=0 if kind == "acc" else c["Z"]["T0"])
            if best:
                s[kind] = best[1]
        if "vel" in s or "acc" in s:
            out[key] = s
    return out


def delays():
    """Yerel yapı yüzünden sürekli erken ya da geç gelen varışlar: {(istasyon, 0 = P | 1 = S): saniye}.
    Motorun kendi çözümlerinin artıklarından öğrenildi (20–22 Aralık 2026, 95 deprem, istasyon başına en az 3 okuma, 150 km'den yakın).
    shortcut: elle üretilmiş dosya, veri tabanında birkaç yüz deprem birikince yeniden hesaplanmalı"""
    return {(k, ph): dt for k, v in json.loads((config.ASSETS / "delays.json").read_text()).items() for ph, dt in enumerate(v)}


def load():
    with gzip.open(FILE, "rt", encoding="utf-8") as f:
        return json.load(f)


async def build():
    """Canlı akış listeleri + FDSN üst verisinden envanteri kurar."""
    import aiohttp
    la0, la1, lo0, lo1 = config.GRID
    q = (f"level=channel&format=text&minlatitude={la0}&maxlatitude={la1}&minlongitude={lo0}&maxlongitude={lo1}"
         f"&endafter={time.strftime('%Y-%m-%dT00:00:00', time.gmtime())}&channel=HH?,BH?,EH?,SH?,HN?,EN?,BN?,HL?")
    urls = {k: a["url"] for k, a in config.ARCHIVES.items()} | config.METADATA
    opened = {k: "&includerestricted=false" for k in config.ARCHIVES}                # kapalı istasyonlar veri yerine 403 döndürür

    async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=120)) as http:
        async def text(name, url):
            for _ in range(3):
                try:
                    async with http.get(f"{url}/station/1/query?{q}{opened.get(name, '')}") as r:
                        if r.status == 200:
                            return name, await r.text()
                except (aiohttp.ClientError, asyncio.TimeoutError) as e:
                    log.warning("%s üst verisi alınamadı: %r", name, e)
                await asyncio.sleep(3)
            return name, ""
        meta = dict(await asyncio.gather(*(text(n, u) for n, u in urls.items())))
        lists = await asyncio.gather(*(seedlink.info(s) for s in config.SERVERS), return_exceptions=True)

    out = {}
    for name, a in config.ARCHIVES.items():
        out |= {k: v for k, v in parse(meta[name], name).items() if k.split(".")[0] in a["networks"]}
    for srv, rows in zip(config.SERVERS, lists):
        if isinstance(rows, Exception):
            raise rows
        live = {}
        for net, sta, loc, cha, end in rows:
            if end > time.time() - 86400:
                live.setdefault(f"{net}.{sta}", set()).add(cha[:2])
        for name in (*config.ARCHIVES, *config.METADATA):              # ilk bulunan üst veri kazanır
            for k, v in parse(meta[name], name, allow=live).items():
                if "live" not in out.get(k, {}):
                    old = out.get(k)
                    out[k] = v | {"live": srv["name"], "src": old["src"] if old else ""}
    # Kıbrıs açığındaki kablolu diziler birkaç km içinde kümelenir; her kümeden biri yeter
    for k in [k for k in out if k.startswith("IM.") and k not in ("IM.CY201", "IM.CY302", "IM.CY501", "IM.CY601")]:
        del out[k]
    FILE.parent.mkdir(exist_ok=True)
    with gzip.open(FILE, "wt", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"))
    return out


if __name__ == "__main__":
    logging.basicConfig(level="INFO")
    st = asyncio.run(build())
    print(len(st), "istasyon,", sum("live" in s for s in st.values()), "canlı")
