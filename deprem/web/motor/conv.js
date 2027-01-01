/* Dalga okuyucunun evrişimleri: dört örneği birden hesaplayan WebAssembly çekirdeği (deprem/data/conv.wasm; üreten: deprem/conv.mjs).
   Kanallar bellekte art arda durur, her birinin iki ucunda PAD kadar sıfır vardır: uçlarda ayrı döngü gerekmez */
export const PAD = 8;
const row = n => n + 2 * PAD;

/* wasm: derlenmiş modül (Cloudflare) ya da dosyanın baytları */
export function kernel(wasm) {
  const { memory, conv, down, up } = new WebAssembly.Instance(wasm instanceof WebAssembly.Module ? wasm : new WebAssembly.Module(wasm)).exports;
  let free = 16 * row(3001);                                                    // belleğin başı: dört adımlı evrişimin ara toplamları
  const take = n => { const a = new Float32Array(memory.buffer, free, n); free += 4 * n + 15 & ~15; return a; };
  const pitch = x => x.length > 1 ? x[1].byteOffset - x[0].byteOffset : 0;
  return {
    /* Art arda duran kanallar */
    rows(channels, n) { const all = take(channels * row(n)); return Array.from({ length: channels }, (_, c) => all.subarray(c * row(n), (c + 1) * row(n))); },
    copy(a) { const b = take(a.length); b.set(a); return b; },
    /* y[o] = ReLU(bias + Σ w[o, c] ⋆ x[c]): 7 örneklik çekirdek */
    conv(x, w, bias, y, n) { const p = pitch(x), ni = x.length; for (let o = 0; o < y.length; o++) conv(x[0].byteOffset + 4 * (PAD - 3), p, ni, w.byteOffset + 28 * ni * o, y[o].byteOffset + 4 * PAD, 4 * n, bias[o]); },
    /* Aynısı dört adımla; ilk çıktı girişin `shift` öncesinden başlar */
    down(x, w, bias, y, n, shift) { const p = pitch(x), ni = x.length; for (let o = 0; o < y.length; o++) down(x[0].byteOffset + 4 * (PAD - shift), p, ni, w.byteOffset + 28 * ni * o, y[o].byteOffset + 4 * PAD, n, bias[o]); },
    /* 4 kat sıklaştıran ters evrişim, yığın normalleştirme ve ReLU; çıktının ilk `skip` örneği atılır. Ağırlık sırası [giriş, çıkış, 7] */
    up(x, nx, w, scale, bias, y, n, skip) { const p = pitch(x), no = y.length; for (let o = 0; o < no; o++) up(x[0].byteOffset + 4 * PAD, p, x.length, w.byteOffset + 28 * o, 28 * no, y[o].byteOffset + 4 * PAD, 4 * skip, nx, 4 * n, scale[o], bias[o]); },
  };
}
