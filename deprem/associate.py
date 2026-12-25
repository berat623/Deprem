"""Pikleri depremlere bağlar: tüm bölgede geriye izdüşüm araması, konumlama ve inandırıcılık sınaması."""
import collections
import math
from dataclasses import dataclass

import numpy as np
from numba import njit, prange

from . import config, geo
from .learn import Learner
from .locate import _branch, locate
from .ttimes import P, SG, XMAX, lookup

# Orta derinlikte (45 km'den derin) deprem üreten kuşaklar: Helen yayı, Kıbrıs yayı/Antalya, Vrancea
DEEP = ((34.0, 38.0, 22.5, 30.0), (34.4, 37.6, 29.5, 33.5), (45.0, 46.5, 26.0, 27.6))
QMIN = 1.3          # inandırıcılık eşiği
SNR3 = 6.0          # az pikli olayda en güçlü üçüncü P'nin sinyal/gürültü alt sınırı
VAGUE = 100.0       # km; sekizden az pikli olayda konum belirsizliğinin üst sınırı (gerçek depremlerin ilk çözümünde 4–36)
SHALLOW = 45.0
FAR = (900.0, 350.0)                    # km; bir P, S pikinin bağlanabileceği en büyük uzaklık
WIDE = 2.2 + 0.006 * FAR[0]             # s; aramada pikler arası en büyük oluş zamanı farkı


@dataclass(eq=False)
class Pick:
    key: str
    ph: int                       # 0 = P, 1 = S
    t: float
    prob: float
    snr: float = math.inf         # ilk 3 s'nin gürültüye oranı (2–12 Hz)
    ev: object = None


def deep_zone(lat, lon):
    return any(a <= lat <= b and c <= lon <= d for a, b, c, d in DEEP)


def closeness(d, scale=250.0):
    """Yakın istasyonun tanıklığı daha değerlidir."""
    return 1 / (1 + (d / scale) ** 2)


@njit(cache=True, nogil=True, parallel=True)
def _search(dist, near, row, z, si, ph, t, w, new, up, tab):
    """Her düğümün en inandırıcı adayı: (kaba kalite, oluş zamanı). Kalite: yakından uzağa gören istasyonların puanı, eksi çalıştığı hâlde sessiz kalanlarınki.
    Yeni pik içermeyen aday atlanır. up: istasyon × 10 s'lik dilim, çalışıyor muydu; near: her ızgara noktasına yakından uzağa istasyonlar."""
    best, t0 = np.zeros(len(row)), np.zeros(len(row))
    ns, nb = up.shape
    for k in prange(len(row)):
        r, n = row[k], 0
        o, tol, g, sj, nw = np.empty(len(t)), np.empty(len(t)), np.empty(len(t)), np.empty(len(t), np.int64), np.empty(len(t), np.bool_)
        for j in range(len(t)):
            d = dist[r, si[j]]
            if d < FAR[ph[j]]:
                o[n], tol[n], g[n], sj[n], nw[n] = t[j] - lookup(tab, d, z[k], P if ph[j] == 0 else SG), 2.2 + 0.006 * d, w[j], si[j], new[j]
                n += 1
        q = np.argsort(o[:n])
        o, tol, g, sj, nw = o[q], tol[q], g[q], sj[q], nw[q]
        gain, scale, lo, last, nxt = np.zeros(ns), np.zeros(nb), 0, -np.inf, 0
        for i in range(n):
            while o[lo] < o[i] - WIDE:
                lo += 1
            last = o[i] if nw[i] else last
            while nxt < n and (not nw[nxt] or o[nxt] < o[i]):
                nxt += 1
            if o[i] - last > WIDE and (nxt == n or o[nxt] - o[i] > WIDE):
                continue
            b = min(max(int(o[i] / 10), 0), nb - 1)
            if scale[b] == 0:                                                    # seyrek ağda "yakın" daha uzaktır (bkz. _near)
                c, scale[b] = 0, 250.0
                for s in near[r]:
                    c += up[s, b]
                    if c == 3:
                        scale[b] = max(250.0, 1.5 * dist[r, s])
                        break
            tot, fresh, hi = 0.0, False, lo
            while hi < n and o[hi] <= o[i] + WIDE:
                e = abs(o[hi] - o[i])
                if e < tol[hi]:
                    tot += g[hi] * (1 - 0.5 * e / tol[hi]) / (1 + (dist[r, sj[hi]] / scale[b]) ** 2)
                    fresh |= nw[hi]
                hi += 1
            if not fresh or tot <= max(best[k], QMIN / 3):
                continue
            for j in range(lo, hi):
                e = abs(o[j] - o[i])
                if e < tol[j]:
                    gain[sj[j]] += g[j] * (1 - 0.5 * e / tol[j]) / (1 + (dist[r, sj[j]] / scale[b]) ** 2)
            c = top = 0.0
            for s in near[r]:
                if gain[s] > 0:
                    c, tot = c + gain[s], tot - gain[s]
                    top = max(top, c)
                else:
                    m = int((o[i] + lookup(tab, dist[r, s], z[k], P)) / 10)
                    if 0 <= m < nb and up[s, m]:
                        c -= 0.6 / (1 + (dist[r, s] / scale[b]) ** 2)
                if c + tot <= max(top, best[k]) or tot < 1e-9:                   # kalanlar sonucu değiştiremez
                    break
            for j in range(lo, hi):
                gain[sj[j]] = 0
            if top > best[k]:
                best[k], t0[k] = top, o[i]
    return best, t0


