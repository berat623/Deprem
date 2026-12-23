/* Canlı deprem haritası. Sunucudan gelen metinler yalnızca metin düğümü olarak eklenir (innerHTML kullanılmaz). */
import { ball, depthCurve, fits, section, trace } from "./charts.js";

const $ = (q, root = document) => root.querySelector(q);
/* Sayfayı motorun kendisi sunmuyorsa (GitHub Pages; .github/site.sh yazar) HOSTS 7/24 çalışan motorun adresleridir: bazı sağlayıcılar birini engeller, ulaşılan başta durur.
   Motor kurulu değilse ev motorunun deponun "veri" dalına yazdıkları okunur */
const { depo: DEPO, motor: MOTOR = "" } = document.documentElement.dataset, HOSTS = MOTOR.split(" "), REPO = DEPO && !MOTOR ? `https://raw.githubusercontent.com/${DEPO}/veri/` : null;
const json = async (path, how) => { const r = await fetch(path, how).catch(() => null); return r?.ok ? r.json() : null; };
/* Ana motor kapalıyken aynı motor bu cihazda, Web Worker içinde çalışabilir: kendi bulduğu depremlerin ayrıntısı ondan sorulur */
let brain = null, serial = 0;
const mine = new Set(), waiting = new Map();
const ask = path => new Promise(yes => { waiting.set(++serial, yes); brain.postMessage({ id: serial, path }); });
const load = (kind, id, updated) => {
  const path = `api/events/${encodeURIComponent(id)}${kind === "dalga" ? "/waves" : ""}`;
  return mine.has(id) ? brain ? ask(path) : null : json(REPO ? `${REPO}${kind}/${encodeURIComponent(id)}-${Math.round(updated * 10)}.json` : HOSTS[0] + path);
};
const MAP = L.map("map", { preferCanvas: true, zoomControl: false, minZoom: 4, maxZoom: 16, worldCopyJump: false });
const COLORS = { m0: "#8fa3c0", m3: "#fbb315", m4: "#f18a59", m5: "#dc3c3d" };
const ROMAN = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];
const FELT = ["", "hissedilmez", "çok hafif", "hafif", "orta", "kuvvetli", "çok kuvvetli", "hasar yapabilir", "yıkıcı", "çok yıkıcı", "ağır yıkıcı"];
const STATUS = { ilk: "İlk çözüm", otomatik: "Güncelleniyor", kesin: "Son otomatik çözüm" };
const settled = e => e.status === "kesin" || now() - e.t0 > 1800;          // sunucu yeniden başladıysa son durum yazılmamış olabilir
const GRADE = { A: "çok iyi", B: "iyi", C: "orta", D: "zayıf" };
const TABS = [["ozet", "Özet"], ["fay", "Fay düzlemi"], ["dalga", "Dalgalar"], ["istasyon", "İstasyonlar"], ["siddet", "Şiddet"], ["gecmis", "Geçmiş"]];

const pref = JSON.parse(localStorage.getItem("deprem") || "{}");
const S = { events: new Map(), stations: new Map(), status: {}, offset: 0, open: null, view: null, waves: null, tab: "ozet", comp: 0, hello: false,
            hours: 24, min: -9, dark: true, stationsOn: true, sound: false, notify: false, here: false, host: "", ...pref };
HOSTS.sort((a, b) => (b === S.host) - (a === S.host));
const save = () => localStorage.setItem("deprem", JSON.stringify(Object.fromEntries(["hours", "min", "dark", "stationsOn", "sound", "notify", "here", "host"].map(k => [k, S[k]]))));

/* ---------- yardımcılar ---------- */
function h(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (k.startsWith("aria-")) n.setAttribute(k, String(v));
    else if (v !== false && v != null) n.setAttribute(k, v === true ? "" : v);
  }
  n.append(...kids.flat(2).filter(k => k != null && k !== false));
  return n;
}
const nf = (x, d = 1) => x == null || Number.isNaN(x) ? "–" : x.toLocaleString("tr-TR", { minimumFractionDigits: d, maximumFractionDigits: d });
const fmt = o => { const f = new Intl.DateTimeFormat("tr-TR", { timeZone: "Europe/Istanbul", ...o }); return t => f.format(t * 1000); };
const clock = fmt({ hour: "2-digit", minute: "2-digit", second: "2-digit" }), day = fmt({ day: "numeric", month: "long" });
const utc = t => new Date(t * 1000).toISOString().slice(0, 19).replace("T", " ");
const now = () => Date.now() / 1000 + S.offset;
const ago = t => { const s = now() - t; return s < 60 ? `${Math.max(0, Math.round(s))} sn önce` : s < 3600 ? `${Math.floor(s / 60)} dk önce` : s < 86400 ? `${Math.floor(s / 3600)} sa önce` : `${Math.floor(s / 86400)} gün önce`; };
const span = s => s < 120 ? `${Math.round(s)} sn` : `${nf(s / 60, s < 600 ? 1 : 0)} dk`;
const cls = m => m >= 4.95 ? "m5" : m >= 3.95 ? "m4" : m >= 2.95 ? "m3" : "m0";
const agoNode = t => h("span", { "data-ago": t }, ago(t));
const km = (a, b) => MAP.distance([a.lat, a.lon], [b.lat, b.lon]) / 1000;
const type = t => t === "MLp" ? "ilk ML" : t;
const store = (k, v) => { S[k] = v; save(); };

