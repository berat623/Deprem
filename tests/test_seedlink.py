import asyncio
import json
import struct
import time

import numpy as np
import pytest
from conftest import record
from deprem import seedlink

T0 = float(int(time.time()) - 100)
DATA = np.arange(100) * 3 - 50


class FakeServer:
    """Gerçek sunucularda gözlenen el sıkışmayı taklit eder; ilk bağlantıyı bir paketten sonra koparır. single: toptan gelen komutların yalnız ilkini yanıtlar."""
    def __init__(self, proto, single=False):
        self.proto, self.single, self.cmds, self.conns = proto, single, [], 0

    async def __aenter__(self):
        self.srv = await asyncio.start_server(self.client, "127.0.0.1", 0)
        self.port = self.srv.sockets[0].getsockname()[1]
        return self

    async def __aexit__(self, *a):
        self.srv.close()

    def pack(self, n):
        b = record("KO", "BALB", "", "EHZ", T0 + n, 100.0, DATA + n, 2 if self.proto == 3 else 3)
        return b"SL%06X" % n + b if self.proto == 3 else b"SE3D" + struct.pack("<IQB", len(b), n, 7) + b"KO_BALB" + b

    async def client(self, rd, wr):
        self.conns += 1
        k, cmds, more = self.conns, [], False
        self.cmds.append(cmds)
        while line := (await rd.readline()).decode().strip():
            cmds.append(line)
            silent, more = self.single and more, bool(rd._buffer)
            if line == "HELLO":
                wr.write(f"SeedLink v{self.proto}.1 (test) :: SLPROTO:{self.proto}.{'0' if self.proto == 4 else '1'}\r\nTEST\r\n".encode())
            elif line == "END":
                wr.write(self.pack(k)); await wr.drain()
                if k == 1:
                    wr.close(); return
            elif line.startswith("INFO"):
                if self.proto == 4:
                    js = json.dumps({"station": [{"id": "KO_BALB", "stream": [{"id": "_E_H_Z", "end_time": "2026/12/22 12:39:07.5"}]}]}).encode()
                    wr.write(b"SEJI" + struct.pack("<IQB", len(js), 0, 0) + js)
                else:
                    xml = b'<?xml version="1.0"?><seedlink><station name="BALB" network="KO"><stream location="" seedname="EHZ" type="D" end_time="2026/12/22 12:39:07.5"/></station></seedlink>'
                    head = bytearray(64); head[30:32] = struct.pack(">H", len(xml)); head[44:46] = struct.pack(">H", 64)
                    wr.write(b"SLINFO  " + bytes(head) + xml.ljust(448, b"\0"))
            elif not silent:
                wr.write(b"OK\r\n")


@pytest.mark.parametrize("proto", [3, 4])
async def test_streams_decodes_and_resumes_after_disconnect(proto):
    got, done = [], asyncio.Event()
    def on(p):
        got.append(p)
        if len(got) == 2:
            done.set()
    async with FakeServer(proto) as s:
        srv = {"host": "127.0.0.1", "port": s.port, "proto": proto}
        task = asyncio.create_task(seedlink.stream(srv, {("KO", "BALB"): [("", "EH")]}, on, retry=0.01))
        await asyncio.wait_for(done.wait(), 5); task.cancel()
    assert [(p.net, p.sta, p.loc, p.cha, p.sps) for p in got] == [("KO", "BALB", "", "EHZ", 100.0)] * 2
    assert got[0].t0 == pytest.approx(T0 + 1, abs=1e-6)
    np.testing.assert_array_equal(got[0].data, DATA + 1)
    resume = next(c for c in s.cmds[1] if c.startswith("TIME" if proto == 3 else "DATA ALL"))
    want = seedlink.stamp(T0 + 2, proto)                      # son paketin bitişinden devam
    assert want in resume


async def test_old_server_is_asked_one_command_at_a_time():
    got = asyncio.Event()
    async with FakeServer(3, single=True) as s:
        srv = {"host": "127.0.0.1", "port": s.port, "proto": 3, "single": True}
        task = asyncio.create_task(seedlink.stream(srv, {("KO", "BALB"): [("", "EH")], ("KO", "GELI"): [("", "HH")]}, lambda p: got.set(), retry=0.01))
        await asyncio.wait_for(got.wait(), 5); task.cancel()
    assert [c.split()[0] for c in s.cmds[0]] == ["HELLO", "STATION", "SELECT", "TIME", "STATION", "SELECT", "TIME", "END"]


@pytest.mark.parametrize("proto", [3, 4])
async def test_info_lists_live_streams(proto):
    async with FakeServer(proto) as s:
        rows = await seedlink.info({"host": "127.0.0.1", "port": s.port, "proto": proto})
    assert rows[0][:4] == ("KO", "BALB", "", "EHZ") and rows[0][4] == pytest.approx(1797943147.5)
