"""Gecikmeli dalga biçimi arşivleri (FDSN dataselect): düşey kanalların sürekli taranması ve deprem anının üç bileşenli verisi."""
import asyncio
import collections
import logging
import time

import aiohttp
import pymseed

from . import config, geo, seedlink

log = logging.getLogger(__name__)
LONGEST = 1200                   # s; kesintiden sonra en çok bu kadar geriye gidilir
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
    """Arşivi sürekli dolaşır; sunucuya en çok cfg["lines"] bağlantı açar."""

    def __init__(self, name, engine, clock=time.time, pause=1.0):
        self.name, self.engine, self.clock = name, engine, clock
        self.cfg, inv = config.ARCHIVES[name], engine.inv
        self.pause = self.cfg.get("pause", pause)
        keys = [k for k, s in inv.items() if s["src"] == name and "vel" in s]       # canlı istasyona ancak akışı susunca sıra gelir
        self.groups = collections.deque(neighbours(inv, keys, self.cfg["batch"]))
        self.empty = collections.Counter()                      # art arda veri vermeyen istasyonlar
        self.turn, self.ok = 0, 0.0                             # ok: son başarılı isteğin anı
        self.begin = None                                       # ilk turda sırası geç gelen istasyon da motorun açılışından öncesine bakar

    def _scan(self, now):
        """Sıradaki grubun, son alınan veriden arşivin güncel ucuna kadarki istek satırları."""
        group, end, rows = self.groups[0], now - self.cfg["lag"], []
        self.groups.rotate(-1)
        self.turn += 1
        self.begin = self.begin or end - self.cfg["first"]
        for k in group:
            if self.empty[k] >= 3 and self.turn % (8 * len(self.groups)) >= len(self.groups):       # kapalı istasyon seyrek yoklanır
                continue
            start = max(self.engine.waves.ends(k)[0] or self.begin, end - LONGEST)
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

    async def _fetch(self, http, rows, got):
        """got: kaydı gelen istasyonlar. Yarıda kesilen yanıtın gelen kayıtları da kullanılır."""
        body = "".join(f"{k.replace('.', ' ')} {loc or '--'} {cha} {_stamp(a)} {_stamp(b)}\n" for k, cha, loc, a, b in rows)
        async with http.post(self.cfg["url"] + "/dataselect/1/query", data=body, headers={"Content-Type": "text/plain"}) as r:
            if r.status not in (200, 204):
                raise ConnectionError(f"HTTP {r.status}")
            data, cut = bytearray(), None
            try:
                async for part in r.content.iter_any():
                    data += part
            except (aiohttp.ClientError, asyncio.TimeoutError) as e:
                cut = e
        try:
            for p in seedlink.decode(bytes(data)) if data else ():
                got.add(f"{p.net}.{p.sta}")
                self.engine.add(p)
        finally:
            if cut:
                raise cut
        for k in {r[0] for r in rows}:
            self.empty[k] = 0 if k in got else self.empty[k] + 1
        self.ok = self.clock()

    async def run(self):
        """Hiç dönmez."""
        async with aiohttp.ClientSession(headers=AGENT, timeout=aiohttp.ClientTimeout(total=None, sock_connect=20, sock_read=30)) as http:        # yavaş ama süren yanıt kesilmez
            await asyncio.gather(*(self._line(http) for _ in range(self.cfg["lines"])))

    async def _line(self, http):
        """Tek bağlantı, art arda istekler. Deprem istekleri taramadan önce gelir; başarısız isteğin gelmeyen istasyonları bir kez daha istenir."""
        wait, retry = self.pause, None
        while True:
            now = self.clock()
            again, retry = retry, None
            event = again or self._event(now)
            rows = event or self._scan(now)
            got = set()
            if rows:
                try:
                    await self._fetch(http, rows, got)
                    wait = self.pause
                except (aiohttp.ClientError, asyncio.TimeoutError, OSError, ValueError, pymseed.MiniSEEDError) as e:       # sonuncusu: veri yerine HTML
                    log.warning("%s arşivi: %s %s", self.name, type(e).__name__, e)
                    retry = None if again else event or [r for r in rows if r[0] not in got]
                    wait = min(max(wait * 2, self.pause), 60)
            await asyncio.sleep(wait)
