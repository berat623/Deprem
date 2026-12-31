/* X (Twitter) otomatik deprem gönderisi (bulut/src/paylas.js).
   Algoritma uyumu: ilk satırda büyüklük ve görsel işaret, kısa taranabilir satırlar, tek bağlantı depremin Google Haritalar'daki yeri, 2–3 hedefli etiket, en çok 280 karakter. */
const local = t => new Date((t + 10800) * 1000).toISOString();
export const date = (t, n = 19) => `${local(t).slice(0, 10).split("-").reverse().join(".")} ${local(t).slice(11, n)}`;
export const spot = e => e.near && !e.place.startsWith(e.near) ? `${e.near}–${e.place}` : e.place;

export function text(e) {
  const m = Math.round(e.mag * 10) / 10;
  const badge = m >= 5 ? "🔴" : m >= 4 ? "🟠" : "🟡";
  const kind = e.magtype === "MLp" ? "ML" : e.magtype;
  const dur = e.dur != null ? `${(Math.round(e.dur * 10) / 10).toFixed(1)} sn` : null;
  const area = e.place.match(/\((.+)\)$/)?.[1].replace(/[^\p{L}\d]/gu, "");
  const tags = `#SonDakika${area ? ` #${area}` : ""}`;
  const head = `${badge} #DEPREM | ${m.toFixed(1)} ${kind}\n📍 ${spot(e)}\n\n📉 Derinlik: ${e.depth} km${dur ? `\n⏱️ Süre: ${dur}` : ""}\n🕒 ${date(e.t0)} (TSİ)`;
  const map = `🗺️ https://www.google.com/maps?q=${e.lat},${e.lon}`, full = `${head}\n${map}\n\n${tags}`;
  return full.length <= 280 ? full : `${badge} #DEPREM | ${m.toFixed(1)} ${kind}\n📍 ${spot(e).slice(0, 110)}\nDerinlik: ${e.depth} km${dur ? ` | Süre: ${dur}` : ""}\n${date(e.t0)} (TSİ)\n${map}\n${tags}`.slice(0, 280);
}
