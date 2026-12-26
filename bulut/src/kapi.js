/* Ziyaretçiyle motor arasındaki kapı. Motorun günlük istek hakkı sınırlıdır (kota.js): saklanabilen yanıt veri merkezinin önbelleğinden verilir; motor "dolu" dediyse ya da yanıt veremiyorsa süresi dolana dek yeniden sorulmaz */
export const busy = wait => new Response("Motor şu an dolu", { status: 503, headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store", "Retry-After": String(wait) } });

/* Motor, sıkıştırdığı yanıtı Content-Encoding ile değil X-Packed ile bildirir. Yoksa kopyası alınırken açılıp yeniden sıkıştırılır (ücretsiz işçinin işlemci hakkı 10 ms) ve önbellekten iki kat sıkışık çıkar */
function unpack(r) {
  const coding = r.headers.get("X-Packed"), headers = new Headers(r.headers);
  if (!coding) return r;
  headers.delete("X-Packed"); headers.set("Content-Encoding", coding);
  return new Response(r.body, { status: r.status, headers, encodeBody: "manual" });
}

/* cache: Cloudflare önbelleği, motor: { fetch }, later(iş): yanıt beklemeden sürecek iş */
export async function gate(req, { cache, motor, later }) {
  const { origin, pathname, href } = new URL(req.url), shut = `${origin}/dolu/${pathname === "/ws" ? "ws" : "api"}`, kept = await cache.match(href), no = !kept && await cache.match(shut);
  if (kept || no) return kept ? unpack(kept) : busy(await no.text());
  const r = await motor.fetch(req).catch(() => busy(300)), wait = r.status === 503 && r.headers.get("Retry-After");
  if (wait) later(cache.put(shut, new Response(wait, { headers: { "Cache-Control": `max-age=${wait}` } })));
  else if (r.status === 200 && /max-age/.test(r.headers.get("Cache-Control"))) later(cache.put(href, r.clone()));
  return unpack(r);
}
