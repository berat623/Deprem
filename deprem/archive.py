"""Gecikmeli dalga biçimi arşivleri (FDSN dataselect): düşey kanalların sürekli taranması ve deprem anının üç bileşenli verisi."""
import asyncio
import collections
import logging
import time

import aiohttp
import pymseed

from . import config, geo, seedlink

log = logging.getLogger(__name__)
FIRST, LONGEST = 420, 900        # s; ilk istekte ve kesinti sonrasında geriye dönük süre
AGENT = {"User-Agent": "seismic-monitor/1.0"}


def _stamp(t):
    return time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(t))


def neighbours(inv, keys, size):
    """Batıdan doğuya, komşu istasyonları bir arada tutan istek grupları: deprem tek grupla yakalanabilsin."""
    left, out = sorted(keys, key=lambda k: inv[k]["lon"]), []
    while left:
        seed = left[0]
        near = sorted(left, key=lambda k: geo.dist_az(inv[seed]["lat"], inv[seed]["lon"], inv[k]["lat"], inv[k]["lon"])[0])[:size]
        out.append(near)
        left = [k for k in left if k not in near]
    return out


class Archive:
    """Sunucuya tek bağlantıyla, art arda istek yapar (KOERI eşzamanlı bağlantıları reddeder)."""

    def __init__(self, name, engine, clock=time.time, pause=1.0):
        self.name, self.engine, self.clock, self.pause = name, engine, clock, pause
        self.cfg, inv = config.ARCHIVES[name], engine.inv
        keys = [k for k, s in inv.items() if s["src"] == name and "live" not in s and "vel" in s]
        self.groups = collections.deque(neighbours(inv, keys, self.cfg["batch"]))
        self.empty = collections.Counter()                      # art arda veri vermeyen istasyonlar
        self.turn, self.ok, self.retry = 0, 0.0, None           # ok: son başarılı isteğin anı

    def _scan(self, now):
        """Sıradaki grubun, son alınan veriden arşivin güncel ucuna kadarki istek satırları."""
        group, end, rows = self.groups[0], now - self.cfg["lag"], []
        self.groups.rotate(-1)
        self.turn += 1
        for k in group:
            if self.empty[k] >= 3 and self.turn % (8 * len(self.groups)) >= len(self.groups):       # kapalı istasyon seyrek yoklanır
                continue
            have = self.engine.waves.ends(k)[0]
            start = max(have, end - LONGEST) if have else end - FIRST
            if end - start > 15:
                g = self.engine.inv[k]["vel"]
                rows += [(k, c, g["loc"], start, end) for c in g["codes"][:3 if k in self.engine.blind else 1]]
        return rows

    def _event(self, now):
        job = self.engine.wanted(self.name, now)
        if not job:
            return None
        keys, a, b = job
        return [(k, c, g["loc"], a, b) for k in keys for kind in ("vel", "acc") if (g := self.engine.inv[k].get(kind)) and (kind == "vel" or "vel" not in self.engine.inv[k])
                for i, c in enumerate(g["codes"]) if self.engine.waves.missing(k, kind, i, a, b)]

    async def _fetch(self, http, rows):
        body = "".join(f"{k.replace('.', ' ')} {loc or '--'} {cha} {_stamp(a)} {_stamp(b)}\n" for k, cha, loc, a, b in rows)
        async with http.post(self.cfg["url"] + "/dataselect/1/query", data=body, headers={"Content-Type": "text/plain"}) as r:
            if r.status not in (200, 204):
                raise ConnectionError(f"HTTP {r.status}")
            data = await r.read() if r.status == 200 else b""
        got = set()
        for p in seedlink.decode(data) if data else ():
            got.add(f"{p.net}.{p.sta}")
            self.engine.add(p)
        for k in {r[0] for r in rows}:
            self.empty[k] = 0 if k in got else self.empty[k] + 1
        self.ok = self.clock()

    async def run(self):
        """Hiç dönmez. Deprem istekleri taramadan önce gelir; başarısız deprem isteği bir kez yinelenir."""
        wait = self.pause
        async with aiohttp.ClientSession(headers=AGENT, timeout=aiohttp.ClientTimeout(total=120, sock_connect=20)) as http:
            while True:
                now = self.clock()
                again, self.retry = self.retry, None
                event = again or self._event(now)
                rows = event or self._scan(now)
                if rows:
                    try:
                        await self._fetch(http, rows)
                        wait = self.pause
                    except (aiohttp.ClientError, asyncio.TimeoutError, OSError, ValueError, pymseed.MiniSEEDError) as e:       # sonuncusu: veri yerine HTML
                        log.warning("%s arşivi: %s %s", self.name, type(e).__name__, e)
                        self.retry = event if event and not again else None
                        wait = min(max(wait * 2, self.pause), 60)
                await asyncio.sleep(wait)
