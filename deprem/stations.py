"""İstasyon envanteri: konum, bileşenler, duyarlılık. `python -m deprem.stations` ile yenilenir."""
import asyncio
import gzip
import json
import logging
import math
import re
import time
import xml.etree.ElementTree as ET

from . import config, seedlink

log = logging.getLogger(__name__)
FILE = config.ASSETS / "stations.json.gz"
CORNER_DEFAULT = {"HH": 60, "BH": 60, "EH": 1, "SH": 1}
VEL, ACC = ("HH", "BH", "SH", "EH"), ("HN", "EN", "BN", "HL", "HH")    # tercih sırası; sonuncusu config.ACCEL için
COMP = {"Z": 0, "N": 1, "1": 1, "E": 2, "2": 2}


def corner_period(text, band):
    """Sensör açıklamasından köşe periyodu (s); cihaz tepkisi alınamazsa kullanılır."""
    t = text.replace(",", " ")
    if re.search(r"L-?4|G?S-?13\b|LE-3D|SP UL", t):
        return 1
    for pat in (r"(\d+(?:\.\d+)?)\s*s\b", r"\bT(\d+)SPH", r"(?:rillium|RILLIUM)\D{0,12}?[- .](\d+)", r"/(\d+)(?:BS)?\s*seismometer", r"151B (\d+)", r"/(\d+)$", r"PH (\d+)"):
        if m := re.search(pat, t):
            if 0.5 <= float(m[1]) <= 400:
                return float(m[1])
    return 120 if "STS-2" in t else CORNER_DEFAULT.get(band, 60)


