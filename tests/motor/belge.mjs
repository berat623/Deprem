/* Testlerde PDF okuyucusu: yalnız kendi yazdığımız yapıyı tanır, bozuksa durur. Yazılar gömülü yazı tipinin harf tablosundan geri çevrilir */
import assert from "node:assert/strict";
import fs from "node:fs";
import zlib from "node:zlib";
import { unzip } from "../../bulut/src/rapor.js";

export const FILE = new Uint8Array(fs.readFileSync(new URL("../../deprem/data/rapor.bin", import.meta.url))), DATA = await unzip(FILE.buffer);

export function open(bytes) {
  const b = Buffer.from(bytes), raw = b.toString("latin1"), xref = Number(raw.match(/startxref\n(\d+)\n%%EOF\n$/)[1]);
  const table = raw.slice(xref).match(/^xref\n0 (\d+)\n/), objs = new Map();
  assert.ok(table, "adres tablosu");
  for (let i = 1; i < table[1]; i++) {
    const at = Number(raw.slice(xref + table[0].length + 20 * i, xref + table[0].length + 20 * i + 10)), head = `${i} 0 obj\n`;
    assert.equal(raw.slice(at, at + head.length), head, `${i}. nesnenin adresi`);
    const start = at + head.length, len = raw.slice(start).match(/^(.*?)\/Length (\d+)([^\n]*)>>\nstream\n/s), end = raw.indexOf("\nendobj\n", start);
    if (len && start + len.index + len[0].length <= end) {
      const from = start + len[0].length, body = b.subarray(from, from + Number(len[2]));
      assert.equal(raw.slice(from + body.length, from + body.length + 18), "\nendstream\nendobj\n", `${i}. akışın uzunluğu`);
      objs.set(i, { dict: len[0], data: /\/FlateDecode/.test(len[0]) ? zlib.inflateSync(body) : body });
    } else objs.set(i, { dict: raw.slice(start, end) });
  }
  const root = objs.get(Number(raw.match(/\/Root (\d+) 0 R/)[1])).dict, tree = objs.get(Number(root.match(/\/Pages (\d+) 0 R/)[1])).dict;
  const res = objs.get(Number(tree.match(/\/Resources (\d+) 0 R/)[1])).dict, fonts = {}, forms = {};
  for (const [, name, id] of res.matchAll(/\/F(\w) (\d+) 0 R/g)) {
    const f = objs.get(Number(id)).dict, map = new Map();
    for (const [, g, u] of objs.get(Number(f.match(/\/ToUnicode (\d+) 0 R/)[1])).data.toString().matchAll(/^<(\w{4})> <(\w+)>$/gm)) map.set(parseInt(g, 16), Buffer.from(u, "hex").swap16().toString("utf16le"));
    fonts[name] = { map, base: f.match(/\/BaseFont \/([^\s/]+)/)[1], widths: DATA.fonts[name].widths };
  }
  for (const [, name, id] of res.matchAll(/\/X(\w+) (\d+) 0 R/g)) forms[name] = objs.get(Number(id));
  const pages = [...tree.match(/\/Kids \[([^\]]*)\]/)[1].matchAll(/(\d+) 0 R/g)].map(([, id]) => {
    const page = objs.get(Number(id)).dict, ops = objs.get(Number(page.match(/\/Contents (\d+) 0 R/)[1])).data.toString("latin1"), runs = [];
    for (const [, body] of ops.matchAll(/\bBT\b(.*?)\bET\b/gs)) {
      if (/^1 Tr$/m.test(body)) continue;                                       // harfin çevresindeki açık çizgi
      let font, size, m, x = 0;                                                 // x: satırda gelinen yer
      for (const [, face, pt, matrix, list] of body.matchAll(/\/F(\w) ([\d.]+) Tf|((?:-?[\d.]+ ){6})Tm|\[([^\]]*)\] TJ/g)) {
        if (face) { font = face; size = Number(pt); } else if (matrix) { m = matrix.trim().split(" ").map(Number); x = m[4]; }
        else {
          const f = fonts[font]; let s = "", w = 0;
          for (const [, hex, move] of list.matchAll(/<(\w+)>|(-?[\d.]+)/g)) if (hex) for (let i = 0; i < hex.length; i += 4) { const g = parseInt(hex.slice(i, i + 4), 16); s += f.map.get(g) ?? "\ufffd"; w += f.widths[g]; } else w -= Number(move);
          runs.push({ text: s, font, size, x, y: m[5], angle: Math.round(Math.atan2(-m[1], m[0]) * 180 / Math.PI), end: x += w * size / 1000 });
        }
      }
    }
    const lines = [];
    for (const r of runs) { const l = lines.at(-1); if (l && Math.abs(l.y - r.y) < .01 && r.x >= l.end - .5) { l.text += (r.x - l.end > .1 * r.size && !l.text.endsWith(" ") ? " " : "") + r.text; l.end = r.end; l.fonts.push(r.font); } else lines.push({ text: r.text, x: r.x, y: r.y, end: r.end, fonts: [r.font] }); }
    return { ops, runs, lines, text: lines.map(l => l.text).join("\n"), links: page.match(/\/Annots \[(.*)\]/s)?.[1] ?? "" };
  });
  return { raw, objs, pages, fonts, forms, info: objs.get(Number(raw.match(/\/Info (\d+) 0 R/)[1])).dict, text: pages.map(p => p.text).join("\n") };
}
