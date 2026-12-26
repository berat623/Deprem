/* Depremin paylaşım metni: ayrıntı sayfasında durur, X botu da bunu atar (bulut/src/paylas.js). e.place yerin adı, e.near en yakın yerleşim; last: çözüm kesinleşti mi */
const local = t => new Date((t + 10800) * 1000).toISOString();
export const date = (t, n = 19) => `${local(t).slice(0, 10).split("-").reverse().join(".")} ${local(t).slice(11, n)}`;
export const spot = e => e.near && !e.place.startsWith(e.near) ? `${e.near}–${e.place}` : e.place;
export function text(e, last = false) {
  const area = e.place.match(/\((.+)\)$/)?.[1].replace(/[^\p{L}\d]/gu, "");
  return `DEPREM\n${spot(e)}\nBüyüklük: ${(Math.round(e.mag * 10) / 10).toFixed(1)} ${e.magtype === "MLp" ? "ML" : e.magtype}\nTarih: ${date(e.t0)} (TSİ)\nDerinlik: ${e.depth} km${last ? "" : "\nİlk çözüm, güncellenebilir."}\n#deprem${area ? ` #${area}` : ""}`;
}
