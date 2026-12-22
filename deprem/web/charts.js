/* Çizimler: odak mekanizması topu, derinlik eğrisi, dalga uyumu, kayıt kesiti, canlı iz. */
const P = "#338ced", SW = "#e76624", INK = "#e2e8f0", MUTED = "#a3b3cc", GRID = "#22304d", RAD = Math.PI / 180;

function canvas(w, h, draw) {
  const c = document.createElement("canvas"), k = devicePixelRatio || 1, g = c.getContext("2d");
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  c.style.height = `${h}px`;
  g.scale(k, k);
  g.font = "12px system-ui, sans-serif";
  g.textBaseline = "middle";
  draw(g);
  return c;
}
function plot(c, tipAt) {
  const box = document.createElement("div"), tip = document.createElement("span");
  box.className = "plot"; tip.className = "tip"; tip.hidden = true;
  box.append(c, tip);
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

/* Alt yarımküre, eşit alan izdüşümü. m = [Mxx, Myy, Mzz, Mxy, Mxz, Myz], x kuzey, y doğu, z aşağı. */
export function ball({ m, planes, axes, style }, size) {
  const c = document.createElement("canvas"), g = c.getContext("2d"), R = size / 2 - 3, o = size / 2, [xx, yy, zz, xy, xz, yz] = m;
  c.width = c.height = size;
  c.setAttribute("role", "img");
  c.setAttribute("aria-label", `Odak mekanizması: ${style}; doğrultu ${planes[0][0]}, eğim ${planes[0][1]}, kayma ${planes[0][2]} derece`);
  const img = g.createImageData(size, size);
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const e = (i - o) / R, n = (o - j) / R, r2 = e * e + n * n;
    if (r2 > 1) continue;
    const s = Math.sqrt(2 - r2), X = n * s, Y = e * s, Z = 1 - r2;           // eşit alan: sin i = r√(2−r²), cos i = 1−r²
    const a = xx * X * X + yy * Y * Y + zz * Z * Z + 2 * (xy * X * Y + xz * X * Z + yz * Y * Z), k = 4 * (j * size + i);
    img.data.set(a > 0 ? [81, 156, 237, 255] : [248, 250, 252, 255], k);
  }
  g.putImageData(img, 0, 0);
  const at = (az, down) => { const r = Math.sqrt(1 - Math.sin(down)) * R; return [o + r * Math.sin(az), o - r * Math.cos(az)]; };
  for (const [s, d] of planes) line(g, "#0b1120", 2.5, [...Array(91)].map((_, i) => {
    const t = i * 2 * RAD, S = s * RAD, D = d * RAD, x = Math.cos(t) * Math.cos(S) - Math.sin(t) * Math.cos(D) * Math.sin(S), y = Math.cos(t) * Math.sin(S) + Math.sin(t) * Math.cos(D) * Math.cos(S);
    return at(Math.atan2(y, x), Math.asin(Math.min(1, Math.max(0, Math.sin(t) * Math.sin(D)))));
  }));
  g.lineWidth = 3; g.strokeStyle = "#0b1120"; g.beginPath(); g.arc(o, o, R, 0, 7); g.stroke();
  g.font = `700 ${size / 11}px system-ui, sans-serif`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillStyle = "#0b1120";
  for (const k of "PT") g.fillText(k, ...at(axes[k][0] * RAD, axes[k][1] * RAD));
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
    for (const [i, [a, q]] of pts.entries()) { g.beginPath(); g.arc(a, q, i === best ? 5 : 2.5, 0, 7); g.fillStyle = i === best ? "#fff" : P; g.fill(); }
  }), px => { const i = pts.reduce((a, p, k) => Math.abs(p[0] - px) < Math.abs(pts[a][0] - px) ? k : a, 0); return `${curve[i][0]} km: uyum %${curve[i][1]}`; });
}

