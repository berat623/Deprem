# Canlı Deprem

**Site: <https://berat623.github.io/Deprem/>**

Türkiye ve yakın çevresi için bağımsız deprem çözümleme sistemi. Yalnızca ham sismograf kayıtlarını kullanır; AFAD, KOERI ya da EMSC'nin çözümlerinden hiçbir şey almaz. Konum, derinlik, büyüklük, şiddet ve fay düzlemi (doğrultu / eğim / kayma açısı) kendi hesabıdır.

**Resmî değildir.** Resmî bilgi: [AFAD](https://deprem.afad.gov.tr).

## Nasıl çalışır?

1. **Canlı katman.** 72 istasyon SeedLink ile saniyeler içinde gelir. Üç PhaseNet modeli P ve S dalgalarını okur, okumalar bölge genelinde aranan bir depremle eşleşince ilk çözüm ekrana düşer. Çözüm her saniye yeni verilerle iyileşir.
2. **Arşiv katmanı.** KOERI ve Atina'nın yaklaşık 500 istasyonu 5 dakika geriden taranır. Küçük depremleri bu katman yakalar, büyüklerin konumunu ve fay düzlemini yakın istasyonlarla kesinleştirir. Tarama yalnızca düşey kayıtları alır. Bunlar bir depremden kuşkulandırır ama kanıt yetmezse, yakın istasyonların yatay kayıtları ayrıca istenir: S dalgası varsa deprem yayımlanır, yoksa kuşku düşer.

| Hesap | Yöntem |
|---|---|
| Konum ve derinlik | Katmanlı yer modeliyle seyahat süreleri, aykırı okumaya dayanıklı ızgara araması, hata elipsi |
| Büyüklük | İlk saniyelerde P dalgasından ML, S gelince Wood-Anderson ML, 3,4 ve üzerinde Mw |
| Fay düzlemi | İlk hareket yönü ve S/P oranı; 3,4 ve üzerinde dalga biçimi uydurmasıyla moment tensörü |
| Şiddet | İstasyonlarda ölçülen ivme ve hız, yerleşimler için uzaklık azalım bağıntısı |

## Bu bilgisayarda çalıştırma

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

## Yayındaki site

Site GitHub Pages'te durur ve hep açıktır. GitHub yalnızca sayfayı barındırır; hesabı yapan motor bir bilgisayarda ya da [sunucuda](#motoru-724-çalışan-bir-sunucuya-kurmak) çalışır. Motor çözdüğü depremi bu deponun `veri` dalına yazar ve [ntfy.sh](https://ntfy.sh) üzerinden açık sayfalara haber verir; deprem sayfaya birkaç saniyede düşer. ntfy.sh iletisi yalnız sürüm numarası taşır, veri hep bu depodan okunur. Günlük ileti sınırı dolarsa sayfalar en geç 5–6 dakikada bir kendileri yenilenir. Motor kapalıyken site açık kalır, "Motor şu an kapalı" yazar ve yeni deprem düşmez.

Motoru Windows'ta başlatmak için [baslat.cmd](baslat.cmd) dosyasına çift tıklayın; durdurmak için açılan pencereyi kapatın. Bilgisayarda [GitHub CLI](https://cli.github.com) kurulu ve `gh auth login` ile oturum açılmış olmalıdır. Motor çalıştıkça bilgisayar kendiliğinden uyumaz; elle uyutursanız ya da dizüstünün kapağını kapatırsanız motor durur.

`deprem/web` klasöründeki bir değişiklik `main` dalına gönderilince site kendiliğinden güncellenir.

## Motoru 7/24 çalışan bir sunucuya kurmak

Bilgisayarınız kapalıyken de yeni deprem düşmesi için motoru küçük bir Linux sunucuda çalıştırın. Site yine GitHub Pages'te durur; alan adı ya da dışarıya açık bir kapı gerekmez.

Gerekenler: Ubuntu 24.04, 2 çekirdek, 4 GB bellek. Kurulum x86 ve ARM işlemcili boş Ubuntu makinelerinde [baştan sona denenir](.github/workflows/sunucu.yml).

Oracle Cloud'un süresiz ücretsiz katmanı yeterlidir. [Hesabı açarken](https://signup.oraclecloud.com) ana bölge olarak **Germany Central (Frankfurt)** seçin: bölge sonradan değişmez, ücretsiz makine yalnız orada açılır ve Frankfurt'ta üç bölme (availability domain) vardır. Makineyi **Compute → Instances → Create instance** ile şöyle açın:

| Alan | Seçim |
|---|---|
| Shape | Ampere → `VM.Standard.A1.Flex`, 2 OCPU, 12 GB (ücretsiz sınır). Öbür ücretsiz seçenek `VM.Standard.E2.1.Micro` 1 GB belleklidir, motora yetmez |
| Image | Canonical Ubuntu 24.04 |
| Networking | Yeni sanal ağ ve genel alt ağ (public subnet), "Automatically assign public IPv4 address" açık |
| SSH keys | "Generate a key pair for me" → özel anahtarı indirin |

"Out of host capacity" hatası o an yer olmadığını söyler: başka bir bölme seçin ya da daha sonra yeniden deneyin. Bağlanmak için: `ssh -i İNDİRİLEN_ANAHTAR.key ubuntu@SUNUCU_IP`

1. Sunucuya bağlanıp şu komutu çalıştırın:

   ```bash
   curl -fsSL https://raw.githubusercontent.com/berat623/Deprem/main/kur.sh | sudo bash
   ```

2. Kurulum `ssh-ed25519` ile başlayan bir satır gösterip bekler. Satırı deponun [anahtar ekleme sayfasına](https://github.com/berat623/Deprem/settings/keys/new) yapıştırın, **Allow write access** kutusunu işaretleyip ekleyin. Bu anahtar yalnız bu depoya yazabilir ve sunucudan çıkmaz.

Kurulum kendiliğinden sürer, canlı veri akmaya başlayınca biter. Sitedeki geçmiş depremleri de alır. Sunucu yeniden başlarsa ya da motor takılırsa motor kendiliğinden açılır.

- **Güncelleme:** aynı komutu yeniden çalıştırın.
- **Günlük:** `cd /opt/deprem && sudo docker compose logs -f deprem`
- **Durdurma:** `cd /opt/deprem && sudo docker compose down`

Aynı anda birden çok motor çalışırsa siteye en son başlatılan yazar. Öbürü bekler; yazan motor susarsa 7–14 dakika içinde yerini alır.

### Siteyi kendi alan adınızda da barındırmak (isteğe bağlı)

Çözümler açık sayfalara GitHub'ı beklemeden gider. Alan adınızın **A kaydını** sunucunun IP adresine yöneltin, 80 ve 443 kapılarını açın, sonra:

```bash
cd /opt/deprem
printf 'COMPOSE_PROFILES=site\nSITE=deprem.ornek.com\n' | sudo tee .env
sudo docker compose up -d
```

HTTPS sertifikasını Caddy kendisi alır ve yeniler. `https://alanadiniz/healthz`, canlı veri 5 dakikadan eskiyse 503 döndürür; dışarıdan bir izleme hizmetine verilebilir.

## Ayarlar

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

Hızı belirleyen, canlı veri veren istasyon sayısıdır: 72 canlı istasyonun yalnızca 12 kadarı Türkiye'dedir. KOERI ya da AFAD'dan canlı SeedLink erişimi alınırsa:

1. [deprem/config.py](deprem/config.py) içindeki `SERVERS` listesine sunucuyu ekleyin: `{"name": "koeri", "host": "...", "proto": 3}`
2. İstasyon listesini yenileyin: `python -m deprem.stations`
3. Yeniden başlatın.

## Doğruluk ve sınırlar

Aralık 2026 depremlerinin ham kayıtlarıyla ölçüldü.

| Deprem | İlk çözüm | Yakın istasyonlar gelince konum farkı | Büyüklük (yayımlanan) | Fay düzlemi |
|---|---|---|---|---|
| Van M5,4 | 41 sn | 2 km | 5,3 (5,4) | NEIC'ten 4° farklı |
| Van M5,7 | 44 sn | – | 5,6 (5,7) | GCMT'den 32° farklı (yalnız canlı istasyonlar) |
| Elazığ M4,7 | 89 sn | 1 km | 4,7 (4,4–4,7) | – |
| Sındırgı M4,0 | 44 sn | 2 km | 3,8 (4,0) | AFAD'ınkinden belirgin farklı |
| Muradiye M3,1 (canlı yakalandı) | 416 sn | 2 km | 3,0 (3,1) | – |

- İlk çözüm genellikle depremden 30–90 saniye sonra gelir. Bu süre dalganın en yakın dört canlı istasyona varmasıdır, hesap bir saniyeden kısa sürer.
- Canlı istasyonların uzak olduğu yerlerde (Van gibi) ilk konum 20–30 km kayabilir; 6–8 dakika sonra gelen yakın istasyonlarla düzelir.
- Canlı ağın seçemediği küçük depremler 6–8 dakika sonra görünür.
- Her deprem yakalanamaz. AFAD'ın yaklaşık 1000 istasyonluk ağı dışarıya kapalıdır; çok küçük depremler ve büyük bir depremin hemen ardındaki artçılar kaçabilir.
- Yanlış bir çözüm yayımlanırsa motor sonraki verilerle onu geri çeker. "Kalite D" zayıf çözüm demektir.
- Şiddet değerleri bir zemin haritası içermez; yumuşak zeminde bir derece yüksek olabilir.

## Bakım

- İstasyon listesi: `python -m deprem.stations` (birkaç ayda bir; yeni açılan ve kapanan istasyonlar için)
- Yerleşim adları: GeoNames'ten `TR.zip`, `cities500.zip`, `admin1CodesASCII.txt` indirip `python -m deprem.places TR.zip cities500.zip admin1CodesASCII.txt`
- Testler: `python -m pip install pytest pytest-asyncio obspy`, ardından `python -m pytest` (ObsPy yalnız bağımsız karşılaştırma içindir, motor kullanmaz)

## Kaynaklar

Dalga biçimleri: Boğaziçi Üniversitesi Kandilli Rasathanesi (KOERI), Atina Ulusal Gözlemevi (NOA), GEOFON/GFZ, EarthScope ve veriyi paylaşan ağlar. Dalga seçici: PhaseNet (Zhu ve Beroza), SeisBench ağırlıkları (INSTANCE, GEOFON, STEAD). Harita: © OpenStreetMap katkıcıları (ODbL), Leaflet. Yer adları: GeoNames (CC BY 4.0).
