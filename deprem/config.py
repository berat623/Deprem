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
# pause: istekler arası (s; yazılmamışsa 1), birkaç istasyonluk sunucu sık yoklanmasın.
# KOERI her kanalı, istenen süreden bağımsız, 1–4 s bekletir: iki bağlantı turu yarıya indirir, altısını birden reddeder.
# shortcut: orfeus'a (AFAD'ın açık istasyonları) veri 335 s'de bir topluca düşer, 28–363 s geridendir; en geç hâli beklenir. Canlı erişim alınınca SERVERS'a geçilir
ARCHIVES = {
    "koeri": {"url": "http://eida.koeri.boun.edu.tr/fdsnws", "networks": ["KO"], "lag": 303, "batch": 12, "lines": 2, "first": 600},
    "noa": {"url": "http://eida.gein.noa.gr/fdsnws", "networks": ["HL", "HT", "HA", "HP", "HI"], "lag": 303, "batch": 45, "lines": 1, "first": 420},
    "orfeus": {"url": "https://www.orfeus-eu.org/fdsnws", "networks": ["TU"], "lag": 365, "batch": 45, "lines": 1, "first": 420, "pause": 10},
    "niep": {"url": "https://eida-sc3.infp.ro/fdsnws", "networks": ["BS"], "lag": 280, "batch": 45, "lines": 1, "first": 420, "pause": 10},
}
# Yayımlanan duyarlılığı yaklaşık 200 kat yanlış (A0; Aralık 2026 Van depremleriyle ölçüldü) ya da bir yatayı ölü (BS) istasyonlar: varış zamanı kullanılır, genliği kullanılmaz
TIMING_ONLY = {"A0.BVR3", "A0.EGV3", "BS.RAZG", "BS.TRAN"}
# 18 Aralık 2026 Hokkaido M7,1'in 10–30 s'lik P dalgası bölgenin her yerinde 10 µm/s iken: yayımlanan duyarlılığı bu kat düşük istasyonlar (S dalgası da aynı katı verir) ve sinyal vermeyen algılayıcılar
GAIN = {"TU.ANDN": 2, "TU.AYDN": 2.5}
BROKEN = {"BS.JMB", "BS.LOZB", "BS.PLVB", "BS.YUND"}
# Yalnızca istasyon bilgisi alınan merkezler
METADATA = {
    "earthscope": "https://service.earthscope.org/fdsnws", "geofon": "https://geofon.gfz.de/fdsnws",
    "ingv": "http://webservices.ingv.it/fdsnws", "resif": "https://ws.resif.fr/fdsnws",
}
