/* Rapor haritaları: kabartma, sular, logo filigranı, sınırlar, diri faylar, yerleşimler, derece çerçevesi. Verileri rapor_veri.py hazırlar */
import { arc, letter } from "../../deprem/web/charts.js";
import { RAD } from "../../deprem/web/motor/geo.js";

export const TONE = { paper: "#f3d4bc", ink: "#351e13", dim: "#613922", rule: "#d4a684", red: "#9a2c10", blue: "#22466a", pale: "#fbf0e6", water: "#c8d3cd", shore: "#6d7d76", fault: "#b33716" };
/* Deniz, göl ve ülke adları: ilk uygun nokta kullanılır. [ad, su mu, en geniş görünüm (km), [enlem, boylam]…] */
const NAMES = [["KARADENİZ", 1, 3000, [42.6, 34.5], [42, 31.3], [41.6, 29.7], [41.5, 38.5], [41.4, 40.2], [43, 29.3], [42.8, 38], [42.3, 41]], ["AKDENİZ", 1, 3000, [35.2, 29.9], [36, 30.9], [36.1, 29.1], [36.2, 33], [36.4, 34.9], [35.9, 28.4], [34.3, 26.5], [34.2, 32.5], [35.2, 35.2], [33.6, 34.4], [35.4, 23], [36.3, 35.6]],
  ["EGE DENİZİ", 1, 3000, [38.7, 25.2], [39.6, 24.7], [37.9, 25.9], [37.3, 26.5], [36.6, 26.2], [38.3, 24.8], [39, 25.9], [38.8, 26.6], [40.2, 25]], ["MARMARA DENİZİ", 1, 900, [40.75, 28.2], [40.66, 27.7], [40.75, 28.9]], ["HAZAR DENİZİ", 1, 3000, [40, 50.9], [38.8, 50.3], [42, 50], [39.3, 49.9]], ["GİRİT DENİZİ", 1, 900, [35.85, 25], [35.8, 24]], ["İYON DENİZİ", 1, 1500, [38, 19.6], [37.2, 20.5]],
  ["Van Gölü", 1, 500, [38.63, 42.9]], ["Tuz Gölü", 1, 500, [38.74, 33.38]], ["Urmiye Gölü", 1, 500, [37.7, 45.45]], ["Beyşehir Gölü", 1, 320, [37.74, 31.5]], ["Eğirdir Gölü", 1, 320, [38.08, 30.86]], ["İznik Gölü", 1, 320, [40.44, 29.53]], ["Sevan Gölü", 1, 500, [40.35, 45.35]],
  ["YUNANİSTAN", 0, 1500, [39.4, 22], [41.1, 25.3], [37.6, 22.2], [40.9, 23.4], [36.2, 27.97]], ["BULGARİSTAN", 0, 1500, [42.6, 25.4], [42.15, 26.9], [42, 24.2]], ["ROMANYA", 0, 1500, [45.4, 25.2], [44.3, 27.8]], ["GÜRCİSTAN", 0, 1500, [42, 43.6], [41.5, 43.4], [41.6, 45]], ["ERMENİSTAN", 0, 1500, [40.35, 44.6], [40.8, 44], [39.6, 45.9]], ["AZERBAYCAN", 0, 1500, [40.4, 47.6], [39.4, 48.3], [39.35, 45.35]], ["İRAN", 0, 1500, [37.4, 46.5], [38.9, 44.75], [38.3, 44.6], [37.6, 44.9], [35.6, 47], [38.2, 47.6]], ["IRAK", 0, 1500, [35.6, 43.4], [36.8, 43.3], [37.05, 42.9]], ["SURİYE", 0, 1500, [35.1, 38.2], [36.3, 37.7], [36.6, 40.3], [35.6, 36.6]], ["LÜBNAN", 0, 900, [33.95, 35.95]], ["KIBRIS", 0, 1500, [35, 33.15]], ["ÜRDÜN", 0, 1500, [31.3, 36.6]], ["MISIR", 0, 1500, [30.6, 31]], ["LİBYA", 0, 1500, [31.8, 22]],
  ["ARNAVUTLUK", 0, 1500, [41.1, 20.05]], ["KUZEY MAKEDONYA", 0, 900, [41.5, 21.6]], ["SIRBİSTAN", 0, 1500, [43.7, 21]], ["RUSYA", 0, 1500, [44, 43], [43.4, 45.5]], ["UKRAYNA", 0, 1500, [46.6, 32.8]], ["TÜRKİYE", 0, 1500, [39.2, 33.6], [38.4, 42.9], [37.15, 28.95], [41.35, 42], [36.95, 37.5], [39.7, 43.5], [41.2, 27.2], [37.4, 43.3], [39.3, 27.4]]];