/* ---------- harita ---------- */
const Tri = L.CircleMarker.extend({
  _updatePath() {
    const R = this._renderer, c = R._ctx, p = this._point, r = this._radius;
    if (!R._drawing || this._empty()) return;
    c.beginPath(); c.moveTo(p.x, p.y - r); c.lineTo(p.x + r, p.y + r * .85); c.lineTo(p.x - r, p.y + r * .85); c.closePath();
    R._fillStroke(c, this);
  },
});
const focus = L.layerGroup().addTo(MAP), stationLayer = L.layerGroup(), marks = new Map(), fronts = new Map();
L.control.zoom({ position: "bottomright", zoomInTitle: "Yaklaş", zoomOutTitle: "Uzaklaş" }).addTo(MAP);
L.control.scale({ imperial: false, position: "bottomright" }).addTo(MAP);
MAP.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
MAP.fitBounds([[34.5, 25], [42.5, 45.5]]);

const stationStyle = key => { const a = S.status.ages?.[key]; return { fillColor: a < 60 ? "#35c0a8" : a < 480 ? "#6f8fbf" : "#55617a", fillOpacity: a < 480 ? .9 : .45, color: "#0b1120", weight: 1, radius: a < 60 ? 5 : 4 }; };
function drawStations() {
  for (const [key, s] of S.stations) if (!s.flash) s.mark.setStyle(stationStyle(key)).setRadius(stationStyle(key).radius);
}
function flash([key, phase]) {
  const s = S.stations.get(key);
  if (!s) return;
  clearTimeout(s.flash);
  s.mark.setStyle({ fillColor: phase ? "#e76624" : "#338ced", fillOpacity: 1, color: "#fff" }).setRadius(8);
  s.flash = setTimeout(() => { s.flash = 0; s.mark.setStyle(stationStyle(key)).setRadius(stationStyle(key).radius); }, 4000);
}
function stationPopup(key) {
  const box = h("div", { class: "trace" }, h("strong", {}, key), h("p", { class: "note" }, "Yükleniyor…"));
  if (REPO && !brain) {
    const a = S.status.ages?.[key];
    box.replaceChildren(h("strong", {}, key), h("p", { class: "note" }, a == null ? "Bu istasyondan veri gelmiyor." : `Veri yaklaşık ${span(a)} geriden geliyor.`));
    return L.popup({ autoPanPadding: [30, 60] }).setLatLng(S.stations.get(key).pos).setContent(box).openOn(MAP);
  }
  let on = true;
  const draw = async () => {
    const path = `api/trace/${encodeURIComponent(key)}`, d = await (brain ? ask(path) : json(MOTOR + path));
    if (!on) return;
    box.replaceChildren(h("strong", {}, key), h("span", { class: "note" }, d ? ` düşey bileşen, son 5 dakika · veri ${span(Math.max(0, now() - d.t - d.x.length / d.sps))} geriden` : " Bu istasyondan son dakikalarda veri gelmedi."), d ? trace(d, 320, clock) : "");
    setTimeout(draw, 3000);
  };
  const p = L.popup({ minWidth: 330, maxWidth: 330, autoPanPadding: [30, 60] }).setLatLng(S.stations.get(key).pos).setContent(box).openOn(MAP);
  p.on("remove", () => { on = false; });
  draw();
}

