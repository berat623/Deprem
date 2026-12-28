"""Arşiv çekici, yerel sahte FDSN sunucusuna karşı sınanır."""
import asyncio

import numpy as np
import pytest
from aiohttp import web
from conftest import record
from deprem import archive, config, geo
from deprem.seedlink import Packet
from deprem.waves import Waves

NOW = 1_797_000_000.0


def station(lat, lon, **kw):
    return {"lat": lat, "lon": lon, "elev": 0, "src": "koeri", "vel": {"band": "HH", "loc": "", "codes": ["HHZ", "HHN", "HHE"], "sens": [1, 1, 1], "az": [0, 0, 90], "sps": 100.0, "T0": 120}} | kw


INV = {f"KO.S{i:02d}": station(39 + (i % 4) * 0.4, 28 + (i // 4) * 0.5) for i in range(20)} | {"KO.LIVE": station(39, 28, live="earthscope"), "HL.X": station(38, 24, src="noa")}


class FakeEngine:
    def __init__(self):
        self.inv, self.waves, self.got, self.jobs, self.blind, self.hot = INV, Waves(INV), [], [], set(), []
        self.waves.add(Packet("KO", "LIVE", "", "HHZ", NOW - 5, 100.0, np.ones(500, "f4")))

    def add(self, p):
        self.got.append(p)
        self.waves.add(p)

    def wanted(self, src, now):
        return self.jobs.pop(0) if self.jobs else None

    def nearby(self, src, end):
        return self.hot


@pytest.fixture
async def server(monkeypatch):
    """İstenen her kanala istenen aralıkta veri veren sunucu; `fail` içindeki (kod, gövde) yanıtlarını önce verir, `cut` satırdan sonra bağlantıyı koparır."""
    log = {"bodies": [], "fail": [], "cut": None, "open": 0, "most": 0}

    async def query(req):
        rows = [r.split() for r in (await req.text()).splitlines()]
        log["bodies"].append(rows)
        log["open"] += 1
        log["most"] = max(log["most"], log["open"])
        await asyncio.sleep(0.01)
        log["open"] -= 1
        if log["fail"]:
            status, body = log["fail"].pop()
            return web.Response(status=status, body=body)
        parts = []
        for net, sta, loc, cha, a, b in rows:
            t0, t1 = (np.datetime64(x).astype("datetime64[s]").astype(int) for x in (a, b))
            parts.append(record(net, sta, "" if loc == "--" else loc, cha, float(t0), 1.0, np.arange(int(t1 - t0))))
        if log["cut"] is None:
            return web.Response(body=b"".join(parts))
        n, log["cut"] = log["cut"], None
        r = web.StreamResponse()
        await r.prepare(req)
        await r.write(b"".join(parts[:n]) + parts[n][:100])
        await asyncio.sleep(0.05)
        req.transport.close()
        return r
    app = web.Application()
    app.router.add_post("/dataselect/1/query", query)
    run = web.AppRunner(app)
    await run.setup()
    site = web.TCPSite(run, "127.0.0.1", 0)
    await site.start()
    monkeypatch.setitem(config.ARCHIVES, "koeri", config.ARCHIVES["koeri"] | {"url": f"http://127.0.0.1:{site._server.sockets[0].getsockname()[1]}", "batch": 6, "lines": 1})
    yield log
    await run.cleanup()


async def drive(log, requests, prepare=lambda e: None):
    eng = FakeEngine()
    prepare(eng)
    a = archive.Archive("koeri", eng, clock=lambda: NOW + 60 * len(log["bodies"]), pause=0.01)
    task = asyncio.create_task(a.run())
    for _ in range(400):
        await asyncio.sleep(0.01)
        if len(log["bodies"]) >= requests:
            break
    await asyncio.sleep(0.05)
    task.cancel()
    return eng


async def test_every_delayed_station_is_scanned_with_its_vertical_channel(server):
    eng = await drive(server, 4)
    rows = [r for b in server["bodies"][:4] for r in b]
    assert {r[1] for r in rows} == {f"S{i:02d}" for i in range(20)}                  # canlı istasyon ve başka arşiv yok
    assert {r[3] for r in rows} == {"HHZ"} and max(map(len, server["bodies"])) <= 6
    assert {p.sta for p in eng.got} >= {r[1] for r in rows}


def test_live_station_that_fell_silent_is_read_from_the_archive():
    eng = FakeEngine()
    eng.inv = {"KO.LIVE": INV["KO.LIVE"]}
    a = archive.Archive("koeri", eng)
    eng.waves.ends = lambda k: [NOW - 5, 0, 0]
    assert a._scan(NOW) == []
    eng.waves.ends = lambda k: [NOW - 900, 0, 0]
    assert [r[0] for r in a._scan(NOW)] == ["KO.LIVE"]


async def test_every_request_is_spread_over_the_country(server):
    await drive(server, 1)
    s = [INV[f"KO.{r[1]}"] for r in server["bodies"][0]]
    assert len(s) == 6 and min(geo.dist_az(a["lat"], a["lon"], b["lat"], b["lon"])[0] for i, a in enumerate(s) for b in s[:i]) > 60      # komşular 43 km arayla


def test_stations_around_an_unexplained_pick_go_first_and_are_not_asked_twice():
    eng = FakeEngine()
    a, eng.hot = archive.Archive("koeri", eng), ["KO.S07", "KO.S06"]
    assert [r[0] for r in a._scan(NOW)[:2]] == eng.hot
    assert not set(eng.hot) & {r[0] for r in a._scan(NOW + 3)}                       # istek yolda
    eng.waves.ends = lambda k: [NOW - 292 if k in eng.hot else 0, 0, 0]
    assert [r[0] for r in a._scan(NOW + 15)[:2]] == eng.hot                          # yeni verisi olağan taramaya yetmese de (7 s)


def test_station_that_stays_silent_is_asked_rarely():
    eng = FakeEngine()
    eng.inv = {k: s for k, s in INV.items() if k.startswith("KO.S")}
    a = archive.Archive("koeri", eng)
    a.empty.update(dict.fromkeys(eng.inv, 3))
    for _ in range(4):
        a._scan(NOW)
    assert a._scan(NOW + 1000) == []
    a.empty["KO.S03"] = 0                                                           # yeniden veri veren hemen sıraya girer
    assert [r[0] for r in a._scan(NOW + 1000)] == ["KO.S03"]
    assert len(a._scan(NOW + 1300)) == config.ARCHIVES["koeri"]["batch"]


async def test_what_a_broken_answer_brought_is_used_and_only_the_rest_is_asked_again(server):
    server["cut"] = 2
    eng = await drive(server, 3)
    first, again, other = ([r[1] for r in b] for b in server["bodies"][:3])
    assert again == first[2:] and not set(other) & set(first)
    assert {p.sta for p in eng.got} >= set(first)


async def test_two_connections_read_different_stations(server):
    config.ARCHIVES["koeri"]["lines"] = 2                                           # Kandilli her kanalı saniyelerce bekletiyor
    await drive(server, 4)
    assert server["most"] == 2
    assert len({r[1] for b in server["bodies"][:4] for r in b}) == 20


def test_a_station_whose_turn_comes_late_is_also_asked_from_before_the_start():
    a = archive.Archive("koeri", FakeEngine())
    (_, _, _, start, end), *_ = a._scan(NOW)
    assert start <= NOW - 900 and end > NOW - 310
    assert {r[3:] for r in a._scan(NOW + 400)} == {(start, end + 400)}
    a.engine.waves.ends = lambda k: [NOW - 5000, 0, 0]                               # uzun kesintiden sonra en çok 20 dakika geri gidilir
    assert {r[4] - r[3] for r in a._scan(NOW)} == {1200}


def test_sources_that_lag_differently_are_asked_and_paced_differently():
    eng = FakeEngine()
    eng.inv = {f"X.{src}": station(39, 30, src=src) for src in config.ARCHIVES}
    eng.waves = Waves(eng.inv)
    made = {src: archive.Archive(src, eng) for src in config.ARCHIVES}
    assert {src: round(NOW - a._scan(NOW)[0][4]) for src, a in made.items()} == {"koeri": 300, "noa": 300, "orfeus": 365, "niep": 280, "gsi": 60}
    assert {src: a.pause for src, a in made.items()} == {"koeri": 1, "noa": 1, "orfeus": 10, "niep": 10, "gsi": 10}


async def test_next_round_continues_where_data_ended(server):
    await drive(server, 5)
    first = {r[1]: r for r in server["bodies"][0]}
    again = {r[1]: r for r in server["bodies"][4]}
    k = next(iter(set(first) & set(again)))
    assert abs((np.datetime64(again[k][4]) - np.datetime64(first[k][5])).astype(int)) <= 2


async def test_event_request_goes_first_with_all_components(server):
    await drive(server, 1, lambda e: e.jobs.append((["KO.S07", "KO.S08"], NOW - 700, NOW - 400)))
    assert {(r[1], r[3]) for r in server["bodies"][0]} == {(s, c) for s in ("S07", "S08") for c in ("HHZ", "HHN", "HHE")}


@pytest.mark.parametrize("reply", [(503, b""), (200, b"<html><body>Login</body></html>")])      # ağ geçidi, veri yerine 200 koduyla giriş sayfası verebilir
async def test_failed_event_request_is_retried(server, reply):
    server["fail"].append(reply)
    eng = await drive(server, 3, lambda e: e.jobs.append((["KO.S07"], NOW - 700, NOW - 400)))
    assert [r[1] for r in server["bodies"][1]] == ["S07"] * 3
    assert "S07" in {p.sta for p in eng.got}


async def test_components_already_at_hand_are_not_requested_again(server):
    def prepare(eng):
        eng.waves.add(Packet("KO", "S07", "", "HHZ", NOW - 720, 100.0, np.ones(33000, "f4")))
        eng.jobs.append((["KO.S07"], NOW - 700, NOW - 400))
    await drive(server, 1, prepare)
    assert [(r[1], r[3]) for r in server["bodies"][0]] == [("S07", "HHN"), ("S07", "HHE")]


async def test_station_with_a_dead_vertical_is_scanned_with_its_horizontals(server):
    await drive(server, 4, lambda e: e.blind.add("KO.S05"))
    assert {(r[1], r[3]) for b in server["bodies"][:4] for r in b if r[1] == "S05" or r[3] != "HHZ"} == {("S05", "HHZ"), ("S05", "HHN"), ("S05", "HHE")}