const CENTRE = { Sakarya: "Adapazarı", Kocaeli: "İzmit", Hatay: "Antakya" }, plain = s => s.toLowerCase().replaceAll("â", "a");
const GEOM = new WeakMap(), CAP_CACHE = new WeakMap();
function geom(l) {
  let g = GEOM.get(l);
  if (g) return g;
  const n = l.length, coords = new Float32Array(n);
  let a = 0, c = 0, west = Infinity, east = -Infinity, south = Infinity, north = -Infinity;
  for (let i = 0; i < n; i += 2) {
    a += l[i]; c += l[i + 1];
    const lo = a / 1000, la = c / 1000;
    coords[i] = lo; coords[i + 1] = la;
    if (lo < west) west = lo; if (lo > east) east = lo;
    if (la < south) south = la; if (la > north) north = la;
  }
  GEOM.set(l, g = { west, east, south, north, coords });
  return g;
}
export const upper = s => s.replaceAll("i", "İ").replaceAll("ı", "I").toUpperCase();
/* Yerleşim bir il merkezi mi (Places başına bir kez bit dizisinde önbelleklenir) */
function capMask(P) {
  let mask = CAP_CACHE.get(P);
  if (mask) return mask;
  const n = P.lat.length;
  mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (!P.town[i]) continue;
    const [, region, country] = P.areas[P.area[i]];
    if (country === "Türkiye" && (plain(P.name(i)) === plain(region) || CENTRE[region] === P.name(i))) mask[i] = 1;
  }
  CAP_CACHE.set(P, mask);
  return mask;
}
export const capital = (P, i) => !!capMask(P)[i];

export class Chart {
  /* x, y, w, h: çerçeve (punto); lat, lon: ortası; km: genişliği */
  constructor(doc, data, { x, y, w, h, lat, lon, km }) {
    const k = w / km, kx = k * 111.32 * Math.cos(lat * RAD), ky = k * 111.2;
    const padX = (w / 2 + 4) / kx, padY = (h / 2 + 4) / ky;
    Object.assign(this, { doc, data, x, y, w, h, lat, lon, km, kx, ky, cx: x + w / 2, cy: y + h / 2, west: lon - padX, east: lon + padX, south: lat - padY, north: lat + padY, busy: [], frameRect: doc.rect(x, y, w, h) });
  }
  at(lat, lon) { return [this.cx + (lon - this.lon) * this.kx, this.cy - (lat - this.lat) * this.ky]; }
  pt(km) { return km * this.w / this.km; }
  sees([x, y], room = 0) { return x > this.x + room && x < this.x + this.w - room && y > this.y + room && y < this.y + this.h - room; }

