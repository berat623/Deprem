# SİSMAR Android APK derleyicisi (sıfır Gradle, sıfır harici kütüphane, ultra hafif, tüm telefonlar uyumlu)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$appDir = $PSScriptRoot
$buildDir = Join-Path $appDir "build"

$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { Join-Path $env:LOCALAPPDATA "Android\Sdk" }
$bt = Join-Path $sdk "build-tools\34.0.0"
$androidJar = Join-Path $sdk "platforms\android-34\android.jar"
$aapt2 = Join-Path $bt "aapt2.exe"
$d8 = Join-Path $bt "d8.bat"
$zipalign = Join-Path $bt "zipalign.exe"
$apksigner = Join-Path $bt "apksigner.bat"

if (!(Test-Path $androidJar)) { throw "android-34 bulunamadı: $androidJar" }
if (!(Test-Path $aapt2)) { throw "build-tools 34.0.0 bulunamadı: $bt" }

$py = Join-Path $root ".venv\Scripts\python.exe"
if (!(Test-Path $py)) { $py = "python" }

# 1. İkonları proje logosundan (deprem/web/logo.svg) üret
Write-Host "[1/6] İkonlar üretiliyor (Android adaptive/monochrome/legacy + iOS 1024px)..."
& $py (Join-Path $appDir "ikon.py")
if ($LASTEXITCODE -ne 0) { throw "ikon.py başarısız" }

# 2. Tek gömülü HTML paketini üret (Android + iOS birebir aynı, sıfır ters eğik çizgi, sıfır ES-module WebView hatası)
if (Test-Path $buildDir) { Remove-Item -Recurse -Force $buildDir }
New-Item -ItemType Directory -Force -Path (Join-Path $buildDir "res_flat"), (Join-Path $buildDir "gen"), (Join-Path $buildDir "classes"), (Join-Path $buildDir "dex") | Out-Null

Write-Host "[2/6] SİSMAR tek-dosya mobil arayüzü paketleniyor (esbuild)..."
$appHtml = Join-Path $buildDir "sismar_app.html"
& node (Join-Path $appDir "ios\pack_ios_web.mjs") $appHtml
if ($LASTEXITCODE -ne 0) { throw "pack_ios_web.mjs (Android) başarısız" }
& node (Join-Path $appDir "ios\pack_ios_web.mjs") (Join-Path $appDir "ios\Resources\sismar_ios.html")
if ($LASTEXITCODE -ne 0) { throw "pack_ios_web.mjs (iOS) başarısız" }

# 3. Android kaynaklarını derle (aapt2 compile & link — assetleri Windows ters eğik çizgi bugı olmaması için 5. adımda '/' ile ekliyoruz!)
Write-Host "[3/6] Android kaynakları derleniyor (aapt2)..."
$resDir = Join-Path $appDir "src\main\res"
$flatZip = Join-Path $buildDir "res_flat\resources.zip"
& $aapt2 compile --dir $resDir -o $flatZip
if ($LASTEXITCODE -ne 0) { throw "aapt2 compile başarısız" }

$baseApk = Join-Path $buildDir "base.apk"
$manifest = Join-Path $appDir "src\main\AndroidManifest.xml"
& $aapt2 link -I $androidJar --manifest $manifest --java (Join-Path $buildDir "gen") --min-sdk-version 24 --target-sdk-version 34 --auto-add-overlay -o $baseApk $flatZip
if ($LASTEXITCODE -ne 0) { throw "aapt2 link başarısız" }

# 4. Java kaynaklarını saf Java 8 bytecode olarak derle (Android 7.0..15 tam uyumlu)
Write-Host "[4/6] Java sınıfları derleniyor (javac -source 8 -target 8)..."
$javaFiles = @(
    Get-ChildItem -Recurse -Path (Join-Path $appDir "src\main\java") -Filter "*.java" | ForEach-Object { $_.FullName }
    Get-ChildItem -Recurse -Path (Join-Path $buildDir "gen") -Filter "*.java" | ForEach-Object { $_.FullName }
)
& javac -source 8 -target 8 -encoding UTF-8 -classpath $androidJar -d (Join-Path $buildDir "classes") @javaFiles
if ($LASTEXITCODE -ne 0) { throw "javac başarısız" }

# 5. DEX bytecode (d8 --release) üret ve classes.dex + assets/sismar_app.html dosyalarını ileri eğik çizgiyle (/) ekle
Write-Host "[5/6] DEX üretiliyor (d8 --release) ve paketleniyor..."
$classFiles = Get-ChildItem -Recurse -Path (Join-Path $buildDir "classes") -Filter "*.class" | ForEach-Object { $_.FullName }
& $d8 --release --min-api 24 --lib $androidJar --output (Join-Path $buildDir "dex") @classFiles
if ($LASTEXITCODE -ne 0) { throw "d8 başarısız" }

& $py -c "import zipfile, sys; z = zipfile.ZipFile(sys.argv[1], 'a', zipfile.ZIP_DEFLATED); z.write(sys.argv[2], 'classes.dex'); z.write(sys.argv[3], 'assets/sismar_app.html'); bad = [n for n in z.namelist() if chr(92) in n]; z.close(); assert not bad, f'Ters egik cizgi: {bad}'; print('    ZIP yol kontrolu temiz (0 ters egik cizgi)')" $baseApk (Join-Path $buildDir "dex\classes.dex") $appHtml
if ($LASTEXITCODE -ne 0) { throw "APK paketleme başarısız" }

# 6. Zipalign + APK imzalama (v1 + v2 + v3 — Samsung, Xiaomi, Huawei, Oppo, Pixel tüm Android 7..15 cihazlar!)
Write-Host "[6/6] Zipalign ve imzalama..."
$alignedApk = Join-Path $buildDir "aligned.apk"
& $zipalign -f -p 4 $baseApk $alignedApk
if ($LASTEXITCODE -ne 0) { throw "zipalign başarısız" }

$keystore = Join-Path $appDir "sismar-release.jks"
if (!(Test-Path $keystore)) {
    & keytool -genkeypair -v -keystore $keystore -storepass sismar2026 -keypass sismar2026 -alias sismar -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=SISMAR, O=SISMAR, L=Istanbul, C=TR"
    if ($LASTEXITCODE -ne 0) { throw "keytool başarısız" }
}

$outApk = Join-Path $appDir "sismar.apk"
& $apksigner sign --ks $keystore --ks-key-alias sismar --ks-pass pass:sismar2026 --key-pass pass:sismar2026 --min-sdk-version 21 --v1-signing-enabled true --v2-signing-enabled true --v3-signing-enabled true --out $outApk $alignedApk
if ($LASTEXITCODE -ne 0) { throw "apksigner başarısız" }

& $apksigner verify --verbose $outApk
if ($LASTEXITCODE -ne 0) { throw "apksigner verify başarısız" }

$kb = [math]::Round((Get-Item $outApk).Length / 1KB, 1)
Write-Host "`nHAZIR! APK: $outApk ($kb KB)" -ForegroundColor Green
