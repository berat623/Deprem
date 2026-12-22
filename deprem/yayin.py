"""Çözümleri GitHub deposunun "veri" dalına yollar; GitHub Pages'teki site oradan okur. DEPREM_GITHUB=kullanici/Depo ile açılır.
Yetki: veri klasöründe "anahtar" varsa (sunucu; kur.sh üretir, yalnız bu depoya yazabilir) o, yoksa gh oturumu."""
import collections
import gzip
import hashlib
import json
import logging
import os
import shlex
import shutil
import subprocess
import threading
import time
import urllib.request
from pathlib import Path

from . import config

log = logging.getLogger("deprem.yayin")
GAP = 11            # s; iki gönderim arası en kısa süre (GitHub dakikada en çok 6 gönderim önerir)
BEAT = 300          # s; deprem olmasa da sitedeki "motor çalışıyor" bilgisi bu aralıkla tazelenir
DAYS = 7
SILENCE = 420       # s; çalışan motor en geç BEAT'te bir yazar: depo bu kadar değişmezse o motor durmuştur
KEEP = 900          # s; eskiyen dosyalar, özeti önbellekten (en çok 5 dakika) gelen sayfalar için bu kadar daha durur
RINGS = 50, 450     # art arda çalınabilecek zil ve yenisinin birikme süresi (s): ntfy.sh günde 250 iletiye izin verir
GIT = ["git", "-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential"]
ENV = {"GIT_TERMINAL_PROMPT": "0", "LC_ALL": "C"} | {f"GIT_{who}_{k}": v for who in ("AUTHOR", "COMMITTER") for k, v in (("NAME", "Deprem motoru"), ("EMAIL", "motor@deprem.invalid"))}


ASK = """
Sunucunun siteye yazabilmesi için bir kez izin vermeniz gerekiyor:

  1. GitHub hesabınız açıkken şu adrese gidin:  https://github.com/{repo}/settings/keys/new
  2. "Title" kutusuna  sunucu  yazın, "Key" kutusuna aşağıdaki satırı yapıştırın.
  3. "Allow write access" kutusunu işaretleyip "Add key" düğmesine basın.

{key}

Anahtarı ekleyince kurulum kendiliğinden sürer, bekliyorum..."""


def ssh(key):
    return ["ssh", "-i", str(key), "-o", "IdentitiesOnly=yes", "-o", "BatchMode=yes", "-o", "ConnectTimeout=20",
            "-o", "StrictHostKeyChecking=accept-new", "-o", f"UserKnownHostsFile={key}.hosts"]


