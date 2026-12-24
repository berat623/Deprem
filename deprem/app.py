"""7/24 çalışan uygulama: canlı akışlar + arşivler → motor → kalıcı kayıt → web sitesi. Başlatmak için: python -m deprem"""
import asyncio
import json
import logging
import os
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from aiohttp import web

from . import config, stations
from .archive import Archive
from .engine import Engine
from .seedlink import stream
from .store import Store, brief
from .yayin import Publisher

log = logging.getLogger("deprem")
WEB = Path(__file__).parent / "web"
STALE = 300                     # s; en taze canlı veri bundan eskiyse hizmet sağlıksız sayılır
HANG = 180                      # s; motor bu kadar süre adım atamazsa süreç kapanır, kapsayıcı yeniden başlatır
HEADERS = {
    "Content-Security-Policy": f"default-src 'self'; img-src 'self' data: {config.TILES_ORIGIN}; style-src 'self' 'unsafe-inline'; connect-src 'self' ws: wss:; frame-ancestors 'none'",
    "X-Content-Type-Options": "nosniff", "Referrer-Policy": "strict-origin-when-cross-origin", "Cache-Control": "no-cache",
}


def dumps(x):
    return json.dumps(x, ensure_ascii=False, separators=(",", ":"), default=float)


class Hub:
    """Açık sayfalara yayın. Yavaş istemcinin kuyruğu dolunca yalnız o düşer."""

    def __init__(self, store):
        self.store, self.clients, self.trace = store, set(), lambda key: None
        self.status, self.live_age = {}, None

    def send(self, message):
        text = dumps(message)
        for q in list(self.clients):
            try:
                q.put_nowait(text)
            except asyncio.QueueFull:
                self.clients.discard(q)

    def publish(self, kind, data):
        self.send({"type": "cancel", "id": data["id"]} if kind == "cancel" else {"type": "event", "event": brief(data)})

    def beat(self, live_age, **status):
        self.live_age, self.status = live_age, status | {"live_age": live_age, "clients": len(self.clients)}
        self.send({"type": "status", "now": time.time(), **{k: self.status.get(k) for k in ("online", "delayed", "live_age")}})

    def hello(self):
        return dumps({"type": "hello", "now": time.time(), "events": self.store.recent(time.time() - 7 * 86400, limit=500), "status": self.status, "tiles": config.TILES})


async def _socket(req):
    hub, ws, q = req.app[HUB], web.WebSocketResponse(heartbeat=25, max_msg_size=1024), asyncio.Queue(300)
    await ws.prepare(req)
    await ws.send_str(hub.hello())
    hub.clients.add(q)

    async def pump():
        while True:
            await ws.send_str(await q.get())
    task = asyncio.create_task(pump())
    try:
        async for _ in ws:                                      # istemciden gelen iletiler yok sayılır
            pass
    finally:
        task.cancel()
        hub.clients.discard(q)
    return ws


def _number(req, name, default, lo, hi):
    try:
        v = float(req.query.get(name, default))
    except ValueError:
        v = float("nan")
    if not lo <= v <= hi:
        raise web.HTTPBadRequest(text=f"{name}: {lo}–{hi} arası sayı olmalı")
    return v


async def _events(req):
    return web.json_response(req.app[HUB].store.recent(time.time() - 3600 * _number(req, "hours", 168, 0, 1e7), _number(req, "minmag", -9, -9, 10)), dumps=dumps)


async def _event(req):
    e = req.app[HUB].store.get(req.match_info["id"])
    if not e:
        raise web.HTTPNotFound(text="Deprem bulunamadı")
    return web.json_response(e, dumps=dumps)


async def _waves(req):
    data = req.app[HUB].store.waves(req.match_info["id"])
    if not data:
        raise web.HTTPNotFound(text="Kayıt yok")
    return web.Response(body=data, content_type="application/json", headers={"Content-Encoding": "gzip"})


async def _trace(req):
    x = req.app[HUB].trace(req.match_info["key"])
    if not x:
        raise web.HTTPNotFound(text="İstasyon verisi yok")
    return web.json_response(x, dumps=dumps)


async def _health(req):
    age = req.app[HUB].live_age
    good = age is not None and age < STALE
    return web.json_response({"ok": good, **req.app[HUB].status}, status=200 if good else 503, dumps=dumps)


async def _index(_):
    return web.FileResponse(WEB / "index.html")


