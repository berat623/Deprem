# SİSMAR: Sismoloji ve Deprem Araştırma Merkezi

**Site: <https://berat623.github.io/Deprem/>**

Türkiye ve yakın çevresi için bağımsız deprem çözümleme sistemi. Yalnızca ham sismograf kayıtlarını kullanır; AFAD, KOERI ya da EMSC'nin çözümlerinden hiçbir şey almaz. Konum, derinlik, büyüklük, şiddet ve fay düzlemi (doğrultu / eğim / kayma açısı) kendi hesabıdır.

**Resmî değildir.** Resmî bilgi: [AFAD](https://deprem.afad.gov.tr).

## Nasıl çalışır?

1. **Canlı katman.** 97 istasyon SeedLink ile saniyeler içinde gelir. Üç PhaseNet modeli P ve S dalgalarını okur, okumalar bölge genelinde aranan bir depremle eşleşince ilk çözüm ekrana düşer. Çözüm her saniye yeni verilerle iyileşir.
2. **Arşiv katmanı.** KOERI, Atina ve Bulgaristan'ın istasyonları ile AFAD'ın arşivi açık üç istasyonu (Andırın, Aydın, Eskişehir), toplam 340 kadar istasyon sürekli taranır; bu veriler 5–6 dakika geriden gelir, bir tur Atina'da 1, KOERI'de 1–2 dakika sürer. Küçük depremleri bu katman yakalar, büyüklerin konumunu ve fay düzlemini yakın istasyonlarla kesinleştirir. Tarama yalnızca düşey kayıtları alır. Bunlar bir depremden kuşkulandırır ama kanıt yetmezse, yakın istasyonların yatay kayıtları ayrıca istenir: S dalgası varsa deprem yayımlanır, yoksa kuşku düşer.
3. **İkinci tarama.** Arşiv, 45 dakikadan eski kayıtlarla boş zamanda bir kez daha okunur. Bu kez her yirmi dakikaya bütün istasyonların kaydı bir aradayken bakılır; kaydı geciken ya da motor kapalıyken geçen depremler böyle bulunup listeye eklenir. Motor durursa kaldığı yerden sürer, en çok üç gün geriye gider. Büyük bir deprem sürerken bekler.

| Hesap | Yöntem |
|---|---|
| Konum ve derinlik | Katmanlı yer modeliyle seyahat süreleri, aykırı okumaya dayanıklı ızgara araması, hata elipsi. Yer modeli, istasyonların kaynağın bölgesine göre gecikmesi ve yörelerin derinlik dağılımı, ISC bültenindeki 1,16 milyon varış okumasından bu proje için çözüldü; motor bunları her yeni depremle günceller. Yakınında istasyon olmayan depremin derinliğini, çözülebildiyse moment tensörü bağlar |
| Büyüklük | İlk saniyelerde P dalgasından ML, S gelince Türkiye'nin azalım bağıntısı ve istasyon düzeltmeleriyle Wood-Anderson ML, 3,4 ve üzerinde moment tensöründen Mw |
| Fay düzlemi | 3,0 ve üzerinde dalga biçimi uydurmasıyla moment tensörü. Moment tensörü yetmezse olası bütün düzlemler taranır; ilk hareket yönleriyle dalga biçimleri birlikte değerlendirilir, beklenen hatası büyük olan çözüm yayımlanmaz. Yönü, bu iş için eğitilmiş ayrı bir yapay zekâ modeli (EquiPol) okur ve emin olmadığını okunmamış sayar |
| Art arda depremler | Aynı yerde birkaç saniye arayla olan iki depremin dalgaları birbirine benzer; motor ikinci depremi kaydın kendi kendisiyle benzerliğinden ayırır |
| İki istasyonlu depremler | Yalnız iki istasyonda açık görülen küçük deprem, P ve S varışları aynı yerdeki eski bir depreminkiyle yarım saniye içinde örtüşüyorsa yayımlanır |
| Şiddet | İstasyonlarda ölçülen ivme ve hız, yerleşimler için uzaklık azalım bağıntısı |

### Analiz raporu

Büyüklüğü 3,0 ve üzerinde olan, fay düzlemi de çözülen her deprem için buluttaki motor kendiliğinden bir PDF raporu hazırlar. Rapor hazır olunca listede depremin yanında küçük PDF simgesi çıkar. İçinde konum ve niteliği, istasyon okumaları, dalga kayıtları, çevredeki depremler, şiddet dağılımı, bölgenin tektoniği, geçmiş depremleri, odak mekanizması ve haritaları bulunur. Çözüm düzeldikçe ve artçılar geldikçe en sık 10 dakikada bir yenilenir. Çözümü kaybolan ya da 3,0'ın altına inen depremin raporu bir sonraki yenilemede kalkar. En yeni 400 rapor ile 5,0 ve üzeri depremlerin bütün raporları saklanır.

## Motor nerede çalışır?

Site GitHub Pages'te durur ve hep açıktır; GitHub yalnızca sayfayı barındırır. Depremi çözen motor üç yerde çalışabilir:

| Motor | Ne zaman çalışır | Kurulum |
|---|---|---|
| Cloudflare'in ücretsiz planında ([bulut/](bulut)) | 7/24, bilgisayarınız kapalıyken de; **site bu motora bağlıdır** ([durumu](https://deprem.berat623.workers.dev/healthz)) | [Bir kez kurulur](#724-ücretsiz-motor) |
| Siteyi açanın tarayıcısında | Buluttaki motora ulaşılamazsa önerilir; sayfa açık kaldıkça | Gerekmez |
| Kendi bilgisayarınızda ya da sunucunuzda (Python) | Bilgisayar açık kaldıkça | [Aşağıda](#python-motoru) |

İlk ikisi aynı JavaScript motorudur ([deprem/web/motor/](deprem/web/motor)). Python motoru onun önceki sürümüdür: yeni yer modeli, istasyonların büyüklük düzeltmeleri, art arda depremlerin ayrımı, ilk hareketlerle dalga biçimlerini birlikte kullanan fay düzlemi ve PDF raporu onda yoktur. Yapay zekâ seçiciyi her saniye değil, ön tetikleyicinin sinyal gördüğü ve dalganın beklendiği yerlerde çalıştırır; ücretsiz planın işlemci ve bellek sınırına böyle sığar. Tarayıcıdaki motor yalnız 56 canlı istasyonu dinler: tarayıcılar KOERI ve Atina arşivlerine erişemez.

Cloudflare'deki motora ulaşılamazsa sayfa bunu yazar ve tarayıcıdakini önerir; bağlantı gelince kendiliğinden ona döner.

## 7/24 ücretsiz motor

Bu deponun motoru kuruludur ve çalışır. Kendi kopyanız için ücretsiz bir [Cloudflare hesabı](https://dash.cloudflare.com/sign-up) ve bilgisayarda [Node.js](https://nodejs.org) gerekir.

1. Oturum açın (tarayıcıda izin sayfası açılır):

   ```powershell
   npx wrangler@4 login
   ```

2. Motoru yükleyin. İlk seferde `workers.dev` adınızı sorar; bu ad herkese görünür, e-posta adresinizi yazmayın. Komut, motorun adresini yazar (`https://deprem.HESABINIZ.workers.dev`); adres birkaç dakika içinde açılır:

   ```powershell
   npx wrangler@4 deploy --cwd bulut
   ```

3. Motorun çalıştığını dışarıdan sınayın (canlı veri, arşivler, sayfa bağlantısı):

   ```powershell
   node bulut/dene.mjs https://deprem.HESABINIZ.workers.dev
   ```

4. İkinci adresi açın. Türkiye'de bazı internet sağlayıcılarının `workers.dev` ([örnek](https://github.com/gavalkadir2-tech/calcut/pull/40)), bazılarının `pages.dev` ([örnek](https://github.com/tasdeleno/CVReviewer/pull/2)) adreslerini engellediği bildirildi; sayfa ikisini sırayla dener:

   ```powershell
   npx wrangler@4 pages project create deprem-motor --production-branch main
   ```

   ```powershell
   npx wrangler@4 pages deploy --cwd bulut/ayna --branch main
   ```

5. Siteyi motora bağlayın (komutların yazdığı adreslerle, sonlarında `/`, aralarında boşluk):

   ```powershell
   gh variable set MOTOR_URL --body "https://deprem.HESABINIZ.workers.dev/ https://deprem-motor.pages.dev/"
   ```

   ```powershell
   gh workflow run site.yml
   ```

Motorda bir değişiklik yapınca 2. adımı yineleyin. Günlük için Cloudflare panelinde motorun **Observability** sayfasındaki olaylara bakın; `wrangler tail` ve paneldeki canlı izleme motoru birkaç dakika içinde yeniden başlatır. Kapatmak için `npx wrangler@4 delete --cwd bulut`.

Ücretsiz planın [günlük sınırları](https://developers.cloudflare.com/durable-objects/platform/pricing/) motora yeter: sürekli açık kalması 13.000 GB-saniyenin 11.059'unu, kendi uyanışları 100.000 isteğin yaklaşık 19.000'ini kullanır. Motor bu payı kendine ayırır, kalanı ziyaretçilere verir: günde yaklaşık 75.000 istek, aynı anda en çok 2.000 açık sayfa ([kota.js](bulut/src/kota.js)). Ziyaretçi bunu aşarsa liste Cloudflare'in önbelleğinden, o da olmazsa sitenin yarım saatte bir yenilenen kopyasından (`son.json`) gösterilir; motor depremleri çözmeyi sürdürür. GitHub, altmış gün hiç değişiklik yapılmayan depolarda zamanlanmış işleri kapatır; kopya yenilenmiyorsa deponun **Actions** sayfasından yeniden açın. EarthScope'un SeedLink kapısı kapanırsa motor aynı sunucunun WebSocket'li kapısına geçer. Gelen her 20 ileti bir istek sayılabildiğinden oradan yalnız düşey kanallar, günde en çok 1,3 milyon ileti (65.000 istek) alınır. Etkin bir deprem diske gittikçe seyrek yazılır, son hâli bellekten sunulur: 2.000 artçılı bir gün, 100.000 satırlık yazma sınırının yaklaşık yarısını kullanır. Yer 1 GB'dır; dolmaya yaklaşınca 4,0'dan küçük en eski depremlerin dalga çizimleri silinir. Motor açılalı yazılan ve okunan satırlar ile kaplanan yer (MB), [durum adresinde](https://deprem.berat623.workers.dev/healthz) `usage` altında görülür. Sınır aşılırsa para istenmez, motor 03.00'e (00.00 UTC) kadar durur.

### X'te (Twitter) paylaşım

Motor, M 2.0 ve üzeri depremi büyüklüğü oturur oturmaz X'te paylaşır, geri çekilen deprem için düzeltme yazar. Büyük bir artçı dizisinde ücretsiz pay bitmesin diye sınır 3.0'a, sonra 4.0'a çıkar ([paylas.js](bulut/src/paylas.js)). X'in kendi arayüzü ücretli olduğundan gönderiler [Buffer](https://buffer.com)'ın ücretsiz hesabından gider.

1. Buffer'da hesap açıp X hesabınızı bağlayın, [API sayfasında](https://publish.buffer.com/settings/api) bir anahtar oluşturun.
2. Anahtarı motora verin (komut sorunca yapıştırın):

   ```powershell
   npx wrangler@4 secret put BUFFER_KEY --cwd bulut
   ```

İlk bağlantıda bir kez açılış gönderisi atılır. Motorun `healthz` yanıtındaki `share` alanı bağlantının durumunu ve son gönderinin zamanını gösterir. Durdurmak için `npx wrangler@4 secret delete BUFFER_KEY --cwd bulut`.

Motor `main` dalına her gönderimde Cloudflare'in çalışma ortamında gerçek canlı veriyle [denenir](.github/workflows/bulut.yml).

## Python motoru

### Bu bilgisayarda

Python 3.12 gerekir.

```powershell
py -3.12 -m venv .venv
```

```powershell
.venv\Scripts\python -m pip install -r requirements.txt
```

```powershell
.venv\Scripts\python -X utf8 -m deprem
```

Site `http://localhost:8000` adresinde açılır.

Yayındaki siteyi buradan beslemek için [baslat.cmd](baslat.cmd) dosyasına çift tıklayın; durdurmak için açılan pencereyi kapatın. [GitHub CLI](https://cli.github.com) kurulu ve `gh auth login` ile oturum açılmış olmalıdır. Motor çözdüğü depremi bu deponun `veri` dalına yazar ve [ntfy.sh](https://ntfy.sh) üzerinden açık sayfalara haber verir. Site bu dalı yalnız `MOTOR_URL` tanımlı değilken okur. Bilgisayar uyursa ya da dizüstünün kapağı kapanırsa motor durur.

### Kendi sunucunuzda

Ubuntu 24.04, 2 çekirdek ve 4 GB bellek yeter; x86 ve ARM üzerinde [baştan sona denenir](.github/workflows/sunucu.yml).

1. Sunucuda şu komutu çalıştırın:

   ```bash
   curl -fsSL https://raw.githubusercontent.com/berat623/Deprem/main/kur.sh | sudo bash
   ```

2. Kurulum `ssh-ed25519` ile başlayan bir satır gösterip bekler. Satırı deponun [anahtar ekleme sayfasına](https://github.com/berat623/Deprem/settings/keys/new) yapıştırın, **Allow write access** kutusunu işaretleyip ekleyin. Bu anahtar yalnız bu depoya yazabilir ve sunucudan çıkmaz.

Kurulum kendiliğinden sürer, canlı veri akmaya başlayınca biter. Sunucu yeniden başlarsa ya da motor takılırsa motor kendiliğinden açılır. Güncellemek için aynı komutu yeniden çalıştırın.

- **Günlük:** `cd /opt/deprem && sudo docker compose logs -f deprem`
- **Durdurma:** `cd /opt/deprem && sudo docker compose down`

Aynı anda birden çok Python motoru çalışırsa siteye en son başlatılan yazar. Öbürü bekler; yazan motor susarsa 7–14 dakika içinde yerini alır.

Siteyi sunucuda kendi alan adınızla barındırmak isterseniz **A kaydını** sunucunun IP adresine yöneltin, 80 ve 443 kapılarını açın, sonra:

```bash
cd /opt/deprem
printf 'COMPOSE_PROFILES=site\nSITE=deprem.ornek.com\n' | sudo tee .env
sudo docker compose up -d
```

HTTPS sertifikasını Caddy kendisi alır ve yeniler. `https://alanadiniz/healthz`, canlı veri 5 dakikadan eskiyse 503 döndürür.

## Ayarlar

Python motorunun ortam değişkenleri:

| Değişken | Anlamı | Varsayılan |
|---|---|---|
| `SITE` | Kendi alan adınız (yalnız sunucuda, isteğe bağlı) | – |
| `TILE_URL` | Harita döşemesi adresi, ör. `https://.../{z}/{x}/{y}.png` | OpenStreetMap |
| `DEPREM_DATA` | Veritabanı klasörü | `veri/` |
| `PORT` | Kapı | 8000 |
| `DEPREM_GITHUB` | Çözümlerin gönderileceği depo, ör. `kullanici/Depo` | kapalı (sunucuda `berat623/Deprem`) |
| `PICKER_THREADS` | Dalga seçicinin iş parçacığı sayısı | 2 |

OpenStreetMap'in kendi döşeme sunucusu yalnızca hafif kullanım içindir. Ziyaretçi sayısı artınca `.env` dosyasında `TILE_URL` ile başka bir sağlayıcı verin.

## Daha hızlı ve daha duyarlı yapmak

Hızı belirleyen, canlı veri veren istasyon sayısıdır: 97 canlı istasyonun yalnızca 15'i Türkiye'dedir. KOERI ya da AFAD'dan canlı SeedLink erişimi alınırsa:

1. [deprem/config.py](deprem/config.py) içindeki `SERVERS` listesine sunucuyu ekleyin: `{"name": "koeri", "host": "...", "proto": 3}`
2. İstasyon listesini yenileyin: `python -m deprem.stations`
3. Yeniden başlatın.

Raspberry Shake'in kendi ağı bu yüzden yok: herkese açık verileri [30 dakika geriden gelir](https://manual.raspberryshake.org/fdsn.html), anlık akışları ücretlidir ve [lisansları](https://raspberryshake.org/license/) verinin başka bir sisteme bağlanmasına izin vermez. İzin alınırsa ya da kendi cihazınız varsa aynı yoldan eklenir; istasyon bilgisi için aynı dosyadaki `METADATA` listesine `https://data.raspberryshake.org/fdsnws` da yazılır. Kullanılan 11 okul istasyonu (`AM`) aynı marka aygıttır, ama verisini Atina Ulusal Gözlemevi [kendi açık sunucusundan](https://snac.gein.noa.gr/seismolab_net/) yayımlar.

## Doğruluk ve sınırlar

Aralık 2026 depremlerinin ham kayıtlarıyla ölçüldü.

| Deprem | İlk çözüm | Yakın istasyonlar gelince konum farkı | Büyüklük (yayımlanan) | Fay düzlemi |
|---|---|---|---|---|
| Van M5,4 | 41 sn | 2 km | 5,3 (5,4) | NEIC'ten 4° farklı |
| Van M5,7 | 44 sn | – | 5,6 (5,7) | GCMT'den 32° farklı (yalnız canlı istasyonlar) |
| Elazığ M4,7 | 89 sn | 1 km | 4,7 (4,4–4,7) | – |
| Sındırgı M4,0 | 44 sn | 2 km | 3,8 (4,0) | AFAD'ınkinden belirgin farklı |
| Muradiye M3,1 (canlı yakalandı) | 416 sn | 2 km | 3,0 (3,1) | – |

- Aralık 2026'da AFAD'ın ve Kandilli'nin de çözdüğü 152 depremde motorun AFAD'dan farkının ortancası derinlikte 2,6 km, konumda 3,0 km'dir. Aynı depremlerde Kandilli'nin AFAD'dan farkı 2,9 km ve 3,9 km'dir. Büyüklük farkının standart sapması 0,20'dir (Kandilli ile AFAD arasında 0,19).
- Yakın istasyonların ham kayıtlarından yeniden ölçülen 43 küçük depremde (M0,5–1,6) büyüklük farkının ortalaması 0,04, standart sapması 0,25'tir.
- Atina Ulusal Gözlemevi (NOA) uzmanlarının çözdüğü 30 Ege depreminde konum farkının ortancası 1,6 km, büyüklük farkı ortalama 0,01 ± 0,20'dir. Motorun derinlikleri ortalama 3,6 km daha sığdır; tam üzerinde istasyon bulunan 13 depremde P ile S dalgası arasındaki süre motorun derinliğini destekler (ortanca fark 0,9 km, NOA'nınkinde 2,5 km).
- İlk çözüm genellikle depremden 30–90 saniye sonra gelir. Bu süre dalganın en yakın dört canlı istasyona varmasıdır, hesap bir saniyeden kısa sürer.
- Canlı istasyonların uzak olduğu yerlerde (Van gibi) ilk konum 20–30 km kayabilir; 6–8 dakika sonra gelen yakın istasyonlarla düzelir.
- Canlı ağın seçemediği küçük depremler 6–8 dakika sonra görünür.
- Bulut motoru, Python motorunun bulduğu 29 küçük depremin (M1,0–3,0) 26'sını aynı kayıtlardan buldu; konum farkının ortancası 0,6 km. Kaçırdığı üçünde dalga gürültü düzeyindeydi ya da konum çok belirsizdi.
- Her deprem yakalanamaz. AFAD'ın 1.100'ü aşkın istasyonundan yalnız altısının verisine dışarıdan ulaşılır (üçü ORFEUS arşivinde, Çatalca, Kandıra ve Bayramiç ise Bulgaristan'ın veri alışverişi sunucusunda); çok küçük depremler ve büyük bir depremin hemen ardındaki artçılar kaçabilir.
- 24–26 Aralık 2026'da, M1,5 ve üzerinde, Kandilli listesindeki 166 depremin 145'i (%87), AFAD listesindeki 144 depremin 118'i (%82) ilk geçişte bulunmuştu. Kaçanların çoğu yalnız bir ya da iki açık istasyonda seçilen küçük depremlerdir. İkinci tarama, denendiği bir saatlik kayıtta bunlardan üçünü daha buldu.
- 6 Şubat 2023'ün iki büyük depremi, o günün kayıtlarıyla motora oynatıldı. M7,8 85 saniyede listeye girdi ve 113. saniyede 7,8 oldu; M7,5 74 saniyede girdi ve 94. saniyede 7,5 oldu. Fay düzlemleri USGS'ninkinden 23° ve 41° farklıdır. İlk dakikaların büyük artçılarından üçü bulundu; M7,5'in iki dakika ardındaki 6,0 onun dalgaları içinde kaldı, kaçtı. Yüzlerce kilometrelik kırık tek nokta sayıldığından böyle bir depremde kırığın uçlarındaki şiddet düşük hesaplanır.
- Fay düzlemi AFAD, Kandilli ve yabancı kurumlarca da çözülmüş 15 Türkiye depremi (M3,5–5,4), gerçek gürültüyle küçültülerek denendi. Büyüklük 3,5 olunca 11'inin düzlemi gösterilebildi (ortanca fark 17°), 3,2 olunca 8'inin (23°), 3,0 olunca 3'ünün. İlk hareket yönünü okuyan model, 3,2 büyüklüğünde okuduğu yönlerin %75'ini doğru bildi; eski kuralda bu %62 idi.
- Yanlış bir çözüm yayımlanırsa motor sonraki verilerle onu geri çeker. "Kalite D" zayıf çözüm demektir.
- Şiddet değerleri bir zemin haritası içermez; yumuşak zeminde bir derece yüksek olabilir.

## Bakım

- İstasyon listesi: `python -m deprem.stations` (birkaç ayda bir; yeni açılan ve kapanan istasyonlar için)
- Yerleşim adları: GeoNames'ten `TR.zip`, `cities500.zip`, `admin1CodesASCII.txt` indirip `python -m deprem.places TR.zip cities500.zip admin1CodesASCII.txt`
- Raporların haritaları, yazı tipi ve geçmiş depremleri: [bulut/rapor_veri.py](bulut/rapor_veri.py) dosyasının başında yazan verileri bir klasöre indirip `python bulut/rapor_veri.py KLASÖR` (`fonttools`, `pillow` ve `numpy` gerekir)
- Python testleri: `python -m pip install pytest pytest-asyncio obspy`, ardından `python -m pytest` (ObsPy yalnız bağımsız karşılaştırma içindir, motor kullanmaz)
- JavaScript testleri: `node --test tests/motor/*.test.mjs` (kurulum gerekmez)
- `deprem/web` klasöründeki bir değişiklik `main` dalına gönderilince site kendiliğinden güncellenir.

## Kaynaklar

Dalga biçimleri: Boğaziçi Üniversitesi Kandilli Rasathanesi (KOERI), Atina Ulusal Gözlemevi (NOA) ve okul ağı, Selanik'teki ITSAK ([HI](https://doi.org/10.7914/SN/HI)), AFAD ([TU](https://doi.org/10.7914/SN/TU), ORFEUS ve NIGGG üzerinden), Bulgaristan ulusal ağı ([BS](https://doi.org/10.7914/SN/BS), NIGGG ve NIEP üzerinden), GEOFON/GFZ, EarthScope ve veriyi paylaşan ağlar. Yer modeli, istasyon ve derinlik düzeltmeleri: International Seismological Centre (2026), On-line Bulletin, [doi:10.31905/D808B830](https://doi.org/10.31905/D808B830) (yalnız varış ve genlik okumaları). Dalga seçici: PhaseNet (Zhu ve Beroza), SeisBench ağırlıkları (INSTANCE, GEOFON, STEAD). İlk hareket yönü: [EquiPol](https://seisbench.gfz.de/mirror/models/v3/equipol/) (Kartseva, Münchmeyer, Gardonio, Helmstetter, Marsan ve Socquet), SeisBench "tepicc" ağırlıkları; [polar.bin](deprem/data/polar.bin) bunların sekiz bite sıkıştırılmış hâlidir. Yazı tipi: Poppins (SIL OFL 1.1). Harita: © OpenStreetMap katkıcıları (ODbL). Yer adları: GeoNames (CC BY 4.0).

Analiz raporları: kıyılar ve sınırlar Natural Earth, kabartma NOAA NCEI yükseklik mozaiği, 1900'den bu yana olan depremler USGS ANSS ComCat, daha eskileri NCEI/WDS önemli depremler veritabanı. Diri faylar: GEM Global Active Faults (Styron ve Pagani, 2020; [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)); `deprem/data/rapor.bin` içindeki sadeleştirilmiş fay çizgileri de aynı lisansla dağıtılır. Yazı tipi: Liberation Serif (SIL OFL 1.1), harf ölçüleri Times New Roman ile aynıdır.
