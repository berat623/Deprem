#!/usr/bin/env bash
# Deprem motorunu bir Linux sunucuya kurar; yeniden çalıştırınca son sürüme günceller.
#   curl -fsSL https://raw.githubusercontent.com/berat623/Deprem/main/kur.sh | sudo bash
set -euo pipefail

kur() {
  export DEPREM_GITHUB=${DEPREM_GITHUB:-berat623/Deprem}
  local klasor=/opt/deprem
  [ "$(id -u)" = 0 ] || { echo "Yönetici yetkisi gerekiyor: komutu sudo ile çalıştırın."; exit 1; }
  [ "$(awk '/^MemTotal/ {print $2}' /proc/meminfo)" -gt 1700000 ] || { echo "Bu makinenin belleği yetmez, en az 2 GB gerekir. Oracle'da VM.Standard.A1.Flex (2 OCPU, 12 GB) seçin."; exit 1; }

  echo "== 1/4  Gerekli programlar"
  # yeni açılan sunucuda ilk dakikalarda otomatik güncelleme apt'yi kilitler
  for _ in 1 2 3 4 5; do
    while fuser -s /var/lib/dpkg/lock-frontend /var/lib/apt/lists/lock 2>/dev/null; do sleep 3; done
    { command -v git || { apt-get update -qq && apt-get install -qqy git; }; } >/dev/null && { command -v docker >/dev/null || curl -fsSL https://get.docker.com | sh; } && break
    sleep 10
  done

  echo "== 2/4  Motor hazırlanıyor (birkaç dakika sürer)"
  if [ -d "$klasor" ]; then git -C "$klasor" pull -q --ff-only; else git clone -q "https://github.com/$DEPREM_GITHUB" "$klasor"; fi
  cd "$klasor"
  docker compose build -q

  echo "== 3/4  GitHub izni"
  docker compose run --rm -T deprem python -m deprem.yayin

  echo "== 4/4  Motor başlatılıyor, canlı veri bekleniyor"
  docker compose up -d --wait --wait-timeout 400 || { docker compose logs --tail 40 deprem; echo "Motor canlı veriye ulaşamadı; yukarıdaki satırlar nedenini gösterir."; exit 1; }

  echo
  echo "Tamam. Motor bu sunucuda çalışıyor; sunucu yeniden başlasa da kendiliğinden açılır."
  echo "Site: https://${DEPREM_GITHUB%/*}.github.io/${DEPREM_GITHUB#*/}/"
  echo "Bilgisayarınızda açık bir \"Deprem motoru\" penceresi varsa kapatabilirsiniz."
}

kur </dev/null    # betik boruyla gelir: içindeki komutlar kalan satırlarını girdi sanmasın
