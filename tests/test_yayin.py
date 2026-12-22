"""GitHub yayını: motorun çözümleri deponun "veri" dalına gider."""
import gzip
import json
import subprocess
import time

from deprem import app, stations, yayin
from deprem.store import Store
from test_app import EV


def git(folder, *args):
    return subprocess.run(["git", "-C", str(folder), *args], capture_output=True, text=True, encoding="utf-8")


def read(remote, path):
    r = git(remote, "show", f"veri:{path}")
    return json.loads(r.stdout) if r.returncode == 0 else None


def publisher(tmp_path):
    store = Store(tmp_path / "a.db")
    hub = app.Hub(store, dict(list(stations.load().items())[:5]))
    return yayin.Publisher(str(tmp_path / "uzak.git"), store, hub, tmp_path / "yayin"), store


def test_solutions_reach_the_repository_and_withdrawn_ones_leave_it(tmp_path):
    remote, ev = tmp_path / "uzak.git", EV | {"t0": time.time() - 100, "updated": 1.0}
    git(tmp_path, "init", "-q", "--bare", str(remote))
    pub, store = publisher(tmp_path)
    store.save(ev)
    store.save_waves(ev["id"], gzip.compress(b"[1]"))
    pub.push()
    assert [e["id"] for e in read(remote, "ozet.json")["events"]] == [ev["id"]] and len(read(remote, "istasyonlar.json")) == 5
    assert read(remote, f"deprem/{ev['id']}.json")["stations"] and read(remote, f"dalga/{ev['id']}.json") == [1]
    store.save(ev | {"mag": 4.7, "updated": 2.0})
    pub.push()
    assert read(remote, "ozet.json")["events"][0]["mag"] == 4.7 and read(remote, f"deprem/{ev['id']}.json")["mag"] == 4.7
    store.cancel(ev["id"])
    pub.push()
    assert read(remote, "ozet.json")["events"] == [] and read(remote, f"deprem/{ev['id']}.json") is None
    assert git(remote, "rev-list", "--count", "veri").stdout.strip() == "1"     # depo büyümesin: hep tek kayıt


def test_a_failed_send_is_repeated(tmp_path, monkeypatch):
    monkeypatch.setattr(yayin, "GAP", 0.1)
    pub, store = publisher(tmp_path)
    store.save(EV | {"t0": time.time() - 100, "updated": 1.0})
    pub.start()
    pub.mark()
    time.sleep(1)                                                               # depo henüz yok: gönderim başarısız olur
    git(tmp_path, "init", "-q", "--bare", str(tmp_path / "uzak.git"))
    end = time.time() + 15
    while not (sent := read(tmp_path / "uzak.git", "ozet.json")) and time.time() < end:
        time.sleep(0.2)
    assert sent["events"][0]["id"] == EV["id"]
