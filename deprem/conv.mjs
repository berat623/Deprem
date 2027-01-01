/* deprem/data/conv.wasm dosyasını üretir: node deprem/conv.mjs. Derleyici gerekmesin diye WebAssembly (SIMD) doğrudan yazılır; çağıran: web/motor/conv.js */
import fs from "node:fs";
const leb = n => { const o = []; do { o.push(n & 127 | (n > 127 ? 128 : 0)); n >>>= 7; } while (n); return o; };
const sleb = n => { const o = []; for (;;) { const b = n & 127; n >>= 7; if (n === 0 && !(b & 64) || n === -1 && b & 64) { o.push(b); return o; } o.push(b | 128); } };
const vec = list => [...leb(list.length), ...list.flat()], section = (id, body) => [id, ...leb(body.length), ...body];
const I32 = 0x7f, F32 = 0x7d, V128 = 0x7b, NONE = 0x40, simd = op => [0xfd, ...leb(op)];
const get = v => [0x20, v], set = (v, ...e) => [...e.flat(), 0x21, v], int = n => [0x41, ...sleb(n)], add = (a, b) => [...a, ...b, 0x6a], sub = (a, b) => [...a, ...b, 0x6b], lt = (a, b) => [...a, ...b, 0x48];
const load = (a, at = 0) => [...a, ...simd(0), 0, ...leb(at)], splat = (a, at = 0) => [...a, ...simd(9), 0, ...leb(at)], store = (a, v, at = 0) => [...a, ...v, ...simd(11), 0, ...leb(at)];
const fadd = (a, b) => [...a, ...b, ...simd(0xe4)], fmul = (a, b) => [...a, ...b, ...simd(0xe6)], fmax = (a, b) => [...a, ...b, ...simd(0xe9)], all = v => [...v, ...simd(19)], lane = (v, k) => [...v, ...simd(31), k];
const ZERO = [...simd(12), ...Array(16).fill(0)], last0 = v => [...v, 0x43, 0, 0, 0, 0, ...simd(32), 3];                                  // last0: yedi katsayının sekizincisi sıfır
const bump = (v, n) => set(v, add(get(v), typeof n === "number" ? int(n) : n));
/* do { body } while (cond) */
const loop = (body, cond) => [0x03, NONE, ...body.flat(), ...cond, 0x0d, 0, 0x0b];
const clear = (at, off = 0) => [...store(at, ZERO, off), ...store(at, ZERO, off + 16)];

