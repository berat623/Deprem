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

# only: bu sunucudan alınacak istasyonlar (yazılmamışsa hepsi); aynı istasyon birkaç sunucuda varsa ilk sıradaki kullanılır.
# single: sunucunun eski sürümü (v3.2) bir kerede gelen komutların yalnız ilkini yanıtlar, komutlar ona tek tek gönderilir.
# niggg: Bulgaristan Bilimler Akademisi'nin komşularla veri alışverişi yaptığı sunucu. Parolasızdır ama herkese açık olduğu duyurulmamıştır: istenirse bu satır silinir, istasyonlar arşivden okunmaya döner.
# snac: Atina Ulusal Gözlemevi'nin okullardaki istasyonları için halka açık sunucusu. Yalnız 18 Aralık 2026 M7,1'de komşularıyla aynı hareketi yazan ve gürültüsü olağan istasyonları aşmayanlar alınır
SERVERS = [
    {"name": "earthscope", "host": "rtserve.earthscope.org", "proto": 3},
    {"name": "geofon", "host": "geofon.gfz.de", "proto": 4},
    {"name": "niggg", "host": "195.96.231.100", "proto": 3, "single": True, "only": r"TU\..*|BS\.PLD|H[ALT]\..*|RO\.(BAIL|COPA|GZR|HERR|LOT|PUNG|VLAD)"},
    {"name": "snac", "host": "snac.gein.noa.gr", "proto": 3, "single": True, "only": r"AM\.(RGF1A|RE950|RTBBF|RC574|R4EB6|R4F38|RG7FF|R62B3|RC057|RG730|R9D86|R1822|R4C5A|R58B0|R729D|R1784)|HL\.SAVRV"},
]
# Açık dalga formu arşivleri (yaklaşık 5 dk geriden gelir); networks: taranan ağlar, lag: verinin arşive düşme gecikmesi (s), batch: istek başına istasyon,
# lines: aynı anda açık istek, first: motor açılırken arşivin güncel ucundan ne kadar geriye bakılacağı (s; bir tur ve bir depremin çözümü kadar).
# pause: istekler arası (s; yazılmamışsa 1), birkaç istasyonluk sunucu sık yoklanmasın.
# KOERI her isteği 2 s, içindeki her kanalı 0,5–1 s bekletir (istenen süreden bağımsız) ve sırayla verir: üç bağlantı turu kısaltır, altısını birden reddeder.
# shortcut: orfeus'a (AFAD'ın açık istasyonları) veri 335 s'de bir topluca düşer, 28–363 s geridendir; en geç hâli beklenir. Canlı erişim alınınca SERVERS'a geçilir
ARCHIVES = {
    "koeri": {"url": "http://eida.koeri.boun.edu.tr/fdsnws", "networks": ["KO"], "lag": 300, "batch": 10, "lines": 3, "first": 600},
    "noa": {"url": "http://eida.gein.noa.gr/fdsnws", "networks": ["HL", "HT", "HA", "HP", "HI", "HC"], "lag": 300, "batch": 45, "lines": 1, "first": 420},
    "orfeus": {"url": "https://www.orfeus-eu.org/fdsnws", "networks": ["TU"], "lag": 365, "batch": 45, "lines": 1, "first": 420, "pause": 10},
    "niep": {"url": "https://eida-sc3.infp.ro/fdsnws", "networks": ["BS", "RO"], "lag": 280, "batch": 45, "lines": 1, "first": 420, "pause": 10},
    "gsi": {"url": "https://seis.gsi.gov.il/fdsnws", "networks": ["IS"], "lag": 60, "batch": 6, "lines": 1, "first": 240, "pause": 10},
}
# Yalnızca istasyon bilgisi alınan merkezler. Önce istasyonların sahipleri: Washington'daki kopyalar eskidir (GE.CSS'nin duyarlılığı orada 4 kat yüksek)
METADATA = {
    "geofon": "https://geofon.gfz.de/fdsnws", "ingv": "http://webservices.ingv.it/fdsnws", "resif": "https://ws.resif.fr/fdsnws",
    "snac": "http://snac.gein.noa.gr:8080/fdsnws", "earthscope": "https://service.earthscope.org/fdsnws",
}
# Üst verisi hiçbir merkezde olmayan AFAD istasyonları (enlem, boylam, yükseklik; ISC kayıt defterinden). Cihazları AFAD'ın öteki geniş bantlılarıyla aynı sayılır, okyanus gürültüsü bunu doğrular
UNLISTED = {"TU.ELBA": (41.1469, 28.4307, 331), "TU.BAYC": (39.7413, 26.5469, 349), "TU.KAND": (41.0943, 30.1922, 75)}

