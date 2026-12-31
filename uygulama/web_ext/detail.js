/* Deprem ayrıntısı: sitenin birebir çözümü + sağ üstte Konum butonu (konumunuz ve depreme uzaklığınız). */
import { GRADE, S, USER_LOC, bearingText, h, haversine, kind, locIconSvg, now, num, onLoc, place, report, requestUserLocation, when } from "./app.js";
import { P, SW, ball, depthCurve, fits, section } from "./charts.js";
import { OsmMap, svg } from "./map.js";
import { mechanism } from "./motor/store.js";

const RAD = Math.PI / 180, ROMAN = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"], DEC = new TextDecoder();
const FELT = ["", "hissedilmez", "çok hafif", "hafif", "orta", "kuvvetli", "çok kuvvetli", "hasar yapabilir", "yıkıcı", "çok yıkıcı", "ağır yıkıcı"];
const step = x => Math.max(1, Math.min(10, Math.round(x))), km = (a, b) => Math.hypot(a.lat - b.lat, (a.lon - b.lon) * Math.cos(a.lat * RAD)) * 111.2;
const span = s => s < 120 ? `${Math.round(s)} sn` : `${num(s / 60, s < 600 ? 1 : 0)} dk`;
const settled = v => v.status === "kesin" || now() - v.t0 > 1800;

export const unpackDetail = v => v?._s ? { ...v, stations: v.stations.map(([key, d, lat, lon, p, pres, s, sres, ml, pga, mmi]) => ({ key, d, lat, lon, p, pres, s, sres, ml, pga, mmi })) } : v;
export function unpackWaves(buf, comp) {
  const b = new Uint8Array(buf);
  if (b.length < 8 || b[0] !== 83 || b[1] !== 87 || b[2] !== 49 || b[3] !== 0) return null;
  const hl = new DataView(buf).getUint32(4, true), meta = JSON.parse(DEC.decode(b.subarray(8, 8 + hl)));
  let p = 8 + hl; const k = 999 / 127;
  return meta.map(([key, d, t, sps, pt, st, n, mask, len]) => {
    let arr = null;
    if (n) { arr = new Int16Array(n); let acc = 0; for (let i = 0; i < n; i++) { acc = (acc + b[p++]) << 24 >> 24; arr[i] = Math.round(acc * k); } }
    return { key, d, t, sps, p: pt, s: st, _m: mask, _n: len, x: [comp === 0 ? arr : null, comp === 1 ? arr : null, comp === 2 ? arr : null] };
  });
}

const facts = rows => h("dl", { class: "facts" }, rows.filter(Boolean).map(([k, ...v]) => h("div", {}, h("dt", {}, k), h("dd", {}, v))));
const table = (head, rows) => h("div", { class: "scroll" }, h("table", {}, h("thead", {}, h("tr", {}, head.map(x => h("th", { scope: "col" }, x)))), h("tbody", {}, rows.map(r => h("tr", {}, r.map(x => h("td", {}, x)))))));
const part = (title, ...kids) => h("section", {}, h("h3", {}, title), kids);
const note = text => h("p", {}, text);
const key = (color, text) => h("span", {}, h("i", { style: `--c: ${color}` }), text);

