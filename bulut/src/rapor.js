/* Otomatik analiz raporu (PDF). Cümleler ve çizelgeler çözümün değerlerinden kurulur; haritaları harita.js, bölge metinlerini bolge.js, dosyayı pdf.js hazırlar */
import { RAD, azimuth, dist } from "../../deprem/web/motor/geo.js";
import { mechanism, reported } from "../../deprem/web/motor/store.js";
import { GENERAL, SLAB, region } from "./bolge.js";
import { Chart, TONE, ball, capital, star, triangle, upper } from "./harita.js";
import { Pdf, unpack } from "./pdf.js";
export { reported };

/* deprem/data/rapor.bin'i açar (düzeni rapor_veri.py'de). Kabartmanın resimleri kopyalanmaz, yalnız çizgiler bellekte yer tutar */
export async function unzip(file) {
  const all = new Uint8Array(file), from = 4 + new DataView(file).getUint32(0, true), data = await new Response(new Response(all.subarray(4, from)).body.pipeThrough(new DecompressionStream("gzip"))).json(), { tiles } = data.relief;
  for (const k in tiles) tiles[k] = all.subarray(from + tiles[k][0], from + tiles[k][0] + tiles[k][1]);
  return data;
}

/* Raporun biçimi son değiştiği an (UTC): bundan önce hazırlanmış raporlar motor açılınca yenilenir */
export const FORMAT = Date.UTC(2026, 11, 26, 3, 30) / 1000;
const NAME = "SİSMAR: Sismoloji ve Deprem Araştırma Merkezi", YEAR = "2026", SITE = "https://berat623.github.io/Deprem/";      // logodaki ad ve yıl
const MONTHS = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"], WIND = ["kuzey", "kuzeydoğu", "doğu", "güneydoğu", "güney", "güneybatı", "batı", "kuzeybatı"];
const ROMAN = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"], HEAT = { 3: "#f5dc9c", 4: "#efbd64", 5: "#e3953f", 6: "#d26a2c", 7: "#b94423", 8: "#94281d", 9: "#6c1717", 10: "#470d12" };
const FELT = ["", "hissedilmez", "çok hafif", "hafif", "orta", "kuvvetli", "çok kuvvetli", "hasar yapabilir", "yıkıcı", "çok yıkıcı", "ağır yıkıcı"], GRADE = { A: "çok iyi", B: "iyi", C: "orta", D: "zayıf" };
const EFFECT = ["", "", "", "Yapıların içinde, özellikle üst katlarda hissedilir; asılı eşyalar hafifçe sallanır.", "Yapıların içinde çoğu kişi tarafından hissedilir; pencere, kapı ve tabaklar titrer.", "Hemen herkes tarafından hissedilir, uyuyanlar uyanır; dengesiz eşyalar devrilebilir.", "Herkes tarafından hissedilir; eşyalar yer değiştirir, sıvalarda çatlaklar oluşabilir.", "Ayakta durmak güçleşir; dayanımı düşük yapılarda belirgin hasar görülür.", "Dayanımı düşük yapılarda ağır hasar ve kısmi göçme görülür; bacalar ve duvarlar yıkılabilir.", "Mühendislik hizmeti almış yapılarda da önemli hasar oluşur; zeminde çatlaklar görülür.", "Yapıların büyük bölümü ağır hasar görür ya da yıkılır; heyelan ve zemin sıvılaşması yaygındır."];
const FAULT = ["Normal", "Ters", "Sağ yanal doğrultu atımlı", "Sol yanal doğrultu atımlı", "Sağ yanal, normal bileşenli", "Sağ yanal, ters bileşenli", "Sol yanal, normal bileşenli", "Sol yanal, ters bileşenli", "Dalma-batma bindirmesi"];
/* Metinde anılınca kaynakçaya girer */
const SOURCES = [["Allen ve diğ.", "Allen, T. I., Wald, D. J., Worden, C. B. (2012). Intensity attenuation for active crustal regions. Journal of Seismology, 16, 409–433."], ["Bilal ve Askan", "Bilal, M., Askan, A. (2014). Relationships between felt intensity and recorded ground-motion parameters for Turkey. Bulletin of the Seismological Society of America, 104, 484–496."],
  ["Duman ve Emre", "Duman, T. Y., Emre, Ö. (2013). The East Anatolian Fault: geometry, segmentation and jog characteristics. Geological Society, London, Special Publications, 372, 495–529."], ["Emre ve diğ.", "Emre, Ö., Duman, T. Y., Özalp, S., ve diğ. (2018). Active fault database of Turkey. Bulletin of Earthquake Engineering, 16, 3229–3275."],
  ["(ISC)", "International Seismological Centre (2026). On-line Bulletin. doi:10.31905/D808B830."], ["McKenzie", "McKenzie, D. (1972). Active tectonics of the Mediterranean region. Geophysical Journal of the Royal Astronomical Society, 30, 109–185."], ["Reilinger", "Reilinger, R., McClusky, S., Vernant, P., ve diğ. (2006). GPS constraints on continental deformation in the Africa–Arabia–Eurasia continental collision zone and implications for the dynamics of plate interactions. Journal of Geophysical Research, 111, B05411."],
  ["Styron ve Pagani", "Styron, R., Pagani, M. (2020). The GEM Global Active Faults Database. Earthquake Spectra, 36(S1), 160–180. Fay çizgileri CC BY-SA 4.0 ile kullanılmıştır."], ["Şengör", "Şengör, A. M. C., Tüysüz, O., İmren, C., ve diğ. (2005). The North Anatolian Fault: a new look. Annual Review of Earth and Planetary Sciences, 33, 37–112."],
  ["Woollam", "Woollam, J., Münchmeyer, J., Tilmann, F., ve diğ. (2022). SeisBench: a toolbox for machine learning in seismology. Seismological Research Letters, 93, 1695–1709."], ["Worden", "Worden, C. B., Gerstenberger, M. C., Rhoades, D. A., Wald, D. J. (2012). Probabilistic relationships between ground-motion parameters and Modified Mercalli Intensity in California. Bulletin of the Seismological Society of America, 102, 204–221."], ["Zhu ve Beroza", "Zhu, W., Beroza, G. C. (2019). PhaseNet: a deep-neural-network-based seismic arrival-time picking method. Geophysical Journal International, 216, 261–273."],
  ["NCEI/WDS", "NCEI/WDS Global Significant Earthquake Database. NOAA National Centers for Environmental Information. doi:10.7289/V5TD9V7K."], ["ComCat", "U.S. Geological Survey. ANSS Comprehensive Earthquake Catalog (ComCat). doi:10.5066/F7MS3QZH."]];

const fix = (x, d = 1) => (Math.round(x * 10 ** d) / 10 ** d || 0).toFixed(d).replace("-", "−"), kind = type => type === "MLp" ? "ML" : type, local = t => new Date((t + 10800) * 1000).toISOString();
const short = t => local(t).slice(0, 10).split("-").reverse().join("."), clock = (t, n = 19) => local(t).slice(11, n), long = t => { const [y, m, d] = local(t).slice(0, 10).split("-"); return `${+d} ${MONTHS[m - 1]} ${y}`; };
const ending = n => n % 10 ? ["de", "de", "te", "te", "te", "da", "de", "de", "da"][n % 10 - 1] : ["da", "da", "de", "da", "ta", "de"][n / 10];         // 38'de, 40'ta
const side = az => `${WIND[Math.round(az / 45) % 8]}${["inde", "sunda", "sunda", "sunda", "inde", "sında", "sında", "sında"][Math.round(az / 45) % 8]}`;                    // kuzeyinde, batısında
const trend = az => ["kuzey–güney", "kuzeydoğu–güneybatı", "doğu–batı", "kuzeybatı–güneydoğu"][Math.round(az / 45) % 4], class_ = m => m >= 7 ? 2 : m >= 6 ? 1 : 0;

