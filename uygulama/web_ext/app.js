/* SİSMAR Android uygulaması: sitenin birebir canlı listesi + yerel bildirim köprüsü + tek seferlik konum ölçümü + alt menü. */
const PAGE = globalThis.document, TITLE = PAGE?.title, { motor: MOTOR = "" } = PAGE?.documentElement.dataset ?? {};
const store = (() => { try { return PAGE ? localStorage : {}; } catch { return {}; } })();
const HOSTS = MOTOR.split(" ").filter(Boolean);
const NATIVE = () => globalThis.SismarNative ?? null;

/* ---------- yazı ve mesafe ---------- */
export const GRADE = { A: "çok iyi", B: "iyi", C: "orta", D: "zayıf" };
export const num = (x, d = 1) => x == null ? "–" : (Math.round(x * 10 ** d) / 10 ** d || 0).toFixed(d);
export const when = t => { const s = new Date((t + 10800) * 1000).toISOString(); return [s.slice(0, 10).split("-").reverse().join("."), s.slice(11, 19)]; };
export const size = m => m < 1.95 ? "m0" : m < 2.95 ? "m2" : m < 3.95 ? "m3" : m < 4.95 ? "m4" : "m5";
export const kind = type => type === "MLp" ? "ML" : type;
export const place = ({ place: p, near }) => { p = p.replace(/^(.+) \(\1\)$/, "$1"); return near && !p.startsWith(near) ? `${near}–${p}` : p; };
export function h(tag, attrs = {}, ...kids) {
  const n = PAGE.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (k.startsWith("on")) n.addEventListener(k.slice(2), v); else if (v !== false && v != null) n.setAttribute(k, v);
  n.append(...kids.flat(2).filter(k => k != null && k !== false));
  return n;
}

const RAD = Math.PI / 180;
export function haversine(lat1, lon1, lat2, lon2) {
  const dLat = (lat2 - lat1) * RAD, dLon = (lon2 - lon1) * RAD;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
const DIRS = ["kuzeyinizde", "kuzeydoğunuzda", "doğunuzda", "güneydoğunuzda", "güneyinizde", "güneybatınızda", "batınızda", "kuzeybatınızda"];
export function bearingText(fromLat, fromLon, toLat, toLon) {
  const y = Math.sin((toLon - fromLon) * RAD) * Math.cos(toLat * RAD);
  const x = Math.cos(fromLat * RAD) * Math.sin(toLat * RAD) - Math.sin(fromLat * RAD) * Math.cos(toLat * RAD) * Math.cos((toLon - fromLon) * RAD);
  const deg = (Math.atan2(y, x) / RAD + 360) % 360;
  return DIRS[Math.round(deg / 45) % 8];
}

/* ---------- tek seferlik konum yöneticisi (arka planda asla GPS tutmaz) ---------- */
export const USER_LOC = { lat: null, lon: null, acc: null, at: 0, busy: false, err: null };
const locListeners = new Set();
export const onLoc = fn => { locListeners.add(fn); return () => locListeners.delete(fn); };
const emitLoc = () => { for (const fn of locListeners) try { fn(USER_LOC); } catch {} };

globalThis.__sismarLoc = (lat, lon, acc) => {
  Object.assign(USER_LOC, { lat, lon, acc, at: Date.now(), busy: false, err: null });
  emitLoc();
};
globalThis.__sismarLocErr = msg => {
  Object.assign(USER_LOC, { busy: false, err: msg || "Konum alınamadı" });
  emitLoc();
};
export function requestUserLocation() {
  USER_LOC.busy = true; USER_LOC.err = null; emitLoc();
  const n = NATIVE();
  if (n?.requestLocation) { n.requestLocation(); return; }
  if (navigator.geolocation) {
    navigator.geolocation.getCurrentPosition(
      p => globalThis.__sismarLoc(p.coords.latitude, p.coords.longitude, p.coords.accuracy),
      () => globalThis.__sismarLocErr("Konum izni verilmedi"),
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 180000 },
    );
  } else globalThis.__sismarLocErr("Konum desteklenmiyor");
}
export function locIconSvg() {
  const s = PAGE.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("fill", "none"); s.setAttribute("stroke", "currentColor"); s.setAttribute("stroke-width", "2"); s.setAttribute("stroke-linecap", "round");
  for (const [tag, a] of [["circle", { cx: 12, cy: 12, r: 4 }], ["path", { d: "M12 2v3M12 19v3M2 12h3M19 12h3" }]]) {
    const el = PAGE.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [k, v] of Object.entries(a)) el.setAttribute(k, v);
    s.append(el);
  }
  return s;
}

