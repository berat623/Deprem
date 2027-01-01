/* Dalga okuyucunun SIMD çekirdeği (conv.wasm), düz tanımıyla aynı sonucu vermeli. */
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { PAD, kernel } from "../../deprem/web/motor/conv.js";

const wasm = new Uint8Array(fs.readFileSync(new URL("../../deprem/data/conv.wasm", import.meta.url)));
let seed = 7;
const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647 - 0.5;
const fill = a => { for (let i = 0; i < a.length; i++) a[i] = rnd(); return a; };
function same(out, n, want) {
  for (let o = 0; o < out.length; o++) for (let i = -PAD; i < n + PAD; i++) {
    const a = out[o][PAD + i], b = i >= 0 && i < n ? want(o, i) : 0;              // uçlardaki sıfırlar bozulmamalı
    assert.ok(Math.abs(a - b) < 2e-5, `çıkış ${o}, örnek ${i}: ${a} ≠ ${b}`);
  }
}
const input = (k, ni, n) => { const x = k.rows(ni, n); for (const r of x) fill(r.subarray(PAD, PAD + n)); return x; };
const at = (row, i) => row[PAD + i] ?? 0;

test("düz evrişim", () => {
  for (const [ni, no, n] of [[3, 8, 3001], [5, 2, 12], [4, 3, 47], [2, 2, 188]]) {
    const k = kernel(wasm), x = input(k, ni, n), y = k.rows(no, n), w = k.copy(fill(new Float32Array(7 * ni * no))), b = fill(new Float32Array(no));
    k.conv(x, w, b, y, n);
    same(y, n, (o, i) => { let s = b[o]; for (let c = 0; c < ni; c++) for (let t = 0; t < 7; t++) s += w[7 * (o * ni + c) + t] * at(x[c], i - 3 + t); return Math.max(0, s); });
  }
});
test("dört adımlı evrişim", () => {
  for (const [ni, no, n, m, shift] of [[8, 4, 3001, 751, 3], [3, 2, 751, 188, 2], [3, 2, 188, 47, 1], [3, 2, 47, 12, 2]]) {
    const k = kernel(wasm), x = input(k, ni, n), y = k.rows(no, m), w = k.copy(fill(new Float32Array(7 * ni * no))), b = fill(new Float32Array(no));
    k.down(x, w, b, y, m, shift);
    same(y, m, (o, i) => { let s = b[o]; for (let c = 0; c < ni; c++) for (let t = 0; t < 7; t++) s += w[7 * (o * ni + c) + t] * at(x[c], 4 * i - shift + t); return Math.max(0, s); });
  }
});
test("dört kat sıklaştıran ters evrişim", () => {
  for (const [ni, no, nx, n, skip] of [[4, 3, 12, 47, 1], [3, 2, 47, 188, 1], [3, 2, 188, 751, 1], [3, 2, 751, 3001, 2]]) {
    const k = kernel(wasm), x = input(k, ni, nx), y = k.rows(no, n), w = k.copy(fill(new Float32Array(7 * ni * no))), scale = fill(new Float32Array(no)), b = fill(new Float32Array(no));
    k.up(x, nx, w, scale, b, y, n, skip);
    same(y, n, (o, i) => { let s = 0; for (let c = 0; c < ni; c++) for (let t = 0; t < 7; t++) { const j = i + skip - t; if (j % 4 === 0 && j >= 0 && j / 4 < nx) s += w[7 * (c * no + o) + t] * x[c][PAD + j / 4]; } return Math.max(0, s * scale[o] + b[o]); });
  }
});