const overlay = (v, showUser) => (xy, px) => {
  const [cx, cy] = xy(v.lat, v.lon), rings = Object.entries(v.intensity.radii).map(([level, r]) => [level, px(r, v.lat)]), star = [...Array(10)].map((_, i) => { const r = i % 2 ? 5 : 13, a = i * 36 * RAD; return `${cx + r * Math.sin(a)},${cy - r * Math.cos(a)}`; });
  const items = [
    v.stations.filter(s => s.p || s.s).map(s => { const [x, y] = xy(s.lat, s.lon); return [svg("line", { x1: cx, y1: cy, x2: x, y2: y, stroke: "var(--ink)", "stroke-opacity": .16 }),
      svg("path", { d: `M${x} ${y - 6}l6 10h-12z`, fill: "var(--ink)", stroke: "var(--paper)" }, svg("title", {}, `${s.key}, ${num(s.d, 0)} km`))]; }).flat(),
    rings.map(([, r]) => svg("circle", { cx, cy, r, fill: "none", stroke: "var(--red)", "stroke-width": 1.5, "stroke-dasharray": "5 5" })),
    rings.filter(([, r]) => r > 26).map(([level, r]) => svg("text", { x: cx, y: cy - r + 4, "text-anchor": "middle", fill: "var(--red)", stroke: "var(--paper)", "stroke-width": 4, "paint-order": "stroke" }, ROMAN[level])),
    svg("ellipse", { cx, cy, rx: px(v.smin, v.lat), ry: px(v.smaj, v.lat), transform: `rotate(${v.saz} ${cx} ${cy})`, fill: "var(--red)", "fill-opacity": .14, stroke: "var(--red)" }),
    svg("polygon", { points: star.join(" "), fill: "var(--red)", stroke: "var(--paper)", "stroke-width": 1.5 }),
  ].flat();
  if (showUser && USER_LOC.lat != null && USER_LOC.lon != null) {
    const [ux, uy] = xy(USER_LOC.lat, USER_LOC.lon);
    items.push(
      svg("line", { x1: ux, y1: uy, x2: cx, y2: cy, stroke: "var(--blue)", "stroke-width": 2, "stroke-dasharray": "6 4" }),
      svg("circle", { cx: ux, cy: uy, r: 12, fill: "var(--blue)", "fill-opacity": .2 }),
      svg("circle", { cx: ux, cy: uy, r: 6.5, fill: "var(--blue)", stroke: "#fff", "stroke-width": 2 }),
      svg("text", { x: ux, y: uy - 12, "text-anchor": "middle", fill: "var(--blue)", stroke: "var(--paper)", "stroke-width": 3.5, "paint-order": "stroke" }, "Konumunuz"),
    );
  }
  return items;
};
const around = (v, r) => [-1, 1].map(k => [v.lat + k * r / 111.2, v.lon + k * r / 111.2 / Math.cos(v.lat * RAD)]);

