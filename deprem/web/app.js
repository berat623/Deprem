/* Son depremlerin listesi. Sunucudan gelen metinler yalnız metin düğümü olarak eklenir (innerHTML kullanılmaz).
   Deprem ayrıntısı (detail.js), harita (map.js) ve motora ulaşılamayınca kullanılan yollar (backup.js) ancak gerekince yüklenir. */
const PAGE = globalThis.document, { depo: REPO, motor: MOTOR = "" } = PAGE?.documentElement.dataset ?? {};
const store = (() => { try { return PAGE ? localStorage : {}; } catch { return {}; } })();                                     // site verisi kapalı tarayıcıda da çalışsın
/* Sayfayı motorun kendisi sunmuyorsa (GitHub Pages; .github/site.sh yazar) 7/24 çalışan motorun adresleri: bazı sağlayıcılar birini engeller, ulaşılan başta durur */
const HOSTS = MOTOR.split(" ").sort((a, b) => (b === store.host) - (a === store.host));

/* ---------- yazı ---------- */
export const GRADE = { A: "çok iyi", B: "iyi", C: "orta", D: "zayıf" };
export const num = (x, d = 1) => x == null ? "–" : (Math.round(x * 10 ** d) / 10 ** d || 0).toFixed(d);
export const when = t => { const s = new Date((t + 10800) * 1000).toISOString(); return [s.slice(0, 10).split("-").reverse().join("."), s.slice(11, 19)]; };
export const size = m => m < 1.95 ? "m0" : m < 2.95 ? "m2" : m < 3.95 ? "m3" : m < 4.95 ? "m4" : "m5";
export const kind = type => type === "MLp" ? "ML" : type;                                                              // MLp: ilk saniyelerde yalnız P dalgasından
export const place = ({ place: p, near }) => { p = p.replace(/^(.+) \(\1\)$/, "$1"); return near && !p.startsWith(near) ? `${near}–${p}` : p; };
export function h(tag, attrs = {}, ...kids) {
  const n = PAGE.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (k.startsWith("on")) n.addEventListener(k.slice(2), v); else if (v !== false && v != null) n.setAttribute(k, v);
  n.append(...kids.flat(2).filter(k => k != null && k !== false));
  return n;
}

/* ---------- liste ---------- */
export const json = async (path, how) => { const r = await fetch(path, how).catch(() => null); return r?.ok ? r.json() : null; };
export const S = { events: new Map(), offset: 0, tiles: "", ask: path => json(HOSTS[0] + path) };                       // ask: depremin ayrıntısını getirir
export const now = () => Date.now() / 1000 + S.offset;
const $ = q => PAGE.querySelector(q), body = PAGE && $("#list tbody"), rowOf = id => body.querySelector(`[data-id="${CSS.escape(id)}"]`);
const fresh = e => now() - e.t0 - e.delay < 600;                                                                       // listeye düşeli 10 dakika olmamış

function row(e) {
  const [date, time] = when(e.t0);
  return h("tr", { class: size(e.mag) + (fresh(e) ? " new" : ""), "data-id": e.id },
    h("td", {}, date.slice(0, 5), h("span", {}, date.slice(5))), h("td", {}, time), h("td", {}, num(e.lat, 4)), h("td", {}, num(e.lon, 4)), h("td", {}, num(e.depth)),
    h("td", {}, h("b", {}, (e.magtype === "MLp" ? "~" : "") + num(e.mag)), ` ${kind(e.magtype)}`),
    h("td", {}, h("a", { href: `#${e.id}` }, place(e)), e.fault ? h("abbr", { title: "Fay düzlemi çözüldü" }, " ◑") : ""),
    h("td", {}, e.nsta), h("td", {}, e.grade, h("span", {}, ` ${GRADE[e.grade]}`)));
}
function count() {
  $("#count").textContent = `Türkiye ve yakın çevresindeki son ${S.events.size ? `${S.events.size} deprem` : "depremler"}`;
  if (!S.events.size) body.replaceChildren(h("tr", {}, h("td", { colspan: 9 }, "Son 7 günde çözülmüş deprem yok. İstasyonlar dinleniyor, yeni deprem kendiliğinden görünür.")));
}
function put(e) {
  const old = rowOf(e.id), held = old?.contains(PAGE.activeElement), tr = row(e);
  if (old) old.remove(); else if (S.events.size === 1) body.replaceChildren();
  body.insertBefore(tr, [...body.rows].find(r => S.events.get(r.dataset.id).t0 < e.t0) ?? null);
  if (held) tr.querySelector("a").focus({ preventScroll: true });
}