const visible = () => { const t = now() - S.hours * 3600; return [...S.events.values()].filter(e => e.t0 > t && e.mag >= S.min).sort((a, b) => b.t0 - a.t0); };
function drawEvents(list) {
  const keep = new Set(list.map(e => e.id));
  for (const [id, m] of marks) if (!keep.has(id)) { m.remove(); marks.delete(id); }
  for (const e of [...list].reverse()) {
    const age = now() - e.t0, style = { fillColor: COLORS[cls(e.mag)], fillOpacity: age < 3600 ? .9 : age < 86400 ? .6 : .35, color: S.open === e.id || age < 3600 ? "#fff" : "#0b1120", weight: S.open === e.id ? 3 : 1.5 };
    let m = marks.get(e.id);
    if (!m) {
      m = L.circleMarker([e.lat, e.lon], style).on("click", ev => { L.DomEvent.stop(ev); open(e.id, false); }).bindTooltip("", { direction: "top", offset: [0, -6] }).addTo(MAP);
      m.on("tooltipopen", () => { const x = S.events.get(e.id); if (x) m.setTooltipContent(h("div", {}, h("b", {}, `${type(x.magtype)} ${nf(x.mag)}`), ` ${x.place}`, h("br"), `${day(x.t0)} ${clock(x.t0)} · ${nf(x.depth, 0)} km derin`)); });
      marks.set(e.id, m);
    }
    m.setLatLng([e.lat, e.lon]).setStyle(style).setRadius(4 + Math.max(0, e.mag) ** 1.5).bringToFront();
  }
}
/* P ve S dalgalarının şu an yüzeyde ulaştığı uzaklık: seyahat süresi tablosundan (50 km adım) ters ara değer */
const reach = (tt, dt) => { const i = tt.findIndex(t => t > dt); return i < 0 ? null : i === 0 ? 0 : 50 * (i - 1 + (dt - tt[i - 1]) / (tt[i] - tt[i - 1])); };
function animate() {
  for (const e of S.events.values()) {
    const dt = now() - e.t0, r = e.front && dt < 300 ? e.front.map(tt => reach(tt, dt)) : [null, null];
    let c = fronts.get(e.id);
    if (r.every(x => x == null)) { if (c) { c.forEach(x => x.remove()); fronts.delete(e.id); } continue; }
    if (!c) fronts.set(e.id, c = ["#338ced", "#e76624"].map(color => L.circle([e.lat, e.lon], { radius: 0, color, weight: 2.5, fill: false, interactive: false }).addTo(MAP)));
    c.forEach((x, i) => x.setLatLng([e.lat, e.lon]).setRadius((r[i] ?? 0) * 1000).setStyle({ opacity: r[i] == null ? 0 : .9 }));
  }
}
function drawFocus(v) {
  focus.clearLayers();
  if (!v) return;
  const c = [v.lat, v.lon], kx = 111.2 * Math.cos(v.lat * Math.PI / 180), a = v.saz * Math.PI / 180;
  for (const s of v.stations) if (s.p || s.s) L.polyline([c, [s.lat, s.lon]], { color: "#93c5fd", weight: 1, opacity: .28, interactive: false }).addTo(focus);
  const px = 40075 * Math.cos(v.lat * Math.PI / 180) / 2 ** (MAP.getZoom() + 8);                 // km / piksel
  for (const [lv, r] of Object.entries(v.intensity.radii)) {
    L.circle(c, { radius: r * 1000, color: "#f18a59", weight: 1.5, opacity: .85, dashArray: "5 5", fillOpacity: .05, interactive: false }).addTo(focus);
    if (r / px < 28) continue;                                                                    // merkezde etiketler üst üste binmesin
    const b = (lv - 3) * Math.PI / 3;
    L.tooltip([v.lat + r / 111.2 * Math.cos(b), v.lon + r / kx * Math.sin(b)], { content: ROMAN[lv], permanent: true, direction: "center", className: "ring" }).addTo(focus);
  }
  L.polygon([...Array(48)].map((_, i) => {
    const q = i / 24 * Math.PI, u = v.smaj * Math.cos(q), w = v.smin * Math.sin(q);
    return [v.lat + (u * Math.cos(a) - w * Math.sin(a)) / 111.2, v.lon + (u * Math.sin(a) + w * Math.cos(a)) / kx];
  }), { color: "#fff", weight: 1.5, fillOpacity: .08, interactive: false }).addTo(focus);
  marks.get(v.id)?.bringToFront();
}
MAP.on("zoomend", () => drawFocus(S.view));

/* ---------- liste ---------- */
function magBox(e, big) {
  return h("span", { class: `mag ${cls(e.mag)}${e.status === "ilk" ? " early" : ""}` }, nf(e.mag), big ? h("small", {}, type(e.magtype)) : "");
}
function render() {
  const list = visible(), had = document.activeElement?.dataset?.id;
  $("#list").replaceChildren(...list.map(e => h("li", {}, h("button", { class: "row", "data-id": e.id, "aria-current": S.open === e.id, onclick: () => open(e.id) },
    magBox(e), h("b", {}, e.place), h("time", { datetime: new Date(e.t0 * 1000).toISOString() }, clock(e.t0)),
    h("small", {}, `${nf(e.depth, 0)} km derin · ${e.nsta} istasyon`), h("small", {}, agoNode(e.t0))))),
    ...(list.length ? [] : [h("li", { class: "empty" }, S.hello ? "Bu aralıkta çözülmüş deprem yok. İstasyonlar dinleniyor; yeni deprem kendiliğinden görünür." : "Depremler yükleniyor…")]));
  if (had) $(`.row[data-id="${CSS.escape(had)}"]`)?.focus({ preventScroll: true });
  const top = list.reduce((a, e) => Math.max(a, e.mag), -9), st = S.status, late = (st.delayed ?? 0) - (st.online ?? 0);           // sunucu gecikmelilere canlıları da sayar
  $("#kpi").replaceChildren(...[["Deprem", list.length], ["En büyük", top > -9 ? nf(top) : "–"], ["İstasyon", h("span", { title: `${st.online ?? 0} canlı, ${late} gecikmeli` }, `${st.online ?? "–"} `, h("small", {}, late ? `+${late}` : ""))]]
    .map(([k, v]) => h("div", {}, h("dt", {}, k), h("dd", {}, v))));
  const shown = S.events.get(S.open);
  drawEvents(shown && !list.includes(shown) ? [...list, shown] : list);
}