  /* Sıkışık çizgi (önbellekli Float32Array) → sayfadaki noktalar */
  route(coords) {
    const { cx, cy, lon, lat, kx, ky } = this, n = coords.length, out = new Array(n >> 1);
    for (let i = 0, k = 0; i < n; i += 2, k++) out[k] = [cx + (coords[i] - lon) * kx, cy - (coords[i + 1] - lat) * ky];
    return out;
  }
  thin(points) {
    const len = points.length, last = len - 1, out = [];
    let px = 0, py = 0, has = false;
    for (let i = 0; i < len; i++) {
      const q = points[i], dx = q[0] - px, dy = q[1] - py;
      if (!has || dx * dx + dy * dy > .2025 || i === last) { out.push(q); px = q[0]; py = q[1]; has = true; }
    }
    return out;
  }
  /* Çizgi görünüme girebilir mi: doğrudan coğrafi sınır kutusu karşılaştırması */
  near(g) { return g.east > this.west && g.west < this.east && g.north > this.south && g.south < this.north; }
  /* Çizgilerin çerçeveye değen parçaları */
  strokes(lines) {
    const out = [], { x, y, w, h } = this, x2 = x + w, y2 = y + h;
    for (let li = 0; li < lines.length; li++) {
      const g = geom(lines[li]);
      if (!this.near(g)) continue;
      const pts = this.route(g.coords); let run = null;
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i];
        if ((a[0] > x || b[0] > x) && (a[0] < x2 || b[0] < x2) && (a[1] > y || b[1] > y) && (a[1] < y2 || b[1] < y2)) { if (!run) out.push(run = [a]); run.push(b); } else run = null;
      }
    }
    return out.map(r => this.doc.poly(this.thin(r), false)).join("\n");
  }
  /* Alanlar, çerçevenin biraz dışına kırpılmış (Sutherland–Hodgman) */
  areas(rings) {
    const { x, y, w, h } = this, out = [], edges = [[0, x - 4, 1], [0, x + w + 4, -1], [1, y - 4, 1], [1, y + h + 4, -1]];
    for (let ri = 0; ri < rings.length; ri++) {
      const g = geom(rings[ri]);
      if (!this.near(g)) continue;
      let ring = this.route(g.coords);
      for (let ei = 0; ei < 4; ei++) {
        if (!ring.length) break;
        const [axis, limit, sign] = edges[ei], cut = [];
        let p = ring[ring.length - 1], a = sign * (p[axis] - limit);
        for (let i = 0; i < ring.length; i++) {
          const q = ring[i], b = sign * (q[axis] - limit);
          if ((a >= 0) !== (b >= 0)) { const t = a / (a - b); cut.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
          if (b >= 0) cut.push(q);
          p = q; a = b;
        }
        ring = cut;
      }
      ring = this.thin(ring);
      if (ring.length > 2) out.push(this.doc.poly(ring));
    }
    return out.join("\n");
  }
  inside(draw) { this.doc.clip(this.frameRect, draw); }

  relief() {
    const { step, size, edge, tiles } = this.data.relief, { doc } = this, more = edge * step / (size - 2 * edge), west = this.lon - this.w / 2 / this.kx, east = this.lon + this.w / 2 / this.kx, north = this.lat + this.h / 2 / this.ky, south = this.lat - this.h / 2 / this.ky;
    doc.tiles ??= new Map();
    for (const key in tiles) {
      const [lon, lat] = key.split(",").map(Number);
      if (lon >= east || lon + step <= west || lat <= south || lat - step >= north) continue;
      if (!doc.tiles.has(key)) doc.tiles.set(key, doc.jpeg(tiles[key], size, size));
      const [a, b] = this.at(lat + more, lon - more), [c, d] = this.at(lat - step - more, lon + step + more);
      doc.picture(doc.tiles.get(key), a, b, c - a, d - b);
    }
  }
  /* Logo, haritanın arkasında filigran */
  mark(alpha = .17) { const s = .9 * Math.min(this.w, this.h) / 2000; this.doc.put(this.doc.logo, [s, 0, 0, s, this.cx - 1000 * s, this.cy - 1000 * s], { fill: TONE.ink, alpha }); }

  /* Zemin: kabartma, deniz ve göller, filigran, il ve ülke sınırları, diri faylar */
  base({ faults = true, provinces = true } = {}) {
    const { doc, data } = this;
    doc.ops.push("%harita");
    this.inside(() => {
      const land = this.areas(data.land), lakes = this.areas(data.lakes);
      if (this.km <= 1200) this.relief();                                       // daha geniş haritada görünmez, dosyayı büyütür
      doc.draw(`${this.frameRect}\n${land}`, { fill: TONE.water, even: true });
      doc.draw(land, { stroke: TONE.shore, width: .5 });
      doc.draw(lakes, { fill: TONE.water, stroke: TONE.shore, width: .4 });
      this.mark();
      if (provinces) doc.draw(this.strokes(data.province), { stroke: TONE.dim, width: .3, dash: [2, 1.6] });
      doc.draw(this.strokes(data.border), { stroke: TONE.dim, width: .9, dash: [6, 1.6, 1, 1.6] });
      if (faults) doc.draw(this.strokes(data.faults.map(f => f[3])), { stroke: TONE.fault, width: this.km > 700 ? .5 : .85 });
    });
  }
  /* Bütün bölgenin küçük haritası: levha sınırı niteliğindeki hızlı faylar ve asıl haritanın yeri */
  inset(big, x, y, w, h) {
    const { doc, data } = this, small = new Chart(doc, data, { x, y, w, h, lat: 38.4, lon: 34, km: 2700 }), [a, b] = small.at(big.lat + big.h / 2 / big.ky, big.lon - big.w / 2 / big.kx), pw = big.km * w / 2700, ph = pw * big.h / big.w;
    small.inside(() => {
      const land = small.areas(data.land);
      doc.draw(small.frameRect, { fill: TONE.paper }); doc.draw(`${small.frameRect}\n${land}`, { fill: TONE.water, even: true }); doc.draw(land, { stroke: TONE.shore, width: .3 });
      doc.draw(small.strokes(data.border), { stroke: TONE.dim, width: .25 });
      doc.draw(small.strokes(data.faults.filter(f => f[1] >= 5).map(f => f[3])), { stroke: TONE.fault, width: .6 });
      doc.draw(doc.rect(a, b, pw, ph), { stroke: TONE.ink, width: 1.1 });
    });
    doc.draw(small.frameRect, { stroke: TONE.ink, width: .8 });
    this.busy.push([x - 3, y - 3, x + w + 3, y + h + 3]);
  }

  free(b) {
    if (b[0] <= this.x + 4 || b[1] <= this.y + 4 || b[2] >= this.x + this.w - 4 || b[3] >= this.y + this.h - 4) return false;
    const busy = this.busy;
    for (let i = 0; i < busy.length; i++) { const o = busy[i]; if (!(b[2] < o[0] || b[0] > o[2] || b[3] < o[1] || b[1] > o[3])) return false; }
    return true;
  }
  /* Yazıyı noktanın çevresinde ilk boş yere koyar. → yazıldı mı */
  label(s, x, y, { gap = 3.5, centre = false, ...style }) {
    const w = this.doc.width(s, style), z = style.size;
    const offsets = centre ? [[-w / 2, z * .35]] : [[gap, z * .33], [-w - gap, z * .33], [-w / 2, -gap - z * .1], [-w / 2, gap + z * .75], [gap, -gap], [gap, gap + z * .6], [-w - gap, -gap], [-w - gap, gap + z * .6]];
    for (let i = 0; i < offsets.length; i++) {
      const dx = offsets[i][0], dy = offsets[i][1], box = [x + dx - 1, y + dy - z * .75, x + dx + w + 1, y + dy + z * .22];
      if (!this.free(box)) continue;
      this.busy.push(box); this.doc.text(s, x + dx, y + dy, { halo: TONE.pale, ...style });
      return true;
    }
    return false;
  }
  /* Yerleşimler: önce depreme adını veren ilçe (first), il merkezleri, sonra nüfusa göre; sığmayan yazılmaz. Ülke ve deniz adları da eklenir */
  names(P, most = 34, first = "") {
    const reach = Math.hypot(this.w, this.h) / 2 * this.km / this.w, minPop = this.km > 700 ? 200000 : this.km > 420 ? 60000 : 0, caps = capMask(P);
    const list = [];
    for (const [, i] of P.near(this.lat, this.lon, reach)) {
      if (!P.town[i]) continue;
      const big = caps[i], pop = P.pop[i];
      if (!big && pop < minPop && P.name(i) !== first) continue;
      const xy = this.at(P.lat[i], P.lon[i]);
      if (!this.sees(xy, 6)) continue;
      const name = P.name(i);
      list.push({ i, big, own: name === first ? 1 : 0, name, pop, x: xy[0], y: xy[1] });
    }
    list.sort((a, b) => b.own - a.own || b.big - a.big || b.pop - a.pop);
    for (const [name, wet, far, ...spots] of NAMES) if (this.km < far) for (const [lat, lon] of spots) {
      const p = this.at(lat, lon), low = name !== upper(name);
      if (this.sees(p, 20) && this.label(name, ...p, { centre: true, font: "i", size: low ? 7 : 8.5, color: wet ? "#41615f" : TONE.dim })) break;
    }
    let n = 0;
    for (const { big, own, name, x, y } of list) {
      if (n >= most) break;
      const hidden = !this.busy.every(o => x < o[0] - 1 || x > o[2] + 1 || y < o[1] - 1 || y > o[3] + 1);
      if (hidden && !own || !this.label(big ? upper(name) : name, x, y, { font: big ? "b" : "r", size: big ? 7.6 : 6.8, gap: hidden ? 14 : 3.5 }) || hidden) continue;                          // yıldızın altındaki ilçenin yalnız adı yazılır
      this.doc.draw(big ? this.doc.rect(x - 1.7, y - 1.7, 3.4, 3.4) : this.doc.circle(x, y, 1.25), { fill: TONE.ink, stroke: TONE.pale, width: .5 });
      this.busy.push([x - 2, y - 2, x + 2, y + 2]); n++;
    }
  }

  /* Açıklama kutusu; satır: [çizim(x, y), yazı]. over: örtülmemesi gerekenler [x, y, önemi]; sağ alt köşe onları örterse sağ üste konur */
  legend(rows, over = []) {
    const { doc } = this, size = 7.6, w = Math.max(...rows.map(([, s]) => doc.width(s, { size }))) + 30, h = rows.length * 12 + 7, x = this.x + this.w - w - 6, low = this.y + this.h - h - 6, hides = top => over.reduce((s, [a, b, k]) => s + (a > x - 5 && a < x + w + 5 && b > top - 5 && b < top + h + 5 ? k : 0), 0), y = hides(this.y + 6) < hides(low) ? this.y + 6 : low;
    doc.draw(doc.rect(x, y, w, h), { fill: TONE.pale, alpha: .88 }); doc.draw(doc.rect(x, y, w, h), { stroke: TONE.dim, width: .5 });
    rows.forEach(([draw, s], i) => { draw(x + 13, y + 9.5 + 12 * i); doc.text(s, x + 25, y + 12 + 12 * i, { size }); });
    this.busy.push([x - 2, y - 2, x + w + 2, y + h + 2]);
  }
  /* Ölçek ve kuzey oku; adlardan önce çağrılır ki üstlerine yazı gelmesin */
  scale() {
    const { doc } = this, km = [5, 10, 20, 25, 50, 100, 200, 500, 1000].findLast(v => v < this.km / 4), w = this.pt(km), x = this.x + 8, y = this.y + this.h - 9, box = [x - 2, y - 15, x + w + 22, y + 3], n = [this.x + 15, this.y + 25];
    doc.draw(doc.rect(box[0], box[1], box[2] - box[0], box[3] - box[1]), { fill: TONE.pale, alpha: .8 });
    for (const [i, c] of [TONE.ink, TONE.pale, TONE.ink, TONE.pale].entries()) doc.draw(doc.rect(x + 2 + w / 4 * i, y - 4, w / 4, 3), { fill: c, stroke: TONE.ink, width: .4 });
    doc.text("0", x + 2, y - 6, { size: 6.6, align: "center" }); doc.text(`${km} km`, x + 2 + w, y - 6, { size: 6.6, align: "center" });
    doc.draw(doc.poly([[n[0], n[1] - 15], [n[0] + 4.5, n[1]], [n[0], n[1] - 3.5], [n[0] - 4.5, n[1]]]), { fill: TONE.ink, stroke: TONE.pale, width: .6 }); doc.text("K", n[0], n[1] + 8, { size: 8.5, font: "b", align: "center", halo: TONE.pale });
    this.busy.push([box[0] - 1, box[1] - 1, box[2] + 1, box[3] + 1], [n[0] - 7, n[1] - 17, n[0] + 7, n[1] + 10]);
  }
  /* Derece çerçevesi */
  frame() {
    const { doc, x, y, w, h } = this, step = [.1, .2, .5, 1, 2, 5, 10].findLast(s => h / this.ky / s >= 2) ?? .1, digits = step < 1 ? 1 : 0, t = 2.6;
    const ticks = (from, size, k) => { const out = [], lo = from - size / 2 / k, hi = lo + size / k; for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi; v += step) out.push(Math.round(v * 10) / 10); return out; };
    const bars = (list, pos, start, end) => { const e = [start, ...list.map(pos), end].sort((a, b) => a - b); return e.slice(1).map((v, i) => [e[i], v, i % 2]); };
    const lons = ticks(this.lon, w, this.kx), lats = ticks(this.lat, h, this.ky);
    doc.draw(doc.rect(x - t / 2, y - t / 2, w + t, h + t), { stroke: TONE.ink, width: t + .8 });
    const pale = [...bars(lons, v => this.at(0, v)[0], x, x + w).filter(b => b[2]).flatMap(([a, b]) => [doc.rect(a, y - t, b - a, t), doc.rect(a, y + h, b - a, t)]), ...bars(lats, v => this.at(v, 0)[1], y, y + h).filter(b => b[2]).flatMap(([a, b]) => [doc.rect(x - t, a, t, b - a), doc.rect(x + w, a, t, b - a)])];
    doc.draw(pale.join("\n"), { fill: TONE.pale });
    for (const v of lons) { const [a] = this.at(0, v); if (a > x + 8 && a < x + w - 8) doc.text(`${v.toFixed(digits)}° D`, a, y + h + 11.5, { size: 7.4, align: "center" }); }
    for (const v of lats) { const [, b] = this.at(v, 0); if (b > y + 4 && b < y + h - 4) doc.text(`${v.toFixed(digits)}° K`, x - 6, b + 2.5, { size: 7.4, align: "right" }); }
  }
  star(lat, lon, r = 8) { const [x, y] = this.at(lat, lon); star(this.doc, x, y, r); this.busy.push([x - r, y - r, x + r, y + r]); }
}

