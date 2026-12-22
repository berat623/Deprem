"""GitHub yayını: motorun çözümleri deponun "veri" dalına gider."""
import gzip
import json
import subprocess
import time

import pytest
from deprem import app, stations, yayin
from deprem.store import Store
from test_app import EV


def git(folder, *args):
    return subprocess.run(["git", "-C", str(folder), *args], capture_output=True, text=True, encoding="utf-8")


def read(remote, path):
    r = git(remote, "show", f"veri:{path}")
    return json.loads(r.stdout) if r.returncode == 0 else None


@pytest.fixture(autouse=True)
def rung(monkeypatch):
    """Zil gerçek sunucuya gitmesin; çalınan sürümler burada birikir."""
    out = []
    monkeypatch.setattr(yayin.Publisher, "_send", lambda self, version: out.append(version))
    return out


def publisher(tmp_path, home="a"):
    store = Store(tmp_path / f"{home}.db")
    hub = app.Hub(store, dict(list(stations.load().items())[:5]))
    return yayin.Publisher("kisi/Depo", store, hub, tmp_path / home, str(tmp_path / "uzak.git")), store


def test_solutions_reach_the_repository_and_withdrawn_ones_leave_it(tmp_path, rung, monkeypatch):
    remote, ev = tmp_path / "uzak.git", EV | {"t0": time.time() - 100, "updated": 1.0}
    git(tmp_path, "init", "-q", "--bare", str(remote))
    pub, store = publisher(tmp_path)
    store.save(ev)
    store.save_waves(ev["id"], gzip.compress(b"[1]"))
    pub.push()
    assert [e["id"] for e in read(remote, "ozet.json")["events"]] == [ev["id"]] and len(read(remote, "istasyonlar.json")) == 5
    assert read(remote, f"deprem/{ev['id']}-10.json")["stations"] and read(remote, f"dalga/{ev['id']}-10.json") == [1]
    assert len(rung) == 1 and read(remote, f"ozet/{rung[0]}.json")["events"][0]["id"] == ev["id"]
    pub.push()
    assert len(rung) == 1                                                       # değişiklik yok: zil çalmaz
    store.save(ev | {"mag": 4.7, "updated": 2.0})
    pub.push()
    assert read(remote, "ozet.json")["events"][0]["mag"] == 4.7 and read(remote, f"deprem/{ev['id']}-20.json")["mag"] == 4.7
    assert read(remote, f"deprem/{ev['id']}-10.json")["mag"] == 4.5              # özeti eski kalmış sayfa için bir süre durur
    store.cancel(ev["id"])
    monkeypatch.setattr(yayin, "KEEP", -1)
    pub.push()
    assert read(remote, "ozet.json")["events"] == [] and read(remote, f"deprem/{ev['id']}-20.json") is None and len(rung) == 3
    assert git(remote, "rev-list", "--count", "veri").stdout.strip() == "1"     # depo büyümesin: hep tek kayıt


def test_a_failed_send_is_repeated(tmp_path, monkeypatch):
    monkeypatch.setattr(yayin, "GAP", 0.1)
    pub, store = publisher(tmp_path)
    store.save(EV | {"t0": time.time() - 100, "updated": 1.0})
    recent, store.recent = store.recent, lambda *a: 1 / 0
    pub.start()
    pub.mark()
    time.sleep(0.5)                                                             # beklenmedik hata: iş parçacığı ölmemeli
    store.recent = recent
    time.sleep(1)                                                               # depo henüz yok: gönderim başarısız olur
    git(tmp_path, "init", "-q", "--bare", str(tmp_path / "uzak.git"))
    end = time.time() + 15
    while not (sent := read(tmp_path / "uzak.git", "ozet.json")) and time.time() < end:
        time.sleep(0.2)
    assert sent["events"][0]["id"] == EV["id"]


