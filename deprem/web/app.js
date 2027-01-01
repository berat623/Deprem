/* Son depremlerin listesi. Sunucudan gelen metinler yalnız metin düğümü olarak eklenir (innerHTML kullanılmaz).
   Deprem ayrıntısı (detail.js), harita (map.js) ve motora ulaşılamayınca kullanılan yollar (backup.js) ancak gerekince yüklenir. */
const PAGE = globalThis.document, TITLE = PAGE?.title, { motor: MOTOR = "" } = PAGE?.documentElement.dataset ?? {};
const store = (() => { try { return PAGE ? localStorage : {}; } catch { return {}; } })();                                     // site verisi kapalı tarayıcıda da çalışsın
/* Sayfayı motorun kendisi sunmuyorsa (GitHub Pages; .github/site.sh yazar) 7/24 çalışan motorun adresleri: bazı sağlayıcılar birini engeller, ulaşılan başta durur */
const HOSTS = MOTOR.split(" ").sort((a, b) => (b === store.host) - (a === store.host));

/* ---------- yazı ---------- */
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
export const WINDOW = 72 * 3600;
const SNAP = "sismar72v2", SNAP_MAX = 100, CACHE = new Map(), ERR = new Map(), ID_OK = /^[\w.-]{1,64}$/;
const memo = (k, p) => { if (CACHE.size > 30) CACHE.delete(CACHE.keys().next().value); CACHE.set(k, p); return p.then(v => (v == null && CACHE.delete(k), v)); };
const urlOf = path => { const e = S.events.get(path.split("?")[0].split("/")[2]); return HOSTS[0] + path + (e ? `${path.includes("?") ? "&" : "?"}v=${e.updated}` : ""); };
async function pull(url, how, bin, key) {
  const cut = typeof AbortController === "function" && !how?.signal ? new AbortController() : null, t = cut && setTimeout(() => cut.abort(), 12000);
  try {
    const r = await fetch(url, cut ? { ...how, signal: cut.signal } : how);
    if (!r?.ok) { if (key) ERR.set(key, { status: r?.status ?? 0, wait: Number(r?.headers?.get?.("Retry-After")) || 0 }); return null; }
    if (key) ERR.delete(key);
    return bin && r.headers?.get?.("content-type")?.includes("octet-stream") ? await r.arrayBuffer() : await r.json();
  } catch { if (key) ERR.set(key, { status: 0, wait: 0 }); return null; }
  finally { if (t) clearTimeout(t); }
}
export const json = (path, how) => pull(path, how);
/* Motorun sütun sütun paketlediği liste (bulut/src/paket.js, packList) */
export function unpackList([ids, ts, lat, lon, depth, mag, type, name, near, fault, pdf, upd]) {
  let t = 0;
  return ids.map((id, i) => {
    t = i ? t - ts[i] : ts[i];
    return { id: id || new Date(Math.floor(t / 100) * 1000).toISOString().replace(/\D/g, "").slice(0, 14), t0: t / 100, lat: lat[i] / 1e4, lon: lon[i] / 1e4, depth: depth[i], mag: mag[i], magtype: type[i] || "ML", place: name[i], near: near[i] || "", fault: fault[i], pdf: pdf[i], updated: upd[i] == null ? null : (upd[i] + Math.round(t / 10)) / 10 };
  });
}
export const whole = m => m?.e ? { ...m, events: unpackList(m.e) } : m, LIST = "api/hello?slim=1";
export const S = {
  events: new Map(), total: 0, offset: 0, tiles: "", copy: false,
  get cloud() { return !!HOSTS[0] && !S.copy; },
  fail: path => ERR.get(path) ?? null,
  ask: path => { const u = urlOf(path), run = () => pull(u, null, false, path); return path.startsWith("api/events/") && u.includes("v=") ? CACHE.get(u) ?? memo(u, run()) : run(); },
  bin: path => { const u = urlOf(path); return CACHE.get(u) ?? memo(u, pull(u, null, true, path)); },
};
/* Hazır analiz raporunun bağlantısı */
export const report = (e, text = "") => h("a", { class: "pdf", href: `${HOSTS[0]}api/events/${encodeURIComponent(e.id)}/rapor.pdf${e.updated != null ? `?v=${e.updated}` : ""}`, target: "_blank", rel: "noopener noreferrer", title: "Analiz raporu (PDF)", "aria-label": "Analiz raporu (PDF)" }, text);
export const now = () => Date.now() / 1000 + S.offset;
const $ = q => PAGE.querySelector(q), body = PAGE && $("#list tbody"), rowOf = id => body.querySelector(`[data-id="${CSS.escape(id)}"]`);