@web.middleware
async def _secure(req, handler):
    try:
        r = await handler(req)
    except web.HTTPException as e:
        r = e
    if not r.prepared:
        r.headers.update(HEADERS)
        bodyless = req.method != "GET" or "If-None-Match" in req.headers or "If-Modified-Since" in req.headers     # aiohttp gövdesiz yanıta da sıkıştırma artığı ekliyor
        if "gzip" in req.headers.get("Accept-Encoding", "") and "Content-Encoding" not in r.headers and not bodyless:
            r.enable_compression(web.ContentCoding.gzip)
    if isinstance(r, web.HTTPException):
        raise r
    return r

HUB = web.AppKey("hub", Hub)


def make(hub):
    a = web.Application(middlewares=[_secure])
    a[HUB] = hub
    a.add_routes([web.get("/", _index), web.get("/ws", _socket), web.get("/healthz", _health), web.get("/api/events", _events), web.get("/api/events/{id}", _event),
                  web.get("/api/events/{id}/waves", _waves), web.get("/api/trace/{key}", _trace), web.static("/static", WEB)])
    return a


def recall(store, learned, past, until):
    """Kayıtlı depremlerden öğrenir, her çağrıda birkaçından: açılışta motor beklemesin. → kalınan yer"""
    events = store.between(past, until, 10)
    for e in events:
        learned.add(e)
    return events[-1]["t0"] if events else until


def selection(inv, server):
    """Sunucudan istenecek kanallar: {(ağ, istasyon): [(loc, bant)]}"""
    return {tuple(k.split(".")): [(s[g]["loc"], s[g]["band"]) for g in ("vel", "acc") if g in s] for k, s in inv.items() if s.get("live") == server}


async def run():
    loop, inv = asyncio.get_running_loop(), stations.load()
    store = Store(config.DATA / "deprem.db")
    hub, worker = Hub(store), ThreadPoolExecutor(1)
    site = Publisher(config.GITHUB, store, hub, config.DATA / "yayin") if config.GITHUB else None

    def notify(kind, data):                                      # motorun iş parçacığında çalışır
        if kind == "waves":
            return store.save_waves(*data)
        if kind in ("event", "final"):
            store.save(data)
        elif kind == "cancel":
            store.cancel(data["id"])
        if site and kind in ("event", "final", "cancel"):
            site.mark()
        loop.call_soon_threadsafe(hub.publish, kind, data)
    engine = Engine(inv, notify=notify, known=store.known)
    hub.trace = engine.trace
    archives = [Archive(name, engine) for name in config.ARCHIVES]
    stepped = time.time()
    past, until = stepped - 365 * 86400, stepped - 1800                          # son yarım saattekiler henüz kapanmadı

    async def steps():
        nonlocal stepped, past
        while True:
            try:
                await loop.run_in_executor(worker, engine.step)
                if past < until:
                    past = await loop.run_in_executor(worker, recall, store, engine.learned, past, until)
            except Exception:                                    # tek bozuk veri bütün hizmeti durdurmasın
                log.exception("motor adımı başarısız")
                await asyncio.sleep(1)
            stepped = time.time()
            await asyncio.sleep(0.15)

    async def pulse():
        n = 0
        while True:
            await asyncio.sleep(5)
            now, n = time.time(), n + 1
            if now - stepped > HANG:
                log.critical("motor %d s yanıt vermiyor, süreç kapatılıyor", now - stepped)
                os._exit(1)
            ages = {k: round(now - e) for k in inv if (e := engine.last(k))}
            live = [a for k, a in ages.items() if "live" in inv[k]]
            hub.beat(min(live, default=None), ages=ages, online=sum(a < 60 for a in live), delayed=sum(a < 1200 for a in ages.values()),
                     archives={a.name: round(now - a.ok) if a.ok else None for a in archives})
            if n % 17280 == 1:
                await loop.run_in_executor(None, store.purge)
    if site:
        await loop.run_in_executor(None, site.adopt)
        site.start()
        loop.call_later(40, site.mark)                           # ilk istasyon durumu gelince
    runner = web.AppRunner(make(hub), access_log=None)
    await runner.setup()
    await web.TCPSite(runner, "0.0.0.0", config.PORT).start()
    log.info("http://localhost:%d — %d istasyon, %d canlı", config.PORT, len(inv), sum("live" in s for s in inv.values()))
    await asyncio.gather(steps(), pulse(), *(a.run() for a in archives), *(stream(s, selection(inv, s["name"]), engine.add) for s in config.SERVERS))
