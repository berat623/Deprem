/* Ucuz ön tetikleyici: 2–12 Hz bandında gürültünün üstüne çıkan her sinyal. Pahalı seçici yalnız bunun işaret ettiği yerlerde çalışır. */
import { butter } from "./dsp.js";

const LEVEL = 4.5, WARM = 6, HOLD = 10, bank = new Map();                       // eşik (gürültünün katı); açılıştan sonra ve tetikten sonra beklenen süre (s)

export class Gate {
  constructor(sps) {
    if (!bank.has(sps)) bank.set(sps, butter(2, [Math.min(2, 0.05 * sps), Math.min(12, 0.4 * sps)], sps));
    this.sos = bank.get(sps); this.sps = sps; this.next = null;
  }
  get end() { return (this.next ?? 0) / this.sps; }
  reset(i) { this.z = [0, 0, 0, 0]; this.power = 0; this.count = 0; this.top = 0; this.on = -Infinity; this.next = i; this.base = null; }

  /* i0 numaralı örnekten başlayan n ham sayım. → tetik anı (s) ya da null */
  feed(x, i0, n) {
    if (this.next === null || i0 > this.next + 0.5 * this.sps || i0 + n <= this.next - 30 * this.sps) this.reset(i0);                       // kopma: süzgeç yeniden ısınır
    const [[b0, , b2, a1, a2], [c0, , c2, e1, e2]] = this.sos, slow = 1 / (15 * this.sps), warm = WARM * this.sps, hold = HOLD * this.sps, z = this.z;
    let hit = null;
    for (let k = Math.max(0, this.next - i0); k < n; k++) {
      this.base ??= x[k];
      const v = x[k] - this.base, u = b0 * v + z[0];
      z[0] = z[1] - a1 * u; z[1] = b2 * v - a2 * u;
      const y = c0 * u + z[2];
      z[2] = z[3] - e1 * y; z[3] = c2 * u - e2 * y;
      const p = y * y, i = i0 + k;
      if (this.count++ < warm) { if (this.count > warm / 3) this.power += (p - this.power) / (this.count - warm / 3); continue; }
      if (p > LEVEL * LEVEL * this.power && (i > this.on + hold || p > 6 * this.top)) { this.on = i; this.top = p; hit ??= i / this.sps; }  // süren sinyalde ancak belirgin büyüme yeniden uyandırır
      else if (p > this.top && i < this.on + hold) this.top = p;
      this.power += (Math.min(p, 9 * this.power) - this.power) * slow;
    }
    this.next = Math.max(this.next, i0 + n);
    return hit;
  }
}