/* conv(x, pitch, ni, w, out, bytes, bias) */
function conv() {
  const [x, pitch, ni, w, out, bytes, bias, i, w0] = [0, 1, 2, 3, 4, 5, 6, 7, 8], b = w0 + 7, here = add(get(out), get(i));
  let sum = load(here);
  for (let t = 0; t < 7; t++) sum = fadd(sum, fmul(get(w0 + t), load(add(get(x), get(i)), 4 * t)));
  return { params: [I32, I32, I32, I32, I32, I32, F32], locals: [[1, I32], [8, V128]], body: [
    set(b, all(get(bias))), set(i, int(0)), loop([store(here, get(b)), bump(i, 16)], lt(get(i), get(bytes))),
    loop([...Array.from({ length: 7 }, (_, t) => set(w0 + t, splat(get(w), 4 * t))), set(i, int(0)),
      loop([store(here, sum), bump(i, 16)], lt(get(i), get(bytes))),
      bump(x, get(pitch)), bump(w, 28), set(ni, sub(get(ni), int(1)))], get(ni)),
    set(i, int(0)), loop([store(here, fmax(load(here), ZERO)), bump(i, 16)], lt(get(i), get(bytes))),
    clear(add(get(out), get(bytes)))] };
}
/* down(x, pitch, ni, w, out, n, bias): her çıktının dört parçalı ara toplamı belleğin başında birikir */
function down() {
  const [x, pitch, ni, w, out, n, bias, i, end, wa, wb, s] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], from = add(get(x), get(i)), f = (a, b) => [...a, ...b, 0x92];
  return { params: [I32, I32, I32, I32, I32, I32, F32], locals: [[2, I32], [3, V128]], body: [
    set(end, get(n), int(4), [0x74]), set(i, int(0)), loop([store(get(i), ZERO), bump(i, 16)], lt(get(i), get(end))),
    loop([set(wa, load(get(w))), set(wb, last0(load(get(w), 16))), set(i, int(0)),
      loop([store(get(i), fadd(fadd(load(get(i)), fmul(get(wa), load(from))), fmul(get(wb), load(from, 16)))), bump(i, 16)], lt(get(i), get(end))),
      bump(x, get(pitch)), bump(w, 28), set(ni, sub(get(ni), int(1)))], get(ni)),
    set(i, int(0)),
    loop([set(s, load(get(i))), get(out), f(f(f(f(get(bias), lane(get(s), 0)), lane(get(s), 1)), lane(get(s), 2)), lane(get(s), 3)), [0x43, 0, 0, 0, 0, 0x97, 0x38, 2, 0], bump(out, 4), bump(i, 16)], lt(get(i), get(end))),
    clear(get(out))] };
}
/* up(x, pitch, ni, w, wpitch, out, skip, nx, bytes, scale, bias) */
function up() {
  const [x, pitch, ni, w, wpitch, out, skip, nx, bytes, scale, bias, i, j, end, wa, wb, v, old, sc, bi] = Array.from({ length: 20 }, (_, k) => k), here = add(get(out), get(i)), to = sub(add(get(out), get(j)), get(skip));
  return { params: [I32, I32, I32, I32, I32, I32, I32, I32, I32, F32, F32], locals: [[3, I32], [6, V128]], body: [
    set(end, add([...get(nx), ...int(4), 0x74], int(16))), set(j, int(0)), loop([store(to, ZERO), bump(j, 16)], lt(get(j), get(end))),
    loop([set(wa, load(get(w))), set(wb, last0(load(get(w), 16))), set(old, ZERO), set(i, int(0)), set(j, int(0)),
      loop([set(v, splat(add(get(x), get(i)))), store(to, fadd(fadd(load(to), fmul(get(wa), get(v))), fmul(get(wb), get(old)))), set(old, get(v)), bump(i, 4), bump(j, 16)], lt(get(j), get(end))),
      bump(x, get(pitch)), bump(w, get(wpitch)), set(ni, sub(get(ni), int(1)))], get(ni)),
    set(sc, all(get(scale))), set(bi, all(get(bias))), set(i, int(0)),
    loop([store(here, fmax(fadd(fmul(load(here), get(sc)), get(bi)), ZERO)), bump(i, 16)], lt(get(i), get(bytes))),
    clear(sub(get(out), int(32))), clear(add(get(out), get(bytes)))] };
}
const funcs = { conv: conv(), down: down(), up: up() }, name = s => vec([...Buffer.from(s)].map(c => [c])), list = Object.values(funcs);
const PAGES = 80;                                                               // 5 MB: üç modelin ağırlıkları ve ortak tamponlar
fs.writeFileSync(new URL("data/conv.wasm", import.meta.url), Uint8Array.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
  ...section(1, vec(list.map(f => [0x60, ...vec(f.params.map(p => [p])), 0]))), ...section(3, vec(list.map((_, k) => leb(k)))),
  ...section(5, [1, 1, ...leb(PAGES), ...leb(PAGES)]),
  ...section(7, vec([[...name("memory"), 2, 0], ...Object.keys(funcs).map((n, k) => [...name(n), 0, k])])),
  ...section(10, vec(list.map(f => { const code = [...vec(f.locals.map(([n, t]) => [...leb(n), t])), ...f.body.flat(3), 0x0b]; return [...leb(code.length), ...code]; })))]));