export const star = (doc, x, y, r) => doc.draw(doc.poly([...Array(10)].map((_, i) => { const q = i % 2 ? r * .42 : r, a = i * 36 * RAD; return [x + q * Math.sin(a), y - q * Math.cos(a)]; })), { fill: "#f2b632", stroke: TONE.red, width: 1 });
export const triangle = (doc, x, y, r, fill = TONE.ink) => doc.draw(doc.poly([[x, y - r], [x + r * .95, y + r * .7], [x - r * .95, y + r * .7]]), { fill, stroke: TONE.pale, width: .5 });

/* Odak mekanizması: alt yarımküre, eşit alan; sıkışma alanı dolu. m = [Mxx, Myy, Mzz, Mxy, Mxz, Myz] (x kuzey, y doğu, z aşağı) */
export function ball(doc, { m, planes, axes }, x, y, R, { letters = false, fill = TONE.red } = {}) {
  const [xx, yy, zz, xy, xz, yz] = m, N = Math.max(20, Math.min(44, Math.round(R * 1.1))), step = 2.06 / N, stride = N + 1, v = new Float32Array(stride * stride), path = [];
  for (let j = 0; j <= N; j++) {
    const n = -(-1.03 + step * j), rowOff = j * stride;
    for (let i = 0; i <= N; i++) {
      const e = -1.03 + step * i, r2 = e * e + n * n, s = Math.sqrt(r2 < 2 ? 2 - r2 : 0), X = n * s, Y = e * s, Z = 1 - r2;
      v[rowOff + i] = xx * X * X + yy * Y * Y + zz * Z * Z + 2 * (xy * X * Y + xz * X * Z + yz * Y * Z);
    }
  }
  const at = (i, j) => [x + (-1.03 + step * i) * R, y + (-1.03 + step * j) * R], cellW = step * R;
  for (let j = 0; j < N; j++) {
    const r0 = j * stride, r1 = r0 + stride;
    for (let i = 0, from = -1; i <= N; i++) {
      if (i < N) {
        const v00 = v[r0 + i], v10 = v[r0 + i + 1], v11 = v[r1 + i + 1], v01 = v[r1 + i];
        if (v00 > 0 && v10 > 0 && v11 > 0 && v01 > 0) { if (from < 0) from = i; continue; }
        if (from >= 0) { path.push(doc.rect(...at(from, j), cellW * (i - from), cellW)); from = -1; }
        if (v00 <= 0 && v10 <= 0 && v11 <= 0 && v01 <= 0) continue;
        const pts = [[i, j, v00], [i + 1, j, v10], [i + 1, j + 1, v11], [i, j + 1, v01]], cut = [];
        for (let k = 0; k < 4; k++) {
          const [a, b, p] = pts[k], [c, d, q] = pts[(k + 1) & 3];
          if (p > 0) cut.push(at(a, b));
          if ((p > 0) !== (q > 0)) { const t = p / (p - q); cut.push(at(a + (c - a) * t, b + (d - b) * t)); }
        }
        if (cut.length > 2) path.push(doc.poly(cut));
      } else if (from >= 0) {
        path.push(doc.rect(...at(from, j), cellW * (i - from), cellW)); from = -1;
      }
    }
  }
  doc.draw(doc.circle(x, y, R), { fill: TONE.pale }); doc.clip(doc.circle(x, y, R), () => doc.draw(path.join("\n"), { fill }));
  const size = 2 * R + 6, put = ([a, b]) => [x - size / 2 + a, y - size / 2 + b];                                                             // çizgiler sitedekiyle aynı hesap
  for (const p of planes) doc.draw(doc.poly(arc(p, size).map(put), false), { stroke: TONE.ink, width: Math.max(.5, R / 60) });
  doc.draw(doc.circle(x, y, R), { stroke: TONE.ink, width: Math.max(.7, R / 45) });
  if (letters) for (const [k, color] of [["P", TONE.ink], ["T", TONE.pale]]) { const [a, b] = put(letter(axes[k], size)); doc.text(k, a, b + R * .07, { font: "b", size: R * .2, align: "center", color }); }
}
