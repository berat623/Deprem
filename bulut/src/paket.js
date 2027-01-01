/* Deprem ayrıntısı ve dalga kayıtları için sade ve sıkıştırılmış web/API paketleri. */
import { mechanism } from "../../deprem/web/motor/store.js";

const enc = new TextEncoder();

/* Harici API (/api/events/<id>) için yalın ayrıntı: gereksiz iç alanlar (status, grade, born, rev, fixed, zerr, gap, dmin, rms, npick, magerr, nmag, first ve ham istasyon metrikleri) çıkarılır */
export function cleanDetail(e) {
  const { status, grade, born, rev, fixed, zerr, gap, dmin, rms, npick, magerr, nmag, first, ml, stations = [], ...core } = e;
  return {
    ...core,
    ...(core.magtype === "Mw" && ml ? { ml: { value: ml.value } } : {}),
    stations: stations.map(s => {
      const r = { key: s.key, d: s.d, lat: Math.round(s.lat * 1e4) / 1e4, lon: Math.round(s.lon * 1e4) / 1e4 };
      for (const k of ["p", "pres", "s", "sres", "ml", "pga", "mmi"]) if (s[k] != null) r[k] = s[k];
      return r;
    }),
  };
}

/* Site ayrıntı görünümü için sade ve kayıpsız paket (?slim=1):
   - Yalnız gösterilen tek odak mekanizmasını tutar; açılır bölümdeki büyük `fits` dizilerini isteğe bırakır.
   - İstasyonları anahtar tekrarı olmadan sabit sıralı dizilere (tuple) sıkıştırır. */
export function packDetail(e) {
  const m = mechanism(e);
  let mech = [];
  if (m) {
    if (m.kind === "mt" && m.fits) {
      const { fits, ...rest } = m;
      mech = [{ ...rest, n: m.n ?? fits.length, hasFits: 1 }];
    } else mech = [m];
  }
  const { status, grade, born, rev, fixed, zerr, gap, dmin, rms, npick, magerr, nmag, first, ml, ...core } = e;
  return {
    ...core,
    ...(core.magtype === "Mw" && ml ? { ml: { value: ml.value } } : {}),
    _s: 1,
    mech,
    stations: (e.stations ?? []).map(s => [
      s.key, s.d, Math.round(s.lat * 1e4) / 1e4, Math.round(s.lon * 1e4) / 1e4,
      s.p ?? null, s.pres ?? null, s.s ?? null, s.sres ?? null,
      s.ml ?? null, s.pga ?? null, s.mmi ?? null,
    ]),
  };
}

/* Sitenin listesi (?slim=1): yalnız gösterilen alanlar, sütun sütun. Zaman bir öncekinden farkıyla yazılır; kimlik oluş zamanından, büyüklük türü ML'den, yakın yer adın başından belliyse 0 olur. Açan: app.js, unpackList */
const whole = (x, k) => x == null ? null : Math.round(x * k), stamp = t => new Date(Math.floor(t) * 1000).toISOString().replace(/\D/g, "").slice(0, 14);
export function packList(list) {
  const t = list.map(e => whole(e.t0, 100)), col = f => list.map(f);
  return [
    col(e => e.id === stamp(e.t0) ? 0 : e.id), t.map((v, i) => i ? t[i - 1] - v : v), col(e => whole(e.lat, 1e4)), col(e => whole(e.lon, 1e4)), col(e => e.depth), col(e => e.mag),
    col(e => e.magtype === "ML" ? 0 : e.magtype), col(e => e.place), col(e => !e.near || e.place.startsWith(e.near) ? 0 : e.near), col(e => e.fault ?? 0), col(e => e.pdf ?? 0), col((e, i) => e.updated == null ? null : whole(e.updated, 10) - whole(t[i], 0.1)),
  ];
}
export const packHello = ({ type, now, total, tiles, events }) => ({ type, now, total, tiles, e: packList(events) });
/* Bağlanan sayfaya giden ilk ileti. have: sayfadaki listenin zamanı (bildirmeyen eski uygulamaya tam liste), changed: listenin son değiştiği an */
export const greeting = (have, changed, now, full, slim) => have == null ? full() : have > changed ? JSON.stringify({ type: "status", now }) : slim();

/* Tek bileşenlik (0: düşey, 1: kuzey-güney, 2: doğu-batı) ikili dalga akışı (SW1):
   [0..3] "SW1\0" | [4..7] uint32 LE başlık uzunluğu | UTF-8 JSON meta dizisi | modüler 8-bit delta örnekleri (±127 düzey ≈ 0,17 CSS px) */
export function packWaves(waves, comp) {
  let total = 0;
  const meta = waves.map(r => {
    const c = r.x?.[comp], n = c ? c.length : 0;
    total += n;
    const mask = (r.x?.[0] ? 1 : 0) | (r.x?.[1] ? 2 : 0) | (r.x?.[2] ? 4 : 0);
    const len = r.x?.find(Boolean)?.length ?? 0;
    return [r.key, r.d, r.t, r.sps, r.p ?? null, r.s ?? null, n, mask, len];
  });
  const hb = enc.encode(JSON.stringify(meta));
  const out = new Uint8Array(8 + hb.length + total);
  out[0] = 0x53; out[1] = 0x57; out[2] = 0x31; out[3] = 0;                      // "SW1\0"
  new DataView(out.buffer).setUint32(4, hb.length, true);
  out.set(hb, 8);
  let p = 8 + hb.length;
  for (const r of waves) {
    const c = r.x?.[comp];
    if (!c) continue;
    let prev = 0;
    for (let i = 0, n = c.length; i < n; i++) {
      const q = Math.round(c[i] * 127 / 999);
      out[p++] = (q - prev) & 0xff;
      prev = q;
    }
  }
  return out;
}

export async function gzipBytes(bytes) {
  return new Uint8Array(await new Response(new Response(bytes).body.pipeThrough(new CompressionStream("gzip"))).arrayBuffer());
}