/* Yer: [en yakın yerleşim–ilçe, il ya da ülke] */
function where({ place: { name, near } }) {
  const [, town = name, area = ""] = name.match(/^(.+) \((.+)\)$/) ?? [];
  return [near && !town.startsWith(near) ? `${near}–${town}` : town, area === town ? "" : area];
}
const title = e => { const [spot, area] = where(e); return area ? `${spot} (${area})` : spot; };
export const filename = e => [short(e.t0).split(".").reverse().join(""), clock(e.t0).replaceAll(":", ""), ...where(e).filter(Boolean).map(s => upper(s).replaceAll("Ə", "E").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replaceAll("–", "-").replace(/[^A-Z0-9.-]+/g, "_").replace(/^_+|_+$/g, "")), fix(e.mag)].join("_") + ".pdf";

/* ---------- sayfa düzeni ---------- */
const LEFT = 62, WIDE = 471.28, TOP = 64, END = 776;
class Flow {
  constructor(doc) { Object.assign(this, { doc, y: END + 1, said: "", count: { Şekil: 0, Tablo: 0 } }); }
  page() { this.doc.page(); this.y = TOP; }
  need(h) { if (this.y + h > END) this.page(); }
  head(text, main = true) {
    this.need(main ? 190 : 110);
    if (this.y > TOP) this.y += main ? 12 : 4;
    this.doc.text(text, LEFT, this.y + 12, { font: "b", size: main ? 14 : 11.5 });
    if (main) this.doc.draw(this.doc.poly([[LEFT, this.y + 19], [LEFT + WIDE, this.y + 19]], false), { stroke: this.doc.ink, width: .8 });
    this.y += main ? 30 : 21; this.said += `${text}\n`;
  }
  /* Paragraf, sayfa sonunda ya da başında tek satır bırakmaz */
  text(s, { size = 11, lead = 16, x = LEFT, width = WIDE, after = 8, bullet, ...style } = {}) {
    const lines = this.doc.wrap(s, width, { size, ...style });
    for (const [i, l] of lines.entries()) {
      if (this.y + (lines.length > 1 && (!i || i === lines.length - 2) ? 2 : 1) * lead > END) this.page();
      if (bullet && !i) this.doc.text(bullet, x - 12, this.y + lead * .75, { size });
      this.doc.line(l, x, this.y + lead * .75, width, { size, ...style }); this.y += lead;
    }
    this.y += after; this.said += `${s}\n`;
  }
  /* Tıklanabilen adres, kendi satırında */
  url(text, address, size = 11) {
    this.need(1.5 * size);
    const w = this.doc.width(text, { size }), y = this.y + 1.1 * size;
    this.doc.text(text, LEFT, y, { size }); this.doc.text(address, LEFT + w, y, { size, color: TONE.blue }); this.doc.link(LEFT + w, y - size, this.doc.width(address, { size }), 1.3 * size, address);
    this.y += 1.5 * size + 8;
  }
  caption(type, text) {
    const s = `${type} ${++this.count[type]}. ${text}`;
    for (const l of this.doc.wrap(s, WIDE - 24, { size: 10 })) { this.doc.line(l, LEFT + 12, this.y + 10, WIDE - 24, { size: 10, align: "center" }); this.y += 13; }
    this.said += `${s}\n`;
  }
  /* lo–hi: çizimin yüksekliği; sayfada kalan yer lo'dan azsa yeni sayfaya geçer */
  figure([lo, hi], caption, draw) {
    const tail = 13 * this.doc.wrap(`Şekil 00. ${caption}`, WIDE - 24, { size: 10 }).length + 8;
    if (END - this.y - tail < lo) this.page();
    const h = Math.min(hi, END - this.y - tail);
    draw(this.y, h); this.y += h + 6; this.caption("Şekil", caption); this.y += 14;
  }
  /* cols: [başlık, genişlik payı, hizalama] */
  grid(cols, rows, { x = LEFT, width = WIDE, size = 9.5, pad = 3 } = {}) {
    const { doc } = this, sum = cols.reduce((s, c) => s + c[1], 0), lead = size + 2.5, rule = (y, stroke, w) => doc.draw(doc.poly([[x, y], [x + width, y]], false), { stroke, width: w });
    let at = x;
    const col = cols.map(([, part, align = "center"]) => { const w = width * part / sum, c = { x: at + pad, w: w - 2 * pad, align }; at += w; return c; });
    const fold = (cells, font) => { const lines = cells.map((s, i) => String(s).split("\n").flatMap(p => doc.wrap(p, col[i].w, { size, font }))); return { lines, font, h: Math.max(...lines.map(l => l.length)) * lead + 6 }; };
    const put = ({ lines, font, h }, y) => lines.forEach((list, i) => list.forEach((l, k) => doc.line({ ...l, last: true }, col[i].x, y + (h - list.length * lead) / 2 + lead * (k + .78), col[i].w, { size, font, align: col[i].align })));
    const head = fold(cols.map(c => c[0]), "b"), body = rows.map(r => fold(r, "r"));
    this.said += `${[cols.map(c => c[0]), ...rows].flat().join(" ")}\n`;
    /* from'dan başlayarak sayfaya sığan satırlar. → [sıradaki satır, çizelgenin altı] */
    return { h: head.h + body.reduce((s, r) => s + r.h, 0), least: head.h + body.slice(0, 3).reduce((s, r) => s + r.h, 0), draw: (y, from = 0) => {
      rule(y, doc.ink, 1); put(head, y); y += head.h; rule(y, doc.ink, .6);
      while (from < body.length && y + body[from].h <= END) { put(body[from], y); y += body[from++].h; rule(y, TONE.rule, .5); }
      rule(y, doc.ink, 1);
      return [from, y];
    } };
  }
  table(caption, cols, rows, style) {
    const g = this.grid(cols, rows, style), over = 13 * this.doc.wrap(`Tablo 00. ${caption}`, WIDE - 24, { size: 10 }).length + 6;
    this.need(g.h > 300 ? over + g.least : over + g.h);
    this.caption("Tablo", caption); this.y += 6;
    for (let i = 0; ;) { [i, this.y] = g.draw(this.y, i); if (i >= rows.length) break; this.page(); }
    this.y += 16;
  }
  /* Yan yana iki çizelge */
  pair(caption, ...two) {
    const w = (WIDE - 16) / 2, [a, b] = two.map(([cols, rows], i) => this.grid(cols, rows, { x: LEFT + i * (w + 16), width: w }));
    this.need(Math.max(a.h, b.h) + 26); this.caption("Tablo", caption); this.y += 6;
    this.y = Math.max(a.draw(this.y)[1], b.draw(this.y)[1]) + 16;
  }
  /* Grafik alanı. xs, ys: [[0–1 arası yer, yazı]…] */
  axes(x, y, w, h, xs, ys, xname, yname) {
    const { doc } = this;
    for (const [v, s] of ys) { const b = y + h * (1 - v); doc.draw(doc.poly([[x, b], [x + w, b]], false), { stroke: TONE.rule, width: .5 }); doc.text(s, x - 5, b + 2.7, { size: 8, align: "right" }); }
    doc.draw(doc.poly([[x, y + h], [x + w, y + h]], false), { stroke: doc.ink, width: .8 });
    for (const [v, s] of xs) doc.text(s, x + w * v, y + h + 11, { size: 8, align: "center" });
    doc.text(xname, x + w / 2, y + h + 24, { size: 9, align: "center" }); doc.text(yname, x - 32, y + h / 2, { size: 9, align: "center", angle: 90 });
  }
}
const nice = (range, n) => [.1, .2, .5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].find(s => range / s <= n) ?? 2000, steps = (lo, hi, n) => { const s = nice(hi - lo, n), out = []; for (let v = Math.ceil(lo / s - 1e-9) * s; v <= hi + 1e-9; v += s) out.push(Math.round(v * 10) / 10); return out; };

