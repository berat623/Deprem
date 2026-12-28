/* OpenStreetMap haritası: hizalı konum/+/- kontrolleri, 24/48/72 saat filtresi ve minimal deprem önizleme kartı. */
import { S, USER_LOC, WINDOW, h, haversine, kind, locIconSvg, more, now, num, oldest, onLoc, place, requestUserLocation, size, when } from "./app.js";

const RAD = Math.PI / 180, T = 256, MIN = 4, MAX = 16;
export const project = (lat, lon, z) => { const n = T * 2 ** z; return [n * (lon + 180) / 360, n * (1 - Math.asinh(Math.tan(lat * RAD)) / Math.PI) / 2]; };
export const locate = (x, y, z) => { const n = T * 2 ** z; return [Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) / RAD, 360 * x / n - 180]; };
export function fit(points, w, h, most = 10) {
  for (let z = most; ; z--) {
    const p = points.map(([lat, lon]) => project(lat, lon, z)), [x0, x1, y0, y1] = [0, 1].flatMap(k => { const v = p.map(q => q[k]); return [Math.min(...v), Math.max(...v)]; });
    if (z === MIN || x1 - x0 <= w && y1 - y0 <= h) return [...locate((x0 + x1) / 2, (y0 + y1) / 2, z), z];
  }
}
export function closer(lat, lon, z, d, x = 0, y = 0) {
  const to = Math.max(MIN, Math.min(MAX, z + d)), k = 2 ** (to - z), [cx, cy] = project(lat, lon, z);
  return [...locate((cx + x) * k - x, (cy + y) * k - y, to), to];
}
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
function signSvg(plus) {
  return svg("svg", { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "2.2", "stroke-linecap": "round" },
    svg("path", { d: plus ? "M12 5v14M5 12h14" : "M5 12h14" }));
}

