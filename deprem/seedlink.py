"""SeedLink v3 ve v4 istemcisi: canlı miniSEED akışı, kopunca kaldığı yerden devam."""
import asyncio
import json
import logging
import struct
import time
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from typing import NamedTuple

import numpy as np
import pymseed

log = logging.getLogger(__name__)
STALL = 60          # s; bu kadar süre hiç paket gelmezse bağlantı yenilenir
MAX_BACKLOG = 900   # s; kopmadan sonra en çok bu kadar geriye gidilir


class Packet(NamedTuple):
    net: str
    sta: str
    loc: str
    cha: str
    t0: float
    sps: float
    data: np.ndarray


def decode(buf):
    """Ardışık miniSEED 2/3 kayıtları → Packet üreteci."""
    for r in pymseed.MS3Record.from_buffer(buf, unpack_data=True):
        if r.numsamples > 0 and r.samprate > 0 and r.sampletype != "t":
            yield Packet(*pymseed.sourceid2nslc(r.sourceid), r.starttime_seconds, r.samprate, r.np_datasamples.astype(np.float32))


def stamp(t, proto):
    return datetime.fromtimestamp(t, timezone.utc).strftime("%Y,%m,%d,%H,%M,%S" if proto == 3 else "%Y-%m-%dT%H:%M:%SZ")


async def _hello(server):
    rd, wr = await asyncio.wait_for(asyncio.open_connection(server["host"], server.get("port", 18000)), 20)
    wr.write(b"HELLO\r\n")
    await asyncio.wait_for(rd.readline(), 20)
    await asyncio.wait_for(rd.readline(), 20)
    if server["proto"] == 4:
        wr.write(b"SLPROTO 4.0\r\n")
        if not (r := await asyncio.wait_for(rd.readline(), 20)).startswith(b"OK"):
            raise ConnectionError(f"SLPROTO reddedildi: {r!r}")
    return rd, wr


async def _packet(rd, proto):
    """(başlık türü, istasyon kimliği, yük)"""
    if proto == 3:
        head = await rd.readexactly(8)
        return head, "", await rd.readexactly(512)
    head = await rd.readexactly(17)
    if head[:2] != b"SE":
        raise ConnectionError(f"beklenmeyen yanıt: {head!r}")
    sid = (await rd.readexactly(head[16])).decode()
    return head, sid, await rd.readexactly(struct.unpack("<I", head[4:8])[0])


async def _session(server, stations, on_packet, last, backlog):
    proto = server["proto"]
    rd, wr = await _hello(server)
    try:
        cmds, now = [], time.time()
        for (net, sta), sels in stations.items():
            since = max(last.get((net, sta), now - backlog), now - MAX_BACKLOG)
            if proto == 3:
                cmds += [f"STATION {sta} {net}", *(f"SELECT {loc}{band}?.D" for loc, band in sels), f"TIME {stamp(since, 3)}"]
            else:
                cmds += [f"STATION {net}_{sta}", *(f"SELECT {loc}_{band[0]}_{band[1]}_*" for loc, band in sels), f"DATA ALL {stamp(since, 4)}"]
        for part in [[c] for c in cmds] if server.get("single") else [cmds]:
            wr.write("".join(c + "\r\n" for c in part).encode())
            for c in part:
                r = await asyncio.wait_for(rd.readline(), 30)
                if not r:
                    raise ConnectionError("el sıkışmada koptu")
                if not r.startswith(b"OK"):
                    log.warning("%s: %s → %s", server["host"], c, r.decode("latin1").strip())
        wr.write(b"END\r\n")
        while True:
            head, _, body = await asyncio.wait_for(_packet(rd, proto), STALL)
            if head[2:6] == b"INFO" or (proto == 4 and head[2:3] not in b"23"):
                continue
            try:
                for p in decode(body):
                    last[(p.net, p.sta)] = max(last.get((p.net, p.sta), 0), p.t0 + len(p.data) / p.sps)
                    on_packet(p)
            except (ValueError, pymseed.MiniSEEDError) as e:      # bozuk tek kayıt akışı durdurmasın
                log.warning("%s: bozuk kayıt: %s", server["host"], e)
    finally:
        wr.close()


async def stream(server, stations, on_packet, backlog=180, retry=2.0):
    """Hiç dönmez. stations: {(ağ, istasyon): [(loc, bant), ...]}; backlog: ilk açılışta geriye dönük saniye."""
    last, wait = {}, retry
    while True:
        t = time.time()
        try:
            await _session(server, stations, on_packet, last, backlog)
        except (OSError, EOFError, asyncio.TimeoutError, ConnectionError) as e:
            log.warning("%s bağlantısı koptu (%s: %s), %.0f s sonra yeniden", server["host"], type(e).__name__, e, wait)
        await asyncio.sleep(wait)
        wait = retry if time.time() - t > 120 else min(wait * 2, 30)


def _when(s):
    s = (s or "").replace("/", "-").replace(" ", "T").rstrip("Z")
    try:
        return datetime.fromisoformat(s[:26]).replace(tzinfo=timezone.utc).timestamp()
    except ValueError:
        return 0.0


async def info(server, timeout=90):
    """Sunucunun akıttığı kanallar: [(ağ, istasyon, loc, kanal, son veri zamanı)]"""
    rd, wr = await _hello(server)
    try:
        wr.write(b"INFO STREAMS\r\n")
        if server["proto"] == 4:
            body = json.loads((await asyncio.wait_for(_packet(rd, 4), timeout))[2])
            return [(*s["id"].split("_", 1), loc, "".join(c), _when(st.get("end_time")))
                    for s in body.get("station", []) for st in s.get("stream", []) for loc, *c in [st["id"].split("_")]]
        xml = b""
        while True:
            head, _, rec = await asyncio.wait_for(_packet(rd, 3), timeout)
            n, off = struct.unpack(">H", rec[30:32])[0], struct.unpack(">H", rec[44:46])[0]
            xml += rec[off:off + n]
            if head[7:8] != b"*":
                break
        return [(s.get("network"), s.get("name"), st.get("location", "").strip(), st.get("seedname"), _when(st.get("end_time")))
                for s in ET.fromstring(xml).findall("station") for st in s.findall("stream") if st.get("type", "D") == "D"]
    finally:
        wr.close()