function row(e) {
  const [date, time] = when(e.t0);
  return h("tr", { class: size(e.mag), "data-id": e.id },
    h("td", {}, date.slice(0, 5), h("span", {}, date.slice(5))), h("td", {}, time), h("td", {}, num(e.lat, 4)), h("td", {}, num(e.lon, 4)), h("td", {}, num(e.depth)),
    h("td", {}, h("b", {}, (e.magtype === "MLp" ? "~" : "") + num(e.mag)), ` ${kind(e.magtype)}`),
    h("td", {}, h("a", { href: `#${e.id}` }, place(e)), e.fault ? h("div", { class: "marks" }, h("abbr", { title: "Fay düzlemi çözüldü" }, "◑"), e.pdf ? report(e) : "") : ""));
}
function count() {
  if (!S.events.size) body.replaceChildren(h("tr", {}, h("td", { colspan: 7 }, "Son 72 saatte çözülmüş deprem yok. İstasyonlar dinleniyor, yeni deprem kendiliğinden görünür.")));
}
function put(e) {
  const old = rowOf(e.id), held = old?.contains(PAGE.activeElement), tr = row(e);
  if (old) old.remove(); else if (S.events.size === 1) body.replaceChildren();
  body.insertBefore(tr, [...body.rows].find(r => (S.events.get(r.dataset?.id)?.t0 ?? -Infinity) < e.t0) ?? null);
  if (held) tr.querySelector("a").focus({ preventScroll: true });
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
  if (dropped) { sig = sign([...S.events.values()].sort((a, b) => b.t0 - a.t0), S.total); count(); view?.update(); }
}
export const more = () => !left ? Promise.resolve(0) : asking ??= (async () => {
  const cut = now() - WINDOW, from = oldest();
  if (from <= cut) { left = false; return 0; }
  const raw = await S.ask(`api/events?before=${from}&slim=1`); asking = null;
  if (!raw) return 0;
  const got = Array.isArray(raw[0]) ? unpackList(raw) : raw;
  const fresh = got.filter(e => e.t0 >= cut && !S.events.has(e.id));
  left = got.length > 499 && got.at(-1).t0 >= cut;
  for (const e of fresh) S.events.set(e.id, e);
  cap = Math.max(cap, S.events.size);
  if (fresh.length) { body.append(...frag(fresh)); sig = sign([...S.events.values()], S.total); view?.update(); }
  return fresh.length;
})();
const tail = PAGE && new IntersectionObserver(async ([s]) => { if (s.isIntersecting && await more()) watch(); }, { rootMargin: "600px" }), watch = () => { tail.disconnect(); tail.observe($("#end")); };