let credited = false;
export class OsmMap {
  constructor(points, paint, attrs = {}, onLocClick = null) {
    Object.assign(this, { points, paint, fingers: new Map(), layer: h("div"), top: svg("svg") });
    const button = (plus, label, d) => h("button", { type: "button", "aria-label": label, onclick: () => this.zoom(d) }, signSvg(plus));
    const locBtn = onLocClick ? h("button", { class: "loc-map", type: "button", title: "Konumum", "aria-label": "Konumum", onclick: onLocClick }, locIconSvg()) : null;
    this.locBtn = locBtn;
    const credit = h("p", { class: credited ? "small" : null }, h("a", { href: "https://www.openstreetmap.org/copyright", target: "_blank", rel: "noopener noreferrer" }, "©", h("span", {}, " OpenStreetMap"))), shrink = () => { credited = true; credit.classList.add("small"); };
    setTimeout(shrink, 5000);
    this.box = h("div", { class: "map", tabindex: 0, role: "group", ...attrs }, this.layer,
      h("div", { class: "zoom" }, locBtn, button(true, "Yaklaş", 1), button(false, "Uzaklaş", -1)), credit);
    for (const touch of ["pointerdown", "wheel"]) this.box.addEventListener(touch, shrink, { once: true, passive: true });
    const at = (x, y) => { const r = this.box.getBoundingClientRect(); return [x - r.left - r.width / 2, y - r.top - r.height / 2]; };
    this.box.addEventListener("dblclick", e => { if (!e.target.closest("button, a, .eq-card, .span-bar")) this.zoom(1, ...at(e.clientX, e.clientY)); });
    this.box.addEventListener("pointerdown", e => { if (e.target.closest("button, a, .eq-card, .span-bar, [data-eq]")) return; this.box.setPointerCapture(e.pointerId); this.fingers.set(e.pointerId, [e.clientX, e.clientY]); this.gap = this.spread(); });
    this.box.addEventListener("pointermove", e => {
      const old = this.fingers.get(e.pointerId);
      if (!old) return;
      this.fingers.set(e.pointerId, [e.clientX, e.clientY]);
      if (this.fingers.size === 1) return this.pan(old[0] - e.clientX, old[1] - e.clientY);
      const ratio = this.spread() / this.gap;
      if (ratio > 1.55 || ratio < .64) { const [a, b] = [...this.fingers.values()]; this.gap = this.spread(); this.zoom(ratio > 1 ? 1 : -1, ...at((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)); }
    });
    for (const end of ["pointerup", "pointercancel"]) this.box.addEventListener(end, e => this.fingers.delete(e.pointerId));
    new ResizeObserver(() => this.draw()).observe(this.box);
  }
  setLocActive(on) { this.locBtn?.classList.toggle("on", !!on); }
  spread() { const [a, b] = [...this.fingers.values()]; return b ? Math.hypot(a[0] - b[0], a[1] - b[1]) : 1; }
  pan(dx, dy) { const [x, y] = project(this.lat, this.lon, this.z); [this.lat, this.lon] = locate(x + dx, y + dy, this.z); this.draw(); }
  zoom(d, x, y) { [this.lat, this.lon, this.z] = closer(this.lat, this.lon, this.z, d, x, y); this.draw(); }
  repaint(points = null) { this.points = points ?? this.points; this.drawn = null; this.draw(); }

  draw() {
    const { clientWidth: w, clientHeight: height } = this.box;
    if (!w) return;
    if (this.points) { [this.lat, this.lon, this.z] = fit(this.points, w * .88, height * .88); this.points = null; }
    const { z } = this, [cx, cy] = project(this.lat, this.lon, z);
    if (this.drawn !== z) {
      if (this.shown !== z) {
        const old = this.sheet, k = 2 ** (z - this.shown), [ox, oy] = this.base ?? [];
        this.shown = z; this.base = [Math.round(cx), Math.round(cy)]; this.have = new Set(); this.sheet = h("div", { class: "sheet" });
        if (old) old.style.transform = `translate(${ox * k - this.base[0]}px, ${oy * k - this.base[1]}px) scale(${k})`;
        this.layer.replaceChildren(...(old ? [old] : []), this.sheet, this.top);
      }
      this.drawn = z;
      this.top.replaceChildren(...this.paint((lat, lon) => { const [x, y] = project(lat, lon, z); return [x - this.base[0], y - this.base[1]]; }, (km, lat) => km * T * 2 ** z / (40075 * Math.cos(lat * RAD))).flat());
    }
    const [bx, by] = this.base;
    this.layer.style.transform = `translate(${Math.round(w / 2 + bx - cx)}px, ${Math.round(height / 2 + by - cy)}px)`;
    if (S.tiles) for (const [x, y] of tiles(cx, cy, z, w, height)) {
      const key = `${z}/${x}/${y}`;
      if (this.have.has(key)) continue;
      this.have.add(key);
      this.sheet.append(h("img", { src: S.tiles.replace("{z}", z).replace("{x}", x).replace("{y}", y), alt: "", decoding: "async", draggable: "false", style: `left: ${x * T - bx}px; top: ${y * T - by}px` }));
    }
  }
}

/* Ana harita: 24/48/72 saat filtresi, konum butonu ve tıklanınca açılan minimal deprem kartı */
export function open(pane) {
  let showUser = false, hours = 24, selectedId = null;
  const pill = h("div", { class: "pill", hidden: "" });
  const card = h("div", { class: "eq-card", hidden: "" });
  const visible = () => {
    const cut = now() - hours * 3600;
    return [...S.events.values()].filter(e => e.t0 >= cut);
  };

  function renderCard() {
    const e = selectedId ? S.events.get(selectedId) : null;
    if (!e || e.t0 < now() - hours * 3600) {
      selectedId = null;
      card.hidden = true;
      card.replaceChildren();
      return;
    }
    const [date, time] = when(e.t0), cls = size(e.mag);
    const meta = [
      h("span", {}, "Saat ", h("b", {}, time), ` (${date.slice(0, 5)})`),
      h("span", {}, "Derinlik ", h("b", {}, `${num(e.depth)} km`)),
      e.dur != null && h("span", {}, "Süre ", h("b", {}, `${num(e.dur)} sn`)),
      showUser && USER_LOC.lat != null && h("span", {}, "Uzaklık ", h("b", {}, `${num(haversine(USER_LOC.lat, USER_LOC.lon, e.lat, e.lon), 0)} km`)),
    ];
    card.hidden = false;
    card.replaceChildren(
      h("div", { class: "eq-head" },
        h("div", { class: "eq-title" },
          h("span", { class: `eq-mag ${cls}` }, `${num(e.mag)} ${kind(e.magtype)}`),
          h("span", { class: "eq-place" }, place(e)),
        ),
        h("button", { class: "eq-x", type: "button", "aria-label": "Kapat", onclick: () => { selectedId = null; renderCard(); map.repaint(); } }, "×"),
      ),
      h("div", { class: "eq-meta" }, meta),
      h("a", { class: "eq-go", href: `#${e.id}` }, "Detay"),
    );
  }

  const paint = xy => {
    const out = visible().sort((a, b) => a.mag - b.mag).map(e => {
      const [cx, cy] = xy(e.lat, e.lon), r = 4 + Math.max(0, e.mag) ** 1.5, active = e.id === selectedId;
      const g = svg("g", { "data-eq": e.id, style: "cursor:pointer" },
        svg("circle", { cx, cy, r: Math.max(14, r + 5), fill: "transparent", stroke: "none" }),
        svg("circle", { cx, cy, r, class: size(e.mag), ...(active ? { "fill-opacity": ".85", "stroke-width": "2.6" } : {}) }),
        ...(active ? [svg("circle", { cx, cy, r: r + 5, fill: "none", stroke: "var(--ink)", "stroke-width": "1.6" })] : []),
      );
      g.addEventListener("click", ev => {
        ev.stopPropagation();
        selectedId = e.id;
        renderCard();
        map.repaint();
      });
      return g;
    });
    if (showUser && USER_LOC.lat != null && USER_LOC.lon != null) {
      const [ux, uy] = xy(USER_LOC.lat, USER_LOC.lon);
      out.push(
        svg("circle", { cx: ux, cy: uy, r: 12, fill: "var(--blue)", "fill-opacity": .2 }),
        svg("circle", { cx: ux, cy: uy, r: 6.5, fill: "var(--blue)", stroke: "#fff", "stroke-width": 2 }),
      );
    }
    return out;
  };

  const updatePill = () => {
    if (!showUser) { pill.hidden = true; return; }
    pill.hidden = false;
    if (USER_LOC.busy) { pill.textContent = "Konum alınıyor…"; return; }
    if (USER_LOC.err) { pill.textContent = USER_LOC.err; return; }
    if (USER_LOC.lat == null) { pill.hidden = true; return; }
    let best = null, bestKm = Infinity;
    for (const e of visible()) {
      const d = haversine(USER_LOC.lat, USER_LOC.lon, e.lat, e.lon);
      if (d < bestKm) { bestKm = d; best = e; }
    }
    pill.textContent = best ? `En yakın: ${num(bestKm, 0)} km (M ${num(best.mag)})` : "Konumunuz haritada";
  };

  const spanBar = h("div", { class: "span-bar", role: "group", "aria-label": "Zaman aralığı" },
    [24, 48, 72].map(hr => h("button", {
      type: "button",
      class: hours === hr ? "on" : "",
      onclick: () => {
        hours = hr;
        for (const b of spanBar.children) b.classList.toggle("on", b.textContent === `${hr} sa`);
        updatePill();
        renderCard();
        map.repaint();
        span();
      },
    }, `${hr} sa`)),
  );

  const onLocClick = () => { showUser = true; updatePill(); requestUserLocation(); };
  const map = new OsmMap([[35, 25.5], [42.3, 45]], paint, { class: "map big" }, onLocClick);
  map.box.addEventListener("click", e => {
    if (selectedId && !e.target.closest(".eq-card, .span-bar, .zoom, [data-eq]")) {
      selectedId = null;
      renderCard();
      map.repaint();
    }
  });
  map.box.append(spanBar, pill, card);
  pane.replaceChildren(map.box);

  const unsub = onLoc(() => {
    if (!pane.isConnected || !showUser) return;
    map.setLocActive(USER_LOC.lat != null);
    updatePill();
    renderCard();
    if (USER_LOC.lat != null) map.repaint([[USER_LOC.lat - 1.4, USER_LOC.lon - 1.4], [USER_LOC.lat + 1.4, USER_LOC.lon + 1.4]]);
    else map.repaint();
  });

  const span = () => { if (oldest() > now() - Math.min(WINDOW, hours * 3600) && S.events.size < 1500) more(); };
  span();
  return {
    update: () => { updatePill(); renderCard(); map.repaint(); span(); },
    destroy: () => unsub(),
  };
}
