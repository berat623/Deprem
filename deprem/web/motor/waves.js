/* Kanal tamponları ve fiziksel birimde (m/s veya m/s²) Z-K-D pencereleri. Kayıtlar sıkışık saklanır, okunurken açılır (bellek ~1 bayt/örnek). Python sürümü: deprem/waves.py */
import { RAD } from "./geo.js";
import { resample, std } from "./dsp.js";
import { samples } from "./mseed.js";
import { pack, unpack } from "./pack.js";

const CHUNK = 4096, BLOCK = 1024;                                               // bellek parçası (bayt); bu kadar örneğe ulaşan blok kapanır
let work = new Float64Array(8192), joint = new Float64Array(8192 + BLOCK);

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
    if (work.length < r.n + 8) { work = new Float64Array(2 * r.n); joint = new Float64Array(2 * r.n + BLOCK); }
    samples(r, bytes.subarray(r.from, r.from + r.len), work);                   // bozuk kayıt tampona girmesin
    this.store(fresh, work.subarray(fresh - i0, r.n));
    this.i1 = Math.max(this.i1 ?? i1, i1);
    const low = this.i1 - this.n, tail = this.have.at(-1), joined = [];
    if (tail?.[1] === fresh) tail[1] = i1;                                      // olağan hal: son aralığın devamı
    else {
      for (const [a, b] of [...this.have, [fresh, i1]].sort((x, y) => x[0] - y[0])) {
        const last = joined.at(-1);
        if (last && a <= last[1]) last[1] = Math.max(last[1], b); else if (b > low) joined.push([a, b]);
      }
      this.have = joined;
    }
    this.drop(low);
    return fresh / this.sps;
  }

  /* Örnekleri paketler: küçük kayıtlar, arada boşluk yoksa son bloğun ucuna eklenir */
  store(i0, x) {
    const n = x.length;
    let b = this.recs.at(-1), p = null, top = 0;
    for (let i = 0; i < n; i++) { const v = Math.abs(x[i]); if (v > top) top = v; }
    if (b && b.n < BLOCK && b.i0 + b.n === i0 && b.data === this.chunk && b.at + b.len === this.used) p = pack(x, n, this.last);
    if (!p || this.used + p.length > this.chunk.length) {
      p = pack(x, n);
      if (!this.chunk || this.used + p.length > this.chunk.length) { this.chunk = new Uint8Array(Math.max(CHUNK, p.length)); this.used = 0; }
      this.recs.push(b = { i0, n: 0, data: this.chunk, at: this.used, len: 0, top: 0 });
    }
    this.chunk.set(p, this.used);
    b.n += n; b.len += p.length; b.top = Math.max(b.top, top); this.used += p.length; this.size += p.length; this.last = x[n - 1];
  }

  /* low (örnek no) ve öncesinde biten blokları bırakır */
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
      unpack(r.data.subarray(r.at, r.at + r.len), joint);
      for (let i = Math.max(r.i0, i0), e = Math.min(r.i0 + r.n, i0 + n); i < e; i++) out[i - i0] = joint[i - r.i0];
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

  /* Tutulan paketlenmiş verinin toplam boyutu */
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

  /* Aralıktaki en büyük ham sayım, `floor`u aşmıyorsa 0 (kırpılma denetimi için). Salınımı bunun onda birinden az olan bileşen sayılmaz: sensörü kaymış ya da kilitlidir, sallanmıyordur */
  peak(key, t0, t1, kind = "vel", floor = 0) {
    let top = 0;
    for (let i = 0; i < 3; i++) {
      const c = this.ring(key, kind, i), got = (c?.recs ?? []).filter(b => b.i0 < t1 * c.sps && b.i0 + b.n > t0 * c.sps);
      if (!got.some(b => b.top > Math.max(floor, top))) continue;
      let low = Infinity, high = -Infinity;
      for (const v of c.get(Math.max(t0, Math.min(...got.map(b => b.i0)) / c.sps), Math.min(t1, Math.max(...got.map(b => b.i0 + b.n)) / c.sps))) { if (v < low) low = v; if (v > high) high = v; }
      const most = Math.max(-low, high);
      if (most > floor && high - low > 0.1 * most) top = Math.max(top, most);
    }
    return top;
  }
}