export function fits(list, w) {
  const H = 58, l = 84, cw = (w - l) / 3;
  return plot(canvas(w, 22 + H * list.length, g => {
    g.fillStyle = MUTED; g.textAlign = "center";
    ["Düşey", "Radyal", "Teğetsel"].forEach((n, i) => g.fillText(n, l + cw * (i + .5), 12));
    list.forEach((s, r) => {
      const y = 22 + H * (r + .5);
      line(g, GRID, 1, [[0, y - H / 2], [w, y - H / 2]]);
      g.textAlign = "left"; g.fillStyle = INK; g.fillText(s.key, 8, y - 15);
      g.fillStyle = MUTED; g.fillText(`${s.d} km, ${s.az}°`, 8, y + 1); g.fillText(`uyum %${s.vr}`, 8, y + 17);
      for (let c = 0; c < 3; c++) for (const [d, color, k] of [[s.data[c], "#cbd5e1", 1.6], [s.syn[c], SW, 1.6]])
        line(g, color, k, d.map((v, i) => [l + cw * c + 4 + (cw - 10) * i / (d.length - 1), y - Math.max(-1.25, Math.min(1.25, v / 100)) * H * .38]));
    });
  }), (x, y) => { const s = list[Math.floor((y - 22) / H)]; return s && x > l ? `${s.key}: ${Math.round((x - l) % cw / cw * s.data[0].length)}. sn` : ""; });
}

export function section(waves, { t0 }, comp, w) {
  const H = 46, l = 78, top = 22, end = Math.max(...waves.map(r => r.t + r.x.find(Boolean).length / r.sps)) - t0, x = t => l + (w - l - 6) * (t + 5) / (end + 5);
  return plot(canvas(w, top + H * waves.length + 6, g => {
    const dt = step(end, 7);
    g.textAlign = "center";
    for (let t = 0; t <= end; t += dt) { line(g, GRID, 1, [[x(t), top], [x(t), top + H * waves.length + 6]]); g.fillStyle = MUTED; g.fillText(t ? `${t} sn` : "0", x(t), 11); }
    waves.forEach((r, i) => {
      const y = top + H * (i + .5), d = r.x[comp];
      g.textAlign = "left"; g.fillStyle = INK; g.fillText(r.key, 8, y - 8);
      g.fillStyle = MUTED; g.fillText(`${Math.round(r.d)} km`, 8, y + 9);
      if (d) {
        g.lineJoin = "round";
        line(g, "#cbd5e1", .9, d.map((v, k) => [x(r.t + k / r.sps - t0), y - v / 999 * H * .46]));
      } else { g.fillText("bu bileşen yok", l + 8, y); }
      for (const [t, color] of [[r.p, P], [r.s, SW]]) if (t) line(g, color, 2.5, [[x(t - t0), y - H * .45], [x(t - t0), y + H * .45]]);
    });
  }), (px, y) => { const r = waves[Math.floor((y - top) / H)], t = (px - l) / (w - l - 6) * (end + 5) - 5; return r && px > l ? `${r.key}: ${t.toFixed(1).replace(".", ",")} sn` : ""; });
}

export function trace(d, w, clock) {
  const H = 110, n = d.x.length, x = i => 2 + (w - 4) * i / n;
  return plot(canvas(w, H, g => {
    g.textAlign = "center"; g.fillStyle = MUTED;
    for (let t = Math.ceil(d.t / 60) * 60; t < d.t + n / d.sps; t += 60) { const p = x((t - d.t) * d.sps); line(g, GRID, 1, [[p, 0], [p, H - 18]]); if (p > 24 && p < w - 24) g.fillText(clock(t).slice(0, 5), p, H - 8); }
    line(g, "#35c0a8", 1, d.x.map((v, i) => [x(i), (H - 18) / 2 - v / 999 * (H - 26) / 2]));
  }), px => clock(d.t + (px - 2) / (w - 4) * n / d.sps));
}
