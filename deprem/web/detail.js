/* Bir depremin çözüm bülteni: konum haritası, büyüklük, fay düzlemi, şiddet, istasyonlar, dalga kayıtları. Listede satıra dokununca yüklenir */
import { GRADE, S, h, kind, num, now, place, size, when } from "./app.js";
import { P, SW, ball, depthCurve, fits, section } from "./charts.js";
import { OsmMap, svg } from "./map.js";

const RAD = Math.PI / 180, ROMAN = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];
const FELT = ["", "hissedilmez", "çok hafif", "hafif", "orta", "kuvvetli", "çok kuvvetli", "hasar yapabilir", "yıkıcı", "çok yıkıcı", "ağır yıkıcı"];
const step = x => Math.max(1, Math.min(10, Math.round(x))), km = (a, b) => Math.hypot(a.lat - b.lat, (a.lon - b.lon) * Math.cos(a.lat * RAD)) * 111.2;
const span = s => s < 120 ? `${Math.round(s)} sn` : `${num(s / 60, s < 600 ? 1 : 0)} dk`;
const settled = v => v.status === "kesin" || now() - v.t0 > 1800;                // motor yeniden açıldıysa son durum yazılmamış olabilir

const facts = rows => h("dl", { class: "facts" }, rows.filter(Boolean).map(([k, ...v]) => h("div", {}, h("dt", {}, k), h("dd", {}, v))));
const table = (head, rows) => h("div", { class: "scroll" }, h("table", {}, h("thead", {}, h("tr", {}, head.map(x => h("th", { scope: "col" }, x)))), h("tbody", {}, rows.map(r => h("tr", {}, r.map(x => h("td", {}, x)))))));
const part = (title, ...kids) => h("section", {}, h("h3", {}, title), kids);
const note = text => h("p", {}, text);
const key = (color, text) => h("span", {}, h("i", { style: `--c: ${color}` }), text);

/* ---------- harita çizimi: istasyonlar, beklenen şiddet halkaları, konumun hata elipsi, merkez ---------- */
const overlay = v => (xy, px) => {
  const [cx, cy] = xy(v.lat, v.lon), rings = Object.entries(v.intensity.radii).map(([level, r]) => [level, px(r, v.lat)]), star = [...Array(10)].map((_, i) => { const r = i % 2 ? 5 : 13, a = i * 36 * RAD; return `${cx + r * Math.sin(a)},${cy - r * Math.cos(a)}`; });
  return [
    v.stations.filter(s => s.p || s.s).map(s => { const [x, y] = xy(s.lat, s.lon); return [svg("line", { x1: cx, y1: cy, x2: x, y2: y, stroke: "#17170f", "stroke-opacity": .16 }),
      svg("path", { d: `M${x} ${y - 6}l6 10h-12z`, fill: "#17170f", stroke: "#fffff2" }, svg("title", {}, `${s.key}, ${num(s.d, 0)} km`))]; }).flat(),
    rings.map(([, r]) => svg("circle", { cx, cy, r, fill: "none", stroke: "#b3201a", "stroke-width": 1.5, "stroke-dasharray": "5 5" })),
    rings.filter(([, r]) => r > 26).map(([level, r]) => svg("text", { x: cx, y: cy - r + 4, "text-anchor": "middle", fill: "#b3201a", stroke: "#fffff2", "stroke-width": 4, "paint-order": "stroke" }, ROMAN[level])),
    svg("ellipse", { cx, cy, rx: px(v.smin, v.lat), ry: px(v.smaj, v.lat), transform: `rotate(${v.saz} ${cx} ${cy})`, fill: "#b3201a", "fill-opacity": .14, stroke: "#b3201a" }),
    svg("polygon", { points: star.join(" "), fill: "#b3201a", stroke: "#fffff2", "stroke-width": 1.5 }),
  ].flat();
};
/* Merkezin çevresinde r km'lik görünüm */
const around = (v, r) => [-1, 1].map(k => [v.lat + k * r / 111.2, v.lon + k * r / 111.2 / Math.cos(v.lat * RAD)]);