# ---- Yayımlanan bilgisi yanlış ya da kendisi bozuk istasyonlar ----
# Ölçü: üç uzak deprem (18 Aralık 2026 Hokkaido M7,1; 30 Kasım Aleut M7,4; 28 Kasım Kamçatka M6,7). Böyle bir depremin 8–30 s'lik dalgası birkaç yüz km içinde her yerde aynıdır:
# istasyon komşularından ne kadar ayrılıyorsa o kadar yanlıştır. Kısa periyotlu ve ivmeölçerli istasyonlar aynı yerdeki ikinci algılayıcıyla ve kendi depremlerimizle karşılaştırıldı.
# Varış zamanı kullanılır, genliği kullanılmaz: bir yatayı ölü (BS, EVR, HORT, BLCB, LKR), sayımı kaymış (SALP), düşeyi sıkışık (KAND), yalnız yüksek frekansa duyarlı (AM), ivmeye duyarlı deniz dibi (IM)
TIMING_ONLY = {"BS.RAZG", "BS.TRAN", "GE.SALP", "HL.EVR", "HT.HORT", "KO.BLCB", "HL.LKR", "KO.VRTB", "TU.KAND", "AM.RG730", "AM.R9D86", "AM.R729D", "AM.R1784", "IM.CY201", "IM.CY302", "IM.CY501", "IM.CY602",
               "HC.CHAN", "HC.IPPL", "HC.KNSS", "HC.KOSP", "HC.STIA", "HC.THNO", "RO.ISR", "RO.MTUR", "RO.ZIMR", "IS.BLGI"}
# Yayımlanan duyarlılık bu katla çarpılır: istasyon.bant → kat ya da (düşey, kuzey, doğu); eksi, ters bağlı demektir
GAIN = {
    "TU.ANDN.HH": 2, "TU.AYDN.HH": 2.5, "KO.KULU.HH": 0.31, "HT.KNT.HH": 2.8, "HL.NISR.HH": 2.5, "HL.LKR.HN": 0.28, "GE.ARPR.SH": 0.6, "GE.THERA.HH": (1, 0.57, 1), "BS.DIM.HH": (0.52, 0.31, -0.44),
    "GO.CHRK.HN": 0.5, "GO.DALI.HN": 0.5, "GO.KHRT.HN": 0.5, "GO.TRLT.HN": 0.5, "AB.TOVZ.HN": 0.5,
    "HC.THNO.HH": (-1, 1, 1), "RO.NEHR.HH": 0.16, "RO.EFOR.HH": (0.53, 1, 1), "RO.CHLR.HH": 0.55,
}
# Hız kanalı diye yayımlanan ivmeölçerler: sayım/(m/s²)
ACCEL = {"A0.BVR3": 3.7e5, "A0.EGV3": 3.4e5}
# Yatayları yayımlanandan bu kadar saat yönünde dönük duran hızölçerler (derece)
TURN = {"KO.SLVT": -62, "KO.KARA": 180, "KO.BLVD": 47, "KO.NMR5": 34, "KO.SHUT": -54, "KO.FETY": -56, "KO.GEDZ": 45, "KO.KULA": -33, "KO.BODT": -30, "KO.RSDY": -29, "KO.TVSB": 24,
        "HA.KARY": -146, "HA.PRDM": -101, "HA.ACOR": 58, "HA.KALE": 60, "HT.RTZL": -24, "RO.ICOR": 26, "RO.VOIR": 46}
# Tepki dosyası yanlış sensörü anlatan istasyonların gerçek köşe periyodu (s)
CORNER = {"HA.ALIO": 10, "HA.ELEO": 10, "HA.PRDM": 10, "HA.PSAH": 10, "HA.THIV": 10, "HA.MDRA": 25, "KO.AYVL": 1, "KO.CAYL": 1, "KO.POLA": 1, "KO.SINE": 1, "RO.CVD1": 1}
# Hiç kullanılmayanlar (istasyon ya da istasyon.bant): sinyal vermeyen algılayıcılar; ikinci satırdakilerin saati 1,5 ile 31 s arasında yanlış
BROKEN = {"BS.JMB", "BS.LOZB", "BS.PLVB", "BS.YUND", "AB.TELL", "AB.MV02", "AB.MV03", "KO.YALI", "HA.SNT1", "HL.LIA.HH", "KO.KRBG.HN", "BS.KALB.HN",
          "AB.SUMQ", "HT.NEST", "HL.AGXA", "HL.OREA", "HL.PSRA", "HL.SMHA", "HL.TNSA", "HI.NAX1", "HI.PAT5", "HI.GOR1", "KO.CANM", "KO.KOUK",
          "AM.R7C7B", "AM.RAC91", "AM.R1C6C", "AM.R9AC0", "HC.GVDS", "HC.KNDR", "RO.LEHL", "RO.TSMN", "RO.TSSL"}
