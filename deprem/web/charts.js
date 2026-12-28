/* Çizimler: odak mekanizması topu, derinlik eğrisi, dalga uyumu, kayıt kesiti */
export const P = "#2a6fc4", SW = "#d9541e";
const INK = "#351e13", MUTED = "#644835", GRID = "#d3bd9b", FONT = "Poppins, 'Segoe UI', sans-serif", RAD = Math.PI / 180;

/* Telefon uzun bir çizimi tek seferde boyarken ekranı kararır: çizim dörder satırlık parçalardır, parça ekrana yaklaşınca boyanır, uzaklaşınca belleği bırakır.
   head: ilk satırın yeri, H: satırın boyu; draw yalnız ortası [from, to] arasındaki satırları çizer */
let near;
function canvas(w, h, draw, head = h, H = h) {
  const k = devicePixelRatio || 1, parts = [];
  near ??= new IntersectionObserver(list => { for (const { target, isIntersecting } of list) target.paint(isIntersecting); }, { rootMargin: "300px" });
  for (let from = 0, to; from < h; from = to) {
    to = Math.min(h, (from || head) + 4 * H);
    const c = document.createElement("canvas");
    c.width = c.height = 0;
    c.style.height = `${to - from}px`;
    c.paint = on => {
      c.width = on ? Math.round(w * k) : 0; c.height = on ? Math.round((to - from) * k) : 0;
      if (!on) return;
      const g = c.getContext("2d");
      g.scale(k, k); g.translate(0, -from);
      g.font = `12px ${FONT}`;
      g.textBaseline = "middle";
      draw(g, from, to);
    };
    near.observe(c);
    parts.push(c);
  }
  return parts;
}
/* Çizgide kalacak örneklerin sıraları: bir piksele düşenlerin yalnız en küçüğü ve en büyüğü. Görüntü aynı kalır, iş beşte bire iner */
export function thin(d, x) {
  const keep = [], n = d.length;
  for (let i = 0; i < n;) {
    const px = Math.floor(x(i)); let lo = i, hi = i, vLo = d[i], vHi = vLo;
    while (++i < n && Math.floor(x(i)) === px) { const v = d[i]; if (v < vLo) { vLo = v; lo = i; } if (v > vHi) { vHi = v; hi = i; } }
    if (lo === hi) keep.push(lo);
    else if (lo < hi) keep.push(lo, hi);
    else keep.push(hi, lo);
  }
  return keep;
}
function plot(parts, tipAt) {
  const box = document.createElement("div"), tip = document.createElement("span");
  box.className = "plot"; tip.className = "tip"; tip.hidden = true;
  box.append(...parts, tip);
  box.onpointermove = e => {
    const r = box.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, t = tipAt(x, y);
    tip.hidden = !t;
    if (!t) return;
    tip.textContent = t;
    tip.style.left = `${Math.min(x + 12, r.width - tip.offsetWidth - 4)}px`;
    tip.style.top = `${Math.max(2, y - 28)}px`;
  };
  box.onpointerleave = () => { tip.hidden = true; };
  return box;
}
const line = (g, color, width, pts) => { g.strokeStyle = color; g.lineWidth = width; g.beginPath(); pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.stroke(); };
const step = (range, n) => [1, 2, 5, 10, 20, 50, 100, 200].find(s => range / s <= n) ?? 500;

