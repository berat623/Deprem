/* Örneklerin bellekteki sıkı hali: ardışık farklar 32'lik öbeklerde Rice koduyla. Gerçek kayıtlarda miniSEED'in Steim'inden %15–35 küçük; açılınca bit bit aynı.
   Parça: 4 bayt başlık (2 × örnek sayısı + ham mı), sonra öbekler: 5 bit k, her fark için bölüm kadar 1, bir 0, k bit kalan. Kodlar 25 biti aşmaz; aşacaksa öbek 32 bitlik sayılarla yazılır (k = 31). */
const GROUP = 32, WIDE = 31, zig = new Uint32Array(GROUP);
let buf = new Uint8Array(8192);

/* x'in ilk n örneği → bir parça; last: önceki parçanın son örneği. Ortak tampona bakar: sonraki çağrıdan önce kopyalanmalı */
export function pack(x, n, last = 0) {
  if (buf.length < 8 * n + 64) buf = new Uint8Array(16 * n + 64);
  const view = new DataView(buf.buffer);
  view.setUint32(0, 2 * n); last |= 0;
  let at = 4, acc = 0, held = 0;                                                // acc'nin alt `held` biti henüz yazılmadı
  for (let i = 0; i < n; i += GROUP) {
    const m = Math.min(GROUP, n - i);
    let sum = 0, max = 0, k = 0, least = Infinity;
    for (let j = 0; j < m; j++) {
      const v = x[i + j] | 0, d = v - last | 0, z = (d << 1 ^ d >> 31) >>> 0;
      if (v !== x[i + j]) { for (let l = 0; l < n; l++) view.setFloat64(4 + 8 * l, x[l]); view.setUint32(0, 2 * n + 1); return buf.subarray(0, 4 + 8 * n); }     // tam sayı değil: olduğu gibi
      zig[j] = z; sum += z; last = v;
      if (z > max) max = z;
    }
    for (let c = Math.max(0, 30 - Math.clz32(sum / m)), e = c + 2; c <= e; c++) {       // en ucuz k, ortalamanın basamağından en çok bir uzaktadır
      let cost = m * c;
      for (let j = 0; j < m; j++) cost += zig[j] >>> c;
      if (cost < least) { least = cost; k = c; }
    }
    while (k < 25 && (max >>> k) + k > 24) k++;
    if (k > 24) k = WIDE;
    acc = acc << 5 | k; held += 5;
    while (held >= 8) { held -= 8; buf[at++] = acc >>> held; }
    if (k === WIDE) for (let j = 0; j < 2 * m; j++) { acc = acc << 16 | (j & 1 ? zig[j >> 1] & 65535 : zig[j >> 1] >>> 16); buf[at++] = acc >>> held + 8; buf[at++] = acc >>> held; }
    else for (let j = 0, low = (1 << k) - 1; j < m; j++) {
      const q = zig[j] >>> k;
      acc = acc << q + k + 1 | (1 << q) - 1 << k + 1 | zig[j] & low; held += q + k + 1;
      while (held >= 8) { held -= 8; buf[at++] = acc >>> held; }
    }
  }
  if (held) buf[at++] = acc << 8 - held;
  return buf.subarray(0, at);
}

/* Art arda parçalar → out; dönen: örnek sayısı */
export function unpack(b, out) {
  const size = b.length, view = new DataView(b.buffer, b.byteOffset, size);
  let i = 0;
  for (let at = 0; at < size;) {
    const head = view.getUint32(at), end = i + (head >>> 1);
    at += 4;
    if (head & 1) { for (; i < end; at += 8) out[i++] = view.getFloat64(at); continue; }
    let x = i ? out[i - 1] | 0 : 0, bits = 0, left = 0;                          // bits: sola dayalı, `left` biti dolu
    while (i < end) {
      while (left <= 24) { bits |= (at < size ? b[at] : 0) << 24 - left; at++; left += 8; }
      const k = bits >>> 27, e = Math.min(end, i + GROUP);
      bits <<= 5; left -= 5;
      for (; i < e; i++) {
        while (left <= 24) { bits |= (at < size ? b[at] : 0) << 24 - left; at++; left += 8; }
        let z;
        if (k === WIDE) {
          z = bits & -65536; bits <<= 16; left -= 16;
          while (left <= 24) { bits |= (at < size ? b[at] : 0) << 24 - left; at++; left += 8; }
          z |= bits >>> 16; bits <<= 16; left -= 16;
        } else {
          const q = Math.clz32(~bits);
          z = q << k | bits << q + 1 >>> 1 >>> 31 - k; bits <<= q + k + 1; left -= q + k + 1;
        }
        out[i] = x = x + (z >>> 1 ^ -(z & 1)) | 0;
      }
    }
    at -= left >> 3;                                                            // fazladan okunan baytlar sonraki parçanın
  }
  return i;
}
