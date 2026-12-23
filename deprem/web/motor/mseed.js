/* miniSEED 2 ve 3 kayıtları: başlık okuma ve örnek açma (Steim-1/2, tamsayı, kayan nokta). */
const text = (b, i, n) => { let s = ""; for (; n--; i++) if (b[i] > 32) s += String.fromCharCode(b[i]); return s; };

/* `at` konumundaki kayıt: { key, loc, cha, t0, sps, n, enc, big, from, len, size }; from/len: verinin b içindeki yeri, size: kaydın boyu. Tanınmıyorsa null */
export function header(b, at = 0) {
  if (b.length - at < 48) return null;
  const v = new DataView(b.buffer, b.byteOffset + at, b.length - at);
  if (b[at] === 77 && b[at + 1] === 83 && b[at + 2] === 3) {                    // "MS" 3
    const idLen = b[at + 33], extra = v.getUint16(34, true), len = v.getUint32(36, true), id = text(b, at + 40, idLen).replace(/^FDSN:/, "").split("_"), rate = v.getFloat64(16, true);
    if (id.length < 6) return null;
    const t0 = Date.UTC(v.getUint16(8, true), 0, v.getUint16(10, true), b[at + 12], b[at + 13], b[at + 14]) / 1000 + v.getUint32(4, true) / 1e9;
    return { key: `${id[0]}.${id[1]}`, loc: id[2], cha: id.slice(3).join(""), t0, sps: rate < 0 ? -1 / rate : rate, n: v.getUint32(24, true), enc: b[at + 15], big: b[at + 15] === 10 || b[at + 15] === 11, from: at + 40 + idLen + extra, len, size: 40 + idLen + extra + len };
  }
  if (!/^[DRQM]$/.test(String.fromCharCode(b[at + 6]))) return null;
  const y = v.getUint16(20), big = y > 1900 && y < 2100, le = !big, f = v.getInt16(32, le), m = v.getInt16(34, le);
  let sps = (f > 0 ? f : -1 / f) * (m > 0 ? m : -1 / m), t0 = Date.UTC(v.getUint16(20, le), 0, v.getUint16(22, le), b[at + 24], b[at + 25], b[at + 26]) / 1000 + v.getUint16(28, le) / 1e4;
  if (!(b[at + 36] & 2)) t0 += v.getInt32(40, le) / 1e4;                        // henüz uygulanmamış saat düzeltmesi
  let enc = 11, order = big, size = 512;
  const from = v.getUint16(44, le);
  for (let k = v.getUint16(46, le), i = 0; k >= 48 && k + 8 <= v.byteLength && i < 16; k = v.getUint16(k + 2, le), i++) {
    const type = v.getUint16(k, le);
    if (type === 1000) { enc = b[at + k + 4]; order = b[at + k + 5] === 1; size = 2 ** b[at + k + 6]; }
    else if (type === 1001) t0 += v.getInt8(k + 5) / 1e6;
    else if (type === 100) sps = v.getFloat32(k + 4, le);
  }
  return { key: `${text(b, at + 18, 2)}.${text(b, at + 8, 5)}`, loc: text(b, at + 13, 2), cha: text(b, at + 15, 3), t0, sps, n: v.getUint16(30, le), enc, big: order, from: at + from, len: size - from, size };
}

const BITS2 = [null, [[4, 8]], [null, [1, 30], [2, 15], [3, 10]], [[5, 6], [6, 5], [7, 4]]];       // Steim-2: denetim kodu → (fark sayısı, bit)
/* Kaydın örneklerini out'a açar (out en az n + 7 uzunlukta olmalı); bozuksa hata verir */
export function samples({ n, enc, big }, data, out) {
  const v = new DataView(data.buffer, data.byteOffset, data.length), le = !big;
  if (enc === 10 || enc === 11) {
    let k = 0, x = 0;
    for (let frame = 0; frame + 64 <= data.length && k < n; frame += 64) {
      const control = v.getUint32(frame, le);
      for (let w = 1; w < 16 && k < n; w++) {
        const code = control >>> (30 - 2 * w) & 3, word = v.getInt32(frame + 4 * w, le);
        if (!code) { if (!frame && w === 1) x = word; continue; }
        let count, bits;
        if (enc === 10) [count, bits] = [[4, 8], [2, 16], [1, 32]][code - 1];
        else { const kind = BITS2[code][code === 1 ? 0 : word >>> 30]; if (!kind) throw new Error("bozuk Steim-2 karesi"); [count, bits] = kind; }
        for (let j = count - 1; j >= 0; j--) {
          const d = bits === 32 ? word : word << (32 - bits * (j + 1)) >> (32 - bits);
          if (k) x += d;                                                        // ilk fark önceki kayda göredir: ilk örnek X0'dır
          out[k++] = x;
        }
      }
    }
    if (k < n) throw new Error(`eksik örnek: ${k}/${n}`);
    return;
  }
  const read = { 1: [2, i => v.getInt16(i, le)], 3: [4, i => v.getInt32(i, le)], 4: [4, i => v.getFloat32(i, le)], 5: [8, i => v.getFloat64(i, le)] }[enc];
  if (!read) throw new Error(`bilinmeyen kodlama: ${enc}`);
  for (let k = 0; k < n; k++) out[k] = read[1](read[0] * k);
}

/* Art arda kayıtlar */
export function* records(b) {
  for (let i = 0; i < b.length;) {
    const r = header(b, i);
    if (!r || !(r.size > 0) || i + r.size > b.length) return;
    if (r.n > 0 && r.sps > 0) yield r;
    i += r.size;
  }
}
