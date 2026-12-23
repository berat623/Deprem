/* Kanal tamponları ve fiziksel birimde (m/s veya m/s²) Z-K-D pencereleri. Kayıtlar sıkışık saklanır, okunurken açılır (bellek ~1,3 bayt/örnek). Python sürümü: deprem/waves.py */
import { RAD } from "./geo.js";
import { resample, std } from "./dsp.js";
import { samples } from "./mseed.js";

const CHUNK = 4096;
let work = new Float64Array(8192);

class Channel {
  constructor(sps, seconds) { this.sps = sps; this.n = Math.floor(sps * seconds); this.i1 = null; this.recs = []; this.have = []; this.chunk = null; this.used = this.size = 0; }      // have: dolu aralıklar [[ilk, son), …]
  get end() { return this.i1 === null ? 0 : this.i1 / this.sps; }

  /* → ilk yeni örneğin zamanı (yeni veri yoksa sonsuz) */
  add(r, bytes) {
    const i0 = Math.round(r.t0 * this.sps), i1 = i0 + r.n, old = Math.max(this.i1 ?? i1, i1) - this.n;
    if (i1 <= old) return Infinity;
    let fresh = Math.max(i0, old);
    for (const [a, b] of this.have) if (a <= fresh && fresh < b) fresh = b;
    if (fresh >= i1) return Infinity;
    if (work.length < r.n + 8) work = new Float64Array(2 * r.n);
    samples(r, bytes.subarray(r.from, r.from + r.len), work);                   // bozuk kayıt tampona girmesin
    let top = 0;
    for (let i = 0; i < r.n; i++) { const v = Math.abs(work[i]); if (v > top) top = v; }
    if (!this.chunk || this.used + r.len > this.chunk.length) { this.chunk = new Uint8Array(Math.max(CHUNK, r.len)); this.used = 0; }
    this.chunk.set(bytes.subarray(r.from, r.from + r.len), this.used);
    this.recs.push({ i0, n: r.n, enc: r.enc, big: r.big, data: this.chunk, at: this.used, len: r.len, top });
    this.used += r.len; this.size += r.len;
    this.i1 = Math.max(this.i1 ?? i1, i1);
    const low = this.i1 - this.n, joined = [];
    for (const [a, b] of [...this.have, [i0, i1]].sort((x, y) => x[0] - y[0])) {
      const last = joined.at(-1);
      if (last && a <= last[1]) last[1] = Math.max(last[1], b); else if (b > low) joined.push([a, b]);
    }
    this.have = joined;
    this.drop(low);
    return fresh / this.sps;
  }

  /* low (örnek no) ve öncesinde biten kayıtları bırakır */
  drop(low) {
    if (!this.recs.length || this.recs[0].i0 + this.recs[0].n > low) return;
    this.recs = this.recs.filter(r => r.i0 + r.n > low);
    this.size = this.recs.reduce((s, r) => s + r.len, 0);
    const from = this.recs.reduce((m, r) => Math.min(m, r.i0), Infinity);
    this.have = this.have.filter(([, b]) => b > from).map(([a, b]) => [Math.max(a, from), b]);
    if (!this.recs.length) this.chunk = null;
  }

  /* Ham sayımlar; boşluklar NaN */
  get(t0, t1) {
    const i0 = Math.round(t0 * this.sps), n = Math.round((t1 - t0) * this.sps), out = new Float32Array(n).fill(NaN);
    for (const r of this.recs) if (r.i0 < i0 + n && r.i0 + r.n > i0) {
      samples(r, r.data.subarray(r.at, r.at + r.len), work);
      for (let i = Math.max(r.i0, i0), e = Math.min(r.i0 + r.n, i0 + n); i < e; i++) out[i - i0] = work[i - r.i0];
    }
    return out;
  }

  /* Aralığın dolu payı (0–1) */
  filled(t0, t1) {
    const i0 = Math.round(t0 * this.sps), n = Math.round((t1 - t0) * this.sps);
    return this.have.reduce((s, [a, b]) => s + Math.max(0, Math.min(b, i0 + n) - Math.max(a, i0)), 0) / n;
  }
}

export class Waves {
  /* seconds: istasyonun saklama süresi (s); tap: yeni açılan örnekleri dinleyen (yuva, örnekler, ilk örnek no, sayı, hız) */
  constructor(inv, seconds = () => 1200, tap = () => {}) {
    this.inv = inv; this.seconds = seconds; this.tap = tap; this.rings = new Map(); this.where = new Map();
    for (const [key, s] of Object.entries(inv)) for (const kind of ["vel", "acc"]) (s[kind]?.codes ?? []).forEach((code, i) => this.where.set(`${key}|${s[kind].loc}|${code}`, [key, kind, i]));
  }
  ring(key, kind, i) { return this.rings.get(`${key}|${kind}|${i}`); }

