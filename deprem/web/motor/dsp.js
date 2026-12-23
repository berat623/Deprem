/* Sayısal yardımcılar: süzgeçler (SciPy ile aynı katsayılar), yeniden örnekleme, küçük doğrusal cebir. */

/* Butterworth süzgecinin ikinci derece kesimleri: [[b0, b1, b2, a1, a2], …]. band: tek kesim (yüksek geçiren) ya da [alt, üst] */
export function butter(order, band, fs) {
  const warp = f => 2 * fs * Math.tan(Math.PI * f / fs), out = [];
  if (!Array.isArray(band)) {                                                   // yüksek geçiren, çift derece
    const w = warp(band), c = 2 * fs;
    for (let k = 0; k < order / 2; k++) {
      const q = 2 * Math.sin(Math.PI * (2 * k + 1) / (2 * order)) * w * c, a0 = c * c + q + w * w;
      out.push([c * c / a0, -2 * c * c / a0, c * c / a0, (2 * w * w - 2 * c * c) / a0, (c * c - q + w * w) / a0]);
    }
    return out;
  }
  const [lo, hi] = band.map(warp), bw = hi - lo, w2 = lo * hi, c = 2 * fs;
  for (let k = 0; k < order / 2; k++) {                                         // her eşlenik kutup çifti iki kesim verir
    const t = Math.PI * (2 * k + 1) / (2 * order), pr = -Math.sin(t) * bw / 2, pi = Math.cos(t) * bw / 2;
    const dr = pr * pr - pi * pi - w2, di = 2 * pr * pi, m = Math.hypot(dr, di), sr = Math.sqrt((m + dr) / 2), si = Math.sign(di || 1) * Math.sqrt((m - dr) / 2);
    for (const s of [1, -1]) {
      const r = pr + s * sr, i = pi + s * si, a = -2 * r * c, b = r * r + i * i, a0 = c * c + a + b;
      out.push([bw * c / a0, 0, -bw * c / a0, (2 * b - 2 * c * c) / a0, (c * c - a + b) / a0]);
    }
  }
  return out;
}

/* Ardışık kesimler; state verilirse kaldığı yerden sürer. → Float64Array */
export function sosfilt(sos, x, state = null) {
  const y = Float64Array.from(x);
  sos.forEach(([b0, b1, b2, a1, a2], k) => {
    let z1 = state ? state[2 * k] : 0, z2 = state ? state[2 * k + 1] : 0;
    for (let i = 0; i < y.length; i++) {
      const v = y[i], o = b0 * v + z1;
      z1 = b1 * v - a1 * o + z2;
      z2 = b2 * v - a2 * o;
      y[i] = o;
    }
    if (state) { state[2 * k] = z1; state[2 * k + 1] = z2; }
  });
  return y;
}
export const HP1 = butter(2, 1, 100);

/* Çok fazlı yeniden örnekleme (scipy.signal.resample_poly, padtype="line") */
const kernels = new Map();
function kernel(up, down) {
  const id = `${up}/${down}`;
  if (!kernels.has(id)) {
    const top = Math.max(up, down), half = 10 * top, i0 = x => { let s = 1, t = 1; for (let k = 1; t > 1e-12 * s; k++) s += t *= (x / 2 / k) ** 2; return s; };
    const h = Float64Array.from({ length: 2 * half + 1 }, (_, i) => { const m = i - half, a = Math.PI * m / top; return (m ? Math.sin(a) / a : 1) * i0(5 * Math.sqrt(1 - (m / half) ** 2)); });
    const sum = h.reduce((a, b) => a + b) / up;
    kernels.set(id, h.map(v => v / sum));
  }
  return kernels.get(id);
}
const gcd = (a, b) => b ? gcd(b, a % b) : a;
export function resample(x, from, to) {
  const g = gcd(Math.round(to * 10), Math.round(from * 10)), up = Math.round(to * 10) / g, down = Math.round(from * 10) / g, h = kernel(up, down), half = h.length >> 1, n = x.length;
  const y = new Float64Array(Math.ceil(n * up / down)), slope = (x[n - 1] - x[0]) / (n - 1), value = i => i < 0 ? x[0] + i * slope : i >= n ? x[n - 1] + (i - n + 1) * slope : x[i];
  for (let m = 0; m < y.length; m++) {
    const c = m * down + half;
    let s = 0;
    for (let i = Math.max(-half, Math.ceil((c - 2 * half) / up)), e = Math.floor(c / up); i <= e; i++) s += value(i) * h[c - i * up];
    y[m] = s;
  }
  return y;
}

export const quantile = (a, q) => { const s = Float64Array.from(a).sort(), k = (s.length - 1) * q, i = Math.floor(k); return s[i] + (k - i) * ((s[i + 1] ?? s[i]) - s[i]); };
export const mean = a => { let s = 0; for (const v of a) s += v; return s / a.length; };
export const std = a => { const m = mean(a); let s = 0; for (const v of a) s += (v - m) ** 2; return Math.sqrt(s / a.length); };
/* |x|'in [a, b) aralığındaki en büyüğü */
export const absmax = (x, a = 0, b = x.length) => { let m = 0; for (let i = Math.max(0, a), e = Math.min(b, x.length); i < e; i++) { const v = Math.abs(x[i]); if (v > m) m = v; } return m; };

/* Ax = b (kısmi eksen seçmeli Gauss); A satır dizileri */
export function solve(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = c + 1; r < n; r++) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  for (let r = n - 1; r >= 0; r--) { for (let k = r + 1; k < n; k++) M[r][n] -= M[r][k] * M[k][n]; M[r][n] /= M[r][r]; }
  return M.map(r => r[n]);
}
/* En küçük kareler: rows[i]·c ≈ y[i] */
export function fit(rows, y) {
  const n = rows[0].length, A = Array.from({ length: n }, () => new Array(n).fill(0)), b = new Array(n).fill(0);
  rows.forEach((r, i) => { for (let j = 0; j < n; j++) { b[j] += r[j] * y[i]; for (let k = 0; k < n; k++) A[j][k] += r[j] * r[k]; } });
  return solve(A, b);
}

/* Bakışımlı 3×3 matrisin özdeğerleri (küçükten büyüğe) ve birim özvektörleri: Jacobi dönmeleri */
export function eigen(m) {
  const a = m.map(r => [...r]), v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let k = 0; k < 60; k++) {
    const [p, q] = [[0, 1], [0, 2], [1, 2]].reduce((x, y) => Math.abs(a[y[0]][y[1]]) > Math.abs(a[x[0]][x[1]]) ? y : x);
    if (Math.abs(a[p][q]) < 1e-15 * (Math.abs(a[0][0]) + Math.abs(a[1][1]) + Math.abs(a[2][2]) + 1e-300)) break;
    const t = Math.atan2(2 * a[p][q], a[q][q] - a[p][p]) / 2, c = Math.cos(t), s = Math.sin(t);
    for (let i = 0; i < 3; i++) { const x = a[i][p], y = a[i][q]; a[i][p] = c * x - s * y; a[i][q] = s * x + c * y; }
    for (let i = 0; i < 3; i++) { const x = a[p][i], y = a[q][i]; a[p][i] = c * x - s * y; a[q][i] = s * x + c * y; }
    for (let i = 0; i < 3; i++) { const x = v[i][p], y = v[i][q]; v[i][p] = c * x - s * y; v[i][q] = s * x + c * y; }
  }
  const o = [0, 1, 2].sort((i, j) => a[i][i] - a[j][j]);
  return [o.map(i => a[i][i]), o.map(i => [v[0][i], v[1][i], v[2][i]])];
}