/* Merkez üssüne en yakın diri faylar: { km, az (yönü), run (uzanımı), kind, rate } */
const FAULT_BOX = new WeakMap();
function faultBox(l) {
  let b = FAULT_BOX.get(l);
  if (b) return b;
  let a = 0, c = 0, west = Infinity, east = -Infinity, south = Infinity, north = -Infinity;
  for (let i = 0, n = l.length; i < n; i += 2) {
    a += l[i]; c += l[i + 1];
    if (a < west) west = a; if (a > east) east = a;
    if (c < south) south = c; if (c > north) north = c;
  }
  FAULT_BOX.set(l, b = [west / 1000, east / 1000, south / 1000, north / 1000]);
  return b;
}
function faults(list, lat, lon, reach) {
  const kx = 111.32 * Math.cos(lat * RAD), dlat = reach / 111.2, dlon = reach / (kx || 1e-6), out = [];
  for (const [type, rate, , l] of list) {
    const [west, east, south, north] = faultBox(l);
    if (east < lon - dlon || west > lon + dlon || north < lat - dlat || south > lat + dlat) continue;
    let a = 0, b = 0, p = null, best = null;
    for (let i = 0; i < l.length; i += 2) {
      const q = [((a += l[i]) / 1000 - lon) * kx, ((b += l[i + 1]) / 1000 - lat) * 111.2];
      if (p) { const dx = q[0] - p[0], dy = q[1] - p[1], t = Math.max(0, Math.min(1, -(p[0] * dx + p[1] * dy) / (dx * dx + dy * dy || 1))), x = p[0] + t * dx, y = p[1] + t * dy, km = Math.hypot(x, y); if (!best || km < best.km) best = { km, az: (Math.atan2(x, y) / RAD + 360) % 360, run: (Math.atan2(dx, dy) / RAD + 360) % 180, kind: type, rate }; }
      p = q;
    }
    if (best?.km < reach) out.push(best);
  }
  return out.sort((x, y) => x.km - y.km);
}
const yieldTurn = () => new Promise(r => setTimeout(r, 0));
const LOGO_CACHE = new WeakMap();
const logoBytes = data => { let b = LOGO_CACHE.get(data); if (!b) LOGO_CACHE.set(data, b = unpack(data.logo)); return b; };
/* Yoğun 20 Hz dalga çizgisini 0,6 pt piksel sütunlarında en küçük/en büyük zarfa indirger: görsel kayıp olmadan PDF vektör yükünü ~10 kat azaltır */
function thinPts(pts, step = 0.6) {
  if (pts.length <= 900) return pts;
  const out = [];
  let bucket = Math.floor(pts[0][0] / step), lo = pts[0], hi = pts[0], loI = 0, hiI = 0;
  const flush = () => { if (lo === hi) out.push(lo); else if (loI < hiI) out.push(lo, hi); else out.push(hi, lo); };
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i], b = Math.floor(p[0] / step);
    if (b !== bucket) { flush(); bucket = b; lo = hi = p; loI = hiI = i; }
    else { if (p[1] < lo[1]) { lo = p; loI = i; } if (p[1] > hi[1]) { hi = p; hiI = i; } }
  }
  flush();
  return out;
}