/* ---------- bölümler ---------- */
function summary(v) {
  const near = v.place, mw = v.magtype === "Mw" && v.ml;
  return facts([
    ["Büyüklük", h("b", {}, `${kind(v.magtype)} ${num(v.mag)}`), ` ± ${num(v.magerr)} (${v.nmag} istasyon)`, mw && `, ML ${num(v.ml.value)}`],
    ["Derinlik", h("b", {}, `${num(v.depth)} km`), v.fixed ? " (veri yetersiz, sabit alındı)" : ` ± ${num(v.zerr)}`],
    ["Konum", `${num(v.lat, 4)} K, ${num(v.lon, 4)} D ± ${num(v.smaj)} km`],
    near.near && ["En yakın yerleşim", `${near.near}, ${num(near.km)} km ${near.dir}${near.dir.endsWith("i") ? "nde" : "nda"}`],
    ["Şiddet (tahmin)", h("b", {}, v.intensity.roman), `, ${FELT[step(v.intensity.max)]}`],
    ["Nitelik", `${v.grade}, ${GRADE[v.grade]}`],
    ["Kullanılan veri", `${v.nsta} istasyon, ${v.npick} P ve S okuması`],
    ["Kapsama", `${v.gap}° açıklık, en yakın ${num(v.dmin, 0)} km, artık ${num(v.rms, 2)} sn`],
    ["İlk çözüm", `${span(v.first.delay)} sonra, ${num(v.first.mag)}, ${v.first.nsta} istasyon`],
    ["Durum", settled(v) ? "Son otomatik çözüm" : v.status === "ilk" ? "İlk çözüm, düzeliyor" : "Veri geldikçe düzeliyor"],
  ]);
}
/* Fay düzlemi çözümleri, güvenilen başta: küçük depremde kaba moment tensörü gürültüden etkilenir, motor onu büyüklükte de kullanmaz */
export const faults = v => { const rank = m => m.kind === "fm" ? 1 : v.magtype === "Mw" ? 0 : 2; return v.mech.filter(m => m.quality !== "D").sort((a, b) => rank(a) - rank(b)); };
function fault(v, w, fold) {
  const [best, other] = faults(v), side = rake => Math.abs(Math.abs(rake) - 90) < 22.5 ? "–" : Math.abs(rake) < 90 ? "sol" : "sağ";
  if (!best) return part("Fay düzlemi", note(settled(v) ? "Güvenilir bir fay düzlemi için yeterli açık kayıt yok; küçük ya da az istasyonlu depremlerde bu olağandır." : "Yeterli kayıt gelince burada görünür."));
  const solution = m => [h("div", { class: "fault" }, ball(m, 300), h("div", {},
    table(["Düzlem", "Doğrultu (strike)", "Eğim (dip)", "Kayma (rake)", "Yanal yön"], m.planes.map((p, i) => [`${i + 1}`, `${p[0]}°`, `${p[1]}°`, `${p[2]}°`, side(p[2])])),
    table(["Eksen", "Azimut", "Dalım"], [["P", "Basınç (P)"], ["T", "Gerilme (T)"], ["B", "Nötr (B)"]].map(([k, name]) => [name, ...m.axes[k].map(x => `${x}°`)])))),
    note(`${m.kind === "mt" ? "Moment tensörü: dalga biçimi ters çözümü" : `${m.n} istasyonun ilk hareket yönü ve S/P genlik oranı, uyumsuzluk %${num(m.misfit * 100, 0)}`}. ${m.quality === "C" ? "Kalite C, kaba sonuç: açılar 30° ya da daha çok yanılabilir, fay türü daha güvenilirdir." : `Kalite ${m.quality}, belirsizlik ± ${num(m.spread, 0)}°.`} Koyu alan sıkışma, açık alan genişleme; alt yarımküre.`),
    m.kind === "mt" && [facts([["Moment büyüklüğü", h("b", {}, `Mw ${num(m.mw, 2)}`), `, M₀ ${(10 ** (1.5 * m.mw + 9.1)).toExponential(2).replace("e+", " × 10^")} N·m`], ["Merkez derinliği", `${num(m.depth, 0)} km`], ["Çift kuvvet payı", `%${m.dc}`], ["Dalga uyumu", `%${m.vr}, ${m.fits.length} istasyon, ${m.gap}° açıklık`]]),
      fold("uyum", "Hesaplanan ve kaydedilen dalgalar", () => [h("p", { class: "keys" }, key("#45443a", "Kayıt"), key(SW, "Hesaplanan")), fits(m.fits, w), note("Derinliğe göre uyum:"), depthCurve(m, w)])]].flat();
  return part(`Fay düzlemi: ${best.style}`, solution(best), other && fold("oteki", `Öteki yöntemin sonucu: ${other.style} (kalite ${other.quality})`, () => solution(other)));
}
function shaking({ intensity: I }) {
  return part("Şiddet (tahmin)", facts([["Merkezde", h("b", {}, I.roman), `, ${FELT[step(I.max)]}`], I.radii[3] && ["Hissedilen alan", `yaklaşık ${I.radii[3]} km yarıçap (III ve üzeri)`]]),
    I.towns.length ? table(["Yerleşim", "km", "Şiddet", ""], I.towns.map(t => [t.name, num(t.d, 0), `${ROMAN[step(t.i)]} ${FELT[step(t.i)]}`, h("div", { class: "bar", style: `--w: ${t.i * 10}%` })])) : note("Hiçbir yerleşimde hissedilecek düzeyde sarsıntı beklenmiyor."),
    note("Büyüklük, derinlik ve uzaklıktan hesaplanan ortalama değerlerdir; yumuşak zeminde bir derece yüksek olabilir."));
}
function stations(v) {
  const at = (t, r) => t ? `${num(t - v.t0)} (${r > 0 ? "+" : ""}${num(r)})` : "–";
  return [table(["İstasyon", "km", "P (sn)", "S (sn)", "ML", "İvme (cm/s²)", "Şiddet"], v.stations.map(s => [s.key, num(s.d, 0), at(s.p, s.pres), at(s.s, s.sres), num(s.ml), s.pga == null ? "–" : num(s.pga, s.pga < 1 ? 3 : 1), s.mmi == null ? "–" : ROMAN[step(s.mmi)]])),
    note("P ve S: varış süresi, parantezde hesaplanandan farkı. İvme en büyük yatay ivmedir.")];
}
const past = v => [table(["Süre", "Büyüklük", "Derinlik", "Kayma", "Okuma"], v.history.map(x => [span(x.t - v.t0), `${kind(x.type)} ${num(x.mag)}`, `${num(x.z, 0)} km`, `${num(km(x, v))} km`, x.n])), note("Kayma: o anki konumun şimdiki konuma uzaklığı.")];