/* ---------- liste ---------- */
export const WINDOW = 72 * 3600;
const SNAP = "sismar72", SNAP_MAX = 100, CACHE = new Map(), ERR = new Map(), ID_OK = /^[\w.-]{1,64}$/;
const memo = (k, p) => { if (CACHE.size > 24) CACHE.delete(CACHE.keys().next().value); CACHE.set(k, p); return p.then(v => (v == null && CACHE.delete(k), v)); };
const urlOf = path => { const e = S.events.get(path.split("?")[0].split("/")[2]); return HOSTS[0] + path + (e ? `${path.includes("?") ? "&" : "?"}v=${e.updated}` : ""); };
async function pull(url, how, bin, key) {
  const cut = typeof AbortController === "function" && !how?.signal ? new AbortController() : null, t = cut && setTimeout(() => cut.abort(), 8000);
  try {
    const r = await fetch(url, cut ? { ...how, signal: cut.signal } : how);
    if (!r?.ok) { if (key) ERR.set(key, { status: r?.status ?? 0, wait: Number(r?.headers?.get?.("Retry-After")) || 0 }); return null; }
    if (key) ERR.delete(key);
    return bin && r.headers?.get?.("content-type")?.includes("octet-stream") ? await r.arrayBuffer() : await r.json();
  } catch { if (key) ERR.set(key, { status: 0, wait: 0 }); return null; }
  finally { if (t) clearTimeout(t); }
}
export const json = (path, how) => pull(path, how);
export const S = {
  events: new Map(), total: 0, offset: 0, tiles: "", copy: false,
  get cloud() { return !!HOSTS[0]; },
  fail: path => ERR.get(path) ?? null,
  ask: path => { const u = urlOf(path), run = () => pull(u, null, false, path); return path.startsWith("api/events/") && u.includes("v=") ? CACHE.get(u) ?? memo(u, run()) : run(); },
  bin: path => { const u = urlOf(path); return CACHE.get(u) ?? memo(u, pull(u, null, true, path)); },
};
export const report = (e, text = "") => {
  const href = `${HOSTS[0]}api/events/${encodeURIComponent(e.id)}/rapor.pdf${e.updated != null ? `?v=${e.updated}` : ""}`;
  return h("a", { class: "pdf", href, target: "_blank", rel: "noopener noreferrer", title: "Analiz raporu (PDF)", "aria-label": "Analiz raporu (PDF)", onclick: ev => { const n = NATIVE(); if (n?.openExternal) { ev.preventDefault(); n.openExternal(href); } } }, text);
};
export const now = () => Date.now() / 1000 + S.offset;
const $ = q => PAGE.querySelector(q), body = PAGE && $("#list tbody"), rowOf = id => body.querySelector(`[data-id="${CSS.escape(id)}"]`);