def test_a_power_cut_during_a_send_does_not_block_the_next_start(tmp_path):
    git(tmp_path, "init", "-q", "--bare", str(tmp_path / "uzak.git"))
    pub, _ = publisher(tmp_path)
    pub.push()
    (pub.folder / ".git/index.lock").touch()                                    # yarıda kesilen git işleminden kalan kilit
    for f in (pub.folder / ".git/objects").glob("??/*"):                        # ve diske yazılamamış kayıtlar
        f.chmod(0o600)
        f.write_bytes(b"")
    pub, _ = publisher(tmp_path)
    pub.push()
    assert git(tmp_path / "uzak.git", "rev-parse", "veri").stdout.strip() == pub.head


def test_large_waveforms_do_not_travel_with_every_update(tmp_path):
    git(tmp_path, "init", "-q", "--bare", str(tmp_path / "uzak.git"))
    pub, store = publisher(tmp_path)
    seen = []
    for n, status in enumerate(["ilk", "ilk", "otomatik", "kesin"]):
        store.save(EV | {"t0": time.time() - 100, "updated": float(n), "status": status})
        if n:                                                                   # ilk çözüm dalgalar hazır olmadan gitmiş olabilir
            store.save_waves(EV["id"], gzip.compress(json.dumps([n]).encode()))
        pub.push()
        seen.append(read(tmp_path / "uzak.git", f"dalga/{EV['id']}-{n * 10}.json"))
    assert seen == [[], [1], [1], [3]]                                          # ara sürüm öncekinin aynısını gösterir, son çözüm yenisini


def test_the_bell_stays_within_the_daily_limit_and_keeps_room_for_new_earthquakes(tmp_path, rung):
    pub, _ = publisher(tmp_path)
    day = [pub.ring(v, new=False, now=1e9 + 11 * v) for v in range(7850)]       # bütün gün, 11 saniyede bir güncelleme
    assert sum(day) < 250 and all(day[:30])
    assert pub.ring(7851, new=True, now=1e9 + 11 * 7851)                        # güncellemeler payı bitirse de yeni depreme yer kalır


def test_the_last_started_engine_publishes_and_the_other_takes_over_when_it_falls_silent(tmp_path, monkeypatch):
    git(tmp_path, "init", "-q", "--bare", str(tmp_path / "uzak.git"))
    (home, _), (server, _) = publisher(tmp_path, "ev"), publisher(tmp_path, "sunucu")
    home.push()
    server.push()                                                               # sonradan başlayan devralır
    with pytest.raises(yayin.Replaced):
        home.push()
    server.push()
    monkeypatch.setattr(yayin, "SILENCE", 0.2)
    home.standby()                                                              # sunucu sustu
    home.push()
    with pytest.raises(yayin.Replaced):
        server.push()


def test_a_send_whose_answer_was_lost_is_not_mistaken_for_another_engine(tmp_path):
    git(tmp_path, "init", "-q", "--bare", str(tmp_path / "uzak.git"))
    pub, _ = publisher(tmp_path)
    pub.push()
    known = pub.head
    pub.push()
    pub.head = known                                                            # ikinci gönderimin yanıtı gelmemiş gibi
    pub.push()
    assert git(tmp_path / "uzak.git", "rev-parse", "veri").stdout.strip() == pub.head != known


def test_a_new_installation_adopts_the_published_history(tmp_path):
    git(tmp_path, "init", "-q", "--bare", str(tmp_path / "uzak.git"))
    (home, old), (server, new) = publisher(tmp_path, "ev"), publisher(tmp_path, "sunucu")
    ev = EV | {"t0": time.time() - 100, "updated": 1.0}
    server.adopt()                                                              # depo boşken sorun çıkarmaz
    old.save(ev)
    old.save_waves(ev["id"], gzip.compress(b"[1]"))
    home.push()
    server.adopt()
    assert new.get(ev["id"]) == old.get(ev["id"]) and gzip.decompress(new.waves(ev["id"])) == b"[1]"