/* Alt yarımküre, eşit alan izdüşümü: azimut ve dalım (radyan) → [x, y] */
const at = (az, down, size) => { const r = Math.sqrt(1 - Math.sin(down)) * (size / 2 - 3); return [size / 2 + r * Math.sin(az), size / 2 - r * Math.cos(az)]; };
/* Fay düzleminin çizgisi */
export const arc = ([s, d], size) => [...Array(91)].map((_, i) => {
  const t = i * 2 * RAD, S = s * RAD, D = d * RAD, x = Math.cos(t) * Math.cos(S) - Math.sin(t) * Math.cos(D) * Math.sin(S), y = Math.cos(t) * Math.sin(S) + Math.sin(t) * Math.cos(D) * Math.cos(S);
  return at(Math.atan2(y, x), Math.asin(Math.min(1, Math.max(0, Math.sin(t) * Math.sin(D)))), size);
});
/* P ve T harfinin ortası: yatay eksen çemberin üstüne düşer, harf kesilmesin diye biraz içeri yazılır */
export const letter = ([az, down], size) => at(az * RAD, Math.max(17, down) * RAD, size);
/* m = [Mxx, Myy, Mzz, Mxy, Mxz, Myz], x kuzey, y doğu, z aşağı */
export function ball({ m, planes, axes, style }, size) {
  const c = document.createElement("canvas"), g = c.getContext("2d"), R = size / 2 - 3, o = size / 2, [xx, yy, zz, xy, xz, yz] = m;
  c.width = c.height = size;
  c.setAttribute("role", "img");
  c.setAttribute("aria-label", `Odak mekanizması: ${style}; doğrultu ${planes[0][0]}, eğim ${planes[0][1]}, kayma ${planes[0][2]} derece`);
  const img = g.createImageData(size, size), px = img.data;
  for (let j = 0; j < size; j++) {
    const n = (o - j) / R, n2 = n * n;
    for (let i = 0; i < size; i++) {
      const e = (i - o) / R, r2 = e * e + n2;
      if (r2 > 1) continue;
      const s = Math.sqrt(2 - r2), X = n * s, Y = e * s, Z = 1 - r2;           // eşit alan: sin i = r√(2−r²), cos i = 1−r²
      const a = xx * X * X + yy * Y * Y + zz * Z * Z + 2 * (xy * X * Y + xz * X * Z + yz * Y * Z), k = 4 * (j * size + i);
      if (a > 0) { px[k] = 184; px[k + 1] = 158; px[k + 2] = 118; px[k + 3] = 255; }
      else { px[k] = 255; px[k + 1] = 250; px[k + 2] = 238; px[k + 3] = 255; }
    }
  }
  g.putImageData(img, 0, 0);
  for (const p of planes) line(g, INK, 2.5, arc(p, size));
  g.lineWidth = 3; g.strokeStyle = INK; g.beginPath(); g.arc(o, o, R, 0, 7); g.stroke();
  g.font = `600 ${size / 10}px ${FONT}`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillStyle = INK;
  for (const k of "PT") { const [x, y] = letter(axes[k], size), b = g.measureText(k); g.fillText(k, x, y + (b.actualBoundingBoxAscent - b.actualBoundingBoxDescent) / 2); }
  return c;
}

export function depthCurve({ curve, depth }, w) {
  const H = 150, l = 38, b = 24, zs = curve.map(p => p[0]), lo = Math.min(0, ...curve.map(p => p[1])), hi = Math.max(20, ...curve.map(p => p[1])) * 1.1, zmax = Math.max(...zs);
  const x = z => l + 8 + (w - l - 20) * z / zmax, y = v => 10 + (H - b - 10) * (hi - v) / (hi - lo);
  const pts = curve.map(([z, v]) => [x(z), y(v)]), best = curve.findIndex(p => p[0] === depth);
  return plot(canvas(w, H, g => {
    const dv = step(hi - lo, 4), dz = step(zmax, 6);
    g.textAlign = "right";
    for (let v = Math.ceil(lo / dv) * dv; v <= hi; v += dv) { line(g, GRID, 1, [[l, y(v)], [w, y(v)]]); g.fillStyle = MUTED; g.fillText(`%${v}`, l - 6, y(v)); }
    g.textAlign = "center";
    for (let z = 0; z <= zmax; z += dz) g.fillText(z ? `${z} km` : "0", x(z), H - 10);
    line(g, P, 2, pts);
    for (const [i, [a, q]] of pts.entries()) { g.beginPath(); g.arc(a, q, i === best ? 5 : 2.5, 0, 7); g.fillStyle = i === best ? INK : P; g.fill(); }
  }), px => { const i = pts.reduce((a, p, k) => Math.abs(p[0] - px) < Math.abs(pts[a][0] - px) ? k : a, 0); return `${curve[i][0]} km: uyum %${curve[i][1]}`; });
}

