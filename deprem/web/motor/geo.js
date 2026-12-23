/* Uzaklık (km) ve azimut (°), WGS84: Lambert elipsoit düzeltmesi. Python sürümü: deprem/geo.py */
export const RAD = Math.PI / 180;
const A = 6378.137, F = 1 / 298.257223563;

/* İndirgenmiş enlemin [sinüsü, kosinüsü] ve yarım boylam farkının sinüs karesi: ızgara aramaları bunları bir kez hesaplar */
export function parallel(lat) { const s = (1 - F) * Math.sin(lat * RAD), c = Math.cos(lat * RAD), n = 1 / Math.sqrt(s * s + c * c); return [s * n, c * n]; }
export function meridian(dlon) { const s = Math.sin(dlon * RAD / 2); return s * s; }

export function arc(s1, c1, s2, c2, m) {
  const ds = s2 - s1, dc = c2 - c1, h = Math.min(1 - 1e-12, (ds * ds + dc * dc) / 4 + c1 * c2 * m);
  if (h < 1e-18) return 0;
  const s = 2 * Math.asin(Math.sqrt(h)), n = 2 * Math.sqrt(h * (1 - h)), sum = s1 + s2;
  return A * (s - F / 8 * ((s - n) * sum * sum / (1 - h) + (s + n) * ds * ds / h));
}
export function dist(lat1, lon1, lat2, lon2) { const [s1, c1] = parallel(lat1), [s2, c2] = parallel(lat2); return arc(s1, c1, s2, c2, meridian(lon2 - lon1)); }

export function azimuth(lat1, lon1, lat2, lon2) {
  const [s1, c1] = parallel(lat1), [s2, c2] = parallel(lat2), dl = (lon2 - lon1) * RAD;
  return (Math.atan2(Math.sin(dl) * c2, c1 * s2 - s1 * c2 * Math.cos(dl)) / RAD + 360) % 360;
}