/* ---------- ayrıntı ---------- */
async function open(id, fly = true) {
  const other = S.open !== id;
  S.open = id;
  if (other) { S.view = S.waves = S.wavesAt = S.framed = null; history.replaceState(null, "", `#${id}`); }
  render();
  const v = await load("deprem", id, S.events.get(id)?.updated);
  if (S.open !== id) return;
  if (!v) { if (other) close(); return; }
  S.view = v;
  document.body.classList.add("open");
  detail(other);
  drawFocus(S.view);
  if (S.framed ? km(S.framed, S.view) > 40 : fly) {                          // ilk saniyelerde konum çok kayarsa harita yeniden ortalanır
    S.framed = S.view;
    const over = $("#detail").getBoundingClientRect(), m = $("#map").getBoundingClientRect();
    MAP.invalidateSize();                                                    // panel, geniş ekranda haritanın sağını, telefonda altını örter
    MAP.fitBounds(L.latLng(S.view.lat, S.view.lon).toBounds(2000 * Math.max(60, 1.6 * (S.view.intensity.radii[3] ?? 0))),
      { paddingBottomRight: [over.left > m.left ? m.right - over.left : 0, over.top > m.top ? Math.max(0, m.bottom - over.top) : 0], maxZoom: 10, animate: fly !== "jump" });
  }
}
function close() {
  const id = S.open;
  S.open = S.view = S.waves = null;
  $("#detail").hidden = true;
  document.body.classList.remove("open");
  focus.clearLayers();
  history.replaceState(null, "", location.pathname);
  render();
  $(`.row[data-id="${CSS.escape(id ?? "")}"]`)?.focus({ preventScroll: true });
}
function detail(fresh) {
  const v = S.view, box = $("#detail"), y = fresh ? 0 : $(".pane", box)?.scrollTop ?? 0;
  const tab = ([k, name]) => h("button", { role: "tab", id: `tab-${k}`, "aria-selected": S.tab === k, "aria-controls": "pane", tabindex: S.tab === k ? 0 : -1, onclick: () => { S.tab = k; detail(true); $(`#tab-${k}`).focus(); } }, name);
  const pane = h("div", { class: "pane", id: "pane", role: "tabpanel", "aria-labelledby": `tab-${S.tab}` });
  box.hidden = false;
  box.replaceChildren(
    h("div", { class: "head" }, magBox(v, true), h("h2", {}, v.place.name), h("button", { class: "close", "aria-label": "Ayrıntıyı kapat", onclick: close }, "×"),
      h("p", {}, `${day(v.t0)} ${clock(v.t0)} · `, agoNode(v.t0))),
    h("div", { class: "tabs", role: "tablist", "aria-label": "Deprem ayrıntıları", onkeydown: e => {
      const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key], i = TABS.findIndex(t => t[0] === S.tab);
      if (d) $(`#tab-${TABS[(i + d + TABS.length) % TABS.length][0]}`).click();
    } }, TABS.map(tab)), pane);
  pane.append(...PANES[S.tab](v, pane.clientWidth - 34).flat().filter(Boolean));
  pane.scrollTop = y;
}
const fact = (k, v, sub) => h("div", {}, h("dt", {}, k), h("dd", {}, v, sub ? h("small", {}, sub) : ""));
const table = (head, rows) => h("div", { class: "scroll" }, h("table", {}, h("thead", {}, h("tr", {}, head.map(x => h("th", { scope: "col" }, x)))), h("tbody", {}, rows.map(r => h("tr", {}, r.map(x => h("td", {}, x)))))));
const block = (title, ...kids) => h("section", {}, title ? h("h3", {}, title) : "", ...kids);
const moment = mw => { const [a, b] = (10 ** (1.5 * mw + 9.1)).toExponential(2).split("e+"); return h("span", {}, `M₀ = ${a.replace(".", ",")} × 10`, h("sup", {}, b), " N·m"); };
const side = rake => Math.abs(Math.abs(rake) - 90) < 22.5 ? "–" : Math.abs(rake) < 90 ? "sol" : "sağ";
const planes = m => table(["Düzlem", "Doğrultu", "Eğim", "Kayma açısı", "Yanal yön"], m.planes.map((p, i) => [`${i + 1}.`, `${p[0]}°`, `${p[1]}°`, `${p[2]}°`, side(p[2])]));
const good = v => v.mech.filter(m => m.quality !== "D");
const trust = m => m.quality === "C" ? "Kalite C: kaba sonuç. Açılar 30° ya da daha çok yanılabilir, fay türü daha güvenilirdir." : `Kalite ${m.quality}, belirsizlik ± ${nf(m.spread, 0)}°`;
const source = m => m.kind === "mt" ? "Moment tensörü (dalga biçimi ters çözümü)" : "İlk hareket yönleri ve S/P genlik oranları";