def connect(repo, key):
    """Kurulum (kur.sh): yalnız bu depoya yazabilecek bir anahtar üretir, kullanıcı onu GitHub'a ekleyene kadar bekler."""
    if not key.exists():
        subprocess.run(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-C", "deprem-sunucu", "-f", str(key)], check=True)
    told = None
    while True:
        r = subprocess.run([*ssh(key), "git@github.com", f"git-receive-pack '{repo}.git'"], stdin=subprocess.DEVNULL, capture_output=True, text=True, errors="replace")
        if "refs/heads/" in r.stdout:
            return print("GitHub anahtarı kabul etti.", flush=True)
        tell = ASK.format(repo=repo, key=Path(f"{key}.pub").read_text().strip()) if "Permission denied" in r.stderr else \
            'Anahtar eklenmiş ama yazma izni yok: GitHub\'da silip "Allow write access" işaretliyken yeniden ekleyin.' if "read only" in r.stderr else \
            f"GitHub'a bağlanılamadı, yeniden denenecek: {r.stderr.strip()[-300:]}"
        if tell != told:
            print(tell, flush=True)
            told = tell
        time.sleep(5)


class Replaced(Exception):
    """Depoya artık başka bir motor yazıyor."""


class Publisher:
    """Ayrı iş parçacığında çalışır: ağ yavaşlarsa motor beklemez, biriken değişiklikler tek gönderimde gider.

    GitHub her dosyayı 5 dakika önbellekte tutar; bu yüzden her sürüm yeni bir adla yazılır, adı açık sayfalara zille (ntfy.sh) duyurulur.
    Zil herkese açıktır ama yalnız sürüm numarası taşır; veri hep depodan okunduğundan zille sahte deprem gösterilemez.
    Aynı anda birden çok motor (ev bilgisayarı ve sunucu) çalışabilir: son başlayan yazar, öbürü bekler ve o susarsa devralır."""

    def __init__(self, repo, store, hub, folder, url=None):
        self.public, key = url or f"https://github.com/{repo}.git", folder.parent / "anahtar"
        self.url, self.env = (f"git@github.com:{repo}.git", ENV | {"GIT_SSH_COMMAND": shlex.join(ssh(key))}) if key.exists() else (self.public, ENV)
        self.store, self.hub, self.folder, self.sent, self.drawn, self.count, self.changed = store, hub, folder, {}, {}, 0, threading.Event()
        self.head, self.mine = "", collections.deque(maxlen=50)                  # depodaki son sürümümüz ve gönderdiklerimiz
        self.bell, self.rings, self.rung = "https://ntfy.sh/deprem-" + hashlib.sha256(repo.encode()).hexdigest()[:16], RINGS[0], 0.0
        if folder.exists():                                                      # yarıda kesilmiş bir git işlemi kilit ya da bozuk kayıt bırakmış olabilir; içindeki her şey veritabanından yeniden yazılır
            shutil.rmtree(folder, onexc=lambda remove, path, _: (os.chmod(path, 0o700), remove(path)))
        folder.mkdir(parents=True)
        self.git("init", "-q")
        self._write("istasyonlar.json", hub.stations)

    def git(self, *args):
        return subprocess.run([*GIT, *args], cwd=self.folder, env=os.environ | self.env, check=True, capture_output=True, text=True, encoding="utf-8", timeout=120).stdout.strip()

    def _write(self, name, data):
        path = self.folder / name
        path.parent.mkdir(exist_ok=True)
        path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":"), default=float), encoding="utf-8")

    def mark(self):
        """Yeni bir çözüm var: en kısa sürede gönder."""
        self.changed.set()

    def adopt(self):
        """Yeni kurulan motor sitedeki geçmişi depodan alır: sunucuya taşınınca liste boşalmasın."""
        if self.store.recent(0):
            return
        try:
            self.git("fetch", "-q", "--depth", "1", self.public, "veri")
            for e in json.loads(self.git("show", "FETCH_HEAD:ozet.json"))["events"]:
                full, waves = (self.git("show", f"FETCH_HEAD:{kind}/{self._name(e)}.json") for kind in ("deprem", "dalga"))
                self.store.save(json.loads(full))
                if waves != "[]":
                    self.store.save_waves(e["id"], gzip.compress(waves.encode()))
        except (subprocess.SubprocessError, ValueError) as e:
            log.warning("sitedeki geçmiş alınamadı: %s", (getattr(e, "stderr", None) or str(e)).strip()[-300:])

    @staticmethod
    def _name(e):
        return f"{e['id']}-{round(e['updated'] * 10)}"

    def _remote(self):
        return self.git("ls-remote", self.url, "refs/heads/veri")[:40]

    def _upload(self, commit):
        self.mine.append(commit)
        for _ in range(2):
            try:
                self.git("push", "-q", f"--force-with-lease=refs/heads/veri:{self.head}" if self.head else "--force", self.url, f"{commit}:refs/heads/veri")
                self.head = commit
                return
            except subprocess.CalledProcessError as e:
                if "stale info" not in e.stderr:
                    raise
            there = self._remote()
            if there and there not in self.mine:
                raise Replaced
            self.head = there                                                    # yanıtı yolda kaybolmuş kendi gönderimimiz

    def standby(self):
        """Depoya yazan öbür motor susunca döner."""
        seen = None
        while True:
            try:
                there = self._remote()
                if there == seen:
                    self.head = there
                    return
                seen = there
            except (subprocess.SubprocessError, OSError) as e:                   # ağ yokken öbür motorun susup susmadığı bilinemez
                log.debug("depo okunamadı: %s", e)
            time.sleep(SILENCE)

    def start(self):
        threading.Thread(target=self._run, daemon=True).start()

    def _run(self):
        while True:
            self.changed.wait(BEAT)
            self.changed.clear()
            try:
                self.push()
            except Replaced:
                log.warning("siteye başka bir motor yazıyor; o susarsa bu motor devralacak")
                self.standby()
                self.mark()
            except Exception as e:                                               # iş parçacığı ölürse site sessizce eskir
                log.warning("siteye gönderilemedi, yeniden denenecek: %s %s", type(e).__name__, (getattr(e, "stderr", None) or str(e)).strip()[-300:])
                self.mark()
                time.sleep(2 * GAP)
            time.sleep(GAP)

    def ring(self, version, new, now):
        """Açık sayfalara yeni sürümü duyurur. Pay azalınca yalnız yeni depremler çalar; öbür değişiklikleri sayfalar 5 dakikada bir kendileri alır."""
        self.rings, self.rung = min(RINGS[0], self.rings + (now - self.rung) / RINGS[1]), now
        if self.rings < (1 if new else 15):
            return False
        self.rings -= 1
        self._send(version)
        return True

    def _send(self, version):
        urllib.request.urlopen(urllib.request.Request(self.bell, data=str(version).encode(), headers={"User-Agent": "seismic-monitor/1.0"}), timeout=10).close()

    def _waves(self, id, name, now):
        """Dalga kayıtları büyüktür (sıkışık 130 KB) ve GitHub eski sürümleri silmeyebilir: depremin yaşıyla seyrekleşerek yenilenir, arada öncekinin aynısı yazılır.
        shortcut: depo yılda birkaç GB büyüyebilir, 5 GB'a yaklaşırsa veri dalı ayrı bir depoya taşınır."""
        e, old = self.store.get(id), self.folder / f"dalga/{self.sent.get(id)}.json"
        if e["status"] != "kesin" and now - self.drawn.get(id, 0) < max(60, (now - e["t0"]) / 2) and old.exists():
            shutil.copyfile(old, old.with_name(f"{name}.json"))
        else:
            waves = self.store.waves(id)
            self._write(f"dalga/{name}.json", json.loads(gzip.decompress(waves)) if waves else [])
            self.drawn[id] = now if waves else 0

    def push(self):
        now = time.time()
        events, version = self.store.recent(now - DAYS * 86400), int(now)
        for name in ("ozet.json", f"ozet/{version}.json"):
            self._write(name, {"now": now, "tiles": config.TILES, "bell": self.bell, "events": events, "status": self.hub.status})
        names = {e["id"]: self._name(e) for e in events}
        for id, name in names.items():
            if self.sent.get(id) != name:
                self._write(f"deprem/{name}.json", self.store.get(id))
                self._waves(id, name, now)
        for f in self.folder.glob("*/*.json"):
            if f.stem not in names.values() and f.stat().st_mtime < now - KEEP:
                f.unlink()
        self.git("add", "-A")
        commit = self.git("commit-tree", self.git("write-tree"), "-m", "Motorun son çözümleri")       # öncülsüz tek kayıt: depo büyümez
        self._upload(commit)
        self.git("update-ref", "refs/heads/veri", commit)
        before, self.sent, self.count = self.sent, names, self.count + 1
        if names != before:
            try:
                self.ring(version, not names.keys() <= before.keys(), now)
            except OSError as e:                                                 # veri gitti; sayfalar en geç 5 dakikada alır
                log.warning("zil çalınamadı: %s", e)
        if self.count % 500 == 0:
            self.git("gc", "-q", "--prune=now")


if __name__ == "__main__":
    connect(config.GITHUB, config.DATA / "anahtar")
