/* Küçük PDF yazıcısı: gömülü yazı tipi, satır bölme, çizgi ve dolgu, saydamlık, resim, bağlantı. Başlangıç sayfanın sol üst köşesi, birim punto (1/72 inç), renkler "#rrggbb".
   Yazı tipleri rapor_veri.py'nin hazırladığı biçimdedir: { data, size, chars, ids, widths, box } */
const n = v => String(Math.round(v * 100) / 100), n1 = v => String(Math.round(v * 10) / 10), n4 = v => String(Math.round(v * 1e4) / 1e4 || 0), hex = v => v.toString(16).toUpperCase().padStart(4, "0");
const rgb = c => [1, 3, 5].map(i => Math.round(parseInt(c.slice(i, i + 2), 16) / .255) / 1000).join(" "), utf16 = s => Array.from({ length: s.length }, (_, i) => hex(s.charCodeAt(i))).join("");
const deflate = async text => new Uint8Array(await new Response(new Response(text).body.pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
export const unpack = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

const FONT_CACHE = new WeakMap(), CMAP_CACHE = new WeakMap();
const fontBytes = f => { let b = FONT_CACHE.get(f); if (!b) FONT_CACHE.set(f, b = unpack(f.data)); return b; };
const cmapBytes = f => {
  let p = CMAP_CACHE.get(f.raw);
  if (!p) {
    const pairs = [...f.map].map(([c, g]) => `<${hex(g)}> <${utf16(c)}>`), groups = [];
    while (pairs.length) { const g = pairs.splice(0, 100); groups.push(`${g.length} beginbfchar\n${g.join("\n")}\nendbfchar`); }
    p = deflate(`/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CMapName /Harfler def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n${groups.join("\n")}\nendcmap\nend\nend`);
    CMAP_CACHE.set(f.raw, p);
  }
  return p;
};

export class Pdf {
  constructor(fonts, { paper, ink, W = 595.28, H = 841.89 }) {
    Object.assign(this, { paper, ink, W, H, pages: [], objs: [], alphas: new Set(), forms: [] });
    this.fonts = Object.fromEntries(Object.entries(fonts).map(([k, f]) => {
      const map = new Map();
      for (let i = 0; i < f.chars.length; i++) map.set(f.chars[i], f.ids[i]);
      return [k, { ...f, raw: f, map, q: map.get("?") }];
    }));
  }
  page() {
    this.ops = [`1 0 0 -1 0 ${n(this.H)} cm`, `${rgb(this.paper)} rg`, `0 0 ${n(this.W)} ${n(this.H)} re f`];
    this.pages.push({ ops: this.ops, links: [] });
  }

  /* ---------- yazı: size punto, y yazının oturduğu çizgi ---------- */
  ids(s, font) { const { map, q } = this.fonts[font], out = []; for (const c of s) out.push(map.get(c) ?? q); return out; }
  width(s, { font = "r", size = 11 } = {}) {
    const { map, widths, q } = this.fonts[font];
    let sum = 0;
    for (const c of s) sum += widths[map.get(c) ?? q];
    return sum * size / 1000;
  }
  text(s, x, y, { font = "r", size = 11, color = this.ink, align = "left", angle = 0, halo = null } = {}) {
    const w = align === "left" ? 0 : this.width(s, { font, size }) * (align === "center" ? .5 : 1), a = angle * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a);
    const body = `/F${font} ${n(size)} Tf\n${[cos, -sin, -sin, -cos].map(n4).join(" ")} ${n(x - w * cos)} ${n(y + w * sin)} Tm\n[<${this.ids(s, font).map(hex).join("")}>] TJ`;
    if (halo) this.ops.push("q", `${rgb(halo)} RG ${n(size * .22)} w 1 j`, "BT", "1 Tr", body, "ET", "Q");                          // haritada çizgilerin üstünde okunsun
    this.ops.push(`${rgb(color)} rg`, "BT", body, "ET");
  }
  /* **…** arası kalındır. → satırlar: [{ words: [{ parts: [[yazı, yazı tipi]], w }], last }] */
  wrap(text, width, { font = "r", size = 11 } = {}) {
    const gap = this.width(" ", { font, size }), lines = [];
    let bold = false, words = [], used = 0;
    const put = word => { if (words.length && used + gap + word.w > width + .01) { lines.push({ words }); words = []; used = 0; } used += word.w + (words.length ? gap : 0); words.push(word); };
    for (const raw of text.split(" ")) {
      let parts = raw.split("**").map((s, i) => { if (i) bold = !bold; return [s, bold ? "b" : font]; }).filter(([s]) => s);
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
    for (const [i, { parts }] of words.entries()) for (const [k, [s, f]] of parts.entries()) {
      if (f !== now) { flush(); out.push(`/F${f} ${n(size)} Tf`); if (!now) out.push(`1 0 0 -1 ${n(from)} ${n(y)} Tm`); now = f; }
      const end = k === parts.length - 1 && i < words.length - 1;
      run += `<${this.ids(end ? `${s} ` : s, f).map(hex).join("")}>${end ? n((this.width(" ", { font: f, size }) - gap) / size * 1000) : ""}`;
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
  poly(points, close = true) { return points.map(([x, y], i) => `${n1(x)} ${n1(y)} ${i ? "l" : "m"}`).join("\n") + (close ? "\nh" : ""); }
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
      const name = `SISMAR+LiberationSerif${{ b: "-Bold", i: "-Italic" }[k] ?? ""}`;
      const file = add(`/Length1 ${f.size} /Filter /FlateDecode`, fontBytes(f.raw));
      const desc = add(`<< /Type /FontDescriptor /FontName /${name} /Flags ${k === "i" ? 70 : 6} /FontBBox [${f.box.join(" ")}] /ItalicAngle ${k === "i" ? -16 : 0} /Ascent 891 /Descent -216 /CapHeight 662 /StemV ${k === "b" ? 140 : 80} /FontFile2 ${ref(file)} >>`);
      const uni = add("/Filter /FlateDecode", packedCmaps[idx]);
      fonts.push(`/F${k} ${ref(add(`<< /Type /Font /Subtype /Type0 /BaseFont /${name} /Encoding /Identity-H /ToUnicode ${ref(uni)} /DescendantFonts [<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${name} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /CIDToGIDMap /Identity /FontDescriptor ${ref(desc)} /DW 500 /W [0 [${f.widths.join(" ")}]] >>] >>`))}`);
    }
    const forms = this.forms.map((f, i) => `/X${i + 1} ${ref(add(f.dict, f.data))}`), states = [...this.alphas].map(v => `/A${v} << /ca ${v / 100} /CA ${v / 100} >>`);
    const res = add(`<< /Font << ${fonts.join(" ")} >> /XObject << ${forms.join(" ")} >> /ExtGState << ${states.join(" ")} >> >>`), tree = objs.length + 2 * this.pages.length + 1, kids = [];
    for (let idx = 0; idx < this.pages.length; idx++) {
      const p = this.pages[idx], content = add("/Filter /FlateDecode", packedPages[idx]);
      kids.push(ref(add(`<< /Type /Page /Parent ${ref(tree)} /MediaBox [0 0 ${n(this.W)} ${n(this.H)}] /Contents ${ref(content)}${p.links.length ? ` /Annots [${p.links.join(" ")}]` : ""} >>`)));
    }
    add(`<< /Type /Pages /Count ${kids.length} /Kids [${kids.join(" ")}] /Resources ${ref(res)} >>`);
    const info = add(`<< /Title <FEFF${utf16(title)}> /Author <FEFF${utf16(author)}> /CreationDate (D:${new Date(date * 1000).toISOString().replace(/\D/g, "").slice(0, 14)}Z) >>`), root = add(`<< /Type /Catalog /Pages ${ref(tree)} /Lang (tr-TR) /ViewerPreferences << /DisplayDocTitle true >> >>`);
    const text = new TextEncoder(), out = [], at = [];
    let size = 0;
    const write = b => { b = typeof b === "string" ? text.encode(b) : b; out.push(b); size += b.length; };
    write("%PDF-1.7\n"); write(Uint8Array.of(37, 226, 227, 207, 211, 10));
    for (const [i, { dict, data }] of objs.entries()) {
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