const PANES = {
  ozet(v) {
    const m = good(v)[0], f = v.first, i = Math.min(10, Math.max(1, Math.round(v.intensity.max)));
    return [
      h("div", { class: "chips" }, h("span", { class: "chip" }, STATUS[settled(v) ? "kesin" : v.status]), h("span", { class: "chip q" }, `Kalite ${v.grade}: ${GRADE[v.grade]}`), h("span", { class: "chip" }, `İlk çözüm ${span(f.delay)} sonra`)),
      h("dl", { class: "facts" },
        fact("Büyüklük", `${type(v.magtype)} ${nf(v.mag)} ± ${nf(v.magerr)}`, v.magtype === "Mw" && v.ml ? `ML ${nf(v.ml.value)} (${v.ml.n} istasyon)` : `${v.nmag} istasyon`),
        fact("Derinlik", `${nf(v.depth)} km`, v.fixed ? "veri yetersiz, sabit alındı" : `± ${nf(v.zerr)} km`),
        fact("Konum", `${nf(v.lat, 3)}° K, ${nf(v.lon, 3)}° D`, `± ${nf(v.smaj)} km`),
        fact("En yakın yerleşim", v.place.near ?? v.place.name, v.place.near ? `${nf(v.place.km)} km ${v.place.dir}${v.place.dir.endsWith("i") ? "nde" : "nda"}` : ""),
        fact("Oluş zamanı", clock(v.t0), `UTC ${utc(v.t0)}`),
        fact("En yüksek şiddet (tahmin)", v.intensity.roman, FELT[i]),
        fact("Kullanılan veri", `${v.nsta} istasyon`, `${v.npick} P ve S okuması`),
        fact("Kapsama", `${v.gap}° açıklık`, `en yakın ${nf(v.dmin, 0)} km, artık ${nf(v.rms, 2)} sn`)),
      m ? block("Fay düzlemi", h("div", { class: "balls" }, ball(m, 300), h("div", {}, h("p", {}, h("strong", {}, m.style)), h("p", { class: "note" }, source(m)), h("p", { class: "note" }, trust(m)))), planes(m))
        : block("Fay düzlemi", h("p", { class: "note" }, settled(v) ? "Güvenilir bir fay düzlemi için yeterli açık kayıt yok." : "Yeterli kayıt gelince burada görünür.")),
      h("p", { class: "note" }, "Otomatik çözümdür, uzman denetiminden geçmemiştir. Resmî bilgi için AFAD'ı izleyin."),
    ];
  },
  fay(v, w) {
    const list = good(v);
    if (!list.length) return [h("p", { class: "note" }, "Bu deprem için güvenilir bir fay düzlemi çözümü yok. Küçük veya az istasyonla kaydedilmiş depremlerde bu beklenen bir durumdur.")];
    return list.flatMap(m => [
      block(source(m), h("div", { class: "balls" }, ball(m, 300), h("div", {}, h("p", {}, h("strong", {}, m.style)), h("p", { class: "note" }, "Renkli alan sıkışma, beyaz alan genişleme. P basınç, T gerilme ekseni; alt yarımküre."),
        h("p", { class: "note" }, trust(m)))), planes(m)),
      table(["Eksen", "Azimut", "Dalım"], [["P", "Basınç (P)"], ["T", "Gerilme (T)"], ["B", "Nötr (B)"]].map(([k, n]) => [n, `${m.axes[k][0]}°`, `${m.axes[k][1]}°`])),
      ...(m.kind === "mt" ? [
        h("dl", { class: "facts" }, fact("Moment büyüklüğü", `Mw ${nf(m.mw, 2)}`, moment(m.mw)), fact("Merkez derinliği", `${nf(m.depth, 0)} km`),
          fact("Çift kuvvet payı", `%${m.dc}`), fact("Dalga uyumu", `%${m.vr}`, `${m.fits.length} istasyon, ${m.gap}° açıklık`)),
        block("Derinliğe göre uyum", depthCurve(m, w), h("details", {}, h("summary", { class: "note" }, "Tablo olarak göster"), table(["Derinlik (km)", "Uyum (%)"], m.curve.map(([z, r]) => [z, r])))),
        block("Kayıt ve hesaplanan dalga", h("p", { class: "keys" }, h("span", {}, h("i", { style: "background:#cbd5e1" }), "Kayıt"), h("span", {}, h("i", { style: "background:#e76624" }), "Hesaplanan")), fits(m.fits, w)),
      ] : [h("p", { class: "note" }, `${m.n} istasyonun ilk hareket yönü kullanıldı, uyumsuzluk %${nf(m.misfit * 100, 0)}.`)]),
    ]);
  },
  dalga(v, w) {
    if (S.wavesAt !== v.updated) {
      const id = v.id;
      S.wavesAt = v.updated;
      load("dalga", id, v.updated).then(x => { if (S.open === id) { S.waves = x ?? []; if (S.tab === "dalga") detail(false); } });
    }
    if (!S.waves) return [h("p", { class: "note" }, "Kayıtlar yükleniyor…")];
    if (!S.waves.length) return [h("p", { class: "note" }, "Bu deprem için saklanmış kayıt yok.")];
    return [
      h("div", { class: "seg", role: "group", "aria-label": "Bileşen" }, ["Düşey", "Kuzey–güney", "Doğu–batı"].map((n, i) => h("button", { "aria-pressed": S.comp === i, onclick: () => { S.comp = i; detail(false); } }, n))),
      h("p", { class: "keys" }, h("span", {}, h("i", { style: "background:#338ced" }), "P okuması"), h("span", {}, h("i", { style: "background:#e76624" }), "S okuması")),
      section(S.waves, v, S.comp, w),
      h("p", { class: "note" }, "Her kayıt kendi en büyük genliğine göre çizilir. Yatay eksen, depremin oluşundan sonra geçen saniyedir."),
    ];
  },
  istasyon(v) {
    const at = (t, r) => { const x = Math.round(r * 10) / 10 || 0; return t ? `${nf(t - v.t0)} (${x > 0 ? "+" : ""}${nf(x)})` : "–"; };
    return [h("p", { class: "note" }, "P ve S sütunları varış süresini (sn) ve hesaplanan süreden farkını gösterir. İvme en büyük yatay ivmedir."),
      table(["İstasyon", "km", "P", "S", "ML", "İvme (cm/s²)", "Şiddet"], v.stations.map(s => [s.key, nf(s.d, 0), at(s.p, s.pres), at(s.s, s.sres), nf(s.ml), s.pga == null ? "–" : nf(s.pga, s.pga < 1 ? 3 : 1), s.mmi == null ? "–" : ROMAN[Math.max(1, Math.min(10, Math.round(s.mmi)))]]))];
  },
  siddet(v) {
    const I = v.intensity, r = x => Math.max(1, Math.min(10, Math.round(x)));
    return [
      h("dl", { class: "facts" }, fact("En yüksek (merkezde)", I.roman, FELT[r(I.max)]), fact("Hissedilme yarıçapı", I.radii[3] ? `${I.radii[3]} km` : "–", "III ve üzeri")),
      I.towns.length ? block("Yerleşimlerde beklenen şiddet", table(["Yerleşim", "km", "Şiddet", ""], I.towns.map(t => [t.name, nf(t.d, 0), `${ROMAN[r(t.i)]} ${FELT[r(t.i)]}`, h("div", { class: "bar" }, h("i", { style: `width:${t.i * 10}%` }))])))
        : h("p", { class: "note" }, "Hiçbir yerleşimde hissedilecek düzeyde sarsıntı beklenmiyor."),
      h("p", { class: "note" }, "Büyüklük, derinlik ve uzaklıktan hesaplanan ortalama değerlerdir; yumuşak zeminde bir derece daha yüksek olabilir."),
    ];
  },
  gecmis(v) {
    return [h("p", { class: "note" }, `İlk çözüm depremden ${span(v.first.delay)} sonra ${v.first.nsta} istasyonla yapıldı. Kayma, o anki konumun şimdiki konuma uzaklığıdır.`),
      table(["Süre", "Büyüklük", "Derinlik", "Kayma", "Okuma"], v.history.map(x => [span(x.t - v.t0), `${type(x.type)} ${nf(x.mag)}`, `${nf(x.z, 0)} km`, `${nf(km(x, v))} km`, x.n]))];
  },
};

