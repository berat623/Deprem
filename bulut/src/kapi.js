/* Ziyaretçiyle motor arasındaki kapı. Motorun günlük istek hakkı sınırlıdır (kota.js):
   - Geçersiz yollar, kötü parametreler ve desteklenmeyen yöntemler motora hiç değmeden kenarda reddedilir.
   - Sorgu parametreleri kurallı biçime indirgenir: bilinmeyen ya da ufak farklarla önbellek delme engellenir.
   - IP başına iki katmanlı hız sınırı (RL_API / RL_MISS / RL_WS) ve motor meşgulken /api/events için bayat yedek.
   - Sınırı aşana da hazır yanıt verilir (motoru yormaz; mobil operatörde binlerce kişi tek IP'dir), motora ise geçirilmez.
   - Süresi dolan yanıtı tek istek yeniler, o sırada gelenler eldekini alır. */
export const MAX_URL = 512, MAX_HOURS = 720, STALE_TTL = 1800, ALLOWED_ORIGIN = "https://berat623.github.io";
export const SEC_HEADERS = {
  "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Strict-Transport-Security": "max-age=31536000",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Permissions-Policy": "camera=(), geolocation=(), microphone=(), payment=(), usb=()",
};
const JSON_CSP = "default-src 'none'; frame-ancestors 'none'";
const NUM = /^[+-]?\d+(?:\.\d+)?$/, EVENT_PATH = /^\/api\/events\/([\w.-]{1,64})(\/waves|\/rapor\.pdf)?$/;
const isQuotaError = e => /allowed volume|free tier|daily.*limit|quota/i.test(String(e?.message ?? e ?? ""));

export const busy = wait => new Response("Motor şu an dolu", {
  status: 503,
  headers: { ...SEC_HEADERS, "Content-Security-Policy": JSON_CSP, "Cache-Control": "no-store", "Retry-After": String(wait) },
});
export const limited = (wait = 60, msg = "Çok fazla istek. Lütfen biraz bekleyin.") => Response.json(
  { error: msg },
  { status: 429, headers: { ...SEC_HEADERS, "Content-Security-Policy": JSON_CSP, "Cache-Control": "no-store", "Retry-After": String(wait) } },
);
export const fail = (status, msg, extra = {}) => Response.json(
  { error: msg },
  { status, headers: { ...SEC_HEADERS, "Content-Security-Policy": JSON_CSP, "Cache-Control": "no-store", ...extra } },
);
export function badOrigin(req) {
  const origin = req?.headers.get("Origin");
  return origin && origin !== ALLOWED_ORIGIN
    ? fail(403, `Tarayıcıdan doğrudan erişim yalnızca ${ALLOWED_ORIGIN} içindir; lütfen API'yi kendi sunucunuzdan çekin.`)
    : null;
}
export function preflight(req = null) {
  const blocked = badOrigin(req);
  if (blocked) return blocked;
  return new Response(null, {
    status: 204,
    headers: {
      ...SEC_HEADERS,
      "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, If-None-Match, If-Modified-Since",
      "Access-Control-Max-Age": "86400",
    },
  });
}

const num = (q, name, preset, lo, hi) => {
  if (!q.has(name)) return preset;
  const raw = q.get(name)?.trim() ?? "";
  if (!NUM.test(raw)) return null;
  const v = Number(raw);
  return Number.isFinite(v) && v >= lo && v <= hi ? v : null;
};

