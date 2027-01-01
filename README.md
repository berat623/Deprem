# SİSMAR

Türkiye ve yakın çevresi için ham sismograf kayıtlarından otomatik deprem çözümleme sistemi.

Canlı site: https://berat623.github.io/Deprem/

Resmî kurum verisi değildir. Resmî bilgiler için AFAD'a bakabilirsiniz: https://deprem.afad.gov.tr

## Gereksinimler

- Node.js 20+
- Ücretsiz bir Cloudflare hesabı
- GitHub CLI (`gh`) (siteyi GitHub Pages'te yayınlamak için)

## Kurulum

Depoyu klonlayın:

```bash
git clone https://github.com/berat623/Deprem.git
cd Deprem
```

### 1. Cloudflare motorunu ayağa kaldırma

Cloudflare hesabınızla giriş yapın:

```bash
npx wrangler@4 login
```

Motoru yayınlayın:

```bash
npx wrangler@4 deploy --cwd bulut
```

Komut sonunda verilen Worker adresini (`https://deprem.<hesabiniz>.workers.dev/`) not edin. Motorun açıldığını doğrulamak için `/healthz` adresini kontrol edebilirsiniz.

### 2. Web arayüzünü GitHub Pages'e bağlama

Depo ayarlarında `MOTOR_URL` değişkenini Worker adresinizle tanımlayın (sonunda `/` olacak şekilde) ve yayın akışını çalıştırın:

```bash
gh variable set MOTOR_URL --body "https://deprem.<hesabiniz>.workers.dev/"
gh workflow run site.yml
```

`deprem/web/` altındaki değişiklikler `main` dalına gönderildiğinde site otomatik güncellenir.

### 3. Otomatik X paylaşımı (isteğe bağlı)

Büyüklüğü 4,0 ve üzeri depremleri Buffer üzerinden otomatik paylaşmak için Buffer API anahtarını Worker sırrı olarak ekleyin:

```bash
npx wrangler@4 secret put BUFFER_KEY --cwd bulut
```

Kapatmak için:

```bash
npx wrangler@4 secret delete BUFFER_KEY --cwd bulut
```

## Testler ve veri güncelleme

Motor ve arayüz testlerini çalıştırmak için:

```bash
node --test tests/motor/*.test.mjs
```

İstasyon listesini güncellemek için (Python 3.12 gerekir):

```bash
python -m deprem.stations
```

Yerleşim adları verisini yenilemek için GeoNames dosyalarıyla:

```bash
python -m deprem.places TR.zip cities500.zip admin1CodesASCII.txt
```
