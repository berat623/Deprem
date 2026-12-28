/* OpenStreetMap haritası: döşemeler ve üstüne SVG. Sürüklenir; fare tekerleğiyle, düğmeyle, çift dokunuşla ya da iki parmakla yakınlaşır.
   shortcut: yakınlaşma tam basamaklıdır, ara adımlar gerekirse hazır bir harita kitaplığı konur. */
import { S, WINDOW, h, more, now, num, oldest, place, size, when } from "./app.js";

const RAD = Math.PI / 180, T = 256, MIN = 4, MAX = 16;
/* Enlem ve boylamın z yakınlığındaki piksel yeri (Web Mercator) ve tersi */
export const project = (lat, lon, z) => { const n = T * 2 ** z; return [n * (lon + 180) / 360, n * (1 - Math.asinh(Math.tan(lat * RAD)) / Math.PI) / 2]; };
export const locate = (x, y, z) => { const n = T * 2 ** z; return [Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) / RAD, 360 * x / n - 180]; };
/* Noktaların hepsini w × h piksele sığdıran en yakın görünüm: [enlem, boylam, z] */
export function fit(points, w, h, most = 10) {
  for (let z = most; ; z--) {
    const p = points.map(([lat, lon]) => project(lat, lon, z)), [x0, x1, y0, y1] = [0, 1].flatMap(k => { const v = p.map(q => q[k]); return [Math.min(...v), Math.max(...v)]; });
    if (z === MIN || x1 - x0 <= w && y1 - y0 <= h) return [...locate((x0 + x1) / 2, (y0 + y1) / 2, z), z];
  }
}
/* d basamak yakınlaşan görünüm; kutunun ortasından (x, y) piksel uzaktaki yer olduğu yerde kalır */
export function closer(lat, lon, z, d, x = 0, y = 0) {
  const to = Math.max(MIN, Math.min(MAX, z + d)), k = 2 ** (to - z), [cx, cy] = project(lat, lon, z);
  return [...locate((cx + x) * k - x, (cy + y) * k - y, to), to];
}
/* Merkezi (cx, cy) olan w × h alanı kaplayan döşemeler: [x, y] */
export function tiles(cx, cy, z, w, h) {
  const out = [], last = 2 ** z - 1, clip = v => Math.max(0, Math.min(last, Math.floor(v / T)));
  for (let y = clip(cy - h / 2); y <= clip(cy + h / 2); y++) for (let x = clip(cx - w / 2); x <= clip(cx + w / 2); x++) out.push([x, y]);
  return out;
}
export function svg(tag, attrs = {}, ...kids) {
  const n = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  n.append(...kids);
  return n;
}

