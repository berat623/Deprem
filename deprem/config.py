"""Ayarlar. Yeni canlı sunucu (ör. KOERI/AFAD izni alınınca) SERVERS'a bir satır eklenerek devreye girer."""
import os
from pathlib import Path

DATA = Path(os.environ.get("DEPREM_DATA", Path(__file__).parent.parent / "veri"))       # veritabanı, önbellek (kalıcı)
ASSETS = Path(__file__).parent / "data"                                                 # sürümle gelen tablolar
PORT = int(os.environ.get("PORT", 8000))
GITHUB = os.environ.get("DEPREM_GITHUB")                                                # kullanici/Depo: çözümler GitHub Pages'teki siteye de gönderilir
# Harita döşemeleri. OSM'nin kendi sunucusu yalnız hafif kullanım içindir; ziyaretçi artınca TILE_URL ile başka sağlayıcıya geçilir
TILES = os.environ.get("TILE_URL") or "https://tile.openstreetmap.org/{z}/{x}/{y}.png"
TILES_ORIGIN = "/".join(TILES.split("/")[:3]).replace("{s}", "*")

# Yayımlanan bölge: Türkiye ve yakın çevresi (enlem, boylam sınırları)
REGION = (33.5, 43.5, 23.5, 46.5)
# Arama ızgarası daha geniştir: dışarıdaki depremler yanlışlıkla Türkiye'ye konumlanmasın
GRID = (31.5, 45.5, 20.0, 50.0)

SERVERS = [
    {"name": "earthscope", "host": "rtserve.earthscope.org", "proto": 3},
    {"name": "geofon", "host": "geofon.gfz.de", "proto": 4},
]
# Açık dalga formu arşivleri (yaklaşık 5 dk geriden gelir); networks: taranan ağlar, lag: verinin arşive düşme gecikmesi (s), batch: istek başına istasyon,
# lines: aynı anda açık istek, first: motor açılırken arşivin güncel ucundan ne kadar geriye bakılacağı (s; bir tur ve bir depremin çözümü kadar).
# KOERI her kanalı, istenen süreden bağımsız, 1–4 s bekletir: iki bağlantı turu yarıya indirir, altısını birden reddeder
ARCHIVES = {
    "koeri": {"url": "http://eida.koeri.boun.edu.tr/fdsnws", "networks": ["KO"], "lag": 303, "batch": 12, "lines": 2, "first": 600},
    "noa": {"url": "http://eida.gein.noa.gr/fdsnws", "networks": ["HL", "HT", "HA", "HP"], "lag": 303, "batch": 45, "lines": 1, "first": 420},
}
# Yayımlanan duyarlılığı yaklaşık 200 kat yanlış istasyonlar (Aralık 2026 Van depremleriyle ölçüldü): varış zamanı kullanılır, genliği kullanılmaz
TIMING_ONLY = {"A0.BVR3", "A0.EGV3"}
# Yalnızca istasyon bilgisi alınan merkezler
METADATA = {
    "earthscope": "https://service.earthscope.org/fdsnws", "geofon": "https://geofon.gfz.de/fdsnws",
    "ingv": "http://webservices.ingv.it/fdsnws", "resif": "https://ws.resif.fr/fdsnws", "niep": "https://eida-sc3.infp.ro/fdsnws",
}
