# SİSMAR Android APK derleyicisi (sıfır Gradle, sıfır harici kütüphane, ultra hafif ~250 KB APK)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$appDir = $PSScriptRoot
$buildDir = Join-Path $appDir "build"
$assetsWeb = Join-Path $buildDir "assets\web"
$assetsStatic = Join-Path $assetsWeb "static"
$assetsMotor = Join-Path $assetsStatic "motor"

$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { Join-Path $env:LOCALAPPDATA "Android\Sdk" }
$bt = Join-Path $sdk "build-tools\34.0.0"
$androidJar = Join-Path $sdk "platforms\android-34\android.jar"
$aapt2 = Join-Path $bt "aapt2.exe"
$d8 = Join-Path $bt "d8.bat"
$zipalign = Join-Path $bt "zipalign.exe"
$apksigner = Join-Path $bt "apksigner.bat"

if (!(Test-Path $androidJar)) { throw "android-34 bulunamadı: $androidJar" }
if (!(Test-Path $aapt2)) { throw "build-tools 34.0.0 bulunamadı: $bt" }

# 1. İkonları proje logosundan (deprem/web/logo.svg) üret
$py = Join-Path $root ".venv\Scripts\python.exe"
if (!(Test-Path $py)) { $py = "python" }
Write-Host "[1/6] İkonlar üretiliyor (adaptive + monochrome + legacy)..."
& $py (Join-Path $appDir "ikon.py")
if ($LASTEXITCODE -ne 0) { throw "ikon.py başarısız" }

# 2. Temiz derleme klasörü ve web varlıklarını (deprem/web + uygulama/web_ext) hazırla
if (Test-Path $buildDir) { Remove-Item -Recurse -Force $buildDir }
New-Item -ItemType Directory -Force -Path $assetsMotor, (Join-Path $buildDir "res_flat"), (Join-Path $buildDir "gen"), (Join-Path $buildDir "classes"), (Join-Path $buildDir "dex") | Out-Null

Write-Host "[2/6] SİSMAR web varlıkları paketleniyor ve sıkıştırılıyor..."
$webSrc = Join-Path $root "deprem\web"
foreach ($f in @("charts.js", "logo.svg", "icon.svg", "pdf.svg", "poppins-400.woff2", "poppins-400-ext.woff2", "poppins-600.woff2", "poppins-600-ext.woff2")) {
    Copy-Item (Join-Path $webSrc $f) (Join-Path $assetsStatic $f)
}
Copy-Item (Join-Path $webSrc "motor\store.js") (Join-Path $assetsMotor "store.js")
Copy-Item (Join-Path $webSrc "motor\geo.js") (Join-Path $assetsMotor "geo.js")
Copy-Item (Join-Path $appDir "web_ext\index.html") (Join-Path $assetsWeb "index.html")
foreach ($f in @("app.js", "detail.js", "map.js", "settings.js")) {
    Copy-Item (Join-Path $appDir "web_ext\$f") (Join-Path $assetsStatic $f)
}

# JS dosyalarını esbuild ile kayıpsız küçült (varsa)
$esbuildOk = $false
try {
    $jsList = Get-ChildItem -Recurse -Path $assetsStatic -Filter "*.js" | ForEach-Object { $_.FullName }
    & npx --yes esbuild @jsList --minify --target=es2020 --outdir=$assetsStatic --outbase=$assetsStatic --allow-overwrite 2>$null
    if ($LASTEXITCODE -eq 0) { $esbuildOk = $true }
} catch {}
Write-Host "    esbuild minify: $esbuildOk"

# 3. Android kaynaklarını (aapt2 compile & link) derle
Write-Host "[3/6] Android kaynakları derleniyor (aapt2)..."
$resDir = Join-Path $appDir "src\main\res"
$flatZip = Join-Path $buildDir "res_flat\resources.zip"
& $aapt2 compile --dir $resDir -o $flatZip
if ($LASTEXITCODE -ne 0) { throw "aapt2 compile başarısız" }

$baseApk = Join-Path $buildDir "base.apk"
$manifest = Join-Path $appDir "src\main\AndroidManifest.xml"
& $aapt2 link -I $androidJar --manifest $manifest -A (Join-Path $buildDir "assets") --java (Join-Path $buildDir "gen") --min-sdk-version 24 --target-sdk-version 34 --auto-add-overlay -o $baseApk $flatZip
if ($LASTEXITCODE -ne 0) { throw "aapt2 link başarısız" }

# 4. Java kaynaklarını (Android 7..15 uyumlu Java 11 bytecode) derle
Write-Host "[4/6] Java sınıfları derleniyor (javac)..."
$javaFiles = @(
    Get-ChildItem -Recurse -Path (Join-Path $appDir "src\main\java") -Filter "*.java" | ForEach-Object { $_.FullName }
    Get-ChildItem -Recurse -Path (Join-Path $buildDir "gen") -Filter "*.java" | ForEach-Object { $_.FullName }
)
& javac -source 11 -target 11 -encoding UTF-8 -classpath $androidJar -d (Join-Path $buildDir "classes") @javaFiles
if ($LASTEXITCODE -ne 0) { throw "javac başarısız" }

# 5. DEX bytecode (d8 --release) oluştur ve APK içine ekle
Write-Host "[5/6] DEX üretiliyor (d8 --release)..."
$classFiles = Get-ChildItem -Recurse -Path (Join-Path $buildDir "classes") -Filter "*.class" | ForEach-Object { $_.FullName }
& $d8 --release --min-api 24 --lib $androidJar --output (Join-Path $buildDir "dex") @classFiles
if ($LASTEXITCODE -ne 0) { throw "d8 başarısız" }

# classes.dex'i APK zip arşivine ekle
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::Open($baseApk, [System.IO.Compression.ZipArchiveMode]::Update)
try {
    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, (Join-Path $buildDir "dex\classes.dex"), "classes.dex", [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
} finally {
    $zip.Dispose()
}

# 6. Zipalign + APK imzalama (v1 + v2 + v3 şeması — Android 7..15 tüm markalar!)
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
& $apksigner sign --ks $keystore --ks-key-alias sismar --ks-pass pass:sismar2026 --key-pass pass:sismar2026 --v1-signing-enabled true --v2-signing-enabled true --v3-signing-enabled true --out $outApk $alignedApk
if ($LASTEXITCODE -ne 0) { throw "apksigner başarısız" }

& $apksigner verify --verbose $outApk
if ($LASTEXITCODE -ne 0) { throw "apksigner verify başarısız" }

$kb = [math]::Round((Get-Item $outApk).Length / 1KB, 1)
Write-Host "`nHAZIR! APK: $outApk ($kb KB)" -ForegroundColor Green