let credited = false;                                                           // haritanın kaynağı bir kez okunacak kadar göründü mü
export class OsmMap {
  /* points: ilk görünümde sığacak yerler; paint(xy, px): üstteki çizim, xy(enlem, boylam) → [x, y], px(km, enlem) → piksel */
  constructor(points, paint, attrs = {}) {
    Object.assign(this, { points, paint, fingers: new Map(), layer: h("div"), top: svg("svg") });
    const button = (text, label, d) => h("button", { "aria-label": label, onclick: () => this.zoom(d) }, text);
    /* OpenStreetMap kaynağının yazılmasını şart koşar; 5 saniye sonra ya da haritaya dokununca © işaretine küçülmesine izin verir (osmfoundation.org/wiki/Licence/Attribution_Guidelines) */
    const credit = h("p", { class: credited ? "small" : null }, h("a", { href: "https://www.openstreetmap.org/copyright", target: "_blank", rel: "noopener noreferrer", title: "© OpenStreetMap katkıcıları" }, "©", h("span", {}, " OpenStreetMap katkıcıları"))), shrink = () => { credited = true; credit.classList.add("small"); };
    setTimeout(shrink, 5000);
    this.box = h("div", { class: "map", tabindex: 0, role: "group", "aria-label": "Harita; ok tuşlarıyla kayar, + ve − ile yakınlaşır", ...attrs }, this.layer,
      h("div", { class: "zoom" }, button("+", "Yaklaş", 1), button("−", "Uzaklaş", -1)), credit);
    for (const touch of ["pointerdown", "wheel", "keydown"]) this.box.addEventListener(touch, shrink, { once: true, passive: true });
    const at = (x, y) => { const r = this.box.getBoundingClientRect(); return [x - r.left - r.width / 2, y - r.top - r.height / 2]; };
    /* Farenin bir çentiği bir basamaktır; dokunmatik yüzeyin küçük adımları birikir */
    let roll = 0, last = 0;
    this.box.addEventListener("wheel", e => {
      e.preventDefault();
      const d = -e.deltaY * (e.deltaMode ? 40 : 1) * (e.ctrlKey ? 6 : 1);
      roll = roll * d < 0 ? d : roll + d;
      if (Math.abs(roll) < 50 || e.timeStamp - last < 130) return;
      this.zoom(Math.sign(roll), ...at(e.clientX, e.clientY));
      roll = 0; last = e.timeStamp;
    }, { passive: false });
    this.box.addEventListener("keydown", e => {
      const step = { ArrowLeft: [-90, 0], ArrowRight: [90, 0], ArrowUp: [0, -90], ArrowDown: [0, 90] }[e.key];
      if (step) { this.pan(...step); e.preventDefault(); } else if (e.key === "+" || e.key === "-") this.zoom(e.key === "+" ? 1 : -1);
    });
    this.box.addEventListener("dblclick", e => { if (!e.target.closest("button, a")) this.zoom(1, ...at(e.clientX, e.clientY)); });
    this.box.addEventListener("pointerdown", e => { if (e.target.closest("button, a")) return; this.box.setPointerCapture(e.pointerId); this.fingers.set(e.pointerId, [e.clientX, e.clientY]); this.gap = this.spread(); });
    this.box.addEventListener("pointermove", e => {
      const old = this.fingers.get(e.pointerId);
      if (!old) return;
      this.fingers.set(e.pointerId, [e.clientX, e.clientY]);
      if (this.fingers.size === 1) return this.pan(old[0] - e.clientX, old[1] - e.clientY);
      const ratio = this.spread() / this.gap;
      if (ratio > 1.6 || ratio < .62) { const [a, b] = [...this.fingers.values()]; this.gap = this.spread(); this.zoom(ratio > 1 ? 1 : -1, ...at((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)); }
    });
    for (const end of ["pointerup", "pointercancel"]) this.box.addEventListener(end, e => this.fingers.delete(e.pointerId));
    new ResizeObserver(() => this.draw()).observe(this.box);                    // ilk çizim de kutunun boyu belli olunca
  }
  spread() { const [a, b] = [...this.fingers.values()]; return b ? Math.hypot(a[0] - b[0], a[1] - b[1]) : 1; }
  pan(dx, dy) { const [x, y] = project(this.lat, this.lon, this.z); [this.lat, this.lon] = locate(x + dx, y + dy, this.z); this.draw(); }
  zoom(d, x, y) { [this.lat, this.lon, this.z] = closer(this.lat, this.lon, this.z, d, x, y); this.draw(); }
  /* Çizim değişti; points verilirse görünüm de yeniden seçilir */
  repaint(points = null) { this.points = points ?? this.points; this.drawn = null; this.draw(); }

  draw() {
    const { clientWidth: w, clientHeight: height } = this.box;
    if (!w) return;
    if (this.points) { [this.lat, this.lon, this.z] = fit(this.points, w * .92, height * .92); this.points = null; }
    const { z } = this, [cx, cy] = project(this.lat, this.lon, z);
    if (this.drawn !== z) {
      if (this.shown !== z) {
        const old = this.sheet, k = 2 ** (z - this.shown), [ox, oy] = this.base ?? [];
        this.shown = z; this.base = [Math.round(cx), Math.round(cy)]; this.have = new Set(); this.sheet = h("div", { class: "sheet" });
        if (old) old.style.transform = `translate(${ox * k - this.base[0]}px, ${oy * k - this.base[1]}px) scale(${k})`;     // yeni döşemeler inene dek eskiler altta görünür
        this.layer.replaceChildren(...(old ? [old] : []), this.sheet, this.top);
      }
      this.drawn = z;
      this.top.replaceChildren(...this.paint((lat, lon) => { const [x, y] = project(lat, lon, z); return [x - this.base[0], y - this.base[1]]; }, (km, lat) => km * T * 2 ** z / (40075 * Math.cos(lat * RAD))).flat());
    }
    const [bx, by] = this.base;
    this.layer.style.transform = `translate(${Math.round(w / 2 + bx - cx)}px, ${Math.round(height / 2 + by - cy)}px)`;
    if (S.tiles) for (const [x, y] of tiles(cx, cy, z, w, height)) {                                                    // adres motorla ilk bağlantıda gelir, o zaman yeniden çizilir
      const key = `${z}/${x}/${y}`;
      if (this.have.has(key)) continue;
      this.have.add(key);
      this.sheet.append(h("img", { src: S.tiles.replace("{z}", z).replace("{x}", x).replace("{y}", y), alt: "", decoding: "async", draggable: "false", style: `left: ${x * T - bx}px; top: ${y * T - by}px` }));
    }
  }
}

/* Listedeki depremlerin hepsi haritada; daireye dokununca ayrıntı açılır */
export function open(pane) {
  const paint = xy => [...S.events.values()].sort((a, b) => b.mag - a.mag).map(e => {
    const [cx, cy] = xy(e.lat, e.lon), [date, time] = when(e.t0);
    return svg("a", { href: `#${e.id}` }, svg("circle", { cx, cy, r: 4 + Math.max(0, e.mag) ** 1.5, class: size(e.mag) }, svg("title", {}, `${num(e.mag)} ${place(e)}, ${date} ${time}, ${num(e.depth, 0)} km derin`)));
  });
  const map = new OsmMap([[35, 25.5], [42.3, 45]], paint, { class: "map big" });
  pane.replaceChildren(map.box);
  const span = () => { if (oldest() > now() - WINDOW && S.events.size < 1500) more(); };                             // son 72 saatin listede henüz yüklenmemiş depremleri; gelen her bölüm update'i yine çağırır
  span();
  return { update: () => { map.repaint(); span(); } };
}