/* e: depremin bütün kaydı; near: 50 km içindeki öteki depremler (since'ten bu yana, sistemin kendi kataloğu); waves: dalga kayıtları. → PDF baytları */
export async function report(e, { data, places: P, near = [], since, now, waves = null }) {
  const doc = new Pdf(data.fonts, { paper: TONE.paper, ink: TONE.ink }), flow = new Flow(doc), m = mechanism(e), [spot] = where(e), size = `${kind(e.magtype)} ${fix(e.mag)}`, mw = e.magtype === "Mw" ? e.mag : m.kind === "mt" ? m.mw : null, ml = e.magtype === "Mw" ? e.ml?.value : e.mag;
  const from = p => dist(e.lat, e.lon, p.lat, p.lon), country = i => P.areas[P.area[i]][2], stations = e.stations.filter(s => s.p || s.s).sort((a, b) => a.d - b.d), deep = !e.fixed && e.depth >= 60;
  doc.logo = doc.form("/Type /XObject /Subtype /Form /BBox [0 0 2000 2000] /Filter /FlateDecode", logoBytes(data));
  /* Merkez üssünü ortalayan harita; paint haritaya çizer, sonra yerleşim adları boş kalan yerlere yazılır */
  const chart = (km, range, caption, paint, { names = 34, ...base } = {}) => flow.figure(range, caption, (y, h) => {
    const c = new Chart(doc, data, { x: 92, y: y + 4, w: 438, h: h - 18, lat: e.lat, lon: e.lon, km });
    c.base(base); paint(c); c.names(P, names, e.place.name.split(" (")[0]); c.frame();
  });
  const mark = [(x, y) => star(doc, x, y, 5.5), "Merkez üssü"], line = [(x, y) => doc.draw(doc.poly([[x - 8, y], [x + 8, y]], false), { stroke: TONE.fault, width: 1.1 }), "Diri fay"], dot = (r, fill) => (x, y) => doc.draw(doc.circle(x, y, r), { fill, stroke: TONE.pale, width: .5 });

  /* ---------- kapak ---------- */
  doc.page();
  const mid = doc.W / 2, logo = 318;
  doc.put(doc.logo, [logo / 2000, 0, 0, logo / 2000, mid - logo / 2, 92], { fill: TONE.ink });
  const heading = `${upper(title(e))} DEPREMİ`, pt = Math.max(16.5, Math.min(21, 21 * 455 / doc.width(heading, { font: "b", size: 21 })));                  // uzun ad küçülür, yine sığmazsa bölünür
  let y = 474;
  for (const l of doc.wrap(heading, 456, { font: "b", size: pt })) { doc.line(l, mid - 228, y, 456, { font: "b", size: pt, align: "center" }); y += 27; }
  doc.text(size, mid, y + 9, { font: "b", size: 27, color: TONE.red, align: "center" }); doc.text(long(e.t0), mid, y + 41, { size: 17, align: "center" });
  doc.text("OTOMATİK ANALİZ RAPORU", mid, y + 78, { size: 12.5, align: "center" });
  doc.draw(doc.poly([[mid - 170, 738], [mid + 170, 738]], false), { stroke: TONE.ink, width: 1.6 }); doc.draw(doc.poly([[mid - 170, 741.5], [mid + 170, 741.5]], false), { stroke: TONE.ink, width: .5 });
  doc.text(NAME, mid, 760, { font: "b", size: 13, align: "center" }); doc.text(YEAR, mid, 777, { size: 11.5, align: "center" });

  /* ---------- 1. bilgiler ---------- */
  flow.page();
  flow.head("1. Deprem Bilgileri");
  const { near: town, km, dir } = e.place, depth = e.fixed ? `Eldeki kayıtlar odak derinliğini belirlemeye yetmediğinden derinlik ${fix(e.depth)} km olarak sabit alınmıştır.` : `Odak derinliği **${fix(e.depth)} km** olarak hesaplanmıştır; deprem ${e.depth < 60 ? "sığ" : e.depth < 300 ? "orta derinlikte" : "derin"} odaklı depremler sınıfındadır.`;
  flow.text(`${long(e.t0)} tarihinde, Türkiye saatiyle ${clock(e.t0)}'${ending(+clock(e.t0).slice(6))}, merkez üssü **${title(e)}** (${fix(e.lat, 4)}° K, ${fix(e.lon, 4)}° D) olan **${size}** büyüklüğünde bir deprem meydana gelmiştir. ${km == null ? "" : km < 1 ? `Merkez üssü, ${town} yerleşimine 1 kilometreden yakındır. ` : `Merkez üssü, ${town} yerleşiminin ${fix(km)} km ${dir}n${dir.endsWith("i") ? "dedir" : "dadır"}. `}${depth}`);
  flow.table("Deprem parametreleri", [["Tarih", 1.25], ["Saat (TSİ)", 1.1], ["Enlem", 1.25], ["Boylam", 1.25], ["Derinlik", 1.1], ["ML", .7], ["Mw", .7]], [[short(e.t0), clock(e.t0), `${fix(e.lat, 4)}° K`, `${fix(e.lon, 4)}° D`, `${fix(e.depth)} km${e.fixed ? " (sabit)" : ""}`, ml == null ? "–" : fix(ml), mw == null ? "–" : fix(mw)]]);
  const wide = e.mag < 5 ? 300 : e.mag < 6.5 ? 360 : 520;
  chart(wide, [235, 430], `Depremin konum haritası. Yıldız merkez üssünü, küre odak mekanizması çözümünü, kırmızı çizgiler diri fayları göstermektedir (Styron ve Pagani, 2020). Köşedeki haritada çerçeve, büyük haritanın yerini belirtir.`, c => {
    const [x, y] = c.at(e.lat, e.lon), R = 21, a = [x - 58, y - 52];
    doc.draw(doc.poly([[x, y], a], false), { stroke: TONE.ink, width: .9 }); ball(doc, m, ...a, R); doc.text(size, a[0], a[1] - R - 5, { font: "b", size: 10, align: "center", halo: TONE.pale });
    c.busy.push([a[0] - R - 3, a[1] - R - 16, a[0] + R + 3, a[1] + R + 3]); c.star(e.lat, e.lon);
    c.inset(c, c.x + c.w - 138, c.y + 6, 132, 88); c.scale(); c.legend([mark, line]);
  });
  const cut = (reach, n, ok) => { for (const r of [reach, 3 * reach, 900]) { const l = P.near(e.lat, e.lon, r).filter(([, i]) => ok(i)).slice(0, n); if (l.length === n || r === 900) return l; } }, home = i => country(i) === "Türkiye";
  /* Sınır dışında büyük şehirler; semtleri ayrı şehir sayılmaz */
  const city = i => capital(P, i) || P.town[i] && !home(i) && P.pop[i] >= 150000 && !P.near(P.lat[i], P.lon[i], 15).some(([, j]) => P.pop[j] > P.pop[i]);
  const towns = cut(80, 6, i => P.town[i]).map(([d, i]) => [P.name(i), home(i) ? P.areas[P.area[i]][1] : country(i), fix(d)]), big = cut(250, 6, city).map(([d, i]) => [P.name(i), country(i), fix(d)]);
  flow.pair("Merkez üssüne en yakın ilçe ve şehir merkezleri", [[["Yerleşim", 1.5], ["İl / ülke", 1.2], ["Uzaklık (km)", 1]], towns], [[["Şehir", 1.5], ["Ülke", 1.2], ["Uzaklık (km)", 1]], big]);

  flow.head("1.1. Çözümün Niteliği ve Kullanılan İstasyonlar", false);
  const nets = [...new Set(stations.map(s => s.key.split(".")[0]))].sort(), strong = stations.filter(s => s.pga > 0).sort((a, b) => b.pga - a.pga);
  flow.text(`Konum çözümünde ${nets.length} sismik ağa bağlı ${e.nsta} istasyondan okunan ${e.npick} P ve S dalgası varış zamanı kullanılmıştır. Varış zamanları, sürekli gelen kayıtlar üzerinde otomatik faz seçici ile belirlenmiştir (Zhu ve Beroza, 2019; Woollam ve diğ., 2022). Çözümde kullanılan kabuk hız modeli ve istasyon düzeltmeleri, Uluslararası Sismoloji Merkezi (ISC) bültenindeki varış zamanı okumalarından hesaplanmıştır. ${e.magtype === "Mw" ? `Büyüklük (Mw), ${e.nmag} istasyonun uzun periyotlu kayıtlarının ters çözümünden elde edilmiştir. ` : e.nmag > 1 ? `Büyüklük, ${e.nmag} istasyonda ölçülen genliklerden hesaplanmıştır; istasyonlar arasındaki dağılım ± ${fix(e.magerr)} düzeyindedir. ` : ""}Sistem ilk çözümü, depremin oluşundan ${e.first.delay < 120 ? `${Math.round(e.first.delay)} saniye` : `${fix(e.first.delay / 60)} dakika`} sonra ${e.first.nsta} istasyonla yayımlamıştır.`);
  flow.table("Konum çözümünün niteliği", [["Ölçüt", 1.6, "left"], ["Değer", 1.4, "left"], ["Ölçüt", 1.6, "left"], ["Değer", 1.1, "left"]], [["Yatay belirsizlik (%90)", `${fix(e.smaj)} × ${fix(e.smin)} km`, "Kullanılan istasyon sayısı", e.nsta], ["Derinlik belirsizliği (%68)", e.fixed ? "Sabit derinlik" : `± ${fix(e.zerr)} km`, "Kullanılan okuma sayısı", e.npick],
    ["En büyük azimut açıklığı", `${Math.round(e.gap)}°`, "Zaman artığı (RMS)", `${fix(e.rms, 2)} s`], ["En yakın istasyon", `${fix(e.dmin)} km`, "Çözüm niteliği", `${e.grade} (${GRADE[e.grade]})`], ["Son çözüm (TSİ)", `${short(e.updated)} ${clock(e.updated, 16)}`, "Rapor (TSİ)", `${short(now)} ${clock(now, 16)}`]]);
  const far = Math.min(1100, Math.max(140, 2.3 * (stations[Math.floor(.9 * (stations.length - 1))]?.d ?? 100)));
  chart(far, [200, 310], "Konum çözümünde kullanılan istasyonların dağılımı", c => {
    const list = stations.map(s => ({ ...s, xy: c.at(s.lat, s.lon) }));
    c.inside(() => { for (const s of list) doc.draw(doc.poly([c.at(e.lat, e.lon), s.xy], false), { stroke: TONE.ink, width: .35, alpha: .35 }); for (const s of list) triangle(doc, ...s.xy, 4.2); });
    c.star(e.lat, e.lon); c.scale(); c.legend([mark, [(x, y) => triangle(doc, x, y, 4), "İstasyon"], line]);
    let n = 0;
    for (const s of list) if (c.sees(s.xy, 6)) { c.busy.push([s.xy[0] - 4, s.xy[1] - 4, s.xy[0] + 4, s.xy[1] + 4]); if (n < 22 && c.label(s.key.split(".")[1], ...s.xy, { gap: 5.5, size: 6.6, font: "b", color: TONE.blue })) n++; }
  }, { names: 14 });
  const at = (t, r) => t ? `${fix(t - e.t0, 2)} (${r > 0 ? "+" : ""}${fix(r, 2)})` : "–";
  flow.table(`Merkez üssüne en yakın ${Math.min(20, stations.length)} istasyonun okumaları. Ayraç içindeki değerler, gözlenen ve hesaplanan varış zamanları arasındaki farktır.`, [["İstasyon", 1.2], ["Uzaklık (km)", 1], ["Azimut (°)", .9], ["P varışı (s)", 1.3], ["S varışı (s)", 1.3], ["ML", .6]], stations.slice(0, 20).map(s => [s.key, fix(s.d), s.az == null ? "–" : Math.round(s.az), at(s.p, s.pres), at(s.s, s.sres), s.ml == null ? "–" : fix(s.ml)]), { size: 9 });
  const traces = (waves ?? []).filter(w => w.x?.[0]?.length > 60).sort((a, b) => a.d - b.d).slice(0, 8);
  if (traces.length > 2) flow.figure([25 * traces.length + 30, 38 * traces.length + 30], "En yakın istasyonların düşey bileşen kayıtları. Mavi çizgi P, kırmızı çizgi S dalgasının varışını gösterir; her kayıt kendi en büyük genliğine göre ölçeklenmiştir.", (y, h) => {
    const x = LEFT + 74, w = WIDE - 80, row = (h - 28) / traces.length, end = Math.min(...[Math.max(...traces.map(r => r.t + r.x[0].length / r.sps)) - e.t0, Math.max(...traces.map(r => (r.s ?? r.p ?? e.t0 + r.d / 3.4) - e.t0)) * 1.5 + 12]), X = t => x + w * (t + 2) / (end + 2);
    flow.axes(x, y, w, h - 28, steps(0, end, 9).map(t => [(t + 2) / (end + 2), String(t)]), [], "Depremin oluşundan sonra geçen süre (s)", "");
    traces.forEach((r, i) => {
      const b = y + row * (i + .5), pts = [], top = Math.max(1, ...r.x[0].map(Math.abs));
      r.x[0].forEach((v, k) => { const t = r.t + k / r.sps - e.t0; if (t >= -2 && t <= end) pts.push([X(t), b - v / top * row * .44]); });
      doc.draw(doc.poly(thinPts(pts), false), { stroke: TONE.ink, width: .45 });
      for (const [t, c] of [[r.p, TONE.blue], [r.s, TONE.red]]) if (t && t - e.t0 <= end) doc.draw(doc.poly([[X(t - e.t0), b - row * .42], [X(t - e.t0), b + row * .42]], false), { stroke: c, width: 1.2 });
      doc.text(r.key, LEFT, b - 1, { size: 8.5, font: "b" }); doc.text(`${Math.round(r.d)} km`, LEFT, b + 9, { size: 8, color: TONE.dim });
    });
  });

  flow.head("1.2. Deprem Etkinliği", false);
  const others = near.filter(q => q.id !== e.id && q.mag != null && from(q) <= 50).sort((a, b) => a.t0 - b.t0), later = others.filter(q => q.t0 > e.t0), top = [...later].sort((a, b) => b.mag - a.mag)[0], span = `${short(since)} ile raporun hazırlandığı ${short(now)} ${clock(now, 16)} (TSİ) arasında, merkez üssünün 50 km çevresinde`;
  flow.text(others.length ? `Sistemin kataloğunda, ${span} bu depremden ${!later.length ? `önce ${others.length} deprem bulunmaktadır; sonrasında kaydedilmiş deprem yoktur` : later.length === others.length ? `sonra ${later.length} deprem bulunmaktadır; daha önce kaydedilmiş deprem yoktur` : `önce ${others.length - later.length}, bu depremden sonra ise ${later.length} deprem bulunmaktadır`}.${top ? ` ${later.length > 1 ? "Sonraki depremlerin en büyüğü" : "Sonraki deprem"} ${short(top.t0)} ${clock(top.t0, 16)} (TSİ) tarihli ve ${kind(top.magtype ?? "ML")} ${fix(top.mag)} büyüklüğündedir.` : ""}` : `Sistemin kataloğuna göre ${span} başka deprem kaydedilmemiştir.`);
  if (others.length) {
    const r = q => 1.4 + 1.35 * Math.max(0, q.mag);
    chart(128, [200, 320], `Merkez üssünün çevresindeki depremler (${short(since)} – ${short(now)}, ${others.length + 1} deprem). Çember 50 km yarıçaplıdır; simgenin boyu büyüklükle artar.`, c => {
      const [x, y] = c.at(e.lat, e.lon);
      c.inside(() => { doc.draw(doc.circle(x, y, c.pt(50)), { stroke: TONE.ink, width: .8, dash: [4, 3] }); for (const q of others) dot(r(q), q.t0 > e.t0 ? TONE.red : TONE.blue)(...c.at(q.lat, q.lon)); });
      c.star(e.lat, e.lon); c.scale(); c.legend([mark, ...[later.length && [dot(3.4, TONE.red), "Sonraki depremler"], others.length > later.length && [dot(3.4, TONE.blue), "Önceki depremler"]].filter(Boolean), line]);
    });
    const bin = q => Math.max(0, Math.floor(Math.round(q.mag * 10) / 10)), low = Math.min(...others.map(bin)), bins = [...Array(1 + Math.max(...others.map(bin)) - low)].map((_, i) => others.filter(q => bin(q) === low + i));
    flow.table("Depremlerin büyüklüğe göre dağılımı (bu deprem dışında)", [["Büyüklük aralığı", 1.2], ["Önceki", 1], ["Sonraki", 1], ["Toplam", 1]], bins.map((l, i) => [`${low + i}.0 – ${low + i}.9`, l.filter(q => q.t0 < e.t0).length, l.filter(q => q.t0 > e.t0).length, l.length]), { x: LEFT + 60, width: WIDE - 120 });
    if (others.length >= 8) {
      /* Üç güne kadar saat saat, sonra gün gün; aralıklar yerel saatin başında ya da gece yarısında başlar */
      const all = [...others, e], x = LEFT + 44, w = WIDE - 54, hi = Math.ceil(Math.max(...all.map(q => q.mag)) + .3), start = Math.min(e.t0, others[0].t0), unit = now - start < 3 * 86400 ? 3600 : 86400, a = Math.floor((start + 10800) / unit) * unit - 10800, n = Math.ceil((now - a) / unit), X = t => (t - a) / (n * unit);
      const every = unit === 86400 ? Math.ceil(n / 10) : [1, 2, 3, 6, 12].find(s => n / s <= 10) ?? 24, ticks = [...Array(n + 1)].map((_, i) => a + i * unit).filter((t, i) => unit === 86400 ? i % every === 0 : local(t).slice(11, 13) % every === 0).map(t => [X(t), unit === 86400 || clock(t, 13) === "00" ? short(t).slice(0, 5) : clock(t, 16)]), axis = unit === 86400 ? "Tarih (gün.ay)" : "Tarih ve saat (TSİ)";
      flow.figure([150, 190], "Depremlerin zamana göre büyüklükleri", (y, h) => {
        flow.axes(x, y, w, h - 28, ticks, steps(0, hi, 6).map(v => [v / hi, fix(v)]), axis, "Büyüklük");
        for (const q of others) dot(r(q) * .8, q.t0 > e.t0 ? TONE.red : TONE.blue)(x + w * X(q.t0), y + (h - 28) * (1 - Math.max(0, q.mag) / hi));
        star(doc, x + w * X(e.t0), y + (h - 28) * (1 - e.mag / hi), 7);
      });
      const count = Array(n).fill(0);
      for (const q of all) count[Math.min(n - 1, Math.floor((q.t0 - a) / unit))]++;
      flow.figure([130, 170], `${unit === 86400 ? "Günlük" : "Saatlik"} deprem sayıları`, (y, h) => {
        const most = Math.max(...count), hi = most * 1.12, bar = w / count.length;
        flow.axes(x, y, w, h - 28, ticks, steps(0, hi, 5).filter(Number.isInteger).map(v => [v / hi, String(v)]), axis, "Deprem sayısı");
        doc.draw(count.map((n, i) => n ? doc.rect(x + bar * (i + .1), y + (h - 28) * (1 - n / hi), bar * .8, (h - 28) * n / hi) : "").filter(Boolean).join("\n"), { fill: "#a4532f" });
      });
    }
  }

  /* ---------- 2. şiddet ---------- */
  await yieldTurn();
  const I = e.intensity, most = Math.max(1, Math.min(10, Math.round(I.max))), zones = Object.entries(I.radii).map(([l, r]) => [+l, r]).filter(([, r]) => r >= 1).sort((a, b) => b[1] - a[1]);
  flow.head("2. Depremin Şiddet Dağılımı");
  flow.text(`Şiddet, bir depremin insanlar, yapılar ve yeryüzü üzerindeki etkisinin ölçüsüdür; büyüklükten farklı olarak yerden yere değişir ve Romen rakamlarıyla gösterilir. Bu bölümdeki değerler, depremin büyüklüğü ve odak derinliğinden Allen ve diğ. (2012) azalım bağıntısı ile hesaplanan tahminlerdir; yerel zemin koşullarını ve yapıların durumunu içermez. Bağıntı, büyüklüğü 5.0–7.9 olan sığ kabuk depremleri için türetilmiştir; daha küçük ya da derin odaklı depremlerde değerler yaklaşıktır.`);
  flow.text(`Merkez üssünde beklenen en büyük şiddet, Değiştirilmiş Mercalli (MMI) ölçeğine göre **${ROMAN[most]}** (${FELT[most]}) düzeyindedir. ${zones.length ? `Depremin, merkez üssünden yaklaşık **${Math.round(zones[0][1])} km** uzaklığa kadar hissedilmesi (şiddet ${ROMAN[zones[0][0]]} ve üzeri) beklenmektedir.` : "Yerleşimlerin hiçbirinde hissedilecek düzeyde sarsıntı beklenmemektedir."}`);
  if (zones.length) {
    chart(Math.min(1500, Math.max(115, 2.7 * zones[0][1])), [200, 320], "Depremin tahmini şiddet dağılımı (MMI)", c => {
      const [x, y] = c.at(e.lat, e.lon);
      c.inside(() => { zones.forEach(([l, r], i) => doc.draw(doc.circle(x, y, c.pt(r)) + (zones[i + 1] ? `\n${doc.circle(x, y, c.pt(zones[i + 1][1]))}` : ""), { fill: HEAT[l], alpha: .5, even: true })); for (const [l, r] of zones) doc.draw(doc.circle(x, y, c.pt(r)), { stroke: l < 6 ? "#a35a1f" : HEAT[l], width: .9 }); });
      c.star(e.lat, e.lon, 7);
      for (const [l, r] of zones) if (c.pt(r) > 15 && c.sees([x, y - c.pt(r)], 8)) { doc.text(ROMAN[l], x, y - c.pt(r) + 3.5, { font: "b", size: 10, align: "center", halo: TONE.pale }); c.busy.push([x - 9, y - c.pt(r) - 7, x + 9, y - c.pt(r) + 7]); }
      c.scale(); c.legend([mark, ...zones.map(([l]) => [(x, y) => { doc.draw(doc.rect(x - 7, y - 4, 14, 8), { fill: HEAT[l], alpha: .75 }); doc.draw(doc.rect(x - 7, y - 4, 14, 8), { stroke: TONE.dim, width: .4 }); }, `${ROMAN[l]} (${FELT[l]})`])]);
    });
    flow.table("Beklenen şiddet düzeylerinin anlamı", [["Şiddet", .6], ["Tanım", 1], ["Etkisi", 5, "left"]], zones.map(([l]) => [ROMAN[l], FELT[l], EFFECT[l]]).reverse());
  }
  if (I.towns.length) flow.table("Yerleşim merkezlerinde beklenen şiddet", [["Yerleşim", 1.6], ["Uzaklık (km)", 1], ["Şiddet", .8], ["Tanım", 1.2]], I.towns.slice(0, 16).sort((a, b) => a.d - b.d).map(t => { const l = Math.max(1, Math.min(10, Math.round(t.i))); return [t.name, fix(t.d), ROMAN[l], FELT[l]]; }), { x: LEFT + 40, width: WIDE - 80 });
  if (strong.length) {
    const [s] = strong;
    flow.text(`İstasyon kayıtlarından ölçülen en büyük yer ivmesi, merkez üssünden ${fix(s.d)} km uzaklıktaki ${s.key} istasyonunda **${fix(s.pga, s.pga < 1 ? 3 : 2)} cm/s²** (yer çekimi ivmesinin yaklaşık %${fix(s.pga / 9.80665, s.pga < 10 ? 3 : 1)} kadarı) olarak belirlenmiştir. Aletsel şiddet, ölçülen ivme ve hız değerlerinden Bilal ve Askan (2014), zayıf sarsıntıda Worden ve diğ. (2012) bağıntıları ile hesaplanmıştır.`);
    flow.table("En büyük yer hareketi ölçülen istasyonlar", [["İstasyon", 1.2], ["Uzaklık (km)", 1], ["İvme, PGA (cm/s²)", 1.3], ["Hız, PGV (cm/s)", 1.3], ["Aletsel şiddet", 1]], strong.slice(0, 8).map(s => [s.key, fix(s.d), fix(s.pga, 3), s.pgv == null ? "–" : fix(s.pgv, 3), s.mmi == null ? "–" : ROMAN[Math.max(1, Math.round(s.mmi))]]), { x: LEFT + 20, width: WIDE - 40 });
  }

  /* ---------- 3. tektonik ---------- */
  await yieldTurn();
  flow.head("3. Bölgenin Tektoniği, Depremselliği ve Deprem Tehlikesi");
  flow.text(GENERAL);
  const area = region(e.lat, e.lon);
  if (area) flow.text(area);
  if (deep) flow.text(SLAB);
  const list = faults(data.faults, e.lat, e.lon, 100).slice(0, 6);
  if (list.length) {
    flow.text(`${deep ? "Odak derinliği nedeniyle depremin yüzeydeki faylarla doğrudan ilişkilendirilmesi uygun değildir. " : ""}Haritalanmış en yakın diri fay, merkez üssünün ${fix(list[0].km)} km ${side(list[0].az)} yer alan ${trend(list[0].run)} uzanımlı faydır; türü ${FAULT[list[0].kind].toLowerCase()} olarak verilmektedir (Styron ve Pagani, 2020). ${deep ? "" : "Yakınlık tek başına, depremin bu fay üzerinde meydana geldiğini göstermez."}`.trim());
    flow.table("Merkez üssüne en yakın diri faylar", [["Uzaklık (km)", 1], ["Yön", 1], ["Uzanım", 1.6], ["Fay türü", 2], ["Kayma hızı (mm/yıl)", 1.2]], list.map(f => [fix(f.km), WIND[Math.round(f.az / 45) % 8], trend(f.run), FAULT[f.kind], f.rate == null ? "–" : fix(f.rate, f.rate < 1 ? 2 : 1)]));
  } else flow.text("Kullanılan diri fay veri tabanında, merkez üssünün 100 km çevresinde haritalanmış fay bulunmamaktadır (Styron ve Pagani, 2020).");
  flow.head("3.1. Tarihsel ve Aletsel Dönem Depremleri", false);
  const past = data.quakes.map(([d, lat, lon, depth, mag]) => ({ d: String(d), lat, lon, depth, mag, km: 0 })), old = data.history.map(([year, month, day, lat, lon, mag, mmi]) => ({ year, month, day, lat, lon, mag, mmi }));
  for (const q of [...past, ...old]) q.km = from(q);
  const day = q => { if (q.d) return `${q.d.slice(6, 8)}.${q.d.slice(4, 6)}.${q.d.slice(0, 4)}`; const y = q.year < 0 ? `MÖ ${-q.year}` : String(q.year); return q.day && q.month && q.year > 0 ? `${String(q.day).padStart(2, "0")}.${String(q.month).padStart(2, "0")}.${y}` : q.month ? `${MONTHS[q.month - 1]} ${y}` : y; };
  const own = `${local(e.t0 - 10800).slice(0, 10).replaceAll("-", "")}`, close = past.filter(q => q.km <= 100 && !(q.d.slice(0, 8) === own && q.km < 50)), strongest = [...close].sort((a, b) => b.mag - a.mag || a.km - b.km)[0], six = past.filter(q => q.km <= 150 && q.mag >= 6 && q.d.slice(0, 8) !== own), ancient = old.filter(q => q.km <= 150);
  flow.text(`Aletsel dönemde (1900 yılından bu yana) merkez üssünün 100 km çevresinde büyüklüğü 5.0 ve üzerinde olan deprem sayısı ${close.length}, 6.0 ve üzerinde olan deprem sayısı ise ${close.filter(q => q.mag >= 6).length} olarak belirlenmiştir (USGS, ComCat).${strongest ? ` Bunların en büyüğü, ${day(strongest)} tarihinde merkez üssünden ${Math.round(strongest.km)} km uzaklıkta meydana gelen ${fix(strongest.mag)} büyüklüğündeki depremdir.` : ""} ${ancient.length ? `Tarihsel dönemde (1900 öncesi) 150 km çevrede kayıtlara geçmiş önemli deprem sayısı ${ancient.length} olarak verilmektedir (NCEI/WDS).` : "Tarihsel dönem (1900 öncesi) için 150 km çevrede kayıtlara geçmiş önemli deprem bulunmamaktadır (NCEI/WDS)."}`);
  const RANK = [["#e3a34a", 2.6], ["#c4532b", 4.4], ["#6c1717", 6.6]], box = (r, x, y) => doc.draw(doc.rect(x - r, y - r, 2 * r, 2 * r), { fill: TONE.pale, stroke: TONE.blue, width: 1.1 });
  chart(330, [200, 330], "Tarihsel (1900 öncesi) ve aletsel dönem (1900'den bu yana, büyüklüğü 5.0 ve üzeri) depremleri", c => {
    c.inside(() => { for (const q of past.filter(q => q.km < 330).sort((a, b) => a.mag - b.mag)) { const [fill, r] = RANK[class_(q.mag)]; dot(r, fill)(...c.at(q.lat, q.lon)); } for (const q of old.filter(q => q.km < 330)) box(3, ...c.at(q.lat, q.lon)); });
    c.star(e.lat, e.lon); c.scale(); c.legend([mark, ...["5.0 – 5.9", "6.0 – 6.9", "7.0 ve üzeri"].map((s, i) => [dot(Math.min(5, RANK[i][1]), RANK[i][0]), s]), [(x, y) => box(3, x, y), "1900 öncesi"], line], past.filter(q => q.mag >= 5.5).map(q => [...c.at(q.lat, q.lon), 10 ** (q.mag - 5.5)]));
  }, { names: 24 });
  if (six.length) flow.table(`1900 yılından bu yana 150 km çevrede meydana gelen ve büyüklüğü 6.0 ve üzerinde olan depremler${six.length > 14 ? " (en büyük 14 deprem)" : ""}`, [["Tarih", 1.2], ["Saat (UTC)", 1], ["Enlem (K)", 1], ["Boylam (D)", 1], ["Derinlik (km)", 1], ["Büyüklük", 1], ["Uzaklık (km)", 1]], [...six].sort((a, b) => b.mag - a.mag).slice(0, 14).sort((a, b) => a.d - b.d).map(q => [day(q), `${q.d.slice(8, 10)}:${q.d.slice(10, 12)}`, fix(q.lat, 2), fix(q.lon, 2), q.depth, fix(q.mag), Math.round(q.km)]));
  const known = ancient.filter(q => q.mag || q.mmi).sort((a, b) => (b.mag || b.mmi * .7) - (a.mag || a.mmi * .7)).slice(0, 12);
  if (known.length) flow.table("Tarihsel dönemde 150 km çevrede kayıtlara geçmiş başlıca depremler", [["Tarih", 1.2], ["Enlem (K)", 1], ["Boylam (D)", 1], ["Büyüklük", 1], ["Şiddet", 1], ["Uzaklık (km)", 1]], known.sort((a, b) => a.year - b.year).map(q => [day(q), fix(q.lat, 2), fix(q.lon, 2), q.mag ? fix(q.mag) : "–", q.mmi ? ROMAN[Math.min(10, q.mmi)] : "–", Math.round(q.km)]));

  flow.head("3.2. Güncel Etkinliğin Değerlendirilmesi", false);
  flow.text([`Bu büyüklükteki depremler Türkiye ve yakın çevresinde sık meydana gelir; ${zones.length ? "merkez üssü yakınında hissedilebilir, " : ""}genel olarak hasara yol açmaz.`, "Bu büyüklükteki depremler merkez üssü çevresinde belirgin biçimde hissedilir; dayanımı düşük yapılarda sınırlı hasar görülebilir.", "Bu büyüklükteki depremler, merkez üssüne yakın alanlarda ve özellikle dayanımı düşük yapılarda hasara yol açabilir.", "Bu büyüklükteki depremler geniş bir alanda kuvvetli sarsıntı oluşturur ve merkez üssü çevresinde ağır hasara yol açabilir.", "Bu büyüklükteki depremler çok geniş bir alanda etkili olur ve yaygın yıkıma yol açabilir."][Math.max(0, Math.min(4, Math.floor(e.mag + .05) - 3))] + (deep ? " Odağın derin olması, yüzeydeki en büyük sarsıntıyı azaltır." : ""));
  flow.text("Depremlerden sonra aynı bölgede artçı depremler meydana gelmesi beklenen bir durumdur. Artçı depremlerin sıklığı genel olarak zamanla azalır; ancak bu azalma, daha sonra hissedilir ya da daha büyük bir depremin meydana gelmeyeceği anlamına gelmez. Bir depremin yeri, zamanı ve büyüklüğü bugünkü bilimsel yöntemlerle önceden belirlenememektedir.");
  if (P.near(e.lat, e.lon, 150).some(([, i]) => home(i))) {
    flow.head("3.3. Deprem Tehlikesi", false);
    flow.text("Türkiye Deprem Tehlike Haritası, 18 Mart 2018 tarihli Resmî Gazete'de yayımlanmış ve 1 Ocak 2019'da yürürlüğe girmiştir. Harita, yapıların tasarımında esas alınacak en büyük yer ivmesi (PGA), en büyük yer hızı (PGV) ve spektral ivme değerlerini dört ayrı deprem yer hareketi düzeyi için verir. Herhangi bir konumun tehlike değerleri AFAD'ın etkileşimli uygulamasından sorgulanabilir:");
    flow.y -= 4; flow.url("", "https://tdth.afad.gov.tr");
  }

  /* ---------- 4. odak mekanizması ---------- */
  await yieldTurn();
  flow.head("4. Odak Mekanizması Çözümü");
  const main = m.style.split(" (")[0], extra = m.style.match(/\((.+) bileşenli\)/)?.[1], slip = r => Math.abs(r) < 90 ? "sol yanal" : "sağ yanal", [p1, p2] = m.planes, wide1 = Math.max({ A: 15, B: 25, C: 30 }[m.quality], Math.round((m.spread ?? 0) / 5) * 5), spread = m.quality === "C" ? `${wide1}° ve üzerinde` : `yaklaşık ${wide1}°`;
  flow.text(m.kind === "mt" ? `Depremin odak mekanizması, bölgesel moment tensörü ters çözümü ile hesaplanmıştır. Bu yöntemde, ${m.n ?? m.fits.length} istasyonun uzun periyotlu üç bileşen kayıtları, farklı odak derinlikleri için hesaplanan kuramsal dalga şekilleriyle karşılaştırılır ve kayıtlara en iyi uyan kaynak belirlenir. En iyi uyum ${fix(m.depth, 0)} km merkez derinliğinde, %${Math.round(m.vr)} dalga uyumu ile elde edilmiştir. Çözümün çift kuvvet çifti bileşeni %${Math.round(m.dc)} oranındadır.`
    : `Depremin odak mekanizması, ${[m.n && `${m.n} istasyonda P dalgasının ilk hareket yönü`, m.waves && `${m.waves} istasyonun üç bileşen dalga şekilleri`].filter(v => v).join(" ile ")} kullanılarak hesaplanmıştır. Bu yöntemde olası bütün doğrultu, eğim ve kayma açıları taranır, her düzlemin gözlemlere uyumundan olasılığı hesaplanır ve en olası fay düzlemleri belirlenir.${m.n ? ` İlk hareket yönlerinin %${Math.round(100 - 100 * m.misfit)} oranındaki bölümü çözümle uyumludur.` : ""}`);
  flow.text(`Çözüme göre deprem, **${main.toLowerCase()}${extra ? ` (${extra} bileşenli)` : ""}** bir faylanma ile meydana gelmiştir. ${{ Normal: "Bu faylanma türünde fay düzleminin üstündeki blok aşağı doğru hareket eder" + (deep ? "." : "; yer kabuğunun gerildiği bölgelerde görülür."), Ters: "Bu faylanma türünde fay düzleminin üstündeki blok yukarı doğru hareket eder" + (deep ? "." : "; yer kabuğunun sıkıştığı bölgelerde görülür.") }[main] ?? `Bu faylanma türünde fayın iki yanındaki bloklar yatay yönde birbirine göre kayar. Hareket, ${trend(p1[0])} uzanımlı düzlem üzerinde ${slip(p1[2])}, ${trend(p2[0])} uzanımlı düzlem üzerinde ${slip(p2[2])} niteliktedir.`} Odak mekanizması, iki düzlemden hangisinin gerçek fay olduğunu tek başına göstermez.`);
  const [pway, tway] = [m.axes.P, m.axes.T].map(([az, down]) => down > 60 ? null : trend(az));                                              // dik eksenin yatay yönü anlamsızdır
  flow.text(`Basınç (P) ekseni ${pway ? pway + (tway ? "" : " doğrultusunda") : "düşeye yakın"}, gerilme (T) ekseni ${tway ? `${tway} doğrultusundadır` : "düşeye yakındır"}. Çözümün niteliği ${m.quality} (${GRADE[m.quality]}) düzeyindedir; açıların belirsizliği ${spread} olarak değerlendirilmelidir.`);
  flow.table("Odak mekanizması çözüm parametreleri", [["Doğrultu 1\n(°)", 1], ["Eğim 1\n(°)", .9], ["Kayma 1\n(°)", .9], ["Doğrultu 2\n(°)", 1], ["Eğim 2\n(°)", .9], ["Kayma 2\n(°)", .9], ["Derinlik\n(km)", 1], ["Büyüklük", 1]], [[...[...p1, ...p2].map(v => fix(v, 0)), fix(m.kind === "mt" ? m.depth : e.depth), m.kind === "mt" ? `Mw ${fix(m.mw)}` : size]]);
  flow.figure([125, 135], "Odak mekanizmasının alt yarımküre izdüşümü. Koyu alan sıkışma, açık alan genişleme bölgesini; P basınç, T gerilme eksenini gösterir.", (y, h) => {
    const R = h / 2 - 6, x = LEFT + R + 26, g = flow.grid([["Eksen", 1.5, "left"], ["Azimut (°)", 1], ["Dalım (°)", 1]], [["Basınç (P)", ...m.axes.P], ["Gerilme (T)", ...m.axes.T], ["Nötr (B)", ...m.axes.B]], { x: LEFT + 2 * R + 66, width: WIDE - 2 * R - 80 });
    ball(doc, m, x, y + h / 2, R, { letters: true }); g.draw(y + (h - g.h) / 2);
  });
  chart(Math.max(115, wide / 2.6), [185, 300], "Odak mekanizması haritası. Mavi oklar basınç (P), kırmızı oklar gerilme (T) yönüdür.", c => {
    const [x, y] = c.at(e.lat, e.lon), R = 27, tip = (az, r) => [x + r * Math.sin(az * RAD), y - r * Math.cos(az * RAD)];
    for (const [[az, down], color, inward] of [[m.axes.P, TONE.blue, true], [m.axes.T, TONE.red, false]]) for (const a of [az, az + 180]) {                 // dik eksenin yatay yönü kısadır
      const far = R + 12 + 34 * Math.max(.25, Math.cos(down * RAD)), [from, to] = inward ? [far, R + 6] : [R + 6, far], back = to + (inward ? 9 : -9), wing = d => { const [p, q] = tip(a, back); return [p + d * Math.cos(a * RAD), q + d * Math.sin(a * RAD)]; };
      doc.draw(doc.poly([tip(a, from), tip(a, back)], false), { stroke: color, width: 4 }); doc.draw(doc.poly([tip(a, to), wing(6), wing(-6)]), { fill: color });
    }
    ball(doc, m, x, y, R); c.busy.push([x - 72, y - 72, x + 72, y + 72]); c.scale(); c.legend([[(x, y) => doc.draw(doc.rect(x - 7, y - 1.6, 14, 3.2), { fill: TONE.blue }), "Basınç (P)"], [(x, y) => doc.draw(doc.rect(x - 7, y - 1.6, 14, 3.2), { fill: TONE.red }), "Gerilme (T)"], line]);
  });
  if (m.kind === "mt") {
    const fits = [...m.fits].sort((a, b) => a.d - b.d).slice(0, 8);
    flow.figure([36 * fits.length + 20, 42 * fits.length + 20], "Kaydedilen (koyu) ve hesaplanan (kırmızı) dalga şekillerinin karşılaştırması", (y, h) => {
      const x = LEFT + 92, w = (WIDE - 92) / 3, row = (h - 16) / fits.length;
      ["Düşey", "Radyal", "Teğetsel"].forEach((s, i) => doc.text(s, x + w * (i + .5), y + 9, { size: 9, font: "b", align: "center" }));
      fits.forEach((f, r) => {
        const b = y + 16 + row * (r + .5);
        doc.draw(doc.poly([[LEFT, b - row / 2], [LEFT + WIDE, b - row / 2]], false), { stroke: TONE.rule, width: .4 });
        doc.text(f.key, LEFT, b - 5, { size: 8.5, font: "b" }); doc.text(`${Math.round(f.d)} km, ${Math.round(f.az)}°`, LEFT, b + 5, { size: 8, color: TONE.dim }); doc.text(`uyum %${Math.round(f.vr)}`, LEFT, b + 14, { size: 8, color: TONE.dim });
        for (let i = 0; i < 3; i++) for (const [d, stroke] of [[f.data[i], TONE.ink], [f.syn[i], TONE.red]]) if (d?.length > 1) doc.draw(doc.poly(d.map((v, k) => [x + w * i + 5 + (w - 10) * k / (d.length - 1), b - Math.max(-1.2, Math.min(1.2, v / 100)) * row * .38]), false), { stroke, width: .9 });
      });
    });
    if (m.curve?.length > 2) flow.figure([140, 165], "Dalga uyumunun kaynak derinliğine göre değişimi. Koyu nokta seçilen derinliktir.", (y, h) => {
      const x = LEFT + 50, w = WIDE - 70, z1 = Math.max(...m.curve.map(p => p[0])) * 1.05, lo = Math.min(0, ...m.curve.map(p => p[1])), hi = Math.max(20, ...m.curve.map(p => p[1])) * 1.15, at = ([z, v]) => [x + w * z / z1, y + (h - 28) * (hi - v) / (hi - lo)];
      flow.axes(x, y, w, h - 28, steps(0, z1, 8).map(v => [v / z1, String(v)]), steps(lo, hi, 5).map(v => [(v - lo) / (hi - lo), String(v)]), "Derinlik (km)", "Dalga uyumu (%)");
      doc.draw(doc.poly(m.curve.map(at), false), { stroke: TONE.blue, width: 1.4 });
      for (const p of m.curve) doc.draw(doc.circle(...at(p), p[0] === m.depth ? 4 : 2.2), { fill: p[0] === m.depth ? TONE.ink : TONE.blue });
    });
  }

  /* ---------- 5. hazırlık ---------- */
  flow.head("5. Afete Hazırlık");
  flow.text("Türkiye'nin büyük bölümü deprem tehlikesi altındadır. Depremin zarar vermesi, büyük ölçüde yapıların dayanımına ve önceden yapılan hazırlığa bağlıdır. Aşağıdaki önlemler, olası bir depremde can ve mal kaybını azaltır.");
  for (const s of ["**Yapı güvenliği:** Oturulan yapının deprem dayanımı yetkili kuruluşlara inceletilmeli, taşıyıcı duvar, kolon ve kirişlere hiçbir biçimde zarar verilmemelidir.", "**Eşyaların sabitlenmesi:** Devrilebilecek dolap, raf ve beyaz eşya duvara sabitlenmeli; yatakların üzerinde ağır eşya bulundurulmamalıdır.", "**Aile afet planı:** Evdeki güvenli yerler, çıkış yolları, buluşma noktası ve bölge dışından aranacak bir kişi önceden belirlenmelidir.",
    "**Afet ve acil durum çantası:** İçme suyu, dayanıklı yiyecek, ilk yardım gereçleri, sürekli kullanılan ilaçlar, el feneri, pilli radyo, düdük, yedek pil ve önemli belgelerin kopyaları kolay ulaşılan bir yerde hazır tutulmalıdır.", "**Deprem anında:** Sağlam bir masanın yanında ya da altında “Çök–Kapan–Tutun” hareketi uygulanmalı, sarsıntı bitene kadar pencerelerden ve devrilebilecek eşyalardan uzak durulmalıdır. Merdiven ve asansör kullanılmamalı, balkona çıkılmamalıdır.", "**Deprem sonrasında:** Gaz, elektrik ve su kapatılmalı; hasarlı yapılara girilmemeli, toplanma alanına gidilmelidir. Toplanma alanları e-Devlet üzerinden öğrenilebilir.", "**İletişim:** Acil durumlar dışında telefon kullanılmamalı, acil yardım için 112 aranmalı, yalnız resmî kurumların açıklamaları izlenmelidir."]) flow.text(s, { x: LEFT + 18, width: WIDE - 18, after: 5, bullet: "•" });
  flow.y += 3;

  /* ---------- kaynaklar ---------- */
  flow.head("Kaynaklar");
  const names = new Map(), cite = s => flow.text(s, { size: 9.5, lead: 12, after: 3, align: "left" });
  for (const code of nets) { const [name, doi] = data.networks[code] ?? [`${code} ağı`, ""]; (names.get(name) ?? names.set(name, []).get(name)).push(doi ? `${code}, doi:${doi}` : code); }
  for (const [key, text] of SOURCES) if (flow.said.includes(key)) cite(text);
  cite(`İstasyon kayıtları: ${[...names].map(([name, codes]) => `${name} (${codes.join("; ")})`).join("; ")}.`);
  cite("Harita verileri: kıyı ve sınırlar Natural Earth; yükseklik NOAA National Centers for Environmental Information; yerleşim adları GeoNames (CC BY 4.0).");
  flow.url("Depremin güncel çözümü: ", `${SITE}#${e.id}`, 9.5);

  doc.pages.forEach((p, i) => { if (i) { doc.ops = p.ops; doc.text(`${i + 1} / ${doc.pages.length}`, mid, 806, { size: 10, align: "center" }); } });
  return doc.save({ title: `${title(e)} depremi, ${size}, ${long(e.t0)}`, author: NAME, date: now });
}
