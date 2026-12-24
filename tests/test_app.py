"""Web uygulaması: kalıcı kayıt, API, canlı yayın."""
import asyncio
import gzip

import pytest
from aiohttp.test_utils import TestClient, TestServer
from deprem import app
from deprem.store import Store

EV = {"id": "20261216104536", "t0": 1797417936.1, "lat": 38.28, "lon": 38.78, "depth": 9.0, "mag": 4.5, "magtype": "ML", "grade": "B", "status": "otomatik", "nsta": 12, "npick": 23,
      "smaj": 3.5, "place": {"name": "Pütürge (Malatya)", "near": "Söğütlü"}, "first": {"delay": 17.6}, "intensity": {"max": 5.1, "roman": "V"}, "mech": [{"style": "Ters", "quality": "B"}], "stations": [{"key": "KO.MLTY", "d": 30}]}


@pytest.fixture
def store(tmp_path):
    return Store(tmp_path / "a.db")


@pytest.fixture
async def client(store):
    hub = app.Hub(store)
    async with TestClient(TestServer(app.make(hub))) as c:
        c.hub = hub
        yield c


def test_store_survives_restart_and_updates_in_place(tmp_path):
    s = Store(tmp_path / "b.db")
    s.save(EV)
    s.save(EV | {"mag": 4.7, "status": "kesin"})
    s.save_waves(EV["id"], b"abc")
    s = Store(tmp_path / "b.db")
    assert [e["mag"] for e in s.recent(0)] == [4.7] and s.get(EV["id"])["stations"][0]["key"] == "KO.MLTY" and s.waves(EV["id"]) == b"abc"


def test_store_recognises_the_same_earthquake_after_restart(store):
    store.save(EV)
    assert store.known(EV["t0"] + 2, 38.4, 38.9) == (EV["id"], 23)
    assert store.known(EV["t0"] + 60, 38.4, 38.9) is None and store.known(EV["t0"], 40.5, 30.0) is None
    assert store.known(EV["t0"] + 2, 38.4, 38.9, {EV["id"]}) is None              # bakılmayacak kimlik
    store.save(EV | {"id": "ikiz", "t0": EV["t0"] + 8, "npick": 7})
    assert store.known(EV["t0"] + 7, 38.4, 38.9) == ("ikiz", 7)                    # arka arkaya iki depremden zamanca yakın olan


async def test_list_and_detail(client, store):
    store.save(EV)
    rows = await (await client.get("/api/events?hours=1000000")).json()
    assert rows[0]["id"] == EV["id"] and rows[0]["place"] == "Pütürge (Malatya)" and rows[0]["near"] == "Söğütlü" and rows[0]["fault"] == "Ters"
    assert len(app.dumps(rows[0])) < 320                                        # liste hafif kalsın: ayrıntı ancak istenince gider
    assert (await (await client.get(f"/api/events/{EV['id']}")).json())["stations"]
    assert (await client.get("/api/events/yok")).status == 404
    assert (await client.get("/api/events?hours=abc")).status == 400


async def test_new_earthquake_reaches_open_pages_immediately(client):
    ws = await client.ws_connect("/ws")
    hello = await ws.receive_json(timeout=2)
    assert hello["type"] == "hello" and hello["events"] == [] and hello.keys() == {"type", "now", "events", "status", "tiles"}
    client.hub.publish("event", EV)
    m = await ws.receive_json(timeout=1)
    assert m["type"] == "event" and m["event"]["mag"] == 4.5 and "stations" not in m["event"]
    client.hub.publish("cancel", {"id": EV["id"]})
    assert (await ws.receive_json(timeout=1)) == {"type": "cancel", "id": EV["id"]}
    client.hub.beat(3.0, ages={"KO.MLTY": 3}, online=1, delayed=1, archives={})
    assert (await ws.receive_json(timeout=1)).keys() == {"type", "now", "online", "delayed", "live_age"}
    assert (await (await client.get("/healthz")).json())["ages"] == {"KO.MLTY": 3}


async def test_slow_reader_does_not_block_others(client):
    a, b = await client.ws_connect("/ws"), await client.ws_connect("/ws")
    await a.receive_json(timeout=2), await b.receive_json(timeout=2)
    await a.close()
    client.hub.publish("event", EV)
    assert (await b.receive_json(timeout=1))["event"]["id"] == EV["id"]
    await asyncio.sleep(0.05)
    assert len(client.hub.clients) == 1


async def test_page_and_security_headers(client):
    r = await client.get("/")
    assert r.status == 200 and "text/html" in r.headers["Content-Type"]
    assert "default-src 'self'" in r.headers["Content-Security-Policy"] and r.headers["X-Content-Type-Options"] == "nosniff"
    assert (await client.get("/static/../engine.py")).status in (403, 404)


async def test_health_reflects_data_flow(client):
    assert (await client.get("/healthz")).status == 503                         # hiç canlı veri yok
    client.hub.beat(live_age=3.0)
    assert (await client.get("/healthz")).status == 200
    client.hub.beat(live_age=900.0)
    assert (await client.get("/healthz")).status == 503


async def test_pages_travel_compressed(client):
    file = (app.WEB / "motor/engine.js").read_bytes()
    r = await client.get("/static/motor/engine.js", headers={"Accept-Encoding": "gzip, br"}, auto_decompress=False)
    sent = await r.read()
    assert r.headers["Content-Encoding"] == "gzip" and gzip.decompress(sent) == file and len(sent) < len(file) / 2
    for method, tag, status in ("GET", r.headers["ETag"], 304), ("HEAD", "yok", 200):        # değişmeyen dosya ve yalnız başlık: gövde gönderilmez
        reader, writer = await asyncio.open_connection(client.host, client.port)
        writer.write(f"{method} /static/motor/engine.js HTTP/1.1\r\nHost: x\r\nAccept-Encoding: gzip\r\nIf-None-Match: {tag}\r\nConnection: close\r\n\r\n".encode())
        raw = await reader.read()
        writer.close()
        assert raw.startswith(f"HTTP/1.1 {status}".encode()) and raw.endswith(b"\r\n\r\n"), raw[-80:]
    plain = await client.get("/static/motor/engine.js", headers={"Accept-Encoding": "identity"})
    assert "Content-Encoding" not in plain.headers and await plain.read() == file