function row(e) {
  const [date, time] = when(e.t0);
  return h("tr", { class: size(e.mag), "data-id": e.id },
    h("td", {}, date.slice(0, 5), h("span", {}, date.slice(5))), h("td", {}, time), h("td", {}, num(e.lat, 4)), h("td", {}, num(e.lon, 4)), h("td", {}, num(e.depth)),
    h("td", {}, h("b", {}, (e.magtype === "MLp" ? "~" : "") + num(e.mag)), ` ${kind(e.magtype)}`),
    h("td", {}, h("a", { href: `#${e.id}` }, place(e)), e.fault ? h("div", { class: "marks" }, h("abbr", { title: "Fay düzlemi çözüldü" }, "◑"), e.pdf ? report(e) : "") : ""),
    h("td", {}, e.nsta), h("td", {}, e.grade, h("span", {}, ` ${GRADE[e.grade]}`)));
}
function count() {
  $("#count").textContent = S.events.size ? `Son 72 saatte otomatik çözülen ${S.total} deprem` : "Son depremler";
  if (!S.events.size) body.replaceChildren(h("tr", {}, h("td", { colspan: 9 }, "Son 72 saatte çözülmüş deprem yok. İstasyonlar dinleniyor, yeni deprem kendiliğinden görünür.")));
}
function put(e) {
  const old = rowOf(e.id), tr = row(e);
  if (old) old.remove(); else if (S.events.size === 1) body.replaceChildren();
  body.insertBefore(tr, [...body.rows].find(r => (S.events.get(r.dataset?.id)?.t0 ?? -Infinity) < e.t0) ?? null);
}
const sign = (list, total) => `${total}|${list.map(e => `${e.id}:${e.updated}:${e.pdf ?? 0}`).join(",")}`;
const frag = list => { const rows = list.map(row), f = PAGE?.createDocumentFragment?.(); return f ? (f.append(...rows), [f]) : rows; };
const loadSnap = () => { try { const d = typeof store[SNAP] === "string" && JSON.parse(store[SNAP]); return d?.events?.length ? d : null; } catch { return null; } };
const saveSnap = (events, total) => { try { store[SNAP] = JSON.stringify({ now: now(), total, tiles: S.tiles, events: events.slice(0, SNAP_MAX) }); } catch {} };
let left = false, asking = null, sig = "", cap = 0;
export const oldest = () => [...S.events.values()].reduce((t, e) => Math.min(t, e.t0), now());
function trim(dropTail = false) {
  const cut = now() - WINDOW; let dropped = false;
  for (const [id, e] of [...S.events]) if (e.t0 < cut) { S.events.delete(id); rowOf(id)?.remove(); S.total = Math.max(S.events.size, S.total - 1); dropped = true; }
  if (dropTail && left && cap > 0 && S.events.size > cap) {
    let oldId = null, oldT = Infinity;
    for (const [id, e] of S.events) if (e.t0 < oldT) { oldT = e.t0; oldId = id; }
    if (oldId != null) { S.events.delete(oldId); rowOf(oldId)?.remove(); dropped = true; }
  }
  if (dropped) { sig = sign([...S.events.values()].sort((a, b) => b.t0 - a.t0), S.total); count(); view?.update?.(); }
}
export const more = () => !left ? Promise.resolve(0) : asking ??= (async () => {
  const cut = now() - WINDOW, from = oldest();
  if (from <= cut) { left = false; return 0; }
  const got = await S.ask(`api/events?before=${from}`); asking = null;
  if (!got) return 0;
  const fresh = got.filter(e => e.t0 >= cut && !S.events.has(e.id));
  left = got.length > 499 && got.at(-1).t0 >= cut;
  for (const e of fresh) S.events.set(e.id, e);
  cap = Math.max(cap, S.events.size);
  if (fresh.length) { body.append(...frag(fresh)); sig = sign([...S.events.values()], S.total); view?.update?.(); }
  return fresh.length;
})();
const tail = PAGE && new IntersectionObserver(async ([s]) => { if (s.isIntersecting && await more()) watch(); }, { rootMargin: "500px" }), watch = () => { tail.disconnect(); tail.observe($("#end")); };

/* ---------- canlı bağlantı ---------- */
let socket, beat = 0, tries = 0;
export const ON = {
  hello(m, opts) {
    const prevTiles = S.tiles;
    S.tiles = typeof m.tiles === "string" && /^https:\/\//.test(m.tiles) ? m.tiles : ""; S.offset = m.now - Date.now() / 1000;
    const cut = now() - WINDOW, fresh = m.events.filter(e => e.t0 >= cut);
    const last = fresh.at(-1)?.t0 ?? cut, old = S.events.size > fresh.length ? [...S.events.values()].filter(e => e.t0 < last && e.t0 >= cut) : [], all = old.length && old.length < S.events.size ? [...fresh, ...old] : fresh;
    S.total = Math.max(all.length, m.total ?? all.length);
    left = m.total != null ? all.length < m.total && (all.at(-1)?.t0 ?? cut) > cut : all === fresh && fresh.length >= SNAP_MAX;
    cap = old.length ? Math.max(cap, all.length) : all.length;
    const nextSig = sign(all, S.total), same = nextSig === sig && S.events.size === all.length && body.rows.length === all.length;
    S.events = new Map(all.map(e => [e.id, e]));
    if (!same) { sig = nextSig; body.replaceChildren(...frag(all)); count(); }
    watch();
    if (!same || S.tiles !== prevTiles) view?.update?.();
    if (opts?.cache !== false && fresh.length) saveSnap(fresh, S.total);
  },
  event({ event: e }) {
    if (e.t0 < now() - WINDOW) return;
    const known = S.events.has(e.id);
    if (!known && left && S.events.size && e.t0 < oldest()) return;
    if (!known) S.total++;
    S.events.set(e.id, e); put(e); trim(!known); count();
    const list = [...S.events.values()].sort((a, b) => b.t0 - a.t0);
    sig = sign(list, S.total); saveSnap(list, S.total);
    const n = NATIVE();
    if (n?.notifyLive && e.t0 > now() - 1800) n.notifyLive(JSON.stringify({ ...e, place: place(e) }));
    if (!known && e.t0 > now() - 3600) $("#say").textContent = `Yeni deprem: ${num(e.mag)}, ${place(e)}`;
    view?.update?.(e.id);
  },
  cancel({ id }) { if (S.events.delete(id)) S.total = Math.max(S.events.size, S.total - 1); rowOf(id)?.remove(); sig = sign([...S.events.values()], S.total); count(); view?.update?.(id); },
  status(m) { beat = Date.now(); S.offset = m.now - beat / 1000; trim(false); },
};