/* ---------- canlı bağlantı ---------- */
let socket, beat = 0, tries = 0, backup;
export function live(state, text) { const n = $("#live"); n.className = state; n.textContent = text; }
export const ON = {
  hello(m) {
    S.tiles = m.tiles; S.offset = m.now - Date.now() / 1000;
    S.events = new Map(m.events.map(e => [e.id, e]));
    body.replaceChildren(...m.events.map(row));
    count();
    if (m.status.online != null) ON.status({ ...m.status, now: m.now }); else live("", "Bağlandı, veri bekleniyor");
    view?.update();
  },
  event({ event: e }) {
    const known = S.events.has(e.id);
    S.events.set(e.id, e);
    put(e); count();
    if (!known) {
      $("#say").textContent = `Yeni deprem: ${num(e.mag)}, ${place(e)}`;
      if (PAGE.hidden) PAGE.title = `${num(e.mag)} ${place(e)}`;
    }
    view?.update(e.id);
  },
  cancel({ id }) { S.events.delete(id); rowOf(id)?.remove(); count(); view?.update(id); },
  status(m) {
    beat = Date.now(); S.offset = m.now - beat / 1000;
    const late = !(m.live_age < 30);
    live(late ? "" : "on", m.live_age == null ? "Bağlandı, veri bekleniyor" : `${late ? "Veri gecikiyor" : "Canlı"} · ${m.online} istasyon anlık, ${m.delayed - m.online} istasyon 5 dakika geriden · son veri ${Math.max(0, Math.round(m.live_age))} sn önce`);
    for (const tr of body.querySelectorAll(".new")) if (!fresh(S.events.get(tr.dataset.id))) tr.classList.remove("new");
  },
};
const spare = () => backup ??= import("./backup.js");
function connect() {
  let reached = false;
  const ws = socket = new WebSocket(new URL("ws", HOSTS[0] || location.href).href.replace("http", "ws")), late = setTimeout(() => ws.close(), 8000);
  ws.onopen = () => { reached = true; clearTimeout(late); store.host = HOSTS[0]; tries = 0; beat = Date.now(); backup?.then(b => b.stop()); };
  ws.onmessage = m => { const d = JSON.parse(m.data); ON[d.type]?.(d); };
  ws.onclose = () => {
    clearTimeout(late);
    if (!reached) HOSTS.push(HOSTS.shift());
    if (!S.local) live("bad", tries ? "Motora ulaşılamıyor, yeniden deneniyor" : "Bağlantı koptu, yeniden deneniyor");
    if (REPO && tries === 3) spare().then(b => b.offer());
    setTimeout(connect, Math.min(15000, 1000 * 2 ** tries++) * (.7 + Math.random() * .6));
  };
}

/* ---------- görünümler: #kimlik depremin ayrıntısı, #harita harita, boşsa liste ---------- */
let view = null, at = 0;                                                        // at: listenin kaldığı yer
async function route() {
  const id = decodeURIComponent(location.hash.slice(1)), more = $("#more"), last = view;
  if (!last) at = scrollY;
  view = null;
  $("#list").hidden = !!id; more.hidden = !id;
  if (!id) {
    more.replaceChildren();
    scrollTo(0, at);
    return last && rowOf(last.id)?.querySelector("a").focus({ preventScroll: true });
  }
  const pane = h("div", {}, h("p", {}, "Yükleniyor…"));
  more.replaceChildren(pane);
  scrollTo(0, 0);
  try {
    const part = await import(id === "harita" ? "./map.js" : "./detail.js");
    if (pane.isConnected) view = { id, ...part.open(pane, id) };
  } catch {                                                                     // sayfa açıkken site yenilendiyse eski parçalar artık yoktur
    if (navigator.onLine && Date.now() - (store.reload ?? 0) > 60000) { store.reload = Date.now(); location.reload(); }
    else pane.textContent = "Bu bölüm yüklenemedi. Bağlantınızı denetleyip sayfayı yenileyin.";
  }
}
if (PAGE) {
  history.scrollRestoration = "manual";
  body.addEventListener("click", e => { const id = e.target.closest("tr")?.dataset.id; if (id && !e.target.closest("a") && !String(getSelection())) location.hash = id; });
  body.addEventListener("pointerover", () => import("./detail.js").catch(() => {}), { once: true });                    // tıklanınca hazır olsun
  addEventListener("hashchange", route);
  PAGE.addEventListener("visibilitychange", () => { if (!PAGE.hidden) PAGE.title = "Canlı Deprem"; });
  setInterval(() => { if (socket?.readyState === 1 && Date.now() - beat > 20000) socket.close(); }, 5000);
  route();
  if (REPO && !MOTOR) spare().then(b => b.repo(REPO)); else connect();
}
