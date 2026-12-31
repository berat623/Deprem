/* Küçük PDF yazıcısı: gömülü yazı tipi, satır bölme, çizgi ve dolgu, saydamlık, resim, bağlantı. Başlangıç sayfanın sol üst köşesi, birim punto (1/72 inç), renkler "#rrggbb".
   Yazı tipleri rapor_veri.py'nin hazırladığı biçimdedir: { data, size, chars, ids, widths, box } */
const ENC = new TextEncoder();
const HEX = Array.from({ length: 512 }, (_, v) => v.toString(16).toUpperCase().padStart(4, "0"));
const hex = v => v < 512 ? HEX[v] : v.toString(16).toUpperCase().padStart(4, "0");
const n = v => String(Math.round(v * 100) / 100), n4 = v => String(Math.round(v * 1e4) / 1e4 || 0);
const RGB_CACHE = new Map();
const rgb = c => {
  let out = RGB_CACHE.get(c);
  if (!out) {
    out = [1, 3, 5].map(i => Math.round(parseInt(c.slice(i, i + 2), 16) / .255) / 1000).join(" ");
    RGB_CACHE.set(c, out);
  }
  return out;
};
const utf16 = s => { let out = ""; for (let i = 0; i < s.length; i++) out += hex(s.charCodeAt(i)); return out; };
const deflate = async text => new Uint8Array(await new Response(new Response(text).body.pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
export const unpack = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

/* Yazı tipi baytları ve ToUnicode CMap çıktıları işçi ömrü boyunca saklanır: art arda raporlarda yeniden açılmaz/sıkıştırılmaz */
const FONT_CACHE = new Map(), CMAP_CACHE = new Map(), PREP_CACHE = new WeakMap();
const fontKey = f => `${f.size}:${f.chars.length}:${f.box[0]}:${f.box[2]}`;
const fontBytes = f => {
  const k = fontKey(f);
  let b = FONT_CACHE.get(k);
  if (!b) {
    b = unpack(f.data);
    if (FONT_CACHE.size > 12) FONT_CACHE.clear();
    FONT_CACHE.set(k, b);
  }
  return b;
};
const cmapBytes = f => {
  const k = fontKey(f.raw);
  let p = CMAP_CACHE.get(k);
  if (!p) {
    const pairs = [...f.map].map(([c, g]) => `<${hex(g)}> <${utf16(c)}>`), groups = [];
    while (pairs.length) { const g = pairs.splice(0, 100); groups.push(`${g.length} beginbfchar\n${g.join("\n")}\nendbfchar`); }
    p = deflate(`/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CMapName /Harfler def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n${groups.join("\n")}\nendcmap\nend\nend`);
    if (CMAP_CACHE.size > 12) CMAP_CACHE.clear();
    CMAP_CACHE.set(k, p);
  }
  return p;
};
const prepFont = f => {
  let p = PREP_CACHE.get(f);
  if (p) return p;
  const map = new Map();
  for (let i = 0; i < f.chars.length; i++) map.set(f.chars[i], f.ids[i]);
  const q = map.get("?"), asciiId = new Uint16Array(128), asciiW = new Uint16Array(128);
  for (let c = 0; c < 128; c++) { const g = map.get(String.fromCharCode(c)) ?? q; asciiId[c] = g; asciiW[c] = f.widths[g]; }
  const wStr = f.widths.join(" ");
  PREP_CACHE.set(f, p = { ...f, raw: f, map, q, asciiId, asciiW, wStr });
  return p;
};

export class Pdf {
  constructor(fonts, { paper, ink, W = 595.28, H = 841.89 }) {
    Object.assign(this, { paper, ink, W, H, pages: [], objs: [], alphas: new Set(), forms: [] });
    this.fonts = Object.fromEntries(Object.entries(fonts).map(([k, f]) => [k, prepFont(f)]));
  }
  page() {
    this.ops = [`1 0 0 -1 0 ${n(this.H)} cm`, `${rgb(this.paper)} rg`, `0 0 ${n(this.W)} ${n(this.H)} re f`];
    this.pages.push({ ops: this.ops, links: [] });
  }

  /* ---------- yazı: size punto, y yazının oturduğu çizgi ---------- */
  hexIds(s, font) {
    const { map, q, asciiId } = this.fonts[font];
    let out = "";
    for (let i = 0, len = s.length; i < len; i++) {
      const code = s.charCodeAt(i);
      const g = code < 128 ? asciiId[code] : (map.get(s[i]) ?? q);
      out += hex(g);
    }
    return out;
  }
  width(s, { font = "r", size = 11 } = {}) {
    const { map, widths, q, asciiW } = this.fonts[font];
    let sum = 0;
    for (let i = 0, len = s.length; i < len; i++) {
      const code = s.charCodeAt(i);
      sum += code < 128 ? asciiW[code] : widths[map.get(s[i]) ?? q];
    }
    return sum * size / 1000;
  }
  text(s, x, y, { font = "r", size = 11, color = this.ink, align = "left", angle = 0, halo = null } = {}) {
    const w = align === "left" ? 0 : this.width(s, { font, size }) * (align === "center" ? .5 : 1), a = angle * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a);
    const body = `/F${font} ${n(size)} Tf\n${[cos, -sin, -sin, -cos].map(n4).join(" ")} ${n(x - w * cos)} ${n(y + w * sin)} Tm\n[<${this.hexIds(s, font)}>] TJ`;
    if (halo) this.ops.push("q", `${rgb(halo)} RG ${n(size * .22)} w 1 j`, "BT", "1 Tr", body, "ET", "Q");                          // haritada çizgilerin üstünde okunsun
    this.ops.push(`${rgb(color)} rg`, "BT", body, "ET");
  }
  /* **…** arası kalındır. → satırlar: [{ words: [{ parts: [[yazı, yazı tipi]], w }], last }] */
  wrap(text, width, { font = "r", size = 11 } = {}) {
    const gap = this.width(" ", { font, size }), lines = [];
    let bold = false, words = [], used = 0;
    const put = word => { if (words.length && used + gap + word.w > width + .01) { lines.push({ words }); words = []; used = 0; } used += word.w + (words.length ? gap : 0); words.push(word); };
    for (const raw of text.split(" ")) {
      let parts = raw.includes("**") ? raw.split("**").map((s, i) => { if (i) bold = !bold; return [s, bold ? "b" : font]; }).filter(([s]) => s) : [[raw, bold ? "b" : font]];
      const size1 = p => p.reduce((sum, [s, f]) => sum + this.width(s, { font: f, size }), 0);
      while (parts.length === 1 && size1(parts) > width) {                      // satıra sığmayan sözcük (adresler) bölünür
        const [[s, f]] = parts; let k = s.length - 1;
        while (k > 1 && this.width(s.slice(0, k), { font: f, size }) > width) k--;
        put({ parts: [[s.slice(0, k), f]], w: this.width(s.slice(0, k), { font: f, size }) }); parts = [[s.slice(k), f]];
      }
      put({ parts, w: size1(parts) });
    }
    return [...lines, { words, last: true }];
  }
  /* Bir satır. align: justify iki yana yaslar */
  line({ words, last }, x, y, width, { font = "r", size = 11, color = this.ink, align = "justify" } = {}) {
    const space = this.width(" ", { font, size }), used = words.reduce((sum, w) => sum + w.w, 0), gap = align === "justify" && !last && words.length > 1 ? (width - used) / (words.length - 1) : space;
    const from = x + { center: .5, right: 1 }[align] * (width - used - space * (words.length - 1) || 0) || x, out = [`${rgb(color)} rg`, "BT"];
    let now = null, run = "";
    const flush = () => { if (run) out.push(`[${run}] TJ`); run = ""; };
    for (let i = 0; i < words.length; i++) {
      const { parts } = words[i];
      for (let k = 0; k < parts.length; k++) {
        const [s, f] = parts[k];
        if (f !== now) { flush(); out.push(`/F${f} ${n(size)} Tf`); if (!now) out.push(`1 0 0 -1 ${n(from)} ${n(y)} Tm`); now = f; }
        const end = k === parts.length - 1 && i < words.length - 1;
        run += `<${this.hexIds(end ? `${s} ` : s, f)}>${end ? n((this.width(" ", { font: f, size }) - gap) / size * 1000) : ""}`;
      }
    }
    flush();
    this.ops.push(...out, "ET");
  }
  /* y: üst kenar. → yükseklik */
  para(text, x, y, width, { lead = 15, ...style } = {}) {
    const lines = this.wrap(text, width, style);
    lines.forEach((l, i) => this.line(l, x, y + lead * (i + .75), width, style));
    return lead * lines.length;
  }
  link(x, y, w, h, url) { this.pages.at(-1).links.push(`<< /Type /Annot /Subtype /Link /Border [0 0 0] /Rect [${n(x)} ${n(this.H - y - h)} ${n(x + w)} ${n(this.H - y)}] /A << /S /URI /URI (${url}) >> >>`); }

  /* ---------- çizim: d yolun komutları ---------- */
  rect(x, y, w, h) { return `${n(x)} ${n(y)} ${n(w)} ${n(h)} re`; }
  poly(points, close = true) {
    const len = points.length;
    if (!len) return "";
    const out = new Array(len);
    for (let i = 0; i < len; i++) {
      const p = points[i];
      out[i] = `${Math.round(p[0] * 10) / 10} ${Math.round(p[1] * 10) / 10} ${i ? "l" : "m"}`;
    }
    return close ? `${out.join("\n")}\nh` : out.join("\n");
  }
  circle(x, y, r) { const k = .5523 * r; return `${n(x + r)} ${n(y)} m\n` + [[r, k, k, r, 0, r], [-k, r, -r, k, -r, 0], [-r, -k, -k, -r, 0, -r], [k, -r, r, -k, r, 0]].map(c => `${c.map((v, i) => n(v + (i % 2 ? y : x))).join(" ")} c`).join("\n") + "\nh"; }
  alpha(a) { const v = Math.round(a * 100); this.alphas.add(v); return `/A${v} gs`; }
  draw(d, { fill, stroke, width = .6, dash, alpha = 1, even = false } = {}) {
    if (!d) return;
    this.ops.push("q", ...[alpha < 1 && this.alpha(alpha), fill && `${rgb(fill)} rg`, stroke && `${rgb(stroke)} RG ${n(width)} w 1 j 1 J`, dash && `[${dash.join(" ")}] 0 d`].filter(Boolean), d, (fill ? stroke ? "B" : "f" : "S") + (fill && even ? "*" : ""), "Q");
  }
  clip(d, inside) { this.ops.push("q", d, "W n"); inside(); this.ops.push("Q"); }
  /* Yinelenen çizim ya da JPEG. data sıkıştırılmış olarak gelir. → adı */
  form(dict, data) { this.forms.push({ dict, data }); return `X${this.forms.length}`; }
  jpeg(data, w, h) { return this.form(`/Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Interpolate true /Filter /DCTDecode`, data); }
  put(name, matrix, { fill, alpha = 1 } = {}) { this.ops.push("q", ...[alpha < 1 && this.alpha(alpha), fill && `${rgb(fill)} rg`].filter(Boolean), `${matrix.map(n4).join(" ")} cm`, `/${name} Do`, "Q"); }
  picture(name, x, y, w, h) { this.put(name, [w, 0, 0, -h, x, y + h]); }

  /* ---------- dosya ---------- */
  async save({ title = "", author = "", date = 0 } = {}) {
    const objs = [], add = (dict, data) => objs.push({ dict, data }), ref = id => `${id} 0 R`;
    const fontEntries = Object.entries(this.fonts);
    const [packedCmaps, packedPages] = await Promise.all([
      Promise.all(fontEntries.map(([, f]) => cmapBytes(f))),
      Promise.all(this.pages.map(p => deflate(p.ops.join("\n")))),
    ]);
    const fonts = [];
    for (let idx = 0; idx < fontEntries.length; idx++) {
      const [k, f] = fontEntries[idx];
      const name = `SISMAR+Poppins${{ b: "-SemiBold", i: "-Italic" }[k] ?? ""}`;
      const file = add(`/Length1 ${f.size} /Filter /FlateDecode`, fontBytes(f.raw));
      const desc = add(`<< /Type /FontDescriptor /FontName /${name} /Flags ${k === "i" ? 96 : 32} /FontBBox [${f.box.join(" ")}] /ItalicAngle ${k === "i" ? -12 : 0} /Ascent 1050 /Descent -350 /CapHeight 700 /StemV ${k === "b" ? 120 : 80} /FontFile2 ${ref(file)} >>`);
      const uni = add("/Filter /FlateDecode", packedCmaps[idx]);
      fonts.push(`/F${k} ${ref(add(`<< /Type /Font /Subtype /Type0 /BaseFont /${name} /Encoding /Identity-H /ToUnicode ${ref(uni)} /DescendantFonts [<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${name} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /CIDToGIDMap /Identity /FontDescriptor ${ref(desc)} /DW 500 /W [0 [${f.wStr}]] >>] >>`))}`);
    }
    const forms = this.forms.map((f, i) => `/X${i + 1} ${ref(add(f.dict, f.data))}`), states = [...this.alphas].map(v => `/A${v} << /ca ${v / 100} /CA ${v / 100} >>`);
    const res = add(`<< /Font << ${fonts.join(" ")} >> /XObject << ${forms.join(" ")} >> /ExtGState << ${states.join(" ")} >> >>`), tree = objs.length + 2 * this.pages.length + 1, kids = [];
    for (let idx = 0; idx < this.pages.length; idx++) {
      const p = this.pages[idx], content = add("/Filter /FlateDecode", packedPages[idx]);
      kids.push(ref(add(`<< /Type /Page /Parent ${ref(tree)} /MediaBox [0 0 ${n(this.W)} ${n(this.H)}] /Contents ${ref(content)}${p.links.length ? ` /Annots [${p.links.join(" ")}]` : ""} >>`)));
    }
    add(`<< /Type /Pages /Count ${kids.length} /Kids [${kids.join(" ")}] /Resources ${ref(res)} >>`);
    const info = add(`<< /Title <FEFF${utf16(title)}> /Author <FEFF${utf16(author)}> /CreationDate (D:${new Date(date * 1000).toISOString().replace(/\D/g, "").slice(0, 14)}Z) >>`), root = add(`<< /Type /Catalog /Pages ${ref(tree)} /Lang (tr-TR) /ViewerPreferences << /DisplayDocTitle true >> >>`);
    const out = [], at = [];
    let size = 0;
    const write = b => { b = typeof b === "string" ? ENC.encode(b) : b; out.push(b); size += b.length; };
    write("%PDF-1.7\n"); write(Uint8Array.of(37, 226, 227, 207, 211, 10));
    for (let i = 0; i < objs.length; i++) {
      const { dict, data } = objs[i];
      at.push(size); write(`${i + 1} 0 obj\n`);
      if (data) { write(`<< ${dict} /Length ${data.length} >>\nstream\n`); write(data); write("\nendstream"); } else write(dict);
      write("\nendobj\n");
    }
    const xref = size;
    write(`xref\n0 ${at.length + 1}\n0000000000 65535 f \n${at.map(v => `${String(v).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${at.length + 1} /Root ${ref(root)} /Info ${ref(info)} >>\nstartxref\n${xref}\n%%EOF\n`);
    const all = new Uint8Array(size);
    let i = 0;
    for (const b of out) { all.set(b, i); i += b.length; }
    return all;
  }
}