function connect() {
  if (!HOSTS[0]) return;
  const ws = socket = new WebSocket(new URL("ws", HOSTS[0]).href.replace("http", "ws")), late = setTimeout(() => ws.close(), 8000);
  ws.onopen = () => { clearTimeout(late); tries = 0; beat = Date.now(); };
  ws.onmessage = m => { try { const d = JSON.parse(m.data); ON[d.type]?.(d); } catch {} };
  ws.onclose = () => {
    clearTimeout(late);
    setTimeout(connect, Math.min(15000, 1000 * 2 ** tries++) * (.7 + Math.random() * .6));
  };
}

/* ---------- görünümler ve alt menü ---------- */
let view = null, at = 0;
function markTab(id) {
  const active = id === "harita" ? "harita" : id === "ayarlar" ? "ayarlar" : "liste";
  for (const a of PAGE.querySelectorAll("#tabbar a")) a.classList.toggle("on", a.dataset.tab === active);
}
async function route() {
  let id = ""; try { id = decodeURIComponent(location.hash.slice(1)); } catch {}
  const moreEl = $("#more"), last = view;
  if (!last) at = scrollY;
  view?.destroy?.();
  view = null;
  markTab(id);
  $("#list").hidden = !!id; moreEl.hidden = !id;
  if (!id) { moreEl.replaceChildren(); scrollTo(0, at); return; }
  const pane = h("div", {}, h("p", {}, "Yükleniyor…"));
  moreEl.replaceChildren(pane); scrollTo(0, 0);
  if (id !== "harita" && id !== "ayarlar" && S.cloud && ID_OK.test(id)) S.ask(`api/events/${encodeURIComponent(id)}?slim=1`);
  try {
    const mod = id === "harita" ? "./map.js" : id === "ayarlar" ? "./settings.js" : "./detail.js";
    const part = await import(mod);
    if (pane.isConnected) view = { id, ...part.open(pane, id) };
  } catch {
    pane.textContent = "Bu bölüm yüklenemedi. Lütfen tekrar deneyin.";
  }
}

globalThis.__sismarBack = () => {
  if (location.hash && location.hash !== "#") { location.hash = ""; return true; }
  return false;
};
globalThis.__sismarOpen = id => { if (ID_OK.test(id)) location.hash = id; };

if (PAGE) {
  history.scrollRestoration = "manual";
  /* Kayıtlı son konumu açılışta sessizce yükle (GPS açmaz) */
  try {
    const p = JSON.parse(NATIVE()?.getPrefs?.() || "{}");
    if (p.hasLoc && Number.isFinite(p.lat) && Number.isFinite(p.lon)) Object.assign(USER_LOC, { lat: p.lat, lon: p.lon });
  } catch {}
  body.addEventListener("click", e => { const id = e.target.closest("tr")?.dataset.id; if (id && !e.target.closest("a")) location.hash = id; });
  addEventListener("hashchange", route);
  setInterval(() => { if (socket?.readyState === 1 && Date.now() - beat > 22000) socket.close(); }, 6000);
  route();
  const cached = loadSnap();
  if (cached) ON.hello({ ...cached, now: Date.now() / 1000 }, { cache: false });
  if (HOSTS[0]) json(`${HOSTS[0]}api/hello`).then(m => { if (m?.events && !beat) ON.hello({ ...m, now: Date.now() / 1000 }); });
  connect();
}