/* ---------- canlı bağlantı ---------- */
let socket, seen = 0, beat = 0, tries = 0, backup;
export const ON = {
  hello(m, opts) {
    const prevTiles = S.tiles; seen = m.at ?? m.now;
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
    if (!same || S.tiles !== prevTiles) view?.update();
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
    if (!known && e.t0 > now() - 3600) { $("#say").textContent = `Yeni deprem: ${num(e.mag)}, ${place(e)}`; if (PAGE.hidden) PAGE.title = `${num(e.mag)} ${place(e)}`; }
    view?.update(e.id);
  },
  cancel({ id }) { if (S.events.delete(id)) S.total = Math.max(S.events.size, S.total - 1); rowOf(id)?.remove(); sig = sign([...S.events.values()], S.total); count(); view?.update(id); },
  status(m) { beat = Date.now(); seen = m.now; S.offset = m.now - beat / 1000; trim(false); },
};
const spare = () => backup ??= import("./backup.js");
/* seen: eldeki listenin motordaki zamanı; o günden beri değişmediyse motor listeyi yeniden göndermez */
function connect() {
  let reached = false;
  const ws = socket = new WebSocket(new URL(`ws?t=${seen}`, HOSTS[0] || location.href).href.replace("http", "ws")), late = setTimeout(() => ws.close(), 8000);
  ws.onopen = () => { reached = true; clearTimeout(late); store.host = HOSTS[0]; tries = 0; beat = Date.now(); backup?.then(b => b.stop()); };
  ws.onmessage = m => { const d = whole(JSON.parse(m.data)); ON[d.type]?.(d); };
  ws.onclose = () => {
    clearTimeout(late);
    if (!reached) { HOSTS.push(HOSTS.shift()); if (HOSTS[0]) spare().then(b => b.copy(HOSTS)); }
    setTimeout(connect, (S.copy ? 300000 : Math.min(15000, 1000 * 2 ** tries++)) * (.7 + Math.random() * .6));
  };
}

/* ---------- görünümler: #kimlik depremin ayrıntısı, #harita harita, boşsa liste ---------- */
let view = null, at = 0;
const preload = () => { import("./detail.js").catch(() => {}); import("./map.js").catch(() => {}); };
const warm = id => { if (ID_OK.test(id) && id !== "harita") { preload(); if (S.cloud) S.ask(`api/events/${encodeURIComponent(id)}?slim=1`); } };
async function route() {
  let id = ""; try { id = decodeURIComponent(location.hash.slice(1)); } catch {}
  const more = $("#more"), last = view;
  if (!last) at = scrollY;
  view = null;
  $("#list").hidden = !!id; more.hidden = !id;
  if (!id) { more.replaceChildren(); scrollTo(0, at); return last && rowOf(last.id)?.querySelector("a").focus({ preventScroll: true }); }
  const pane = h("div", {}, h("p", {}, "Yükleniyor…"));
  more.replaceChildren(pane); scrollTo(0, 0);
  if (id !== "harita" && S.cloud && ID_OK.test(id)) S.ask(`api/events/${encodeURIComponent(id)}?slim=1`);
  try {
    const part = await import(id === "harita" ? "./map.js" : "./detail.js");
    if (pane.isConnected) view = { id, ...part.open(pane, id) };
  } catch {
    if (navigator.onLine && Date.now() - (store.reload ?? 0) > 60000) { store.reload = Date.now(); location.reload(); }
    else pane.textContent = "Bu bölüm yüklenemedi. Bağlantınızı denetleyip sayfayı yenileyin.";
  }
}
if (PAGE) {
  if (globalThis.top && top !== self) PAGE.documentElement.hidden = true;       // başka bir sitenin çerçevesinde görünmez (GitHub Pages X-Frame-Options gönderemiyor)
  history.scrollRestoration = "manual";
  body.addEventListener("click", e => { const id = e.target.closest("tr")?.dataset.id; if (id && !e.target.closest("a") && !String(getSelection())) location.hash = id; });
  body.addEventListener("pointerover", preload, { once: true });
  body.addEventListener("pointerdown", e => { if (e.pointerType !== "mouse") return; const id = e.target.closest("tr")?.dataset.id; if (id && !e.target.closest("a.pdf")) warm(id); }, { passive: true });
  addEventListener("hashchange", route);
  PAGE.addEventListener("visibilitychange", () => { if (!PAGE.hidden) PAGE.title = TITLE; });
  setInterval(() => { if (socket?.readyState === 1 && Date.now() - beat > 20000) socket.close(); }, 5000);
  route();
  const cached = loadSnap();
  if (cached) ON.hello({ ...cached, at: 0, now: Date.now() / 1000 }, { cache: false });
  const first = HOSTS[0] && json(HOSTS[0] + LIST).then(whole).then(m => { if (m?.events && !beat) ON.hello({ ...m, at: m.now, now: Date.now() / 1000 }); });
  Promise.race([first, new Promise(r => setTimeout(r, first ? 3000 : 0))]).then(connect, connect);
}