/* İstek yolunu ve sorgu parametrelerini kenarda doğrular, kurallı önbellek anahtarına çevirir */
export function canonical(rawUrl) {
  let u;
  try { u = new URL(rawUrl); } catch { return { error: fail(400, "Geçersiz adres") }; }
  const { origin, pathname, searchParams } = u;
  const slim = searchParams.get("slim") === "1";
  if (pathname === "/ws") { const t = num(searchParams, "t", null, 0, 1e11); return { origin, url: `${origin}/ws${t == null ? "" : `?t=${t}`}`, ws: true, cacheable: false, stale: false }; }
  if (pathname === "/healthz") return { origin, url: `${origin}/healthz`, ws: false, cacheable: true, stale: false };
  if (pathname === "/api/hello") return { origin, url: `${origin}/api/hello${slim ? "?slim=1" : ""}`, ws: false, cacheable: true, stale: "transient" };
  if (pathname === "/api/events") {
    const before = num(searchParams, "before", 0, 0, 1e11);
    if (before === null) return { error: fail(400, "before, hours ve minmag geçerli sayı olmalı") };
    if (before > 0) return { origin, url: `${origin}/api/events?before=${Math.round(before * 100) / 100}${slim ? "&slim=1" : ""}`, ws: false, cacheable: true, stale: true };
    const hours = num(searchParams, "hours", 168, 0, MAX_HOURS), minmag = num(searchParams, "minmag", -9, -9, 10);
    if (hours === null) {
      const raw = searchParams.get("hours")?.trim() ?? "";
      if (NUM.test(raw) && Number(raw) > MAX_HOURS) return { error: fail(400, `hours en fazla ${MAX_HOURS} (30 gün) olabilir; daha eski kayıtlar için before parametresini kullanın`) };
      return { error: fail(400, "before, hours ve minmag geçerli sayı olmalı") };
    }
    if (minmag === null) return { error: fail(400, "before, hours ve minmag geçerli sayı olmalı") };
    const h = hours <= 24 ? Math.round(hours * 4) / 4 : Math.round(hours), m = Math.round(minmag * 10) / 10;
    const p = new URLSearchParams();
    if (h !== 168) p.set("hours", String(h));
    if (m > -9) p.set("minmag", String(m));
    const qs = p.toString();
    return { origin, url: qs ? `${origin}/api/events?${qs}` : `${origin}/api/events`, ws: false, cacheable: true, stale: true };
  }
  const ev = pathname.match(EVENT_PATH);
  if (ev) {
    const [, id, part = ""] = ev;
    const p = new URLSearchParams();
    if (part === "/waves" && searchParams.has("c")) {
      const c = searchParams.get("c")?.trim();
      if (c !== "0" && c !== "1" && c !== "2") return { error: fail(400, "c 0, 1 veya 2 olmalı") };
      p.set("c", c);
    }
    if (!part && slim) p.set("slim", "1");
    const v = searchParams.has("v") ? num(searchParams, "v", null, 0, 1e11) : null;
    if (v !== null) p.set("v", String(Math.round(v * 100) / 100));
    const qs = p.toString();
    return { origin, url: qs ? `${origin}/api/events/${id}${part}?${qs}` : `${origin}/api/events/${id}${part}`, ws: false, cacheable: true, stale: !part ? "transient" : false };
  }
  return { error: fail(404, "Bulunamadı") };
}