/* ---------- uyarı ---------- */
let audio;
function beep(mag) {
  audio ??= new AudioContext();
  audio.resume();
  for (let i = 0; i < (mag >= 4 ? 6 : 2); i++) {
    const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + i * .28;
    o.frequency.value = i % 2 ? 660 : 880;
    g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(.3, t + .02); g.gain.exponentialRampToValueAtTime(.0001, t + .25);
    o.connect(g).connect(audio.destination); o.start(t); o.stop(t + .26);
  }
}
function banner(e) {
  const box = $("#alert");
  box.dataset.id = e.id;
  box.hidden = false;
  box.replaceChildren(magBox(e), h("div", {}, h("strong", {}, `${e.place}`), h("small", {}, `${type(e.magtype)} ${nf(e.mag)} · ${clock(e.t0)} · `, agoNode(e.t0))),
    h("button", { onclick: () => { box.hidden = true; open(e.id); } }, "Göster"), h("button", { "aria-label": "Uyarıyı kapat", onclick: () => { box.hidden = true; } }, "×"));
}
const told = new Set();                         // uyarısı verilmiş ya da sayfa açılırken listede olan depremler
const due = e => !told.has(e.id) && e.mag >= S.min && now() - e.t0 < 900;
const worker = "Notification" in window && navigator.serviceWorker?.register("static/sw.js").catch(() => { $("#t-notify").hidden = true; });
const notices = f => worker && S.notify && Notification.permission === "granted" && worker.then(r => r && f(r));
const notice = e => notices(r => r.showNotification(`${nf(e.mag)} ${e.place}`, { body: `${clock(e.t0)} · ${nf(e.depth, 0)} km derin · otomatik çözüm`, tag: e.id, icon: "static/icon.svg" }));
function announce(e) {
  told.add(e.id);
  banner(e);
  if (S.sound) beep(e.mag);
  notice(e);
  if (e.mag >= 4 && !S.open) open(e.id);
}