function summary(v, userDist) {
  const near = v.place, mw = v.magtype === "Mw" && v.ml;
  return facts([
    ["Büyüklük", h("b", {}, `${kind(v.magtype)} ${num(v.mag)}`), `${v.nmag > 1 ? ` ± ${num(v.magerr)}` : ""} (${v.nmag} istasyon)`, mw && `, ML ${num(v.ml.value)}`],
    ["Derinlik", h("b", {}, `${num(v.depth)} km`), v.fixed ? " (veri yetersiz, sabit alındı)" : ` ± ${num(v.zerr)}`],
    v.dur != null && ["Süre", h("b", {}, `${num(v.dur)} sn`)],
    userDist && ["Konumunuza uzaklık", h("b", {}, `${num(userDist.km, userDist.km < 10 ? 1 : 0)} km`), ` (${userDist.dir})`],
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
function fault(v, w, fold, path, pane) {
  const m = mechanism(v), side = rake => /atımlı|yanal/.test(m.style) ? ` (${Math.abs(rake) < 90 ? "sol" : "sağ"} yanal)` : "", deg = x => `${x}°`, [m0, ten] = m?.mw ? (10 ** (1.5 * m.mw + 9.1)).toExponential(2).split("e+") : [];
  return m ? part(`Fay düzlemi: ${m.style}`, h("div", { class: "two fault" }, ball(m, 480), h("div", {},
    table(["Düzlem", "Doğrultu (strike)", "Eğim (dip)", "Kayma (rake)"], m.planes.map((p, i) => [`${i + 1}${side(p[2])}`, ...p.map(deg)])),
    table(["Eksen", "Azimut", "Dalım", ""], [["P", "Basınç (P)"], ["T", "Gerilme (T)"], ["B", "Nötr (B)"]].map(([k, name]) => [name, ...m.axes[k].map(deg), ""])),
    m.kind === "mt" && facts([["Moment büyüklüğü", h("b", {}, `Mw ${num(m.mw, 2)}`), `, M₀ ${m0} × 10`, h("sup", {}, ten), " N·m"], ["Merkez derinliği", `${num(m.depth, 0)} km`], ["Çift kuvvet payı", `%${m.dc}`], ["Dalga uyumu", `%${m.vr}, ${m.n ?? m.fits.length} istasyon, ${m.gap}° açıklık`]]))),
    m.kind === "mt" && fold("uyum", "Hesaplanan ve kaydedilen dalgalar", () => {
      if (m.fits) return [h("p", { class: "keys" }, key("var(--ink)", "Kayıt"), key(SW, "Hesaplanan")), fits(m.fits, w), note("Derinliğe göre uyum:"), depthCurve(m, w)];
      const box = h("div", {}, note("Dalga uyumu yükleniyor…"));
      S.ask(path).then(full => {
        const fm = full && mechanism(full);
        if (!box.isConnected) return;
        if (fm?.fits) { m.fits = fm.fits; box.replaceChildren(h("p", { class: "keys" }, key("var(--ink)", "Kayıt"), key(SW, "Hesaplanan")), fits(fm.fits, pane.clientWidth), note("Derinliğe göre uyum:"), depthCurve(m, pane.clientWidth)); }
        else box.replaceChildren(note("Dalga uyumu alınamadı."));
      });
      return box;
    })) : "";
}
function shaking({ intensity: I }) {
  return part("Şiddet (tahmin)", facts([["Merkezde", h("b", {}, I.roman), `, ${FELT[step(I.max)]}`], I.radii[3] && ["Hissedilen alan", `yaklaşık ${I.radii[3]} km yarıçap (III ve üzeri)`]]),
    I.towns.length ? table(["Yerleşim", "km", "Şiddet", ""], I.towns.map(t => [t.name, num(t.d, 0), `${ROMAN[step(t.i)]} ${FELT[step(t.i)]}`, h("div", { class: "bar", style: `--w: ${t.i * 10}%` })])) : note("Hiçbir yerleşimde hissedilecek düzeyde sarsıntı beklenmiyor."));
}
function stations(v) {
  const at = (t, r) => t ? `${num(t - v.t0)} (${r > 0 ? "+" : ""}${num(r)})` : "–";
  return table(["İstasyon", "km", "P (sn)", "S (sn)", "ML", "İvme (cm/s²)", "Şiddet"], v.stations.map(s => [s.key, num(s.d, 0), at(s.p, s.pres), at(s.s, s.sres), num(s.ml), s.pga == null ? "–" : num(s.pga, s.pga < 1 ? 3 : 1), s.mmi == null ? "–" : ROMAN[step(s.mmi)]]));
}
const past = v => table(["Süre", "Büyüklük", "Derinlik", "Kayma", "Okuma"], v.history.map(x => [span(x.t - v.t0), `${kind(x.type)} ${num(x.mag)}`, `${num(x.z, 0)} km`, `${num(km(x, v))} km`, x.n]));

export function open(pane, id) {
  let v = null, map = null, waves = null, wavesAt = 0, comp = 0, drawn = "", retryTimer = 0, waveErr = null, showUser = false;
  const have = new Set(), busy = new Set(), tries = new Map(), film = h("div"), shape = () => `${pane.clientWidth} ${devicePixelRatio}`, path = `api/events/${encodeURIComponent(id)}`;
  const triggerLoc = () => { showUser = true; requestUserLocation(); if (v) draw(false); };
  const topBar = () => h("div", { class: "bar-top" },
    h("a", { href: "#" }, "← Listeye dön"),
    h("button", { class: `loc-btn${showUser && USER_LOC.lat != null ? " on" : ""}`, type: "button", title: "Konumumu ve depreme uzaklığımı göster", "aria-label": "Konumumu ve depreme uzaklığımı göster", onclick: triggerLoc },
      locIconSvg(), USER_LOC.busy ? "Alınıyor…" : "Konumum"),
  );
  const brief = S.events.get(id), preview = msg => {
    if (brief) { const [date, time] = when(brief.t0); pane.replaceChildren(topBar(), h("h2", { tabindex: -1 }, `${num(brief.mag)} ${kind(brief.magtype)} · ${place(brief)}`), h("p", {}, `${date} ${time} Türkiye saati`), msg); }
    else pane.replaceChildren(topBar(), msg);
  };
  if (brief) preview(note("Ayrıntılar yükleniyor…"));

  const unsubLoc = onLoc(() => {
    if (!pane.isConnected || !v || !showUser) return;
    if (USER_LOC.lat != null && USER_LOC.lon != null && map) {
      map.paint = overlay(v, true);
      map.repaint([[v.lat, v.lon], [USER_LOC.lat, USER_LOC.lon]]);
    }
    draw(false);
  });

  async function load(attempt = 0) {
    clearTimeout(retryTimer);
    if (!/^[\w.-]{1,64}$/.test(id)) return pane.replaceChildren(topBar(), h("p", {}, "Bu deprem kayıtlarda bulunamadı."));
    const reqPath = `${path}?slim=1`, raw = await S.ask(reqPath), x = unpackDetail(raw);
    if (!pane.isConnected) return;
    if (x) { const first = !v, far = v && km(v, x) > 30; v = x; draw(first || far); }
    else if (!v) {
      const err = S.fail?.(reqPath), missing = !err || err.status === 404;
      if (missing) pane.replaceChildren(topBar(), h("p", {}, "Bu deprem kayıtlarda bulunamadı. Çözüm geri çekilmiş olabilir."));
      else if (attempt < 4) {
        const wait = Math.min(8, Math.max(1.5, err.wait || 1.5 * (attempt + 1)));
        preview(note("Ayrıntılar yükleniyor, yeniden deneniyor…"));
        retryTimer = setTimeout(() => { if (pane.isConnected && !v) load(attempt + 1); }, wait * 1000);
      } else preview(h("p", {}, "Ayrıntılar şu an alınamadı. Bağlantı yoğun olabilir. ", h("button", { onclick: () => { preview(note("Ayrıntılar yükleniyor…")); load(0); } }, "Yeniden dene")));
    }
  }
  function plots() {
    if (wavesAt !== v.updated) { wavesAt = v.updated; waves = null; waveErr = null; have.clear(); busy.clear(); tries.clear(); }
    if (!have.has(comp) && !busy.has(comp)) {
      const c = comp, wPath = `${path}/waves?c=${c}`;
      busy.add(c); waveErr = null;
      S.bin(wPath).then(res => {
        busy.delete(c);
        if (res instanceof ArrayBuffer) {
          const got = unpackWaves(res, c);
          if (got) {
            if (!waves || !waves.length) waves = got;
            else { const by = new Map(got.map(r => [r.key, r.x[c]])); for (const r of waves) r.x[c] = by.get(r.key) ?? null; }
          }
          have.add(c); tries.delete(c);
        } else if (Array.isArray(res)) {
          waves = res; have.add(0); have.add(1); have.add(2); tries.delete(c);
        } else {
          const err = S.fail?.(wPath), missing = !err || err.status === 404, n = (tries.get(c) ?? 0) + 1;
          if (missing) { waves ??= []; have.add(c); }
          else if (n <= 2) { tries.set(c, n); setTimeout(() => { if (pane.isConnected && !have.has(c)) plots(); }, Math.min(8, Math.max(2, err.wait || 3 * n)) * 1000); }
          else waveErr = c;
        }
        if (pane.isConnected) plots();
      });
    }
    const tabs = () => h("p", {}, ["Düşey", "Kuzey–güney", "Doğu–batı"].map((name, i) => h("button", { "aria-pressed": String(comp === i), onclick: () => { comp = i; waveErr = null; plots(); } }, name)));
    const retryWave = () => h("p", {}, "Dalga kayıtları şu an alınamadı. ", h("button", { onclick: () => { waveErr = null; tries.delete(comp); plots(); } }, "Yeniden dene"));
    if (waves?.length) {
      film.replaceChildren(tabs(), ...(have.has(comp) ? [h("p", { class: "keys" }, key(P, "P okuması"), key(SW, "S okuması")), section(waves, v, comp, pane.clientWidth)] : [waveErr === comp ? retryWave() : note("Kayıtlar yükleniyor…")]));
    } else {
      film.replaceChildren(waveErr === comp ? retryWave() : note(waves ? "Bu deprem için saklanmış kayıt yok." : "Kayıtlar yükleniyor…"));
    }
    return film;
  }
  const soon = new IntersectionObserver(list => { if (list.some(s => s.isIntersecting)) { soon.disconnect(); if (!wavesAt) plots(); } });

  function draw(look = false) {
    const [date, time] = when(v.t0), opened = new Set([...pane.querySelectorAll("details[open]")].map(d => d.id)), w = pane.clientWidth;
    const fold = (id, title, make) => { const box = h("details", { id, open: opened.has(id) ? "" : null }, h("summary", {}, title), opened.has(id) ? make() : ""); box.addEventListener("toggle", () => { if (box.open && box.children.length < 2) box.append(...[make()].flat()); }); return box; };
    const name = `${num(v.mag)} ${kind(v.magtype)} · ${place({ place: v.place.name, near: v.place.near })}`;
    const userDist = showUser && USER_LOC.lat != null && USER_LOC.lon != null
      ? { km: haversine(USER_LOC.lat, USER_LOC.lon, v.lat, v.lon), dir: bearingText(USER_LOC.lat, USER_LOC.lon, v.lat, v.lon) }
      : null;
    drawn = shape();
    const fitPts = userDist ? [[v.lat, v.lon], [USER_LOC.lat, USER_LOC.lon]] : around(v, Math.max(60, 1.5 * (v.intensity.radii[3] ?? 0)));
    if (!map) {
      map = new OsmMap(fitPts, overlay(v, !!userDist), { "aria-label": `Konum haritası: ${name}` }, triggerLoc);
    } else {
      map.paint = overlay(v, !!userDist);
      map.setLocActive?.(!!userDist);
      map.repaint(look ? fitPts : null);
    }
    const locBanner = showUser
      ? USER_LOC.busy ? h("div", { class: "loc-banner" }, "Konumunuz alınıyor…")
        : USER_LOC.err ? h("div", { class: "loc-banner" }, USER_LOC.err)
        : userDist ? h("div", { class: "loc-banner" }, h("span", {}, "Konumunuza uzaklık: ", h("b", {}, `${num(userDist.km, userDist.km < 10 ? 1 : 0)} km`), ` (${userDist.dir})`))
        : null
      : null;
    pane.replaceChildren(
      topBar(),
      h("h2", { tabindex: -1 }, name),
      h("p", {}, `${date} ${time} Türkiye saati (UTC ${new Date(v.t0 * 1000).toISOString().slice(11, 19)})`),
      v.pdf ? h("p", {}, report(v, "Analiz raporu")) : "",
      locBanner,
      h("div", { class: "two" }, map.box, summary(v, userDist)),
      fault(v, w, fold, path, pane), shaking(v),
      fold("istasyon", `İstasyonlar (${v.nsta})`, () => stations(v)), fold("dalga", "Dalga kayıtları", plots), fold("gecmis", "Çözümün geçmişi", () => past(v)),
    );
    if (!wavesAt) { soon.disconnect(); soon.observe(pane.querySelector("#dalga")); }
  }
  let late; const turn = () => { clearTimeout(late); late = setTimeout(() => pane.isConnected ? v && shape() !== drawn && draw() : removeEventListener("resize", turn), 200); };
  addEventListener("resize", turn);
  load();
  return {
    update: other => { if (!other || other === id) load(); },
    destroy: () => { clearTimeout(retryTimer); clearTimeout(late); soon.disconnect(); unsubLoc(); removeEventListener("resize", turn); },
  };
}