/* ---------- görünüm ---------- */
export function open(pane, id) {
  let v = null, map = null, waves = null, wavesAt = 0, comp = 0;
  const path = `api/events/${encodeURIComponent(id)}`, back = () => h("p", {}, h("a", { href: "#" }, "← Listeye dön"));
  async function load() {
    const x = await S.ask(path);
    if (!pane.isConnected) return;
    if (x) { const first = !v, far = v && km(v, x) > 30; v = x; draw(first || far); if (first) pane.querySelector("h2").focus({ preventScroll: true }); }
    else if (!v) pane.replaceChildren(back(), h("p", {}, "Bu deprem kayıtlarda bulunamadı. Çözüm geri çekilmiş olabilir."));
  }
  /* Dalga çizimleri büyüktür, ancak bölümü açılınca istenir */
  function plots() {
    if (wavesAt !== v.updated) { wavesAt = v.updated; S.ask(`${path}/waves`).then(x => { waves = x ?? []; if (pane.isConnected) draw(); }); }
    if (!waves?.length) return note(waves ? "Bu deprem için saklanmış kayıt yok." : "Kayıtlar yükleniyor…");
    return [h("p", {}, ["Düşey", "Kuzey–güney", "Doğu–batı"].map((name, i) => h("button", { "aria-pressed": String(comp === i), onclick: () => { comp = i; draw(); } }, name))),
      h("p", { class: "keys" }, key(P, "P okuması"), key(SW, "S okuması")), section(waves, v, comp, pane.clientWidth), note("Her kayıt kendi en büyük genliğine göre çizilir. Yatay eksen, depremin oluşundan sonra geçen saniyedir.")];
  }
  function draw(look = false) {
    const [date, time] = when(v.t0), opened = new Set([...pane.querySelectorAll("details[open]")].map(d => d.id)), w = pane.clientWidth;
    /* Katlı bölümün içi ancak açıkken hazırlanır */
    const fold = (id, title, make) => { const box = h("details", { id, open: opened.has(id) ? "" : null }, h("summary", {}, title), opened.has(id) ? make() : ""); box.addEventListener("toggle", () => { if (box.open && box.children.length < 2) box.append(...[make()].flat()); }); return box; };
    const name = `${num(v.mag)} ${kind(v.magtype)} · ${place({ place: v.place.name, near: v.place.near })}`, held = pane.contains(document.activeElement) && document.activeElement;
    if (!map) map = new OsmMap(around(v, Math.max(60, 1.5 * (v.intensity.radii[3] ?? 0))), overlay(v), { "aria-label": `Konum haritası: ${name}` });
    else { map.paint = overlay(v); map.repaint(look ? around(v, 60) : null); }
    pane.replaceChildren(back(), h("h2", { tabindex: -1 }, name), h("p", {}, `${date} ${time} Türkiye saati (UTC ${new Date(v.t0 * 1000).toISOString().slice(11, 19)})`),
      h("div", { class: "two" }, map.box, summary(v)), fault(v, w, fold), shaking(v),
      fold("istasyon", `İstasyonlar (${v.nsta})`, () => stations(v)), fold("dalga", "Dalga kayıtları", plots), fold("gecmis", "Çözümün geçmişi", () => past(v)));
    if (held && !held.isConnected) (held.closest("details") ? pane.querySelector(`#${held.closest("details").id} ${held.tagName === "BUTTON" ? "[aria-pressed=true]" : "summary"}`) : pane.querySelector("h2")).focus({ preventScroll: true });
  }
  let late; const turn = () => { clearTimeout(late); late = setTimeout(() => pane.isConnected ? v && draw() : removeEventListener("resize", turn), 200); };
  addEventListener("resize", turn);
  load();
  return { update: other => { if (!other || other === id) load(); } };
}