@njit(cache=True, nogil=True)
def _plane(x, y, t):
    """En çok piki aynı 3 saniyeye toplayan düzlem dalga: (sayı, doğu ve kuzey yavaşlığı (s/km), orijinden geçiş anı).
    Yavaş (yerel) dalgalar da denenir ki yakın bir deprem daha iyi uyuyorsa o seçilsin."""
    best = (0, 0.0, 0.0, 0.0)
    lo = t.min() - 0.14 * (np.abs(x).max() + np.abs(y).max())
    h = np.zeros(int((t.max() + 0.14 * (np.abs(x).max() + np.abs(y).max()) - lo) / 1.5) + 3)
    for i in range(-28, 29):
        for j in range(-28, 29):
            if i * i + j * j <= 784:
                h[:] = 0
                for k in range(len(t)):
                    h[int((t[k] - 0.005 * (i * x[k] + j * y[k]) - lo) / 1.5)] += 1
                for b in range(len(h) - 1):
                    if h[b] + h[b + 1] > best[0]:
                        best = (h[b] + h[b + 1], 0.005 * i, 0.005 * j, lo + 1.5 * (b + 1))
    return best


class Associator:
    def __init__(self, inv, tab, learned=None):
        self.inv, self.tab, self.learned = inv, tab, learned or Learner(tab)
        self.keys = list(inv)
        self.idx = {k: i for i, k in enumerate(self.keys)}
        self.slat, self.slon = (np.array([inv[k][c] for k in self.keys], float) for c in ("lat", "lon"))
        self.sensitive = np.array([len(inv[k].get("vel", {}).get("codes", ())) > 1 for k in self.keys])        # ivmeölçerin ve okuldaki tek düşeyin susması kanıt değildir
        d, az = np.array([geo.dist_az(39.0, 32.0, a, b) for a, b in zip(self.slat, self.slon)]).T
        self.x, self.y = d * np.sin(np.radians(az)), d * np.cos(np.radians(az))                     # km, ağın ortasına göre
        a, b, c, d = config.GRID
        la, lo = (x.ravel() for x in np.meshgrid(np.arange(a, b + .01, 0.2), np.arange(c, d + .01, 0.25), indexing="ij"))
        self.dist = geo.dist_matrix(la, lo, self.slat, self.slon)
        rows = [(i, 10.0) for i in range(len(la))] + [(i, q) for i in range(len(la)) if deep_zone(la[i], lo[i]) for q in (60.0, 120.0)]
        self.row, self.z = np.array([r for r, _ in rows]), np.array([q for _, q in rows])
        self.la, self.lo = la[self.row], lo[self.row]
        self.near = np.argsort(self.dist, 1).astype(np.int16)
        self.doubts = []                                                         # kanıtı yetmeyen adaylar: [(çözüm, pikler, kalite)]; okuyan boşaltır

    def _time(self, p, lat=None, lon=None):
        """İstasyonun gecikmesi düşülmüş varış anı; yer verilirse oradaki bir deprem için."""
        return p.t - self.learned.delay(p.key, p.ph, lat, lon)

    def residual(self, s, p):
        """(artık, uzaklık) – çözüm s'e göre pik p."""
        i = self.idx[p.key]
        d = geo.dist_az(s.lat, s.lon, self.slat[i], self.slon[i])[0]
        return _branch(self.tab, d, s.depth, p.ph, self._time(p, s.lat, s.lon) - s.t0)[0], d

    def match(self, s, pool, base=1.0):
        """Çözüme uyan pikler: istasyon-faz başına en uygun olan."""
        best = {}
        slack = base + min(2.0, s.smaj / 12)
        for p in pool:
            if not -5 < p.t - s.t0 < 135:                                        # FAR uzaklıklarında en uzun yol süresi 125 s
                continue
            r, d = self.residual(s, p)
            if abs(r) < slack + (0.004 if p.ph == 0 else 0.008) * d and d < FAR[p.ph]:
                c = abs(r) / (0.3 + p.prob)
                if c < best.get((p.key, p.ph), (9e9,))[0]:
                    best[(p.key, p.ph)] = c, p
        out = [p for _, p in best.values()]
        first = {p.key: p.t for p in out if p.ph == 0}
        return [p for p in out if p.ph == 0 or p.t > first.get(p.key, 0) + 0.5]

    def solve(self, members, start=None, depth=None):
        i = [self.idx[p.key] for p in members]
        t = [self._time(p, *start or ()) for p in members]
        for _ in range(3):
            zmax = 200.0 if start is None or deep_zone(*start) else SHALLOW
            s = locate(self.slat[i], self.slon[i], [p.ph for p in members], t, self.tab, [0.3 + 0.7 * p.prob for p in members], start, depth, zmax, self.learned.pull)
            start, old, t = (s.lat, s.lon), t, [self._time(p, s.lat, s.lon) for p in members]
            if max(abs(a - b) for a, b in zip(t, old)) < 0.1:                    # yeni yerde gecikmeler başkaysa onlarla yinelenir
                break
        return s

    def _near(self, s, members, alive):
        """Depremi gören ya da o an çalışan istasyonlar, yakından uzağa: (sıra numaraları, uzaklıklar, yakınlık ölçeği)"""
        hit = {p.key for p in members}
        d, up = geo.dist_matrix(np.array([s.lat]), np.array([s.lon]), self.slat, self.slon)[0], []
        far = max((d[self.idx[k]] for k in hit), default=0.0)
        for i in np.argsort(d):
            if d[i] > far and len(up) >= 3:                                      # son görenin ötesindeki sessizler sonucu değiştirmez
                break
            if self.sensitive[i] and (self.keys[i] in hit or alive(self.keys[i], s.t0 + lookup(self.tab, d[i], s.depth, P))):
                up.append(i)
        return up, d, max(250.0, 1.5 * d[up[min(2, len(up) - 1)]]) if up else 250.0        # seyrek ağda "yakın" daha uzaktır

    def witnesses(self, s, members, alive):
        """Depremin görüldüğü uzaklığın ötesindeki rastlantısal pikleri ayıklar: orada istasyonların çoğu sessizdir."""
        up, d, scale = self._near(s, members, alive)
        if not up:
            return members
        gain = collections.defaultdict(float)
        for p in members:
            gain[p.key] += p.prob * (1.0 if p.ph == 0 else 0.6)
        total = np.cumsum([gain.get(self.keys[i], -0.3) * closeness(d[i], scale) for i in up])
        limit = d[up[int(total.argmax())]]
        return [p for p in members if d[self.idx[p.key]] <= limit]

    def quality(self, s, members, alive):
        """Tanıklık puanı: gören yakın istasyonlar artı, görmesi gerekirken sessiz kalanlar eksi."""
        up, d, scale = self._near(s, members, alive)
        hit = [d[self.idx[p.key]] for p in members if p.ph == 0]
        if len(hit) < 3:
            return 0.0
        q = sum(p.prob * closeness(d[self.idx[p.key]], scale) * (1.0 if p.ph == 0 else 0.6) for p in members)
        reach, seen = np.quantile(hit, 0.75), {p.key for p in members}
        return q - sum(0.6 * closeness(d[i], scale) for i in up if self.keys[i] not in seen and d[i] < reach)

    def is_teleseism(self, s, members):
        """Düzlem dalga (> 9,3 km/s) yerel kaynaktan daha iyi açıklıyorsa uzak depremdir."""
        m = [(p, r) for p, r in zip(members, s.res) if p.ph == 0]
        ns = len(members) - len(m)
        if len(m) < 4 or ns >= 3 or ns and len(m) < 6:                           # az P'ye her düzlem uyar; uyan bir S yerelliğin kanıtıdır
            return False
        i = [self.idx[p.key] for p, _ in m]
        x, y = self.x[i], self.y[i]
        t = np.array([p.t for p, _ in m]) - s.t0
        A = np.c_[np.ones(len(m)), x, y]
        c, *_ = np.linalg.lstsq(A, t, rcond=None)
        slow = math.hypot(c[1], c[2])
        plane, local = np.std(t - A @ c) * math.sqrt(len(m) / max(1, len(m) - 3)), np.std([r for _, r in m]) * math.sqrt(len(m) / max(1, len(m) - 3))
        span = math.hypot(np.ptp(x), np.ptp(y))                                  # birbirine yakın istasyonlardan geçen her dalga düzlem görünür: pay açıklıkla küçülür
        return slow < 1 / 9.3 and plane < 1.2 * local + 0.25 * min(1.0, span / 200)

    def distant(self, picks, slow=1 / 9.3):
        """Uzak bir depremin P dalgası ağı düz bir çizgi hâlinde 1–2 dakikada geçer: ona ait pikler (yoksa boş).
        Ayrılmazlarsa ülkenin her köşesinde ayrı bir küçük deprem gibi görünürler. slow: en büyük yavaşlık (s/km); 1/9,3'ü bölge içindeki hiçbir deprem geçemez."""
        picks = [p for p in picks if p.ph == 0]
        if len(picks) < 12:
            return []
        i, t = [self.idx[p.key] for p in picks], np.array([p.t for p in picks])
        x, y, t = self.x[i], self.y[i], t - t.min()
        # 30 km ve 5 saniye içindekiler tek tanıktır: sık bir ağın (Kikladlar, Atina) yazdığı küçük deprem, rastgele birkaç P'yle bir düzleme oturur
        one = list({at: k for k, at in enumerate(zip(x // 30, y // 30, t // 5))}.values())
        n, sx, sy, o = _plane(x[one], y[one], t[one])
        if math.hypot(sx, sy) > slow or n < 12 + 8 * len(one) / (np.ptp(t) + 60):                # kabuk dalgası ya da rastlantı: binlerce düzlemden biri gürültüden de 10 + 8 × (saniyedeki P) tanık toplar
            return []
        A, r = np.c_[np.ones(len(t)), x, y, x * x / 1e3, x * y / 1e3, y * y / 1e3], t - o - sx * x - sy * y
        for _ in range(4):                                                       # dalga cephesi 2000 km'de hafifçe eğridir
            hit = np.abs(r) < 2.5
            r = t - A @ np.linalg.lstsq(A[hit], t[hit], rcond=None)[0]
        hit = np.abs(r) < 2.5
        xy = np.c_[x, y][hit] - np.c_[x, y][hit].mean(0)
        wide = np.ptp(np.quantile(xy @ np.linalg.svd(xy, full_matrices=False)[2][0], (0.15, 0.85)))
        # Yakın depremin yayı ancak dar bir alanda düz görünür ve piklerin çoğu düzlemin dışında kalır
        return [p for p, h in zip(picks, hit) if h] if wide > 500 and hit.sum() > 0.5 * (np.abs(r) < 15).sum() else []

    def explains(self, s, picks):
        """Çözüm, bu P'lerden seyahat süresi tablosunun erdiği (1600 km) olanların çoğunu açıklıyor mu?"""
        near = [(r, d) for r, d in (self.residual(s, p) for p in picks) if d < XMAX]
        return len(near) > len(picks) / 3 and sum(abs(r) < 4 + 0.006 * d for r, d in near) > len(near) / 2

    @staticmethod
    def enough(members):
        """Konumdan bağımsız koşullar: istasyon ve P sayısı; az pikte sinyalin belirginliği ya da P ile S'nin üç istasyonda (ikisi de açıksa iki istasyonda) birden uyuşması."""
        nsta, n = len({p.key for p in members}), len(members)
        snr = sorted((p.snr for p in members if p.ph == 0), reverse=True)
        both = n - nsta                                                          # istasyon-faz başına tek pik olduğundan: hem P'si hem S'si olanlar
        clear = [{p.key for p in members if p.ph == ph and p.prob >= 0.6} for ph in (0, 1)]
        sure = n > 4 or all(p.prob >= 0.6 or p.snr >= 20 for p in members)       # dört okuma dört bilinmeyene hep uyar: biri gürültüyse konum yüzlerce km kayar
        return (nsta >= 4 or nsta == 3 and n >= 5) and len(snr) >= 3 and (n >= 8 or both >= 3 or snr[2] >= SNR3 or len(clear[0] & clear[1]) >= 2) and sure

    def check(self, s, members, alive):
        """Çözüm yayımlanabilecek kadar inandırıcı mı? → kalite puanı ya da 0."""
        if not self.enough(members) or s.rms > 1.4 or s.dmin >= 80 and len({p.key for p in members}) < 4 or len(members) < 8 and s.smaj > VAGUE:
            return 0.0
        q = self.quality(s, members, alive)
        return q if q >= QMIN and not self.is_teleseism(s, members) else 0.0

    def _scan(self, picks, ref, up, new=None):
        si, ph = np.array([self.idx[p.key] for p in picks]), np.array([p.ph for p in picks])
        t = np.array([self._time(p) for p in picks]) - ref
        return _search(self.dist, self.near, self.row, self.z, si, ph, t, np.array([p.prob * (1.0 if p.ph == 0 else 0.6) for p in picks]), np.array([new is None or id(p) in new for p in picks]), up, self.tab)

    def run(self, picks, alive, limit=8, fresh=None, tried=None):
        """Bağlanmamış piklerden yeni depremler: [(Solution, üyeler, kalite)]. fresh verilirse yalnız onlardan en az birini içerenler aranır.
        tried: sonuç vermeyen pik kümeleri; art arda aramalarda aynısı yeniden konumlanmasın diye çağıran verebilir."""
        pool, out, new = sorted(picks, key=lambda p: -p.t)[:2000], [], None if fresh is None else set(map(id, fresh))
        tried = set() if tried is None else tried
        if len(pool) < 3 or new is not None and not any(id(p) in new for p in pool):
            return out
        ref = 10 * math.floor(pool[-1].t / 10) - 130
        up = np.array([[bool(s) and alive(k, ref + 10 * m + 10) for m in range(int((pool[0].t - ref) / 10) + 14)] for k, s in zip(self.keys, self.sensitive)])
        while len(pool) >= 3 and len(out) < limit:
            (q, t0), seen, found = self._scan(pool, ref, up, new), [], None
            for k in np.argsort(-q):
                if q[k] <= QMIN / 3 or len(seen) >= 40:
                    break
                if any(abs(t0[k] - b) < 8 and geo.dist_az(self.la[k], self.lo[k], c, d)[0] < 90 for b, c, d in seen):
                    continue
                seen.append((t0[k], self.la[k], self.lo[k]))
                found = self._refine(float(self.la[k]), float(self.lo[k]), float(self.z[k]), ref + t0[k], pool, alive, tried)
                if found and len({p.key for p in found[1]}) == 3 and self._ambiguous(*found[:2], ref, up):
                    found = None
                if found:
                    break
            if not found:
                break
            out.append(found)
            used = set(map(id, found[1]))
            pool = [p for p in pool if id(p) not in used]
        return out

    def _ambiguous(self, s, members, ref, up):
        """Üç istasyonlu çözüm: aynı pikleri 60 km'den uzakta neredeyse aynı iyilikte açıklayan başka bir yer var mı?"""
        sc, _ = self._scan(members, ref, np.zeros_like(up))
        far = np.hypot((self.la - s.lat) * 111.2, (self.lo - s.lon) * 85) > 60
        return sc[far].max() > 0.85 * sc[~far].max()

    def _refine(self, lat, lon, z, t0, pool, alive, tried):
        class Node:
            pass
        s = Node()
        s.lat, s.lon, s.depth, s.t0, s.smaj = lat, lon, z, t0, 18.0
        m = self.witnesses(s, self.match(s, pool, 1.5), alive)
        q, key = self.quality(s, m, alive), frozenset(map(id, m))
        self._doubt(s, m, q)
        # Gürültü adayı pahalı konumlamadan önce elenir: en geniş payla toplanan pikler bile yetmiyorsa konumlayınca da yetmez
        if q < QMIN / 2 or key in tried or not self.enough(self.witnesses(s, self.match(s, pool, 4.0), alive)):
            return None
        tried.add(key)
        for _ in range(3):
            if len({p.key for p in m}) < 3:
                return None
            s = self.solve(m, (s.lat, s.lon))
            new = self.match(s, pool)
            if set(map(id, new)) == set(map(id, m)):
                break
            m = new
        if len(s.res) != len(m):
            if len({p.key for p in m}) < 3:
                return None
            s = self.solve(m, (s.lat, s.lon))
        keep = self.witnesses(s, m, alive)
        if len(keep) < len(m):
            if len({p.key for p in keep}) < 3:
                return None
            s, m = self.solve(keep, (s.lat, s.lon)), keep
        q = self.check(s, m, alive)
        return (s, m, q) if q else self._doubt(s, m, self.quality(s, m, alive))

    def _doubt(self, s, m, q):
        """Yakındaki üç istasyonun P'si uyuşuyor ama kanıt yetmiyor: S dalgasıyla yeniden bakmaya değer mi?"""
        d = sorted(geo.dist_az(s.lat, s.lon, self.inv[p.key]["lat"], self.inv[p.key]["lon"])[0] for p in m if p.ph == 0)
        if 3 <= len(d) <= 6 and d[2] < 150 and q > QMIN / 3:
            self.doubts.append((s, m, q))
