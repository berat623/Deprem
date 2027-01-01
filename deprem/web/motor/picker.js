/* P/S faz seçici: üç PhaseNet modelinin birleşimi (ağırlıklar SeisBench/INSTANCE, GEOFON, STEAD eğitimleri). Python sürümü: deprem/picker.py */
import { PAD, kernel } from "./conv.js";
import { HP1, sosfilt } from "./dsp.js";
import { Polar } from "./polar.js";

export const N = 3001;                                  // 100 Hz'de 30 s
const LEN = [3001, 751, 188, 47, 12], CH = [8, 16, 32, 64, 128];

/* ONNX dosyasındaki (protobuf) ağırlıklar, dosyadaki sırayla (Float32: yarı bellek, aynı duyarlılık) */
function weights(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), out = [];
  function* fields(i, end) {
    const varint = () => { let r = 0, s = 1, c; do { c = bytes[i++]; r += (c & 127) * s; s *= 128; } while (c > 127); return r; };
    while (i < end) {
      const k = varint(), wire = k & 7;
      if (wire === 2) { const n = varint(); yield [k >> 3, i, i + n]; i += n; }
      else if (wire === 0) yield [k >> 3, varint()];
      else i += wire === 5 ? 4 : 8;
    }
  }
  for (const [f, a, b] of fields(0, bytes.length)) if (f === 7) for (const [g, c, d] of fields(a, b)) if (g === 5) for (const [h, x, y] of fields(c, d))
    if (h === 9) out.push(Float32Array.from({ length: (y - x) / 4 }, (_, i) => view.getFloat32(x + 4 * i, true)));
  return out;
}

class PhaseNet {
  /* k: SIMD çekirdeği (conv.js), T: modellerin ortak tamponları */
  constructor(bytes, k, T) {
    const t = weights(bytes), last = t.length;
    Object.assign(this, { k, T });
    this.ups = [0, 1, 2, 3].map(i => {
      const [w, gain, shift, mean, variance] = t.slice(5 * i, 5 * i + 5), scale = gain.map((g, j) => g / Math.sqrt(variance[j] + 1e-3));
      return { w: k.copy(w), scale, bias: shift.map((s, j) => s - mean[j] * scale[j]) };
    });
    this.out = t.slice(20, 22);
    this.convs = Array.from({ length: (last - 22) / 2 }, (_, i) => [k.copy(t[22 + 2 * i]), t[23 + 2 * i]]);
  }

  /* x: üç bileşen (PAD kadar kenarlı). → [P, S] olasılıkları */
  run(x) {
    const { k, T } = this, [first, ...rest] = this.convs;
    k.conv(x, ...first, T.inc, LEN[0]);
    let h = T.inc;
    for (let i = 0; i < 5; i++) {
      k.conv(h, ...rest[2 * i], T.same[i], LEN[i]);
      if (i < 4) k.down(T.same[i], ...rest[2 * i + 1], h = T.down[i], LEN[i + 1], [3, 2, 1, 2][i]);
    }
    h = T.same[4];
    for (let i = 3; i >= 0; i--) {
      const u = this.ups[3 - i];
      k.up(h, LEN[i + 1], u.w, u.scale, u.bias, T.up[i], LEN[i], i ? 1 : 2);
      k.conv(T.both[i], ...rest[12 - i], h = T.back[i], LEN[i]);
    }
    const [w, b] = this.out, p = new Float32Array(N), s = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      let y0 = b[0], y1 = b[1], y2 = b[2];
      for (let c = 0; c < 8; c++) { const v = h[c][PAD + i]; y0 += w[c] * v; y1 += w[8 + c] * v; y2 += w[16 + c] * v; }
      const m = Math.max(y0, y1, y2), e0 = Math.exp(y0 - m), e1 = Math.exp(y1 - m), sum = e0 + e1 + Math.exp(y2 - m);
      p[i] = e0 / sum; s[i] = e1 / sum;
    }
    return [p, s];
  }
}
/* both: aynı boydaki iki katmanın kanalları art arda (kodlayıcıdan gelen, sıklaştırılan) */
function buffers(k) {
  const both = [0, 1, 2, 3].map(i => k.rows(2 * CH[i], LEN[i])), small = f => [0, 1, 2, 3].map(f);
  return { raw: k.rows(3, N), high: k.rows(3, N), inc: k.rows(8, N), both, same: [...both.map((b, i) => b.slice(0, CH[i])), k.rows(CH[4], LEN[4])], up: both.map((b, i) => b.slice(CH[i])), down: small(i => k.rows(CH[i], LEN[i + 1])), back: small(i => k.rows(CH[i], LEN[i])) };
}