/* ---------- canlı bağlantı ---------- */
let socket, beatAt = 0, tries = 0, main;          // main: ana motorun son durumu
function live(state, text) { $("#live").className = `live ${state}`; $("#live span").textContent = text; }
function onStatus(m, here = false) {
  if (REPO && !here) {
    main = m;
    const on = now() - m.now < 720 && m.live_age < 300;                      // motor en geç 5 dakikada bir bildirir, önbellek 5 dakika ekler
    if (on) halt(); else if (S.here && !brain) start();
    offer(!on);
    if (brain) return;                                                       // bu cihazdaki motorun durumu gösteriliyor
    S.status = on ? m : { now: m.now };
    live(on ? "on" : "bad", on ? `Motor çalışıyor · ${ago(m.now)}` : `Motor şu an kapalı · son bildirim ${ago(m.now)}`);
    return drawStations();
  }
  S.status = m;
  beatAt = Date.now();
  S.offset = m.now - Date.now() / 1000;
  live(m.live_age != null && m.live_age < 30 ? "on" : "", (m.live_age == null ? "Veri bekleniyor" : m.live_age < 30 ? `Canlı · ${Math.round(m.live_age)} sn geriden` : `Veri gecikiyor · ${span(m.live_age)}`) + (here ? " · bu cihazda" : ""));
  drawStations();
}