export function fits(list, w) {
  const H = 58, l = 104, cw = (w - l) / 3;
  return plot(canvas(w, 22 + H * list.length, (g, from, to) => {
    g.fillStyle = MUTED; g.textAlign = "center";
    ["Düşey", "Radyal", "Teğetsel"].forEach((n, i) => g.fillText(n, l + cw * (i + .5), 12));
    list.forEach((s, r) => {
      const y = 22 + H * (r + .5);
      if (y < from || y > to) return;
      line(g, GRID, 1, [[0, y - H / 2 + .5], [w, y - H / 2 + .5]]);
      g.textAlign = "left"; g.fillStyle = INK; g.fillText(s.key, 8, y - 15);
      g.fillStyle = MUTED; g.fillText(`${s.d} km, ${s.az}°`, 8, y + 1); g.fillText(`uyum %${s.vr}`, 8, y + 17);
      for (let c = 0; c < 3; c++) for (const [d, color, k] of [[s.data[c], INK, 1.6], [s.syn[c], SW, 1.6]])
        line(g, color, k, d.map((v, i) => [l + cw * c + 4 + (cw - 10) * i / (d.length - 1), y - Math.max(-1.25, Math.min(1.25, v / 100)) * H * .38]));
    });
  }, 22, H), (x, y) => { const s = list[Math.floor((y - 22) / H)]; return s && x > l ? `${s.key}: ${Math.round((x - l) % cw / cw * s.data[0].length)}. sn` : ""; });
}

export function section(waves, { t0 }, comp, w) {
  const H = 46, l = 78, top = 22, end = Math.max(10, Math.max(...waves.map(r => r.t + (r._n ?? r.x.find(Boolean)?.length ?? 0) / r.sps)) - t0), x = t => l + (w - l - 6) * (t + 5) / (end + 5), amp = H * .46 / 999;
  return plot(canvas(w, top + H * waves.length + 6, (g, from, to) => {
    const dt = step(end, 7);
    g.textAlign = "center";
    for (let t = 0; t <= end; t += dt) { line(g, GRID, 1, [[x(t), top], [x(t), top + H * waves.length + 6]]); g.fillStyle = MUTED; g.fillText(t ? `${t} sn` : "0", x(t), 11); }
    waves.forEach((r, i) => {
      const y = top + H * (i + .5), d = r.x[comp], at = k => x(r.t + k / r.sps - t0);
      if (y < from || y > to) return;
      g.textAlign = "left"; g.fillStyle = INK; g.fillText(r.key, 8, y - 8);
      g.fillStyle = MUTED; g.fillText(`${Math.round(r.d)} km`, 8, y + 9);
      if (d) {
        g.lineJoin = "round"; g.strokeStyle = INK; g.lineWidth = .9; g.beginPath();
        const idx = thin(d, at);
        for (let j = 0, m = idx.length; j < m; j++) { const k = idx[j], px = at(k), py = y - d[k] * amp; j ? g.lineTo(px, py) : g.moveTo(px, py); }
        g.stroke();
      } else { g.fillText("bu bileşen yok", l + 8, y); }
      for (const [t, color] of [[r.p, P], [r.s, SW]]) if (t) line(g, color, 2.5, [[x(t - t0), y - H * .45], [x(t - t0), y + H * .45]]);
    });
  }, top, H), (px, y) => { const r = waves[Math.floor((y - top) / H)], t = (px - l) / (w - l - 6) * (end + 5) - 5; return r && px > l ? `${r.key}: ${t.toFixed(1).replace(".", ",")} sn` : ""; });
}