/* Düz döngüler ve hazır tamponlar: seçici saniyede birkaç kez çalışır, dizi yöntemleri pencere başına megabaytlarca çöp ederdi */
const zeroed = new Float32Array(N);
function norm(x, out) {
  let m = 0, top = 1e-30;
  for (let i = 0; i < N; i++) m += x[i] / N;
  for (let i = 0; i < N; i++) top = Math.max(top, Math.abs(x[i] - m));
  for (let i = 0; i < N; i++) out[PAD + i] = (x[i] - m) / top;
  return out;
}
function high(x) {
  for (let i = 0; i < N; i++) zeroed[i] = x[i] - x[0];
  return sosfilt(HP1, zeroed);
}

export class Picker {
  /* files: model dosyaları ve çekirdek (conv.wasm) */
  constructor(files) { const k = kernel(files.conv), T = this.T = buffers(k); [this.instance, this.geofon, this.stead] = ["instance", "geofon", "stead"].map(f => new PhaseNet(files[f], k, T)); this.polar = new Polar(files.polar); }

  /* x: Z-K-D hız (3 × 3001). → [P, S] olasılıkları. INSTANCE yakın, GEOFON uzak P'de; STEAD + INSTANCE birleşimi S'de en yüksek doğruluğu verir. flat: yatay kayıt var mı (yoksa S'ye bakılmaz) */
  probs(x, flat = true) {
    const raw = x.map((v, c) => norm(v, this.T.raw[c])), hp = x.map((v, c) => norm(high(v), this.T.high[c]));
    const [a, aS] = this.instance.run(hp), [b] = this.geofon.run(raw), s = flat ? this.stead.run(hp)[1] : null;
    for (let i = 0; i < N; i++) {
      const p1 = a[i], p2 = b[i];
      a[i] = p1 > 0.25 && p2 > 0.25 ? Math.min(0.99, Math.max(p1, p2) + 0.1 * Math.min(p1, p2)) : p2 > p1 ? p2 : p1;
    }
    if (s) for (let i = 0; i < N; i++) {
      const s1 = s[i], s2 = aS[i];
      s[i] = s1 > 0.25 && s2 > 0.25 ? Math.min(0.99, Math.max(s1, s2) + 0.1 * Math.min(s1, s2)) : s2 > 0.45 && 0.85 * s2 > s1 ? 0.85 * s2 : s1;
    }
    return [a, s];
  }
}

/* S'nin okunduğu an: olasılığın, tepesinin bu payına yükseldiği yer. Tepe, uzmanların okuduğu başlangıçtan 0,4 s geçtir (231 S, ISC bülteni 2024) ve depremi olduğundan sığ gösterir; P'nin tepesinde yanlılık yoktur */
export const RISE = 0.6;
export function onset(p, i, share) { const low = share * p[i]; while (i > 0 && p[i - 1] >= low) i--; return i; }

/* Olasılık eğrisindeki tepeler (parabolik alt-örnek kestirimli): [[pencere başından saniye, olasılık]], `sep` örnek içinde en güçlüsü. rise: tepe yerine olasılığın bu payına yükseldiği an verilir */
export function peaks(p, thr = 0.3, sep = 100, rise = 0) {
  const c = [], out = [];
  for (let i = 1; i < p.length - 1; i++) if (p[i] > thr && p[i] >= p[i - 1] && p[i] > p[i + 1]) c.push(i);
  for (const i of c.sort((a, b) => p[b] - p[a] || a - b)) if (out.every(j => Math.abs(i - j) >= sep)) out.push(i);
  return out.sort((a, b) => a - b).map(i => {
    if (rise) return [onset(p, i, rise) / 100, p[i]];
    const l = p[i - 1], m = p[i], r = p[i + 1], d = l - 2 * m + r;
    const off = d < -1e-6 ? Math.max(-0.5, Math.min(0.5, 0.5 * (l - r) / d)) : 0;
    return [(i + off) / 100, m];
  });
}
