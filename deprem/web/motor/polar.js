/* P'nin ilk hareketi: EquiPol modeli (Kartseva ve ark., SeisBench "tepicc" ağırlıkları, sekiz bite sıkıştırılmış). Kaydı bir düz bir ters okuyup birleştirir, yukarıyla aşağıya eşit davranır */
import { butter, sosfilt } from "./dsp.js";

export const LEAD = 8, TAIL = 2.2;                                              // s; okuma için P'den önce (süzgeç otursun) ve sonra gereken kayıt
const HP = butter(4, 0.5, 100), N = 400;                                        // modelin girdisi: P'nin iki yanında 2 s, 100 Hz
const CONV = [[1, 32, 21], [32, 64, 15], [64, 64, 11], [64, 32, 9]], FULL = [[480, 128], [128, 128], [128, 2]];            // [giriş, çıkış, çekirdek]; [giriş, çıkış]
const LOW = 1.5, TOP = 6;                                                       // modelin kararı (log olabilirlik oranı) bundan zayıfsa okunmamış sayılır; bundan güçlüsünün güveni artmaz

export class Polar {
  /* Dosyada her katman için çıkış başına ölçek ve sapma (f32), ardından ağırlıklar (i8, [çıkış, giriş, çekirdek]) */
  constructor(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let at = 0, n = N;
    const floats = k => Float64Array.from({ length: k }, () => view.getFloat32((at += 4) - 4, true));
    this.layers = [...CONV, ...FULL].map(([a, o, k = 1]) => { const scale = floats(o), bias = floats(o), size = a * k; return [Float64Array.from({ length: size * o }, (_, i) => view.getInt8(at++) * scale[Math.floor(i / size)]), bias]; });
    this.room = CONV.map(([, o, k]) => { const long = n - k + 1; n = long >> 1; return [new Float64Array(long), Array.from({ length: o }, () => new Float64Array(n))]; });
  }

  /* Dört evrişim (ardından ikide bir en büyüğü ve ReLU), üç tam bağlı katman. → yukarı − aşağı */
  run(x) {
    let h = [x];
    CONV.forEach(([ni, no, size], l) => {
      const [w, bias] = this.layers[l], [sum, out] = this.room[l], n = sum.length;
      for (let o = 0; o < no; o++) {
        sum.fill(bias[o]);
        for (let c = 0; c < ni; c++) {
          const v = h[c], at = size * (o * ni + c);
          let q = 0;
          for (; q + 4 <= size; q += 4) {
            const w0 = w[at + q], w1 = w[at + q + 1], w2 = w[at + q + 2], w3 = w[at + q + 3];
            for (let i = 0, j = q; i < n; i++, j++) sum[i] += w0 * v[j] + w1 * v[j + 1] + w2 * v[j + 2] + w3 * v[j + 3];
          }
          for (; q < size; q++) for (let i = 0, j = q, w0 = w[at + q]; i < n; i++, j++) sum[i] += w0 * v[j];
        }
        for (let i = 0, y = out[o]; i < y.length; i++) y[i] = Math.max(0, sum[2 * i], sum[2 * i + 1]);
      }
      h = out;
    });
    let y = h.flatMap(c => [...c]);
    FULL.forEach(([ni, no], l) => {
      const [w, bias] = this.layers[CONV.length + l];
      y = Array.from({ length: no }, (_, o) => { let s = bias[o]; for (let i = 0; i < ni; i++) s += w[o * ni + i] * y[i]; return l < 2 ? Math.max(0, s) : s; });
    });
    return y[1] - y[0];
  }
  /* Eğilimi alınmış ve ölçeklenmiş girdide yukarının aşağıya log olabilirlik oranı */
  score(x) {
    const y = Float64Array.from(x);
    let sum = 0, tilt = 0, size = 0;
    y.forEach((v, i) => { sum += v / N; tilt += (i - (N - 1) / 2) * v; });
    tilt /= N * (N * N - 1) / 12;
    y.forEach((v, i) => { y[i] = v - sum - tilt * (i - (N - 1) / 2); size += y[i] ** 2 / N; });
    const k = 1 / (Math.sqrt(size) || 1);
    return this.run(y.map(v => v * k)) - this.run(y.map(v => -v * k));
  }

  /* x: düşey hız kaydı (100 Hz), i: P. → [yön: +1 yukarı, −1 aşağı, 0 okunamadı; yanlış okunmuş olma olasılığı]. Üç yakın anda okunup ortalanır: seçilen an 0,1 s yanlış olabilir.
     Olasılık, fay düzlemi bilinen 17 Türkiye depreminde ölçüldü */
  read(x, i) {
    const y = sosfilt(HP, x.map(v => v - x[0])), s = [-10, 0, 10].reduce((t, k) => t + Math.max(-TOP, Math.min(TOP, this.score(y.subarray(i + k - N / 2, i + k + N / 2)))) / 3, 0), sure = Math.abs(s);
    return sure < LOW ? [0, 0.5] : [Math.sign(s), Math.max(0.03, 1 / (1 + Math.exp(0.75 * (sure - 1.4))))];
  }
}
