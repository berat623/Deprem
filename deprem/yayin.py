"""Çözümleri GitHub deposunun "veri" dalına yollar; GitHub Pages'teki site oradan okur. DEPREM_GITHUB=kullanici/Depo ile açılır, gh oturumu gerekir."""
import gzip
import hashlib
import json
import logging
import os
import subprocess
import threading
import time
import urllib.request

from . import config

log = logging.getLogger("deprem.yayin")
GAP = 11            # s; iki gönderim arası en kısa süre (GitHub dakikada en çok 6 gönderim önerir)
BEAT = 300          # s; deprem olmasa da sitedeki "motor çalışıyor" bilgisi bu aralıkla tazelenir
DAYS = 7
KEEP = 900          # s; eskiyen dosyalar, özeti önbellekten (en çok 5 dakika) gelen sayfalar için bu kadar daha durur
RINGS = 50, 450     # art arda çalınabilecek zil ve yenisinin birikme süresi (s): ntfy.sh günde 250 iletiye izin verir
GIT = ["git", "-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential"]
ENV = {"GIT_TERMINAL_PROMPT": "0"} | {f"GIT_{who}_{k}": v for who in ("AUTHOR", "COMMITTER") for k, v in (("NAME", "Deprem motoru"), ("EMAIL", "motor@deprem.invalid"))}


class Publisher:
    """Ayrı iş parçacığında çalışır: ağ yavaşlarsa motor beklemez, biriken değişiklikler tek gönderimde gider.

    GitHub her dosyayı 5 dakika önbellekte tutar; bu yüzden her sürüm yeni bir adla yazılır, adı açık sayfalara zille (ntfy.sh) duyurulur.
    Zil herkese açıktır ama yalnız sürüm numarası taşır; veri hep depodan okunduğundan zille sahte deprem gösterilemez."""

    def __init__(self, repo, store, hub, folder, url=None):
        self.url, self.store, self.hub, self.folder, self.sent, self.count, self.changed = url or f"https://github.com/{repo}.git", store, hub, folder, {}, 0, threading.Event()
        self.bell, self.rings, self.rung = "https://ntfy.sh/deprem-" + hashlib.sha256(repo.encode()).hexdigest()[:16], RINGS[0], 0.0
        folder.mkdir(parents=True, exist_ok=True)
        self.git("init", "-q")
        self._write("istasyonlar.json", hub.stations)

    def git(self, *args):
        return subprocess.run([*GIT, *args], cwd=self.folder, env=os.environ | ENV, check=True, capture_output=True, text=True, encoding="utf-8", timeout=120).stdout.strip()

    def _write(self, name, data):
        path = self.folder / name
        path.parent.mkdir(exist_ok=True)
        path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":"), default=float), encoding="utf-8")

    def mark(self):
        """Yeni bir çözüm var: en kısa sürede gönder."""
        self.changed.set()

    def start(self):
        threading.Thread(target=self._run, daemon=True).start()

    def _run(self):
        while True:
            self.changed.wait(BEAT)
            self.changed.clear()
            try:
                self.push()
            except (subprocess.SubprocessError, OSError) as e:
                log.warning("siteye gönderilemedi, yeniden denenecek: %s", (getattr(e, "stderr", None) or str(e)).strip()[-300:])
                self.mark()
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

    def push(self):
        now = time.time()
        events, version = self.store.recent(now - DAYS * 86400), int(now)
        for name in ("ozet.json", f"ozet/{version}.json"):
            self._write(name, {"now": now, "tiles": config.TILES, "bell": self.bell, "events": events, "status": self.hub.status})
        names = {e["id"]: f"{e['id']}-{round(e['updated'] * 10)}" for e in events}
        for id, name in names.items():
            if self.sent.get(id) != name:
                waves = self.store.waves(id)
                self._write(f"deprem/{name}.json", self.store.get(id))
                self._write(f"dalga/{name}.json", json.loads(gzip.decompress(waves)) if waves else [])
        for f in self.folder.glob("*/*.json"):
            if f.stem not in names.values() and f.stat().st_mtime < now - KEEP:
                f.unlink()
        self.git("add", "-A")
        commit = self.git("commit-tree", self.git("write-tree"), "-m", "Motorun son çözümleri")       # öncülsüz tek kayıt: depo büyümez
        self.git("push", "-q", "-f", self.url, f"{commit}:refs/heads/veri")
        self.git("update-ref", "refs/heads/veri", commit)
        before, self.sent, self.count = self.sent, names, self.count + 1
        if names != before:
            try:
                self.ring(version, not names.keys() <= before.keys(), now)
            except OSError as e:                                                 # veri gitti; sayfalar en geç 5 dakikada alır
                log.warning("zil çalınamadı: %s", e)
        if self.count % 500 == 0:
            self.git("gc", "-q", "--prune=now")