def flat(xml):
    """StationXML cihaz tepkileri → {(istasyon, loc, kanal): (köşe periyodu, kat)}. Kat, yayımlanan duyarlılığı motorun kullandığı düz banda (5 Hz) taşır:
    1 s'lik sensörünki 20 s'de verilmişse gerçek değer onun 400 katıdır."""
    ns, out = {"s": "http://www.fdsn.org/xml/station/1"}, {}
    for net in ET.fromstring(xml).findall("s:Network", ns):
        for sta in net.findall("s:Station", ns):
            for ch in sta.findall("s:Channel", ns):
                at, pz = ch.findtext("s:Response/s:InstrumentSensitivity/s:Frequency", "", ns), ch.find("s:Response/s:Stage/s:PolesZeros", ns)
                if pz is None or not at:
                    continue
                zeros, poles = ([complex(float(r.findtext("s:Real", "0", ns)), float(r.findtext("s:Imaginary", "0", ns))) for r in pz.findall(f"s:{k}", ns)] for k in ("Zero", "Pole"))
                w = 2j * math.pi if "RADIANS" in pz.findtext("s:PzTransferFunctionType", "", ns) else 1j

                def gain(f):
                    return abs(math.prod(w * f - z for z in zeros) / math.prod(w * f - p for p in poles))
                if (top := gain(5)) and gain(float(at)):
                    out[f"{net.get('code')}.{sta.get('code')}", ch.get("locationCode", "").strip(), ch.get("code")] = \
                        round(1 / next(f for k in range(745) if gain(f := 10 ** (k / 200 - 3)) >= top / 2 ** 0.5), 2), top / gain(float(at))
    return out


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
        if cha[2:] not in COMP or config.BROKEN & {key, f"{key}.{band}"} or (allow is not None and band not in allow.get(key, ())):
            continue
        i, times, acc = COMP[cha[2]], config.GAIN.get(f"{key}.{band}", 1), "**2" in f[13] or key in config.ACCEL
        try:
            sens, sps = float(f[11]), float(f[14])
        except ValueError:
            continue
        if sens <= 0 or sps < 20:
            continue
        sens = config.ACCEL.get(key) or sens * (times[i] if isinstance(times, tuple) else times)
        az = (float(f[8] or 0) + (config.TURN.get(key, 0) if i and not acc else 0)) % 360
        s = raw.setdefault(key, {"lat": float(f[4]), "lon": float(f[5]), "elev": float(f[6] or 0), "src": src, "g": {}})
        s["g"].setdefault((band, loc), {})[cha[2]] = dict(sens=sens, sps=sps, az=az, acc=acc, T0=corner_period(f[10], band))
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
    Yalnız başlangıç değerleridir: motor çalıştıkça kapanan her depremle bunları düzeltir (learn.py)"""
    return {(k, ph): dt for k, v in json.loads((config.ASSETS / "delays.json").read_text()).items() for ph, dt in enumerate(v)}


def load():
    with gzip.open(FILE, "rt", encoding="utf-8") as f:
        return json.load(f)


def compose(meta, lists):
    """Kanal metinleri {merkez: metin} ve canlı akış listeleri {sunucu: satırlar} → envanter. meta: üst verinin alındığı merkez."""
    out = {}
    for name, a in config.ARCHIVES.items():
        out |= {k: v | {"meta": name} for k, v in parse(meta[name], name).items() if k.split(".")[0] in a["networks"]}
    unlisted = "".join(f"{k.replace('.', '|')}||HH{c}|{la}|{lo}|{z}|0|{az}|0|CMG-3T, 120 s|1874490000|1|M/S|100|2020-01-01T00:00:00|\n" for k, (la, lo, z) in config.UNLISTED.items() for c, az in (("Z", 0), ("N", 0), ("E", 90)))
    for srv in config.SERVERS:
        live = {}
        for net, sta, loc, cha, end in lists[srv["name"]]:
            if end > time.time() - 86400 and re.fullmatch(srv.get("only", ".*"), f"{net}.{sta}"):
                live.setdefault(f"{net}.{sta}", set()).add(cha[:2])
        for name, text in (meta | {"": unlisted}).items():             # ilk bulunan üst veri kazanır
            for k, v in parse(text, name, allow=live).items():
                if "live" not in out.get(k, {}):
                    old = out.get(k)
                    out[k] = v | {"live": srv["name"], "src": old["src"] if old else "", "meta": name}
    # Kıbrıs açığındaki kablolu diziler birkaç km içinde kümelenir; her kümeden çalışan biri yeter
    out = {k: v for k, v in out.items() if not k.startswith("IM.") or k in config.TIMING_ONLY}
    for k in config.TIMING_ONLY & out.keys():
        out[k]["timing"] = 1
    return out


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
        out = compose(meta, dict(zip((s["name"] for s in config.SERVERS), await asyncio.gather(*(seedlink.info(s) for s in config.SERVERS)))))

        async def responses(name):
            """Hızölçerlerin gerçek köşe periyodu ve düz banttaki duyarlılığı, üst verinin alındığı merkezden. Alınamazsa açıklamadan çıkarılan kalır."""
            span = " ".join(time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(time.time() - s)) for s in (60, 0))
            keys, got = [k for k, v in out.items() if v["meta"] == name and "vel" in v], {}
            for i in range(0, len(keys), 40):
                body = "level=response\nformat=xml\n" + "".join(f"{k.replace('.', ' ')} {v['loc'] or '--'} {v['codes'][0]} {span}\n" for k in keys[i:i + 40] for v in [out[k]["vel"]])
                for _ in range(3):
                    try:
                        async with http.post(f"{urls[name]}/station/1/query", data=body, headers={"Content-Type": "text/plain"}) as r:
                            if r.status == 200:
                                got |= flat(await r.read())
                                break
                    except (aiohttp.ClientError, asyncio.TimeoutError, ET.ParseError) as e:
                        log.warning("%s cihaz tepkisi alınamadı: %r", name, e)
                    await asyncio.sleep(3)
            for k in keys:
                v = out[k]["vel"]
                v["T0"], times = got.get((k, v["loc"], v["codes"][0]), (v["T0"], 1))
                v["T0"], v["sens"] = config.CORNER.get(k, v["T0"]), [float(f"{s * times:.6g}") for s in v["sens"]]
            log.info("%s: %d istasyon, cihaz tepkisi olmayan: %s", name, len(keys), " ".join(k for k in keys if k not in {g[0] for g in got}) or "yok")
        await asyncio.gather(*map(responses, urls))
    for v in out.values():
        del v["meta"]
    FILE.parent.mkdir(exist_ok=True)
    with gzip.open(FILE, "wt", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"))
    return out


if __name__ == "__main__":
    logging.basicConfig(level="INFO")
    st = asyncio.run(build())
    print(len(st), "istasyon,", sum("live" in s for s in st.values()), "canlı")