  /* Kaydı yerleştirir. → [istasyon, ilk yeni örneğin zamanı]; tanınmıyorsa null */
  add(r, bytes) {
    const slot = this.where.get(`${r.key}|${r.loc}|${r.cha}`);
    if (!slot) return null;
    let c = this.ring(...slot);
    if (!c || Math.abs(c.sps - r.sps) > 1e-3 * c.sps) this.rings.set(slot.join("|"), c = new Channel(r.sps, this.seconds(slot[0])));
    const from = c.add(r, bytes);
    if (from < Infinity) this.tap(slot, work, Math.round(r.t0 * c.sps), r.n, c.sps);
    return [slot[0], from];
  }

  /* Tutulan ham kayıtların toplam boyutu */
  get bytes() { let s = 0; for (const c of this.rings.values()) s += c.size; return s; }
  /* from(istasyon, tür, bileşen, veri sonu) → saklanması gereken ilk an; daha eski kayıtlar bırakılır */
  trim(from) { for (const [id, c] of this.rings) { const [key, kind, i] = id.split("|"); c.drop(Math.floor(from(key, kind, +i, c.end) * c.sps)); } }

  /* Bileşenlerin veri sonu zamanları (veri yoksa 0) */
  ends(key, kind = "vel") { return (this.inv[key][kind]?.codes ?? []).map((_, i) => this.ring(key, kind, i)?.end ?? 0); }

  /* Geniş bantlı düşey sensör, yeryüzünün en sessiz yerindeki mikrosismin yarısını bile görmüyor: kilitli ya da kopuk */
  dead(key) {
    const g = this.inv[key].vel, r = this.ring(key, "vel", 0);
    if (!r || g.T0 < 60 || r.filled(r.end - 60, r.end) <= 0.5) return false;
    return std(r.get(r.end - 60, r.end).filter(v => v === v)) < 1.5e-8 * g.sens[0];
  }

  /* Bileşenin bu aralıktaki verisi eksik mi? */
  missing(key, kind, i, t0, t1) { return (this.ring(key, kind, i)?.filled(t0, t1) ?? 0) < 0.95; }

  /* Bileşenin kaydı bu pencereyi çözmeye yetecek kadar bellekte mi? */
  holds(key, kind, i, t0, t1) { return (this.ring(key, kind, i)?.filled(t0, t1) ?? 0) >= 0.6; }

  /* [3 bileşen (ortalaması alınmış, fiziksel birimde), bileşen verisi yeterli mi] */
  window(key, t0, t1, kind = "vel", sps = 100) {
    const g = this.inv[key][kind], n = Math.round((t1 - t0) * sps), x = [0, 1, 2].map(() => new Float32Array(n)), ok = [false, false, false];
    g.sens.forEach((sens, i) => {
      if (!this.holds(key, kind, i, t0, t1)) return;
      const r = this.ring(key, kind, i);
      let d = r.get(t0, t1), sum = 0, count = 0;
      for (const v of d) if (v === v) { sum += v; count++; }
      const m = sum / count;
      d = d.map(v => v === v ? (v - m) / sens : 0);
      if (Math.abs(r.sps - sps) > 1e-3) d = resample(d, r.sps, sps);
      x[i].set(d.length > n ? d.subarray(0, n) : d);
      ok[i] = true;
    });
    if (ok[1] && ok[2] && !(g.az[1] === 0 && g.az[2] === 90)) {
      const [a, b] = [g.az[1] * RAD, g.az[2] * RAD];
      for (let k = 0; k < n; k++) { const u = x[1][k], v = x[2][k]; x[1][k] = u * Math.cos(a) + v * Math.cos(b); x[2][k] = u * Math.sin(a) + v * Math.sin(b); }
    }
    return [x, ok];
  }

  /* Aralığa değen kayıtlardaki en büyük ham sayım (kırpılma denetimi için) */
  peak(key, t0, t1, kind = "vel") {
    let top = 0;
    for (let i = 0; i < 3; i++) { const c = this.ring(key, kind, i); for (const r of c?.recs ?? []) if (r.i0 < t1 * c.sps && r.i0 + r.n > t0 * c.sps && r.top > top) top = r.top; }
    return top;
  }
}
