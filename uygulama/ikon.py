"""Proje logosundan (deprem/web/logo.svg) tüm telefon markalarına (Samsung, Xiaomi, Huawei, Oppo, Pixel vb.)
tam uyumlu Android Adaptive Icon (safe-zone %62) + Monochrome + Legacy PNG mipmap'lerini üretir."""
import os
import shutil
import subprocess
import tempfile
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
SVG_PATH = ROOT / "deprem" / "web" / "logo.svg"
RES_DIR = ROOT / "uygulama" / "src" / "main" / "res"
PAPER = (0xEF, 0xDF, 0xC7, 255)
INK = (0x35, 0x1E, 0x13, 255)


def find_browser():
    candidates = [
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    ]
    for c in candidates:
        if os.path.isfile(c):
            return c
    for name in ("msedge", "chrome", "chromium"):
        p = shutil.which(name)
        if p:
            return p
    return None


def rasterize_logo_1024():
    """logo.svg'yi 1024x1024 saydam RGBA PNG olarak yüksek keskinlikle rasterize eder."""
    svg = SVG_PATH.read_text(encoding="utf-8")
    browser = find_browser()
    if not browser:
        raise RuntimeError("Edge/Chrome bulunamadı")
    with tempfile.TemporaryDirectory() as td:
        td_path = Path(td)
        html_path = td_path / "logo.html"
        png_path = td_path / "logo.png"
        # Saydam arka plan + tam 1024x1024 SVG
        html = (
            "<!doctype html><html><head><style>"
            "html,body{margin:0;padding:0;width:1024px;height:1024px;background:transparent;overflow:hidden;}"
            "svg{display:block;width:1024px;height:1024px;}"
            "</style></head><body>" + svg + "</body></html>"
        )
        html_path.write_text(html, encoding="utf-8")
        cmd = [
            browser,
            "--headless=new",
            "--disable-gpu",
            "--hide-scrollbars",
            "--default-background-color=00000000",
            "--window-size=1024,1024",
            f"--screenshot={png_path}",
            html_path.as_uri(),
        ]
        subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=30)
        img = Image.open(png_path).convert("RGBA")
        # Sadece alfa kanalından temiz maske çıkar (edge arka plan renginden bağımsız %100 kesin saydamlık)
        px = img.load()
        w, h = img.size
        # Eğer tarayıcı default beyaz/saydam döndürdüyse alfa kontrolü yap
        corner_a = px[0, 0][3]
        if corner_a == 255:
            # Beyaz zemin üzerine çizildiyse parlaklıktan pürüzsüz alfa çıkar
            out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
            opx = out.load()
            for y in range(h):
                for x in range(w):
                    r, g, b, _ = px[x, y]
                    # #351e13 (53,30,19) -> beyaz (255,255,255)
                    lum = (r + g + b) / 3.0
                    a = int(max(0, min(255, round((255.0 - lum) / (255.0 - 34.0) * 255.0))))
                    if a > 2:
                        opx[x, y] = (INK[0], INK[1], INK[2], a)
            return out
        return img


def make_adaptive(logo_rgba, size, scale=0.61, monochrome=False):
    """Adaptive icon 108dp canvas: logo tam ortada ve %61 güvenli daire içinde (tüm OEM maskelerinde kesilmez)."""
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = int(round(size * scale))
    src = logo_rgba
    if monochrome:
        r, g, b, a = logo_rgba.split()
        black = Image.new("L", logo_rgba.size, 0)
        src = Image.merge("RGBA", (black, black, black, a))
    resized = src.resize((d, d), Image.Resampling.LANCZOS)
    off = (size - d) // 2
    canvas.alpha_composite(resized, (off, off))
    return canvas


def make_legacy(logo_rgba, size, round_mask=False):
    """Android 7.0-7.1 ve eski başlatıcılar için pürüzsüz #efdfc7 zeminli logo."""
    bg = Image.new("RGBA", (size, size), PAPER)
    d = int(round(size * 0.84))
    resized = logo_rgba.resize((d, d), Image.Resampling.LANCZOS)
    off = (size - d) // 2
    bg.alpha_composite(resized, (off, off))

    # 4x süperörneklemeli yumuşak maske (yuvarlak ya da yuvarlatılmış kare)
    s4 = size * 4
    mask = Image.new("L", (s4, s4), 0)
    draw = ImageDraw.Draw(mask)
    pad = int(round(s4 * 0.04))
    if round_mask:
        draw.ellipse((pad, pad, s4 - pad, s4 - pad), fill=255)
    else:
        rad = int(round(s4 * 0.20))
        draw.rounded_rectangle((pad, pad, s4 - pad, s4 - pad), radius=rad, fill=255)
    mask = mask.resize((size, size), Image.Resampling.LANCZOS)
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.paste(bg, (0, 0), mask)
    return out


def main():
    logo = rasterize_logo_1024()
    densities = [
        ("mdpi", 108, 48),
        ("hdpi", 162, 72),
        ("xhdpi", 216, 96),
        ("xxhdpi", 324, 144),
        ("xxxhdpi", 432, 192),
    ]
    for name, fg_sz, leg_sz in densities:
        d = RES_DIR / f"mipmap-{name}"
        d.mkdir(parents=True, exist_ok=True)
        make_adaptive(logo, fg_sz, scale=0.61, monochrome=False).save(d / "ic_launcher_foreground.png", optimize=True)
        make_adaptive(logo, fg_sz, scale=0.61, monochrome=True).save(d / "ic_launcher_monochrome.png", optimize=True)
        make_legacy(logo, leg_sz, round_mask=False).save(d / "ic_launcher.png", optimize=True)
        make_legacy(logo, leg_sz, round_mask=True).save(d / "ic_launcher_round.png", optimize=True)
    # iOS 1024x1024 opaque RGB AppIcon (Apple AppIcon alpha kanalına izin vermez; #efdfc7 zemin + %84 güvenli alan)
    ios_dir = ROOT / "uygulama" / "ios" / "Resources" / "Assets.xcassets" / "AppIcon.appiconset"
    ios_dir.mkdir(parents=True, exist_ok=True)
    ios_bg = Image.new("RGBA", (1024, 1024), PAPER)
    ios_d = int(round(1024 * 0.84))
    ios_bg.alpha_composite(logo.resize((ios_d, ios_d), Image.Resampling.LANCZOS), ((1024 - ios_d) // 2, (1024 - ios_d) // 2))
    ios_bg.convert("RGB").save(ios_dir / "icon-1024.png", optimize=True)
    print(f"İkonlar üretildi: Android ({len(densities) * 4} PNG) + iOS (1024x1024 RGB)")


if __name__ == "__main__":
    main()