function sameTag(header, etag) {
  if (!header || !etag) return false;
  const clean = t => t.trim().replace(/^W\//, ""), target = clean(etag);
  return header.split(",").some(t => t.trim() === "*" || clean(t) === target);
}

/* Motor, sıkıştırdığı yanıtı Content-Encoding ile değil X-Packed ile bildirir (ücretsiz işçinin 10 ms işlemci sınırı).
   Burada Content-Encoding açılır, güvenlik başlıkları, önbellek durumu, 304 (If-None-Match) ve HEAD desteği uygulanır */
function finish(req, r, state = null, { stale = false } = {}) {
  const headers = new Headers(r.headers);
  const coding = headers.get("X-Packed");
  if (coding) { headers.delete("X-Packed"); headers.set("Content-Encoding", coding); }
  if (stale) headers.set("Cache-Control", "public, max-age=15");
  for (const [k, v] of Object.entries(SEC_HEADERS)) headers.set(k, v);
  if (headers.get("Content-Type")?.includes("json") && !headers.has("Content-Security-Policy")) headers.set("Content-Security-Policy", JSON_CSP);
  if (state) headers.set("X-Cache", state);
  const etag = headers.get("ETag");
  if (r.status === 200 && sameTag(req.headers.get("If-None-Match"), etag)) {
    const h = new Headers();
    for (const k of ["ETag", "Cache-Control", "Last-Modified", "Age", "X-Cache", "Content-Security-Policy", ...Object.keys(SEC_HEADERS)]) {
      const v = headers.get(k);
      if (v) h.set(k, v);
    }
    return new Response(null, { status: 304, headers: h });
  }
  if (req.method === "HEAD") return new Response(null, { status: r.status, headers });
  const init = { status: r.status, headers };
  if (coding) init.encodeBody = "manual";
  return new Response(r.body, init);
}

async function allow(limiter, key) {
  if (!limiter) return true;
  try { return (await limiter.limit({ key })).success; }
  catch { return true; }
}

/* Sınırların anahtarı. Her IPv6 abonesinin 2^64 adresi vardır: ilk dört öbeği (/64) tek kişi sayılır */
export function ipKey(ip) {
  ip = ip?.trim().toLowerCase().slice(0, 64);
  if (!ip) return "anon";
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
  if (v4 || !ip.includes(":")) return v4?.[1] ?? ip;
  const [head, tail] = ip.split("::"), a = head ? head.split(":") : [], b = tail ? tail.split(":") : [];
  if (tail !== undefined) while (a.length + b.length < 8) a.push("0");
  return [...a, ...b].slice(0, 4).map(g => g.replace(/^0+(?=.)/, "")).join(":");
}

function forward(req, url, ws) {
  if (ws) return url === req.url ? req : new Request(url, req);
  const headers = new Headers();
  const ip = req.headers.get("CF-Connecting-IP");
  if (ip) headers.set("CF-Connecting-IP", ip);
  return new Request(url, { method: "GET", headers });
}

/* cache: Cloudflare önbelleği, motor: { fetch }, later(iş): yanıt beklemeden sürecek iş, limits: { api, miss, ws: kişi başına, colo: veri merkezindeki herkese } */
export async function gate(req, { cache: store, motor, later, limits = null }) {
  const cache = { match: async k => { try { return await store.match(k); } catch { return undefined; } }, put: async (k, r) => { try { await store.put(k, r); } catch { /* önbelleksiz de sürer */ } } };
  if (req.url.length > MAX_URL) return finish(req, fail(414, "İstek adresi çok uzun"));
  const blocked = badOrigin(req);
  if (blocked) return finish(req, blocked);
  const info = canonical(req.url);
  if (info.error) return finish(req, info.error);
  const ip = ipKey(req.headers.get("CF-Connecting-IP"));
  let over = null;
  if (info.ws) {
    if (!(await allow(limits?.ws, ip))) return finish(req, limited(60, "Çok fazla canlı bağlantı denemesi. Lütfen biraz bekleyin."));
  } else if (!(await allow(limits?.api, ip))) {
    over = limited(60);
  }

  const shut = `${info.origin}/kilit/${info.ws ? "ws" : "api"}`;
  const staleKey = info.stale ? `${info.origin}/yedek${info.url.slice(info.origin.length)}` : null;
  const kept = info.cacheable ? await cache.match(info.url) : null;
  if (kept) return finish(req, kept, "HIT");
  const old = staleKey ? await cache.match(staleKey) : null, aside = () => finish(req, old, "STALE", { stale: true });
  if (over) return old ? aside() : finish(req, over);

  const no = await cache.match(shut);
  if (no) {
    const wait = await no.text();
    return old && (info.stale === true || Number(wait) < 60) ? aside() : finish(req, busy(wait));
  }

  if (old) {
    const mark = `${info.origin}/yenileniyor${info.url.slice(info.origin.length)}`;
    if (await cache.match(mark)) return aside();
    later(cache.put(mark, new Response("1", { headers: { "Cache-Control": "max-age=5" } })));
  }
  /* Motorun reddettiği istek de günlük haktan gider: dağıtık saldırı burada, veri merkezi başına ortak sınırda durur */
  if (!/\/(api\/hello(\?slim=1)?|healthz)$/.test(info.url) && !(await allow(limits?.colo, info.ws ? "ws" : "api"))) return old ? aside() : finish(req, limited(30, "Yoğunluk var. Lütfen biraz bekleyin."));

  if (!info.ws && !(await allow(limits?.miss, ip))) return old ? aside() : finish(req, limited(60, "Çok fazla önbellek dışı istek. Lütfen biraz bekleyin."));

  const r = await motor.fetch(forward(req, info.url, info.ws)).catch(e => {
    const w = isQuotaError(e) ? 300 : 10;
    console.warn(`motor erişim hatası (${info.url}, wait=${w}): ${e?.message ?? e}`);
    return busy(w);
  });
  const wait = r.status === 503 && r.headers.get("Retry-After");
  if (wait) later(cache.put(shut, new Response(wait, { headers: { "Cache-Control": `max-age=${wait}` } })));
  if (info.ws) return r;

  if (r.status >= 500 && old && (info.stale === true || !wait || Number(wait) < 60)) return aside();

  const cacheable = info.cacheable && r.status === 200 && /max-age/.test(r.headers.get("Cache-Control") ?? "");
  if (cacheable) {
    if (staleKey) {
      const buf = await r.arrayBuffer(), sh = new Headers(r.headers);
      sh.set("Cache-Control", `public, max-age=${info.stale === true ? STALE_TTL : 180}`);
      later(cache.put(info.url, new Response(buf, { status: 200, headers: r.headers })));
      later(cache.put(staleKey, new Response(buf, { status: 200, headers: sh })));
      return finish(req, new Response(buf, { status: 200, headers: r.headers }), "MISS");
    }
    later(cache.put(info.url, r.clone()));
  }
  return finish(req, r, cacheable ? "MISS" : null);
}