/* ---------- bu cihazda çalışan motor ---------- */
function offer(show, trouble) {
  const box = $("#here");
  box.hidden = !show;
  box.replaceChildren(h("p", {}, brain ? "Motor bu cihazda çalışıyor. Sayfa açık kaldıkça depremleri burada çözer." : [h("strong", {}, trouble ? "Motor bu cihazda başlatılamadı. " : "Ana motor şu an kapalı. "),
    trouble || "İsterseniz motoru bu cihazda çalıştırın: canlı sismograf kayıtlarını doğrudan alır, depremi burada çözer. Saatte yaklaşık 160 MB veri kullanır."]),
    h("button", { class: brain ? "" : "primary", onclick: () => { store("here", !brain); if (!brain) return start(); halt(); if (REPO) onStatus(main); else { offer(true); live("bad", "Motora ulaşılamıyor, yeniden deneniyor"); } } }, brain ? "Durdur" : trouble ? "Yeniden dene" : "Bu cihazda başlat"));
}
function halt() {
  brain?.terminate(); brain = null;
  waiting.forEach(yes => yes(null)); waiting.clear();
}
function start() {
  const fail = why => { halt(); store("here", false); offer(true, why); live("bad", "Motor kapalı"); };
  brain = new Worker("static/motor/isci.js", { type: "module" });
  brain.onerror = () => fail("Tarayıcınız bunu desteklemiyor olabilir; güncel Chrome, Edge, Firefox ya da Safari ile deneyin.");
  brain.onmessage = ({ data: d }) => {
    if (d.reply) { waiting.get(d.reply)?.(d.body); waiting.delete(d.reply); }
    else if (d.type === "fail") fail(d.error);
    else if (d.type !== "hello" || !S.hello) { if (d.type === "event") mine.add(d.event.id); ON[d.type](d, true); }
  };
  live("", "Motor başlatılıyor…"); offer(true);
}
const ON = {
  hello(m) {
    if (!REPO) S.offset = m.now - Date.now() / 1000;
    if (!S.hello) {
      L.tileLayer(m.tiles, { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> katkıcıları' }).addTo(MAP);
      if (S.stationsOn) stationLayer.addTo(MAP);
    }
    for (const [key, lat, lon] of m.stations) if (!S.stations.has(key)) {       // bu cihazdaki motordan ana motora geçince istasyonlar çoğalır
      const mark = new Tri([lat, lon], { ...stationStyle(key), bubblingMouseEvents: false }).bindTooltip(key, { direction: "top" }).on("click", () => stationPopup(key)).addTo(stationLayer);
      S.stations.set(key, { mark, pos: [lat, lon] });
    }
    S.events = new Map(m.events.map(e => [e.id, e]));
    if (REPO) onStatus({ ...m.status, now: m.now }); else live("on", "Bağlandı");
    const first = !S.hello;
    S.hello = true;
    render();
    if (!first) m.events.filter(due).forEach(announce);         // bağlantı kopukken olanlar
    m.events.forEach(e => told.add(e.id));
    if (first && location.hash.length > 1) open(decodeURIComponent(location.hash.slice(1)), "jump");
    else if (S.open) open(S.open);
  },
  event({ event: e }) {
    const old = S.events.get(e.id);
    S.events.set(e.id, e);
    render();
    if (due(e)) announce(e);
    else {
      if ($("#alert").dataset.id === e.id && !$("#alert").hidden) banner(e);
      if (old && now() - e.t0 < 900 && (old.place !== e.place || Math.abs(old.mag - e.mag) >= .3)) notice(e);         // ilk çözüm düzeldi
    }
    if (S.open === e.id) open(e.id, false);
  },
  cancel({ id }) {
    S.events.delete(id);
    if ($("#alert").dataset.id === id) $("#alert").hidden = true;
    notices(r => r.getNotifications({ tag: id })).then?.(n => n?.forEach(x => x.close()));
    if (S.open === id) close(); else render();
  },
  picks: ({ data }) => data.forEach(flash),
  status(m, here) { onStatus(m, here); if (!$("#list").contains(document.activeElement)) render(); },
};
function connect() {
  let reached = false;
  socket = new WebSocket(new URL("ws", HOSTS[0] || location.origin).href.replace("http", "ws"));
  const late = setTimeout(() => socket.close(), 8000);
  socket.onopen = () => { reached = true; clearTimeout(late); store("host", HOSTS[0]); tries = 0; beatAt = Date.now(); halt(); offer(false); };
  socket.onmessage = m => { const d = JSON.parse(m.data); ON[d.type]?.(d); };
  socket.onclose = () => {
    clearTimeout(late);
    if (!reached) HOSTS.push(HOSTS.shift());
    if (DEPO && tries >= 3) { if (S.here && !brain) start(); offer(true); }
    if (!brain) live("bad", tries ? "Motora ulaşılamıyor, yeniden deneniyor" : "Bağlantı koptu, yeniden deneniyor");
    setTimeout(connect, Math.min(15000, 1000 * 2 ** tries++) * (.7 + Math.random() * .6));
  };
}
/* Depodan gelen özet, sunucudan gelen iletilerle aynı yoldan işlenir */
let taken = 0, rung = 0, soon;
async function take(m) {
  if (!m || m.now <= taken) return;
  taken = m.now;
  if (!S.hello) {
    ON.hello({ ...m, stations: await json(`${REPO}istasyonlar.json`) ?? [] });
    return listen(m.bell);
  }
  const ids = new Set(m.events.map(e => e.id));
  [...S.events.keys()].filter(id => !ids.has(id) && !mine.has(id)).forEach(id => ON.cancel({ id }));
  m.events.filter(e => S.events.get(e.id)?.updated !== e.updated).forEach(event => ON.event({ event }));
  ON.status({ ...m.status, now: m.now });
}
async function poll() {                                                        // zil kaçarsa diye; GitHub bu dosyayı 5 dakika önbellekte tutar
  const m = await json(`${REPO}ozet.json`, { cache: "no-store" });
  if (m) await take(m); else if (!S.hello && !brain) { live("bad", "Veri alınamadı, yeniden deneniyor"); offer(true); }
  if (S.hello) onStatus(main);
  setTimeout(poll, S.hello ? 60000 : 5000);
}
function listen(bell) {                                                        // zil, yeni sürümün numarasını söyler; dosyası depoda hazırdır
  const s = new EventSource(`${bell}/sse?since=10m`);
  s.onmessage = e => {
    const v = +JSON.parse(e.data).message;
    if (!(v > Math.max(rung, taken) && v < Date.now() / 1000 + 30)) return;
    rung = v;
    clearTimeout(soon);
    soon = setTimeout(async () => take(await json(`${REPO}ozet/${rung}.json`)), 200);
  };
  s.onerror = () => { if (s.readyState === 2) setTimeout(listen, 60000, bell); };
}
setInterval(() => { if (socket?.readyState === 1 && Date.now() - beatAt > 20000) socket.close(); }, 5000);
setInterval(() => document.querySelectorAll("[data-ago]").forEach(n => { n.textContent = ago(+n.dataset.ago); }), 1000);
setInterval(animate, matchMedia("(prefers-reduced-motion: reduce)").matches ? 1000 : 100);

/* ---------- denetimler ---------- */
function press(id, key, apply) {
  const b = $(id), show = () => { b.setAttribute("aria-pressed", S[key]); apply?.(); };
  b.addEventListener("click", async () => {
    if (key === "notify" && !S.notify && await Notification.requestPermission() !== "granted") return;
    store(key, !S[key]);
    if (key === "sound" && S.sound) beep(3);
    show();
  });
  show();
}
press("#t-sound", "sound");
press("#t-stations", "stationsOn", () => S.stationsOn ? stationLayer.addTo(MAP) : stationLayer.remove());
press("#t-dark", "dark", () => $("#map").classList.toggle("dark", S.dark));
if (worker) press("#t-notify", "notify"); else $("#t-notify").hidden = true;
for (const b of $("#span").children) {
  const show = () => [...$("#span").children].forEach(x => x.setAttribute("aria-pressed", +x.dataset.h === S.hours));
  b.addEventListener("click", () => { store("hours", +b.dataset.h); show(); render(); });
  show();
}
$("#minmag").value = String(S.min);
$("#minmag").addEventListener("change", e => { store("min", +e.target.value); render(); });
$("#about").addEventListener("click", () => $("#info").showModal());
addEventListener("keydown", e => { if (e.key === "Escape" && S.open && !$("#info").open) close(); });
addEventListener("hashchange", () => { if (location.hash.length > 1) open(decodeURIComponent(location.hash.slice(1))); });
addEventListener("pointerdown", () => { if (S.sound) (audio ??= new AudioContext()).resume(); }, { once: true });
new ResizeObserver(() => MAP.invalidateSize()).observe($("#map"));
let resize; addEventListener("resize", () => { clearTimeout(resize); resize = setTimeout(() => S.view && detail(false), 200); });
render();
if (REPO) poll(); else connect();
