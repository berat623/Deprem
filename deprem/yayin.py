"""Çözümleri GitHub deposunun "veri" dalına yollar; GitHub Pages'teki site oradan okur. DEPREM_GITHUB=kullanici/Depo ile açılır, gh oturumu gerekir."""
import gzip
import json
import logging
import os
import subprocess
import threading
import time

from . import config

log = logging.getLogger("deprem.yayin")
GAP = 11            # s; iki gönderim arası en kısa süre (GitHub dakikada en çok 6 gönderim önerir)
BEAT = 300          # s; deprem olmasa da sitedeki "motor çalışıyor" bilgisi bu aralıkla tazelenir
DAYS = 7
GIT = ["git", "-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential"]
ENV = {"GIT_TERMINAL_PROMPT": "0"} | {f"GIT_{who}_{k}": v for who in ("AUTHOR", "COMMITTER") for k, v in (("NAME", "Deprem motoru"), ("EMAIL", "motor@deprem.invalid"))}


class Publisher:
    """Ayrı iş parçacığında çalışır: ağ yavaşlarsa motor beklemez, biriken değişiklikler tek gönderimde gider."""

    def __init__(self, url, store, hub, folder):
        self.url, self.store, self.hub, self.folder, self.sent, self.count, self.changed = url, store, hub, folder, {}, 0, threading.Event()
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

    def push(self):
        events = self.store.recent(time.time() - DAYS * 86400)
        ids = {e["id"] for e in events}
        self._write("ozet.json", {"now": time.time(), "tiles": config.TILES, "events": events, "status": self.hub.status})
        for e in events:
            if self.sent.get(e["id"]) != e["updated"]:
                waves = self.store.waves(e["id"])
                self._write(f"deprem/{e['id']}.json", self.store.get(e["id"]))
                self._write(f"dalga/{e['id']}.json", json.loads(gzip.decompress(waves)) if waves else [])
        for f in self.folder.glob("*/*.json"):
            if f.stem not in ids:                                                # geri çekildi ya da süresi doldu
                f.unlink()
        self.git("add", "-A")
        commit = self.git("commit-tree", self.git("write-tree"), "-m", "Motorun son çözümleri")       # öncülsüz tek kayıt: depo büyümez
        self.git("push", "-q", "-f", self.url, f"{commit}:refs/heads/veri")
        self.git("update-ref", "refs/heads/veri", commit)
        self.sent, self.count = {e["id"]: e["updated"] for e in events}, self.count + 1
        if self.count % 500 == 0:
            self.git("gc", "-q", "--prune=now")
