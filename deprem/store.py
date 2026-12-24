"""Depremlerin kalıcı kaydı (SQLite)."""
import json
import sqlite3
import threading
import time

from . import geo

KEEP_WAVES = 30 * 86400         # s; M4'ten küçük depremlerin çizim kayıtları bu süre sonunda silinir


def brief(e):
    """Listenin kullandıkları; gerisi (hata payı, istasyonlar, şiddet, fay düzlemi) deprem açılınca istenir."""
    out = {k: e[k] for k in ("id", "t0", "lat", "lon", "depth", "mag", "magtype", "grade", "status", "nsta", "npick", "updated") if k in e}
    out |= dict(place=e["place"]["name"], near=e["place"].get("near"), delay=e["first"]["delay"])
    if style := next((m["style"] for m in e["mech"] if m["quality"] != "D"), None):
        out["fault"] = style
    return out


class Store:
    def __init__(self, path):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.lock = threading.Lock()
        self.db = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        self.db.executescript("""PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;
            CREATE TABLE IF NOT EXISTS event(id TEXT PRIMARY KEY, t0 REAL, lat REAL, lon REAL, mag REAL, npick INT, brief TEXT, full TEXT);
            CREATE INDEX IF NOT EXISTS event_t0 ON event(t0);
            CREATE TABLE IF NOT EXISTS wave(id TEXT PRIMARY KEY, data BLOB);""")

    def _run(self, sql, *a):
        with self.lock:
            return self.db.execute(sql, a).fetchall()

    def save(self, e):
        self._run("INSERT OR REPLACE INTO event VALUES(?,?,?,?,?,?,?,?)", e["id"], e["t0"], e["lat"], e["lon"], e["mag"], e["npick"],
                  json.dumps(brief(e), ensure_ascii=False, default=float), json.dumps(e, ensure_ascii=False, default=float))

    def cancel(self, id):
        self._run("DELETE FROM event WHERE id=?", id)
        self._run("DELETE FROM wave WHERE id=?", id)

    def recent(self, since, minmag=-9.0, limit=5000):
        return [json.loads(r[0]) for r in self._run("SELECT brief FROM event WHERE t0>=? AND mag>=? ORDER BY t0 DESC LIMIT ?", since, minmag, limit)]

    def get(self, id):
        r = self._run("SELECT full FROM event WHERE id=?", id)
        return json.loads(r[0][0]) if r else None

    def between(self, a, b, n):
        """a–b arasındaki depremler, eskiden yeniye en çok n tane, bütün ayrıntılarıyla."""
        return [json.loads(r[0]) for r in self._run("SELECT full FROM event WHERE t0>? AND t0<? ORDER BY t0 LIMIT ?", a, b, n)]

    def save_waves(self, id, data):
        self._run("INSERT OR REPLACE INTO wave VALUES(?,?)", id, data)

    def waves(self, id):
        r = self._run("SELECT data FROM wave WHERE id=?", id)
        return r[0][0] if r else None

    def known(self, t0, lat, lon, skip=()):
        """Aynı deprem daha önce kaydedilmiş mi: (kimlik, pik sayısı). Yeniden başlatınca ikinci kez yayımlanmasın. skip: bakılmayacak kimlikler."""
        for id, a, b, n in self._run("SELECT id, lat, lon, npick FROM event WHERE t0 BETWEEN ? AND ? ORDER BY abs(t0-?)", t0 - 12, t0 + 12, t0):
            if id not in skip and geo.dist_az(lat, lon, a, b)[0] < 100:
                return id, n
        return None

    def purge(self):
        self._run("DELETE FROM wave WHERE id IN (SELECT id FROM event WHERE t0<? AND mag<4) OR id NOT IN (SELECT id FROM event)", time.time() - KEEP_WAVES)
